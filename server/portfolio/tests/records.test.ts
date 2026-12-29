import assert from 'node:assert/strict'
import { test } from 'node:test'
import contract from '../contract.v1.schema.json' with { type: 'json' }
import { checkDefinition } from '../definition'
import { type Masking, mask } from '../mask'
import type { Field } from '../records'
import { type Article, article, example, type Person, person } from './example'
import { client, type Json } from './support'

// The shared part of the portfolio MCP server: what records show, what they hide, and how they are
// searched and paged.

const ids = (page: Json) => page.records.map((record: Json) => record.id)
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

test('masking', () => {
  const cases: [Masking, string, string | null][] = [
    ['name', 'Jane van Doe', 'J*** D***'],
    ['name', 'Pelé', 'P***'],
    ['name', '  Émile \u00A0 Zola ', 'É*** Z***'],
    ['name', '\uFEFF王 小明', '王*** 小***'],
    ['name', '😀 Smile', '😀*** S***'],
    ['name', '   ', null],
    ['email', 'jane@bbc.co.uk', 'j***@b***.uk'],
    ['email', 'jane@localhost', 'j***@l***'],
    ['email', 'not an email', '***'],
    ['email', 'a@b@c.com', '***'],
    ['email', '', null],
    ['phone', '+1 416 555 0134', '***34'],
    ['phone', '123456', '***'],
    ['text', 'Call +1 (416) 555-0134 or mail jane.doe+x@example.co.uk.', 'Call [phone] or mail [email].'],
    ['text', '416.555.0134, 416 555 0135', '[phone], [phone]'],
    ['text', 'It has 1,200 stars and 45 forks @github', 'It has 1,200 stars and 45 forks @github'],
  ]
  for (const [how, value, expected] of cases) {
    assert.equal(mask(how, value), expected)
    const pattern = (contract.masked_value_patterns as Record<string, string>)[how]
    if (pattern && expected !== null) assert.match(expected, new RegExp(pattern, 'u'))
  }
  const started = Date.now()
  mask('text', 'a'.repeat(200_000))
  assert.ok(Date.now() - started < 1000, 'one long word takes too long')
})

test('people are masked, and hidden properties never leave', async () => {
  const { tool } = client(example({ people: [person(7, '2026-01-02 03:04:05', { name: 'Jane van Doe', email: 'jane@bbc.co.uk', phone: '+1 416 555 0134', bio: 'Mail jane@bbc.co.uk' })] }))
  const found = await tool('search_records', { type: 'person' })
  assert.deepEqual(found, {
    type: 'person',
    records: [{ id: '7', fields: { name: 'J*** D***', email: 'j***@b***.uk', phone: '***34', plan: 'free', created_at: '2026-01-02T03:04:05Z' }, truncated: [] }],
    total: 1,
    next_cursor: null,
  })
  const { record } = await tool('get_record', { type: 'person', id: '7' })
  assert.equal(record.fields.bio, 'Mail [email]')
  assert.doesNotMatch(JSON.stringify([found, record, await tool('app_info')]), /PLANTED|secret/)
})

test('a masked field cannot confirm its value, and a hidden one does not exist', async () => {
  const { toolError } = client(example({ people: [person(1, '2026-01-01')] }))
  await toolError('search_records', { type: 'person', query: 'ann@example.com' }, 'invalid_input', 'query')
  for (const field of ['name', 'email', 'phone']) {
    await toolError('search_records', { type: 'person', filters: { [field]: 'ann@example.com' } }, 'invalid_input', `filters.${field}`)
    await toolError('search_records', { type: 'person', sort: field }, 'invalid_input', 'sort')
  }
  for (const search of [(name: string) => ({ filters: { [name]: 'x' } }), (name: string) => ({ sort: name })]) {
    const answers = []
    for (const name of ['secret', 'nothing', 'constructor']) answers.push(JSON.stringify(await toolError('search_records', { type: 'person', ...search(name) }, 'unknown_field')).replaceAll(name, '?'))
    assert.equal(new Set(answers).size, 1)
  }
})

