import { loadParseCssColor } from '@/engines/css-color';
import { cssCustomProperties, designTokens, scssVariables } from '@/engines/css-length';
import { ToolError } from '@/lib/errors';
import type { FieldValues } from '@/lib/fields';
import { readText } from '@/lib/files-basic';
import { admitFiles, resolveLimits } from '@/lib/limits';
import {
  buildCss as borderRadiusCss,
  buildLonghand as borderRadiusLonghand,
} from '@/tools/design/border-radius-generator/logic';
import type { fields as borderRadiusFields } from '@/tools/design/border-radius-generator/options';
import {
  buildCss as boxShadowCss,
  shadowValue as boxShadowValue,
} from '@/tools/design/box-shadow-generator/logic';
import type { fields as boxShadowFields } from '@/tools/design/box-shadow-generator/options';
import { colorReadout } from '@/tools/design/color-converter/logic';
import type { fields as colorConverterFields } from '@/tools/design/color-converter/options';
import { inspect as inspectColorGamut } from '@/tools/design/color-gamut-checker/logic';
import type { fields as gamutFields } from '@/tools/design/color-gamut-checker/options';
import { mixReadout } from '@/tools/design/color-mixer/logic';
import type { fields as colorMixerFields } from '@/tools/design/color-mixer/options';
import { calculate as temperatureCalculate } from '@/tools/design/color-temperature-converter/logic';
import { contrastReadout, inputsNeedFullParser } from '@/tools/design/contrast-checker/logic';
import type { fields as contrastFields } from '@/tools/design/contrast-checker/options';
import {
  buildCss as cssBlobCss,
  radiusValue as cssBlobRadiusValue,
} from '@/tools/design/css-blob-generator/logic';
import type { fields as cssBlobFields } from '@/tools/design/css-blob-generator/options';
import { buildCss as cssButtonCss } from '@/tools/design/css-button-generator/logic';
import type { fields as cssButtonFields } from '@/tools/design/css-button-generator/options';
import { clampReadout } from '@/tools/design/css-clamp-generator/logic';
import { solveColor } from '@/tools/design/css-filter-from-color/logic';
import { filterReadout } from '@/tools/design/css-filter-from-color/readout';
import type { Options as CssFilterOptions } from '@/tools/design/css-filter-from-color/options';
import {
  buildCss as cssGradientCss,
  buildGradient,
} from '@/tools/design/css-gradient-generator/logic';
import type { fields as cssGradientFields } from '@/tools/design/css-gradient-generator/options';
import {
  buildCss as cssGridCss,
  buildHtml as cssGridHtml,
  readGrid,
} from '@/tools/design/css-grid-generator/logic';
import type { Options as CssGridOptions } from '@/tools/design/css-grid-generator/options';
import { buildCss as cssKeyframesCss } from '@/tools/design/css-keyframes-generator/logic';
import type { Options as CssKeyframesOptions } from '@/tools/design/css-keyframes-generator/options';
import {
  buildCss as cssLoaderCss,
  buildHtml as cssLoaderHtml,
} from '@/tools/design/css-loader-generator/logic';
import type { fields as cssLoaderFields } from '@/tools/design/css-loader-generator/options';
import {
  buildCss as cssNoiseCss,
  dataUri as cssNoiseDataUri,
  noiseSvg,
} from '@/tools/design/css-noise-generator/logic';
import type { fields as cssNoiseFields } from '@/tools/design/css-noise-generator/options';
import {
  backgroundImage as cssPatternImage,
  buildCss as cssPatternCss,
} from '@/tools/design/css-pattern-generator/logic';
import type { fields as cssPatternFields } from '@/tools/design/css-pattern-generator/options';
import { buildCss as cssTriangleCss } from '@/tools/design/css-triangle-generator/logic';
import type { fields as cssTriangleFields } from '@/tools/design/css-triangle-generator/options';
import {
  KEYWORDS as BEZIER_KEYWORDS,
  parseTimingFunction,
  snippets as bezierSnippets,
} from '@/tools/design/cubic-bezier-editor/logic';
import {
  darkPaletteFor,
  paletteNeedsFullParser,
  toCss as darkToCss,
  toCssAttribute as darkToCssAttribute,
  toJson as darkToJson,
} from '@/tools/design/dark-mode-palette-generator/logic';
import type { Options as DarkModeOptions } from '@/tools/design/dark-mode-palette-generator/options';
import {
  borderCss as dashedBorderCss,
  borderSvgFile as dashedBorderSvg,
} from '@/tools/design/dashed-border-generator/logic';
import type { fields as dashedBorderFields } from '@/tools/design/dashed-border-generator/options';
import {
  buildCss as flexboxCss,
  buildHtml as flexboxHtml,
} from '@/tools/design/flexbox-playground/logic';
import type { Options as FlexboxOptions } from '@/tools/design/flexbox-playground/options';
import { buildCss as glassmorphismCss } from '@/tools/design/glassmorphism-generator/logic';
import type { fields as glassmorphismFields } from '@/tools/design/glassmorphism-generator/options';
import { goldenReadout } from '@/tools/design/golden-ratio-calculator/logic';
import {
  buildCss as gradientTextCss,
  gradientValue as gradientTextValue,
} from '@/tools/design/gradient-text-generator/logic';
import type { fields as gradientTextFields } from '@/tools/design/gradient-text-generator/options';
import { snapReadout } from '@/tools/design/grid-snap-calculator/logic';
import { buildCss as neoBrutalismCss } from '@/tools/design/neo-brutalism-generator/logic';
import type { fields as neoBrutalismFields } from '@/tools/design/neo-brutalism-generator/options';
import {
  buildCss as neumorphismCss,
  shadowValue as neumorphismShadowValue,
} from '@/tools/design/neumorphism-generator/logic';
import type { fields as neumorphismFields } from '@/tools/design/neumorphism-generator/options';
import {
  buildPalette,
  toCss as paletteToCss,
  toJson as paletteToJson,
  toTailwind as paletteToTailwind,
} from '@/tools/design/palette-generator/logic';
import type { fields as paletteFields } from '@/tools/design/palette-generator/options';
import { convertReadout as pxRemEmReadout } from '@/tools/design/px-rem-em-converter/logic';
import { generateColor } from '@/tools/design/random-color-generator/logic';
import type { fields as randomColorFields } from '@/tools/design/random-color-generator/options';
import { buildCss as scrollbarCss } from '@/tools/design/scrollbar-styler/logic';
import type { fields as scrollbarFields } from '@/tools/design/scrollbar-styler/options';
import { buildSpacingScale } from '@/tools/design/spacing-scale-generator/logic';
import type { fields as spacingFields } from '@/tools/design/spacing-scale-generator/options';
import {
  analyzeInWorker as analyzeSvgInWorker,
  reportFromOutcome as svgReportFromOutcome,
  reportReadout as svgReportReadout,
} from '@/tools/design/svg-inspector/logic';
import {
  optimizeInWorker as optimizeSvgInWorker,
  resultFromOutcome as svgOptResultFromOutcome,
  savingsNotice as svgOptSavingsNotice,
} from '@/tools/design/svg-optimizer/logic';
import type { fields as svgOptimizerFields } from '@/tools/design/svg-optimizer/options';
import {
  analyzePath,
  buildSvgMarkup,
  formatPath,
  parseSvgPath as parsePath,
  PRESETS as SVG_PATH_PRESETS,
} from '@/tools/design/svg-path-editor/logic';
import type { fields as svgPathFields } from '@/tools/design/svg-path-editor/options';
import { buildSprite, type IconFile } from '@/tools/design/svg-sprite-builder/logic';
import type { Options as SvgSpriteOptions } from '@/tools/design/svg-sprite-builder/options';
import { svgToComponent } from '@/tools/design/svg-to-react-component/logic';
import type { fields as svgToReactFields } from '@/tools/design/svg-to-react-component/options';
import {
  buildCss as textShadowCss,
  shadowValue as textShadowValue,
} from '@/tools/design/text-shadow-generator/logic';
import type { fields as textShadowFields } from '@/tools/design/text-shadow-generator/options';
import { buildTypeScale } from '@/tools/design/type-scale-generator/logic';
import type { fields as typeScaleFields } from '@/tools/design/type-scale-generator/options';
import { viewportReadout } from '@/tools/design/viewport-unit-calculator/logic';
import type { fields as viewportUnitFields } from '@/tools/design/viewport-unit-calculator/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptGenerator,
  adaptInspector,
  adaptTextTransform,
  adaptVisual,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'design/border-radius-generator': adaptVisual<typeof borderRadiusFields>({
    code: (values) => [
      { label: 'CSS', text: borderRadiusCss(values), filename: 'border-radius.css' },
      { label: 'Longhand', text: borderRadiusLonghand(values) },
    ],
  }),

  'design/box-shadow-generator': adaptVisual<typeof boxShadowFields>({
    code: (values) => [
      { label: 'CSS', text: boxShadowCss(values), filename: 'box-shadow.css' },
      { label: 'Value', text: boxShadowValue(values) },
    ],
  }),

  'design/color-converter': adaptCalculator<typeof colorConverterFields>((values) =>
    colorReadout(values.color),
  ),

  'design/color-gamut-checker': adaptInspector<typeof gamutFields>(
    ({ text }, options) => inspectColorGamut(text, options),
    { source: 'text' },
  ),

  'design/color-mixer': adaptCalculator<typeof colorMixerFields>((values) => mixReadout(values)),

  'design/color-temperature-converter': adaptCalculator(temperatureCalculate),

  'design/contrast-checker': adaptCalculator<typeof contrastFields>(async (values) => {
    const parser = inputsNeedFullParser(values) ? await loadParseCssColor() : undefined;
    return contrastReadout(values, parser);
  }),

  'design/css-blob-generator': adaptVisual<typeof cssBlobFields>({
    code: (values) => [
      { label: 'CSS', text: cssBlobCss(values), filename: 'blob.css' },
      { label: 'border-radius', text: cssBlobRadiusValue(values) },
    ],
  }),

  'design/css-button-generator': adaptVisual<typeof cssButtonFields>({
    code: (values) => [{ label: 'CSS', text: cssButtonCss(values), filename: 'button.css' }],
  }),

  'design/css-clamp-generator': adaptCalculator(clampReadout),

  'design/css-filter-from-color': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as CssFilterOptions;
    const found = solveColor(options.color, options.attempt);
    const readout = filterReadout(found, options.fromAnyColor);
    return {
      data: { found, readout },
      textSummary: readout.summary?.text ?? found.target,
    };
  }),

  'design/css-gradient-generator': adaptVisual<typeof cssGradientFields>({
    code: (values) => [
      { label: 'CSS', text: cssGradientCss(values), filename: 'gradient.css' },
      { label: 'Gradient value', text: buildGradient(values) },
    ],
  }),

  'design/css-grid-generator': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as CssGridOptions;
    const grid = readGrid(options);
    const css = cssGridCss(grid, options);
    const html = cssGridHtml(grid, options.selector);
    return {
      data: { css, html, grid },
      textSummary: css,
    };
  }),

  'design/css-keyframes-generator': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as CssKeyframesOptions;
    const css = cssKeyframesCss(options);
    return {
      data: { css },
      textSummary: css,
    };
  }),

  'design/css-loader-generator': adaptVisual<typeof cssLoaderFields>({
    code: (values) => [
      { label: 'HTML', text: cssLoaderHtml(values, 'Loading'), filename: 'loader.html' },
      { label: 'CSS', text: cssLoaderCss(values), filename: 'loader.css' },
    ],
  }),

  'design/css-noise-generator': adaptVisual<typeof cssNoiseFields>({
    code: (values) => [
      { label: 'CSS', text: cssNoiseCss(values), filename: 'grain.css' },
      { label: 'Data URI', text: cssNoiseDataUri(values) },
    ],
    exports: (values) => [
      {
        label: 'Download SVG',
        filename: 'grain.svg',
        mime: 'image/svg+xml',
        build: () => noiseSvg(values),
      },
    ],
  }),

  'design/css-pattern-generator': adaptVisual<typeof cssPatternFields>({
    code: (values) => [
      { label: 'CSS', text: cssPatternCss(values), filename: 'pattern.css' },
      { label: 'background-image', text: cssPatternImage(values) },
    ],
  }),

  'design/css-triangle-generator': adaptVisual<typeof cssTriangleFields>({
    code: (values) => [
      {
        label: 'CSS',
        text: cssTriangleCss(values),
        filename: values.make === 'tooltip' ? 'tooltip.css' : 'triangle.css',
      },
    ],
  }),

  'design/cubic-bezier-editor': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as Record<string, unknown>;
    const rawOpts = input.options ?? {};
    const curve =
      typeof input.text === 'string' && input.text.trim()
        ? parseTimingFunction(input.text)
        : typeof rawOpts.x1 === 'number' &&
            typeof rawOpts.y1 === 'number' &&
            typeof rawOpts.x2 === 'number' &&
            typeof rawOpts.y2 === 'number'
          ? { x1: rawOpts.x1, y1: rawOpts.y1, x2: rawOpts.x2, y2: rawOpts.y2 }
          : BEZIER_KEYWORDS.ease!;
    const durationMs = typeof options.duration === 'number' ? options.duration : 300;
    const out = bezierSnippets(curve, durationMs);
    return {
      data: { curve, durationMs, snippets: out },
      textSummary: out.transition,
    };
  }),

  'design/dark-mode-palette-generator': adaptCustom(async (input, { tool, fields }) => {
    const values = resolveOptions(fields, tool, input.options) as DarkModeOptions;
    const parser = paletteNeedsFullParser(values) ? await loadParseCssColor() : undefined;
    const palette = darkPaletteFor(values, parser);
    const snippets = [
      { label: 'CSS (prefers-color-scheme)', text: darkToCss(palette), filename: 'theme.css' },
      { label: 'CSS ([data-theme])', text: darkToCssAttribute(palette), filename: 'theme.css' },
      { label: 'Design tokens (JSON)', text: darkToJson(palette), filename: 'tokens.json' },
    ];
    return {
      data: { palette, snippets },
      textSummary: snippets[0]?.text,
    };
  }),

  'design/dashed-border-generator': adaptVisual<typeof dashedBorderFields>({
    code: (values) => [
      { label: 'CSS', text: dashedBorderCss(values), filename: 'dashed-border.css' },
      { label: 'SVG', text: dashedBorderSvg(values), filename: 'dashed-border.svg' },
    ],
    exports: (values) => [
      {
        label: 'Download SVG',
        filename: 'dashed-border.svg',
        mime: 'image/svg+xml',
        build: () => dashedBorderSvg(values),
      },
    ],
  }),

  'design/flexbox-playground': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FlexboxOptions;
    const css = flexboxCss(options);
    const html = flexboxHtml(options.count);
    return {
      data: { css, html },
      textSummary: css,
    };
  }),

  'design/glassmorphism-generator': adaptVisual<typeof glassmorphismFields>({
    code: (values) => [{ label: 'CSS', text: glassmorphismCss(values), filename: 'glass.css' }],
  }),

  'design/golden-ratio-calculator': adaptCalculator(goldenReadout),

  'design/gradient-text-generator': adaptVisual<typeof gradientTextFields>({
    code: (values) => [
      { label: 'CSS', text: gradientTextCss(values), filename: 'gradient-text.css' },
      { label: 'Gradient value', text: gradientTextValue(values) },
    ],
  }),

  'design/grid-snap-calculator': adaptCalculator(snapReadout),

  'design/neo-brutalism-generator': adaptVisual<typeof neoBrutalismFields>({
    code: (values) => [
      { label: 'CSS', text: neoBrutalismCss(values), filename: 'neo-brutalism.css' },
    ],
  }),

  'design/neumorphism-generator': adaptVisual<typeof neumorphismFields>({
    code: (values) => [
      { label: 'CSS', text: neumorphismCss(values), filename: 'neumorphism.css' },
      { label: 'box-shadow', text: neumorphismShadowValue(values) },
    ],
  }),

  'design/palette-generator': adaptVisual<typeof paletteFields>({
    code: (values) => {
      const palette = buildPalette(values);
      return [
        { label: 'CSS', text: paletteToCss(palette), filename: 'palette.css' },
        { label: 'Tailwind', text: paletteToTailwind(palette), filename: 'palette-theme.css' },
        { label: 'JSON', text: paletteToJson(palette), filename: 'palette.json' },
      ];
    },
  }),

  'design/px-rem-em-converter': adaptCalculator(pxRemEmReadout),

  'design/random-color-generator': adaptGenerator<typeof randomColorFields>(
    (options) => generateColor(options),
    { bulk: { default: 1, max: 100 } },
  ),

  'design/scrollbar-styler': adaptVisual<typeof scrollbarFields>({
    code: (values) => [{ label: 'CSS', text: scrollbarCss(values), filename: 'scrollbar.css' }],
  }),

  'design/spacing-scale-generator': adaptVisual<typeof spacingFields>({
    code: (values) => {
      const steps = buildSpacingScale(values);
      return [
        { label: 'CSS variables', text: cssCustomProperties(steps), filename: 'spacing.css' },
        { label: 'SCSS variables', text: scssVariables(steps), filename: 'spacing.scss' },
        { label: 'JSON tokens', text: designTokens(steps), filename: 'spacing.json' },
      ];
    },
  }),

  'design/svg-inspector': adaptInspector(
    async ({ text, file }, _options, { signal }) => {
      const content = file ? await readText(file) : text;
      signal.throwIfAborted();
      const report = svgReportFromOutcome(await analyzeSvgInWorker(content));
      return svgReportReadout(report);
    },
    { source: 'both' },
  ),

  'design/svg-optimizer': adaptTextTransform<typeof svgOptimizerFields>(
    async (input, options) => {
      if (input.trim() === '') return '';
      const result = svgOptResultFromOutcome(await optimizeSvgInWorker(input, options));
      return {
        output: result.output,
        notice: svgOptSavingsNotice(result),
      };
    },
    { runOnEmpty: true },
  ),

  'design/svg-path-editor': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof svgPathFields
    >;
    const d =
      typeof input.text === 'string' && input.text.trim()
        ? input.text.trim()
        : (SVG_PATH_PRESETS[0]?.d ?? 'M 0 0 L 10 10');
    const parsed = parsePath(d);
    if (parsed.errors.length > 0 && parsed.commands.length === 0) {
      throw new ToolError(parsed.errors[0] ?? 'Invalid SVG path data.');
    }
    const analysis = analyzePath(parsed.commands);
    const formattedD = formatPath(parsed.commands, {
      precision: Number(options.precision),
      minify: options.minify,
    });
    const svg = buildSvgMarkup(formattedD, analysis.bounds, options.fillMode);
    return {
      data: {
        d: formattedD,
        svg,
        bounds: analysis.bounds,
        subpaths: analysis.subpaths,
        length: analysis.length,
        commandCount: parsed.commands.length,
        errors: parsed.errors,
      },
      textSummary: svg,
    };
  }),

  'design/svg-sprite-builder': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as SvgSpriteOptions;
    const rawOpts = input.options ?? {};
    const files = extractRemoteFiles(input);
    let iconFiles: IconFile[] = [];
    if (files.length > 0) {
      const admitted = admitFiles(files, resolveLimits(tool.limits, tool.accepts));
      if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');
      iconFiles = await Promise.all(
        admitted.accepted.map(async (file) => ({ name: file.name, text: await readText(file) })),
      );
    } else if (Array.isArray(rawOpts.icons)) {
      iconFiles = (rawOpts.icons as Array<{ name?: string; text?: string }>)
        .filter((item) => typeof item?.text === 'string')
        .map((item, idx) => ({
          name: typeof item.name === 'string' ? item.name : `icon-${idx + 1}.svg`,
          text: String(item.text),
        }));
    } else if (typeof input.text === 'string' && input.text.trim()) {
      iconFiles = [{ name: 'icon.svg', text: input.text }];
    }
    if (iconFiles.length === 0) {
      throw new ToolError('Provide SVG "files", "text", or "options.icons" to build a sprite.');
    }
    const sprite = await buildSprite(iconFiles, options);
    return {
      data: sprite,
      textSummary: sprite.sprite,
    };
  }),

  'design/svg-to-react-component': adaptTextTransform<typeof svgToReactFields>((input, options) => {
    const result = svgToComponent(input, options);
    return {
      output: result.output,
      notice: {
        tone: 'info',
        text: `Converted ${result.elements} element(s), dropped ${result.dropped}.`,
      },
    };
  }),

  'design/text-shadow-generator': adaptVisual<typeof textShadowFields>({
    code: (values) => [
      { label: 'CSS', text: textShadowCss(values), filename: 'text-shadow.css' },
      { label: 'text-shadow', text: textShadowValue(values) },
    ],
  }),

  'design/type-scale-generator': adaptVisual<typeof typeScaleFields>({
    code: (values) => {
      const steps = buildTypeScale(values);
      return [
        { label: 'CSS variables', text: cssCustomProperties(steps), filename: 'type-scale.css' },
        { label: 'SCSS variables', text: scssVariables(steps), filename: 'type-scale.scss' },
        { label: 'JSON tokens', text: designTokens(steps), filename: 'type-scale.json' },
      ];
    },
  }),

  'design/viewport-unit-calculator': adaptCalculator<typeof viewportUnitFields>(viewportReadout),
};
