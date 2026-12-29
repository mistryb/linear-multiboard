import { createHmac, timingSafeEqual } from 'node:crypto'
import { LIMITS } from './contract'
import { invalid, PortfolioError } from './error'
import { isObject, plainText } from './input'
import { type Masking, mask } from './mask'
import { formatTime, parseTime } from './time'

export type FieldType = 'string' | 'text' | 'integer' | 'number' | 'boolean' | 'date' | 'datetime' | 'url' | 'money' | 'list'

/** One field a caller sees. A field that isn't declared is never returned, and doesn't exist as far as callers know. */
export interface Field<Row> {
  key: string
  type: FieldType
  description: string
  /** A masked field can't be searchable, filterable or sortable, because that would confirm its real value. */
  masking?: Masking
  searchable?: boolean
  filterable?: boolean
  /** Only for a value that is never null. */
  sortable?: boolean
  /** Left out of search_records, returned by get_record. */
  detailOnly?: boolean
  /** Every value the field can have. Filtering on any other is refused. */
  values?: string[]
  /** How to read the value from a row, if it isn't the property named by the key. Money is { currency, amount_minor }. */
  read?: (row: Row) => unknown
}

export interface TimeFilter {
  /** Inclusive. */
  start?: Date
  /** Exclusive. */
  end?: Date
}

/** A search that has been checked: only declared fields, and values of the right type. Treat every value as data, never as SQL. */
export interface Search {
  /** Text that any of the searchable fields must contain, ignoring case. % and _ are ordinary characters. */
  text?: string
  /** Field key and the value it must equal (a list must contain it), or a stretch of time for dates. All must match. */
  filters: Record<string, string | number | boolean | TimeFilter>
  /** Break ties by id, in the same direction, or pages will overlap. */
  sort: { key: string; descending: boolean }
  offset: number
  limit: number
}

export interface RecordType<Row = never> {
  key: string
  name: string
  description: string
  /** True when the records are people, belong to a person, or were written by one. */
  personal: boolean
  /** A sortable field, "-" in front for newest or biggest first. */
  defaultSort: string
  fields: Field<Row>[]
  /** An id must not say who a person is: no emails, usernames or slugs made from names. */
  id: (row: Row) => string | number
  search: (search: Search) => Promise<{ rows: Row[]; total: number }>
  /** The row with exactly this id, or null. Rows that search leaves out don't exist here either. */
  find: (id: string) => Promise<Row | null>
}

// Definitions hold record types of different rows, and only the functions inside know which.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyRecordType = RecordType<any>
type AnyField = AnyRecordType['fields'][number]

/** Lets TypeScript check a record type's functions against its rows. */
export const recordType = <Row>(type: RecordType<Row>): AnyRecordType => type

interface OutRecord {
  id: string
  fields: Record<string, unknown>
  truncated: string[]
}

const keysWhere = (type: AnyRecordType, test: (field: AnyField) => unknown) => type.fields.filter(test).map((field) => field.key)
const isTime = (field: AnyField) => field.type === 'date' || field.type === 'datetime'

export const describeRecordType = (type: AnyRecordType) => ({
  key: type.key,
  name: type.name,
  description: type.description,
  personal: type.personal,
  default_sort: type.defaultSort,
  fields: type.fields.map((field) => ({
    key: field.key,
    type: field.type,
    description: field.description,
    masking: field.masking ?? 'none',
    searchable: field.searchable ?? false,
    filterable: field.filterable ?? false,
    sortable: field.sortable ?? false,
    detail_only: field.detailOnly ?? false,
    ...(field.values ? { values: field.values } : {}),
  })),
})

