import file from './contract.v1.schema.json' with { type: 'json' }

// The portfolio MCP contract, read from contract.v1.schema.json. That file is a copy and is never edited
// here: tool names, descriptions, input schemas and limits all come from it, so the server can't drift
// from the contract.

export interface InputRules {
  type: 'string' | 'integer' | 'object'
  description?: string
  enum?: string[]
  pattern?: string
  default?: unknown
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  maxProperties?: number
}

export interface InputSchema {
  type: string
  additionalProperties: boolean
  required?: string[]
  properties: Record<string, InputRules>
}

export interface Tool {
  name: string
  title: string
  description: string
  annotations: Record<string, boolean>
  inputSchema: InputSchema
}

export const VERSION = file.contract_version
export const LIMITS = file.limits
export const STANDARD_METRICS = file.standard_metrics

/** The five tools, as tools/list serves them. */
export const TOOLS: Tool[] = (file.tools as unknown as Tool[]).map(
  ({ name, title, description, annotations, inputSchema }) => ({ name, title, description, annotations, inputSchema }),
)
