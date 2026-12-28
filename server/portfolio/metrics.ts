import { LIMITS } from './contract'
import { type BucketSize, buckets, formatTime, parseTime, type Range } from './time'

type MaybePromise<T> = T | Promise<T>
export type Aggregation = 'sum' | 'distinct' | 'snapshot'
/** Amounts by ISO currency code, in the currency's smallest unit. Fractions of a cent are fine: they are rounded after adding up. */
export type Money = Record<string, number>

interface Named {
  key: string
  name: string
  /** Exactly what is counted, for whoever compares it with another number. */
  definition: string
  /**
   * sum: things that happened in a range. distinct: different things seen in a range. snapshot: how many
   * there were at the end of a range, so look only at `to`.
   */
  aggregation: Aggregation
}

interface Readable extends Named {
  /** The first moment with complete data, YYYY-MM-DD. Periods that need earlier data get no_history. */
  availableFrom?: string
  /** Set when only the latest state is stored. The metric then answers for now, and not over time. */
  currentOnly?: boolean
}

export interface CountMetric extends Readable {
  unit: 'count'
  /** One number for each range, in the same order. */
  read: (ranges: Range[]) => MaybePromise<number[]>
}

export interface MoneyMetric extends Readable {
  unit: 'money'
  /** One set of amounts for each range, in the same order. A currency that is left out is 0. */
  read: (ranges: Range[]) => MaybePromise<Money[]>
  /** Every currency the app has ever taken, or its default one before the first payment. */
  currencies: () => MaybePromise<string[]>
}

/** A metric the app can never answer. It is reported as unavailable, never as zero. */
export interface UnavailableMetric extends Named {
  unit: 'count' | 'money'
  unavailable: 'not_applicable' | 'not_tracked' | 'not_exposed'
  message: string
}

export type Metric = CountMetric | MoneyMetric | UnavailableMetric

type Unavailable = { status: 'unavailable'; reason: string; message: string }
type Amounts = { currency: string; amount_minor: number }[]
type Value = { value: number } | { amounts: Amounts }
export type MetricResult = Unavailable | ({ status: 'available'; unit: 'count' | 'money' } & Value)
export type Point = { start: string; partial: boolean } & Value

/** For a source that answers one range at a time. A timeseries then takes a call per bucket, up to 400. */
export const each =
  <T>(read: (range: Range) => MaybePromise<T>) =>
  async (ranges: Range[]): Promise<T[]> => {
    const values: T[] = []
    for (const range of ranges) values.push(await read(range))
    return values
  }

export function describeMetric(metric: Metric) {
  const readable = 'unavailable' in metric ? null : metric
  return {
    key: metric.key,
    name: metric.name,
    definition: metric.definition,
    unit: metric.unit,
    aggregation: metric.aggregation,
    history: readable?.currentOnly ? 'current_only' : 'full',
    available_from: readable?.availableFrom ? formatTime(parseTime(readable.availableFrom, 'available_from')) : null,
    ...('unavailable' in metric ? { status: 'unavailable', reason: metric.unavailable } : { status: 'available' }),
  }
}

/** The metric for the whole period, in the contract's result shape. */
export async function readTotal(metric: Metric, period: Range, now: Date): Promise<MetricResult> {
  if ('unavailable' in metric) return { status: 'unavailable', reason: metric.unavailable, message: metric.message }
  const missing = noHistory(metric, period, period.to, now)
  if (missing) return missing
  return attempt(metric, async () => result(metric, (await values(metric, [period]))[0]))
}

/** The metric for the whole period, and one point per bucket. When only the current state is stored there are no points. */
export async function readSeries(metric: Metric, period: Range, size: BucketSize, now: Date): Promise<{ result: MetricResult; points: Point[] }> {
  const parts = buckets(period, size)
  if ('unavailable' in metric || metric.currentOnly) return { result: await readTotal(metric, period, now), points: [] }
  const missing = noHistory(metric, period, parts[0].to, now)
  const total = missing ?? (await readTotal(metric, period, now))
  if (total.status === 'unavailable') return { result: total, points: [] }

  let points: Point[] = []
  const last = await attempt(metric, async () => {
    const read = await values(metric, parts)
    points = parts.map(({ start, partial }, index) => ({ start: formatTime(start), partial, ...read[index] }))
    return total
  })
  return { result: last, points: last.status === 'available' ? points : [] }
}

const result = (metric: Metric, value: Value): MetricResult => ({ status: 'available', unit: metric.unit, ...value })

/** @param firstState The earliest moment a snapshot has to be known for. */
function noHistory(metric: CountMetric | MoneyMetric, period: Range, firstState: Date, now: Date): Unavailable | null {
  const unavailable = (message: string): Unavailable => ({ status: 'unavailable', reason: 'no_history', message })
  const past = Math.floor(now.getTime() / 1000) - period.to.getTime() / 1000 > LIMITS.current_only_tolerance_seconds
  if (metric.currentOnly && past) {
    return unavailable('Only the current state is stored, so this can only be answered for a period that ends now.')
  }
  const needs = metric.aggregation === 'snapshot' ? firstState : period.from
  if (metric.availableFrom && needs < parseTime(metric.availableFrom, 'available_from')) {
    return unavailable(`Complete data starts at ${metric.availableFrom}.`)
  }
  return null
}

/** One failing source must not take the other metrics down with it. */
async function attempt(metric: Metric, read: () => Promise<MetricResult>): Promise<MetricResult> {
  try {
    return await read()
  } catch (error) {
    console.error(`[portfolio] ${metric.key} could not be read`, error)
    return { status: 'unavailable', reason: 'temporarily_unavailable', message: 'This could not be read just now. Try again later.' }
  }
}

async function values(metric: CountMetric | MoneyMetric, ranges: Range[]): Promise<Value[]> {
  if (metric.unit === 'count') {
    const counts = await metric.read(ranges)
    // A source that knows nothing must say so. It must not turn into a zero, or a hole in the answer.
    if (counts.length !== ranges.length || !counts.every((count) => Number.isInteger(count) && count >= 0)) {
      throw new Error(`${metric.key} must give one whole number, 0 or more, for each range`)
    }
    return counts.map((value) => ({ value }))
  }

  const [read, currencies] = [await metric.read(ranges), [...new Set(await metric.currencies())].sort()]
  if (read.length !== ranges.length || !currencies.length) throw new Error(`${metric.key} must give amounts for each range, and at least one currency`)
  if (read.some((money) => Object.keys(money).some((currency) => !currencies.includes(currency)))) {
    throw new Error(`${metric.key} has an amount in a currency that currencies() doesn't list`)
  }

  const amounts: Amounts[] = ranges.map(() => [])
  for (const currency of currencies) {
    let running = 0
    let before = 0
    read.forEach((money, index) => {
      const amount = money[currency] ?? 0
      if (!Number.isFinite(amount)) throw new Error(`${metric.key} has an amount that is not a number`)
      // Round the running total, not each bucket, so rounded buckets still add up to the rounded total.
      running = metric.aggregation === 'sum' ? running + amount : amount
      const rounded = roundHalfAway(running)
      amounts[index].push({ currency, amount_minor: metric.aggregation === 'sum' ? rounded - before : rounded })
      before = rounded
    })
  }
  return amounts.map((list) => ({ amounts: list }))
}

/** 2.5 becomes 3 and -2.5 becomes -3. Adding up fractions can leave a tiny error, so drop that first. */
function roundHalfAway(amount: number): number {
  const size = Math.round(Number(Math.abs(amount).toFixed(6)))
  return amount < 0 && size !== 0 ? -size : size
}