export async function searchRecords(type: AnyRecordType, input: Record<string, unknown>, secret: string) {
  const limit = input.limit as number
  const sort = (input.sort as string | undefined) ?? type.defaultSort
  const text = input.query as string | undefined
  const given = Object.entries((input.filters as Record<string, unknown> | undefined) ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
  const cursor = new Cursor(secret, JSON.stringify([type.key, text ?? null, given, sort, limit]))
  const offset = cursor.read(input.cursor as string | undefined)

  if (text !== undefined) {
    if (!keysWhere(type, (field) => field.searchable).length) {
      throw invalid('This record type has no searchable fields. Leave out "query".', 'query')
    }
    plainText(text, 'query')
  }

  const filters: Search['filters'] = {}
  for (const [key, value] of given) {
    const allowed = keysWhere(type, (field) => field.filterable)
    const field = type.fields.find((other) => other.key === key)
    if (!field) throw new PortfolioError('unknown_field', `There is no field "${key}" on this record type.`, `filters.${key}`, allowed)
    if (!field.filterable) throw invalid(`"${key}" can't be filtered on.`, `filters.${key}`, allowed)
    filters[key] = isTime(field) ? timeFilter(field, value) : plainFilter(field, value)
  }

  const key = sort.replace(/^-/, '')
  const sortable = keysWhere(type, (field) => field.sortable)
  if (!type.fields.some((field) => field.key === key)) {
    throw new PortfolioError('unknown_field', `There is no field "${key}" on this record type.`, 'sort', sortable)
  }
  if (!sortable.includes(key)) throw invalid(`"${key}" can't be sorted by.`, 'sort', sortable)

  const { rows, total } = await type.search({ text, filters, sort: { key, descending: sort.startsWith('-') }, offset, limit })
  const records = fit(rows.slice(0, limit).map((row) => toRecord(type, row, false)))
  const next = offset + records.length

  return { type: type.key, records, total, next_cursor: records.length > 0 && next < total ? cursor.write(next) : null }
}

export async function getRecord(type: AnyRecordType, id: string) {
  const row = await type.find(id)
  // Some databases ignore case, or read "12abc" as 12.
  if (row === null || row === undefined || String(type.id(row)) !== id) throw new PortfolioError('not_found', 'There is no such record.', 'id')
  return { type: type.key, record: toRecord(type, row, true) }
}

function plainFilter(field: AnyField, value: unknown): string | number | boolean {
  const input = `filters.${field.key}`
  if (field.type === 'boolean' && typeof value === 'boolean') return value
  if (field.type === 'integer' && Number.isSafeInteger(value)) return value as number
  if (field.type === 'number' && typeof value === 'number') return value
  if (['boolean', 'integer', 'number'].includes(field.type)) throw invalid(`"${input}" must be a ${field.type}.`, input)
  if (typeof value !== 'string') throw invalid(`"${input}" must be a string.`, input)
  if (field.values && !field.values.includes(value)) throw invalid(`"${input}" must be one of the allowed values.`, input, field.values)
  return plainText(value, input)
}

function timeFilter(field: AnyField, value: unknown): TimeFilter {
  const input = `filters.${field.key}`
  if (!isObject(value) || Object.keys(value).some((bound) => bound !== 'start' && bound !== 'end')) {
    throw invalid(`"${input}" must be an object with "start", "end" or both.`, input, ['start', 'end'])
  }
  const read = (bound: 'start' | 'end') => {
    if (!Object.hasOwn(value, bound)) return undefined
    const time = value[bound]
    if (typeof time !== 'string') throw invalid(`"${input}.${bound}" must be a string.`, `${input}.${bound}`)
    return parseTime(time, `${input}.${bound}`)
  }
  return { start: read('start'), end: read('end') }
}

/**
 * Where the next page starts. Signed together with the rest of the search, so it only works with the
 * same arguments. It holds no search text and no record values.
 */
class Cursor {
  constructor(
    private readonly secret: string,
    private readonly search: string,
  ) {}

  write(offset: number): string {
    return Buffer.from(`${offset}.${this.sign(offset).toString('hex')}`).toString('base64url')
  }

  read(cursor: string | undefined): number {
    if (cursor === undefined) return 0
    const parts = Buffer.from(cursor, 'base64url').toString('latin1').match(/^([1-9][0-9]{0,14})\.([0-9a-f]{64})$/)
    const offset = Number(parts?.[1])
    if (!parts || !timingSafeEqual(Buffer.from(parts[2], 'hex'), this.sign(offset)) || this.write(offset) !== cursor) {
      throw invalid('That cursor does not belong to this search. Send next_cursor from the previous page with every other argument unchanged.', 'cursor')
    }
    return offset
  }

  private sign(offset: number): Buffer {
    return createHmac('sha256', `portfolio-mcp-cursor|${this.secret}`).update(`${offset}|${this.search}`).digest()
  }
}

// --- Rows to records: the declared fields and nothing else, typed, masked, cleaned and cut to size ---

const ROOM = LIMITS.max_result_bytes - 2048
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))

/** The first of these records that fit in one result together. Always at least one. */
function fit(records: OutRecord[]): OutRecord[] {
  let size = 0
  const end = records.findIndex((record, index) => (size += bytes(record) + 1) > ROOM && index > 0)
  return end === -1 ? records : records.slice(0, end)
}

function toRecord(type: AnyRecordType, row: unknown, detail: boolean): OutRecord {
  // A single record that is too big on its own has its long fields cut shorter until it fits.
  for (let divisor = 1; ; divisor *= 2) {
    const record = serialize(type, row, detail, divisor)
    if (bytes(record) <= ROOM || divisor >= 512) return record
  }
}

function serialize(type: AnyRecordType, row: unknown, detail: boolean, divisor: number): OutRecord {
  const fields: Record<string, unknown> = {}
  const truncated: string[] = []
  for (const field of type.fields) {
    if (field.detailOnly && !detail) continue
    const raw = field.read ? field.read(row) : (row as Record<string, unknown>)[field.key]
    let cut = false
    fields[field.key] = raw === null || raw === undefined ? null : toValue(field, raw, divisor, () => (cut = true))
    if (cut) truncated.push(field.key)
  }
  return { id: String(type.id(row)), fields, truncated }
}

