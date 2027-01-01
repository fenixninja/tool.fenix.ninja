import { ToolError } from '@/lib/errors';
import { bytesToBlob, readBytes, readText } from '@/lib/files-basic';
import { resolveLimits, textLimitError } from '@/lib/limits';
import { blankText } from '@/tools/social/blank-character-copier/logic';
import type { fields as blankCharFields } from '@/tools/social/blank-character-copier/options';
import { transform as captionTransform } from '@/tools/social/caption-formatter/logic';
import type { fields as captionFields } from '@/tools/social/caption-formatter/options';
import { inspect as inspectEmailSubject } from '@/tools/social/email-subject-tester/logic';
import type { fields as emailSubjectFields } from '@/tools/social/email-subject-tester/options';
import { renderStyles } from '@/tools/social/fancy-text-generator/logic';
import type { Options as FancyTextOptions } from '@/tools/social/fancy-text-generator/options';
import { convertToPlain } from '@/tools/social/fancy-to-plain-text/logic';
import type { fields as fancyToPlainFields } from '@/tools/social/fancy-to-plain-text/options';
import { formatHashtags } from '@/tools/social/hashtag-formatter/logic';
import type { fields as hashtagFormatFields } from '@/tools/social/hashtag-formatter/options';
import { suggestHashtags } from '@/tools/social/hashtag-suggester/logic';
import type { fields as hashtagSuggestFields } from '@/tools/social/hashtag-suggester/options';
import { inspect as inspectHeadline } from '@/tools/social/headline-analyzer/logic';
import type { fields as headlineFields } from '@/tools/social/headline-analyzer/options';
import { inspect as inspectKeywordDensity } from '@/tools/social/keyword-density-checker/logic';
import type { fields as keywordDensityFields } from '@/tools/social/keyword-density-checker/options';
import { calculate as calculateMetaTags } from '@/tools/social/meta-tag-generator/logic';
import type { fields as metaTagFields } from '@/tools/social/meta-tag-generator/options';
import { buildMatrix, qrToSvg } from '@/tools/social/qr-code-generator/logic';
import type { fields as qrFields } from '@/tools/social/qr-code-generator/options';
import {
  buildRobots,
  describeVerdict,
  readGroups,
  testUrl,
  type GroupDraft,
} from '@/tools/social/robots-txt-generator/logic';
import { decodeFeedBytes, inspect as inspectRssFeed } from '@/tools/social/rss-feed-viewer/logic';
import type { fields as rssFeedFields } from '@/tools/social/rss-feed-viewer/options';
import { calculate as calculateSchemaMarkup } from '@/tools/social/schema-markup-generator/logic';
import type { fields as schemaMarkupFields } from '@/tools/social/schema-markup-generator/options';
import { transform as sitemapTransform } from '@/tools/social/sitemap-xml-generator/logic';
import type { fields as sitemapFields } from '@/tools/social/sitemap-xml-generator/options';
import { inspect as inspectSocialChars } from '@/tools/social/social-character-counter/logic';
import type { fields as socialCharsFields } from '@/tools/social/social-character-counter/options';
import { transform as threadTransform } from '@/tools/social/thread-splitter/logic';
import type { fields as threadSplitterFields } from '@/tools/social/thread-splitter/options';
import { transform as youtubeChaptersTransform } from '@/tools/social/youtube-chapters-formatter/logic';
import type { fields as youtubeChaptersFields } from '@/tools/social/youtube-chapters-formatter/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptGenerator,
  adaptInspector,
  adaptTextTransform,
  adaptVisual,
  encodeRemoteFile,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'social/blank-character-copier': adaptGenerator<typeof blankCharFields>(
    (options) => blankText(options),
    { bulk: false },
  ),

  'social/caption-formatter': adaptTextTransform<typeof captionFields>((input, options) =>
    captionTransform(input, options),
  ),

  'social/email-subject-tester': adaptInspector<typeof emailSubjectFields>(
    ({ text }, options) => inspectEmailSubject(text, options),
    { source: 'text' },
  ),

  'social/fancy-text-generator': adaptCustom((input, { tool, fields }) => {
    const text = typeof input.text === 'string' ? input.text : '';
    if (!text) throw new ToolError('Text input cannot be empty.');
    const err = textLimitError(text, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as FancyTextOptions;
    const results = renderStyles(text, options.group);
    return {
      data: { results },
      textSummary: results.map((r) => `${r.style}: ${r.text}`).join('\n'),
    };
  }),

  'social/fancy-to-plain-text': adaptTextTransform<typeof fancyToPlainFields>((input, options) =>
    convertToPlain(input, options),
  ),

  'social/hashtag-formatter': adaptTextTransform<typeof hashtagFormatFields>((input, options) =>
    formatHashtags(input, options),
  ),

  'social/hashtag-suggester': adaptTextTransform<typeof hashtagSuggestFields>((input, options) =>
    suggestHashtags(input, options),
  ),

  'social/headline-analyzer': adaptInspector<typeof headlineFields>(
    ({ text }, options) => inspectHeadline(text, options),
    { source: 'text' },
  ),

  'social/keyword-density-checker': adaptInspector<typeof keywordDensityFields>(
    async ({ text, file }, options) =>
      file
        ? inspectKeywordDensity(await readText(file), options, file.name)
        : inspectKeywordDensity(text, options),
    { source: 'both' },
  ),

  'social/meta-tag-generator': adaptCalculator<typeof metaTagFields>(calculateMetaTags),

  'social/qr-code-generator': adaptVisual<typeof qrFields>({
    code: (values) => [
      {
        label: 'QR Code SVG',
        text: qrToSvg(buildMatrix(values.text, values.errorCorrection), {
          margin: values.margin,
          dark: values.dark,
          light: values.light,
          pixels: values.size,
        }),
        filename: 'qr-code.svg',
      },
    ],
    exports: (values) => [
      {
        label: 'Download SVG',
        filename: 'qr-code.svg',
        mime: 'image/svg+xml',
        build: () =>
          qrToSvg(buildMatrix(values.text, values.errorCorrection), {
            margin: values.margin,
            dark: values.dark,
            light: values.light,
            pixels: values.size,
          }),
      },
    ],
  }),

  'social/robots-txt-generator': adaptCustom(async (input) => {
    const rawOpts = input.options ?? {};
    const drafts: GroupDraft[] = Array.isArray(rawOpts.groups)
      ? (rawOpts.groups as GroupDraft[]).map((g) => ({
          agents: typeof g?.agents === 'string' ? g.agents : '*',
          allow: typeof g?.allow === 'string' ? g.allow : '',
          disallow: typeof g?.disallow === 'string' ? g.disallow : '',
        }))
      : [
          {
            agents: typeof rawOpts.agents === 'string' ? rawOpts.agents : '*',
            allow: typeof rawOpts.allow === 'string' ? rawOpts.allow : '',
            disallow: typeof rawOpts.disallow === 'string' ? rawOpts.disallow : '/admin/',
          },
        ];
    const sitemaps = typeof rawOpts.sitemaps === 'string' ? rawOpts.sitemaps : '';
    const robotsTxt =
      typeof input.text === 'string' && input.text.trim() && !Array.isArray(rawOpts.groups)
        ? input.text
        : buildRobots(drafts, sitemaps);

    let verdict: unknown;
    if (typeof rawOpts.testUrl === 'string' && rawOpts.testUrl.trim()) {
      const parsed = readGroups(drafts);
      const agent = typeof rawOpts.testAgent === 'string' ? rawOpts.testAgent : '*';
      const v = testUrl(parsed, agent, rawOpts.testUrl);
      verdict = { ...v, description: describeVerdict(v) };
    }

    const file = await encodeRemoteFile({
      name: 'robots.txt',
      blob: bytesToBlob(new TextEncoder().encode(robotsTxt), 'text/plain'),
    });

    return {
      data: {
        robotsTxt,
        ...(verdict !== undefined ? { verdict } : {}),
      },
      outputs: [file],
      textSummary: robotsTxt,
    };
  }),

  'social/rss-feed-viewer': adaptInspector<typeof rssFeedFields>(
    async ({ text, file }, options) =>
      inspectRssFeed(file ? decodeFeedBytes(await readBytes(file)) : text, options),
    { source: 'both' },
  ),

  'social/schema-markup-generator':
    adaptCalculator<typeof schemaMarkupFields>(calculateSchemaMarkup),

  'social/sitemap-xml-generator': adaptTextTransform<typeof sitemapFields>((input, options) =>
    sitemapTransform(input, options),
  ),

  'social/social-character-counter': adaptInspector<typeof socialCharsFields>(
    ({ text }) => inspectSocialChars(text),
    { source: 'text' },
  ),

  'social/thread-splitter': adaptTextTransform<typeof threadSplitterFields>((input, options) =>
    threadTransform(input, options),
  ),

  'social/youtube-chapters-formatter': adaptTextTransform<typeof youtubeChaptersFields>(
    (input, options) => youtubeChaptersTransform(input, options),
  ),
};
