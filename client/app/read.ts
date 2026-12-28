import { useRef, useState } from 'react'

/**
 * Nobody decides about something that they have not seen. While a newer version by somebody else is on the screen, `before` is what
 * this person has read and `theirs` the newest version that somebody else made, until they say that they have seen it. What they write
 * themselves meanwhile changes neither. `seen` is about the version on the screen, and `knows` about one that is just on its way there.
 * `print` holds everything that counts as a change, and `mine` says whether this person made a version.
 */
export function useRead<T extends { id: string }>(now: T | undefined, print: (one: T) => string, mine: (one: T) => boolean): { before: T | null; theirs: T | null; seen: () => void; knows: (one: T) => void } {
  const [known, setKnown] = useState<{ read: T; last: T; theirs: T | null; at: number } | null>(null)
  const newest = useRef(now)
  newest.current = now
  const same = (a: T, b: T) => a === b || print(a) === print(b)
  if (now && known?.read.id !== now.id) setKnown({ read: now, last: now, theirs: null, at: Date.now() })
  else if (now && known && !same(now, known.last)) {
    // Our own edit, or data that was old when it opened, needs no warning. What was unread before that stays unread.
    const own = mine(now)
    const fine = same(known.read, known.last) && (own || Date.now() - known.at < 1500)
    setKnown({ ...known, read: fine ? now : known.read, last: now, theirs: fine ? null : own ? known.theirs : now })
  }
  const knows = (one: T) => setKnown({ read: one, last: one, theirs: null, at: 0 })
  const unread = !!now && known?.read.id === now.id && !same(known.read, now)
  return {
    before: unread ? known!.read : null,
    theirs: unread ? known!.theirs : null,
    seen: () => newest.current && knows(newest.current),
    knows,
  }
}
