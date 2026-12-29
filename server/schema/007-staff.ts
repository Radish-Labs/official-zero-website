/** One sign-in for all Zero Foods Dashboards. The accounts live in Executive; this links them to the people here. */
export const staff = {
  name: '007-staff',
  sql: `
ALTER TABLE users ADD COLUMN staff_id TEXT;            -- the account in Executive
ALTER TABLE users ADD COLUMN staff_watch TEXT;         -- sealed: asks Executive about this person while no browser is open
ALTER TABLE users ADD COLUMN staff_checked_at INTEGER; -- when Executive last answered about this person
CREATE UNIQUE INDEX users_staff ON users (staff_id) WHERE staff_id IS NOT NULL;

ALTER TABLE sessions ADD COLUMN pass TEXT;             -- sealed: the sign-in at Executive that this session belongs to
ALTER TABLE sessions ADD COLUMN checked_at INTEGER;    -- when Executive last answered about it
`,
}