test('definitions that would leak are refused', () => {
  const withField = (field: Partial<Field<Person>>) => {
    const definition = example()
    definition.records[0].fields.push({ key: 'extra', type: 'string', description: 'x', ...field })
    return definition
  }
  checkDefinition(withField({ masking: 'email' }))
  for (const field of [
    { masking: 'email', searchable: true }, { masking: 'email', filterable: true }, { masking: 'email', sortable: true }, { masking: 'email', values: ['a@b.c'] },
    { masking: 'phone', type: 'integer' }, { type: 'money', filterable: true }, { key: 'name' }, { key: 'Bad key' },
  ] as Partial<Field<Person>>[]) {
    assert.throws(() => checkDefinition(withField(field)), JSON.stringify(field))
  }
  const impersonal = example()
  impersonal.records[0].personal = false
  assert.throws(() => checkDefinition(impersonal), /personal/)
})

test('pages do not overlap when the sort ties, and have limits', async () => {
  const { tool } = client(example({ people: Array.from({ length: 60 }, (_, index) => person(index + 1, '2026-01-01')) }))
  assert.equal((await tool('search_records', { type: 'person' })).records.length, 20)
  const seen: string[] = []
  let cursor: string | null | undefined
  while (cursor !== null) {
    const page = await tool('search_records', { type: 'person', limit: 25, ...(cursor ? { cursor } : {}) })
    assert.equal(page.total, 60)
    seen.push(...ids(page))
    cursor = page.next_cursor
  }
  assert.deepEqual(seen, Array.from({ length: 60 }, (_, index) => String(60 - index)))
})

test('a cursor only works with the same search', async () => {
  const { tool, toolError } = client(example({ people: [1, 2, 3, 4, 5].map((id) => person(id, '2026-01-01')) }))
  const search = { type: 'person', limit: 2, filters: { plan: 'free' } }
  const { next_cursor: cursor } = await tool('search_records', search)
  await tool('search_records', { ...search, cursor })
  // Spelling out a default is the same search.
  await tool('search_records', { ...search, sort: '-created_at', cursor })
  for (const change of [{ limit: 3 }, { filters: { plan: 'paid' } }, { sort: 'created_at' }, { cursor: 'eyJvZmZzZXQiOjJ9' }, { cursor: `${cursor}x` }, { cursor: '!!!' }]) {
    await toolError('search_records', { ...search, cursor, ...change }, 'invalid_input', 'cursor')
  }
})

test('searching and filtering', async () => {
  const articles = [
    article(uuid(1), '100% Open_Source!', { tags: ['a', 'b'], views: 5, score: 1.5, publishedOn: '2026-01-01' }),
    article(uuid(2), '1000 opensource tools', { tags: ['b'], views: 7, score: 2, publishedOn: '2026-01-02', body: 'findme' }),
  ]
  const { tool, toolError } = client(example({ articles }))
  const search = async (args: object) => (await tool('search_records', { type: 'article', sort: 'views', ...args })).records.map((record: Json) => record.fields.views)

  for (const [query, expected] of [['100%', [5]], ['N_S', [5]], ['OPEN', [5, 7]], ["' or 1=1 --", []], ['findme', []]] as const) assert.deepEqual(await search({ query }), expected, query)
  for (const [filters, expected] of [
    [{}, [5, 7]], [{ title: '100% Open_Source!' }, [5]], [{ tags: 'b' }, [5, 7]], [{ tags: 'a', views: 5 }, [5]], [{ tags: 'a', views: 7 }, []], [{ score: 2 }, [7]],
    // Start inclusive, end exclusive. A date counts as its midnight.
    [{ published_on: { start: '2026-01-01', end: '2026-01-02' } }, [5]], [{ published_on: { start: '2026-01-01T00:00:01Z' } }, [7]], [{ published_on: {} }, [5, 7]],
  ] as const) {
    assert.deepEqual(await search({ filters }), expected, JSON.stringify(filters))
  }
  for (const filters of [
    { views: '5' }, { views: 5.5 }, { title: 5 }, { score: '2' }, { tags: { a: 'b' } }, { published_on: '2026-01-01' }, { published_on: { from: '2026-01-01' } }, { title: { start: 'a' } },
    { title: null },
  ]) {
    await toolError('search_records', { type: 'article', filters }, 'invalid_input', `filters.${Object.keys(filters)[0]}`)
  }
  await toolError('search_records', { type: 'article', filters: { published_on: { start: '2026-02-31' } } }, 'invalid_input', 'filters.published_on.start')
  assert.deepEqual((await toolError('search_records', { type: 'person', filters: { plan: 'gold' } }, 'invalid_input', 'filters.plan')).allowed, ['free', 'paid'])
  await toolError('search_records', { type: 'article', filters: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`field_${i}`, 'x'])) }, 'invalid_input', 'filters')
})

