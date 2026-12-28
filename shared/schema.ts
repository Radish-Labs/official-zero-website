/**
 * A small part of JSON Schema: enough to check what a browser or an agent sends, and to describe tools to Claude and ChatGPT
 * with the same definition. Unknown fields are refused, so a typo never disappears silently.
 */
export type Schema = {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: false
  items?: Schema
  minItems?: number
  maxItems?: number
  enum?: (string | number)[]
  minLength?: number
  maxLength?: number
  pattern?: string
  minimum?: number
  maximum?: number
  default?: unknown
  /** Also accept null, which means "clear this". */
  nullable?: boolean
}

type Extra = Partial<Schema>
export const s = {
  text: (maxLength: number, description?: string, extra: Extra = {}): Schema => ({ type: 'string', maxLength, ...(description ? { description } : {}), ...extra }),
  // Real ids have 16 characters; the demo uses readable ones such as ac_zero_ig. Whether one exists is for the service to find out.
  id: (description?: string): Schema => ({ type: 'string', pattern: '^[a-z]{2,3}_[0-9a-z_]{2,40}$', ...(description ? { description } : {}) }),
  pick: (values: readonly (string | number)[], description?: string): Schema => ({ type: typeof values[0] === 'number' ? 'number' : 'string', enum: [...values], ...(description ? { description } : {}) }),
  bool: (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) }),
  int: (minimum: number, maximum: number, description?: string): Schema => ({ type: 'integer', minimum, maximum, ...(description ? { description } : {}) }),
  number: (minimum: number, maximum: number, description?: string): Schema => ({ type: 'number', minimum, maximum, ...(description ? { description } : {}) }),
  day: (description = 'A Jakarta date, YYYY-MM-DD'): Schema => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description }),
  moment: (description = 'A Jakarta date and time, YYYY-MM-DDTHH:MM'): Schema => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$', description }),
  list: (items: Schema, maxItems: number, description?: string): Schema => ({ type: 'array', items, maxItems, ...(description ? { description } : {}) }),
  object: (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema => ({
    type: 'object',
    properties,
    required,
    additionalProperties: false,
    ...(description ? { description } : {}),
  }),
  orNull: (schema: Schema): Schema => ({ ...schema, nullable: true }),
}

export type SchemaIssue = { path: string; message: string; vars: Record<string, string | number> }

export function validate(schema: Schema, value: unknown, path = ''): SchemaIssue | null {
  const name = path || 'This'
  const issue = (message: string, vars: Record<string, string | number> = {}): SchemaIssue => ({ path, message, vars: { field: name, ...vars } })
  if (value === null) return schema.nullable ? null : issue('{field} is missing.')
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) return issue('{field} must be an object.')
      const record = value as Record<string, unknown>
      for (const key of schema.required ?? []) if (record[key] === undefined) return { path: join(path, key), message: '{field} is missing.', vars: { field: join(path, key) } }
      for (const key of Object.keys(record)) {
        const child = schema.properties && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined
        if (!child) return { path: join(path, key), message: '{field} is not something this accepts.', vars: { field: join(path, key) } }
        if (record[key] === undefined) continue
        const found = validate(child, record[key], join(path, key))
        if (found) return found
      }
      return null
    }
    case 'array': {
      if (!Array.isArray(value)) return issue('{field} must be a list.')
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return issue('{field} can hold {max} at most.', { max: schema.maxItems })
      if (schema.minItems !== undefined && value.length < schema.minItems) return issue('{field} needs at least {min}.', { min: schema.minItems })
      for (let i = 0; i < value.length; i++) {
        const found = schema.items && validate(schema.items, value[i], `${path}[${i}]`)
        if (found) return found
      }
      return null
    }
    case 'string': {
      if (typeof value !== 'string') return issue('{field} must be text.')
      if (schema.maxLength !== undefined && [...value].length > schema.maxLength) return issue('{field} can have {max} characters at most.', { max: schema.maxLength })
      if (schema.minLength !== undefined && [...value.trim()].length < schema.minLength) return issue('{field} is missing.')
      if (schema.enum && !schema.enum.includes(value)) return issue('{field} must be one of: {options}.', { options: schema.enum.join(', ') })
      if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) return issue('{field} does not look right.')
      return null
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value) || (schema.type === 'integer' && !Number.isInteger(value))) return issue('{field} must be a number.')
      if (schema.enum && !schema.enum.includes(value)) return issue('{field} must be one of: {options}.', { options: schema.enum.join(', ') })
      if (schema.minimum !== undefined && value < schema.minimum) return issue('{field} must be {min} or more.', { min: schema.minimum })
      if (schema.maximum !== undefined && value > schema.maximum) return issue('{field} must be {max} or less.', { max: schema.maximum })
      return null
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : issue('{field} must be true or false.')
  }
}

const join = (path: string, key: string) => (path ? `${path}.${key}` : key)

/** The definition as other programs expect it: `nullable` becomes a type list. */
export function toJsonSchema(schema: Schema): Record<string, unknown> {
  const { nullable, properties, items, enum: options, ...rest } = schema
  const out: Record<string, unknown> = { ...rest }
  if (nullable) out.type = [schema.type, 'null']
  if (options) out.enum = nullable ? [...options, null] : options
  if (properties) out.properties = Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, toJsonSchema(v)]))
  if (items) out.items = toJsonSchema(items)
  return out
}
