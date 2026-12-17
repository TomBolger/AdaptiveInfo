// Balances and the ledger. Every change to a balance is one atomic D1 batch: the balance update and
// its ledger row together.

import { clock, dayKey, num } from './util.js';

export var MICROS_PER_CENT = 10000;

export function dailyLimitMicros(env) { return Math.round(num(env.DAILY_LIMIT_USD, 5) * 1e6); }

export function spentToday(account) {
  return account.spend_day === dayKey(clock.now()) ? account.spend_day_micros : 0;
}

// Charge one proxied request. -> {balance, autoDue}
export async function debit(env, account, device, service, cost) {
  var now = clock.now(), day = dayKey(now), micros = Math.max(0, Math.round(cost.micros || 0));
  var res = await env.DB.batch([
    env.DB.prepare(
      'UPDATE accounts SET balance_micros = balance_micros - ?1, ' +
      'spend_day_micros = CASE WHEN spend_day = ?2 THEN spend_day_micros + ?1 ELSE ?1 END, spend_day = ?2 ' +
      'WHERE id = ?3 RETURNING balance_micros, auto_on, auto_threshold_cents'
    ).bind(micros, day, account.id),
    env.DB.prepare('INSERT INTO ledger (account_id, at, kind, app, service, sku, units, micros, device_id) VALUES (?, ?, \'use\', ?, ?, ?, ?, ?, ?)')
      .bind(account.id, now, device.app, service, String(cost.sku || '').slice(0, 80), Math.round(cost.units || 0), -micros, device.id)
  ]);
  var row = res[0].results && res[0].results[0];
  if (!row) return { balance: null, autoDue: false };
  return { balance: row.balance_micros, autoDue: !!row.auto_on && row.balance_micros < row.auto_threshold_cents * MICROS_PER_CENT };
}

// Usage over the last `days`, by app and by service (what the account page shows).
export async function usage(env, accountId, days) {
  var since = clock.now() - days * 86400000;
  var rows = (await env.DB.prepare(
    'SELECT app, service, COUNT(*) AS requests, -SUM(micros) AS micros FROM ledger ' +
    'WHERE account_id = ? AND kind = \'use\' AND at >= ? GROUP BY app, service ORDER BY app, service'
  ).bind(accountId, since).all()).results || [];
  var byApp = {}, byService = {}, total = 0, requests = 0;
  rows.forEach(function (r) {
    byApp[r.app] = byApp[r.app] || { requests: 0, micros: 0 };
    byApp[r.app].requests += r.requests; byApp[r.app].micros += r.micros;
    byService[r.service] = byService[r.service] || { requests: 0, micros: 0 };
    byService[r.service].requests += r.requests; byService[r.service].micros += r.micros;
    total += r.micros; requests += r.requests;
  });
  return { days: days, total_micros: total, requests: requests, by_app: byApp, by_service: byService, rows: rows };
}
