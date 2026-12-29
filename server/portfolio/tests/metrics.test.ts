import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkDefinition } from '../definition'
import { example, person, utc } from './example'
import { client, type Json } from './support'

// The shared part of the portfolio MCP server: periods, buckets, money and unavailable metrics.

const NOW = new Date('2026-03-18T14:05:09.750Z')
const joined = (...times: string[]) => client(example({ people: times.map((time, index) => person(index + 1, time)) }), { now: NOW })
const pointValues = (answer: Json) => answer.points.map((point: Json) => point.value)

test('the default period is the last 30 days, to the second', async () => {
  const { tool } = joined('2026-02-16 14:05:08', '2026-02-16 14:05:09', '2026-03-18 14:05:08', '2026-03-18 14:05:09')
  const answer = await tool('metrics_overview')
  assert.equal(answer.generated_at, '2026-03-18T14:05:09Z')
  assert.deepEqual(answer.period, { start: '2026-02-16T14:05:09Z', end: '2026-03-18T14:05:09Z' })
  // The start is in, the end is out.
  assert.equal(answer.metrics.users_new.value, 2)
  assert.equal(answer.metrics.users_total.value, 3)
})

test('periods are checked', async () => {
  const { tool, toolError } = joined()
  // An end in the future becomes now, and the default start follows it.
  assert.deepEqual((await tool('metrics_overview', { end: '2030-01-01' })).period, { start: '2026-02-16T14:05:09Z', end: '2026-03-18T14:05:09Z' })
  assert.deepEqual((await tool('metrics_overview', { start: '2026-01-01', end: '2026-01-31T12:30:00Z' })).period, { start: '2026-01-01T00:00:00Z', end: '2026-01-31T12:30:00Z' })
  for (const start of ['2026-02-31', '2025-02-29', '2026-13-01', '2026-00-10', '2026-01-01T24:00:00Z', '2026-01-01T10:60:00Z', '2026-01-01T10:00:00', '2026-01-01T10:00:00+02:00', '2026-01-01\n', 'yesterday', '', null]) {
    await toolError('metrics_overview', { start }, 'invalid_input', 'start')
  }
  await toolError('metrics_overview', { start: '2026-02-01', end: '2026-02-01' }, 'invalid_input', 'start')
  await toolError('metrics_overview', { start: '2027-01-01', end: '2027-02-01' }, 'invalid_input', 'start')
  await tool('metrics_overview', { start: '2016-03-01', end: '2026-03-09' })
  await toolError('metrics_overview', { start: '2016-03-01', end: '2026-03-10' }, 'invalid_input', 'start')
})

test('weekly buckets start on Monday and are all there', async () => {
  // 2026-02-25 is a Wednesday; its week starts on Monday the 23rd.
  const { tool } = joined('2026-02-24 23:59:59', '2026-02-25 00:00:00', '2026-03-01 23:59:59', '2026-03-02 00:00:00', '2026-03-17 08:00:00')
  const answer = await tool('metrics_timeseries', { metric: 'users_new', bucket: 'week', start: '2026-02-25', end: '2026-03-18' })
  assert.deepEqual(answer.points, [
    { start: '2026-02-23T00:00:00Z', partial: true, value: 2 },
    { start: '2026-03-02T00:00:00Z', partial: false, value: 1 },
    { start: '2026-03-09T00:00:00Z', partial: false, value: 0 },
    { start: '2026-03-16T00:00:00Z', partial: true, value: 1 },
  ])
  assert.deepEqual(answer.result, { status: 'available', unit: 'count', value: 4 })
})

