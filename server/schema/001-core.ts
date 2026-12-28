export const core = {
  name: '001-core',
  sql: `
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  login TEXT NOT NULL UNIQUE COLLATE NOCASE,       -- an email address or a short username
  name TEXT NOT NULL,
  password TEXT,                                   -- null until the invitation is used
  is_owner INTEGER NOT NULL DEFAULT 0,
  lang TEXT NOT NULL DEFAULT '',                   -- '', 'en' or 'id'
  created_at INTEGER NOT NULL,
  seen_at INTEGER,
  disabled_at INTEGER
) STRICT;

CREATE TABLE memberships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brand_id TEXT NOT NULL CHECK (brand_id IN ('zero','jenang-gemi','zfit')),
  role TEXT NOT NULL CHECK (role IN ('viewer','creator','approver','manager')),
  profit INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, brand_id)
) STRICT;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                             -- digest of the cookie
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,                      -- digest of the link
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('join','reset')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE TABLE limits (id TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT;

CREATE TABLE settings (
  brand_id TEXT NOT NULL,                          -- '' for the whole dashboard
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (brand_id, name)
) STRICT;

CREATE TABLE pulses (
  brand_id TEXT NOT NULL,
  area TEXT NOT NULL,
  version INTEGER NOT NULL,
  PRIMARY KEY (brand_id, area)
) STRICT;

CREATE TABLE jobs (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  error TEXT
) STRICT;
CREATE INDEX jobs_due ON jobs (run_at);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  brand_id TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  user_id TEXT,                                    -- the person behind an agent
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  target_name TEXT NOT NULL,
  note TEXT NOT NULL,
  detail TEXT
) STRICT;
CREATE INDEX audit_brand ON audit_log (brand_id, at, id);
CREATE INDEX audit_target ON audit_log (target_type, target_id, id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'The activity log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'The activity log is append-only'); END;
`,
}
