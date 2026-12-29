import type { Definition } from '../definition'
import { each } from '../metrics'
import { type Field, overList, recordType } from '../records'
import type { Range } from '../time'

// A made-up app, so the shared server can be tested without the app's own data.

export interface Person {
  id: number
  name: string | null
  email: string | null
  phone: string | null
  bio: string | null
  plan: string
  secret: string
  createdAt: Date
}

export interface Article {
  id: string
  title: string
  tags: string[]
  url: string | null
  views: number
  score: number | null
  live: boolean
  publishedOn: string | null
  body: string | null
}

export interface Data {
  people: Person[]
  articles: Article[]
  payments: { at: Date; amount: number; currency: string }[]
  visits: { at: Date; person: number }[]
}

export const utc = (time: string) => new Date(`${time.replace(' ', 'T')}${time.length === 10 ? 'T00:00:00' : ''}Z`)

export const person = (id: number, createdAt: string, more: Partial<Person> = {}): Person => ({
  id,
  name: 'Ann Lee',
  email: 'ann@example.com',
  phone: null,
  bio: null,
  plan: 'free',
  secret: 'PLANTED',
  createdAt: utc(createdAt),
  ...more,
})

export const article = (id: string, title: string, more: Partial<Article> = {}): Article => ({
  id,
  title,
  tags: [],
  url: null,
  views: 0,
  score: null,
  live: true,
  publishedOn: null,
  body: null,
  ...more,
})

export function example(given: Partial<Data> = {}): Definition {
  const data: Data = { people: [], articles: [], payments: [], visits: [], ...given }
  const within = (at: Date, { from, to }: Range) => at >= from && at < to

  const people: Field<Person>[] = [
    { key: 'name', type: 'string', description: 'Masked name.', masking: 'name' },
    { key: 'email', type: 'string', description: 'Masked email.', masking: 'email' },
    { key: 'phone', type: 'string', description: 'Masked phone.', masking: 'phone' },
    { key: 'plan', type: 'string', description: 'Plan.', values: ['free', 'paid'], filterable: true },
    { key: 'created_at', type: 'datetime', description: 'When they signed up.', filterable: true, sortable: true, read: (row) => row.createdAt },
    { key: 'bio', type: 'text', description: 'What they wrote.', masking: 'text', detailOnly: true },
  ]
  const articles: Field<Article>[] = [
    { key: 'title', type: 'string', description: 'Title.', searchable: true, filterable: true, sortable: true },
    { key: 'tags', type: 'list', description: 'Tags.', filterable: true },
    { key: 'url', type: 'url', description: 'Link.' },
    { key: 'views', type: 'integer', description: 'Views.', filterable: true, sortable: true },
    { key: 'score', type: 'number', description: 'Score.', filterable: true },
    { key: 'price', type: 'money', description: 'Price.', read: (row) => ({ currency: 'usd', amount_minor: row.views }) },
    { key: 'published_on', type: 'date', description: 'Publication date.', filterable: true, read: (row) => row.publishedOn },
    { key: 'body', type: 'text', description: 'The article.', detailOnly: true },
  ]

  return {
    app: { key: 'example-app', name: 'Example App', url: 'https://example.com', description: 'A made-up app.' },
    keyMetric: 'paying_now',
    metrics: [
      {
        key: 'users_total', name: 'Users', definition: 'People.', unit: 'count', aggregation: 'snapshot',
        read: each(({ to }) => data.people.filter((row) => row.createdAt < to).length),
      },
      {
        key: 'users_new', name: 'New users', definition: 'People created in the period.', unit: 'count', aggregation: 'sum',
        read: each((range) => data.people.filter((row) => within(row.createdAt, range)).length),
      },
      {
        key: 'users_active', name: 'Active users', definition: 'Different people who visited.', unit: 'count', aggregation: 'distinct', availableFrom: '2026-01-10',
        read: each((range) => new Set(data.visits.filter((row) => within(row.at, range)).map((row) => row.person)).size),
      },
      {
        key: 'revenue', name: 'Revenue', definition: 'Payments.', unit: 'money', aggregation: 'sum',
        currencies: () => (data.payments.length ? data.payments.map((row) => row.currency) : ['USD']),
        read: each((range) => {
          const sums: Record<string, number> = {}
          for (const row of data.payments) if (within(row.at, range)) sums[row.currency] = (sums[row.currency] ?? 0) + row.amount
          return sums
        }),
      },
      {
        key: 'paying_now', name: 'Paying now', definition: 'People on the paid plan.', unit: 'count', aggregation: 'snapshot', currentOnly: true,
        read: (ranges) => ranges.map(() => data.people.filter((row) => row.plan === 'paid').length),
      },
      { key: 'downloads', name: 'Downloads', definition: 'Not kept.', unit: 'count', aggregation: 'sum', unavailable: 'not_tracked', message: 'Downloads are not recorded.' },
      {
        key: 'broken', name: 'Broken', definition: 'Always fails.', unit: 'count', aggregation: 'sum',
        read: () => {
          throw new Error('SELECT * FROM secret_table failed')
        },
      },
      { key: 'confused', name: 'Confused', definition: 'Has no number.', unit: 'count', aggregation: 'sum', read: (ranges) => ranges.map(() => NaN) },
    ],
    records: [
      recordType<Person>({
        key: 'person', name: 'People', description: 'People with an account.', personal: true, defaultSort: '-created_at',
        fields: people, id: (row) => row.id, ...overList(() => data.people, people, (row) => row.id),
      }),
      recordType<Article>({
        key: 'article', name: 'Articles', description: 'Published articles.', personal: false, defaultSort: 'title',
        fields: articles, id: (row) => row.id, ...overList(() => data.articles.filter((row) => row.live), articles, (row) => row.id),
      }),
    ],
  }
}