test('daily and monthly buckets', async () => {
  const { tool } = joined('2025-12-31 23:59:59', '2026-01-01 00:00:00', '2026-02-28 23:59:59', '2026-03-01 00:00:00')
  const months = await tool('metrics_timeseries', { metric: 'users_new', bucket: 'month', start: '2025-12-01', end: '2026-03-15' })
  assert.deepEqual(months.points, [
    { start: '2025-12-01T00:00:00Z', partial: false, value: 1 },
    { start: '2026-01-01T00:00:00Z', partial: false, value: 1 },
    { start: '2026-02-01T00:00:00Z', partial: false, value: 1 },
    { start: '2026-03-01T00:00:00Z', partial: true, value: 1 },
  ])
  const days = await tool('metrics_timeseries', { metric: 'users_new', start: '2026-02-28T12:00:00Z', end: '2026-03-02' })
  assert.equal(days.bucket, 'day')
  assert.deepEqual(days.points, [
    { start: '2026-02-28T00:00:00Z', partial: true, value: 1 },
    { start: '2026-03-01T00:00:00Z', partial: false, value: 1 },
  ])
})

test('there are at most 400 buckets', async () => {
  const { tool, toolError } = joined()
  assert.equal((await tool('metrics_timeseries', { metric: 'users_new', start: '2025-01-31', end: '2026-03-07' })).points.length, 400)
  assert.match((await toolError('metrics_timeseries', { metric: 'users_new', start: '2025-01-30', end: '2026-03-07' }, 'invalid_input', 'bucket')).message, /"week"/)
  assert.match((await toolError('metrics_timeseries', { metric: 'users_new', start: '2017-01-01', bucket: 'week' }, 'invalid_input', 'bucket')).message, /"month"/)
})

test('a snapshot is the state at the end of each bucket', async () => {
  const { tool } = joined('2020-05-05', '2026-03-01 10:00:00', '2026-03-03')
  const answer = await tool('metrics_timeseries', { metric: 'users_total', start: '2026-02-28', end: '2026-03-04' })
  assert.deepEqual(pointValues(answer), [1, 2, 2, 3])
  assert.equal(answer.result.value, 3)
})

test('distinct counts each person once per bucket and once in total', async () => {
  const visits = [[1, '2026-03-01 08:00:00'], [1, '2026-03-01 09:00:00'], [2, '2026-03-01 10:00:00'], [1, '2026-03-02 08:00:00']] as const
  const { tool } = client(example({ visits: visits.map(([who, at]) => ({ person: who, at: utc(at) })) }), { now: NOW })
  const answer = await tool('metrics_timeseries', { metric: 'users_active', start: '2026-03-01', end: '2026-03-03' })
  assert.deepEqual(pointValues(answer), [2, 1])
  assert.equal(answer.result.value, 2)
})

test('a period before the data starts has no history', async () => {
  const { tool } = joined()
  const early = await tool('metrics_timeseries', { metric: 'users_active', start: '2026-01-09T23:59:59Z', end: '2026-02-01' })
  assert.equal(early.result.reason, 'no_history')
  assert.deepEqual(early.points, [])
  assert.equal((await tool('metrics_timeseries', { metric: 'users_active', start: '2026-01-10', end: '2026-02-01' })).result.status, 'available')
})

test('current-only metrics answer for now and nothing else', async () => {
  const { tool } = client(example({ people: [person(1, '2025-01-01', { plan: 'paid' }), person(2, '2025-01-01')] }), { now: NOW })
  for (const period of [{}, { end: '2026-03-18T14:00:09Z' }]) {
    assert.deepEqual((await tool('metrics_overview', period)).key_metric, { key: 'paying_now', result: { status: 'available', unit: 'count', value: 1 } })
  }
  const late = await tool('metrics_overview', { end: '2026-03-18T14:00:08Z' })
  assert.equal(late.key_metric.result.reason, 'no_history')
  assert.equal(late.metrics.users_total.status, 'available')
  const series = await tool('metrics_timeseries', { metric: 'paying_now' })
  assert.equal(series.result.value, 1)
  assert.deepEqual(series.points, [])
  const lateSeries = await tool('metrics_timeseries', { metric: 'paying_now', end: '2026-03-18T14:00:08Z' })
  assert.equal(lateSeries.result.reason, 'no_history')
  assert.deepEqual(lateSeries.points, [])
})

