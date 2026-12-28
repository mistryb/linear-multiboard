import { STANDARD_METRICS, VERSION } from './contract'
import { isKey } from './input'
import { describeMetric, type Metric } from './metrics'
import { type AnyRecordType, describeRecordType, type Field, type FieldType } from './records'

/**
 * What one app shows on its portfolio MCP server. This is the only part an app writes itself. Nothing is
 * exposed unless it is listed here.
 */
export interface Definition {
  app: {
    /** Lower case, digits and dashes, such as "example-app". Clients know the app by it, so it never changes. */
    key: string
    name: string
    url: string
    description: string
  }
  /** The four shared metrics (users_total, users_new, users_active, revenue), available or not, and then the app's own. */
  metrics: Metric[]
  /** The key of the metric that best says whether the app is doing its job. */
  keyMetric: string
  records: AnyRecordType[]
}

const USES: [keyof Field<never>, FieldType[]][] = [
  ['searchable', ['string', 'text', 'url']],
  ['filterable', ['string', 'integer', 'number', 'boolean', 'date', 'datetime', 'url', 'list']],
  ['sortable', ['string', 'integer', 'number', 'boolean', 'date', 'datetime']],
]

/** Refuses a definition that breaks the contract or would leak, when the server starts rather than when it is called. */
export function checkDefinition({ app, metrics, keyMetric, records }: Definition): void {
  const must = (condition: unknown, message: string) => {
    if (!condition) throw new Error(`Portfolio definition: ${message}`)
  }
  const unique = (keys: string[], what: string) => {
    keys.forEach((key) => must(isKey(key), `"${key}" can't be the key of a ${what}`))
    must(new Set(keys).size === keys.length, `two of a kind have the same key (${what})`)
  }

  must(/^[a-z][a-z0-9-]{0,63}$/.test(app.key), `"${app.key}" can't be the app's key`)
  unique(metrics.map((metric) => metric.key), 'metric')
  must(metrics.some((metric) => metric.key === keyMetric), 'the key metric is not one of the metrics')
  for (const { key, unit, aggregation } of STANDARD_METRICS) {
    const metric = metrics.find((other) => other.key === key)
    must(metric, `the shared metric ${key} is missing. Declare it as unavailable if the app has no such thing`)
    must(metric?.unit === unit && metric.aggregation === aggregation, `the shared metric ${key} must be a ${unit} with aggregation ${aggregation}`)
  }

  unique(records.map((type) => type.key), 'record type')
  for (const type of records) {
    unique(type.fields.map((field) => field.key), 'field')
    must(type.fields.find((field) => field.key === type.defaultSort.replace(/^-/, ''))?.sortable, `the default sort of ${type.key} is not a sortable field`)
    for (const field of type.fields) {
      const name = `${type.key}.${field.key}`
      for (const [use, types] of USES) must(!field[use] || types.includes(field.type), `${name} is a ${field.type}, so it can't be ${use}`)
      if ((field.masking ?? 'none') === 'none') continue
      must(!field.searchable && !field.filterable && !field.sortable && !field.values, `${name} is masked, so it can't be searched, filtered, sorted or list its values`)
      must(field.type === 'string' || field.type === 'text', `${name} is a ${field.type}, which can't be masked`)
      must(type.personal || field.masking === 'text', `${type.key} masks ${field.key}, so it is personal`)
    }
  }
}

export const describe = (definition: Definition) => ({
  contract_version: VERSION,
  app: definition.app,
  key_metric: definition.keyMetric,
  metrics: definition.metrics.map(describeMetric),
  record_types: definition.records.map(describeRecordType),
})
