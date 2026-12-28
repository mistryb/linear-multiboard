import assert from 'node:assert/strict'
import { test } from 'node:test'
import contract from '../contract.v1.schema.json' with { type: 'json' }
import { example, person } from './example'
import { assertMatchesContract, client, type Json, TOKEN } from './support'

// The shared part of the portfolio MCP server: who gets in, and how it speaks MCP.

test('every refusal is the same 401', async () => {
  const cases: [string | undefined, string | null][] = [
    [TOKEN, null],
    [TOKEN, 'Bearer '],
    [TOKEN, `Bearer ${'x'.repeat(32)}`],
    [TOKEN, `Bearer ${TOKEN.slice(0, 31)}`],
    [TOKEN, `Basic ${TOKEN}`],
    [undefined, `Bearer ${TOKEN}`],
    [undefined, 'Bearer undefined'],
    ['', 'Bearer '],
    [' '.repeat(40), `Bearer ${' '.repeat(40)}`],
    [TOKEN.slice(0, 31), `Bearer ${TOKEN.slice(0, 31)}`],
  ]
  for (const [server, header] of cases) {
    // An empty string stands for "unset" here, because undefined would mean the default.
    const { rpc } = client(example(), { token: server ?? '' })
    for (const method of ['initialize', 'tools/list', 'tools/call', 'no/such/method']) {
      const response = await rpc(method, {}, header)
      assert.equal(response.status, 401, `${server} ${header}`)
      assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer')
      assert.deepEqual(await response.json(), { message: 'Unauthorized.' })
    }
  }
})

test('the token is checked before anything else answers', async () => {
  const { send } = client(example())
  assert.equal((await send('not json', null)).status, 401)
  assert.equal((await send('not json', `bearer ${TOKEN}`)).status, 200)
})

test('failed attempts are limited per address, without locking out the right token', async () => {
  const { rpc, clock, ip } = client(example())
  for (let i = 0; i < 10; i++) assert.equal((await rpc('ping', {}, 'Bearer wrong')).status, 401)
  const blocked = await rpc('ping', {}, 'Bearer wrong')
  assert.equal(blocked.status, 429)
  assert.ok(Number(blocked.headers.get('Retry-After')) >= 1 && Number(blocked.headers.get('Retry-After')) <= 60)

  // Same address, right token. Then another address.
  assert.equal((await rpc('ping')).status, 200)
  ip.address = '203.0.113.9'
  assert.equal((await rpc('ping', {}, 'Bearer wrong')).status, 401)
  ip.address = '127.0.0.1'
  clock.now = new Date(clock.now.getTime() + 61_000)
  assert.equal((await rpc('ping', {}, 'Bearer wrong')).status, 401)
})

test('a valid token gets 120 requests a minute', async () => {
  const { rpc, clock } = client(example())
  for (let i = 0; i < 120; i++) assert.equal((await rpc('ping')).status, 200)
  assert.equal((await rpc('ping')).status, 429)
  clock.now = new Date(clock.now.getTime() + 61_000)
  assert.equal((await rpc('ping')).status, 200)
})

test('GET and DELETE are not allowed', async () => {
  const { send } = client(example())
  for (const method of ['GET', 'DELETE', 'PUT']) assert.equal((await send('', null, method)).status, 405)
})

test('it lists exactly the five read-only tools of the contract', async () => {
  const { rpc } = client(example())
  const { result } = (await (await rpc('tools/list', { cursor: 'x' })).json()) as Json
  assert.deepEqual(Object.keys(result), ['tools'])
  assert.deepEqual(result.tools, contract.tools.map(({ outputSchema: _, ...tool }) => tool))
  assert.deepEqual(result.tools.map((tool: Json) => tool.name), ['app_info', 'metrics_overview', 'metrics_timeseries', 'search_records', 'get_record'])
  for (const tool of result.tools) assert.equal(tool.annotations.readOnlyHint, true)
})

test('the contract check in these tests can fail', async () => {
  const { tool } = client(example())
  const info = await tool('app_info')
  assert.throws(() => assertMatchesContract('app_info_output', { ...info, extra: true }))
})

