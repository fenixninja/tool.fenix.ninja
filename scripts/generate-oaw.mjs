#!/usr/bin/env node
/**
 * Build-time generator for Open Agentic Web (OAW) static artifacts in out/:
 *   - out/schemas/tools/<category>/<slug>.json (852 JSON Schema Draft 2020-12 files)
 *   - out/_md/...                              (via src/oaw/markdown.ts)
 *   - out/openapi.json                         (via src/oaw/openapi.ts)
 *   - out/.well-known/*, agent-manifest.json,
 *     out/networks/toolbox-router.network.json (via src/oaw/manifests.ts)
 *
 * Runs in `pnpm build` after `upload-sourcemaps.mjs` and before `build-offline.mjs`.
 * Uses an in-process TypeScript loader (node:module registerHooks) with zero temp files.
 *
 * Usage: node scripts/generate-oaw.mjs [--dir out] [--quiet]
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');

function installTsLoader() {
  function resolveCandidate(base) {
    for (const candidate of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      path.join(base, 'index.ts'),
      path.join(base, 'index.tsx'),
    ]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
  }

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith('@/')) {
        const target = resolveCandidate(path.join(SRC_DIR, specifier.slice(2)));
        if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
        const parentFile = fileURLToPath(context.parentURL);
        const target = resolveCandidate(path.resolve(path.dirname(parentFile), specifier));
        if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.startsWith('file:') && url.endsWith('.css')) {
        return { format: 'module', source: 'export default {};', shortCircuit: true };
      }
      if (url.startsWith('file:') && /\.(ts|tsx)$/.test(url)) {
        const filePath = fileURLToPath(url);
        const source = readFileSync(filePath, 'utf8');
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
            verbatimModuleSyntax: true,
          },
        });
        return { format: 'module', source: outputText, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

function importSrc(relativePath) {
  return import(pathToFileURL(path.join(SRC_DIR, relativePath)).href);
}

export async function generateOaw({ outDir = path.join(ROOT, 'out'), quiet = false } = {}) {
  installTsLoader();

  const [
    { siteConfig, absoluteUrl },
    { allTools, relatedTools, presetsOf },
    { categories },
    { staticPages },
    { allToolFields },
    { toolId },
    { fieldsToJsonSchema, toolToInputSchema, toolToInvocationSchema },
    { tierOf, shortTierOf, callableChannelsOf, isRemoteCallable, TIER_B_SUPPORTED_IDS },
    { generateMarkdownArtifacts },
    { generateOpenApiArtifacts },
    { generateManifestArtifacts },
  ] = await Promise.all([
    importSrc('site.config.ts'),
    importSrc('site/registry.ts'),
    importSrc('content/categories.ts'),
    importSrc('site/static-pages.ts'),
    importSrc('generated/all-fields.ts'),
    importSrc('lib/tool.ts'),
    importSrc('lib/tool-schema.ts'),
    importSrc('oaw/tiers.ts'),
    importSrc('oaw/markdown.ts'),
    importSrc('oaw/openapi.ts'),
    importSrc('oaw/manifests.ts'),
  ]);

  mkdirSync(outDir, { recursive: true });

  const schemasDir = path.join(outDir, 'schemas', 'tools');
  let schemaCount = 0;
  for (const tool of allTools) {
    const id = toolId(tool);
    const fields = allToolFields[tool.host] ?? {};
    const tier = tierOf(tool);
    const schemaUrl = absoluteUrl(`/schemas/tools/${id}.json`);
    const schema = toolToInvocationSchema(tool, fields, { tier, schemaUrl });
    const targetFile = path.join(schemasDir, tool.category, `${tool.slug}.json`);
    mkdirSync(path.dirname(targetFile), { recursive: true });
    writeFileSync(targetFile, `${JSON.stringify(schema, null, 2)}\n`);
    schemaCount += 1;
  }

  const ctx = {
    rootDir: ROOT,
    outDir,
    siteConfig,
    absoluteUrl,
    categories,
    staticPages,
    allTools,
    allToolFields,
    relatedTools,
    presetsOf,
    tierOf,
    shortTierOf,
    callableChannelsOf,
    isRemoteCallable,
    TIER_B_SUPPORTED_IDS,
    fieldsToJsonSchema,
    toolToInputSchema,
    toolToInvocationSchema,
  };

  const mdResult = await generateMarkdownArtifacts(ctx);
  const openApiResult = await generateOpenApiArtifacts(ctx);
  const manifestResult = await generateManifestArtifacts(ctx);

  if (!quiet) {
    console.log(
      `oaw: ${schemaCount} tool schemas, ${mdResult?.written ?? 0} markdown files, ${openApiResult?.written ?? 0} openapi files, ${manifestResult?.written ?? 0} manifest files written to ${path.relative(ROOT, outDir) || '.'}`,
    );
  }

  return {
    schemas: schemaCount,
    markdown: mdResult?.written ?? 0,
    openapi: openApiResult?.written ?? 0,
    manifests: manifestResult?.written ?? 0,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const args = process.argv.slice(2);
  const dirIndex = args.indexOf('--dir');
  const outDir = path.resolve(
    ROOT,
    dirIndex > -1 && args[dirIndex + 1] ? args[dirIndex + 1] : 'out',
  );
  const quiet = args.includes('--quiet');
  try {
    await generateOaw({ outDir, quiet });
  } catch (error) {
    console.error(`oaw: ${error instanceof Error ? (error.stack ?? error.message) : error}`);
    process.exit(1);
  }
}
