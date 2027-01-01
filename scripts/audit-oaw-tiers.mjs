#!/usr/bin/env node
/**
 * Deterministically classifies every primary tool in src/tools/<category>/<slug>/
 * into Tier A ('isomorphic'), Tier B ('worker-wasm'), or Tier C ('browser-only'),
 * verifies exact totals (380 + 44 + 226 = 650) and per-category counts, checks
 * Tier A for zero DOM/Canvas/Audio/network/@/lib/vendor usage, and verifies
 * src/oaw/tiers.ts agrees 100% with the live source tree.
 *
 * Usage: node scripts/audit-oaw-tiers.mjs [--quiet]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'src');
const TOOLS_DIR = path.join(SRC_DIR, 'tools');

const EXPECTED_CATEGORY_TOTALS = {
  business: { A: 39, B: 2, C: 10 },
  calc: { A: 66, B: 0, C: 7 },
  code: { A: 65, B: 0, C: 4 },
  data: { A: 47, B: 4, C: 6 },
  design: { A: 41, B: 0, C: 13 },
  files: { A: 23, B: 1, C: 6 },
  image: { A: 6, B: 0, C: 61 },
  media: { A: 3, B: 0, C: 63 },
  pdf: { A: 0, B: 36, C: 38 },
  security: { A: 31, B: 1, C: 3 },
  social: { A: 18, B: 0, C: 10 },
  text: { A: 41, B: 0, C: 5 },
};

const IMPORT_RE = /(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
const NETWORK_GLOBALS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'RTCPeerConnection',
  'webkitRTCPeerConnection',
  'WebTransport',
]);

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

function collectRuntimeFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectRuntimeFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.(test|e2e|fixtures)\./.test(entry.name) &&
      !['meta.ts', 'strings.ts', 'options.ts'].includes(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

function resolveToolOrEngineImport(fromFile, specifier) {
  let base;
  if (specifier.startsWith('@/engines/')) {
    base = path.join(SRC_DIR, specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }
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

function findNetworkCalls(filePath, sourceText) {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true);
  const hits = [];

  function visit(node) {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && NETWORK_GLOBALS.has(node.expression.text)) {
        hits.push(`${node.expression.text}()`);
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'sendBeacon' &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'navigator'
      ) {
        hits.push('navigator.sendBeacon()');
      }
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      NETWORK_GLOBALS.has(node.expression.text)
    ) {
      hits.push(`new ${node.expression.text}()`);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return hits;
}

async function main() {
  installTsLoader();
  const quiet = process.argv.includes('--quiet');
  const { BROWSER_ONLY_API, HEAVY_PACKAGES, TIER_B_SUPPORTED_IDS, shortTierOf, tierOf } =
    await import(pathToFileURL(path.join(SRC_DIR, 'oaw', 'tiers.ts')).href);

  const counts = { A: 0, B: 0, C: 0 };
  const byCategory = {};
  const tierMap = new Map();
  const problems = [];

  for (const category of readdirSync(TOOLS_DIR).sort()) {
    const categoryDir = path.join(TOOLS_DIR, category);
    if (!statSync(categoryDir).isDirectory() || category.startsWith('_')) continue;
    byCategory[category] = { A: 0, B: 0, C: 0 };

    for (const slug of readdirSync(categoryDir).sort()) {
      const toolDir = path.join(categoryDir, slug);
      if (!statSync(toolDir).isDirectory()) continue;
      if (!existsSync(path.join(toolDir, 'logic.ts'))) continue;

      const id = `${category}/${slug}`;
      const metaSource = readFileSync(path.join(toolDir, 'meta.ts'), 'utf8');
      const toolTsxSource = readFileSync(path.join(toolDir, 'Tool.tsx'), 'utf8');

      let isC = false;
      let isB = /flags\s*:\s*\{[^}]*\bheavy\s*:\s*true\b/.test(metaSource);

      if (
        /\bVisualShell\b/.test(toolTsxSource) &&
        /\bcanvas\s*=/.test(toolTsxSource) &&
        !/\bexports\s*=/.test(toolTsxSource)
      ) {
        isC = true;
      }

      const queue = collectRuntimeFiles(toolDir);
      const visited = new Set();
      const vendorImports = [];
      const browserApiHits = [];
      const networkHits = [];

      while (queue.length > 0) {
        const filePath = queue.pop();
        if (visited.has(filePath)) continue;
        visited.add(filePath);

        const source = readFileSync(filePath, 'utf8');
        const browserMatch = BROWSER_ONLY_API.exec(source);
        if (browserMatch) {
          isC = true;
          browserApiHits.push(`${path.relative(ROOT, filePath)} (${browserMatch[0]})`);
        }

        if (!filePath.endsWith('Tool.tsx')) {
          for (const hit of findNetworkCalls(filePath, source)) {
            networkHits.push(`${path.relative(ROOT, filePath)} (${hit})`);
          }
        }

        for (const match of source.matchAll(IMPORT_RE)) {
          const specifier = match[1];
          if (specifier.startsWith('@/lib/vendor')) {
            isB = true;
            vendorImports.push(`${path.relative(ROOT, filePath)} -> ${specifier}`);
          } else if (HEAVY_PACKAGES.has(specifier)) {
            isB = true;
          } else if (specifier.startsWith('.') || specifier.startsWith('@/engines/')) {
            const target = resolveToolOrEngineImport(filePath, specifier);
            if (
              target &&
              (target.startsWith(TOOLS_DIR + path.sep) ||
                target.startsWith(path.join(SRC_DIR, 'engines') + path.sep))
            ) {
              queue.push(target);
            }
          }
        }
      }

      const classified = isC ? 'browser-only' : isB ? 'worker-wasm' : 'isomorphic';
      const short = shortTierOf(classified);
      counts[short] += 1;
      byCategory[category][short] += 1;
      tierMap.set(id, classified);

      if (classified === 'isomorphic') {
        if (vendorImports.length > 0) {
          problems.push(`Tier A ${id} imports @/lib/vendor: ${vendorImports.join(', ')}`);
        }
        if (browserApiHits.length > 0) {
          problems.push(`Tier A ${id} uses browser-only API: ${browserApiHits.join(', ')}`);
        }
        if (networkHits.length > 0) {
          problems.push(`Tier A ${id} invokes network API: ${networkHits.join(', ')}`);
        }
      }

      const declared = tierOf(id);
      if (declared !== classified) {
        problems.push(
          `src/oaw/tiers.ts mismatch for ${id}: tierOf()=${declared}, classified=${classified}`,
        );
      }
    }
  }

  const total = counts.A + counts.B + counts.C;
  if (counts.A !== 380 || counts.B !== 44 || counts.C !== 226 || total !== 650) {
    problems.push(
      `Expected 380 A + 44 B + 226 C = 650, got ${counts.A} A + ${counts.B} B + ${counts.C} C = ${total}`,
    );
  }

  for (const [category, expected] of Object.entries(EXPECTED_CATEGORY_TOTALS)) {
    const actual = byCategory[category];
    if (!actual || actual.A !== expected.A || actual.B !== expected.B || actual.C !== expected.C) {
      problems.push(
        `Category ${category} expected ${expected.A}A/${expected.B}B/${expected.C}C, got ${JSON.stringify(actual)}`,
      );
    }
  }

  for (const id of TIER_B_SUPPORTED_IDS) {
    if (tierMap.get(id) !== 'worker-wasm') {
      problems.push(`TIER_B_SUPPORTED_IDS entry ${id} is not Tier B (${tierMap.get(id)})`);
    }
  }

  if (problems.length > 0) {
    console.error(`audit-oaw-tiers failed with ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  if (!quiet) {
    console.log(
      `audit-oaw-tiers: ${counts.A} Tier A (isomorphic) + ${counts.B} Tier B (worker-wasm, ${TIER_B_SUPPORTED_IDS.size} Node-supported) + ${counts.C} Tier C (browser-only) = ${total} primary tools verified.`,
    );
  }
}

await main();
