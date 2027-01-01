import { readText } from '@/lib/files-basic';
import { resolveLimits, textLimitError } from '@/lib/limits';
import { analyzePrompt, buildSummaryReport } from '@/tools/code/ai-token-counter/logic';
import type { Options as AiTokenOptions } from '@/tools/code/ai-token-counter/options';
import { asciiReadout } from '@/tools/code/ascii-table/logic';
import { convertBase32 } from '@/tools/code/base32-codec/logic';
import type { fields as base32Fields } from '@/tools/code/base32-codec/options';
import { convert as convertBase58 } from '@/tools/code/base58-base85-codec/logic';
import type { fields as base58Fields } from '@/tools/code/base58-base85-codec/options';
import { convertBase64 } from '@/tools/code/base64/logic';
import type { fields as base64Fields } from '@/tools/code/base64/options';
import { chmodReadout } from '@/tools/code/chmod-calculator/logic';
import { lookup as lookupPorts } from '@/tools/code/common-ports-reference/logic';
import { commitReadout } from '@/tools/code/conventional-commit-builder/logic';
import { computeSchedule, scheduleReadout } from '@/tools/code/cron-expression-helper/logic';
import type { Options as CronOptions } from '@/tools/code/cron-expression-helper/options';
import { processCss } from '@/tools/code/css-formatter/logic';
import type { fields as cssFormatterFields } from '@/tools/code/css-formatter/options';
import {
  buildDocument as buildCssPlaygroundDoc,
  checkCss,
} from '@/tools/code/css-playground/logic';
import type { Options as CssPlaygroundOptions } from '@/tools/code/css-playground/options';
import { calculate as cssSpecificityCalculate } from '@/tools/code/css-specificity-calculator/logic';
import { convertCurl } from '@/tools/code/curl-converter/logic';
import type { fields as curlConverterFields } from '@/tools/code/curl-converter/options';
import { generateCurl } from '@/tools/code/curl-generator/logic';
import type { fields as curlGeneratorFields } from '@/tools/code/curl-generator/options';
import { compareTexts as diffCheckerCompare } from '@/tools/code/diff-checker/logic';
import type { Options as DiffCheckerOptions } from '@/tools/code/diff-checker/options';
import { convert as dockerRunConvert } from '@/tools/code/docker-run-to-compose/logic';
import type { fields as dockerConvertFields } from '@/tools/code/docker-run-to-compose/options';
import { calculate as fetchCodeCalculate } from '@/tools/code/fetch-code-generator/logic';
import { branchReadout } from '@/tools/code/git-branch-name-generator/logic';
import { searchCommands } from '@/tools/code/git-command-reference/logic';
import type { Options as GitCommandOptions } from '@/tools/code/git-command-reference/options';
import { buildGitignore } from '@/tools/code/gitignore-generator/logic';
import { inspect as inspectGithubUrl } from '@/tools/code/github-url-parser/logic';
import { formatGraphql } from '@/tools/code/graphql-formatter/logic';
import type { fields as graphqlFields } from '@/tools/code/graphql-formatter/options';
import { processHtml } from '@/tools/code/html-formatter/logic';
import type { fields as htmlFormatterFields } from '@/tools/code/html-formatter/options';
import { buildHtml as buildHtmlTable, readTable } from '@/tools/code/html-table-generator/logic';
import type { fields as htmlTableFields } from '@/tools/code/html-table-generator/options';
import { htmlToJsx } from '@/tools/code/html-to-jsx/logic';
import type { fields as htmlToJsxFields } from '@/tools/code/html-to-jsx/options';
import { activeRules, lintHtml, lintReadout } from '@/tools/code/html-validator/logic';
import type { fields as htmlValidatorFields } from '@/tools/code/html-validator/options';
import { lookup as lookupHttpHeaders } from '@/tools/code/http-headers-reference/logic';
import { lookup as lookupHttpStatus } from '@/tools/code/http-status-codes/logic';
import { calculate as ipAddressCalculate } from '@/tools/code/ip-address-converter/logic';
import { calculate as ipRangeCalculate } from '@/tools/code/ip-range-to-cidr/logic';
import { calculate as ipv6Calculate } from '@/tools/code/ipv6-calculator/logic';
import { formatScript } from '@/tools/code/javascript-formatter/logic';
import type { fields as jsFormatterFields } from '@/tools/code/javascript-formatter/options';
import { minifyJavaScript } from '@/tools/code/javascript-minifier/logic';
import type { fields as jsMinifierFields } from '@/tools/code/javascript-minifier/options';
import { formatJson } from '@/tools/code/json-formatter/logic';
import type { fields as jsonFormatterFields } from '@/tools/code/json-formatter/options';
import { jsonToTypeScript } from '@/tools/code/json-to-typescript/logic';
import type { fields as jsonToTsFields } from '@/tools/code/json-to-typescript/options';
import { inspectJwt } from '@/tools/code/jwt-decoder/logic';
import { eventReadout, snapshotOf } from '@/tools/code/keyboard-event-inspector/logic';
import { generateId } from '@/tools/code/nanoid-generator/logic';
import type { fields as nanoidFields } from '@/tools/code/nanoid-generator/options';
import {
  convertNames,
  describeResult as describePunycode,
} from '@/tools/code/punycode-converter/logic';
import type { fields as punycodeFields } from '@/tools/code/punycode-converter/options';
import { build as buildQueryString } from '@/tools/code/query-string-builder/logic';
import type { fields as queryBuilderFields } from '@/tools/code/query-string-builder/options';
import { inspectQuery } from '@/tools/code/query-string-parser/logic';
import type { fields as queryParserFields } from '@/tools/code/query-string-parser/options';
import { generateAddress } from '@/tools/code/random-ip-mac-generator/logic';
import type { fields as randomIpMacFields } from '@/tools/code/random-ip-mac-generator/options';
import { buildReadme } from '@/tools/code/readme-generator/logic';
import type { fields as readmeFields } from '@/tools/code/readme-generator/options';
import { generateRules } from '@/tools/code/redirect-rule-generator/logic';
import type { fields as redirectRulesFields } from '@/tools/code/redirect-rule-generator/options';
import { escapeRegex } from '@/tools/code/regex-escape/logic';
import type { fields as regexEscapeFields } from '@/tools/code/regex-escape/options';
import {
  explainRegex,
  explanationReadout,
  readInput as readRegexInput,
} from '@/tools/code/regex-explainer/logic';
import type { Options as RegexExplainerOptions } from '@/tools/code/regex-explainer/options';
import {
  extract as extractRegexMatches,
  prepare as prepareRegexExtract,
} from '@/tools/code/regex-match-extractor/logic';
import type { fields as regexExtractFields } from '@/tools/code/regex-match-extractor/options';
import { inspectText as inspectRegexLibrary } from '@/tools/code/regex-pattern-library/logic';
import type { fields as regexLibraryFields } from '@/tools/code/regex-pattern-library/options';
import {
  checkPattern as checkSplitPattern,
  splitText as splitRegexText,
} from '@/tools/code/regex-splitter/logic';
import type { fields as regexSplitFields } from '@/tools/code/regex-splitter/options';
import { compileRegex, regexReadout, runRegex } from '@/tools/code/regex-tester/logic';
import type { fields as regexTesterFields } from '@/tools/code/regex-tester/options';
import { calculate as semverCalculate } from '@/tools/code/semver-calculator/logic';
import { processSql } from '@/tools/code/sql-formatter/logic';
import type { fields as sqlFormatterFields } from '@/tools/code/sql-formatter/options';
import { transform as stringEscaperTransform } from '@/tools/code/string-escaper/logic';
import type { fields as stringEscaperFields } from '@/tools/code/string-escaper/options';
import { calculate as subnetCalculate } from '@/tools/code/subnet-calculator/logic';
import { calculate as subnetSplitterCalculate } from '@/tools/code/subnet-splitter/logic';
import { convertText as textToHexConvert } from '@/tools/code/text-to-hex/logic';
import type { fields as textToHexFields } from '@/tools/code/text-to-hex/options';
import {
  cleanText as cleanTrackingLinks,
  summarize as summarizeTrackingLinks,
} from '@/tools/code/tracking-link-cleaner/logic';
import type { fields as trackingCleanerFields } from '@/tools/code/tracking-link-cleaner/options';
import { convertTypeScript } from '@/tools/code/typescript-to-javascript/logic';
import type { fields as tsToJsFields } from '@/tools/code/typescript-to-javascript/options';
import { inspectCharacters } from '@/tools/code/unicode-character-inspector/logic';
import type { fields as unicodeInspectorFields } from '@/tools/code/unicode-character-inspector/options';
import { convertCodePoints } from '@/tools/code/unicode-code-points/logic';
import type { fields as unicodeCodePointsFields } from '@/tools/code/unicode-code-points/options';
import { convertEscapes } from '@/tools/code/unicode-escape-converter/logic';
import type { fields as unicodeEscapeFields } from '@/tools/code/unicode-escape-converter/options';
import { convert as urlEncoderConvert } from '@/tools/code/url-encoder/logic';
import type { fields as urlEncoderFields } from '@/tools/code/url-encoder/options';
import { inspectUrl } from '@/tools/code/url-parser/logic';
import { buildUtmUrl } from '@/tools/code/utm-link-builder/logic';
import type { fields as utmLinkFields } from '@/tools/code/utm-link-builder/options';
import { generateUuid } from '@/tools/code/uuid-generator/logic';
import type { fields as uuidFields } from '@/tools/code/uuid-generator/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptGenerator,
  adaptInspector,
  adaptTextTransform,
  adaptVisual,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'code/ai-token-counter': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as AiTokenOptions;
    const text = typeof input.text === 'string' ? input.text : '';
    const err = textLimitError(text, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const analysis = analyzePrompt(text, options);
    const report = buildSummaryReport(analysis);
    return {
      data: { analysis, report },
      textSummary: report,
    };
  }),

  'code/ascii-table': adaptCustom((input) => {
    const query = typeof input.text === 'string' ? input.text : '';
    const readout = asciiReadout(query);
    return {
      data: { readout },
      textSummary: readout.summary?.text ?? 'ASCII table',
    };
  }),

  'code/base32-codec': adaptTextTransform<typeof base32Fields>((input, options) => {
    const { output, note } = convertBase32(input, options);
    return note ? { output, notice: { tone: 'warn', text: note } } : output;
  }),

  'code/base58-base85-codec': adaptTextTransform<typeof base58Fields>((input, options) => {
    const { output, note } = convertBase58(input, options);
    return note ? { output, notice: { tone: 'warn', text: note } } : output;
  }),

  'code/base64': adaptTextTransform<typeof base64Fields>((input, options) => {
    const { output, note } = convertBase64(input, options);
    return note ? { output, notice: { tone: 'warn', text: note } } : output;
  }),

  'code/chmod-calculator': adaptCalculator(chmodReadout),
  'code/common-ports-reference': adaptCalculator(lookupPorts),
  'code/conventional-commit-builder': adaptCalculator(commitReadout),

  'code/cron-expression-helper': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as CronOptions;
    const expr =
      (typeof input.text === 'string' && input.text.trim()) ||
      options.expression.trim() ||
      '0 9 * * 1-5';
    const zone = options.zone === 'local' ? 'UTC' : options.zone;
    const schedule = await computeSchedule(
      expr,
      { zone, count: options.count, use24: options.use24 },
      signal,
    );
    const readout = scheduleReadout(schedule, zone, zone, {
      count: options.count,
      use24: options.use24,
    });
    return {
      data: { schedule, readout },
      textSummary: `${schedule.description} (${schedule.runs.length} upcoming runs)`,
    };
  }),

  'code/css-formatter': adaptTextTransform<typeof cssFormatterFields>(async (input, options) => {
    const { output, summary } = await processCss(input, options);
    return summary ? { output, notice: { tone: 'ok', text: summary } } : output;
  }),

  'code/css-playground': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as CssPlaygroundOptions;
    const css = typeof input.text === 'string' ? input.text : '';
    const err = textLimitError(css, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const check = checkCss(css);
    const doc = buildCssPlaygroundDoc(options.page, css, false);
    return {
      data: { check, document: doc },
      textSummary: `CSS checked (${check.blocks} blocks, ${check.issueCount} issues).`,
    };
  }),

  'code/css-specificity-calculator': adaptCalculator(cssSpecificityCalculate),

  'code/curl-converter': adaptTextTransform<typeof curlConverterFields>((input, options) => {
    const { output, notes } = convertCurl(input, options);
    return notes.length > 0 ? { output, notice: { tone: 'warn', text: notes.join(' ') } } : output;
  }),

  'code/curl-generator': adaptGenerator<typeof curlGeneratorFields>(
    (options) => generateCurl(options),
    { bulk: false },
  ),

  'code/diff-checker': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as DiffCheckerOptions;
    const rawOpts = input.options ?? {};
    const original = typeof rawOpts.original === 'string' ? rawOpts.original : (input.text ?? '');
    const changed = typeof rawOpts.changed === 'string' ? rawOpts.changed : '';
    const err = textLimitError(original + changed, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const comparison = await diffCheckerCompare(original, changed, options);
    return {
      data: comparison,
      textSummary: comparison.identical
        ? 'Inputs are identical.'
        : `+${comparison.added} / -${comparison.removed} / ~${comparison.changed}`,
    };
  }),

  'code/docker-run-to-compose': adaptTextTransform<typeof dockerConvertFields>(
    async (input, options) => {
      const { output, notes } = await dockerRunConvert(input, options);
      return notes.length === 0
        ? output
        : { output, notice: { tone: 'warn', text: notes.join(' ') } };
    },
  ),

  'code/fetch-code-generator': adaptCalculator(fetchCodeCalculate),
  'code/git-branch-name-generator': adaptCalculator(branchReadout),

  'code/git-command-reference': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as GitCommandOptions;
    const query = typeof input.text === 'string' ? input.text : '';
    const matches = searchCommands(query, options.group);
    return {
      data: { count: matches.length, commands: matches },
      textSummary: matches.map((c) => `${c.command} — ${c.summary}`).join('\n'),
    };
  }),

  'code/gitignore-generator': adaptCustom((input) => {
    const rawOpts = input.options ?? {};
    const templates = Array.isArray(rawOpts.templates)
      ? rawOpts.templates.filter((t): t is string => typeof t === 'string')
      : typeof input.text === 'string'
        ? input.text
            .split(/[,\s]+/)
            .map((t) => t.trim())
            .filter(Boolean)
        : ['node', 'macos'];
    const custom = typeof rawOpts.custom === 'string' ? rawOpts.custom : '';
    const result = buildGitignore(templates, custom);
    return {
      data: result,
      textSummary: result.text,
    };
  }),

  'code/github-url-parser': adaptInspector(({ text }) => inspectGithubUrl(text), {
    source: 'text',
  }),

  'code/graphql-formatter': adaptTextTransform<typeof graphqlFields>(async (input, options) => {
    const { output, summary, warnings } = await formatGraphql(input, options);
    return warnings.length > 0
      ? { output, notice: { tone: 'warn', text: [summary, ...warnings].join(' ') } }
      : { output, notice: { tone: 'ok', text: summary } };
  }),

  'code/html-formatter': adaptTextTransform<typeof htmlFormatterFields>(async (input, options) => {
    const { output, summary, warnings } = await processHtml(input, options);
    if (warnings.length > 0) {
      return { output, notice: { tone: 'warn', text: [summary, ...warnings].join(' ') } };
    }
    return summary ? { output, notice: { tone: 'ok', text: summary } } : output;
  }),

  'code/html-table-generator': adaptVisual<typeof htmlTableFields>({
    code: (values) => [
      { label: 'HTML', text: buildHtmlTable(readTable(values), values), filename: 'table.html' },
    ],
  }),

  'code/html-to-jsx': adaptTextTransform<typeof htmlToJsxFields>((input, options) => {
    const { output, removedHandlers, removedAttributes } = htmlToJsx(input, options);
    const notes: string[] = [];
    if (removedHandlers.length > 0) {
      notes.push(`Removed event handlers: ${removedHandlers.join(', ')}`);
    }
    if (removedAttributes.length > 0) {
      notes.push(`Removed attributes: ${removedAttributes.join(', ')}`);
    }
    return notes.length === 0
      ? output
      : { output, notice: { tone: 'warn', text: notes.join(' ') } };
  }),

  'code/html-validator': adaptInspector<typeof htmlValidatorFields>(
    async ({ text, file }, options, { signal }) => {
      const html = file ? await readText(file) : text;
      signal.throwIfAborted();
      const result = await lintHtml(html, activeRules(options));
      return lintReadout(result);
    },
    { source: 'both' },
  ),

  'code/http-headers-reference': adaptCalculator(lookupHttpHeaders),
  'code/http-status-codes': adaptCalculator(lookupHttpStatus),
  'code/ip-address-converter': adaptCalculator(ipAddressCalculate),
  'code/ip-range-to-cidr': adaptCalculator(ipRangeCalculate),
  'code/ipv6-calculator': adaptCalculator(ipv6Calculate),

  'code/javascript-formatter': adaptTextTransform<typeof jsFormatterFields>(
    async (input, options) => await formatScript(input, options),
  ),

  'code/javascript-minifier': adaptTextTransform<typeof jsMinifierFields>(
    async (input, options) => {
      const { output, summary, note } = await minifyJavaScript(input, options);
      if (note) return { output, notice: { tone: 'info', text: note } };
      return summary ? { output, notice: { tone: 'ok', text: summary } } : output;
    },
  ),

  'code/json-formatter': adaptTextTransform<typeof jsonFormatterFields>((input, options) => {
    const { output, summary, warnings } = formatJson(input, options);
    return {
      output,
      notice:
        warnings.length > 0
          ? { tone: 'warn', text: [summary, ...warnings].join(' ') }
          : { tone: 'ok', text: summary },
    };
  }),

  'code/json-to-typescript': adaptTextTransform<typeof jsonToTsFields>((input, options) => {
    const { output, count } = jsonToTypeScript(input, options);
    return { output, notice: { tone: 'ok', text: `Generated ${count} type(s).` } };
  }),

  'code/jwt-decoder': adaptInspector(({ text }) => inspectJwt(text), { source: 'text' }),

  'code/keyboard-event-inspector': adaptCustom((input) => {
    const rawOpts = input.options ?? {};
    const snapshot = snapshotOf({
      type: typeof rawOpts.type === 'string' ? rawOpts.type : 'keydown',
      key: typeof rawOpts.key === 'string' ? rawOpts.key : (input.text ?? 'Enter'),
      code: typeof rawOpts.code === 'string' ? rawOpts.code : 'Enter',
      keyCode: typeof rawOpts.keyCode === 'number' ? rawOpts.keyCode : 13,
      location: typeof rawOpts.location === 'number' ? rawOpts.location : 0,
      repeat: Boolean(rawOpts.repeat),
      isComposing: Boolean(rawOpts.isComposing),
      ctrlKey: Boolean(rawOpts.ctrlKey),
      shiftKey: Boolean(rawOpts.shiftKey),
      altKey: Boolean(rawOpts.altKey),
      metaKey: Boolean(rawOpts.metaKey),
    });
    const readout = eventReadout(snapshot);
    return {
      data: { snapshot, readout },
      textSummary: readout.summary?.text ?? `${snapshot.key} (${snapshot.code})`,
    };
  }),

  'code/nanoid-generator': adaptGenerator<typeof nanoidFields>((options) => generateId(options), {
    bulk: { default: 1, max: 500 },
  }),

  'code/punycode-converter': adaptTextTransform<typeof punycodeFields>(async (input, options) => {
    const result = await convertNames(input, options);
    return { output: result.output, notice: describePunycode(result) };
  }),

  'code/query-string-builder': adaptTextTransform<typeof queryBuilderFields>((input, options) => {
    const result = buildQueryString(input, options);
    return {
      output: result.output,
      notice: {
        tone: 'info',
        text: `Built query string with ${result.parameters} parameter(s).`,
      },
    };
  }),

  'code/query-string-parser': adaptInspector<typeof queryParserFields>(
    ({ text }, options) => inspectQuery(text, options),
    { source: 'text' },
  ),

  'code/random-ip-mac-generator': adaptGenerator<typeof randomIpMacFields>(
    (options) => generateAddress(options),
    { bulk: { default: 10, max: 500 } },
  ),

  'code/readme-generator': adaptVisual<typeof readmeFields>({
    code: (values) => [{ label: 'Markdown', text: buildReadme(values), filename: 'README.md' }],
  }),

  'code/redirect-rule-generator': adaptTextTransform<typeof redirectRulesFields>(
    (input, options) => {
      const { output, count, skipped } = generateRules(input, options);
      if (skipped > 0) {
        return { output, notice: { tone: 'warn', text: `Skipped ${skipped} rule(s).` } };
      }
      return count > 0
        ? { output, notice: { tone: 'ok', text: `Generated ${count} redirect rule(s).` } }
        : output;
    },
  ),

  'code/regex-escape': adaptTextTransform<typeof regexEscapeFields>((input, options) =>
    escapeRegex(input, options),
  ),

  'code/regex-explainer': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as RegexExplainerOptions;
    const rawText =
      typeof input.text === 'string' && input.text.trim() ? input.text : options.pattern;
    const parsed = readRegexInput(rawText, options.flags);
    const explanation = await explainRegex(parsed.source, parsed.flags);
    const readout = explanationReadout(explanation);
    return {
      data: { explanation, readout },
      textSummary: readout.summary?.text ?? `Explained /${parsed.source}/${parsed.flags}`,
    };
  }),

  'code/regex-match-extractor': adaptTextTransform<typeof regexExtractFields>((input, options) => {
    prepareRegexExtract(options);
    const result = extractRegexMatches(input, options);
    if (result.count === 0) {
      return { output: '', notice: { tone: 'warn', text: 'No matches found.' } };
    }
    return {
      output: result.output,
      notice: { tone: 'info', text: `Extracted ${result.count} match(es).` },
    };
  }),

  'code/regex-pattern-library': adaptInspector<typeof regexLibraryFields>(
    ({ text }, options) => inspectRegexLibrary(text, options),
    { source: 'text' },
  ),

  'code/regex-splitter': adaptTextTransform<typeof regexSplitFields>((input, options) => {
    checkSplitPattern(options);
    const result = splitRegexText(input, options);
    if (!result.matched) {
      return { output: result.output, notice: { tone: 'warn', text: 'Pattern did not match.' } };
    }
    return {
      output: result.output,
      notice: { tone: 'info', text: `Split into ${result.pieces} piece(s).` },
    };
  }),

  'code/regex-tester': adaptInspector<typeof regexTesterFields>(
    ({ text }, options) => {
      compileRegex(options);
      return regexReadout(text, runRegex(text, options));
    },
    { source: 'text' },
  ),

  'code/semver-calculator': adaptCalculator(semverCalculate),

  'code/sql-formatter': adaptTextTransform<typeof sqlFormatterFields>(async (input, options) => {
    const { output, summary } = await processSql(input, options);
    return summary ? { output, notice: { tone: 'ok', text: summary } } : output;
  }),

  'code/string-escaper': adaptTextTransform<typeof stringEscaperFields>((input, options) =>
    stringEscaperTransform(input, options),
  ),

  'code/subnet-calculator': adaptCalculator(subnetCalculate),
  'code/subnet-splitter': adaptCalculator(subnetSplitterCalculate),

  'code/text-to-hex': adaptTextTransform<typeof textToHexFields>((input, options) => {
    const { output, note } = textToHexConvert(input, options);
    return note ? { output, notice: { tone: 'warn', text: note } } : output;
  }),

  'code/tracking-link-cleaner': adaptTextTransform<typeof trackingCleanerFields>(
    (input, options) => {
      const result = cleanTrackingLinks(input, options.scope);
      return {
        output: result.output,
        notice: {
          tone: result.links === 0 ? 'warn' : 'info',
          text: summarizeTrackingLinks(result),
        },
      };
    },
  ),

  'code/typescript-to-javascript': adaptTextTransform<typeof tsToJsFields>(
    async (input, options) => {
      const { output, notes } = await convertTypeScript(input, options);
      return notes.length === 0
        ? output
        : { output, notice: { tone: 'warn', text: notes.join(' ') } };
    },
  ),

  'code/unicode-character-inspector': adaptInspector<typeof unicodeInspectorFields>(
    async ({ text, file }, options) =>
      inspectCharacters(file ? await readText(file) : text, options),
    { source: 'both' },
  ),

  'code/unicode-code-points': adaptTextTransform<typeof unicodeCodePointsFields>((input, options) =>
    convertCodePoints(input, options),
  ),

  'code/unicode-escape-converter': adaptTextTransform<typeof unicodeEscapeFields>(
    (input, options) => {
      const { output, note, tone } = convertEscapes(input, options);
      return note ? { output, notice: { tone: tone ?? 'info', text: note } } : output;
    },
  ),

  'code/url-encoder': adaptTextTransform<typeof urlEncoderFields>((input, options) => {
    const { output, note } = urlEncoderConvert(input, options);
    return note ? { output, notice: { tone: 'info', text: note } } : output;
  }),

  'code/url-parser': adaptInspector(({ text }) => inspectUrl(text), { source: 'text' }),

  'code/utm-link-builder': adaptGenerator<typeof utmLinkFields>((options) => buildUtmUrl(options), {
    bulk: false,
  }),

  'code/uuid-generator': adaptGenerator<typeof uuidFields>((options) => generateUuid(options), {
    bulk: { default: 5, max: 500 },
  }),
};
