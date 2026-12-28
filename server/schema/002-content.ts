export const content = {
  name: '002-content',
  sql: `
-- Where something can be published. Several brands can share one Buffer key; brand_id is empty then.
CREATE TABLE connections (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL,                          -- buffer, youtube, facebook, instagram, tiktok, executive, site
  label TEXT NOT NULL,
  secret TEXT,                                     -- sealed, never sent to a browser or an agent
  info TEXT NOT NULL DEFAULT '{}',                 -- what is safe to show
  state TEXT NOT NULL DEFAULT 'new',               -- new, ok, trouble, off
  trouble TEXT NOT NULL DEFAULT '',                -- key, rights, page, plan, paused, busy, silent, …
  checked_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
) STRICT;

-- One social account of one brand. It works for planning before anything is connected.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  handle TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  connection_id TEXT REFERENCES connections(id),
  external_id TEXT,                                -- the channel at the provider
  external TEXT NOT NULL DEFAULT '{}',
  auto_publish INTEGER NOT NULL DEFAULT 0,         -- off until a brand manager switches it on
  slots TEXT NOT NULL DEFAULT '[]',                -- usual times, ['11:30','19:00']
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  archived_at INTEGER
) STRICT;
CREATE INDEX accounts_brand ON accounts (brand_id);
-- A channel belongs to one brand only. This is what keeps a ZERO post off a Jenang Gemi page.
CREATE UNIQUE INDEX accounts_channel ON accounts (connection_id, external_id) WHERE external_id IS NOT NULL AND archived_at IS NULL;

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','document')),
  mime TEXT NOT NULL,
  ext TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_ms INTEGER,
  codec TEXT,
  audio INTEGER,
  title TEXT NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  thumb INTEGER NOT NULL DEFAULT 0,                -- 1 when a small picture exists beside the file
  poster INTEGER NOT NULL DEFAULT 0,               -- 1 when a large still exists (videos)
  created_by TEXT NOT NULL,                        -- stamp
  created_at INTEGER NOT NULL,
  archived_at INTEGER,
  UNIQUE (brand_id, sha256)
) STRICT;
CREATE INDEX assets_brand ON assets (brand_id, created_at);

CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  actor TEXT NOT NULL,                             -- stamp
  name TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  received INTEGER NOT NULL DEFAULT 0,
  begun_at INTEGER,                                -- the first byte came. Until then it is a promise that takes no room
  token TEXT,                                      -- digest, for the one-time link that an agent gets
  meta TEXT NOT NULL DEFAULT '{}',
  asset_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

-- One post goes to one account. The same content for three accounts is three posts with one set_id.
CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  set_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  format TEXT NOT NULL,                            -- feed, carousel, reel, story, short, video, text
  title TEXT NOT NULL,                             -- the working name; also the public title on YouTube
  caption TEXT NOT NULL DEFAULT '',
  first_comment TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  options TEXT NOT NULL DEFAULT '{}',              -- platform extras
  campaign_id TEXT,
  link_id TEXT,
  scheduled_at INTEGER,                            -- null: no date yet
  status TEXT NOT NULL CHECK (status IN ('draft','review','sent_back','hold','approved')),
  hold_from TEXT,                                  -- the status to return to
  revision INTEGER NOT NULL DEFAULT 1,             -- goes up with every material change
  digest TEXT NOT NULL,                            -- of the material content of this revision
  seen_revision INTEGER NOT NULL DEFAULT 0,        -- the last one that a reviewer decided on; a later one is marked Changed
  approved_revision INTEGER,
  approved_digest TEXT,
  approved_by TEXT,                                -- stamp, always a person
  approved_at INTEGER,
  note TEXT NOT NULL DEFAULT '',                   -- the reviewer's note while the post is sent back or on hold
  note_by TEXT,
  note_at INTEGER,
  reply TEXT NOT NULL DEFAULT '',                  -- what the writer or agent changed
  reply_by TEXT,
  reply_at INTEGER,
  proposed_at INTEGER,                             -- another time that somebody suggests for an approved post
  proposed_by TEXT,
  proposed_note TEXT NOT NULL DEFAULT '',
  delivery TEXT NOT NULL DEFAULT 'none'
    CHECK (delivery IN ('none','waiting','sending','unsure','scheduled','live','failed')),
  delivery_code TEXT NOT NULL DEFAULT '',
  delivery_note TEXT NOT NULL DEFAULT '',
  live_at INTEGER,
  live_url TEXT NOT NULL DEFAULT '',
  external_id TEXT,                                -- the post at the platform or at Buffer
  taken_back_at INTEGER,                           -- a person took it back, so auto-publish leaves it alone until a person schedules or approves it
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1               -- goes up with every write, so two people never overwrite each other
) STRICT;
CREATE INDEX posts_brand ON posts (brand_id, scheduled_at);
CREATE INDEX posts_set ON posts (set_id);
CREATE INDEX posts_status ON posts (brand_id, status, delivery);
CREATE INDEX posts_campaign ON posts (campaign_id);

CREATE TABLE post_media (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  asset_id TEXT NOT NULL REFERENCES assets(id),
  alt TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (post_id, position)
) STRICT;
CREATE INDEX post_media_asset ON post_media (asset_id);

-- Every revision in full, so a reviewer can compare and an approval always points at something that still exists.
CREATE TABLE post_revisions (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  brand_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  content TEXT NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, revision)
) STRICT;

CREATE TABLE post_events (
  id INTEGER PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  data TEXT,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX post_events_post ON post_events (post_id, id);

-- The outbox. One open row per post, written before anything is sent, so a crash can never lead to a second copy.
CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id),
  brand_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  connection_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  digest TEXT NOT NULL,                            -- must equal the approved digest at the moment of sending
  mode TEXT NOT NULL CHECK (mode IN ('time','now')),
  due_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('waiting','sending','unsure','handed','sent','failed','recalled')),
  external_id TEXT,
  content TEXT NOT NULL,                           -- exactly what was approved and sent
  uploads TEXT NOT NULL DEFAULT '{}',              -- files that the provider already has
  since INTEGER,                                   -- when we started an attempt that has no clear answer yet
  tries INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER,
  code TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  live_at INTEGER,
  live_url TEXT NOT NULL DEFAULT '',
  asked_by TEXT NOT NULL,                          -- stamp: a person, or auto-publish
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE UNIQUE INDEX deliveries_open ON deliveries (post_id) WHERE state IN ('waiting','sending','unsure','handed');
CREATE UNIQUE INDEX deliveries_external ON deliveries (connection_id, external_id) WHERE external_id IS NOT NULL;
CREATE INDEX deliveries_state ON deliveries (state, next_at);

-- Landing pages and articles, made of blocks.
CREATE TABLE pages (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  site TEXT NOT NULL,                              -- the website it goes to; ZERO and ZFIT share one, so they share addresses too
  kind TEXT NOT NULL CHECK (kind IN ('landing','article')),
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','review','sent_back','approved')),
  revision INTEGER NOT NULL DEFAULT 1,
  digest TEXT NOT NULL,
  seen_revision INTEGER NOT NULL DEFAULT 0,
  approved_revision INTEGER,
  approved_digest TEXT,
  approved_by TEXT,
  approved_at INTEGER,
  live_revision INTEGER,                           -- null: not online
  live_at INTEGER,
  live_by TEXT,
  first_live_at INTEGER,
  live_check TEXT NOT NULL DEFAULT '',             -- what the website really showed: ok, old, missing, silent, gone, still
  live_checked_at INTEGER,
  campaign_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  note_by TEXT,
  note_at INTEGER,
  reply TEXT NOT NULL DEFAULT '',
  reply_by TEXT,
  reply_at INTEGER,
  preview TEXT NOT NULL,                           -- random part of the preview address
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE UNIQUE INDEX pages_slug ON pages (site, kind, slug) WHERE archived_at IS NULL;

CREATE TABLE page_revisions (
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  brand_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  content TEXT NOT NULL,                           -- the whole document: title, SEO fields and blocks
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (page_id, revision)
) STRICT;

CREATE TABLE page_events (
  id INTEGER PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  data TEXT,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX page_events_page ON page_events (page_id, id);

CREATE TABLE streams (
  id TEXT PRIMARY KEY,
  brand_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  campaign_id TEXT,
  link_id TEXT,
  host TEXT NOT NULL DEFAULT '',                   -- who is in front of the camera
  rundown TEXT NOT NULL DEFAULT '[]',              -- [{ at: minutes, what, sku }]
  starts_at INTEGER NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 60,
  cover_asset_id TEXT,
  privacy TEXT NOT NULL DEFAULT 'public',
  checks TEXT NOT NULL DEFAULT '{}',               -- readiness items that a person ticked
  state TEXT NOT NULL CHECK (state IN ('planned','created','ready','live','ended','cancelled','failed')),
  external_id TEXT,                                -- broadcast at the platform
  external TEXT NOT NULL DEFAULT '{}',             -- what the platform last said
  ingest TEXT,                                     -- sealed: server address and stream key
  watch_url TEXT NOT NULL DEFAULT '',
  trouble TEXT NOT NULL DEFAULT '',
  started_at INTEGER,
  ended_at INTEGER,
  results TEXT NOT NULL DEFAULT '{}',              -- { metric: { value, source, at } }
  notes TEXT NOT NULL DEFAULT '',                  -- what worked, written after the live
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX streams_brand ON streams (brand_id, starts_at);
CREATE INDEX streams_account ON streams (account_id);

CREATE TABLE stream_events (
  id INTEGER PRIMARY KEY,
  stream_id TEXT NOT NULL REFERENCES streams(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  data TEXT,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX stream_events_stream ON stream_events (stream_id, id);

-- Somebody went to Google or Facebook to connect an account and has not come back yet. Each row works once, for the same session.
CREATE TABLE connect_visits (
  id TEXT PRIMARY KEY,                             -- digest of the state that travels with the visit
  brand_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  account_id TEXT,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  verifier TEXT NOT NULL,                          -- PKCE, sealed
  back TEXT NOT NULL,                              -- the page to return to
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
`,
}
