export const agents = {
  name: '005-agents',
  sql: `
-- Apps that asked to connect, such as Claude and ChatGPT.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,                             -- an address when the app describes itself there, otherwise ours
  name TEXT NOT NULL,
  redirects TEXT NOT NULL,                         -- exact addresses
  info TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

CREATE TABLE oauth_codes (
  id TEXT PRIMARY KEY,                             -- digest
  grant_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  redirect TEXT NOT NULL,
  challenge TEXT NOT NULL,                         -- PKCE, S256 only
  resource TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
) STRICT;

-- What a person allowed: one app, some brands, some scopes, until a date or until they take it back.
CREATE TABLE agent_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL REFERENCES oauth_clients(id),
  name TEXT NOT NULL,
  via TEXT NOT NULL DEFAULT '',                    -- where the app lives: claude.ai, chatgpt.com or local
  brands TEXT NOT NULL,
  scopes TEXT NOT NULL,
  replaces TEXT NOT NULL DEFAULT '[]',             -- earlier connections that end once this one works
  created_at INTEGER NOT NULL,
  connected_at INTEGER,                            -- null until the app picked up its first key
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  calls INTEGER NOT NULL DEFAULT 0,
  revoked_at INTEGER,
  revoked_by TEXT
) STRICT;
CREATE INDEX agent_grants_user ON agent_grants (user_id);

CREATE TABLE agent_tokens (
  id TEXT PRIMARY KEY,                             -- digest
  grant_id TEXT NOT NULL REFERENCES agent_grants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('access','refresh')),
  resource TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER                                  -- a refresh token works once; a second use ends the grant
) STRICT;
CREATE INDEX agent_tokens_grant ON agent_tokens (grant_id);

-- Every tool call, also the ones that were refused.
CREATE TABLE agent_calls (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  grant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  brand_id TEXT,
  tool TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',                 -- the ids that the call named, never its texts
  ok INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',                   -- why not: JSON [sentence, {parts}], so that it can be shown in two languages
  ms INTEGER NOT NULL
) STRICT;
CREATE INDEX agent_calls_grant ON agent_calls (grant_id, id);
`,
}
