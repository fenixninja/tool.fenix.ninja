import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildProviderRequest,
  detectProviderConfig,
  normalizeClause,
  parsePreviewArgs,
  resolvePreviewJobs,
  runPreviewGeneration,
} from './generate-style-previews.mjs';

const ROOT = process.cwd();
const STYLES_PATH = path.join(ROOT, 'data', 'prompt-styles', 'styles.json');

function loadRealDatabase() {
  return JSON.parse(readFileSync(STYLES_PATH, 'utf8'));
}

function createBufferStream() {
  let content = '';
  return {
    stream: {
      write(chunk) {
        content += String(chunk);
        return true;
      },
    },
    read() {
      return content;
    },
  };
}

const tempDirs = [];

function createTempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), 'prompt-styles-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('parsePreviewArgs', () => {
  it('parses all supported flags and defaults cleanly', () => {
    expect(parsePreviewArgs([])).toEqual({
      dryRun: false,
      validate: false,
      only: null,
      outDir: null,
      baseSubject: null,
      force: false,
      json: false,
      help: false,
    });

    expect(
      parsePreviewArgs([
        '--validate',
        '--only',
        'cat01-01-oil-impasto,cat02-01-natural-window-daylight',
        '--only=cat01-01-oil-impasto,cat07-05-clean-artifact-free-guard',
        '--out-dir=/tmp/previews',
        '--base-subject',
        '  A brass compass , ',
        '--force',
        '--json',
      ]),
    ).toEqual({
      dryRun: true,
      validate: true,
      only: [
        'cat01-01-oil-impasto',
        'cat02-01-natural-window-daylight',
        'cat07-05-clean-artifact-free-guard',
      ],
      outDir: '/tmp/previews',
      baseSubject: 'A brass compass',
      force: true,
      json: true,
      help: false,
    });

    expect(parsePreviewArgs(['-h']).help).toBe(true);
  });

  it('rejects unknown flags, missing flag values, empty values, and positional args', () => {
    for (const badArgs of [
      ['--unknown-flag'],
      ['positional'],
      ['--only'],
      ['--only='],
      ['--out-dir'],
      ['--out-dir=   '],
      ['--base-subject'],
      ['--base-subject=  ,  '],
    ]) {
      expect(() => parsePreviewArgs(badArgs), JSON.stringify(badArgs)).toThrow();
    }
  });
});

