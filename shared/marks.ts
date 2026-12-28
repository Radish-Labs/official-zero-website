/**
 * Text from ChatGPT or Claude brings its formatting along, such as ** around bold words. No network turns such marks into bold letters, so
 * people would see them. Hashtags, prices, links, names with underscores, a line of ___ and lists with - are no marks and stay.
 */
type Mark = { find: RegExp; left: string | ((...found: string[]) => string); name?: string }

/** A mark around words stands before a word, and not inside one. So __/__/____, (*_*) and @__zero__ stay. */
const AROUND = (mark: string, inside: string) =>
  new RegExp(String.raw`(?<![\p{L}\p{N}_*\\/@#.&=?%-])${mark}(?=[\p{L}\p{N}\p{Extended_Pictographic}“"‘'(#@\uffff])(${inside}{0,500}?[^\s_*])${mark}(?![\p{L}\p{N}_*])`, 'gu')

/** Where bold words can begin. The stars of a footnote stand right behind 50% or before a comma, and those of a hidden price before .000 or %. */
const BOLD = String.raw`(?<![\p{L}\p{N}*%)\]”’])(\*{2,3})(?=[^\s*,;%)\]”’])(?!\.\d)`
/** Anything in a paragraph that is no such mark. */
const PLAIN = String.raw`(?:[^*\n]|\*(?!\*)|\n(?![ \t]*\n))`

/** What can stand between bold words and the edge of their line: an emoji, a quote, a full stop. */
const EDGE = String.raw`[^\p{L}\p{N}\n]{0,12}`

/** Nobody writes these for another reason. */
const SURE: Mark[] = [
  // The first and the last line of a block, as ``` or as ChatGPT marks a text for a network. What is between them stays.
  { find: /^[ \t]*(?:```[\w-]*|:::\w*(?:\{[^}\n]*\})?)[ \t]*\n|(?:^|\n)[ \t]*(?:```[\w-]*|:::)[ \t]*$/gm, left: '' },
  // Where it read something.
  { find: / ?:contentReference\[oaicite:\d+\]\{index=\d+\}| ?【[^】\n]{0,100}†[^】\n]{0,100}】/g, left: '', name: '【 】' },
  // Jum`at and do`a have it instead of an apostrophe.
  { find: /(?<![\p{L}\p{N}`])(`+)(?=[^\s`])([^`\n]{0,500}[^\s`])\1(?![\p{L}\p{N}`])/gu, left: '$2' },
  // “# kopi #teh” are hashtags with a slip, and ## PROMO ## is a decoration.
  { find: /^[ \t]{0,3}(?:#(?=[^#\n]*$)|#{2,6}(?![^\n]*#[ \t]*$))[ \t]+(?=\S)/gm, left: '' },
  // The winners of a giveaway are @si**ta and 0812**5678, so these are no marks inside a word either. They may stand around anything.
  { find: new RegExp(String.raw`${BOLD}([^\n]{0,500}?\S)\1(?!\*)`, 'gu'), left: '$2' },
  // Bold words can go on in the next line, but not over an empty line or into a list. They fill their lines then: a star in the middle of
  // one is part of a hidden name or price. When one of the stars in a paragraph has no partner, all of them belong to footnotes.
  {
    find: new RegExp(String.raw`(?<=^|\n[ \t]*\n)(?:${PLAIN}*(?<=(?:^|\n)${EDGE})${BOLD}(?!${PLAIN}*\n[ \t]*(?:[-+*•]|\d+[.)])[ ])${PLAIN}+(?<=\S)\1(?!\*)(?=${EDGE}(?:\n|$)))+${PLAIN}*(?=\n[ \t]*\n|$)`, 'gu'),
    left: (paragraph) => paragraph.replace(/\*{2,3}/g, ''),
    name: '**',
  },
  { find: AROUND('__', String.raw`[^\n]`), left: '$1' },
  { find: /!?\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]{1,2000})\)/g, left: (_, words, link) => (link.includes(words.trim()) ? link : `${words} (${link})`), name: '[ ]( )' },
  { find: /\\(?=[#_][\p{L}\p{N}])/gu, left: '' },
]
/** *One star* is bold in WhatsApp, and *sruput* is a sound. They only are marks in a text that has others as well. */
const UNSURE: Mark[] = ['\\*', '_'].map((mark) => ({ find: AROUND(mark, '[^*_\\n]'), left: '$1' }))

const without = (text: string, marks: Mark[]) => marks.reduce((rest, { find, left }) => rest.replace(find, left as string), text)

// A star with a backslash before it is meant as a star, as in 50%\*. A sign that no text has holds its place until the marks are out.
// The arms of somebody who cheers, \*o*/, are no such thing.
const ESCAPED = /\\\*(?![^\s\\]{0,8}\*\/)/g
const STAR = '\uffff'

/** The text without its formatting marks. One that has none stays exactly as it is. */
export function withoutMarks(text: string): string {
  const clean = without(text.replace(ESCAPED, STAR), SURE)
  return clean === text ? text : without(clean, UNSURE).replaceAll(STAR, '*')
}

/** The marks that people would see: ['**', '##']. */
export function marksIn(text: string): string[] {
  const rest = text.replace(ESCAPED, STAR)
  const found = SURE.flatMap(({ find, name }) => (rest.match(find) ?? []).map((one) => name ?? /^(.)\1*/.exec(one.trim())![0]))
  return [...new Set(rest === text ? found : [...found, '\\'])]
}
