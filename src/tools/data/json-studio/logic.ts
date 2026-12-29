import { jsonToCsv } from '@/engines/csv';
import {
  excerptAt,
  isForeignSpace,
  parseJsonSource,
  type JsonParseResult,
  type JsonSyntaxError,
  type JsonValueType,
  type JsonWarning,
} from '@/engines/json-source';
import {
  canonicalNumber,
  compareCodeUnits,
  isJsonArray,
  isJsonObject,
  JsonNumber,
  jsonType,
  parseJson,
  stringifyJson,
  type JsonObject,
  type JsonValue,
  type PathSegment,
} from '@/engines/json-tree';
import { emitTable, type SqlCell, type SqlDialect } from '@/engines/sql-emit';
import { isToolError, ToolError } from '@/lib/errors';
import { formatBytes, formatNumber } from '@/lib/format';
import type { Readout, ReadoutRow, ReadoutSection } from '@/lib/readout';
import { code } from '@/lib/strings';
import { byteLength } from '@/lib/text';
import type { Options } from './options';
import { s } from './strings';

export type { Options };

export const MAX_LISTED_WARNINGS = 200;
export const MAX_QUERY_ROWS = 500;
export const MAX_DIFF_ROWS = 500;
export const QUERY_RESULT_CHARS = 2_000_000;
export const PREVIEW_CHARS = 160;
export const MAX_TREE_CHILDREN = 500;
export const MAX_TS_DEPTH = 256;

const CLOSERS = { '{': '}', '[': ']' } as const;

const TYPE_NAMES: Record<JsonValueType, string> = {
  object: s.typeObject,
  array: s.typeArray,
  string: s.typeString,
  number: s.typeNumber,
  boolean: s.typeBoolean,
  null: s.typeNull,
};

function shownChar(found: string): string {
  if (found === '\t') return '\\t';
  if (found === '\n') return '\\n';
  if (found === '\r') return '\\r';
  if (found === '\uFEFF') return 'U+FEFF';
  const cp = found.codePointAt(0);
  if (cp !== undefined && (cp < 32 || (found.length === 1 && isForeignSpace(cp)))) {
    return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return found.length > 40 ? `${found.slice(0, 40)}…` : found;
}

function shownInLine(char: string): string {
  return char === '\t' ||
    char === '\n' ||
    char === '\r' ||
    char === '\uFEFF' ||
    char === ' ' ||
    isForeignSpace(char.charCodeAt(0))
    ? shownChar(char === ' ' ? '␣' : char)
    : char;
}

function describeProblem(error: JsonSyntaxError): string {
  const found = shownChar(error.found);
  switch (error.code) {
    case 'empty':
      return s.pEmpty;
    case 'byteOrderMark':
      return s.pByteOrderMark;
    case 'unexpectedEnd':
      return s.pUnexpectedEnd;
    case 'unexpectedChar':
      return s.pUnexpectedChar(found);
    case 'trailingComma':
      return s.pTrailingComma;
    case 'missingComma':
      return s.pMissingComma(found);
    case 'missingColon':
      return s.pMissingColon(found);
    case 'missingValue':
      return error.expected === 'key' ? s.pMissingKey(found) : s.pMissingValue(found);
    case 'mismatchedBracket':
      return s.pMismatchedBracket(found, error.opener?.char ?? '');
    case 'singleQuote':
      return s.pSingleQuote;
    case 'smartQuote':
      return s.pSmartQuote(found);
    case 'unquotedKey':
      return s.pUnquotedKey(found);
    case 'unquotedString':
      return s.pUnquotedString(found);
    case 'comment':
      return s.pComment;
    case 'nonJsonLiteral':
      return s.pNonJsonLiteral(found);
    case 'wrongCaseLiteral':
      return s.pWrongCaseLiteral(found);
    case 'badNumber':
      return s.pBadNumber(found);
    case 'controlChar':
      return s.pControlChar;
    case 'newlineInString':
      return s.pNewlineInString;
    case 'badEscape':
      return s.pBadEscape(found);
    case 'badUnicodeEscape':
      return s.pBadUnicodeEscape(found);
    case 'unterminatedString':
      return s.pUnterminatedString;
    case 'extraContent':
      return s.pExtraContent(found);
  }
}

function describeFix(error: JsonSyntaxError): string {
  const opener = error.opener;
  switch (error.code) {
    case 'empty':
      return s.hEmpty;
    case 'byteOrderMark':
      return s.hByteOrderMark;
    case 'unexpectedEnd':
      return opener
        ? s.hUnexpectedEndWithOpener(
            opener.char,
            CLOSERS[opener.char],
            opener.at.line,
            opener.at.column,
          )
        : s.hUnexpectedEnd;
    case 'unexpectedChar':
      return s.hUnexpectedChar;
    case 'trailingComma':
      return s.hTrailingComma;
    case 'missingComma':
      return s.hMissingComma;
    case 'missingColon':
      return s.hMissingColon;
    case 'missingValue':
      return error.expected === 'key' ? s.hMissingKey : s.hMissingValue;
    case 'mismatchedBracket':
      return opener
        ? s.hMismatchedBracket(opener.char, CLOSERS[opener.char], opener.at.line, opener.at.column)
        : s.hUnexpectedChar;
    case 'singleQuote':
      return s.hSingleQuote;
    case 'smartQuote':
      return s.hSmartQuote;
    case 'unquotedKey':
      return s.hUnquotedKey;
    case 'unquotedString':
      return s.hUnquotedString;
    case 'comment':
      return s.hComment;
    case 'nonJsonLiteral':
      return s.hNonJsonLiteral;
    case 'wrongCaseLiteral':
      return s.hWrongCaseLiteral;
    case 'badNumber':
      switch (error.numberReason) {
        case 'leadingZero':
          return s.hLeadingZero;
        case 'plusSign':
          return s.hPlusSign;
        case 'leadingDot':
          return s.hLeadingDot;
        case 'hex':
          return s.hHex;
        case 'missingDigits':
          return s.hMissingDigits;
        default:
          return s.hMalformed;
      }
    case 'controlChar':
      return s.hControlChar;
    case 'newlineInString':
      return s.hNewlineInString;
    case 'badEscape':
      return s.hBadEscape;
    case 'badUnicodeEscape':
      return s.hBadUnicodeEscape;
    case 'unterminatedString':
      return s.hUnterminatedString;
    case 'extraContent':
      return s.hExtraContent;
  }
}

function describeWarning(warning: JsonWarning): string {
  const text = shownChar(warning.text);
  switch (warning.code) {
    case 'duplicateKey':
      return s.warnDuplicateKey(text);
    case 'unsafeInteger':
      return s.warnUnsafeInteger(text);
    case 'numberOverflow':
      return s.warnNumberOverflow(text);
    case 'loneSurrogate':
      return s.warnLoneSurrogate(text);
  }
}

function totalWarnings(result: JsonParseResult): number {
  const c = result.warningCounts;
  return c.duplicateKey + c.unsafeInteger + c.numberOverflow + c.loneSurrogate;
}

function lineTotal(text: string): number {
  let count = 1;
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 10) count++;
    else if (c === 13) {
      if (text.charCodeAt(k + 1) === 10) k++;
      count++;
    }
  }
  return count;
}

