import { describe, expect, it } from 'vitest';
import { parseJson } from '@/engines/json-tree';
import { ToolError } from '@/lib/errors';
import {
  buildTreeRows,
  checkJsonPath,
  collectExpandablePaths,
  compareJsonDocuments,
  convertJson,
  formatAndValidateJson,
  runJsonPathQuery,
} from './logic';

describe('json-studio format & validate', () => {
  it('formats with chosen indentation, sorts keys, and keeps exact numbers', () => {
    const raw = '{"z":1.10,"a":9007199254740993}';
    const two = formatAndValidateJson(raw, { indent: '2', sortKeys: true });
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    expect(two.output).toBe('{\n  "a": 9007199254740993,\n  "z": 1.10\n}');

    const min = formatAndValidateJson(raw, { indent: 'min', sortKeys: false });
    expect(min.ok).toBe(true);
    if (min.ok) expect(min.output).toBe('{"z":1.10,"a":9007199254740993}');

    const tabbed = formatAndValidateJson(raw, { indent: 'tab', sortKeys: false });
    expect(tabbed.ok).toBe(true);
    if (tabbed.ok) expect(tabbed.output).toContain('\t"z": 1.10');
  });

  it('preserves hostile __proto__ keys without polluting prototypes', () => {
    const raw = '{"__proto__":{"polluted":true},"ok":1}';
    const res = formatAndValidateJson(raw, { indent: '2', sortKeys: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.output).toContain('"__proto__"');
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('reports exact line and column on syntax errors', () => {
    const bad = '{\n  "a": 1,\n  "b": \n}';
    const res = formatAndValidateJson(bad, { indent: '2', sortKeys: false });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.readout.summary?.text).toContain('line 4');
    expect(res.readout.summary?.text).toContain('column 1');
  });

  it('flags duplicate keys and unsafe integers with warnings', () => {
    const res = formatAndValidateJson('{"a":1,"a":2,"id":9007199254740993}', {
      indent: '2',
      sortKeys: false,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.warningCount).toBe(2);
    expect(res.readout.summary?.tone).toBe('warn');
  });

  it('handles empty and whitespace-only inputs cleanly', () => {
    const res = formatAndValidateJson('   \n  ', { indent: '2', sortKeys: false });
    expect(res.ok).toBe(false);
  });
});

describe('json-studio interactive tree', () => {
  it('builds expandable tree rows with RFC 9535 paths including __proto__', () => {
    const doc = parseJson('{"__proto__":{"a":1},"items":[{"title":"Café 🚀"}]}').value;
    const expanded = collectExpandablePaths(doc);
    const rows = buildTreeRows(doc, expanded);
    const protoRow = rows.find((r) => r.keyLabel === '__proto__');
    expect(protoRow?.path).toBe('$["__proto__"]');
    const emojiRow = rows.find((r) => r.keyLabel === 'title');
    expect(emojiRow?.path).toBe('$.items[0].title');
    expect(emojiRow?.preview).toContain('Café 🚀');
  });

  it('filters tree nodes and truncates wide containers safely', () => {
    const doc = parseJson('{"alpha":1,"nested":{"target":"needle","other":2}}').value;
    const filtered = buildTreeRows(doc, new Set(['$']), 'needle');
    expect(filtered.map((r) => r.keyLabel)).toEqual(['$', 'nested', 'target']);

    const huge = parseJson(`[${Array.from({ length: 12 }, (_, i) => i).join(',')}]`).value;
    const truncated = buildTreeRows(huge, new Set(['$']), '', 5);
    expect(truncated[0]?.truncatedNote).toContain('5 of 12');
    expect(truncated).toHaveLength(6);
  });
});

describe('json-studio JSONPath query', () => {
  it('rejects malformed paths and disabled filter/script expressions', () => {
    expect(() => checkJsonPath('')).toThrow(ToolError);
    expect(() => checkJsonPath('store.book')).toThrow(ToolError);
    expect(() => checkJsonPath('$[?(@.price < 10)]')).toThrow(ToolError);
    expect(() => checkJsonPath('$[(@.length-1)]')).toThrow(ToolError);
    expect(() => checkJsonPath('$.items[]')).toThrow(ToolError);
    expect(() => checkJsonPath('$.items[0')).toThrow(ToolError);
    expect(() => checkJsonPath('$.items.')).toThrow(ToolError);
  });

  it('runs JSONPath queries with eval disabled and handles falsy roots and __proto__', async () => {
    const sample = '{"store":{"book":[{"title":"A","price":5},{"title":"B","price":12}]}}';
    const res = await runJsonPathQuery(sample, '$.store.book[*].title');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.matches).toBe(2);
    expect(JSON.parse(res.output)).toEqual(['A', 'B']);

    const falsy = await runJsonPathQuery('false', '$');
    expect(falsy.ok).toBe(true);
    if (falsy.ok) expect(falsy.matches).toBe(1);

    const protoQuery = await runJsonPathQuery('{"__proto__":{"safe":42},"x":1}', '$.toString');
    expect(protoQuery.ok).toBe(true);
    if (protoQuery.ok) expect(protoQuery.matches).toBe(0);
  });
});

describe('json-studio diff', () => {
  it('compares structures semantically regardless of key order and number spelling', async () => {
    const left = '{"a":1.0,"b":2,"__proto__":{"k":1},"arr":[1,2]}';
    const right = '{"b":2,"a":1,"__proto__":{"k":2},"arr":[1,2,3]}';
    const res = await compareJsonDocuments(left, right, 'structural');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.changes).toBe(2);
    expect(res.patchText).toContain('$["__proto__"].k');
    expect(res.patchText).toContain('$.arr[2]');
  });

  it('reports identical documents and generates unified diffs', async () => {
    const same = await compareJsonDocuments('{"a":1,"b":2}', '{"b":2,"a":1.0}', 'structural');
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.changes).toBe(0);

    const unified = await compareJsonDocuments('{"a":1}', '{"a":2}', 'unified');
    expect(unified.ok).toBe(true);
    if (unified.ok) expect(unified.patchText).toContain('-  "a": 1');
  });
});

