/**
 * Lets a whole process believe that it is another time, for errors that only show at night or at the end of a month: from midnight to
 * seven Jakarta already has the next day, while the computer in UTC does not.
 *
 *   npm run e2e -- --at "2027-01-01 00:30"
 *   TIME_AHEAD=<milliseconds> NODE_OPTIONS="--import ./tests/other-time.mjs" npm test
 */
export function moveTime(ahead) {
  const Real = Date
  globalThis.Date = class Date extends Real {
    constructor(...parts) {
      if (parts.length) super(...parts)
      else super(Real.now() + ahead)
    }
    static now() {
      return Real.now() + ahead
    }
  }
}
/** The same for this process and every one it starts: pretend('2027-01-01 00:30') is that moment in Jakarta. */
export function pretend(moment) {
  const ahead = Date.parse(moment.replace(' ', 'T') + ':00+07:00') - Date.now()
  if (!Number.isFinite(ahead)) throw new Error('Write the time as "2027-01-01 00:30"')
  process.env.TIME_AHEAD = String(ahead)
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${import.meta.url}`.trim()
  moveTime(ahead)
}
if (typeof process !== 'undefined' && Number(process.env.TIME_AHEAD)) moveTime(Number(process.env.TIME_AHEAD))
