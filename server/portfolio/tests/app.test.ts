import assert from 'node:assert/strict'
import { test } from 'node:test'
import { definition } from '../app'
import { client, type Json } from './support'

// What this app itself shows on the portfolio MCP server: the metrics, records and fields in ../app.ts.
// The other tests in this folder come with the shared template.

// The whole allowlist. Showing something new has to be a decision, so it has to be made here too.
test('only these metrics are shown, and no records', async () => {
  const info = await client(definition).tool('app_info')
  assert.equal(info.app.key, 'linear-multiboard')
  assert.equal(info.key_metric, 'boards_opened')
  assert.deepEqual(info.metrics.map((metric: Json) => metric.key), ['users_total', 'users_new', 'users_active', 'revenue', 'boards_opened'])
  assert.deepEqual(info.record_types, [])
})

test('what the app does not have is unavailable, never zero', async () => {
  const { tool } = client(definition)
  const { metrics, key_metric } = await tool('metrics_overview')
  // "How many users joined in the last 30 days?" is users_new.
  for (const key of ['users_total', 'users_new', 'users_active', 'revenue']) {
    assert.equal(metrics[key].status, 'unavailable')
    assert.equal(metrics[key].reason, 'not_applicable')
    assert.ok(!('value' in metrics[key]) && !('amounts' in metrics[key]))
  }
  assert.equal(key_metric.key, 'boards_opened')
  assert.equal(key_metric.result.reason, 'not_tracked')
  assert.ok(!('value' in key_metric.result))

  for (const metric of (await tool('app_info')).metrics) {
    const { result, points } = await tool('metrics_timeseries', { metric: metric.key })
    assert.equal(result.reason, metric.reason, metric.key)
    assert.deepEqual(points, [])
  }
})

test('there are no records to ask for', async () => {
  const { toolError } = client(definition)
  for (const type of ['user', 'issue', 'workspace', 'key']) {
    assert.deepEqual((await toolError('search_records', { type }, 'unknown_type', 'type')).allowed, [])
    await toolError('get_record', { type, id: '1' }, 'unknown_type', 'type')
  }
})