describe('detectProviderConfig', () => {
  it('treats whitespace-only credentials as absent and returns unconfigured when none set', () => {
    const config = detectProviderConfig({
      OPENAI_API_KEY: '   ',
      GEMINI_API_KEY: '\t\n',
      GOOGLE_API_KEY: ' ',
      STABILITY_API_KEY: '',
      IMAGE_GEN_API_KEY: '   ',
    });

    expect(config.provider).toBeNull();
    expect(config.configured).toBe(false);
    expect(config.apiKey).toBeNull();
    expect(config.concurrency).toBe(2);
    expect(config.delayMs).toBe(250);
    expect(config.maxRetries).toBe(3);
    expect(config.skipExisting).toBe(true);
  });

  it('auto-detects supported providers and honors explicit IMAGE_PROVIDER', () => {
    const openai = detectProviderConfig({ OPENAI_API_KEY: ' sk-test ' });
    expect(openai.provider).toBe('openai');
    expect(openai.configured).toBe(true);
    expect(openai.apiKey).toBe('sk-test');
    expect(openai.model).toBe('gpt-image-1');

    const gemini = detectProviderConfig({ GOOGLE_API_KEY: ' g-key ' });
    expect(gemini.provider).toBe('gemini');
    expect(gemini.configured).toBe(true);
    expect(gemini.apiKey).toBe('g-key');

    const stability = detectProviderConfig({
      OPENAI_API_KEY: 'sk-ignored',
      IMAGE_PROVIDER: 'stability',
      STABILITY_API_KEY: 'stab-key',
    });
    expect(stability.provider).toBe('stability');
    expect(stability.configured).toBe(true);

    const custom = detectProviderConfig({
      IMAGE_PROVIDER: 'custom',
      IMAGE_GEN_ENDPOINT: 'https://example.invalid/v1/images/',
      IMAGE_GEN_API_KEY: 'custom-key',
      IMAGE_GEN_MODEL: 'custom-flux',
    });
    expect(custom.provider).toBe('custom');
    expect(custom.configured).toBe(true);
    expect(custom.endpoint).toBe('https://example.invalid/v1/images');
    expect(custom.model).toBe('custom-flux');
  });

  it('throws on unknown IMAGE_PROVIDER, custom missing endpoint, invalid URL, and invalid bounds', () => {
    expect(() => detectProviderConfig({ IMAGE_PROVIDER: 'midjourney' })).toThrow(
      /Invalid IMAGE_PROVIDER/,
    );
    expect(() =>
      detectProviderConfig({ IMAGE_PROVIDER: 'custom', IMAGE_GEN_API_KEY: 'k' }),
    ).toThrow(/IMAGE_GEN_ENDPOINT is required/);
    expect(() =>
      detectProviderConfig({
        IMAGE_PROVIDER: 'custom',
        IMAGE_GEN_ENDPOINT: 'ftp://bad.invalid',
      }),
    ).toThrow(/protocol must be http or https/);

    for (const invalidEnv of [
      { IMAGE_PREVIEW_CONCURRENCY: '0' },
      { IMAGE_PREVIEW_CONCURRENCY: '9' },
      { IMAGE_PREVIEW_CONCURRENCY: 'abc' },
      { IMAGE_PREVIEW_DELAY_MS: '-1' },
      { IMAGE_PREVIEW_MAX_RETRIES: '11' },
      { IMAGE_PREVIEW_SIZE: '1024' },
      { IMAGE_PREVIEW_SIZE: '0x1024' },
      { IMAGE_PREVIEW_SKIP_EXISTING: 'maybe' },
    ]) {
      expect(() => detectProviderConfig(invalidEnv), JSON.stringify(invalidEnv)).toThrow();
    }
  });
});

describe('resolvePreviewJobs', () => {
  const database = loadRealDatabase();

  it('resolves all 80 jobs from styles.json against shared baseSubject with contained 1:1 paths', () => {
    const outDir = createTempDir();
    const resolved = resolvePreviewJobs(database, { cwd: ROOT, outputDir: outDir });

    expect(resolved.baseSubject).toBe(normalizeClause(database.previewDefaults.baseSubject));
    expect(resolved.outputDir).toBe(path.resolve(outDir));
    expect(resolved.totalDatabasePrompts).toBe(80);
    expect(resolved.jobs).toHaveLength(80);

    const seenIds = new Set();
    const seenPaths = new Set();
    for (const job of resolved.jobs) {
      expect(seenIds.has(job.id)).toBe(false);
      seenIds.add(job.id);
      expect(seenPaths.has(job.outputPath)).toBe(false);
      seenPaths.add(job.outputPath);

      expect(job.outputPath).toBe(path.join(resolved.outputDir, `${job.id}.png`));
      const rel = path.relative(resolved.outputDir, job.outputPath);
      expect(rel).toBe(job.previewFilename);
      expect(job.positivePrompt.startsWith(`${resolved.baseSubject}, `)).toBe(true);
    }

    const negJob = resolved.jobs.find((j) => j.id === 'cat07-05-clean-artifact-free-guard');
    expect(negJob?.negativePrompt.length).toBeGreaterThan(0);
  });

  it('supports --only and --base-subject overrides and rejects unknown IDs or unsafe filenames', () => {
    const resolved = resolvePreviewJobs(database, {
      only: ['cat01-01-oil-impasto', 'cat07-05-clean-artifact-free-guard'],
      baseSubject: 'A silver pocket watch',
      outputDir: 'custom-out',
      cwd: '/tmp/work',
    });

    expect(resolved.jobs).toHaveLength(2);
    expect(resolved.outputDir).toBe(path.resolve('/tmp/work', 'custom-out'));
    expect(resolved.jobs[0].positivePrompt.startsWith('A silver pocket watch, ')).toBe(true);

    expect(() => resolvePreviewJobs(database, { only: ['missing-id'] })).toThrow(
      /Unknown prompt ID/,
    );

    const unsafeDb = structuredClone(database);
    unsafeDb.prompts[0].previewFilename = '../escape.png';
    expect(() => resolvePreviewJobs(unsafeDb)).toThrow(/previewFilename/);

    const mismatchedDb = structuredClone(database);
    mismatchedDb.prompts[0].previewFilename = 'wrong-id-mapping.png';
    expect(() => resolvePreviewJobs(mismatchedDb)).toThrow(/previewFilename/);

    const emptyNegDb = structuredClone(database);
    emptyNegDb.prompts[0].negativePrompt = '';
    expect(() => resolvePreviewJobs(emptyNegDb)).toThrow(/negativePrompt/);
  });
});

