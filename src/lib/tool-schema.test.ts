import { describe, expect, it } from 'vitest';
import { allToolFields } from '@/generated/all-fields';
import { registryEntries } from '@/generated/registry';
import { tierOf } from '@/oaw/tiers';
import { getToolById } from '@/site/registry';
import { coerceValue, field, type Fields } from './fields';
import { toolId } from './tool';
import {
  JSON_SCHEMA_DRAFT_2020_12,
  fieldsToJsonSchema,
  toolToInputSchema,
  toolToInvocationSchema,
  type JsonSchemaProperty,
} from './tool-schema';

const primaryEntries = registryEntries.filter((entry) => entry.preset === null);
const presetEntries = registryEntries.filter((entry) => entry.preset !== null);

describe('tool-schema across all 650 primary tools and 202 presets', () => {
  it('covers all 650 primary tools and 202 presets with valid Draft 2020-12 schemas', () => {
    expect(primaryEntries).toHaveLength(650);
    expect(presetEntries).toHaveLength(202);
    expect(Object.keys(allToolFields)).toHaveLength(650);

    for (const entry of registryEntries) {
      const id = `${entry.category}/${entry.slug}`;
      const tool = getToolById(id);
      expect(tool, id).toBeDefined();

      const fields = allToolFields[tool!.host];
      expect(fields, `fields for host ${tool!.host}`).toBeDefined();

      const tier = tierOf(tool!);
      const inputSchema = toolToInputSchema(tool!, fields!, { tier });
      const invocationSchema = toolToInvocationSchema(tool!, fields!, {
        tier,
        schemaUrl: `https://example.invalid/schemas/tools/${id}.json`,
      });

      for (const schema of [inputSchema, invocationSchema]) {
        expect(schema.$schema, id).toBe(JSON_SCHEMA_DRAFT_2020_12);
        expect(schema.type, id).toBe('object');
        expect(schema.additionalProperties, id).toBe(false);
        expect(schema.title, id).toBe(tool!.title);
        expect(schema.description, id).toBe(tool!.description);
        expect(schema['x-tool-id'], id).toBe(id);
        expect(schema['x-host-id'], id).toBe(tool!.host);
        expect(schema['x-execution-tier'], id).toBe(tier);
        expect(JSON.parse(JSON.stringify(schema)), id).toEqual(schema);
      }

      expect(inputSchema.$id, id).toBeUndefined();
      expect(invocationSchema.$id, id).toBe(`https://example.invalid/schemas/tools/${id}.json`);
    }
  });

  it('emits x-step on stepped numeric fields and x-when on conditional fields without adding them to required', () => {
    let steppedCount = 0;
    let conditionalFieldCount = 0;
    const conditionalTools = new Set<string>();

    for (const [id, fields] of Object.entries(allToolFields)) {
      const tool = getToolById(id)!;
      const schema = toolToInputSchema(tool, fields, { tier: tierOf(tool) });
      expect(schema.required, id).toEqual([]);

      for (const [key, def] of Object.entries(fields)) {
        const prop = schema.properties[key]!;
        expect(prop, `${id}.${key}`).toBeDefined();
        expect(prop.title, `${id}.${key}`).toBe(def.label);
        if (def.help) expect(prop.description, `${id}.${key}`).toBe(def.help);
        else expect(prop.description, `${id}.${key}`).toBeUndefined();

        if (typeof def.when === 'function') {
          expect(prop['x-when'], `${id}.${key}`).toBe(true);
          expect(schema.required, `${id}.${key}`).not.toContain(key);
          conditionalFieldCount += 1;
          conditionalTools.add(id);
        } else {
          expect(prop['x-when'], `${id}.${key}`).toBeUndefined();
        }

        if (def.kind === 'number') {
          expect(prop.type, `${id}.${key}`).toBe('number');
          expect(prop['x-display'], `${id}.${key}`).toBe(def.display);
          if (def.min !== undefined) expect(prop.minimum, `${id}.${key}`).toBe(def.min);
          if (def.max !== undefined) expect(prop.maximum, `${id}.${key}`).toBe(def.max);
          if (def.unit) expect(prop['x-unit'], `${id}.${key}`).toBe(def.unit);
          if (def.step !== undefined) {
            expect(prop['x-step'], `${id}.${key}`).toBe(def.step);
            steppedCount += 1;
          } else {
            expect(prop['x-step'], `${id}.${key}`).toBeUndefined();
          }
        } else if (def.kind === 'select') {
          expect(prop.type, `${id}.${key}`).toBe('string');
          expect(prop['x-display'], `${id}.${key}`).toBe(def.display);
          expect(prop.enum, `${id}.${key}`).toEqual(
            def.options.filter((o) => !o.disabled).map((o) => o.value),
          );
        } else if (def.kind === 'toggle') {
          expect(prop.type, `${id}.${key}`).toBe('boolean');
        } else if (def.kind === 'text') {
          expect(prop.type, `${id}.${key}`).toBe('string');
          if (def.maxLength !== undefined)
            expect(prop.maxLength, `${id}.${key}`).toBe(def.maxLength);
        } else if (def.kind === 'color') {
          expect(prop.type, `${id}.${key}`).toBe('string');
          expect(prop.format, `${id}.${key}`).toBe('color');
          expect(prop.pattern, `${id}.${key}`).toBe('^#[0-9a-fA-F]{6}$');
        }
      }
    }

    expect(steppedCount).toBeGreaterThan(0);
    expect(conditionalFieldCount).toBeGreaterThan(0);
    expect(conditionalTools.size).toBeGreaterThanOrEqual(270);
  });

  it('never emits multipleOf on business/tip-calculator or any numeric/decimal-step field', () => {
    const tipTool = getToolById('business/tip-calculator')!;
    const tipFields = allToolFields['business/tip-calculator']!;
    const tipSchema = toolToInputSchema(tipTool, tipFields, { tier: tierOf(tipTool) });

    expect(tipSchema.properties.bill).toMatchObject({
      type: 'number',
      default: 84.5,
      minimum: 0,
      'x-step': 1,
    });
    expect('multipleOf' in tipSchema.properties.bill!).toBe(false);

    let decimalStepFields = 0;
    for (const entry of registryEntries) {
      const id = `${entry.category}/${entry.slug}`;
      const tool = getToolById(id)!;
      const fields = allToolFields[tool.host]!;
      const inputSchema = toolToInputSchema(tool, fields, { tier: tierOf(tool) });
      const invocationSchema = toolToInvocationSchema(tool, fields, { tier: tierOf(tool) });

      for (const [key, def] of Object.entries(fields)) {
        if (def.kind === 'number' && def.step !== undefined && !Number.isInteger(def.step)) {
          decimalStepFields += 1;
        }
        const prop = inputSchema.properties[key]!;
        const invProp = invocationSchema.properties.options?.properties?.[key];
        expect('multipleOf' in prop, `${id}.${key} input`).toBe(false);
        expect(invProp && 'multipleOf' in invProp, `${id}.${key} invocation`).toBe(false);
      }
    }

    expect(decimalStepFields).toBeGreaterThan(100);
  });

  it('overrides default with preset.values across all 202 presets and matches host fields', () => {
    const base64Host = getToolById('code/base64')!;
    const base64Decoder = getToolById('code/base64-decoder')!;
    const base64Fields = allToolFields['code/base64']!;

    const hostSchema = toolToInputSchema(base64Host, base64Fields, { tier: tierOf(base64Host) });
    const decoderSchema = toolToInputSchema(base64Decoder, base64Fields, {
      tier: tierOf(base64Decoder),
    });
    expect(hostSchema.properties.mode?.default).toBe('encode');
    expect(decoderSchema.properties.mode?.default).toBe('decode');
    expect(decoderSchema.properties.urlSafe?.['x-when']).toBe(true);

    for (const entry of presetEntries) {
      const id = `${entry.category}/${entry.slug}`;
      const preset = getToolById(id)!;
      expect(preset.preset, id).toBeDefined();

      const hostFields = allToolFields[preset.host]!;
      const hostSchemaForPreset = toolToInputSchema(getToolById(preset.host)!, hostFields, {
        tier: tierOf(preset.host),
      });
      const presetSchema = toolToInputSchema(preset, hostFields, { tier: tierOf(preset) });
      const presetInvSchema = toolToInvocationSchema(preset, hostFields, { tier: tierOf(preset) });

      expect(Object.keys(presetSchema.properties), id).toEqual(Object.keys(hostFields));
      expect(Object.keys(presetInvSchema.properties.options?.properties ?? {}), id).toEqual(
        Object.keys(hostFields),
      );

      for (const [key, def] of Object.entries(hostFields)) {
        const prop = presetSchema.properties[key]!;
        const invProp = presetInvSchema.properties.options!.properties![key]!;
        const override = preset.preset!.values[key];
        const expectedDefault = override === undefined ? def.default : coerceValue(def, override);

        expect(prop.default, `${id}.${key}`).toBe(expectedDefault);
        expect(invProp.default, `${id}.${key} invocation`).toBe(expectedDefault);

        // Structure besides `default` matches the host field schema.
        const { default: _presetDef, ...presetRest } = prop;
        const { default: _hostDef, ...hostRest } = hostSchemaForPreset.properties[key]!;
        expect(presetRest, `${id}.${key}`).toEqual(hostRest);
      }
    }
  });
});

