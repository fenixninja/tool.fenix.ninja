import type { ExecutionTier } from '@/oaw/tiers';
import { coerceValue, type Field, type Fields, type FieldValue } from './fields';
import { toolId, type ResolvedTool } from './tool';

export const JSON_SCHEMA_DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema' as const;

export type JsonSchemaProperty = {
  type: 'boolean' | 'string' | 'number' | 'integer' | 'array' | 'object';
  title?: string;
  description?: string;
  default?: unknown;
  enum?: readonly string[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
  format?: string;
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: readonly string[];
  additionalProperties?: boolean;
  'x-unit'?: string;
  'x-step'?: number;
  'x-when'?: true;
  'x-display'?: string;
};

export type ToolOptionsSchema = {
  $schema: typeof JSON_SCHEMA_DRAFT_2020_12;
  $id?: string;
  title: string;
  description: string;
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required: string[];
  additionalProperties: false;
  'x-tool-id': string;
  'x-host-id': string;
  'x-execution-tier': ExecutionTier;
};

export type ToolInvocationSchema = ToolOptionsSchema;

export type ToolSchemaOptions = {
  tier?: ExecutionTier;
  executionTier?: ExecutionTier;
  schemaUrl?: string;
  $id?: string;
};

function fieldToJsonSchema(definition: Field, override: unknown): JsonSchemaProperty {
  const defaultValue =
    override === undefined ? definition.default : coerceValue(definition, override);
  const base: Partial<JsonSchemaProperty> = {
    title: definition.label,
    ...(definition.help ? { description: definition.help } : {}),
    ...(typeof definition.when === 'function' ? { 'x-when': true as const } : {}),
  };

  switch (definition.kind) {
    case 'toggle':
      return {
        type: 'boolean',
        default: defaultValue,
        ...base,
      };
    case 'select':
      return {
        type: 'string',
        enum: definition.options.filter((option) => !option.disabled).map((option) => option.value),
        default: defaultValue,
        'x-display': definition.display,
        ...base,
      };
    case 'number':
      return {
        type: 'number',
        default: defaultValue,
        'x-display': definition.display,
        ...(definition.min !== undefined ? { minimum: definition.min } : {}),
        ...(definition.max !== undefined ? { maximum: definition.max } : {}),
        ...(definition.step !== undefined ? { 'x-step': definition.step } : {}),
        ...(definition.unit ? { 'x-unit': definition.unit } : {}),
        ...base,
      };
    case 'text':
      return {
        type: 'string',
        default: defaultValue,
        ...(definition.maxLength !== undefined ? { maxLength: definition.maxLength } : {}),
        ...base,
      };
    case 'color':
      return {
        type: 'string',
        pattern: '^#[0-9a-fA-F]{6}$',
        format: 'color',
        default: defaultValue,
        ...base,
      };
  }
}

export function fieldsToJsonSchema(
  fields: Fields,
  overrides?: Readonly<Record<string, FieldValue>> | null,
): { properties: Record<string, JsonSchemaProperty>; required: string[] } {
  const properties: Record<string, JsonSchemaProperty> = {};
  for (const [key, definition] of Object.entries(fields)) {
    properties[key] = fieldToJsonSchema(definition, overrides?.[key]);
  }
  return { properties, required: [] };
}

export function toolToInputSchema(
  tool: ResolvedTool,
  fields: Fields,
  options: ToolSchemaOptions = {},
): ToolOptionsSchema {
  const { properties, required } = fieldsToJsonSchema(fields, tool.preset?.values);
  const id = options.schemaUrl ?? options.$id;
  const tier = options.tier ?? options.executionTier ?? 'isomorphic';

  return {
    $schema: JSON_SCHEMA_DRAFT_2020_12,
    ...(id ? { $id: id } : {}),
    title: tool.title,
    description: tool.description,
    type: 'object',
    properties,
    required,
    additionalProperties: false,
    'x-tool-id': toolId(tool),
    'x-host-id': tool.host,
    'x-execution-tier': tier,
  };
}

const TEXTUAL_KINDS = new Set([
  '*',
  'textual',
  'application/json',
  'application/xml',
  'application/yaml',
]);

function takesTextInput(tool: ResolvedTool): boolean {
  if (!tool.accepts) return tool.limits?.maxTextBytes !== undefined;
  if (tool.accepts.kinds.length === 0) return true;
  if ((tool.accepts.text?.length ?? 0) > 0) return true;
  if (tool.limits?.maxTextBytes !== undefined) return true;
  return tool.accepts.kinds.some((kind) => TEXTUAL_KINDS.has(kind) || kind.startsWith('text/'));
}

export function toolToInvocationSchema(
  tool: ResolvedTool,
  fields: Fields,
  options: ToolSchemaOptions = {},
): ToolInvocationSchema {
  const { properties: optionProperties, required: optionRequired } = fieldsToJsonSchema(
    fields,
    tool.preset?.values,
  );
  const id = options.schemaUrl ?? options.$id;
  const tier = options.tier ?? options.executionTier ?? 'isomorphic';
  const properties: Record<string, JsonSchemaProperty> = {};

  if (takesTextInput(tool)) {
    properties.text = {
      type: 'string',
      ...(tool.limits?.maxTextBytes !== undefined ? { maxLength: tool.limits.maxTextBytes } : {}),
    };
  }

  if (tool.accepts && tool.accepts.kinds.length > 0) {
    const fileItemSchema: JsonSchemaProperty = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        mimeType: { type: 'string' },
        base64: { type: 'string' },
      },
      required: ['name', 'base64'],
      additionalProperties: false,
    };
    const minItems = tool.accepts.minFiles ?? 1;
    const maxItems = tool.limits?.maxFiles ?? tool.accepts.maxFiles;

    if (maxItems === 1 && minItems === 1) {
      properties.file = fileItemSchema;
    }
    properties.files = {
      type: 'array',
      items: fileItemSchema,
      minItems,
      ...(maxItems !== undefined ? { maxItems } : {}),
    };
  } else if (!tool.accepts) {
    properties.count = {
      type: 'integer',
      minimum: 1,
      default: 1,
    };
  }

  properties.options = {
    type: 'object',
    properties: optionProperties,
    required: optionRequired,
    additionalProperties: false,
  };

  return {
    $schema: JSON_SCHEMA_DRAFT_2020_12,
    ...(id ? { $id: id } : {}),
    title: tool.title,
    description: tool.description,
    type: 'object',
    properties,
    required: [],
    additionalProperties: false,
    'x-tool-id': toolId(tool),
    'x-host-id': tool.host,
    'x-execution-tier': tier,
  };
}