test('money is reported per currency ever taken', async () => {
  assert.deepEqual((await joined().tool('metrics_overview')).metrics.revenue.amounts, [{ currency: 'USD', amount_minor: 0 }])
  const payments = [
    { at: utc('2026-03-02 10:00:00'), amount: 5000, currency: 'USD' },
    { at: utc('2026-03-03 10:00:00'), amount: -5200, currency: 'USD' },
    { at: utc('2025-03-02 10:00:00'), amount: 9900, currency: 'CAD' },
  ]
  const { tool } = client(example({ payments }), { now: NOW })
  const period = { start: '2026-03-02', end: '2026-03-04' }
  const { revenue } = (await tool('metrics_overview', period)).metrics
  assert.deepEqual(revenue.amounts, [{ currency: 'CAD', amount_minor: 0 }, { currency: 'USD', amount_minor: -200 }])
  const series = await tool('metrics_timeseries', { metric: 'revenue', ...period })
  assert.deepEqual(series.result, revenue)
  assert.deepEqual(series.points.map((point: Json) => point.amounts.map((amount: Json) => amount.amount_minor)), [[0, 5000], [0, -5200]])
})

test('rounded amounts still add up', async () => {
  // 0.4 of a cent a day: every day alone rounds to nothing, together they are 2 cents.
  const paid = (amount: number, days: number) => Array.from({ length: days }, (_, day) => ({ at: utc(`2026-03-0${day + 1} 12:00:00`), amount, currency: 'USD' }))
  const read = async (payments: ReturnType<typeof paid>) => client(example({ payments }), { now: NOW }).tool('metrics_timeseries', { metric: 'revenue', start: '2026-03-01', end: '2026-03-06' })
  const answer = await read(paid(0.4, 5))
  assert.equal(answer.result.amounts[0].amount_minor, 2)
  assert.equal(answer.points.reduce((sum: number, point: Json) => sum + point.amounts[0].amount_minor, 0), 2)
  // Half a cent rounds away from zero, both ways.
  assert.equal((await read(paid(2.5, 1))).result.amounts[0].amount_minor, 3)
  assert.equal((await read(paid(-2.5, 1))).result.amounts[0].amount_minor, -3)
})

test('an unavailable metric is never zero', async () => {
  const answer = await joined().tool('metrics_timeseries', { metric: 'downloads' })
  assert.deepEqual(answer.result, { status: 'unavailable', reason: 'not_tracked', message: 'Downloads are not recorded.' })
  assert.deepEqual(answer.points, [])
})

test('one failing source leaves the other metrics alone, and gives no number', async (t) => {
  t.mock.method(console, 'error', () => {})
  const definition = example({ people: [person(1, '2026-03-01')] })
  definition.metrics = definition.metrics.map((metric) => (metric.key === 'revenue' && metric.unit === 'money' ? { ...metric, read: (): Promise<never> => Promise.reject(new Error('secret_table')) } : metric))
  const { tool } = client(definition, { now: NOW })
  const { metrics } = await tool('metrics_overview')
  assert.equal(metrics.revenue.reason, 'temporarily_unavailable')
  assert.doesNotMatch(metrics.revenue.message, /secret/)
  assert.equal(metrics.users_new.value, 1)
  for (const metric of ['broken', 'confused']) {
    assert.equal((await tool('metrics_timeseries', { metric })).result.reason, 'temporarily_unavailable')
  }
})

test('the definition must cover the shared metrics', () => {
  checkDefinition(example())
  assert.throws(() => checkDefinition({ ...example(), metrics: example().metrics.slice(1) }), /users_total/)
  assert.throws(() => checkDefinition({ ...example(), keyMetric: 'nothing' }), /key metric/)
  const wrong = example()
  wrong.metrics[0] = { ...wrong.metrics[0], aggregation: 'sum' }
  assert.throws(() => checkDefinition(wrong), /users_total/)
})