function toValue(field: AnyField, raw: unknown, divisor: number, onCut: () => void): unknown {
  const max = (limit: number) => Math.max(1, Math.floor(limit / divisor))
  const shorten = (value: string, limit: number) => {
    const characters = [...value]
    if (characters.length <= limit) return value
    onCut()
    return `${characters.slice(0, limit - 1).join('')}…`
  }

  switch (field.type) {
    case 'integer':
      return finite(raw, Math.trunc)
    case 'number':
      return finite(raw, (value) => value)
    case 'boolean':
      // A database driver may give 0 and 1, or "0" and "1".
      return raw === true || raw === 1 || raw === '1' || raw === 'true' || raw === 't'
    case 'date':
      return typeof raw === 'string' ? raw.slice(0, 10) : toDate(raw).toISOString().slice(0, 10)
    case 'datetime':
      return formatTime(toDate(raw))
    case 'money': {
      const { currency, amount_minor } = raw as { currency: string; amount_minor: number }
      return { currency: currency.toUpperCase(), amount_minor: Math.trunc(Number(amount_minor)) }
    }
    case 'url': {
      const url = safeUrl(clean(raw))
      return url === null ? null : shorten(url, max(LIMITS.max_string_length))
    }
    case 'list': {
      const items = [...(raw as Iterable<unknown>)]
      const limit = max(LIMITS.max_list_items)
      if (items.length > limit) onCut()
      return items.slice(0, limit).map((item) => shorten(clean(item), max(LIMITS.max_string_length)))
    }
    default: {
      // Mask before cutting, so half an email is never left at the end.
      const value = mask(field.masking ?? 'none', clean(raw))
      return value === null ? null : shorten(value, max(field.type === 'text' ? LIMITS.max_text_length : LIMITS.max_string_length))
    }
  }
}

const finite = (raw: unknown, read: (value: number) => number) => (Number.isFinite(Number(raw)) ? read(Number(raw)) : null)

/** A string without a timezone is refused: it would be read in the server's own. */
function toDate(raw: unknown): Date {
  if (typeof raw === 'string' && !/(Z|[+-]\d{2}:?\d{2})$/.test(raw)) throw new Error('a stored time has no timezone. Read it into a Date first')
  const time = raw instanceof Date ? raw : new Date(raw as string | number)
  if (Number.isNaN(time.getTime())) throw new Error('a stored time is not a time')
  return time
}

/** Valid text without control characters, except newline and tab. */
const clean = (raw: unknown) => String(raw).replace(/\p{Cs}/gu, '\uFFFD').replace(/[^\P{Cc}\t\n]/gu, '')

/** An http(s) address. One with a password, signature or token in it is null. */
function safeUrl(text: string): string | null {
  if (!URL.canParse(text)) return null
  const url = new URL(text)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
  const secret = /(^|[&;?])[^=&;]*(token|secret|signature|password|credential|api_?key|\bsig|\bkey|\bcode|\bauth)[^=&;]*=/i
  const decoded = (part: string) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  }
  return [url.search, url.hash].some((part) => secret.test(decoded(part.slice(1)))) ? null : text
}

/**
 * Search and find over a list that is held in memory or read in one go. Fine for a few thousand rows.
 * Otherwise write search and find as queries.
 */
export function overList<Row>(rows: () => Row[] | Promise<Row[]>, fields: Field<Row>[], id: (row: Row) => string | number): Pick<RecordType<Row>, 'search' | 'find'> {
  const value = (row: Row, key: string) => {
    const field = fields.find((other) => other.key === key)
    return field?.read ? field.read(row) : (row as Record<string, unknown>)[key]
  }
  const time = (raw: unknown) => (raw === null || raw === undefined ? NaN : toDate(typeof raw === 'string' && raw.length === 10 ? `${raw}T00:00:00Z` : raw).getTime())
  const matches = (row: Row, key: string, wanted: string | number | boolean | TimeFilter) => {
    const has = value(row, key)
    if (typeof wanted !== 'object') return Array.isArray(has) ? has.includes(wanted) : has === wanted
    const at = time(has)
    return !Number.isNaN(at) && (!wanted.start || at >= wanted.start.getTime()) && (!wanted.end || at < wanted.end.getTime())
  }
  const compare = (a: unknown, b: unknown) => {
    if (typeof a === 'number' && typeof b === 'number') return a - b
    if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime()
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
  }

  return {
    async search({ text, filters, sort, offset, limit }) {
      const searchable = fields.filter((field) => field.searchable)
      const found = (await rows())
        .filter((row) => Object.entries(filters).every(([key, wanted]) => matches(row, key, wanted)))
        .filter((row) => text === undefined || searchable.some(({ key }) => String(value(row, key) ?? '').toLowerCase().includes(text.toLowerCase())))
        .sort((a, b) => (sort.descending ? -1 : 1) * (compare(value(a, sort.key), value(b, sort.key)) || compare(id(a), id(b))))
      return { rows: found.slice(offset, offset + limit), total: found.length }
    },
    async find(wanted) {
      return (await rows()).find((row) => String(id(row)) === wanted) ?? null
    },
  }
}
