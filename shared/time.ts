/**
 * Everything people see is Jakarta time (UTC+7, no daylight saving). Moments are stored as epoch milliseconds,
 * calendar days as 'YYYY-MM-DD' in Jakarta.
 */
export const ZONE = 'Asia/Jakarta'
export const OFFSET = 7 * 3600_000
export const DAY = 86_400_000
export const HOUR = 3600_000
export const MINUTE = 60_000

export type Day = string

const pad = (n: number, size = 2) => String(n).padStart(size, '0')

export const isDay = (value: unknown): value is Day =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(Date.parse(value + 'T00:00:00+07:00')) === value

/** The Jakarta calendar day of a moment. */
export function dayOf(ms: number): Day {
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms + OFFSET)
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** 'HH:MM' in Jakarta. */
export function clockOf(ms: number): string {
  const d = new Date(ms + OFFSET)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

export const minutesOf = (ms: number) => Math.floor((((ms + OFFSET) % DAY) + DAY) % DAY / MINUTE)

/** The moment of a Jakarta day and clock time. */
export function at(day: Day, clock = '00:00'): number {
  return Date.parse(`${day}T${clock}:00+07:00`)
}

export const addDays = (day: Day, n: number): Day => dayOf(at(day) + n * DAY)
export const daysBetween = (from: Day, to: Day) => Math.round((at(to) - at(from)) / DAY)

/** 0 = Monday … 6 = Sunday. */
export const weekday = (day: Day) => (new Date(at(day) + OFFSET).getUTCDay() + 6) % 7
export const weekStart = (day: Day): Day => addDays(day, -weekday(day))
export const monthStart = (day: Day): Day => day.slice(0, 8) + '01'
export const monthOf = (day: Day) => day.slice(0, 7)

export function addMonths(day: Day, n: number): Day {
  const [y, m, d] = day.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + n, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${pad(first.getUTCFullYear(), 4)}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`
}

export const daysFrom = (from: Day, to: Day): Day[] => {
  const out: Day[] = []
  for (let d = from; d <= to && out.length < 3700; d = addDays(d, 1)) out.push(d)
  return out
}

export type Lang = 'en' | 'id'
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  id: ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'],
}
const SHORT = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  id: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'],
}
const WEEKDAYS = {
  en: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  id: ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'],
}
const WEEKDAYS_SHORT = {
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  id: ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'],
}

export const monthName = (day: Day, lang: Lang, short = false) => (short ? SHORT : MONTHS)[lang][Number(day.slice(5, 7)) - 1]
export const weekdayName = (day: Day, lang: Lang, short = false) => (short ? WEEKDAYS_SHORT : WEEKDAYS)[lang][weekday(day)]
export const weekdayNames = (lang: Lang, short = true) => (short ? WEEKDAYS_SHORT : WEEKDAYS)[lang]

/** '28 Dec' or '28 Dec 2027' when the year is not the current one. */
export function dayLabel(day: Day, lang: Lang, today?: Day, withWeekday = false): string {
  const year = today && today.slice(0, 4) === day.slice(0, 4) ? '' : ' ' + day.slice(0, 4)
  return (withWeekday ? weekdayName(day, lang, true) + ', ' : '') + Number(day.slice(8)) + ' ' + monthName(day, lang, true) + year
}

/** '28 Dec', for the days under a chart. The year is in the words of the point, because here every label would carry it. */
export const axisDay = (day: Day, lang: Lang) => dayLabel(day, lang, day)

/** 'Mon, 28 Dec, 19:00' */
export const momentLabel = (ms: number, lang: Lang, today?: Day) => `${dayLabel(dayOf(ms), lang, today, true)}, ${clockOf(ms)}`