describe('buildProviderRequest', () => {
  const jobWithNegative = {
    id: 'cat07-05-clean-artifact-free-guard',
    positivePrompt: 'A master watchmaker, clean unobstructed edges',
    negativePrompt: 'blurry, watermark',
    imageExtension: 'png',
  };
  const jobWithoutNegative = {
    id: 'cat01-01-oil-impasto',
    positivePrompt: 'A master watchmaker, classical oil painting',
    negativePrompt: '',
    imageExtension: 'png',
  };

  it('builds OpenAI requests without response_format or negative_prompt field, embedding Avoid clause', () => {
    const config = detectProviderConfig({ OPENAI_API_KEY: 'sk-test' });
    const reqWithNeg = buildProviderRequest(config, jobWithNegative);
    expect(reqWithNeg.url).toBe('https://api.openai.com/v1/images/generations');
    expect(reqWithNeg.headers.Authorization).toBe('Bearer sk-test');

    const bodyWithNeg = JSON.parse(reqWithNeg.body);
    expect(bodyWithNeg).not.toHaveProperty('response_format');
    expect(bodyWithNeg).not.toHaveProperty('negative_prompt');
    expect(bodyWithNeg.prompt).toBe(
      'A master watchmaker, clean unobstructed edges. Avoid: blurry, watermark.',
    );

    const bodyNoNeg = JSON.parse(buildProviderRequest(config, jobWithoutNegative).body);
    expect(bodyNoNeg.prompt).toBe('A master watchmaker, classical oil painting');
  });

  it('builds Gemini requests with x-goog-api-key and parameters.negativePrompt', () => {
    const config = detectProviderConfig({ GEMINI_API_KEY: 'gem-key' });
    const reqWithNeg = buildProviderRequest(config, jobWithNegative);
    expect(reqWithNeg.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict',
    );
    expect(reqWithNeg.headers['x-goog-api-key']).toBe('gem-key');

    const bodyWithNeg = JSON.parse(reqWithNeg.body);
    expect(bodyWithNeg.instances[0].prompt).toBe(jobWithNegative.positivePrompt);
    expect(bodyWithNeg.parameters).toEqual({
      sampleCount: 1,
      negativePrompt: 'blurry, watermark',
    });

    const bodyNoNeg = JSON.parse(buildProviderRequest(config, jobWithoutNegative).body);
    expect(bodyNoNeg.parameters).toEqual({ sampleCount: 1 });
  });

  it('builds Stability requests with FormData and Accept: image/*', () => {
    const config = detectProviderConfig({ STABILITY_API_KEY: 'stab-key' });
    const reqWithNeg = buildProviderRequest(config, jobWithNegative);
    expect(reqWithNeg.url).toBe('https://api.stability.ai/v2beta/stable-image/generate/core');
    expect(reqWithNeg.headers).toEqual({
      Authorization: 'Bearer stab-key',
      Accept: 'image/*',
    });
    expect(reqWithNeg.body).toBeInstanceOf(FormData);
    expect(reqWithNeg.body.get('prompt')).toBe(jobWithNegative.positivePrompt);
    expect(reqWithNeg.body.get('output_format')).toBe('png');
    expect(reqWithNeg.body.get('negative_prompt')).toBe('blurry, watermark');

    const reqNoNeg = buildProviderRequest(config, jobWithoutNegative);
    expect(reqNoNeg.body.has('negative_prompt')).toBe(false);
  });

  it('builds Custom requests with configured endpoint and optional model/negative_prompt', () => {
    const config = detectProviderConfig({
      IMAGE_PROVIDER: 'custom',
      IMAGE_GEN_ENDPOINT: 'https://custom.invalid/generate',
      IMAGE_GEN_API_KEY: 'cust-key',
      IMAGE_GEN_MODEL: 'flux-dev',
    });
    const req = buildProviderRequest(config, jobWithNegative);
    expect(req.url).toBe('https://custom.invalid/generate');
    expect(req.headers.Authorization).toBe('Bearer cust-key');
    expect(JSON.parse(req.body)).toEqual({
      model: 'flux-dev',
      prompt: jobWithNegative.positivePrompt,
      size: '1024x1024',
      n: 1,
      negative_prompt: 'blurry, watermark',
    });
  });
});