test('it answers initialize and notifications', async () => {
  const { rpc, send } = client(example())
  for (const [asked, given] of [['2025-06-18', '2025-06-18'], ['2025-11-25', '2025-11-25'], ['1999-01-01', '2025-06-18']]) {
    const { result } = (await (await rpc('initialize', { protocolVersion: asked, capabilities: {}, clientInfo: { name: 'test', version: '1' } })).json()) as Json
    assert.equal(result.protocolVersion, given)
    assert.deepEqual(result.capabilities, { tools: { listChanged: false } })
  }
  const response = await send('{"jsonrpc":"2.0","method":"notifications/initialized"}')
  assert.equal(response.status, 202)
  assert.equal(await response.text(), '')
})

test('unknown methods and malformed messages get JSON-RPC errors', async () => {
  const { rpc, send } = client(example())
  const code = async (response: Response | Promise<Response>) => ((await (await response).json()) as Json).error.code
  for (const method of ['no/such/method', 'resources/list', 'prompts/list', 'server/discover']) assert.equal(await code(rpc(method)), -32601)
  assert.equal(await code(send('{')), -32700)
  for (const body of ['5', '"x"', 'null', '[]', '[{"jsonrpc":"2.0","id":1,"method":"tools/list"}]', '{"jsonrpc":"2.0","id":null,"method":"tools/list"}', '{"id":1,"method":"ping"}']) {
    assert.equal(await code(send(body)), -32600, body)
  }
  for (const params of [{ name: 'delete_everything' }, { name: ['app_info'] }, {}, { name: 'app_info', arguments: [1] }, { name: 'app_info', arguments: 'x' }, { name: 'constructor' }]) {
    assert.equal(await code(rpc('tools/call', params)), -32602, JSON.stringify(params))
  }
})

test('undeclared inputs are refused', async () => {
  const { toolError } = client(example())
  await toolError('app_info', { verbose: true }, 'invalid_input', 'verbose')
  await toolError('metrics_overview', { days: 7 }, 'invalid_input', 'days')
  await toolError('metrics_timeseries', { metric: 'users_new', period: 'x' }, 'invalid_input', 'period')
  await toolError('search_records', { type: 'person', offset: 3 }, 'invalid_input', 'offset')
  await toolError('get_record', { type: 'person', id: '1', fields: 'secret' }, 'invalid_input', 'fields')
  assert.ok(!('field' in (await toolError('app_info', { ['X'.repeat(200)]: 1 }, 'invalid_input'))))
})

test('bad inputs get the error object', async () => {
  const { toolError } = client(example())
  await toolError('metrics_timeseries', {}, 'invalid_input', 'metric')
  await toolError('metrics_timeseries', { metric: 'users_new', bucket: 'hour' }, 'invalid_input', 'bucket')
  await toolError('metrics_timeseries', { metric: 'users_new\n' }, 'invalid_input', 'metric')
  await toolError('search_records', {}, 'invalid_input', 'type')
  for (const limit of [0, 51, '5', 2.5]) await toolError('search_records', { type: 'person', limit }, 'invalid_input', 'limit')
  for (const query of ['', 'é'.repeat(201), 'a\0b']) await toolError('search_records', { type: 'article', query }, 'invalid_input', 'query')
  for (const filters of [['title'], 'title', null, { 'a b': 1 }]) await toolError('search_records', { type: 'article', filters }, 'invalid_input', 'filters')
  for (const id of [1, 'a b', '']) await toolError('get_record', { type: 'person', id }, 'invalid_input', 'id')
  await toolError('get_record', { type: 'person' }, 'invalid_input', 'id')
  assert.ok((await toolError('metrics_timeseries', { metric: 'signups' }, 'unknown_metric', 'metric')).allowed.includes('users_new'))
  assert.deepEqual((await toolError('search_records', { type: 'invoice' }, 'unknown_type', 'type')).allowed, ['person', 'article'])
  await toolError('get_record', { type: 'invoice', id: '1' }, 'unknown_type', 'type')
})

test('an internal error says nothing about the inside', async (t) => {
  t.mock.method(console, 'error', () => {})
  const definition = example({ people: [person(1, '2026-01-01')] })
  definition.records[0].search = () => Promise.reject(new Error('SELECT * FROM secret_table failed'))
  const error = await client(definition).toolError('search_records', { type: 'person' }, 'internal_error')
  assert.doesNotMatch(JSON.stringify(error), /select|secret/i)
})
