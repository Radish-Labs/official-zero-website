export const campaigns = {
  name: '003-campaigns',
  sql: `
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  code TEXT NOT NULL UNIQUE,                       -- ZERO-0012. It never changes and is never given out again
  name TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT 'sales',              -- sales, launch, traffic, awareness, retention
  status TEXT NOT NULL CHECK (status IN ('draft','active','paused','ended')),
  starts_on TEXT,                                  -- Jakarta days
  ends_on TEXT,
  budget INTEGER,                                  -- rupiah; null means that nobody set one
  target_roas REAL,
  brief TEXT NOT NULL DEFAULT '',
  page_id TEXT REFERENCES pages(id),               -- the usual landing page; each link may use another one
  landing_url TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  shared_version INTEGER NOT NULL DEFAULT 0        -- the version that Executive has confirmed
) STRICT;
CREATE UNIQUE INDEX campaigns_seq ON campaigns (brand_id, seq);
CREATE INDEX campaigns_brand ON campaigns (brand_id, status);

-- One row per placement. The code travels in the address as mk=… and is what an order is matched with.
CREATE TABLE links (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  placement TEXT NOT NULL,                         -- bio, post, story, live, ad, creator, whatsapp, email, print, other
  platform TEXT NOT NULL DEFAULT '',
  account_id TEXT REFERENCES accounts(id),
  asset_id TEXT REFERENCES assets(id),             -- the creative
  dest_kind TEXT NOT NULL CHECK (dest_kind IN ('page','url','marketplace','whatsapp')),
  dest_url TEXT NOT NULL,                          -- where people end up, without tracking
  page_id TEXT REFERENCES pages(id),
  utm_source TEXT NOT NULL,
  utm_medium TEXT NOT NULL,
  utm_campaign TEXT NOT NULL,
  utm_content TEXT NOT NULL DEFAULT '',
  utm_term TEXT NOT NULL DEFAULT '',
  budget INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','off')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX links_campaign ON links (campaign_id);
CREATE INDEX links_brand ON links (brand_id, status);

-- What the two websites count: visits, carts, checkouts, handoffs. Only totals per day are kept, never a person.
CREATE TABLE site_counts (
  brand_id TEXT NOT NULL,
  day TEXT NOT NULL,
  link_code TEXT NOT NULL DEFAULT '',              -- '' when nobody clicked one of our links in the last 30 days
  event TEXT NOT NULL,                             -- visit, product, cart, checkout, handoff; refused: more than people send, so not counted
  page_id TEXT NOT NULL DEFAULT '',                -- the landing page or article, when it was one of ours
  n INTEGER NOT NULL,
  PRIMARY KEY (brand_id, day, link_code, event, page_id)
) STRICT;

-- Digests that stop one visit from counting twice. They are thrown away after two days.
CREATE TABLE site_marks (id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
CREATE INDEX site_marks_at ON site_marks (at);
`,
}