export function buildErrorReadout(text: string, result: JsonParseResult & { ok: false }): Readout {
  const { error } = result;
  const rows: ReadoutRow[] = [
    { label: s.problemLabel, value: describeProblem(error), tone: 'danger' },
    {
      label: s.locationLabel,
      value: s.lineColumnValue(error.at.line, error.at.column),
      mono: true,
    },
    { label: s.hintLabel, value: describeFix(error) },
  ];
  if (error.opener) {
    rows.push({
      label: s.openedLabel,
      value: s.lineColumnValue(error.opener.at.line, error.opener.at.column),
      mono: true,
    });
  }
  if (error.stringStart) {
    rows.push({
      label: s.stringStartedLabel,
      value: s.lineColumnValue(error.stringStart.line, error.stringStart.column),
      mono: true,
    });
  }
  const sections: ReadoutSection[] = [{ kind: 'rows', rows }];
  if (error.code !== 'empty') {
    const excerpt = excerptAt(text, error.at.offset);
    sections.push({
      kind: 'segments',
      title: s.excerptTitle(error.at.line),
      mono: true,
      segments: [
        { text: (excerpt.clippedStart ? s.ellipsis : '') + excerpt.before },
        { text: excerpt.at === '' ? s.endOfInput : shownInLine(excerpt.at), tone: 'hit' },
        { text: excerpt.after + (excerpt.clippedEnd ? s.ellipsis : '') },
      ],
    });
  }
  const warnings = totalWarnings(result);
  if (warnings > 0) {
    sections.push({ kind: 'note', tone: 'warn', text: s.warningsCapped(0, warnings) });
  }
  return {
    summary: { tone: 'danger', text: s.invalidAtLineColumn(error.at.line, error.at.column) },
    sections,
  };
}

/** Sorts every object's keys by UTF-16 code units iteratively/safely on a JsonValue tree. */
export function sortTreeKeys(value: JsonValue): JsonValue {
  if (isJsonArray(value)) return value.map(sortTreeKeys);
  if (isJsonObject(value)) {
    const out: JsonObject = new Map();
    const keys = [...value.keys()].sort(compareCodeUnits);
    for (const key of keys) {
      out.set(key, sortTreeKeys(value.get(key) ?? null));
    }
    return out;
  }
  return value;
}

export type FormatOutcome =
  | { ok: true; output: string; readout: Readout; warningCount: number }
  | { ok: false; readout: Readout };

