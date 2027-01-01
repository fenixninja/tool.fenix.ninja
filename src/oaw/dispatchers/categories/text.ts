import { renderMarkdown } from '@/engines/markdown';
import type { FieldValues } from '@/lib/fields';
import { bytesToBlob, readBytes, readText } from '@/lib/files-basic';
import { resolveLimits, textLimitError } from '@/lib/limits';
import { addPrefixSuffix } from '@/tools/text/add-prefix-suffix/logic';
import type {
  Options as PrefixSuffixOptions,
  fields as prefixSuffixFields,
} from '@/tools/text/add-prefix-suffix/options';
import { makeBanner } from '@/tools/text/ascii-art-banner/logic';
import type { Options as AsciiArtOptions } from '@/tools/text/ascii-art-banner/options';
import { translate as brailleTranslate } from '@/tools/text/braille-translator/logic';
import type { fields as brailleFields } from '@/tools/text/braille-translator/options';
import { convertCase } from '@/tools/text/case-converter/logic';
import type { fields as caseConverterFields } from '@/tools/text/case-converter/options';
import { transform as classicalCiphersTransform } from '@/tools/text/classical-ciphers/logic';
import type { fields as classicalCiphersFields } from '@/tools/text/classical-ciphers/options';
import { findDuplicates } from '@/tools/text/duplicate-word-finder/logic';
import type { fields as duplicateWordFields } from '@/tools/text/duplicate-word-finder/options';
import { transform as emailListTransform } from '@/tools/text/email-list-cleaner/logic';
import type { fields as emailListFields } from '@/tools/text/email-list-cleaner/options';
import { bookFiles, readEpub } from '@/tools/text/epub-to-text/logic';
import type {
  Options as EpubOptions,
  fields as epubFields,
} from '@/tools/text/epub-to-text/options';
import { extract as extractEmails } from '@/tools/text/extract-emails/logic';
import type {
  Options as ExtractEmailsOptions,
  fields as extractEmailsFields,
} from '@/tools/text/extract-emails/options';
import { findAndReplace } from '@/tools/text/find-and-replace/logic';
import type {
  Options as FindReplaceOptions,
  fields as findReplaceFields,
} from '@/tools/text/find-and-replace/options';
import { convertHtml } from '@/tools/text/html-to-markdown/logic';
import type { fields as htmlToMdFields } from '@/tools/text/html-to-markdown/options';
import { joinSplitLines } from '@/tools/text/join-split-lines/logic';
import type {
  Options as JoinSplitOptions,
  fields as joinSplitFields,
} from '@/tools/text/join-split-lines/options';
import { letterFrequency } from '@/tools/text/letter-frequency/logic';
import type { fields as letterFrequencyFields } from '@/tools/text/letter-frequency/options';
import { lineNumbers } from '@/tools/text/line-numbers/logic';
import type {
  Options as LineNumbersOptions,
  fields as lineNumbersFields,
} from '@/tools/text/line-numbers/options';
import {
  formatBlocks,
  generateBlocks,
  measure as measureLorem,
} from '@/tools/text/lorem-ipsum-generator/logic';
import type { Options as LoremOptions } from '@/tools/text/lorem-ipsum-generator/options';
import { combine as combineLetters, mergeLetters } from '@/tools/text/mail-merge/logic';
import type { Options as MailMergeOptions } from '@/tools/text/mail-merge/options';
import { compareMarkdown } from '@/tools/text/markdown-diff/logic';
import type { Options as MarkdownDiffOptions } from '@/tools/text/markdown-diff/options';
import { exportHtml, fileStem } from '@/tools/text/markdown-editor/logic';
import type { Options as MarkdownEditorOptions } from '@/tools/text/markdown-editor/options';
import { formatMarkdown } from '@/tools/text/markdown-formatter/logic';
import type {
  Options as MarkdownFormatterOptions,
  fields as markdownFormatterFields,
} from '@/tools/text/markdown-formatter/options';
import { inspectLinks } from '@/tools/text/markdown-link-extractor/logic';
import type { fields as markdownLinkFields } from '@/tools/text/markdown-link-extractor/options';
import { markdownTable } from '@/tools/text/markdown-table-generator/logic';
import type {
  Options as MarkdownTableOptions,
  fields as markdownTableFields,
} from '@/tools/text/markdown-table-generator/options';
import { convertMarkdown } from '@/tools/text/markdown-to-html/logic';
import type { fields as markdownToHtmlFields } from '@/tools/text/markdown-to-html/options';
import { generateToc } from '@/tools/text/markdown-toc-generator/logic';
import type {
  Options as MarkdownTocOptions,
  fields as markdownTocFields,
} from '@/tools/text/markdown-toc-generator/options';
import { translate as natoTranslate } from '@/tools/text/nato-phonetic-alphabet/logic';
import type { fields as natoFields } from '@/tools/text/nato-phonetic-alphabet/options';
import { checkPalindrome } from '@/tools/text/palindrome-checker/logic';
import type { fields as palindromeFields } from '@/tools/text/palindrome-checker/options';
import { removeDiacritics } from '@/tools/text/remove-diacritics/logic';
import type {
  Options as DiacriticsOptions,
  fields as diacriticsFields,
} from '@/tools/text/remove-diacritics/options';
import { findPhrases } from '@/tools/text/repeated-phrase-finder/logic';
import type { fields as repeatedPhraseFields } from '@/tools/text/repeated-phrase-finder/options';
import { reverseText } from '@/tools/text/reverse-text/logic';
import type { fields as reverseTextFields } from '@/tools/text/reverse-text/options';
import { transform as rot13Transform } from '@/tools/text/rot13/logic';
import type { fields as rot13Fields } from '@/tools/text/rot13/options';
import { generateSlugs } from '@/tools/text/slug-generator/logic';
import type { fields as slugFields } from '@/tools/text/slug-generator/options';
import { convertQuotes } from '@/tools/text/smart-quotes-to-straight/logic';
import type {
  Options as SmartQuotesOptions,
  fields as smartQuotesFields,
} from '@/tools/text/smart-quotes-to-straight/options';
import { analyze as analyzeText } from '@/tools/text/text-analyzer/logic';
import type { fields as textAnalyzerFields } from '@/tools/text/text-analyzer/options';
import { cleanText } from '@/tools/text/text-cleaner/logic';
import type {
  Options as TextCleanerOptions,
  fields as textCleanerFields,
} from '@/tools/text/text-cleaner/options';
import { compareTexts } from '@/tools/text/text-diff/logic';
import type { fields as textDiffFields } from '@/tools/text/text-diff/options';
import { repeatText } from '@/tools/text/text-repeater/logic';
import type {
  Options as TextRepeaterOptions,
  fields as textRepeaterFields,
} from '@/tools/text/text-repeater/options';
import { transliterate } from '@/tools/text/transliterator/logic';
import type { fields as transliteratorFields } from '@/tools/text/transliterator/options';
import {
  buildText,
  passages,
  resultReadout,
  score,
  wordsFor,
} from '@/tools/text/typing-speed-test/logic';
import type { Options as TypingOptions } from '@/tools/text/typing-speed-test/options';
import { inspectNormalization } from '@/tools/text/unicode-normalizer/logic';
import type { fields as unicodeNormalizerFields } from '@/tools/text/unicode-normalizer/options';
import {
  decodeTextFile,
  inspect as inspectWhitespace,
} from '@/tools/text/whitespace-visualizer/logic';
import type { fields as whitespaceFields } from '@/tools/text/whitespace-visualizer/options';
import { wordCounterReadout } from '@/tools/text/word-counter/logic';
import type { fields as wordCounterFields } from '@/tools/text/word-counter/options';
import { wordWrap } from '@/tools/text/word-wrap/logic';
import type {
  Options as WordWrapOptions,
  fields as wordWrapFields,
} from '@/tools/text/word-wrap/options';
import {
  adaptCustom,
  adaptFileConverter,
  adaptInspector,
  adaptTextTransform,
  encodeRemoteFile,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'text/add-prefix-suffix': adaptTextTransform<typeof prefixSuffixFields>(
    (input, options: PrefixSuffixOptions) => {
      const result = addPrefixSuffix(input, options);
      return {
        output: result.output,
        notice: { tone: 'info', text: `Modified ${result.changed} line(s).` },
      };
    },
  ),

  'text/ascii-art-banner': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as AsciiArtOptions;
    const text = typeof input.text === 'string' && input.text.trim() ? input.text : 'Hello, world';
    const err = textLimitError(text, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const banner = await makeBanner(text, options);
    return {
      data: banner,
      textSummary: banner.art,
    };
  }),

  'text/braille-translator': adaptTextTransform<typeof brailleFields>((input, options) =>
    brailleTranslate(input, options),
  ),

  'text/case-converter': adaptTextTransform<typeof caseConverterFields>((input, options) =>
    convertCase(input, options.style),
  ),

  'text/classical-ciphers': adaptTextTransform<typeof classicalCiphersFields>((input, options) =>
    classicalCiphersTransform(input, options),
  ),

  'text/duplicate-word-finder': adaptInspector<typeof duplicateWordFields>(
    async ({ text, file }, options) => findDuplicates(file ? await readText(file) : text, options),
    {
      source: 'both',
    },
  ),

  'text/email-list-cleaner': adaptTextTransform<typeof emailListFields>((input, options) =>
    emailListTransform(input, options),
  ),

  'text/epub-to-text': adaptFileConverter<typeof epubFields>({
    mode: 'each',
    convert: async (file, options: EpubOptions, { signal }) => {
      const book = await readEpub(await readBytes(file), options.format);
      signal.throwIfAborted();
      const mime =
        options.format === 'markdown' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
      return bookFiles(book, options, file.name).map((entry) => ({
        name: entry.name,
        blob: bytesToBlob(new TextEncoder().encode(entry.text), mime),
      }));
    },
  }),

  'text/extract-emails': adaptTextTransform<typeof extractEmailsFields>(
    (input, options: ExtractEmailsOptions) => (input ? extractEmails(input, options) : ''),
    {
      runOnEmpty: true,
    },
  ),

  'text/find-and-replace': adaptTextTransform<typeof findReplaceFields>(
    (input, options: FindReplaceOptions) => {
      if (options.find === '') {
        return { output: input, notice: { tone: 'info', text: 'Enter a search pattern.' } };
      }
      return findAndReplace(input, options);
    },
  ),

  'text/html-to-markdown': adaptTextTransform<typeof htmlToMdFields>((input, options, signal) =>
    convertHtml(input, options, signal),
  ),

  'text/join-split-lines': adaptTextTransform<typeof joinSplitFields>(
    (input, options: JoinSplitOptions) => {
      const result = joinSplitLines(input, options);
      return {
        output: result.output,
        notice: {
          tone: 'info',
          text:
            result.mode === 'join'
              ? `Joined ${result.count} line(s).`
              : `Split into ${result.count} line(s).`,
        },
      };
    },
  ),

  'text/letter-frequency': adaptInspector<typeof letterFrequencyFields>(
    async ({ text, file }, options) => letterFrequency(file ? await readText(file) : text, options),
    {
      source: 'both',
    },
  ),

  'text/line-numbers': adaptTextTransform<typeof lineNumbersFields>(
    (input, options: LineNumbersOptions) => {
      const result = lineNumbers(input, options);
      return {
        output: result.output,
        notice: {
          tone: result.mode === 'unchanged' ? 'warn' : 'info',
          text:
            result.mode === 'add'
              ? `Numbered ${result.count} line(s).`
              : result.mode === 'strip'
                ? `Stripped ${result.count} line number(s).`
                : 'Lines unchanged.',
        },
      };
    },
  ),

  'text/lorem-ipsum-generator': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as LoremOptions;
    const blocks = generateBlocks(options);
    const text = formatBlocks(blocks, options.format);
    const counts = measureLorem(blocks);
    return {
      data: { text, blocks, ...counts },
      textSummary: text,
    };
  }),

  'text/mail-merge': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as MailMergeOptions;
    const rawOpts = input.options ?? {};
    const template = typeof rawOpts.template === 'string' ? rawOpts.template : (input.text ?? '');
    const data = typeof rawOpts.data === 'string' ? rawOpts.data : '';
    const err = textLimitError(template + data, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const result = await mergeLetters(template, data, options);
    const combined = combineLetters(result.letters, options.separator);
    return {
      data: {
        letterCount: result.letters.length,
        placeholders: result.placeholders,
        blanks: result.blanks,
        letters: result.letters,
        combined,
      },
      textSummary: combined,
    };
  }),

  'text/markdown-diff': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as MarkdownDiffOptions;
    const rawOpts = input.options ?? {};
    const original = typeof rawOpts.original === 'string' ? rawOpts.original : (input.text ?? '');
    const changed = typeof rawOpts.changed === 'string' ? rawOpts.changed : '';
    const err = textLimitError(original + changed, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const diff = await compareMarkdown(original, changed, options);
    return {
      data: diff,
      textSummary:
        diff.kind === 'rendered'
          ? diff.result.summary.text
          : (diff.readout.summary?.text ?? 'Markdown comparison complete.'),
    };
  }),

  'text/markdown-editor': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as MarkdownEditorOptions;
    const source = typeof input.text === 'string' ? input.text : '';
    const err = textLimitError(source, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const html = await exportHtml(source, { gfm: options.gfm, breaks: options.breaks }, 'Document');
    const bodyHtml = await renderMarkdown(source, { gfm: options.gfm, breaks: options.breaks });
    const stem = fileStem(source, 'document');
    const outFile = await encodeRemoteFile({
      name: `${stem}.html`,
      blob: bytesToBlob(new TextEncoder().encode(html), 'text/html'),
    });
    return {
      data: { html, bodyHtml, stem },
      outputs: [outFile],
      textSummary: html,
    };
  }),

  'text/markdown-formatter': adaptTextTransform<typeof markdownFormatterFields>(
    async (input, options: MarkdownFormatterOptions) => {
      const result = await formatMarkdown(input, options);
      return result.changed
        ? result.output
        : { output: result.output, notice: { tone: 'info', text: 'Already formatted.' } };
    },
  ),

  'text/markdown-link-extractor': adaptInspector<typeof markdownLinkFields>(
    async ({ text, file }, options) => inspectLinks(file ? await file.text() : text, options),
    {
      source: 'both',
    },
  ),

  'text/markdown-table-generator': adaptTextTransform<typeof markdownTableFields>(
    (input, options: MarkdownTableOptions) => {
      const result = markdownTable(input, options);
      return {
        output: result.output,
        notice: {
          tone: result.padded > 0 ? 'warn' : 'info',
          text:
            result.padded > 0
              ? `Padded ${result.padded} row(s) to ${result.columns} column(s).`
              : `Generated ${result.rows}x${result.columns} Markdown table.`,
        },
      };
    },
  ),

  'text/markdown-to-html': adaptTextTransform<typeof markdownToHtmlFields>(
    (input, options, signal) => convertMarkdown(input, options, signal),
  ),

  'text/markdown-toc-generator': adaptTextTransform<typeof markdownTocFields>(
    async (input, options: MarkdownTocOptions) => {
      const result = await generateToc(input, options);
      return {
        output: result.output,
        notice: { tone: 'info', text: `Listed ${result.listed} heading(s).` },
      };
    },
  ),

  'text/nato-phonetic-alphabet': adaptTextTransform<typeof natoFields>((input, options) =>
    natoTranslate(input, options),
  ),

  'text/palindrome-checker': adaptInspector<typeof palindromeFields>(
    ({ text }, options) => checkPalindrome(text, options),
    { source: 'text' },
  ),

  'text/remove-diacritics': adaptTextTransform<typeof diacriticsFields>(
    (input, options: DiacriticsOptions) => {
      const result = removeDiacritics(input, options);
      return {
        output: result.output,
        notice: {
          tone: result.marks + result.letters > 0 ? 'info' : 'neutral',
          text: `Removed ${result.marks} mark(s), replaced ${result.letters} letter(s).`,
        },
      };
    },
  ),

  'text/repeated-phrase-finder': adaptInspector<typeof repeatedPhraseFields>(
    async ({ text, file }, options) => findPhrases(file ? await readText(file) : text, options),
    {
      source: 'both',
    },
  ),

  'text/reverse-text': adaptTextTransform<typeof reverseTextFields>((input, options) =>
    reverseText(input, options),
  ),

  'text/rot13': adaptTextTransform<typeof rot13Fields>((input, options) =>
    rot13Transform(input, options),
  ),

  'text/slug-generator': adaptTextTransform<typeof slugFields>((input, options) =>
    generateSlugs(input, options),
  ),

  'text/smart-quotes-to-straight': adaptTextTransform<typeof smartQuotesFields>(
    (input, options: SmartQuotesOptions) => {
      const result = convertQuotes(input, options);
      return {
        output: result.output,
        notice: { tone: 'info', text: `Converted ${result.changed} character(s).` },
      };
    },
  ),

  'text/text-analyzer': adaptInspector<typeof textAnalyzerFields>(
    async ({ text, file }, options) => analyzeText(file ? await readText(file) : text, options),
    { source: 'both' },
  ),

  'text/text-cleaner': adaptTextTransform<typeof textCleanerFields>(
    (input, options: TextCleanerOptions) => {
      const result = cleanText(input, options);
      return {
        output: result.output,
        notice: {
          tone: result.linesOut === 0 ? 'warn' : 'info',
          text: `${result.linesIn} -> ${result.linesOut} line(s).`,
        },
      };
    },
  ),

  'text/text-diff': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof textDiffFields
    >;
    const rawOpts = input.options ?? {};
    const original = typeof rawOpts.original === 'string' ? rawOpts.original : (input.text ?? '');
    const changed = typeof rawOpts.changed === 'string' ? rawOpts.changed : '';
    const err = textLimitError(original + changed, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const readout = await compareTexts(original, changed, options);
    return {
      data: { readout },
      textSummary: readout.summary?.text ?? 'Text comparison complete.',
    };
  }),

  'text/text-repeater': adaptTextTransform<typeof textRepeaterFields>(
    (input, options: TextRepeaterOptions) => {
      const result = repeatText(input, options);
      return {
        output: result.output,
        notice: { tone: 'info', text: `Repeated ${result.count} time(s).` },
      };
    },
  ),

  'text/transliterator': adaptTextTransform<typeof transliteratorFields>((input, options) => {
    const result = transliterate(input, options);
    return {
      output: result.output,
      notice: {
        tone: 'info',
        text: `Transliterated ${result.letters} letter(s).`,
      },
    };
  }),

  'text/typing-speed-test': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as TypingOptions;
    const rawOpts = input.options ?? {};
    const list = passages();
    const duration = Number(options.duration) || 60;
    const target =
      typeof rawOpts.target === 'string' && rawOpts.target.trim()
        ? rawOpts.target
        : buildText(list, 0, wordsFor(duration));
    const typed = typeof input.text === 'string' ? input.text : target;
    const elapsedMs = typeof rawOpts.elapsedMs === 'number' ? rawOpts.elapsedMs : duration * 1000;
    const keys = typeof rawOpts.keys === 'number' ? rawOpts.keys : typed.length;
    const mistakes = typeof rawOpts.mistakes === 'number' ? rawOpts.mistakes : 0;
    const result = score({ target, typed, elapsedMs, keys, mistakes });
    const readout = resultReadout(result, []);
    return {
      data: { score: result, readout, target },
      textSummary: readout.summary?.text ?? `${result.netWpm} WPM`,
    };
  }),

  'text/unicode-normalizer': adaptInspector<typeof unicodeNormalizerFields>(
    ({ text }, options) => inspectNormalization(text, options),
    { source: 'text' },
  ),

  'text/whitespace-visualizer': adaptInspector<typeof whitespaceFields>(
    async ({ text, file }, options) =>
      inspectWhitespace(file ? decodeTextFile(await readBytes(file)) : text, options),
    { source: 'both' },
  ),

  'text/word-counter': adaptInspector<typeof wordCounterFields>(
    ({ text }, options) => wordCounterReadout(text, options),
    { source: 'text' },
  ),

  'text/word-wrap': adaptTextTransform<typeof wordWrapFields>((input, options: WordWrapOptions) => {
    const result = wordWrap(input, options);
    return {
      output: result.output,
      notice: {
        tone: result.mode === 'wrap' && result.overflow > 0 ? 'warn' : 'info',
        text:
          result.mode === 'unwrap'
            ? `Unwrapped ${result.joined} line break(s).`
            : `Wrapped ${result.changed} line(s).`,
      },
    };
  }),
};