test('ids match whole or not at all', async () => {
  const { tool, toolError } = client(example({ people: [person(12, '2026-01-01')], articles: [article(uuid(1), 'One'), article(uuid(2), 'Draft', { live: false })] }))
  assert.equal((await tool('get_record', { type: 'person', id: '12' })).record.id, '12')
  const answers = []
  for (const id of ['12abc', '012', '999999', '99999999999999999999999999', '-12']) answers.push(await toolError('get_record', { type: 'person', id }, 'not_found', 'id'))
  // A draft gets the same answer as one that was never there.
  for (const id of [uuid(2), uuid(3)]) answers.push(await toolError('get_record', { type: 'article', id }, 'not_found', 'id'))
  assert.equal(new Set(answers.map((answer) => JSON.stringify(answer))).size, 1)
})

test('values are typed and cleaned', async () => {
  const read = async (more: Partial<Article>) =>
    (await client(example({ articles: [article(uuid(1), 'x', more)] })).tool('get_record', { type: 'article', id: uuid(1) })).record.fields
  assert.deepEqual(await read({ title: 'Bell\x07 and\ttab\nline\r\u0085', views: 1299, score: 2.5, publishedOn: '2026-01-02', tags: ['a'], url: 'https://example.com/a?page=2' }), {
    title: 'Bell and\ttab\nline', tags: ['a'], url: 'https://example.com/a?page=2', views: 1299, score: 2.5,
    price: { currency: 'USD', amount_minor: 1299 }, published_on: '2026-01-02', body: null,
  })
  for (const url of ['ftp://example.com', 'javascript:alert(1)', 'mailto:jane@example.com', 'https://jane:pw@example.com', 'https://example.com/f?X-Amz-Signature=abc', 'https://example.com/f?a=1&access_token=abc', 'https://example.com/f?%73ig=abc', 'nonsense']) {
    assert.equal((await read({ url })).url, null, url)
  }
})

test('long values are cut and named, and results stay under the size cap', async () => {
  const long = article(uuid(1), 'é'.repeat(250), { body: '😀'.repeat(4001), tags: Array.from({ length: 60 }, (_, i) => `t${i}`), url: `https://example.com/${'a'.repeat(600)}` })
  const { record } = await client(example({ articles: [long] })).tool('get_record', { type: 'article', id: long.id })
  assert.deepEqual(record.truncated, ['tags', 'url', 'body'])
  assert.equal(record.fields.tags.length, 50)
  assert.equal(record.fields.url.length, 500)
  assert.equal([...record.fields.body].length, 4000)
  assert.ok(record.fields.body.endsWith('😀…'))

  // About 150 KB each once cut: 50 tags of 500 characters that take 6 bytes each in JSON.
  const big = [1, 2, 3].map((n) => article(uuid(n), `Big ${n}`, { tags: Array<string>(50).fill('\uFFFD\t'.repeat(250)) }))
  const seen = []
  const { tool } = client(example({ articles: big.map((row) => ({ ...row, tags: row.tags.map(() => '王\t'.repeat(3000)) })) }))
  let cursor: string | null | undefined
  while (cursor !== null) {
    const page = await tool('search_records', { type: 'article', limit: 50, ...(cursor ? { cursor } : {}) })
    assert.ok(page.records.length >= 1)
    seen.push(...page.records.map((row: Json) => row.fields.title))
    cursor = page.next_cursor
  }
  assert.deepEqual(seen, ['Big 1', 'Big 2', 'Big 3'])

  // One that is too big alone is cut shorter.
  const definition = example({ articles: [big[0]] })
  for (let i = 0; i < 6; i++) definition.records[1].fields.push({ key: `list_${i}`, type: 'list', description: 'A list.', read: () => Array(50).fill('王'.repeat(500)) })
  const huge = (await client(definition).tool('get_record', { type: 'article', id: uuid(1) })).record
  assert.ok(huge.truncated.includes('list_0'))
  assert.equal(huge.fields.title, 'Big 1')
})

test('a stored time without a timezone is an error, not a guess', async (t) => {
  t.mock.method(console, 'error', () => {})
  const definition = example({ people: [person(1, '2026-01-01', { createdAt: '2026-01-01 10:00:00' as unknown as Date })] })
  definition.records[0].find = () => Promise.resolve({ id: 1, createdAt: '2026-01-01 10:00:00' })
  await client(definition).toolError('get_record', { type: 'person', id: '1' }, 'internal_error')
})
