/** What people were told after a change, for a day. The same change sent again gets the same answer: see server/core/once.ts. */
export const answers = {
  name: '006-answers',
  sql: `
CREATE TABLE answers (
  place TEXT NOT NULL,                             -- digest of the person and the address
  key TEXT NOT NULL,                               -- digest of what the page made up for this one change
  at INTEGER NOT NULL,
  answer TEXT,                                     -- sealed, because it can hold an invitation; null while the work is running
  PRIMARY KEY (place, key)
) STRICT;
`,
}
