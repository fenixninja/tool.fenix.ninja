#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DB_PATH = path.join(ROOT, 'data/prompt-styles/styles.json');
const OUT_DIR = path.join(ROOT, 'public/previews/prompt-styles');
const DEFAULT_ARTIFACT_DIR =
  '/home/fenix/.gemini/antigravity/brain/303f2bf6-863a-48fc-8cf6-170192f842e0';

function parseArgs(argv) {
  const args = {
    listMissing: false,
    sync: false,
    json: false,
    limit: 10,
    artifactDir: process.env.PREVIEW_ARTIFACT_DIR || DEFAULT_ARTIFACT_DIR,
  };
  for (const token of argv) {
    if (token === '--list-missing') args.listMissing = true;
    else if (token === '--sync') args.sync = true;
    else if (token === '--json') args.json = true;
    else if (token.startsWith('--limit=')) {
      const parsed = Number.parseInt(token.slice('--limit='.length), 10);
      if (Number.isFinite(parsed) && parsed > 0) args.limit = parsed;
    } else if (token.startsWith('--artifact-dir=')) {
      args.artifactDir = token.slice('--artifact-dir='.length);
    }
  }
  return args;
}

function loadDatabase() {
  return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
}

function getMissingPrompts(db) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const existing = new Set(fs.readdirSync(OUT_DIR).filter((f) => f.endsWith('.png')));
  const categoryById = new Map(db.categories.map((c) => [c.id, c]));

  const sortedPrompts = [...db.prompts].sort((a, b) => {
    const catA = categoryById.get(a.categoryId)?.order ?? 999;
    const catB = categoryById.get(b.categoryId)?.order ?? 999;
    return catA !== catB ? catA - catB : a.order - b.order;
  });

  const missing = sortedPrompts.filter((p) => !existing.has(p.previewFilename));
  return { total: db.prompts.length, existingCount: existing.size, missing };
}

function syncFromArtifacts(db, artifactDir) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const { missing } = getMissingPrompts(db);
  if (!fs.existsSync(artifactDir)) {
    return { converted: [], remaining: missing.length };
  }

  const files = fs.readdirSync(artifactDir).sort();
  const pairs = [];
  for (const prompt of missing) {
    const prefix = `${prompt.id.replaceAll('-', '_')}_`;
    const matches = files.filter((f) => f.startsWith(prefix) && f.endsWith('.jpg'));
    if (matches.length === 0) continue;
    const src = path.join(artifactDir, matches[matches.length - 1]);
    const dst = path.join(OUT_DIR, prompt.previewFilename);
    pairs.push([src, dst, prompt.previewFilename]);
  }

  if (pairs.length > 0) {
    const pyScript = `
import json, sys
from PIL import Image, ImageOps
pairs = json.loads(sys.argv[1])
for src, dst, _ in pairs:
    im = Image.open(src).convert("RGB")
    im = ImageOps.fit(im, (480, 300), Image.Resampling.LANCZOS)
    im.save(dst, "PNG", optimize=True)
`;
    execFileSync('python3', ['-c', pyScript, JSON.stringify(pairs)], { stdio: 'inherit' });
  }

  const after = getMissingPrompts(db);
  return {
    converted: pairs.map((p) => p[2]),
    total: after.total,
    existingCount: after.existingCount,
    remaining: after.missing.length,
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const db = loadDatabase();

  if (args.sync) {
    const result = syncFromArtifacts(db, args.artifactDir);
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Converted ${result.converted.length} preview(s). Total: ${result.existingCount}/${result.total} (${result.remaining} remaining).`,
      );
    }
    return;
  }

  const { total, existingCount, missing } = getMissingPrompts(db);
  const batch = missing.slice(0, args.limit).map((p) => ({
    id: p.id,
    categoryId: p.categoryId,
    order: p.order,
    title: p.title,
    aspect: p.aspect,
    prompt: p.prompt,
    previewFilename: p.previewFilename,
  }));

  if (args.json || args.listMissing) {
    console.log(
      JSON.stringify(
        {
          total,
          existingCount,
          remainingCount: missing.length,
          batchCount: batch.length,
          batch,
        },
        null,
        2,
      ),
    );
  }
}

main();
