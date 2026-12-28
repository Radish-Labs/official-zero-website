/** The first characters of a text. An emoji counts as one character and is never cut in half. */
export const cut = (text: string, max: number): string => [...text].slice(0, max).join('')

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
