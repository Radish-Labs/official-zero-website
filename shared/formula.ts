import { METRICS, isMetric, type MetricKey, type Unit, type Values } from './metrics.ts'
import { MINUTE } from './time.ts'

/**
 * Custom metrics are small formulas such as `(shares + saves) / views * 1000`. This reads them without ever running them as code.
 * Each name is added up for the whole period first and the formula runs once on the totals, so a rate is never an average of rates.
 *
 * Every number of the dashboard keeps a time in milliseconds, but nobody thinks in them. Inside a formula a time counts in minutes, so that
 * `est_sales / live_minutes * 60` is what a live sells in an hour.
 */
export type Node = { kind: 'number'; value: number } | { kind: 'name'; key: MetricKey } | { kind: 'op'; op: '+' | '-' | '*' | '/'; left: Node; right: Node } | { kind: 'minus'; of: Node }

export class FormulaError extends Error {
  readonly vars: Record<string, string>
  constructor(message: string, vars: Record<string, string> = {}) {
    super(message)
    this.vars = vars
  }
}

/**
 * Amounts are written as everywhere in the dashboard: 1.000 is a thousand and 0,5 is a half. A dot that does not stand in front of
 * groups of three digits can only be a decimal, as in 1.5 and 0.001.
 */
const THOUSANDS = '[1-9]\\d{0,2}(?:\\.\\d{3})+(?:,\\d+)?'
const DECIMAL = '\\d+(?:[.,]\\d+)?'
const PARTS = new RegExp(`${THOUSANDS}(?![\\d.,])|${DECIMAL}|[a-z_][a-z0-9_]*|[-+*/()×÷]|\\S`, 'gi')
/** The names, amounts and signs of a formula, one by one and as they were written. */
export const partsOf = (text: string): string[] => text.match(PARTS) ?? []
/** The value of an amount, or null when this part is something else. */
export function amountOf(part: string): number | null {
  if (new RegExp(`^${THOUSANDS}$`).test(part)) part = part.replaceAll('.', '')
  return new RegExp(`^${DECIMAL}$`).test(part) ? Number(part.replace(',', '.')) : null
}
/** An amount for a formula. With a comma, because 1.125 would be read as more than a thousand. */
export const writeAmount = (value: number) => String(value).replace('.', ',')

export function parseFormula(text: string): Node {
  if (text.length > 300) throw new FormulaError('This formula is too long.')
  const tokens = partsOf(text)
  if (!tokens.length) throw new FormulaError('Write a formula, for example shares / views.')
  if (tokens.length > 60) throw new FormulaError('This formula is too long.')
  let i = 0
  let depth = 0
  const peek = () => tokens[i]
  const atom = (): Node => {
    const token = tokens[i++]
    if (token === undefined) throw new FormulaError('The formula stops too early.')
    if (token === '-') return { kind: 'minus', of: atom() }
    if (token === '(') {
      if (++depth > 12) throw new FormulaError('There are too many brackets.')
      const inside = sum()
      if (tokens[i++] !== ')') throw new FormulaError('A closing bracket is missing.')
      depth--
      return inside
    }
    const amount = amountOf(token)
    if (amount !== null) return { kind: 'number', value: amount }
    const key = token.toLowerCase()
    if (/^[a-z_]/.test(key)) {
      if (!isMetric(key)) throw new FormulaError('“{name}” is not a number that the dashboard knows.', { name: token })
      return { kind: 'name', key }
    }
    throw new FormulaError('“{name}” does not belong in a formula.', { name: token })
  }
  const product = (): Node => {
    let left = atom()
    while (['*', '/', '×', '÷'].includes(peek())) {
      const op = tokens[i++]
      left = { kind: 'op', op: op === '×' ? '*' : op === '÷' ? '/' : (op as '*'), left, right: atom() }
    }
    return left
  }
  const sum = (): Node => {
    let left = product()
    while (peek() === '+' || peek() === '-') left = { kind: 'op', op: tokens[i++] as '+', left, right: product() }
    return left
  }
  const tree = sum()
  if (i < tokens.length) throw new FormulaError('“{name}” does not belong in a formula.', { name: tokens[i] })
  const names = namesIn(tree)
  if (!names.length) throw new FormulaError('Use at least one number of the dashboard, for example views.')
  return tree
}

export function namesIn(node: Node): MetricKey[] {
  if (node.kind === 'name') return [node.key]
  if (node.kind === 'op') return [...new Set([...namesIn(node.left), ...namesIn(node.right)])]
  return node.kind === 'minus' ? namesIn(node.of) : []
}

const isTime = (key: MetricKey) => METRICS[key].unit === 'ms'
/** A number as a formula counts it. */
export const counted = (key: MetricKey, value: number | null): number | null => (value !== null && isTime(key) ? value / MINUTE : value)
/** The result of a formula that is shown as a time. It was worked out in minutes and goes back to what every other time is kept in. */
export const shownAs = (unit: Unit, result: number | null): number | null => (result !== null && unit === 'ms' ? result * MINUTE : result)
/** Does a formula with these parts have to do with a time? Then people should know how it counts. */
export const usesTime = (parts: string[], unit: Unit) => unit === 'ms' || parts.some((part) => isMetric(part) && isTime(part))

/** Null when a part is missing or something is divided by zero. A missing part never counts as zero. */
export function runFormula(node: Node, values: Values): number | null {
  if (node.kind === 'number') return node.value
  if (node.kind === 'name') return counted(node.key, values[node.key] ?? null)
  if (node.kind === 'minus') {
    const of = runFormula(node.of, values)
    return of === null ? null : -of
  }
  const left = runFormula(node.left, values)
  const right = runFormula(node.right, values)
  if (left === null || right === null) return null
  if (node.op === '+') return left + right
  if (node.op === '-') return left - right
  if (node.op === '*') return left * right
  return right === 0 ? null : left / right
}

/** What to be careful about: people cannot be added, and some numbers are only the platform's own claim. */
export function formulaNotes(node: Node): string[] {
  const names = namesIn(node)
  const notes: string[] = []
  // The most viewers at once is the highest of several lives, and that is exact.
  if (names.some((key) => METRICS[key].sum === 'never' && key !== 'live_peak')) notes.push('Reach and viewers cannot be added up, so this only works for a single post or live.')
  if (names.some((key) => METRICS[key].estimate)) notes.push('This uses numbers that a platform reports about itself. They are not confirmed sales.')
  return notes
}
export const needsProfit = (node: Node) => namesIn(node).some((key) => METRICS[key].profit)
