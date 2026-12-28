export const results = { name: '004-results', sql: `
CREATE TABLE metric_points (
  brand_id TEXT NOT NULL,
  subject TEXT NOT NULL CHECK (subject IN ('account','post','stream','campaign')),
  subject_id TEXT NOT NULL,
  metric TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('day','total')),
  day TEXT NOT NULL,
  value REAL NOT NULL,
  source TEXT NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (subject, subject_id, metric, kind, day)
) STRICT;
` }
