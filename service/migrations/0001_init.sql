-- Watch Hub schema. Money is integer micro-dollars (1,000,000 = $1) or integer cents where Stripe is involved.

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  google_sub TEXT UNIQUE,                 -- NULL once the account is deleted
  email TEXT,                             -- for billing only; NULL once deleted
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  balance_micros INTEGER NOT NULL DEFAULT 0,
  spend_day TEXT,                         -- UTC day of spend_day_micros, 'YYYY-MM-DD'
  spend_day_micros INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT,
  stripe_pm TEXT,                         -- saved card for auto top-up
  auto_on INTEGER NOT NULL DEFAULT 0,
  auto_amount_cents INTEGER NOT NULL DEFAULT 1000,     -- X
  auto_threshold_cents INTEGER NOT NULL DEFAULT 200,   -- top up when balance drops below this
  auto_cap_cents INTEGER NOT NULL DEFAULT 3000,        -- Y: most auto top-up per calendar month
  auto_month TEXT,                        -- UTC month of auto_month_cents, 'YYYY-MM'
  auto_month_cents INTEGER NOT NULL DEFAULT 0,
  auto_pending_at INTEGER,                -- set while an auto top-up is claimed and not yet settled
  auto_pending_pi TEXT,
  flag TEXT                               -- e.g. 'auto_topup_failed'
);

CREATE TABLE sessions (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('app', 'web')),
  hash TEXT NOT NULL UNIQUE,              -- SHA-256 of the token; the token itself is never stored
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX sessions_account ON sessions(account_id);

CREATE TABLE devices (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  app TEXT NOT NULL CHECK (app IN ('face', 'billy', 'maps')),
  label TEXT,
  hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER,
  rl_win INTEGER NOT NULL DEFAULT 0,      -- rate limit: current minute and requests in it
  rl_n INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX devices_account ON devices(account_id);

CREATE TABLE web_links (
  hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

-- Every change to a balance. Kept (anonymized with the account) when an account is deleted.
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('use', 'topup', 'auto', 'refund', 'adjust')),
  app TEXT,
  service TEXT,
  sku TEXT,
  units INTEGER,
  micros INTEGER NOT NULL,                -- signed: use and refund are negative
  device_id INTEGER,
  ref TEXT                                -- Stripe PaymentIntent id for money rows
);
CREATE INDEX ledger_account_at ON ledger(account_id, at);
CREATE INDEX ledger_kind_at ON ledger(kind, at);

CREATE TABLE payments (
  pi TEXT PRIMARY KEY,                    -- Stripe PaymentIntent id: one credit per payment
  account_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('topup', 'auto')),
  amount_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL,
  credit_micros INTEGER NOT NULL,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  refunded_micros INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX payments_account ON payments(account_id);

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  at INTEGER NOT NULL
);

CREATE TABLE refund_requests (
  id INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL,
  at INTEGER NOT NULL,
  balance_micros INTEGER NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  done_at INTEGER
);
