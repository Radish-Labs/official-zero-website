import { useState } from 'react'

/**
 * Nobody decides about something that they have not seen. While a newer version by somebody else is on the screen, `before` is what
 * this person has read, until they say that they have seen the new one. `print` holds everything that counts as a change, and `mine`
 * says whether this person made the newest version.
 */
export function useRead<T extends { id: string }>(now: T | undefined, print: (one: T) => string, mine: (one: T) => boolean): { before: T | null; seen: () => void } {
  const [known, setKnown] = useState<{ read: T; last: T; at: number } | null>(null)
  const same = (a: T, b: T) => a === b || print(a) === print(b)
  if (now && known?.read.id !== now.id) setKnown({ read: now, last: now, at: Date.now() })
  else if (now && known && !same(now, known.last)) {
    // Our own edit, or data that was old when it opened, needs no warning. What was unread before that stays unread.
    const fine = same(known.read, known.last) && (mine(now) || Date.now() - known.at < 1500)
    setKnown({ ...known, read: fine ? now : known.read, last: now })
  }
  return {
    before: now && known?.read.id === now.id && !same(known.read, now) ? known.read : null,
    seen: () => now && setKnown({ read: now, last: now, at: 0 }),
  }
}