describe('fieldsToJsonSchema edge cases', () => {
  it('excludes disabled select options, coerces overrides, and maps every field kind', () => {
    const customFields = {
      enabled: field.toggle('Enabled', false, { help: 'Turns feature on.' }),
      format: field.select('Format', { png: 'PNG', webp: 'WebP', heic: 'HEIC' }, 'png', {
        when: (values) => Boolean(values.enabled),
      }),
      quality: field.slider('Quality', 80, { min: 10, max: 100, step: 0.5, unit: '%' }),
      prefix: field.text('Prefix', 'item', { maxLength: 12 }),
      accent: field.color('Accent', '#112233'),
    } satisfies Fields;

    // Mark one option disabled to verify filtering.
    customFields.format = {
      ...customFields.format,
      options: customFields.format.options.map((opt) =>
        opt.value === 'heic' ? { ...opt, disabled: true } : opt,
      ),
    };

    const { properties, required } = fieldsToJsonSchema(customFields, {
      enabled: true,
      format: 'webp',
      quality: 999,
      prefix: 'much-too-long-prefix',
      accent: '#AABBCC',
    });

    expect(required).toEqual([]);
    expect(properties.enabled).toEqual({
      type: 'boolean',
      default: true,
      title: 'Enabled',
      description: 'Turns feature on.',
    });
    expect(properties.format).toEqual({
      type: 'string',
      enum: ['png', 'webp'],
      default: 'webp',
      'x-display': 'menu',
      title: 'Format',
      'x-when': true,
    });
    expect(properties.quality).toEqual({
      type: 'number',
      default: 100,
      'x-display': 'slider',
      minimum: 10,
      maximum: 100,
      'x-step': 0.5,
      'x-unit': '%',
      title: 'Quality',
    });
    expect('multipleOf' in properties.quality!).toBe(false);
    expect(properties.prefix).toEqual({
      type: 'string',
      default: 'much-too-lon',
      maxLength: 12,
      title: 'Prefix',
    });
    expect(properties.accent).toEqual({
      type: 'string',
      pattern: '^#[0-9a-fA-F]{6}$',
      format: 'color',
      default: '#aabbcc',
      title: 'Accent',
    });
  });
});