describe('json-studio convert', () => {
  const sample = '[{"id":1,"name":"Ada","__proto__":"safe"},{"id":2,"name":"Bob"}]';

  it('converts to YAML, CSV, TypeScript, and SQL cleanly', async () => {
    const yaml = await convertJson(sample, {
      target: 'yaml',
      indent: '2',
      sqlDialect: 'postgres',
      sqlTable: 'users',
      tsRootName: 'User',
    });
    expect(yaml.output).toContain('name: Ada');
    expect(yaml.output).toContain('__proto__: safe');

    const csv = await convertJson(sample, {
      target: 'csv',
      indent: '2',
      sqlDialect: 'postgres',
      sqlTable: 'users',
      tsRootName: 'User',
    });
    expect(csv.output).toContain('id,name,__proto__');
    expect(csv.output).toContain('1,Ada,safe');

    const ts = await convertJson(sample, {
      target: 'ts',
      indent: '2',
      sqlDialect: 'postgres',
      sqlTable: 'users',
      tsRootName: 'User',
    });
    expect(ts.output).toContain('export type User = UserItem[];');
    expect(ts.output).toContain('"__proto__"?: string;');

    const sql = await convertJson(sample, {
      target: 'sql',
      indent: '2',
      sqlDialect: 'postgres',
      sqlTable: 'users',
      tsRootName: 'User',
    });
    expect(sql.output).toContain('CREATE TABLE "users"');
    expect(sql.output).toContain('INSERT INTO "users"');
    expect(sql.output).toContain('"__proto__"');
  });

  it('throws clear ToolErrors on invalid conversion inputs', async () => {
    await expect(
      convertJson('42', {
        target: 'sql',
        indent: '2',
        sqlDialect: 'postgres',
        sqlTable: 'users',
        tsRootName: 'Root',
      }),
    ).rejects.toThrow(ToolError);

    await expect(
      convertJson('{"a":1}', {
        target: 'ts',
        indent: '2',
        sqlDialect: 'postgres',
        sqlTable: 'users',
        tsRootName: '123Bad',
      }),
    ).rejects.toThrow(ToolError);
  });
});
