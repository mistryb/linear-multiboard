import type { InputRules, InputSchema } from './contract'
import { invalid } from './error'

// Checks tool arguments against the tool's own inputSchema, so what tools/list promises is exactly what
// is enforced. Anything the schema doesn't declare is refused, never ignored. It knows only the JSON
// Schema keywords the contract's inputs use.

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a string has the shape of a metric, record type or field key, so it is safe to repeat in a message. */
export const isKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value)

/** Refuse text no stored value can contain. Postgres fails on a null byte. */
export function plainText(value: string, field: string): string {
  if (/[^\P{Cc}\t\n]/u.test(value)) throw invalid(`"${field}" can't contain control characters.`, field)
  return value
}

/** The arguments, with defaults filled in. */
export function checkInput(schema: InputSchema, args: Record<string, unknown>): Record<string, unknown> {
  for (const name of Object.keys(args)) {
    if (!Object.hasOwn(schema.properties, name)) {
      throw isKey(name)
        ? invalid(`This tool has no input "${name}".`, name, Object.keys(schema.properties))
        : invalid('This tool was given an input it does not have.', undefined, Object.keys(schema.properties))
    }
  }

  for (const name of schema.required ?? []) {
    if (!Object.hasOwn(args, name)) throw invalid(`The input "${name}" is required.`, name)
  }

  const checked: Record<string, unknown> = {}
  for (const [name, rules] of Object.entries(schema.properties)) {
    if (Object.hasOwn(args, name)) checked[name] = checkValue(name, args[name], rules)
    else if (rules.default !== undefined) checked[name] = rules.default
  }
  return checked
}

function checkValue(name: string, value: unknown, rules: InputRules): unknown {
  if (rules.type === 'integer') {
    const { minimum = -Infinity, maximum = Infinity } = rules
    if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum || value > maximum) {
      throw invalid(`"${name}" must be a whole number from ${minimum} to ${maximum}.`, name)
    }
    return value
  }

  if (rules.type === 'object') {
    if (!isObject(value)) throw invalid(`"${name}" must be an object.`, name)
    const keys = Object.keys(value)
    if (keys.length > (rules.maxProperties ?? Infinity)) throw invalid(`"${name}" can hold at most ${rules.maxProperties} fields.`, name)
    if (!keys.every(isKey)) throw invalid(`"${name}" has a name that is not a field key.`, name)
    return value
  }

  if (typeof value !== 'string') throw invalid(`"${name}" must be a string.`, name)
  if (rules.enum && !rules.enum.includes(value)) throw invalid(`"${name}" must be one of the allowed values.`, name, rules.enum)
  const length = [...value].length
  if (length < (rules.minLength ?? 0) || length > (rules.maxLength ?? Infinity)) {
    throw invalid(`"${name}" must be ${rules.minLength} to ${rules.maxLength} characters long.`, name)
  }
  if (rules.pattern && !new RegExp(rules.pattern, 'u').test(value)) {
    throw invalid(`"${name}" is not in the right format. ${rules.description ?? ''}`.trim(), name)
  }
  return value
}
