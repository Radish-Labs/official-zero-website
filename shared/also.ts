type Part = { id: string }
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
const isRecord = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null && !Array.isArray(one)
const isParts = (list: unknown): list is Part[] => Array.isArray(list) && list.every((one) => isRecord(one) && typeof one.id === 'string')

/**
 * What changed on the way from one version to the next, done to a third one as well. It goes field by field, and in a list whose parts
 * have an id, such as the blocks of a page, part by part.
 */
export function also<T>(third: T, from: T, to: T): T {
  if (same(from, to)) return third
  if (isParts(third) && isParts(from) && isParts(to)) return parts(third, from, to) as T
  if (!isRecord(third) || !isRecord(from) || !isRecord(to)) return to
  const next: Record<string, unknown> = { ...third }
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) next[key] = also(third[key], from[key], to[key])
  return next as T
}

function parts(third: Part[], from: Part[], to: Part[]): Part[] {
  const [old, now] = [from, to].map((list) => new Map(list.map((one) => [one.id, one])))
  const next = third.filter(({ id }) => now.has(id) || !old.has(id)).map((one) => (old.has(one.id) ? also(one, old.get(one.id)!, now.get(one.id)!) : one))
  const order = (list: Part[], other: Map<string, Part>) => list.filter(({ id }) => other.has(id)).map(({ id }) => id)
  const moved = !same(order(from, now), order(to, old))
  if (moved) {
    // The parts that both know take the new order among each other. Everything else stays where it is.
    const known = next.filter(({ id }) => now.has(id)).sort((a, b) => to.findIndex(({ id }) => id === a.id) - to.findIndex(({ id }) => id === b.id))
    for (const [i, one] of next.entries()) if (now.has(one.id)) next[i] = known.shift()!
  }
  for (const [i, one] of to.entries()) {
    if (old.has(one.id) || next.some(({ id }) => id === one.id)) continue
    const before = to.slice(0, i).findLast(({ id }) => next.some((other) => other.id === id))
    next.splice(before ? next.findIndex(({ id }) => id === before.id) + 1 : 0, 0, one)
  }
  return next
}
