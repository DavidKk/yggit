import { BRANCH_FILTER_INPUT_PROPERTIES } from './branch-audit-helper'
import type { AgentToolDefinition } from './types'

export const BRANCH_AUDIT_TOOL_NAME = 'yggit_audit_branches'

export const BRANCH_AUDIT_MODEL_GUIDANCE =
  'When yggit_audit_branches is available, use it for branch listings with multiple filters. Put each requested merge condition in its own field: mergedInto for branches merged INTO a target, notMergedInto for exclusion, and containsBranch for target branches (e.g. patterns=["*release*","master"]) containing a specific source branch (git --contains). Use patterns=["feat/*","feature/*"] (OR matching with * and ?) when a naming category spans multiple prefixes or wildcards like "*hotfix*". Default to kind="all" (both local and remote) unless the user explicitly specifies local-only or remote-only; if 0 matches return, inspect suggestedPrefixes/hint before concluding none exist. For a scope-only follow-up, pass kind + reusePreviousFilters=true. Treat the current tool result as evidence.'

export const BRANCH_AUDIT_CAPABILITY = {
  page: 'git' as const,
  name: BRANCH_AUDIT_TOOL_NAME,
  description: `Audit local and remote branch refs by kind, author, prefix, multi-glob patterns, age, merge status, or names. Supports pagination and sidebar highlights. ${BRANCH_AUDIT_MODEL_GUIDANCE}`,
  inputSchema: {
    type: 'object' as const,
    properties: {
      ...BRANCH_FILTER_INPUT_PROPERTIES,
      reusePreviousFilters: { type: 'boolean', description: 'Reapply the last successful audit filters with the requested kind. Only use for scope-only follow-ups.' },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
    },
    required: [],
    additionalProperties: false,
  },
}

type AuditProperty = {
  type: string
  enum?: readonly string[]
  minimum?: number
  maximum?: number
  minLength?: number
  maxLength?: number
  maxItems?: number
  items?: AuditProperty
}

function matchesProperty(value: unknown, schema: AuditProperty): boolean {
  if (schema.type === 'string') {
    return (
      typeof value === 'string' && value.trim().length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? Infinity) && (!schema.enum || schema.enum.includes(value))
    )
  }
  if (schema.type === 'integer') {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity)
  }
  if (schema.type === 'array') {
    return Boolean(schema.items && Array.isArray(value) && value.length <= (schema.maxItems ?? Infinity) && value.every((item) => matchesProperty(item, schema.items!)))
  }
  return schema.type === 'boolean' && typeof value === 'boolean'
}

/** Drop nullish or blank optional fields produced by compact models before schema validation. */
export function sanitizeBranchAuditInput(input: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined || raw === null) continue
    if (typeof raw === 'string') {
      const trimmed = raw.trim()
      if (!trimmed) continue
      clean[key] = trimmed
      continue
    }
    if (Array.isArray(raw)) {
      const items = raw.map((v) => (typeof v === 'string' ? v.trim() : v)).filter((v) => v !== '' && v !== null && v !== undefined)
      if (items.length === 0) continue
      clean[key] = items
      continue
    }
    clean[key] = raw
  }
  return clean
}

export function validBranchAuditInput(input: unknown, schema: unknown = BRANCH_AUDIT_CAPABILITY.inputSchema): input is Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !schema || typeof schema !== 'object' || !('properties' in schema)) return false
  const properties = schema.properties as Record<string, AuditProperty>
  return (
    Boolean(properties) &&
    Object.entries(input).every(([key, value]) => Object.hasOwn(properties, key) && matchesProperty(value, properties[key])) &&
    (!('required' in schema) || !Array.isArray(schema.required) || schema.required.every((key) => Object.hasOwn(input, key)))
  )
}

export const BRANCH_AUDIT_SERVER_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: BRANCH_AUDIT_CAPABILITY.name,
    description: BRANCH_AUDIT_CAPABILITY.description,
    parameters: BRANCH_AUDIT_CAPABILITY.inputSchema as unknown as AgentToolDefinition['function']['parameters'],
  },
}

export function requiresLocalBranchAudit(args: Record<string, unknown>): boolean {
  return Boolean(args.mergedInto || args.notMergedInto || args.containsBranch || args.onlyMerged === true)
}
