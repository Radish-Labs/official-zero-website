export const results = {
  name: '004-results',
  sql: `
-- Numbers from the networks, and from files that people import. 'day' is what happened on that day.
-- 'total' is the running total that was read on that day: the newest one counts, and the difference between two is the growth.
CREATE TABLE metric_points (
  brand_id TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (subject IN ('account','post','stream','campaign','link')),
  subject_id TEXT NOT NULL,
  account_id TEXT,                                 -- for posts and lives, so one account can be added up
  metric TEXT NOT NULL,                            -- a key of shared/metrics.ts
  kind TEXT NOT NULL CHECK (kind IN ('day','total')),
  day TEXT NOT NULL,
  value REAL NOT NULL,                             -- a number that nobody reported has no row at all
  source TEXT NOT NULL,                            -- buffer, meta, youtube, tiktok, demo; or by hand: file, person, assistant
  run INTEGER,                                     -- the file or the typed set it came with (sync_runs), so both can be taken back; empty: a network reported it
  read_at INTEGER NOT NULL,
  PRIMARY KEY (subject, subject_id, metric, kind, day)
) STRICT;
CREATE INDEX metric_points_brand ON metric_points (brand_id, subject, metric, day);
CREATE INDEX metric_points_run ON metric_points (run) WHERE run IS NOT NULL;

-- Which days a source really covered. A day without a row is unknown, not zero.
CREATE TABLE metric_coverage (
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  day TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  part INTEGER NOT NULL DEFAULT 0,                 -- 1: the day was not over, or the network still corrects it
  read_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, source, day)
) STRICT;

CREATE TABLE custom_metrics (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  name TEXT NOT NULL,
  formula TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'number',
  good TEXT NOT NULL DEFAULT '',                   -- up, down or nothing
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;

-- One row per visit to an outside service, so “last refresh” is a fact.
CREATE TABLE sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,                            -- executive, the provider of a connection, or file and typed for what came by hand
  scope TEXT NOT NULL DEFAULT '',                  -- the connection or account; empty for Executive
  brand_id TEXT,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  state TEXT NOT NULL CHECK (state IN ('running','ok','part','failed')),
  note TEXT NOT NULL DEFAULT '',
  counts TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX sync_runs_source ON sync_runs (source, scope, id);

-- ---- A copy of what Executive knows. It is only ever written by the sync, and Executive stays the source of truth. ----

CREATE TABLE ex_orders (
  order_id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,                          -- zero_website, jenang_gemi_website
  created_at INTEGER NOT NULL,
  paid_at INTEGER NOT NULL,
  day TEXT NOT NULL,                               -- the Jakarta day of the payment
  net INTEGER NOT NULL,                            -- products after discount and voucher, without shipping
  customer TEXT NOT NULL CHECK (customer IN ('new','repeat','unknown')),
  matched_by TEXT NOT NULL DEFAULT '',             -- phone, name or nothing
  affiliate INTEGER NOT NULL DEFAULT 0,
  link_code TEXT NOT NULL DEFAULT '',              -- the claim that travelled with the checkout
  campaign_ref TEXT NOT NULL DEFAULT '',           -- the utm_campaign, for links that lost their code
  touched_at INTEGER,
  first_link TEXT NOT NULL DEFAULT '',
  landing TEXT NOT NULL DEFAULT '',
  referrer TEXT NOT NULL DEFAULT '',
  campaign_id TEXT,                                -- who gets the credit, worked out by modules/profit/attribution.ts
  link_id TEXT,
  credit TEXT NOT NULL DEFAULT 'none',             -- link, campaign, person or none
  credit_note TEXT NOT NULL DEFAULT '',
  returned_units INTEGER NOT NULL DEFAULT 0,
  digest TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  gone_at INTEGER                                  -- Executive no longer lists it
) STRICT;
CREATE INDEX ex_orders_day ON ex_orders (day);
CREATE INDEX ex_orders_campaign ON ex_orders (campaign_id, day);

CREATE TABLE ex_lines (
  order_id TEXT NOT NULL,
  line INTEGER NOT NULL,
  brand_id TEXT NOT NULL,                          -- '' when Executive does not know the brand of the SKU
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  net INTEGER NOT NULL,
  cost INTEGER,                                    -- null: no product cost is known
  packing INTEGER,
  variable INTEGER,
  PRIMARY KEY (order_id, line)
) STRICT;
CREATE INDEX ex_lines_brand ON ex_lines (brand_id);

CREATE TABLE ex_refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL DEFAULT '',               -- '' when the refund names no order that we know
  brand_id TEXT NOT NULL DEFAULT '',
  day TEXT NOT NULL,
  amount INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  seen_at INTEGER NOT NULL
) STRICT;
CREATE INDEX ex_refunds_order ON ex_refunds (order_id);

-- Everything a brand sold, per day and channel, marketplaces included.
CREATE TABLE ex_sales (
  day TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  channel TEXT NOT NULL,                           -- website, shopee, tiktok, whatsapp, walk_in, partner
  orders INTEGER,
  units INTEGER NOT NULL,
  net INTEGER NOT NULL,
  cost INTEGER,
  packing INTEGER,
  variable INTEGER,
  units_without_cost INTEGER NOT NULL DEFAULT 0,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (day, brand_id, channel)
) STRICT;

CREATE TABLE ex_spend (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,                          -- '' for a charge that several brands share or nobody assigned
  day TEXT NOT NULL,
  month TEXT NOT NULL,
  kind TEXT NOT NULL,                              -- ads, campaign_cost, deposit, tax
  channel TEXT NOT NULL DEFAULT '',                -- meta, tiktok, google, shopee …
  label TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,
  counted INTEGER NOT NULL,                        -- 0: shown, but not a cost (a wallet top-up, a void, the payment of a bill)
  why TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'posted',            -- posted, void, pending
  source TEXT NOT NULL DEFAULT '',                 -- accounting, wallet, import
  counts_on TEXT NOT NULL,                         -- the day, or the nearest day of the month in which Profit and Loss counts it
  no_campaign INTEGER NOT NULL DEFAULT 0,          -- 1: somebody said in Executive that the rest belongs to no campaign
  digest TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  gone_at INTEGER
) STRICT;
CREATE INDEX ex_spend_day ON ex_spend (counts_on);

CREATE TABLE ex_allocations (
  spend_id TEXT NOT NULL,
  campaign_code TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  campaign_id TEXT,                                -- null while the code is unknown here
  amount INTEGER NOT NULL,
  PRIMARY KEY (spend_id, campaign_code)
) STRICT;
CREATE INDEX ex_allocations_campaign ON ex_allocations (campaign_id);

-- Bills that nobody has paid yet. They are a promise and not a cost: a bill counts when it is paid.
CREATE TABLE ex_committed (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,
  due TEXT NOT NULL DEFAULT '',
  allocations TEXT NOT NULL DEFAULT '[]',          -- the same shape as in the feed
  seen_at INTEGER NOT NULL
) STRICT;

-- Profit and Loss of the whole company, per month, as Executive shows it.
CREATE TABLE ex_months (
  month TEXT PRIMARY KEY,
  data TEXT NOT NULL,                              -- the lines of the statement as JSON
  net_profit INTEGER,
  complete INTEGER NOT NULL DEFAULT 0,
  why TEXT NOT NULL DEFAULT '',
  seen_at INTEGER NOT NULL
) STRICT;

-- Parts of a period that Executive itself says are incomplete, such as a wallet file that was not imported yet.
CREATE TABLE ex_gaps (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  month TEXT NOT NULL,
  note TEXT NOT NULL,
  seen_at INTEGER NOT NULL
) STRICT;

-- A person may give an order without a link to a campaign. This survives every sync. An order can hold products of two brands, and each
-- team decides, reads and takes back for itself.
CREATE TABLE order_credits (
  order_id TEXT NOT NULL,
  brand_id TEXT NOT NULL,
  campaign_id TEXT,                                -- null: looked at, and it belongs to no campaign
  note TEXT NOT NULL,
  by TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (order_id, brand_id)
) STRICT;
`,
}
