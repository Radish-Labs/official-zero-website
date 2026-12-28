/** The first characters of a text. An emoji counts as one character and is never cut in half. */
export const cut = (text: string, max: number): string => [...text].slice(0, max).join('')

/**
 * “zerofoods.demo · Live · Sat, 26 Dec, 12:01”. The line may break between two parts, not inside one. Only a part that is a sentence by
 * itself, such as “Tidak ada lagi yang perlu ditinjau”, may break too, or its end would be cut off on a small phone.
 */
export const inParts = (...parts: (string | false | null | undefined)[]): string =>
  parts.map((part) => part && (part.length > 30 ? part : part.replaceAll(' ', '\u00a0'))).filter(Boolean).join(' · ')

/** “Text:” with nothing behind it. The buttons above a note write such a topic, and then somebody forgets to go on. */
const isTopic = (line: string) => /^[^:]{1,24}:$/.test(line.trim())
/** Whether a note says anything besides its topics. A topic alone does not tell a writer what to change. */
export const saysMore = (note: string): boolean => note.split('\n').filter((line) => !isTopic(line)).join('').trim().length >= 2
/** A topic with nothing behind it is a plain word: “Stock”, not “Stock:”. */
export const tidyNote = (note: string): string => note.split('\n').map((line) => (isTopic(line) ? line.trim().slice(0, -1).trimEnd() : line)).join('\n')

/** Things that our sentences count. */
const COUNTED = /\{(\w+)\} ((?:[a-z]+ )?)(account|character|column|day|file|follower|hour|link|minute|order|photo|picture|post|product|second|slide|time|view|viewer)s\b/g

/**
 * Puts the changing parts into a sentence. A part that nobody gave stays as {name}, so the mistake can be seen. English sentences are
 * written for several things: with exactly one, the word after the number loses its s, as in “1 order”.
 */
export function fill(line: string, vars: Record<string, string | number | undefined> = {}, write: (value: string | number) => string = String): string {
  return line
    .replace(COUNTED, (whole, key, between, thing) => (String(vars[key]) === '1' ? `{${key}} ${between}${thing}` : whole))
    .replace(/\{(\w+)\}/g, (whole, key) => (vars[key] === undefined ? whole : write(vars[key]!)))
}