export function formatAndValidateJson(
  input: string,
  options: Pick<Options, 'indent' | 'sortKeys'>,
): FormatOutcome {
  const scanned = parseJsonSource(input, { keepValue: false, maxWarnings: MAX_LISTED_WARNINGS });
  if (!scanned.ok) {
    return { ok: false, readout: buildErrorReadout(input, scanned) };
  }
  const parsed = parseJson(input);
  const tree = options.sortKeys ? sortTreeKeys(parsed.value) : parsed.value;
  const indent =
    options.indent === 'min'
      ? ''
      : options.indent === 'tab'
        ? '\t'
        : ' '.repeat(Number(options.indent));
  const output = stringifyJson(tree, indent);

  const { stats } = scanned;
  const count = (n: number) => formatNumber(n, 0);
  const sections: ReadoutSection[] = [
    {
      kind: 'stats',
      stats: [
        { label: s.rootTypeLabel, value: TYPE_NAMES[stats.root] },
        { label: s.valuesLabel, value: count(stats.values) },
        { label: s.keysLabel, value: count(stats.keys) },
        { label: s.depthLabel, value: s.levels(stats.maxDepth) },
        { label: s.sizeLabel, value: formatBytes(byteLength(input)) },
        { label: s.linesLabel, value: count(lineTotal(input)) },
      ],
    },
  ];
  const warnings = totalWarnings(scanned);
  if (warnings > 0) {
    const listed = scanned.warnings.slice(0, MAX_LISTED_WARNINGS);
    sections.push({
      kind: 'table',
      title: s.warningsTitle,
      columns: [s.colLine, s.colColumn, s.colPath, s.colWarning],
      rows: listed.map((w) => [String(w.at.line), String(w.at.column), w.path, describeWarning(w)]),
      numeric: [0, 1],
    });
    if (warnings > listed.length) {
      sections.push({
        kind: 'note',
        tone: 'info',
        text: s.warningsCapped(listed.length, warnings),
      });
    }
  }
  return {
    ok: true,
    output,
    warningCount: warnings,
    readout: {
      summary:
        warnings > 0
          ? { tone: 'warn', text: s.validWithWarnings(warnings) }
          : { tone: 'ok', text: s.validJson },
      sections,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Interactive Tree                                                           */
/* -------------------------------------------------------------------------- */

const JSON_PATH_IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

function formatJsonPath(segments: readonly PathSegment[]): string {
  let path = '$';
  for (const segment of segments) {
    if (typeof segment === 'number') path += `[${segment}]`;
    else if (segment !== '__proto__' && JSON_PATH_IDENTIFIER.test(segment)) path += `.${segment}`;
    else path += `[${JSON.stringify(segment)}]`;
  }
  return path;
}

export type TreeNodeKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export type TreeRow = {
  /** Normalized JSONPath (e.g. $["__proto__"][0]). */
  path: string;
  keyLabel: string;
  depth: number;
  kind: TreeNodeKind;
  expandable: boolean;
  expanded: boolean;
  childCount: number;
  preview: string;
  truncatedNote?: string;
};

export function previewJsonValue(value: JsonValue): string {
  if (value === null) return code`null`;
  if (typeof value === 'boolean') return value ? code`true` : code`false`;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    const text = JSON.stringify(value);
    return text.length > 100 ? `${text.slice(0, 99)}…"` : text;
  }
  if (value instanceof JsonNumber) return value.raw;
  if (Array.isArray(value)) return `[${s.treeItemCount(value.length)}]`;
  return `{${s.treeKeyCount(value.size)}}`;
}

function nodeMatchesFilter(
  keyLabel: string,
  path: string,
  value: JsonValue,
  query: string,
): boolean {
  if (!query) return true;
  if (keyLabel.toLowerCase().includes(query) || path.toLowerCase().includes(query)) return true;
  if (!isJsonObject(value) && !isJsonArray(value)) {
    return previewJsonValue(value).toLowerCase().includes(query);
  }
  return false;
}

function subtreeMatchesFilter(
  keyLabel: string,
  path: string,
  value: JsonValue,
  segments: PathSegment[],
  query: string,
): boolean {
  if (nodeMatchesFilter(keyLabel, path, value, query)) return true;
  if (isJsonArray(value)) {
    for (let i = 0; i < Math.min(value.length, MAX_TREE_CHILDREN); i++) {
      const nextSegs = [...segments, i];
      if (
        subtreeMatchesFilter(`[${i}]`, formatJsonPath(nextSegs), value[i] ?? null, nextSegs, query)
      ) {
        return true;
      }
    }
  } else if (isJsonObject(value)) {
    let count = 0;
    for (const [k, v] of value) {
      if (count >= MAX_TREE_CHILDREN) break;
      count++;
      const nextSegs = [...segments, k];
      if (subtreeMatchesFilter(k, formatJsonPath(nextSegs), v, nextSegs, query)) {
        return true;
      }
    }
  }
  return false;
}

export function buildTreeRows(
  root: JsonValue,
  expandedPaths: ReadonlySet<string>,
  filter = '',
  maxChildren = MAX_TREE_CHILDREN,
): TreeRow[] {
  const query = filter.trim().toLowerCase();
  const rows: TreeRow[] = [];

  const visit = (keyLabel: string, value: JsonValue, segments: PathSegment[], depth: number) => {
    const path = formatJsonPath(segments);
    if (query && !subtreeMatchesFilter(keyLabel, path, value, segments, query)) return;

    const kind = jsonType(value);
    const expandable = kind === 'object' || kind === 'array';
    const childCount = isJsonArray(value) ? value.length : isJsonObject(value) ? value.size : 0;
    const expanded = expandable && (query.length > 0 || expandedPaths.has(path));

    let truncatedNote: string | undefined;
    if (expanded && childCount > maxChildren) {
      truncatedNote = s.treeTruncatedChildren(maxChildren, childCount);
    }

    rows.push({
      path,
      keyLabel,
      depth,
      kind,
      expandable,
      expanded,
      childCount,
      preview: previewJsonValue(value),
      ...(truncatedNote ? { truncatedNote } : {}),
    });

    if (!expanded) return;
    if (isJsonArray(value)) {
      const limit = Math.min(value.length, maxChildren);
      for (let i = 0; i < limit; i++) {
        visit(`[${i}]`, value[i] ?? null, [...segments, i], depth + 1);
      }
    } else if (isJsonObject(value)) {
      let count = 0;
      for (const [k, v] of value) {
        if (count >= maxChildren) break;
        count++;
        visit(k, v, [...segments, k], depth + 1);
      }
    }
  };

  visit('$', root, [], 0);
  return rows;
}

export function collectExpandablePaths(root: JsonValue, maxPaths = 2000): Set<string> {
  const paths = new Set<string>();
  const stack: { value: JsonValue; segments: PathSegment[] }[] = [{ value: root, segments: [] }];
  while (stack.length > 0 && paths.size < maxPaths) {
    const current = stack.pop()!;
    if (!isJsonArray(current.value) && !isJsonObject(current.value)) continue;
    paths.add(formatJsonPath(current.segments));
    if (isJsonArray(current.value)) {
      const limit = Math.min(current.value.length, MAX_TREE_CHILDREN);
      for (let i = limit - 1; i >= 0; i--) {
        stack.push({ value: current.value[i] ?? null, segments: [...current.segments, i] });
      }
    } else {
      const entries = [...current.value.entries()].slice(0, MAX_TREE_CHILDREN);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [k, v] = entries[i]!;
        stack.push({ value: v, segments: [...current.segments, k] });
      }
    }
  }
  return paths;
}

/* -------------------------------------------------------------------------- */
/* JSONPath Query                                                             */
/* -------------------------------------------------------------------------- */

export type QueryMatch = {
  path: string;
  pointer: string;
  value: unknown;
};

export type QueryOutcome =
  | {
      ok: true;
      matches: number;
      readout: Readout;
      output: string;
    }
  | { ok: false; message: string; detail?: string };

function columnAt(text: string, index: number): number {
  return Array.from(text.slice(0, index)).length + 1;
}

function nextSolid(text: string, from: number): string {
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (c !== ' ' && c !== '\t') return c;
  }
  return '';
}

