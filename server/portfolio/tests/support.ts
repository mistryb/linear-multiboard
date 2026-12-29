import assert from 'node:assert/strict'
import { Ajv2020 } from 'ajv/dist/2020.js'
import contract from '../contract.v1.schema.json' with { type: 'json' }
import type { Definition } from '../definition'
import { portfolio } from '../server'

// Calls the portfolio MCP server the way a client does, and checks every answer against the contract's
// JSON Schema.

// Obviously fake, and exactly as long as the contract asks for.
export const TOKEN = 'fake-portfolio-token-0123456789a'

const ajv = new Ajv2020({ strict: false })
ajv.addSchema(contract)

export function assertMatchesContract(definition: string, value: unknown) {
  const valid = ajv.validate(`${contract.$id}#/$defs/${definition}`, value)
  assert.ok(valid, `${definition}: ${ajv.errorsText()}`)
}

/** Any JSON object. The tests say what they expect in it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any

export function client(definition: Definition, { now = new Date(), token = TOKEN as string | undefined } = {}) {
  const clock = { now }
  const ip = { address: '127.0.0.1' }
  const app = portfolio(definition, { token: () => token, now: () => clock.now, clientIp: () => ip.address })

  const send = async (body: string, authorization: string | null = `Bearer ${TOKEN}`, method = 'POST') =>
    app.request('/', { method, headers: { 'Content-Type': 'application/json', ...(authorization === null ? {} : { Authorization: authorization }) }, ...(method === 'POST' ? { body } : {}) })
  const rpc = (method: string, params?: unknown, authorization?: string | null) => send(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), authorization)

  const call = async (name: string, args: unknown): Promise<Json> => {
    const response = await rpc('tools/call', { name, arguments: args })
    assert.equal(response.status, 200)
    const { result } = (await response.json()) as Json
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    assert.ok(Buffer.byteLength(JSON.stringify(result.structuredContent)) <= contract.limits.max_result_bytes)
    return result
  }

  return {
    clock,
    ip,
    send,
    rpc,
    /** Call a tool that should answer. */
    async tool(name: string, args: Record<string, unknown> = {}): Promise<Json> {
      const { isError, structuredContent } = await call(name, args)
      assert.equal(isError, false, JSON.stringify(structuredContent))
      assertMatchesContract(`${name}_output`, structuredContent)
      return structuredContent
    },
    /** Call a tool that should fail. */
    async toolError(name: string, args: Record<string, unknown>, code: string, field?: string): Promise<Json> {
      const { isError, structuredContent } = await call(name, args)
      assert.equal(isError, true, `${name} ${JSON.stringify(args).slice(0, 200)} should fail`)
      assertMatchesContract('error_output', structuredContent)
      assert.equal(structuredContent.error.code, code, structuredContent.error.message)
      if (field !== undefined) assert.equal(structuredContent.error.field, field)
      return structuredContent.error
    },
  }
}
