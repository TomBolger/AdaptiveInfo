// The website's script: fills each page from the API. Builds the page with textContent only, so
// nothing from the server is ever treated as HTML.
(function () {
  'use strict';
  var page = document.body.getAttribute('data-page');
  var cfg = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, attrs) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) e.appendChild(typeof arguments[i] === 'string' ? document.createTextNode(arguments[i]) : arguments[i]);
    return e;
  }
  function table(head, rows, numeric) {
    if (!rows.length) return el('p', { class: 'hint', text: 'Nothing yet.' });
    var t = el('table', {}, el('thead', {}, el('tr', {}, ...head.map(function (h, i) { return el('th', { class: numeric && numeric[i] ? 'num' : '', text: h }); }))));
    var b = el('tbody');
    rows.forEach(function (r) { b.appendChild(el('tr', {}, ...r.map(function (c, i) { return c instanceof Node ? el('td', {}, c) : el('td', { class: numeric && numeric[i] ? 'num' : '', text: String(c) }); }))); });
    t.appendChild(b);
    return t;
  }
  function fill(id, node) { var x = $(id); x.textContent = ''; x.appendChild(node); }
  function msg(id, text, bad) { var x = $(id); x.textContent = text || ''; x.className = 'msg' + (bad ? ' bad' : text ? ' ok' : ''); }

  // Money: micro-dollars -> "$0.0045" (enough digits to see small costs), cents -> "$12.34".
  function usd(micros) {
    var v = micros / 1e6, a = Math.abs(v);
    var d = a === 0 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 3 : a >= 0.001 ? 4 : 6;
    return (v < 0 ? '−$' : '$') + a.toFixed(d);
  }
  function cents(c) { return (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toFixed(2); }
  function perUnit(v) { return '$' + (v < 0.1 ? v.toFixed(3) : v.toFixed(2)); }
  function date(ms) { return ms ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '–'; }
  var APP = { face: 'AdaptiveInfo', billy: 'Billy', maps: 'Pebble Maps' };
  var SERVICE = { gemini: 'AI (Gemini)', routes: 'Routes', places: 'Places', maps: 'Maps', tts: 'Spoken directions' };

  function api(method, path, body) {
    var init = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    return fetch(path, init).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error((j.error && j.error.message) || ('Error ' + r.status)); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  function brand(name) {
    document.querySelectorAll('[data-name]').forEach(function (n) { n.textContent = name; });
    document.title = (name ? name + ' – ' : '') + document.body.getAttribute('data-title');
    var nav = document.querySelector('[data-nav="' + page + '"]');
    if (nav) nav.classList.add('here');
  }

  // ---- pricing
  function pricing() {
    api('GET', '/v1/prices').then(function (p) {
      $('fee').textContent = p.stripe_fee;
      fill('examples', table(['Example', 'Cost'], p.examples.map(function (e) { return [e.label, usd(e.micros)]; }), [0, 1]));
      fill('gemini', table(['Model', 'In', 'Out', 'Cached'], p.gemini.map(function (m) {
        var later = m.periods.length > 1 ? m.periods[m.periods.length - 1] : null, notes = [];
        if (m.now.audio) notes.push('Audio in: ' + perUnit(m.now.audio));
        if (later) notes.push('From ' + later.from + ': ' + perUnit(later.input) + ' in, ' + perUnit(later.output) + ' out, ' + perUnit(later.cache) + ' cached');
        var name = el('div', {}, m.label, notes.length ? el('div', { class: 'hint', text: notes.join(' · ') }) : null);
        return [name, perUnit(m.now.input), perUnit(m.now.output), perUnit(m.now.cache)];
      }), [0, 1, 1, 1]));
      fill('search', table(['Models', 'Per 1,000 answers'], Object.keys(p.search).map(function (k) { return [p.search[k].label, perUnit(p.search[k].perThousand)]; }), [0, 1]));
      fill('maps', table(['Request', 'Per 1,000'], p.maps.map(function (m) { return [m.label, m.per_thousand ? perUnit(m.per_thousand) : 'free']; }), [0, 1]));
      fill('tts', table(['Voice', 'Per million characters'], p.tts.map(function (t) { return [t.label, perUnit(t.per_million)]; }), [0, 1]));
      var src = el('ul');
      Object.keys(p.sources).forEach(function (k) {
        var s = p.sources[k];
        src.appendChild(el('li', {}, el('a', { href: s.url, rel: 'noopener', text: s.name }), ' – read ' + s.read + (s.note ? '. ' + s.note : '')));
      });
      fill('sources', src);
    }).catch(function (e) { fill('examples', el('p', { class: 'bad', text: 'Prices could not be loaded: ' + e.message })); });
  }

  // ---- login
  function login() {
    var q = new URLSearchParams(location.search);
    if (q.get('link')) {
      $('linkMsg').hidden = false;
      $('linkMsg').textContent = q.get('link') === 'used' ? 'That sign-in link was already used or has expired. Make a new one in Billy Companion.' : 'That sign-in link could not be used here.';
    }
    if (!cfg.google_client_id) return;
    $('gisCard').hidden = false;
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = function () {
      window.google.accounts.id.initialize({
        client_id: cfg.google_client_id,
        callback: function (res) {
          msg('gisMsg', 'Signing in…');
          api('POST', '/v1/auth/google', { id_token: res.credential, web: true })
            .then(function () { location.href = '/account'; })
            .catch(function (e) { msg('gisMsg', e.message, true); });
        }
      });
      window.google.accounts.id.renderButton($('gisButton'), { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with' });
    };
    document.head.appendChild(s);
  }

  // ---- account
  function account() {
    var q = new URLSearchParams(location.search);
    if (q.get('paid')) { $('paidMsg').hidden = false; $('paidMsg').textContent = 'Thanks! Your credit appears here as soon as Stripe confirms the payment, usually within a minute.'; }
    if (q.get('cancelled')) { $('paidMsg').hidden = false; $('paidMsg').textContent = 'Payment cancelled. Nothing was charged.'; }
    if (q.get('paid') || q.get('cancelled')) history.replaceState(null, '', '/account');

    function load() {
      return Promise.all([api('GET', '/v1/me'), api('GET', '/v1/usage?days=30')]).then(function (res) { show(res[0], res[1]); });
    }
    function show(me, use) {
      var a = me.account;
      $('signedIn').hidden = false;
      $('balance').textContent = usd(a.balance_micros);
      $('balance').className = 'big' + (a.balance_micros <= 0 ? ' bad' : '');
      $('who').textContent = 'Signed in as ' + (a.email || 'your Google account') + '. Credit never expires.';
      $('today').textContent = 'Spent today: ' + usd(a.spent_today_micros) + ' of the ' + usd(a.daily_limit_micros) + ' daily limit.';
      $('flagMsg').hidden = !a.flag;
      if (a.flag === 'auto_topup_failed') $('flagMsg').textContent = 'Your last automatic top-up failed, so it is turned off. Add credit by hand, then turn it back on.';
      else if (a.flag) $('flagMsg').textContent = 'There is a problem with your account (' + a.flag + ').';
      $('minTopup').textContent = cents(cfg.min_topup_cents);
      $('amount').min = cfg.min_topup_cents / 100;
      $('autoOn').checked = a.auto.on;
      $('autoX').value = a.auto.amount_cents / 100;
      $('autoT').value = a.auto.threshold_cents / 100;
      $('autoY').value = a.auto.cap_cents / 100;
      $('autoUsed').textContent = 'This month: ' + cents(a.auto.month_used_cents) + ' added automatically' + (a.auto.pending ? ' (one top-up in progress)' : '') + '.' +
        (a.has_card ? '' : ' Your card is saved after your first top-up.');
      $('adminLink').hidden = !a.admin;
      fill('byApp', table(['App', 'Requests', 'Cost'], Object.keys(use.by_app).map(function (k) { return [APP[k] || k, use.by_app[k].requests, usd(use.by_app[k].micros)]; }), [0, 1, 1]));
      fill('byService', table(['Service', 'Requests', 'Cost'], Object.keys(use.by_service).map(function (k) { return [SERVICE[k] || k, use.by_service[k].requests, usd(use.by_service[k].micros)]; }), [0, 1, 1]));
      fill('payments', table(['Date', 'Kind', 'Paid', 'Stripe fee', 'Credit'], me.payments.map(function (p) {
        return [date(p.created_at), p.kind === 'auto' ? 'Automatic' : 'Top-up', cents(p.amount_cents), cents(p.fee_cents),
                usd(p.credit_micros) + (p.refunded_cents ? ' (refunded ' + cents(p.refunded_cents) + ')' : '')];
      }), [0, 0, 1, 1, 1]));
      var devs = el('div');
      if (!me.devices.length) devs.appendChild(el('p', { class: 'hint', text: 'No apps linked yet. Link them from Billy Companion.' }));
      me.devices.forEach(function (d) {
        devs.appendChild(el('div', { class: 'row' },
          el('div', { class: 'grow' }, el('b', { text: APP[d.app] || d.app }), d.label ? ' · ' + d.label : '',
            el('div', { class: 'hint', text: 'Linked ' + date(d.created_at) + ' · last used ' + date(d.last_used_at) })),
          el('button', { class: 'ghost', text: 'Remove', onclick: function (ev) {
            if (!confirm('Remove ' + (APP[d.app] || d.app) + '? It stops working until you link it again.')) return;
            ev.target.disabled = true;
            api('DELETE', '/v1/devices/' + d.id).then(load).catch(function (e) { msg('devMsg', e.message, true); ev.target.disabled = false; });
          } })));
      });
      fill('devices', devs);
      var open = me.refund_requests.filter(function (r) { return r.status === 'open'; })[0];
      if (open) { $('refund').disabled = true; msg('refundMsg', 'Refund requested on ' + date(open.at) + '. We\'ll be in touch.'); }
    }

    function feeEst() {
      var c = Math.round(Number($('amount').value) * 100);
      if (!isFinite(c) || c <= 0) { $('feeEst').textContent = ''; return; }
      var fee = Math.round(c * 0.029 + 30);
      $('feeEst').textContent = 'With a US card: about ' + cents(fee) + ' fee, about ' + cents(c - fee) + ' credit. The exact fee shows under Payments.';
    }
    $('amount').addEventListener('input', feeEst);
    feeEst();

    $('topup').addEventListener('click', function () {
      var c = Math.round(Number($('amount').value) * 100);
      if (!(c >= cfg.min_topup_cents)) { msg('topupMsg', 'The smallest top-up is ' + cents(cfg.min_topup_cents) + '.', true); return; }
      $('topup').disabled = true;
      msg('topupMsg', 'Opening the payment page…');
      api('POST', '/v1/billing/checkout', { amount_cents: c }).then(function (r) { location.href = r.url; })
        .catch(function (e) { msg('topupMsg', e.message, true); $('topup').disabled = false; });
    });
    $('autoSave').addEventListener('click', function () {
      api('POST', '/v1/billing/auto', {
        on: $('autoOn').checked, amount_cents: Math.round(Number($('autoX').value) * 100),
        threshold_cents: Math.round(Number($('autoT').value) * 100), cap_cents: Math.round(Number($('autoY').value) * 100)
      }).then(function () { msg('autoMsg', 'Saved.'); return load(); }).catch(function (e) { msg('autoMsg', e.message, true); });
    });
    $('refund').addEventListener('click', function () {
      $('refund').disabled = true;
      api('POST', '/v1/refund-request', { note: $('refundNote').value }).then(function () { msg('refundMsg', 'Refund requested. We\'ll be in touch by email.'); })
        .catch(function (e) { msg('refundMsg', e.message, true); $('refund').disabled = false; });
    });
    $('delConfirm').addEventListener('input', function () { $('delete').disabled = $('delConfirm').value.trim().toLowerCase() !== 'delete'; });
    $('delete').addEventListener('click', function () {
      $('delete').disabled = true;
      api('POST', '/v1/account/delete', { confirm: 'delete' }).then(function () { location.href = '/'; })
        .catch(function (e) { msg('delMsg', e.message, true); $('delete').disabled = false; });
    });
    $('signout').addEventListener('click', function () {
      api('POST', '/v1/auth/signout').then(function () { location.href = '/'; }, function () { location.href = '/'; });
    });

    load().catch(function (e) {
      if (e.status === 401) $('signedOut').hidden = false;
      else { $('signedOut').hidden = false; $('signedOut').firstChild.textContent = 'Your account could not be loaded: ' + e.message; }
    });
  }

  // ---- admin
  function admin() {
    api('GET', '/v1/admin/summary').then(function (s) {
      $('admin').hidden = false;
      fill('totals', table(['', ''], [
        ['Accounts', s.accounts + ' (' + s.active_30d + ' active in 30 days, ' + s.deleted_accounts + ' deleted)'],
        ['Balances held', usd(s.balances_micros)],
        ['Payments', s.payments.count + ' · ' + cents(s.payments.amount_cents) + ' paid, ' + cents(s.payments.fee_cents) + ' Stripe fees, ' + cents(s.payments.refunded_cents) + ' refunded'],
        ['Credit given', usd(s.payments.credit_micros)],
        ['Usage, 30 days', s.usage_30d.requests + ' requests · ' + usd(s.usage_30d.micros)]
      ]));
      fill('usage', table(['Service', 'Requests', 'Cost'], s.usage_30d.by_service.map(function (r) { return [SERVICE[r.service] || r.service, r.requests, usd(r.micros)]; }), [0, 1, 1]));
      fill('refunds', table(['Asked', 'Account', 'Balance then / now', 'Note', 'Status'], s.refund_requests.map(function (r) {
        var b = el('button', { class: 'ghost', text: r.status === 'open' ? 'Mark done' : 'Reopen', onclick: function () {
          api('POST', '/v1/admin/refunds/' + r.id, { status: r.status === 'open' ? 'done' : 'open' }).then(admin);
        } });
        return [date(r.at), '#' + r.account_id + ' ' + (r.email || '(deleted)') + (r.stripe_customer ? ' · ' + r.stripe_customer : ''),
                usd(r.balance_at_request) + ' / ' + (r.balance_now == null ? '–' : usd(r.balance_now)),
                (r.note || '') + (r.payments ? ' [payments: ' + r.payments + ']' : ''), el('span', {}, r.status + ' ', b)];
      })));
      fill('flagged', table(['Account', 'Flag', 'Balance'], s.flagged.map(function (f) { return ['#' + f.id + ' ' + (f.email || ''), f.flag, usd(f.balance_micros)]; })));
    }).catch(function () { $('denied').hidden = false; });
  }

  // ---- one-time link page: submit straight away (link previewers don't run scripts)
  function link() { var f = document.querySelector('form'); if (f) f.submit(); }

  api('GET', '/v1/config').then(function (c) { cfg = c; }, function () { cfg = { name: '', min_topup_cents: 500 }; }).then(function () {
    brand(cfg.name);
    ({ pricing: pricing, login: login, account: account, admin: admin, link: link }[page] || function () {})();
  });
})();