describe('toolToInvocationSchema wrapping and execution tier', () => {
  it('wraps text, file, files, count, and options accurately for all 852 tools', () => {
    for (const entry of registryEntries) {
      const id = `${entry.category}/${entry.slug}`;
      const tool = getToolById(id)!;
      const fields = allToolFields[tool.host]!;
      const expectedTier = tierOf(tool);
      const schema = toolToInvocationSchema(tool, fields, { tier: expectedTier });

      expect(schema['x-execution-tier'], id).toBe(expectedTier);
      expect(schema.properties.options, id).toMatchObject({
        type: 'object',
        additionalProperties: false,
        required: [],
      });
      expect(Object.keys(schema.properties.options!.properties ?? {}), id).toEqual(
        Object.keys(fields),
      );

      if (tool.accepts && tool.accepts.kinds.length > 0) {
        const minItems = tool.accepts.minFiles ?? 1;
        const maxItems = tool.limits?.maxFiles ?? tool.accepts.maxFiles;

        expect(schema.properties.files, id).toMatchObject({
          type: 'array',
          minItems,
          ...(maxItems !== undefined ? { maxItems } : {}),
        });
        expect(schema.properties.files?.items, id).toEqual({
          type: 'object',
          properties: {
            name: { type: 'string' },
            mimeType: { type: 'string' },
            base64: { type: 'string' },
          },
          required: ['name', 'base64'],
          additionalProperties: false,
        });

        if (minItems === 1 && maxItems === 1) {
          expect(schema.properties.file, id).toEqual(schema.properties.files?.items);
        } else {
          expect(schema.properties.file, id).toBeUndefined();
        }
        expect(schema.properties.count, id).toBeUndefined();
      } else if (!tool.accepts) {
        expect(schema.properties.count, id).toEqual({
          type: 'integer',
          minimum: 1,
          default: 1,
        });
        expect(schema.properties.file, id).toBeUndefined();
        expect(schema.properties.files, id).toBeUndefined();
      } else {
        // accepts declared with empty kinds -> text-only input
        expect(schema.properties.text, id).toBeDefined();
        expect(schema.properties.file, id).toBeUndefined();
        expect(schema.properties.files, id).toBeUndefined();
      }

      if (tool.limits?.maxTextBytes !== undefined && schema.properties.text) {
        expect(schema.properties.text.maxLength, id).toBe(tool.limits.maxTextBytes);
      }
    }
  });

  it.each<{
    id: string;
    tier: 'isomorphic' | 'worker-wasm' | 'browser-only';
    hasText: boolean;
    hasFile: boolean;
    hasFiles: boolean;
    hasCount: boolean;
    minFiles?: number;
    maxFiles?: number;
    presetMode?: string;
  }>([
    {
      id: 'code/json-formatter',
      tier: 'isomorphic',
      hasText: true,
      hasFile: true,
      hasFiles: true,
      hasCount: false,
      minFiles: 1,
      maxFiles: 1,
    },
    {
      id: 'code/base64-decoder',
      tier: 'isomorphic',
      hasText: true,
      hasFile: true,
      hasFiles: true,
      hasCount: false,
      minFiles: 1,
      maxFiles: 1,
      presetMode: 'decode',
    },
    {
      id: 'pdf/merge-pdf',
      tier: 'worker-wasm',
      hasText: false,
      hasFile: false,
      hasFiles: true,
      hasCount: false,
      minFiles: 2,
    },
    {
      id: 'pdf/split-pdf',
      tier: 'worker-wasm',
      hasText: false,
      hasFile: false,
      hasFiles: true,
      hasCount: false,
      minFiles: 1,
    },
    {
      id: 'security/password-generator',
      tier: 'isomorphic',
      hasText: false,
      hasFile: false,
      hasFiles: false,
      hasCount: true,
    },
    {
      id: 'image/image-resizer',
      tier: 'browser-only',
      hasText: false,
      hasFile: false,
      hasFiles: true,
      hasCount: false,
      minFiles: 1,
      maxFiles: 300,
    },
    {
      id: 'image/image-cropper',
      tier: 'browser-only',
      hasText: false,
      hasFile: true,
      hasFiles: true,
      hasCount: false,
      minFiles: 1,
      maxFiles: 1,
    },
  ])(
    'matches expected invocation shape and tier for $id',
    ({ id, tier, hasText, hasFile, hasFiles, hasCount, minFiles, maxFiles, presetMode }) => {
      const tool = getToolById(id)!;
      const fields = allToolFields[tool.host]!;
      const schema = toolToInvocationSchema(tool, fields, { tier: tierOf(tool) });

      expect(toolId(tool)).toBe(id);
      expect(schema['x-execution-tier']).toBe(tier);
      expect(schema.properties.text !== undefined).toBe(hasText);
      expect(schema.properties.file !== undefined).toBe(hasFile);
      expect(schema.properties.files !== undefined).toBe(hasFiles);
      expect(schema.properties.count !== undefined).toBe(hasCount);

      if (hasFiles) {
        const filesProp: JsonSchemaProperty = schema.properties.files!;
        expect(filesProp.minItems).toBe(minFiles);
        if (maxFiles !== undefined) expect(filesProp.maxItems).toBe(maxFiles);
      }
      if (presetMode !== undefined) {
        expect(schema.properties.options?.properties?.mode?.default).toBe(presetMode);
      }
    },
  );
});