describe('runPreviewGeneration', () => {
  it('completes --dry-run --json against all 80 entries with 0 fetch calls and valid JSON report', async () => {
    const outDir = createTempDir();
    const stdout = createBufferStream();
    const stderr = createBufferStream();
    let fetchCalls = 0;

    const result = await runPreviewGeneration({
      argv: ['--dry-run', '--json', '--out-dir', outDir],
      env: {},
      cwd: ROOT,
      stdout: stdout.stream,
      stderr: stderr.stream,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('fetch should not be called during --dry-run');
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.mode).toBe('dry-run');
    expect(result.total).toBe(80);
    expect(fetchCalls).toBe(0);
    expect(stderr.read()).toBe('');

    const parsedReport = JSON.parse(stdout.read());
    expect(parsedReport.mode).toBe('dry-run');
    expect(parsedReport.total).toBe(80);
    expect(parsedReport.jobs).toHaveLength(80);
    expect(parsedReport.jobs[0].outputPath).toBe(
      path.join(path.resolve(outDir), `${parsedReport.jobs[0].id}.png`),
    );
  });

  it('exits 0 cleanly with clear configuration guide when credentials are absent in live mode', async () => {
    const outDir = createTempDir();
    const stdout = createBufferStream();
    const stderr = createBufferStream();
    let fetchCalls = 0;

    const result = await runPreviewGeneration({
      argv: ['--out-dir', outDir],
      env: { OPENAI_API_KEY: '   ' },
      cwd: ROOT,
      stdout: stdout.stream,
      stderr: stderr.stream,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error('fetch should not be called without credentials');
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.mode).toBe('missing-credentials');
    expect(fetchCalls).toBe(0);
    expect(stderr.read()).toBe('');
    expect(stdout.read()).toContain('OPENAI_API_KEY');
    expect(stdout.read()).toContain('--dry-run');
    expect(readdirSync(outDir)).toEqual([]);
  });

  it('exits non-zero on invalid CLI or env config even when --dry-run is set', async () => {
    for (const testCase of [
      { argv: ['--dry-run', '--only', 'unknown-prompt-id'], env: {}, expectedCode: 1 },
      { argv: ['--dry-run'], env: { IMAGE_PROVIDER: 'invalid-provider' }, expectedCode: 2 },
      { argv: ['--dry-run'], env: { IMAGE_PREVIEW_CONCURRENCY: '99' }, expectedCode: 2 },
      { argv: ['--dry-run', '--bogus-flag'], env: {}, expectedCode: 2 },
    ]) {
      const stdout = createBufferStream();
      const stderr = createBufferStream();
      const result = await runPreviewGeneration({
        argv: testCase.argv,
        env: testCase.env,
        cwd: ROOT,
        stdout: stdout.stream,
        stderr: stderr.stream,
      });
      expect(result.exitCode).toBe(testCase.expectedCode);
      expect(stderr.read().length).toBeGreaterThan(0);
    }
  });

  it('writes files atomically, skips existing files unless --force, and retries HTTP 429', async () => {
    const outDir = createTempDir();
    const existingId = 'cat01-01-oil-impasto';
    const retryId = 'cat01-02-octane-3d-render';
    const existingPath = path.join(outDir, `${existingId}.png`);
    const retryPath = path.join(outDir, `${retryId}.png`);

    writeFileSync(existingPath, Buffer.from('existing-png-bytes'));

    const fakePngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const callsByPrompt = new Map();
    let totalFetchCalls = 0;

    const mockFetch = async (_url, init) => {
      totalFetchCalls += 1;
      const body = JSON.parse(init.body);
      const key = body.prompt.includes('3D render') ? retryId : existingId;
      const count = (callsByPrompt.get(key) ?? 0) + 1;
      callsByPrompt.set(key, count);

      // Simulate transient HTTP 429 on first attempt for retryId
      if (key === retryId && count === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'retry-after': '0' },
        });
      }

      return new Response(
        JSON.stringify({ data: [{ b64_json: fakePngBytes.toString('base64') }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const stdout1 = createBufferStream();
    const stderr1 = createBufferStream();
    const run1 = await runPreviewGeneration({
      argv: ['--only', `${existingId},${retryId}`, '--out-dir', outDir, '--json'],
      env: {
        OPENAI_API_KEY: 'sk-test',
        IMAGE_PREVIEW_DELAY_MS: '0',
        IMAGE_PREVIEW_MAX_RETRIES: '2',
      },
      cwd: ROOT,
      stdout: stdout1.stream,
      stderr: stderr1.stream,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
    });

    expect(run1.exitCode).toBe(0);
    expect(run1.skipped).toBe(1);
    expect(run1.generated).toBe(1);
    expect(run1.failed).toBe(0);
    expect(totalFetchCalls).toBe(2); // 0 for skipped + 2 (429 then 200) for retryId
    expect(readFileSync(existingPath)).toEqual(Buffer.from('existing-png-bytes'));
    expect(readFileSync(retryPath)).toEqual(fakePngBytes);
    expect(readdirSync(outDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);

    // Re-run with --force: both files are regenerated
    const stdout2 = createBufferStream();
    const stderr2 = createBufferStream();
    const run2 = await runPreviewGeneration({
      argv: ['--only', `${existingId},${retryId}`, '--out-dir', outDir, '--force'],
      env: {
        OPENAI_API_KEY: 'sk-test',
        IMAGE_PREVIEW_DELAY_MS: '0',
        IMAGE_PREVIEW_MAX_RETRIES: '2',
      },
      cwd: ROOT,
      stdout: stdout2.stream,
      stderr: stderr2.stream,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
    });

    expect(run2.exitCode).toBe(0);
    expect(run2.skipped).toBe(0);
    expect(run2.generated).toBe(2);
    expect(readFileSync(existingPath)).toEqual(fakePngBytes);
    expect(readdirSync(outDir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('supports Stability binary responses and exits 1 if a provider fails after retries', async () => {
    const outDir = createTempDir();
    const targetId = 'cat07-05-clean-artifact-free-guard';
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7]);

    const okRun = await runPreviewGeneration({
      argv: ['--only', targetId, '--out-dir', outDir],
      env: {
        STABILITY_API_KEY: 'stab-test',
        IMAGE_PREVIEW_DELAY_MS: '0',
      },
      cwd: ROOT,
      stdout: createBufferStream().stream,
      stderr: createBufferStream().stream,
      fetchImpl: async () =>
        new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } }),
      sleepImpl: async () => {},
    });

    expect(okRun.exitCode).toBe(0);
    expect(okRun.generated).toBe(1);
    expect(readFileSync(path.join(outDir, `${targetId}.png`))).toEqual(pngBytes);

    const failStderr = createBufferStream();
    const failRun = await runPreviewGeneration({
      argv: ['--only', targetId, '--out-dir', outDir, '--force'],
      env: {
        GEMINI_API_KEY: 'gem-test',
        IMAGE_PREVIEW_DELAY_MS: '0',
        IMAGE_PREVIEW_MAX_RETRIES: '1',
      },
      cwd: ROOT,
      stdout: createBufferStream().stream,
      stderr: failStderr.stream,
      fetchImpl: async () => new Response('upstream error', { status: 500 }),
      sleepImpl: async () => {},
    });

    expect(failRun.exitCode).toBe(1);
    expect(failRun.failed).toBe(1);
    expect(failStderr.read()).toContain('HTTP 500');
  });
});
