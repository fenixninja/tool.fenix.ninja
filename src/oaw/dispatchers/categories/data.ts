import { ToolError } from '@/lib/errors';
import type { FieldValues } from '@/lib/fields';
import { bytesToBlob, readBytes, readText } from '@/lib/files-basic';
import { fileLimitError, resolveLimits, textLimitError } from '@/lib/limits';
import { calculate as averageCalculate } from '@/tools/data/average-calculator/logic';
import {
  buildReadout as buildCsvAnalysisReadout,
  createAnalyzer,
} from '@/tools/data/csv-analyzer/logic';
import type { fields as csvAnalyzerFields } from '@/tools/data/csv-analyzer/options';
import { cleanCsv } from '@/tools/data/csv-cleaner/logic';
import type { fields as csvCleanerFields } from '@/tools/data/csv-cleaner/options';
import { convertDelimiter } from '@/tools/data/csv-delimiter-converter/logic';
import type { fields as csvDelimiterFields } from '@/tools/data/csv-delimiter-converter/options';
import { compareTables } from '@/tools/data/csv-diff/logic';
import type { fields as csvDiffFields } from '@/tools/data/csv-diff/options';
import { findDuplicates } from '@/tools/data/csv-duplicate-rows/logic';
import type { fields as csvDuplicateFields } from '@/tools/data/csv-duplicate-rows/options';
import { formatCsv } from '@/tools/data/csv-formatter/logic';
import type { fields as csvFormatterFields } from '@/tools/data/csv-formatter/options';
import { describeJoin, joinOutcome } from '@/tools/data/csv-join/logic';
import type { fields as csvJoinFields } from '@/tools/data/csv-join/options';
import { convertCsvJson } from '@/tools/data/csv-json-converter/logic';
import type { fields as csvJsonFields } from '@/tools/data/csv-json-converter/options';
import { mergeColumns } from '@/tools/data/csv-merge-columns/logic';
import type { fields as csvMergeFields } from '@/tools/data/csv-merge-columns/options';
import { inspectMissing } from '@/tools/data/csv-missing-values/logic';
import type { fields as csvMissingFields } from '@/tools/data/csv-missing-values/options';
import { sampleCsv } from '@/tools/data/csv-random-sample/logic';
import type { fields as csvSampleFields } from '@/tools/data/csv-random-sample/options';
import { sortFilter } from '@/tools/data/csv-sort-filter/logic';
import type { fields as csvSortFields } from '@/tools/data/csv-sort-filter/options';
import { splitColumn } from '@/tools/data/csv-split-column/logic';
import type { fields as csvSplitColFields } from '@/tools/data/csv-split-column/options';
import { splitCsv } from '@/tools/data/csv-splitter/logic';
import type { fields as csvSplitterFields } from '@/tools/data/csv-splitter/options';
import { csvToSql } from '@/tools/data/csv-to-sql/logic';
import type { fields as csvToSqlFields } from '@/tools/data/csv-to-sql/options';
import { csvToWorkbooks } from '@/tools/data/csv-to-xlsx/logic';
import type { fields as csvToXlsxFields } from '@/tools/data/csv-to-xlsx/options';
import { transposeCsv } from '@/tools/data/csv-transpose/logic';
import type { fields as csvTransposeFields } from '@/tools/data/csv-transpose/options';
import {
  decodeBytes as decodeCsvBytes,
  validateCsv,
  type Decoded,
} from '@/tools/data/csv-validator/logic';
import type { fields as csvValidatorFields } from '@/tools/data/csv-validator/options';
import { convertConfig } from '@/tools/data/dotenv-ini-converter/logic';
import type { fields as dotenvFields } from '@/tools/data/dotenv-ini-converter/options';
import { previewWorkbook, sheetReadout } from '@/tools/data/excel-viewer/logic';
import type { Options as ExcelViewerOptions } from '@/tools/data/excel-viewer/options';
import { inspectFrequencies } from '@/tools/data/frequency-counter/logic';
import type { fields as frequencyFields } from '@/tools/data/frequency-counter/options';
import { convertGeospatial } from '@/tools/data/gpx-kml-geojson-converter/logic';
import type { Options as GeoConvertOptions } from '@/tools/data/gpx-kml-geojson-converter/options';
import { compareDocuments } from '@/tools/data/json-diff/logic';
import type { Options as JsonDiffOptions } from '@/tools/data/json-diff/options';
import { convert as jsonFlattenConvert } from '@/tools/data/json-flatten/logic';
import type { fields as jsonFlattenFields } from '@/tools/data/json-flatten/options';
import { minifyJson } from '@/tools/data/json-minifier/logic';
import { generateSchema } from '@/tools/data/json-schema-generator/logic';
import type { fields as jsonSchemaFields } from '@/tools/data/json-schema-generator/options';
import { sortJsonText } from '@/tools/data/json-sort-keys/logic';
import type { fields as jsonSortKeysFields } from '@/tools/data/json-sort-keys/options';
import { convert as jsonEscapeConvert } from '@/tools/data/json-string-escape/logic';
import type { fields as jsonEscapeFields } from '@/tools/data/json-string-escape/options';
import { convert as jsonToSqlConvert } from '@/tools/data/json-to-sql/logic';
import type { fields as jsonToSqlFields } from '@/tools/data/json-to-sql/options';
import { convert as jsonToXmlConvert } from '@/tools/data/json-to-xml/logic';
import type { fields as jsonToXmlFields } from '@/tools/data/json-to-xml/options';
import { validateJson } from '@/tools/data/json-validator/logic';
import { json5ToJson } from '@/tools/data/json5-to-json/logic';
import type { fields as json5Fields } from '@/tools/data/json5-to-json/options';
import { checkPath, runQuery } from '@/tools/data/jsonpath-tester/logic';
import type { fields as jsonpathFields } from '@/tools/data/jsonpath-tester/options';
import { regressionReadout } from '@/tools/data/linear-regression-calculator/logic';
import { generateMock } from '@/tools/data/mock-data-generator/logic';
import type { fields as mockDataFields } from '@/tools/data/mock-data-generator/options';
import { convertNdjson } from '@/tools/data/ndjson-converter/logic';
import type { fields as ndjsonFields } from '@/tools/data/ndjson-converter/options';
import { calculate as normalDistCalculate } from '@/tools/data/normal-distribution-calculator/logic';
import { blobSource, openParquet, readPage, summarize } from '@/tools/data/parquet-viewer/logic';
import { percentileCalculation } from '@/tools/data/percentile-calculator/logic';
import { buildInClause } from '@/tools/data/sql-in-clause-generator/logic';
import type { fields as sqlInFields } from '@/tools/data/sql-in-clause-generator/options';
import { generateInserts } from '@/tools/data/sql-insert-generator/logic';
import type { fields as sqlInsertFields } from '@/tools/data/sql-insert-generator/options';
import { deviationReadout } from '@/tools/data/standard-deviation-calculator/logic';
import { statisticsReadout } from '@/tools/data/statistics-calculator/logic';
import { convert as tomlJsonConvert } from '@/tools/data/toml-json-converter/logic';
import type { fields as tomlJsonFields } from '@/tools/data/toml-json-converter/options';
import { calculate as weightedAverageCalculate } from '@/tools/data/weighted-average-calculator/logic';
import { workbookToCsv } from '@/tools/data/xlsx-to-csv/logic';
import type { fields as xlsxToCsvFields } from '@/tools/data/xlsx-to-csv/options';
import { transform as xmlFormatterTransform } from '@/tools/data/xml-formatter/logic';
import type { fields as xmlFormatterFields } from '@/tools/data/xml-formatter/options';
import { convert as xmlToJsonConvert } from '@/tools/data/xml-to-json/logic';
import type { fields as xmlToJsonFields } from '@/tools/data/xml-to-json/options';
import { inspect as xmlValidatorInspect } from '@/tools/data/xml-validator/logic';
import { convert as yamlJsonConvert } from '@/tools/data/yaml-json-converter/logic';
import type { fields as yamlJsonFields } from '@/tools/data/yaml-json-converter/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptFileConverter,
  adaptInspector,
  adaptTextTransform,
  encodeRemoteFile,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'data/average-calculator': adaptCalculator(averageCalculate),

  'data/csv-analyzer': adaptInspector<typeof csvAnalyzerFields>(
    async ({ text, file }, options) => {
      const analyze = createAnalyzer();
      const source = file ? await readText(file) : text;
      const analysis = await analyze(source, options);
      return buildCsvAnalysisReadout(analysis);
    },
    { source: 'both' },
  ),

  'data/csv-cleaner': adaptTextTransform<typeof csvCleanerFields>((input, options) => {
    const { output, tone, summary } = cleanCsv(input, options);
    return { output, notice: { tone, text: summary } };
  }),

  'data/csv-delimiter-converter': adaptTextTransform<typeof csvDelimiterFields>(
    (input, options) => {
      const { output, tone, summary } = convertDelimiter(input, options);
      return { output, notice: { tone, text: summary } };
    },
  ),

  'data/csv-diff': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof csvDiffFields
    >;
    const rawOpts = input.options ?? {};
    const before = typeof rawOpts.before === 'string' ? rawOpts.before : (input.text ?? '');
    const after = typeof rawOpts.after === 'string' ? rawOpts.after : '';
    const err = textLimitError(before + after, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const outcome = await compareTables(before, after, options);
    if (!outcome.ok) throw new ToolError(outcome.message, { detail: outcome.detail });
    return {
      data: { readout: outcome.readout, report: outcome.report },
      textSummary: outcome.readout.summary?.text ?? 'CSV diff complete.',
    };
  }),

  'data/csv-duplicate-rows': adaptTextTransform<typeof csvDuplicateFields>((input, options) => {
    const { output, tone, summary } = findDuplicates(input, options);
    return { output, notice: { tone, text: summary } };
  }),

  'data/csv-formatter': adaptTextTransform<typeof csvFormatterFields>((input, options) => {
    const { output, tone, summary } = formatCsv(input, options);
    return { output, notice: { tone, text: summary } };
  }),

  'data/csv-join': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof csvJoinFields
    >;
    const rawOpts = input.options ?? {};
    const left = typeof rawOpts.left === 'string' ? rawOpts.left : (input.text ?? '');
    const right = typeof rawOpts.right === 'string' ? rawOpts.right : '';
    const err = textLimitError(left + right, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const outcome = await joinOutcome(left, right, options);
    if (!outcome.ok) throw new ToolError(outcome.message, { detail: outcome.detail });
    return {
      data: {
        output: outcome.output,
        delimiter: outcome.delimiter,
        stats: outcome.stats,
        summary: describeJoin(outcome.stats),
      },
      textSummary: outcome.output,
    };
  }),

  'data/csv-json-converter': adaptTextTransform<typeof csvJsonFields>(async (input, options) => {
    const { output, summary } = await convertCsvJson(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-merge-columns': adaptTextTransform<typeof csvMergeFields>(async (input, options) => {
    const { output, summary } = await mergeColumns(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-missing-values': adaptInspector<typeof csvMissingFields>(
    async ({ text, file }, options) => inspectMissing(file ? await readText(file) : text, options),
    { source: 'both' },
  ),

  'data/csv-random-sample': adaptTextTransform<typeof csvSampleFields>(async (input, options) => {
    const { output, summary, complete } = await sampleCsv(input, options);
    return { output, notice: { tone: complete ? 'warn' : 'ok', text: summary } };
  }),

  'data/csv-sort-filter': adaptTextTransform<typeof csvSortFields>(async (input, options) => {
    const { output, summary } = await sortFilter(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-split-column': adaptTextTransform<typeof csvSplitColFields>(async (input, options) => {
    const { output, summary } = await splitColumn(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-splitter': adaptFileConverter<typeof csvSplitterFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const parts = await splitCsv(file, file.name, options, { signal });
      const type = file.name.toLowerCase().endsWith('.tsv')
        ? 'text/tab-separated-values'
        : 'text/csv';
      return parts.map((part) => ({
        name: part.name,
        blob: new Blob(part.chunks as BlobPart[], { type }),
      }));
    },
  }),

  'data/csv-to-sql': adaptTextTransform<typeof csvToSqlFields>(async (input, options) => {
    const { output, summary } = await csvToSql(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-to-xlsx': adaptFileConverter<typeof csvToXlsxFields>({
    mode: 'combine',
    combine: async (files, options, { signal }) => {
      const inputs = [];
      for (const file of files) {
        signal.throwIfAborted();
        inputs.push({ name: file.name, bytes: await readBytes(file) });
      }
      const workbooks = await csvToWorkbooks(inputs, options);
      return workbooks.map((wb) => ({
        name: wb.name,
        blob: bytesToBlob(
          wb.bytes,
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        ),
      }));
    },
  }),

  'data/csv-transpose': adaptTextTransform<typeof csvTransposeFields>(async (input, options) => {
    const { output, summary } = await transposeCsv(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/csv-validator': adaptInspector<typeof csvValidatorFields>(
    async ({ text, file }, options, { signal }) => {
      let decoded: Decoded;
      if (file) {
        const bytes = await readBytes(file);
        signal.throwIfAborted();
        decoded = decodeCsvBytes(bytes);
      } else {
        decoded = { text, encoding: 'text', invalid: null };
      }
      return validateCsv(decoded, options).readout;
    },
    { source: 'both' },
  ),

  'data/dotenv-ini-converter': adaptTextTransform<typeof dotenvFields>(async (input, options) => {
    const { output, summary, warnings } = await convertConfig(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/excel-viewer': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required spreadsheet "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as ExcelViewerOptions;
    const bytes = await readBytes(file);
    signal.throwIfAborted();
    const book = await previewWorkbook(bytes, options.values);
    const rawOpts = input.options ?? {};
    const sheetIndex =
      typeof rawOpts.sheetIndex === 'number'
        ? Math.max(0, Math.min(book.sheets.length - 1, Math.floor(rawOpts.sheetIndex)))
        : 0;
    const readout = sheetReadout(book, sheetIndex);
    return {
      data: {
        format: book.format,
        sheetCount: book.sheets.length,
        sheets: book.sheets.map((s) => ({
          name: s.name,
          rowCount: s.rowCount,
          columnCount: s.columnCount,
          rows: s.rows,
        })),
        readout,
      },
      textSummary: `Loaded ${book.sheets.length} sheet(s) from ${file.name}.`,
    };
  }),

  'data/frequency-counter': adaptInspector<typeof frequencyFields>(
    async ({ text, file }, options) =>
      inspectFrequencies(file ? await readText(file) : text, options),
    { source: 'both' },
  ),

  'data/gpx-kml-geojson-converter': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as GeoConvertOptions;
    const limits = resolveLimits(tool.limits, tool.accepts);
    const files = extractRemoteFiles(input);
    const file = files[0];
    let raw: string;
    let stem = 'converted';
    if (file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      raw = await readText(file);
      stem = file.name.replace(/\.[^.]+$/, '') || 'converted';
    } else if (typeof input.text === 'string' && input.text.trim()) {
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      raw = input.text;
    } else {
      throw new ToolError('Missing required GPX/KML/GeoJSON "text" or "file" input.');
    }
    signal.throwIfAborted();
    const res = await convertGeospatial(raw, options);
    const outFile = await encodeRemoteFile({
      name: `${stem}.${res.extension}`,
      blob: bytesToBlob(new TextEncoder().encode(res.output), res.mimeType),
    });
    return {
      data: {
        sourceFormat: res.sourceFormat,
        targetFormat: res.targetFormat,
        stats: res.stats,
        convertedPolygonsToTracks: res.convertedPolygonsToTracks,
        output: res.output,
      },
      outputs: [outFile],
      textSummary: res.output,
    };
  }),

  'data/json-diff': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as JsonDiffOptions;
    const rawOpts = input.options ?? {};
    const original = typeof rawOpts.original === 'string' ? rawOpts.original : (input.text ?? '');
    const changed = typeof rawOpts.changed === 'string' ? rawOpts.changed : '';
    const err = textLimitError(original + changed, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const outcome = compareDocuments(original, changed, options);
    if (!outcome.ok) throw new ToolError(outcome.message, { detail: outcome.detail });
    return {
      data: { readout: outcome.readout },
      textSummary: outcome.readout.summary?.text ?? 'JSON diff complete.',
    };
  }),

  'data/json-flatten': adaptTextTransform<typeof jsonFlattenFields>((input, options) =>
    jsonFlattenConvert(input, options),
  ),

  'data/json-minifier': adaptTextTransform((input) => {
    const { output, notice } = minifyJson(input);
    return { output, notice };
  }),

  'data/json-schema-generator': adaptTextTransform<typeof jsonSchemaFields>((input, options) => {
    const { output, summary } = generateSchema(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/json-sort-keys': adaptTextTransform<typeof jsonSortKeysFields>((input, options) =>
    sortJsonText(input, options),
  ),

  'data/json-string-escape': adaptTextTransform<typeof jsonEscapeFields>((input, options) =>
    jsonEscapeConvert(input, options),
  ),

  'data/json-to-sql': adaptTextTransform<typeof jsonToSqlFields>((input, options) =>
    jsonToSqlConvert(input, options),
  ),

  'data/json-to-xml': adaptTextTransform<typeof jsonToXmlFields>((input, options) => {
    const { output, summary, warnings } = jsonToXmlConvert(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/json-validator': adaptInspector(
    async ({ text, file }, _options, { signal }) => {
      const source = file ? await readText(file) : text;
      signal.throwIfAborted();
      return validateJson(source);
    },
    { source: 'both' },
  ),

  'data/json5-to-json': adaptTextTransform<typeof json5Fields>(async (input, options) => {
    const { output, summary, warnings } = await json5ToJson(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/jsonpath-tester': adaptInspector<typeof jsonpathFields>(
    async ({ text, file }, options, { signal }) => {
      checkPath(options.path);
      const source = file ? await readText(file) : text;
      signal.throwIfAborted();
      return await runQuery(source, options);
    },
    { source: 'both' },
  ),

  'data/linear-regression-calculator': adaptCalculator(regressionReadout),

  'data/mock-data-generator': adaptTextTransform<typeof mockDataFields>(
    async (input, options) => {
      const { output, summary } = await generateMock(input, options);
      return { output, notice: { tone: 'ok', text: summary } };
    },
    { runOnEmpty: true },
  ),

  'data/ndjson-converter': adaptTextTransform<typeof ndjsonFields>((input, options) => {
    const { output, summary, warnings } = convertNdjson(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/normal-distribution-calculator': adaptCalculator(normalDistCalculate),

  'data/parquet-viewer': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required Parquet "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const source = blobSource(file);
    const parsed = await openParquet(source);
    signal.throwIfAborted();
    const summary = summarize(parsed, file.size);
    const rawOpts = input.options ?? {};
    const start = typeof rawOpts.start === 'number' ? Math.max(0, Math.floor(rawOpts.start)) : 0;
    const count =
      typeof rawOpts.count === 'number'
        ? Math.max(1, Math.min(200, Math.floor(rawOpts.count)))
        : 25;
    const page = await readPage(parsed, source, start, count);
    return {
      data: { summary, page },
      textSummary: `Parquet file ${file.name}: ${summary.rows} row(s), ${summary.columns.length} column(s).`,
    };
  }),

  'data/percentile-calculator': adaptCalculator(percentileCalculation),

  'data/sql-in-clause-generator': adaptTextTransform<typeof sqlInFields>((input, options) => {
    const { output, summary } = buildInClause(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/sql-insert-generator': adaptTextTransform<typeof sqlInsertFields>(
    async (input, options) => {
      const { output, summary } = await generateInserts(input, options);
      return { output, notice: { tone: 'ok', text: summary } };
    },
  ),

  'data/standard-deviation-calculator': adaptCalculator(deviationReadout),
  'data/statistics-calculator': adaptCalculator(statisticsReadout),

  'data/toml-json-converter': adaptTextTransform<typeof tomlJsonFields>(async (input, options) => {
    const { output, summary, warnings } = await tomlJsonConvert(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/weighted-average-calculator': adaptCalculator(weightedAverageCalculate),

  'data/xlsx-to-csv': adaptFileConverter<typeof xlsxToCsvFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const csvFiles = await workbookToCsv(bytes, file.name, options);
      return csvFiles.map((entry) => ({
        name: entry.name,
        blob: bytesToBlob(entry.bytes, 'text/csv'),
      }));
    },
  }),

  'data/xml-formatter': adaptTextTransform<typeof xmlFormatterFields>((input, options) => {
    const { output, summary } = xmlFormatterTransform(input, options);
    return { output, notice: { tone: 'ok', text: summary } };
  }),

  'data/xml-to-json': adaptTextTransform<typeof xmlToJsonFields>((input, options) => {
    const { output, summary, warnings } = xmlToJsonConvert(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'data/xml-validator': adaptInspector(
    async ({ text, file }) => xmlValidatorInspect(file ? await readText(file) : text),
    { source: 'both' },
  ),

  'data/yaml-json-converter': adaptTextTransform<typeof yamlJsonFields>(async (input, options) => {
    const { output, summary, warnings } = await yamlJsonConvert(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),
};