export function checkJsonPath(input: string): string {
  const path = input.trim();
  if (!path) throw new ToolError(s.queryEnterPath);
  if (!path.startsWith('$')) {
    const suggestion = path.startsWith('.') || path.startsWith('[') ? `$${path}` : `$.${path}`;
    throw new ToolError(s.queryMustStartDollar, {
      detail: s.queryMustStartDollarDetail(suggestion),
    });
  }
  let depth = 0;
  let openedAt = 0;
  let quote = '';
  let quoteAt = 0;
  for (let i = 0; i < path.length; i++) {
    const c = path[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (depth > 0 && (c === "'" || c === '"')) {
      quote = c;
      quoteAt = i;
    } else if (c === '[') {
      if (depth === 0) openedAt = i;
      depth++;
      const next = nextSolid(path, i + 1);
      if (next === '?') throw new ToolError(s.queryFiltersOff, { detail: s.queryFiltersOffDetail });
      if (next === '(') throw new ToolError(s.queryScriptOff, { detail: s.queryScriptOffDetail });
      if (next === ']') throw new ToolError(s.queryEmptyBrackets(columnAt(path, i)));
    } else if (c === ']') {
      depth--;
      if (depth < 0) throw new ToolError(s.queryUnexpectedClose(c, columnAt(path, i)));
    }
  }
  if (quote) throw new ToolError(s.queryUnclosedQuote(columnAt(path, quoteAt)));
  if (depth > 0) throw new ToolError(s.queryUnclosedBracket(columnAt(path, openedAt)));
  if (path.endsWith('.'))
    throw new ToolError(s.queryTrailingDot, { detail: s.queryTrailingDotDetail });
  return path;
}

function pointerSegments(pointer: string): string[] {
  if (pointer === '') return [];
  return pointer
    .split('/')
    .slice(1)
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function quoteMemberName(name: string): string {
  let out = "'";
  for (const c of name) {
    const cp = c.codePointAt(0)!;
    if (c === "'") out += "\\'";
    else if (c === '\\') out += '\\\\';
    else if (c === '\b') out += '\\b';
    else if (c === '\f') out += '\\f';
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else if (c === '\t') out += '\\t';
    else if (cp < 0x20) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += c;
  }
  return `${out}'`;
}

const INDEX_TOKEN = /^(0|[1-9]\d*)$/;

function ownMember(container: unknown, key: string): unknown {
  if (container !== null && typeof container === 'object' && Object.hasOwn(container, key)) {
    return (container as Record<string, unknown>)[key];
  }
  return undefined;
}

function describePointerLocation(root: unknown, pointer: string): string {
  let path = '$';
  let current: unknown = root;
  for (const segment of pointerSegments(pointer)) {
    if (Array.isArray(current) && INDEX_TOKEN.test(segment)) {
      path += `[${segment}]`;
    } else {
      path += `[${quoteMemberName(segment)}]`;
    }
    current = ownMember(current, segment);
  }
  return path;
}

type WriteFrame =
  | { kind: 'array'; items: unknown[]; i: number; depth: number }
  | { kind: 'object'; target: Record<string, unknown>; keys: string[]; i: number; depth: number };

function writeJsonLimited(
  value: unknown,
  indent: string,
  limit: number,
): { text: string; complete: boolean } {
  let out = '';
  const stack: WriteFrame[] = [];
  const newline = (depth: number) => (indent ? `\n${indent.repeat(depth)}` : '');
  const colon = indent ? ': ' : ':';
  const open = (item: unknown, depth: number) => {
    if (Array.isArray(item)) {
      if (item.length === 0) out += '[]';
      else {
        out += '[';
        stack.push({ kind: 'array', items: item, i: 0, depth });
      }
    } else if (item !== null && typeof item === 'object') {
      const target = item as Record<string, unknown>;
      const keys = Object.keys(target);
      if (keys.length === 0) out += '{}';
      else {
        out += '{';
        stack.push({ kind: 'object', target, keys, i: 0, depth });
      }
    } else {
      out += JSON.stringify(item) ?? 'null';
    }
  };
  open(value, 0);
  while (stack.length > 0 && out.length <= limit) {
    const top = stack[stack.length - 1]!;
    const size = top.kind === 'array' ? top.items.length : top.keys.length;
    if (top.i >= size) {
      stack.pop();
      out += newline(top.depth) + (top.kind === 'array' ? ']' : '}');
      continue;
    }
    out += (top.i > 0 ? ',' : '') + newline(top.depth + 1);
    if (top.kind === 'array') {
      const item = top.items[top.i];
      top.i++;
      open(item, top.depth + 1);
    } else {
      const key = top.keys[top.i]!;
      top.i++;
      out += JSON.stringify(key) + colon;
      open(top.target[key], top.depth + 1);
    }
  }
  return { text: out, complete: stack.length === 0 && out.length <= limit };
}

function previewMatch(value: unknown, limit = PREVIEW_CHARS): string {
  const { text, complete } = writeJsonLimited(value, '', limit);
  return complete ? text : `${text.slice(0, limit)}…`;
}

type RawPathResult = { path: string; pointer: string; value: unknown };

export async function runJsonPathQuery(jsonText: string, rawPath: string): Promise<QueryOutcome> {
  let checkedPath: string;
  try {
    checkedPath = checkJsonPath(rawPath);
  } catch (error) {
    if (isToolError(error)) return { ok: false, message: error.message, detail: error.detail };
    throw error;
  }

  if (!jsonText.trim()) {
    return { ok: false, message: s.emptyDocument };
  }

  const parsed = parseJsonSource(jsonText);
  if (!parsed.ok) {
    return {
      ok: false,
      message: s.invalidAtLineColumn(parsed.error.at.line, parsed.error.at.column),
      detail: describeProblem(parsed.error),
    };
  }

  const root = parsed.value;
  let matches: QueryMatch[];
  if (root === null || root === false || root === 0 || root === '') {
    matches = checkedPath === '$' ? [{ path: '$', pointer: '', value: root }] : [];
  } else {
    const { JSONPath } = await import('jsonpath-plus');
    let raw: RawPathResult[];
    try {
      raw =
        (JSONPath({
          path: checkedPath,
          json: root as object,
          eval: false,
          wrap: true,
          resultType: 'all',
        }) as RawPathResult[] | undefined) ?? [];
    } catch (error) {
      if (error instanceof RangeError) return { ok: false, message: s.queryTooDeep };
      const msg = error instanceof Error ? error.message : '';
      if (msg.includes('Eval [?(')) {
        return { ok: false, message: s.queryFiltersOff, detail: s.queryFiltersOffDetail };
      }
      if (msg.includes('Eval [(')) {
        return { ok: false, message: s.queryScriptOff, detail: s.queryScriptOffDetail };
      }
      return { ok: false, message: s.queryUnreadablePath };
    }
    matches = raw.map((entry) => ({
      path: describePointerLocation(root, entry.pointer),
      pointer: entry.pointer,
      value: entry.value,
    }));
  }

  if (matches.length === 0) {
    return {
      ok: true,
      matches: 0,
      output: '[]',
      readout: { summary: { tone: 'warn', text: s.queryNoMatches }, sections: [] },
    };
  }

  const parts: string[] = [];
  let used = 2;
  for (const match of matches) {
    const { text, complete } = writeJsonLimited(match.value, '  ', QUERY_RESULT_CHARS - used);
    if (!complete || used + text.length > QUERY_RESULT_CHARS) break;
    parts.push(`  ${text.replaceAll('\n', '\n  ')}`);
    used += text.length + 4;
  }
  const output = parts.length > 0 ? `[\n${parts.join(',\n')}\n]` : '[]';

  const rows = matches
    .slice(0, MAX_QUERY_ROWS)
    .map((m, idx) => [String(idx + 1), m.path, m.pointer || '/', previewMatch(m.value)]);

  const readout: Readout = {
    summary: { tone: 'ok', text: s.queryMatchCount(matches.length) },
    sections: [
      {
        kind: 'table',
        columns: [s.queryColIndex, s.queryColPath, s.queryColPointer, s.queryColValue],
        rows,
        numeric: [0],
      },
      { kind: 'code', title: s.queryOutputLabel, text: output },
    ],
  };

  return { ok: true, matches: matches.length, readout, output };
}

/* -------------------------------------------------------------------------- */
/* Diff                                                                       */
/* -------------------------------------------------------------------------- */

export type DiffChangeKind = 'added' | 'removed' | 'changed';

export type DiffEntry = {
  kind: DiffChangeKind;
  path: PathSegment[];
  before?: JsonValue;
  after?: JsonValue;
};

export type DiffMode = 'structural' | 'unified';

export type DiffOutcome =
  | { ok: true; changes: number; readout: Readout; patchText: string }
  | { ok: false; message: string; detail?: string };

function sameJsonScalar(a: JsonValue, b: JsonValue): boolean {
  if (a instanceof JsonNumber && b instanceof JsonNumber) {
    return a.raw === b.raw || canonicalNumber(a.raw) === canonicalNumber(b.raw);
  }
  return a === b;
}

export function diffJsonTrees(a: JsonValue, b: JsonValue): DiffEntry[] {
  const changes: DiffEntry[] = [];
  const path: PathSegment[] = [];

  const compare = (x: JsonValue, y: JsonValue) => {
    if (x === y) return;
    if (isJsonObject(x) && isJsonObject(y)) {
      for (const [key, val] of x) {
        if (y.has(key)) {
          path.push(key);
          compare(val, y.get(key) ?? null);
          path.pop();
        } else {
          changes.push({ kind: 'removed', path: [...path, key], before: val });
        }
      }
      for (const [key, val] of y) {
        if (!x.has(key)) {
          changes.push({ kind: 'added', path: [...path, key], after: val });
        }
      }
      return;
    }
    if (isJsonArray(x) && isJsonArray(y)) {
      const len = Math.max(x.length, y.length);
      for (let i = 0; i < len; i++) {
        if (i < x.length && i < y.length) {
          path.push(i);
          compare(x[i] ?? null, y[i] ?? null);
          path.pop();
        } else if (i < x.length) {
          changes.push({ kind: 'removed', path: [...path, i], before: x[i] ?? null });
        } else {
          changes.push({ kind: 'added', path: [...path, i], after: y[i] ?? null });
        }
      }
      return;
    }
    if (!sameJsonScalar(x, y)) {
      changes.push({ kind: 'changed', path: [...path], before: x, after: y });
    }
  };

  compare(a, b);
  return changes;
}

function previewDiffValue(value: JsonValue | undefined): string {
  if (value === undefined) return '';
  const text = stringifyJson(value);
  const chars = Array.from(text);
  return chars.length > 120 ? `${chars.slice(0, 119).join('')}…` : text;
}

export async function compareJsonDocuments(
  leftText: string,
  rightText: string,
  mode: DiffMode = 'structural',
): Promise<DiffOutcome> {
  if (!leftText.trim()) return { ok: false, message: s.diffLeftInvalid, detail: s.emptyDocument };
  if (!rightText.trim()) return { ok: false, message: s.diffRightInvalid, detail: s.emptyDocument };

  let leftParsed;
  try {
    leftParsed = parseJson(leftText);
  } catch (error) {
    return {
      ok: false,
      message: s.diffLeftInvalid,
      detail: isToolError(error) ? (error.detail ?? error.message) : undefined,
    };
  }

  let rightParsed;
  try {
    rightParsed = parseJson(rightText);
  } catch (error) {
    return {
      ok: false,
      message: s.diffRightInvalid,
      detail: isToolError(error) ? (error.detail ?? error.message) : undefined,
    };
  }

  if (mode === 'unified') {
    const { createTwoFilesPatch } = await import('diff');
    const aPretty = stringifyJson(leftParsed.value, '  ');
    const bPretty = stringifyJson(rightParsed.value, '  ');
    if (aPretty === bPretty) {
      return {
        ok: true,
        changes: 0,
        patchText: '',
        readout: { summary: { tone: 'ok', text: s.diffIdenticalText }, sections: [] },
      };
    }
    const patch = createTwoFilesPatch('left.json', 'right.json', aPretty, bPretty, '', '');
    return {
      ok: true,
      changes: 1,
      patchText: patch,
      readout: {
        summary: { tone: 'info', text: s.diffModeUnified },
        sections: [{ kind: 'code', title: s.diffTitle, text: patch }],
      },
    };
  }

  const changes = diffJsonTrees(leftParsed.value, rightParsed.value);
  if (changes.length === 0) {
    return {
      ok: true,
      changes: 0,
      patchText: '',
      readout: { summary: { tone: 'ok', text: s.diffEquivalent }, sections: [] },
    };
  }

  const countKind = (kind: DiffChangeKind) => changes.filter((c) => c.kind === kind).length;
  const shown = changes.slice(0, MAX_DIFF_ROWS);
  const labelMap: Record<DiffChangeKind, string> = {
    added: s.diffAdded,
    removed: s.diffRemoved,
    changed: s.diffChanged,
  };

  const sections: ReadoutSection[] = [
    {
      kind: 'stats',
      stats: [
        { label: s.diffAdded, value: formatNumber(countKind('added')) },
        { label: s.diffRemoved, value: formatNumber(countKind('removed')) },
        { label: s.diffChanged, value: formatNumber(countKind('changed')) },
      ],
    },
    {
      kind: 'table',
      columns: [s.diffColKind, s.diffColPath, s.diffColBefore, s.diffColAfter],
      rows: shown.map((c) => [
        labelMap[c.kind],
        formatJsonPath(c.path),
        previewDiffValue(c.before),
        previewDiffValue(c.after),
      ]),
    },
  ];

  if (changes.length > shown.length) {
    sections.push({
      kind: 'note',
      tone: 'info',
      text: s.diffShowingFirst(shown.length, changes.length),
    });
  }

  const patchText = shown
    .map(
      (c) =>
        `${labelMap[c.kind]} ${formatJsonPath(c.path)}: ${previewDiffValue(c.before)} -> ${previewDiffValue(c.after)}`,
    )
    .join('\n');

  return {
    ok: true,
    changes: changes.length,
    patchText,
    readout: {
      summary: { tone: 'info', text: s.diffCountSummary(changes.length) },
      sections,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Convert (YAML, CSV, TypeScript, SQL)                                       */
/* -------------------------------------------------------------------------- */

export type ConvertOutcome = {
  output: string;
  headline: string;
  filename: string;
  mime: string;
  warnings: string[];
};

function toPlainValue(value: JsonValue): { plain: unknown; unsafeIntegers: number } {
  let unsafeIntegers = 0;
  const convert = (node: JsonValue): unknown => {
    if (node === null || typeof node === 'boolean' || typeof node === 'string') return node;
    if (node instanceof JsonNumber) {
      const n = node.value;
      if (/^-?\d+$/.test(node.raw) && !Number.isSafeInteger(n)) {
        unsafeIntegers += 1;
      }
      return n;
    }
    if (Array.isArray(node)) return node.map(convert);
    const obj: Record<string, unknown> = {};
    for (const [key, item] of node) {
      Object.defineProperty(obj, key, {
        value: convert(item),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return obj;
  };
  return { plain: convert(value), unsafeIntegers };
}

/* ---- TypeScript inference from JsonValue (safe for __proto__ keys) ------- */

type TsField = { shape: TsShape; count: number };
type TsShape =
  | { k: 'string' | 'number' | 'boolean' | 'null' | 'never' }
  | { k: 'array'; of: TsShape }
  | { k: 'object'; fields: Map<string, TsField>; count: number }
  | { k: 'union'; members: TsShape[] };

const TS_ORDER = ['object', 'array', 'string', 'number', 'boolean', 'null'] as const;
const TS_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const TS_RESERVED = new Set([
  'Array',
  'Boolean',
  'Date',
  'Error',
  'Function',
  'Map',
  'Number',
  'Object',
  'Promise',
  'Record',
  'RegExp',
  'Set',
  'String',
  'Symbol',
  'Partial',
  'Required',
  'Readonly',
  'Pick',
  'Omit',
]);
const TS_KEYWORDS = new Set([
  'any',
  'boolean',
  'never',
  'null',
  'number',
  'object',
  'string',
  'unknown',
  'void',
]);

function tsMembers(shape: TsShape): TsShape[] {
  if (shape.k === 'union') return shape.members;
  if (shape.k === 'never') return [];
  return [shape];
}

function tsMergeObjects(
  objects: Extract<TsShape, { k: 'object' }>[],
): Extract<TsShape, { k: 'object' }> {
  const grouped = new Map<string, { shapes: TsShape[]; count: number }>();
  let count = 0;
  for (const obj of objects) {
    count += obj.count;
    for (const [key, field] of obj.fields) {
      let group = grouped.get(key);
      if (!group) {
        group = { shapes: [], count: 0 };
        grouped.set(key, group);
      }
      group.shapes.push(field.shape);
      group.count += field.count;
    }
  }
  const fields = new Map<string, TsField>();
  for (const [key, group] of grouped) {
    const shape = group.shapes.length === 1 ? group.shapes[0]! : tsMergeAll(group.shapes);
    fields.set(key, { shape, count: group.count });
  }
  return { k: 'object', fields, count };
}

function tsMergeAll(shapes: TsShape[]): TsShape {
  const objects: Extract<TsShape, { k: 'object' }>[] = [];
  const arrays: Extract<TsShape, { k: 'array' }>[] = [];
  const primitives = new Set<string>();
  for (const shape of shapes) {
    for (const m of tsMembers(shape)) {
      if (m.k === 'object') objects.push(m);
      else if (m.k === 'array') arrays.push(m);
      else if (m.k !== 'union' && m.k !== 'never') primitives.add(m.k);
    }
  }
  const obj = objects.length > 1 ? tsMergeObjects(objects) : objects[0];
  const arr: Extract<TsShape, { k: 'array' }> | undefined =
    arrays.length > 1 ? { k: 'array', of: tsMergeAll(arrays.map((item) => item.of)) } : arrays[0];
  const result: TsShape[] = [];
  for (const kind of TS_ORDER) {
    if (kind === 'object' && obj) result.push(obj);
    else if (kind === 'array' && arr) result.push(arr);
    else if (primitives.has(kind)) result.push({ k: kind } as TsShape);
  }
  if (result.length === 0) return { k: 'never' };
  if (result.length === 1) return result[0]!;
  return { k: 'union', members: result };
}

function inferTsShape(value: JsonValue, depth = 0): TsShape {
  if (depth > MAX_TS_DEPTH) throw new ToolError(s.convertTooDeep);
  if (value === null) return { k: 'null' };
  if (typeof value === 'string') return { k: 'string' };
  if (typeof value === 'boolean') return { k: 'boolean' };
  if (value instanceof JsonNumber) return { k: 'number' };
  if (Array.isArray(value)) {
    return { k: 'array', of: tsMergeAll(value.map((item) => inferTsShape(item, depth + 1))) };
  }
  const fields = new Map<string, TsField>();
  for (const [key, item] of value) {
    fields.set(key, { shape: inferTsShape(item, depth + 1), count: 1 });
  }
  return { k: 'object', fields, count: 1 };
}

function pascalCase(key: string): string {
  return key
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
    .join('');
}

function singular(word: string): string {
  if (/ies$/i.test(word) && word.length > 3) return `${word.slice(0, -3)}y`;
  if (/(ss|x|ch|sh)es$/i.test(word)) return word.slice(0, -2);
  if (/[^s]s$/i.test(word)) return word.slice(0, -1);
  return '';
}

function tsPropertyName(key: string): string {
  if (key === '__proto__') return JSON.stringify(key);
  return TS_IDENTIFIER.test(key) ? key : JSON.stringify(key);
}

export function generateTypeScriptFromTree(
  root: JsonValue,
  rootNameInput: string,
): { output: string; count: number } {
  const rootName = rootNameInput.trim() || code`Root`;
  if (!TS_IDENTIFIER.test(rootName) || TS_KEYWORDS.has(rootName)) {
    throw new ToolError(s.convertBadRootName(rootName), { detail: s.convertBadRootNameDetail });
  }
  const shape = inferTsShape(root);
  const declarations: { name: string; shape: Extract<TsShape, { k: 'object' }> }[] = [];
  const bySig = new Map<string, string>();
  const used = new Set<string>([rootName]);
  const sigCache = new WeakMap<TsShape, string>();

  const signature = (node: TsShape): string => {
    const cached = sigCache.get(node);
    if (cached !== undefined) return cached;
    let res: string;
    if (node.k === 'array') res = `${signature(node.of)}[]`;
    else if (node.k === 'union') res = node.members.map(signature).join('|');
    else if (node.k === 'object') {
      res = `{${[...node.fields]
        .map(
          ([k, f]) =>
            `${JSON.stringify(k)}${f.count < node.count ? '?' : ''}:${signature(f.shape)}`,
        )
        .join(',')}}`;
    } else res = node.k;
    sigCache.set(node, res);
    return res;
  };

  const uniqueName = (base: string): string => {
    let name = base;
    if (!TS_IDENTIFIER.test(name) && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name)) name = `T${name}`;
    if (TS_RESERVED.has(name) || TS_KEYWORDS.has(name.toLowerCase())) name = `${name}Data`;
    let candidate = name;
    for (let n = 2; used.has(candidate); n++) candidate = `${name}${n}`;
    used.add(candidate);
    return candidate;
  };

  const nameFor = (
    node: Extract<TsShape, { k: 'object' }>,
    hint: string,
    fixed?: string,
  ): string => {
    const sig = signature(node);
    const existing = bySig.get(sig);
    if (existing && !fixed) return existing;
    const name = fixed ?? uniqueName(hint);
    bySig.set(sig, name);
    declarations.push({ name, shape: node });
    return name;
  };

  const singularHint = (hint: string) => {
    const one = singular(hint);
    return one ? pascalCase(one) : `${hint}Item`;
  };

  const typeOf = (node: TsShape, hint: string, parenthesize = false): string => {
    switch (node.k) {
      case 'never':
        return 'unknown';
      case 'object':
        if (node.fields.size === 0) return code`Record<string, unknown>`;
        return nameFor(node, hint);
      case 'array':
        return `${typeOf(node.of, singularHint(hint), true)}[]`;
      case 'union': {
        const text = node.members.map((m) => typeOf(m, hint, true)).join(' | ');
        return parenthesize ? `(${text})` : text;
      }
      default:
        return node.k;
    }
  };

  const blocks: string[] = [];
  if (shape.k === 'object' && shape.fields.size > 0) {
    nameFor(shape, rootName, rootName);
  } else {
    blocks.push(code`export type ${rootName} = ${typeOf(shape, rootName)};`);
  }

  for (let i = 0; i < declarations.length; i++) {
    const decl = declarations[i];
    if (!decl) continue;
    const lines: string[] = [];
    for (const [key, field] of decl.shape.fields) {
      const opt = field.count < decl.shape.count ? '?' : '';
      const hint = pascalCase(key) || `${decl.name}Field`;
      lines.push(`  ${tsPropertyName(key)}${opt}: ${typeOf(field.shape, hint)};`);
    }
    blocks.push(code`export interface ${decl.name} {\n${lines.join('\n')}\n}`);
  }

  return { output: `${blocks.join('\n\n')}\n`, count: blocks.length };
}

/* ---- SQL conversion via @/engines/sql-emit ------------------------------- */

function jsonValueToSqlCell(value: JsonValue | undefined): SqlCell {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? code`true` : code`false`;
  if (value instanceof JsonNumber) return value.raw;
  return stringifyJson(value);
}

export function generateSqlFromTree(
  root: JsonValue,
  table: string,
  dialect: SqlDialect,
): { output: string; rows: number; inserts: number } {
  const trimmed = table.trim();
  if (!trimmed || trimmed.split('.').some((part) => part.trim() === '')) {
    throw new ToolError(s.convertBadTableName);
  }
  let objects: JsonObject[];
  if (isJsonObject(root)) {
    objects = [root];
  } else if (isJsonArray(root)) {
    if (root.length === 0) throw new ToolError(s.convertSqlEmptyArray);
    objects = root.map((item, idx) => {
      if (!isJsonObject(item)) throw new ToolError(s.convertSqlNotObjectRow(idx + 1));
      return item;
    });
  } else {
    throw new ToolError(s.convertSqlNeedsObjects);
  }

  const columns: string[] = [];
  const seen = new Set<string>();
  objects.forEach((obj, idx) => {
    for (const [key] of obj) {
      if (key === '') throw new ToolError(s.convertSqlEmptyKey(idx + 1));
      if (!seen.has(key)) {
        seen.add(key);
        columns.push(key);
      }
    }
  });
  if (columns.length === 0) throw new ToolError(s.convertSqlNoColumns);

  const rows: SqlCell[][] = objects.map((obj) =>
    columns.map((col) => jsonValueToSqlCell(obj.get(col))),
  );

  const result = emitTable(
    {
      table: trimmed,
      columns,
      rows,
      detectTypes: true,
      createTable: true,
      batchSize: 500,
    },
    dialect,
  );
  return { output: result.sql, rows: result.rows, inserts: result.inserts };
}

export async function convertJson(
  input: string,
  options: Pick<Options, 'target' | 'indent' | 'sqlDialect' | 'sqlTable' | 'tsRootName'>,
): Promise<ConvertOutcome> {
  if (!input.trim()) throw new ToolError(s.emptyDocument);
  const parsed = parseJson(input);
  const indent = options.indent === '4' ? 4 : 2;

  if (options.target === 'yaml') {
    const yaml = await import('js-yaml');
    const { plain, unsafeIntegers } = toPlainValue(parsed.value);
    const output = yaml.dump(plain, { indent, lineWidth: -1, noRefs: true });
    return {
      output,
      headline: s.convertYamlHeadline,
      filename: code`converted.yaml`,
      mime: code`application/yaml`,
      warnings: unsafeIntegers > 0 ? [s.convertUnsafeIntegers(unsafeIntegers)] : [],
    };
  }

  if (options.target === 'csv') {
    const csvResult = await jsonToCsv(input, {
      delimiter: 'auto',
      header: true,
      escapeFormulas: true,
    });
    return {
      output: csvResult.output,
      headline: s.convertCsvHeadline(csvResult.rows),
      filename: code`converted.csv`,
      mime: code`text/csv`,
      warnings: [],
    };
  }

  if (options.target === 'ts') {
    const tsResult = generateTypeScriptFromTree(parsed.value, options.tsRootName);
    return {
      output: tsResult.output,
      headline: s.convertTsHeadline(tsResult.count),
      filename: code`types.ts`,
      mime: code`application/typescript`,
      warnings: [],
    };
  }

  const sqlResult = generateSqlFromTree(parsed.value, options.sqlTable, options.sqlDialect);
  return {
    output: sqlResult.output,
    headline: s.convertSqlHeadline(sqlResult.rows, sqlResult.inserts),
    filename: code`records.sql`,
    mime: code`application/sql`,
    warnings: [],
  };
}
