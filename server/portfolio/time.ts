import { LIMITS } from './contract'
import { invalid } from './error'

// The contract's times: UTC, to the second.

const DAY = 86_400_000

export const formatTime = (time: Date) => time.toISOString().replace(/\.\d+Z$/, 'Z')

/** Read YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ. Impossible dates are refused, not rolled over. */
export function parseTime(value: string, field: string): Date {
  const full = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value
  const time = new Date(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(full) ? full : NaN)
  if (Number.isNaN(time.getTime()) || formatTime(time) !== full) {
    throw invalid(`"${field}" must be a real UTC time: YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ.`, field)
  }
  return time
}

/** A stretch of time: `from` is in it, `to` is not. */
export interface Range {
  from: Date
  to: Date
}

export type BucketSize = 'day' | 'week' | 'month'

export interface Bucket extends Range {
  /** Where the calendar bucket starts. `from` and `to` are the part of it inside the period. */
  start: Date
  partial: boolean
}

/** The period asked for, or the last 30 days. An end in the future becomes now. */
export function readPeriod(now: Date, start?: string, end?: string): Range {
  const last = Math.floor(now.getTime() / 1000) * 1000
  const to = end === undefined ? last : Math.min(parseTime(end, 'end').getTime(), last)
  const from = start === undefined ? to - LIMITS.default_period_days * DAY : parseTime(start, 'start').getTime()
  if (from >= to) throw invalid('"start" must be before "end", and in the past.', 'start')
  if (to - from > LIMITS.max_period_days * DAY) throw invalid(`The period can be at most ${LIMITS.max_period_days} days.`, 'start')
  return { from: new Date(from), to: new Date(to) }
}

/** Every UTC calendar bucket the period touches, oldest first. */
export function buckets(period: Range, size: BucketSize): Bucket[] {
  const found = split(period, size)
  if (found) return found
  const larger = (['week', 'month'] as const).find((other) => split(period, other))
  throw invalid(`That is more than ${LIMITS.max_buckets} buckets. Use ${larger ? `"${larger}" or ` : ''}a shorter period.`, 'bucket')
}

function split(period: Range, size: BucketSize): Bucket[] | null {
  const found: Bucket[] = []
  const at = new Date(Math.floor(period.from.getTime() / DAY) * DAY)
  // Weeks start on Monday.
  if (size === 'week') at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7))
  if (size === 'month') at.setUTCDate(1)

  while (at < period.to) {
    if (found.length === LIMITS.max_buckets) return null
    const start = new Date(at)
    if (size === 'month') at.setUTCMonth(at.getUTCMonth() + 1)
    else at.setUTCDate(at.getUTCDate() + (size === 'week' ? 7 : 1))
    found.push({
      start,
      from: start < period.from ? period.from : start,
      to: at > period.to ? period.to : new Date(at),
      partial: start < period.from || at > period.to,
    })
  }
  return found
}
