/**
 * Generates 1:1 preview images for every modular style prompt in
 * `data/prompt-styles/styles.json` using a shared base subject/scene and an
 * environment-configured image-generation provider.
 *
 * Usage:
 *   node scripts/generate-style-previews.mjs [options]
 *
 * Options:
 *   --dry-run                Validate database and print resolved jobs without API calls
 *   --validate               Alias for --dry-run
 *   --only <id1,id2,...>     Process only the specified prompt IDs
 *   --out-dir <dir>          Override output directory
 *   --base-subject <text>    Override shared base subject/scene
 *   --force                  Regenerate existing non-empty preview images
 *   --json                   Emit machine-readable JSON output
 *   -h, --help               Show usage information
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_PROVIDERS = new Set(['openai', 'gemini', 'stability', 'custom']);
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SAFE_FILENAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+$/;
const SIZE_PATTERN = /^(\d+)x(\d+)$/;

const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_OPENAI_MODEL = 'gpt-image-1';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_GEMINI_MODEL = 'imagen-3.0-generate-002';
const DEFAULT_STABILITY_BASE_URL = 'https://api.stability.ai';

const DEFAULT_SIZE = '1024x1024';
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_DELAY_MS = 250;
const DEFAULT_MAX_RETRIES = 3;

const DEFAULT_SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function trimEnv(env, key) {
  const value = env?.[key];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Normalizes a prompt clause by collapsing whitespace/newlines and trimming
 * leading/trailing punctuation separators.
 */
export function normalizeClause(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[,;\s]+|[,;\s]+$/g, '');
}

function normalizeNegativePrompt(raw) {
  const normalized = normalizeClause(raw);
  if (!normalized) return '';
  const seen = new Set();
  const clauses = [];
  for (const part of normalized.split(',')) {
    const clause = normalizeClause(part);
    if (!clause) continue;
    const key = clause.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clauses.push(clause);
  }
  return clauses.join(', ');
}

function parseBoundedInt(raw, name, min, max, fallback) {
  if (raw === '') return fallback;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`Invalid ${name}="${raw}": expected an integer between ${min} and ${max}.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}=${raw}: expected an integer between ${min} and ${max}.`);
  }
  return value;
}

function parseBooleanEnv(raw, name, fallback) {
  if (raw === '') return fallback;
  const lowered = raw.toLowerCase();
  if (lowered === 'true' || lowered === '1' || lowered === 'yes') return true;
  if (lowered === 'false' || lowered === '0' || lowered === 'no') return false;
  throw new Error(`Invalid ${name}="${raw}": expected true/false.`);
}

function validateSize(raw) {
  const value = raw === '' ? DEFAULT_SIZE : raw;
  const match = SIZE_PATTERN.exec(value);
  if (!match) {
    throw new Error(
      `Invalid IMAGE_PREVIEW_SIZE="${value}": expected "<width>x<height>" (e.g. 1024x1024).`,
    );
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid IMAGE_PREVIEW_SIZE="${value}": dimensions must be positive integers.`);
  }
  return `${width}x${height}`;
}

function validateHttpUrl(raw, name, fallback) {
  if (raw === '') return fallback;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}="${raw}": must be a valid http(s) URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid ${name}="${raw}": protocol must be http or https.`);
  }
  return raw.replace(/\/+$/, '');
}

/**
 * Parses CLI arguments for preview generation.
 */
export function parsePreviewArgs(argv = []) {
  if (!Array.isArray(argv)) {
    throw new Error('CLI arguments must be an array.');
  }

  let dryRun = false;
  let validate = false;
  let force = false;
  let json = false;
  let help = false;
  let outDir = null;
  let baseSubject = null;
  let only = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (typeof arg !== 'string') {
      throw new Error(`Invalid CLI argument at index ${i}.`);
    }

    if (arg === '--') {
      continue;
    }

    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === '--validate') {
      dryRun = true;
      validate = true;
      continue;
    }
    if (arg === '--force') {
      force = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }

    if (arg === '--only' || arg.startsWith('--only=')) {
      let rawValue;
      if (arg.startsWith('--only=')) {
        rawValue = arg.slice('--only='.length);
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new Error('Missing value for --only <id1,id2,...>.');
        }
        rawValue = next;
        i += 1;
      }
      const parts = rawValue.split(',').map((item) => item.trim());
      if (parts.length === 0 || parts.some((item) => item.length === 0)) {
        throw new Error('Invalid --only value: provide non-empty comma-separated prompt IDs.');
      }
      const combined = only ? [...only, ...parts] : parts;
      only = Array.from(new Set(combined));
      continue;
    }

    if (arg === '--out-dir' || arg.startsWith('--out-dir=')) {
      let rawValue;
      if (arg.startsWith('--out-dir=')) {
        rawValue = arg.slice('--out-dir='.length);
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new Error('Missing value for --out-dir <dir>.');
        }
        rawValue = next;
        i += 1;
      }
      const trimmed = rawValue.trim();
      if (!trimmed) {
        throw new Error('Invalid --out-dir value: directory path cannot be empty.');
      }
      outDir = trimmed;
      continue;
    }

    if (arg === '--base-subject' || arg.startsWith('--base-subject=')) {
      let rawValue;
      if (arg.startsWith('--base-subject=')) {
        rawValue = arg.slice('--base-subject='.length);
      } else {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new Error('Missing value for --base-subject <text>.');
        }
        rawValue = next;
        i += 1;
      }
      const normalized = normalizeClause(rawValue);
      if (!normalized) {
        throw new Error('Invalid --base-subject value: text cannot be empty.');
      }
      baseSubject = normalized;
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown CLI flag: ${arg}`);
    }
    throw new Error(`Unexpected positional argument: ${arg}`);
  }

  return {
    dryRun,
    validate,
    only,
    outDir,
    baseSubject,
    force,
    json,
    help,
  };
}

/**
 * Validates and resolves image provider settings and execution parameters from
 * environment variables. Trims all credential values so whitespace-only strings
 * count as absent.
 */
export function detectProviderConfig(env = process.env) {
  const rawProvider = trimEnv(env, 'IMAGE_PROVIDER').toLowerCase();
  if (rawProvider && !ALLOWED_PROVIDERS.has(rawProvider)) {
    throw new Error(
      `Invalid IMAGE_PROVIDER="${rawProvider}". Allowed values: openai, gemini, stability, custom.`,
    );
  }

  const size = validateSize(trimEnv(env, 'IMAGE_PREVIEW_SIZE'));
  const concurrency = parseBoundedInt(
    trimEnv(env, 'IMAGE_PREVIEW_CONCURRENCY'),
    'IMAGE_PREVIEW_CONCURRENCY',
    1,
    8,
    DEFAULT_CONCURRENCY,
  );
  const delayMs = parseBoundedInt(
    trimEnv(env, 'IMAGE_PREVIEW_DELAY_MS'),
    'IMAGE_PREVIEW_DELAY_MS',
    0,
    Number.MAX_SAFE_INTEGER,
    DEFAULT_DELAY_MS,
  );
  const maxRetries = parseBoundedInt(
    trimEnv(env, 'IMAGE_PREVIEW_MAX_RETRIES'),
    'IMAGE_PREVIEW_MAX_RETRIES',
    0,
    10,
    DEFAULT_MAX_RETRIES,
  );
  const skipExisting = parseBooleanEnv(
    trimEnv(env, 'IMAGE_PREVIEW_SKIP_EXISTING'),
    'IMAGE_PREVIEW_SKIP_EXISTING',
    true,
  );

  const outputDir = trimEnv(env, 'IMAGE_PREVIEW_OUTPUT_DIR') || null;
  const baseSubject = normalizeClause(trimEnv(env, 'IMAGE_PREVIEW_BASE_SUBJECT')) || null;

  const openaiKey = trimEnv(env, 'OPENAI_API_KEY');
  const geminiKey = trimEnv(env, 'GEMINI_API_KEY') || trimEnv(env, 'GOOGLE_API_KEY');
  const stabilityKey = trimEnv(env, 'STABILITY_API_KEY');
  const customKey = trimEnv(env, 'IMAGE_GEN_API_KEY');
  const customEndpointRaw = trimEnv(env, 'IMAGE_GEN_ENDPOINT');

  let provider = rawProvider || null;
  if (!provider) {
    if (openaiKey) provider = 'openai';
    else if (geminiKey) provider = 'gemini';
    else if (stabilityKey) provider = 'stability';
    else if (customKey || customEndpointRaw) provider = 'custom';
  }

  const common = {
    provider,
    outputDir,
    baseSubject,
    size,
    concurrency,
    delayMs,
    maxRetries,
    skipExisting,
  };

  if (provider === 'openai') {
    const baseUrl = validateHttpUrl(
      trimEnv(env, 'OPENAI_BASE_URL'),
      'OPENAI_BASE_URL',
      DEFAULT_OPENAI_BASE_URL,
    );
    const model = trimEnv(env, 'OPENAI_IMAGE_MODEL') || DEFAULT_OPENAI_MODEL;
    const configured = Boolean(openaiKey);
    return {
      ...common,
      configured,
      apiKey: openaiKey || null,
      model,
      baseUrl,
      endpoint: `${baseUrl}/images/generations`,
      missingCredentialsReason: configured ? null : 'OPENAI_API_KEY is not set.',
    };
  }

  if (provider === 'gemini') {
    const baseUrl = validateHttpUrl(
      trimEnv(env, 'GEMINI_BASE_URL'),
      'GEMINI_BASE_URL',
      DEFAULT_GEMINI_BASE_URL,
    );
    const model = trimEnv(env, 'GEMINI_IMAGE_MODEL') || DEFAULT_GEMINI_MODEL;
    const configured = Boolean(geminiKey);
    return {
      ...common,
      configured,
      apiKey: geminiKey || null,
      model,
      baseUrl,
      endpoint: `${baseUrl}/models/${encodeURIComponent(model)}:predict`,
      missingCredentialsReason: configured
        ? null
        : 'GEMINI_API_KEY (or GOOGLE_API_KEY) is not set.',
    };
  }

  if (provider === 'stability') {
    const baseUrl = validateHttpUrl(
      trimEnv(env, 'STABILITY_BASE_URL'),
      'STABILITY_BASE_URL',
      DEFAULT_STABILITY_BASE_URL,
    );
    const configured = Boolean(stabilityKey);
    return {
      ...common,
      configured,
      apiKey: stabilityKey || null,
      model: null,
      baseUrl,
      endpoint: `${baseUrl}/v2beta/stable-image/generate/core`,
      missingCredentialsReason: configured ? null : 'STABILITY_API_KEY is not set.',
    };
  }

  if (provider === 'custom') {
    if (!customEndpointRaw) {
      throw new Error('Custom provider configuration error: IMAGE_GEN_ENDPOINT is required.');
    }
    const endpoint = validateHttpUrl(customEndpointRaw, 'IMAGE_GEN_ENDPOINT', '');
    const model = trimEnv(env, 'IMAGE_GEN_MODEL') || null;
    const configured = Boolean(customKey && endpoint);
    return {
      ...common,
      configured,
      apiKey: customKey || null,
      model,
      baseUrl: null,
      endpoint,
      missingCredentialsReason: configured ? null : 'IMAGE_GEN_API_KEY is not set.',
    };
  }

  return {
    ...common,
    configured: false,
    apiKey: null,
    model: null,
    baseUrl: null,
    endpoint: null,
    missingCredentialsReason: 'No image provider credentials are configured in the environment.',
  };
}

function validateStyleDatabaseShape(database) {
  if (!isPlainObject(database)) {
    throw new Error('Invalid styles database: root must be a JSON object.');
  }

  if (!isPlainObject(database.previewDefaults)) {
    throw new Error('Invalid styles database: missing previewDefaults object.');
  }
  const defaultBaseSubject = normalizeClause(database.previewDefaults.baseSubject);
  if (!defaultBaseSubject) {
    throw new Error('Invalid styles database: previewDefaults.baseSubject must be non-empty.');
  }
  const defaultOutputDir =
    typeof database.previewDefaults.outputDir === 'string'
      ? database.previewDefaults.outputDir.trim()
      : '';
  if (!defaultOutputDir) {
    throw new Error('Invalid styles database: previewDefaults.outputDir must be non-empty.');
  }
  const defaultImageExtension =
    typeof database.previewDefaults.imageExtension === 'string'
      ? database.previewDefaults.imageExtension.trim()
      : '';
  if (!/^[a-z0-9]+$/.test(defaultImageExtension)) {
    throw new Error(
      'Invalid styles database: previewDefaults.imageExtension must be alphanumeric lowercase.',
    );
  }

  if (!Array.isArray(database.categories) || database.categories.length === 0) {
    throw new Error('Invalid styles database: categories must be a non-empty array.');
  }

  const categoryOrderById = new Map();
  const seenCategoryOrders = new Set();

  for (let i = 0; i < database.categories.length; i += 1) {
    const cat = database.categories[i];
    if (!isPlainObject(cat)) {
      throw new Error(`Invalid styles database: categories[${i}] must be an object.`);
    }
    if (typeof cat.id !== 'string' || !ID_PATTERN.test(cat.id)) {
      throw new Error(`Invalid styles database: categories[${i}].id must be kebab-case.`);
    }
    if (categoryOrderById.has(cat.id)) {
      throw new Error(`Invalid styles database: duplicate category id "${cat.id}".`);
    }
    if (!Number.isInteger(cat.order) || cat.order <= 0) {
      throw new Error(
        `Invalid styles database: categories[${i}].order must be a positive integer.`,
      );
    }
    if (seenCategoryOrders.has(cat.order)) {
      throw new Error(`Invalid styles database: duplicate category order ${cat.order}.`);
    }
    seenCategoryOrders.add(cat.order);
    categoryOrderById.set(cat.id, cat.order);
  }

  if (!Array.isArray(database.prompts) || database.prompts.length === 0) {
    throw new Error('Invalid styles database: prompts must be a non-empty array.');
  }

  const seenPromptIds = new Set();
  const seenFilenames = new Set();
  const seenOrdersByCategory = new Map();

  for (let i = 0; i < database.prompts.length; i += 1) {
    const entry = database.prompts[i];
    if (!isPlainObject(entry)) {
      throw new Error(`Invalid styles database: prompts[${i}] must be an object.`);
    }
    if (typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) {
      throw new Error(`Invalid styles database: prompts[${i}].id must be kebab-case.`);
    }
    if (seenPromptIds.has(entry.id)) {
      throw new Error(`Invalid styles database: duplicate prompt id "${entry.id}".`);
    }
    seenPromptIds.add(entry.id);

    if (typeof entry.categoryId !== 'string' || !categoryOrderById.has(entry.categoryId)) {
      throw new Error(
        `Invalid styles database: prompts[${i}].categoryId "${entry.categoryId}" is unknown.`,
      );
    }
    if (!Number.isInteger(entry.order) || entry.order <= 0) {
      throw new Error(`Invalid styles database: prompts[${i}].order must be a positive integer.`);
    }
    let categoryOrders = seenOrdersByCategory.get(entry.categoryId);
    if (!categoryOrders) {
      categoryOrders = new Set();
      seenOrdersByCategory.set(entry.categoryId, categoryOrders);
    }
    if (categoryOrders.has(entry.order)) {
      throw new Error(
        `Invalid styles database: duplicate prompt order ${entry.order} in category "${entry.categoryId}".`,
      );
    }
    categoryOrders.add(entry.order);

    const normalizedPrompt = normalizeClause(entry.prompt);
    if (!normalizedPrompt) {
      throw new Error(`Invalid styles database: prompts[${i}].prompt must be non-empty.`);
    }

    if (entry.negativePrompt !== undefined) {
      if (typeof entry.negativePrompt !== 'string' || entry.negativePrompt.trim().length === 0) {
        throw new Error(
          `Invalid styles database: prompts[${i}].negativePrompt must be a non-empty string when present.`,
        );
      }
    }

    const expectedFilename = `${entry.id}.${defaultImageExtension}`;
    if (
      typeof entry.previewFilename !== 'string' ||
      !SAFE_FILENAME_PATTERN.test(entry.previewFilename) ||
      entry.previewFilename !== expectedFilename
    ) {
      throw new Error(
        `Invalid styles database: prompts[${i}].previewFilename "${String(entry.previewFilename)}" must equal "${expectedFilename}".`,
      );
    }
    if (seenFilenames.has(entry.previewFilename)) {
      throw new Error(
        `Invalid styles database: duplicate previewFilename "${entry.previewFilename}".`,
      );
    }
    seenFilenames.add(entry.previewFilename);
  }

  return {
    defaultBaseSubject,
    defaultOutputDir,
    defaultImageExtension,
    categoryOrderById,
  };
}

/**
 * Validates the style database and resolves all targeted preview generation jobs
 * with canonical prompts and strictly contained 1:1 output file paths.
 */
export function resolvePreviewJobs(database, options = {}) {
  const { defaultBaseSubject, defaultOutputDir, defaultImageExtension, categoryOrderById } =
    validateStyleDatabaseShape(database);

  const cwd = typeof options.cwd === 'string' && options.cwd.trim() ? options.cwd : process.cwd();

  let baseSubject = defaultBaseSubject;
  if (options.baseSubject !== undefined && options.baseSubject !== null) {
    if (typeof options.baseSubject !== 'string') {
      throw new Error('baseSubject override must be a string.');
    }
    const normalizedOverride = normalizeClause(options.baseSubject);
    if (!normalizedOverride) {
      throw new Error('baseSubject override cannot be empty.');
    }
    baseSubject = normalizedOverride;
  }

  let outputDirInput = defaultOutputDir;
  const outputDirOption = options.outputDir !== undefined ? options.outputDir : options.outDir;
  if (outputDirOption !== undefined && outputDirOption !== null) {
    if (typeof outputDirOption !== 'string' || !outputDirOption.trim()) {
      throw new Error('outputDir override must be a non-empty string.');
    }
    outputDirInput = outputDirOption.trim();
  }

  const resolvedOutputDir = path.resolve(cwd, outputDirInput);

  let onlySet = null;
  if (options.only !== undefined && options.only !== null) {
    if (!Array.isArray(options.only) || options.only.length === 0) {
      throw new Error('only filter must be a non-empty array of prompt IDs.');
    }
    const promptIds = new Set(database.prompts.map((item) => item.id));
    const unknownIds = [];
    onlySet = new Set();
    for (const rawId of options.only) {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      if (!id) {
        throw new Error('only filter cannot contain empty prompt IDs.');
      }
      if (!promptIds.has(id)) {
        unknownIds.push(id);
      } else {
        onlySet.add(id);
      }
    }
    if (unknownIds.length > 0) {
      throw new Error(`Unknown prompt ID(s) in --only: ${unknownIds.join(', ')}`);
    }
  }

  const sortedPrompts = [...database.prompts].sort((a, b) => {
    const catDiff =
      (categoryOrderById.get(a.categoryId) ?? 0) - (categoryOrderById.get(b.categoryId) ?? 0);
    if (catDiff !== 0) return catDiff;
    return a.order - b.order;
  });

  const selectedPrompts = onlySet
    ? sortedPrompts.filter((entry) => onlySet.has(entry.id))
    : sortedPrompts;

  const jobs = selectedPrompts.map((entry) => {
    const outputPath = path.resolve(resolvedOutputDir, entry.previewFilename);
    const relativePath = path.relative(resolvedOutputDir, outputPath);
    if (
      !relativePath ||
      relativePath.startsWith('..') ||
      path.isAbsolute(relativePath) ||
      relativePath !== entry.previewFilename
    ) {
      throw new Error(
        `Unsafe previewFilename "${entry.previewFilename}" escapes output directory "${resolvedOutputDir}".`,
      );
    }

    const promptText = normalizeClause(entry.prompt);
    const positivePrompt = `${baseSubject}, ${promptText}`;
    const negativePrompt = normalizeNegativePrompt(entry.negativePrompt);
    const extIndex = entry.previewFilename.lastIndexOf('.');
    const imageExtension =
      extIndex > 0 ? entry.previewFilename.slice(extIndex + 1) : defaultImageExtension;

    return {
      id: entry.id,
      categoryId: entry.categoryId,
      order: entry.order,
      title: typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : entry.id,
      prompt: promptText,
      positivePrompt,
      negativePrompt,
      previewFilename: entry.previewFilename,
      imageExtension,
      outputPath,
    };
  });

  return {
    baseSubject,
    outputDir: resolvedOutputDir,
    totalDatabasePrompts: database.prompts.length,
    jobs,
  };
}

/**
 * Builds the provider-specific HTTP request descriptor for a single preview job.
 */
export function buildProviderRequest(providerConfig, job) {
  if (!providerConfig || !providerConfig.configured) {
    throw new Error('Cannot build provider request without configured provider credentials.');
  }

  const { provider, apiKey, model, baseUrl, endpoint, size } = providerConfig;

  if (provider === 'openai') {
    const effectivePrompt = job.negativePrompt
      ? `${job.positivePrompt}. Avoid: ${job.negativePrompt}.`
      : job.positivePrompt;
    return {
      url: `${baseUrl}/images/generations`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        prompt: effectivePrompt,
        size,
        n: 1,
      }),
    };
  }

  if (provider === 'gemini') {
    return {
      url: `${baseUrl}/models/${encodeURIComponent(model)}:predict`,
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        instances: [{ prompt: job.positivePrompt }],
        parameters: {
          sampleCount: 1,
          ...(job.negativePrompt ? { negativePrompt: job.negativePrompt } : {}),
        },
      }),
    };
  }

  if (provider === 'stability') {
    const form = new FormData();
    form.set('prompt', job.positivePrompt);
    form.set('output_format', job.imageExtension || 'png');
    if (job.negativePrompt) {
      form.set('negative_prompt', job.negativePrompt);
    }
    return {
      url: `${baseUrl}/v2beta/stable-image/generate/core`,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'image/*',
      },
      body: form,
    };
  }

  if (provider === 'custom') {
    return {
      url: endpoint,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...(model ? { model } : {}),
        prompt: job.positivePrompt,
        size,
        n: 1,
        ...(job.negativePrompt ? { negative_prompt: job.negativePrompt } : {}),
      }),
    };
  }

  throw new Error(`Unsupported image provider: "${String(provider)}".`);
}

function decodeBase64Image(rawBase64, label) {
  if (typeof rawBase64 !== 'string' || !rawBase64.trim()) {
    throw new Error(`${label} returned an empty base64 image payload.`);
  }
  const stripped = rawBase64.trim().replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
  const buffer = Buffer.from(stripped, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error(`${label} decoded to 0 bytes.`);
  }
  return buffer;
}

async function fetchImageFromUrl(fetchImpl, url, label) {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`${label} image download failed with HTTP ${response.status}.`);
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength === 0) {
    throw new Error(`${label} downloaded an empty image.`);
  }
  return buffer;
}

async function extractProviderImageBytes(provider, response, fetchImpl) {
  if (provider === 'stability') {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength === 0) {
      throw new Error('Stability provider returned an empty image body.');
    }
    return buffer;
  }

  if (provider === 'custom') {
    const contentType = (response.headers?.get?.('content-type') ?? '').toLowerCase();
    if (contentType.startsWith('image/')) {
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength === 0) {
        throw new Error('Custom provider returned an empty binary image.');
      }
      return buffer;
    }
    const payload = await response.json();
    if (typeof payload?.data?.[0]?.b64_json === 'string') {
      return decodeBase64Image(payload.data[0].b64_json, 'Custom provider');
    }
    if (typeof payload?.data?.[0]?.url === 'string') {
      return fetchImageFromUrl(fetchImpl, payload.data[0].url, 'Custom provider');
    }
    if (typeof payload?.image === 'string') {
      return decodeBase64Image(payload.image, 'Custom provider');
    }
    throw new Error(
      'Custom provider response missing image binary, data[0].b64_json, data[0].url, or image.',
    );
  }

  if (provider === 'openai') {
    const payload = await response.json();
    if (typeof payload?.data?.[0]?.b64_json === 'string') {
      return decodeBase64Image(payload.data[0].b64_json, 'OpenAI provider');
    }
    if (typeof payload?.data?.[0]?.url === 'string') {
      return fetchImageFromUrl(fetchImpl, payload.data[0].url, 'OpenAI provider');
    }
    throw new Error('OpenAI provider response missing data[0].b64_json or data[0].url.');
  }

  if (provider === 'gemini') {
    const payload = await response.json();
    if (typeof payload?.predictions?.[0]?.bytesBase64Encoded === 'string') {
      return decodeBase64Image(payload.predictions[0].bytesBase64Encoded, 'Gemini provider');
    }
    throw new Error('Gemini provider response missing predictions[0].bytesBase64Encoded.');
  }

  throw new Error(`Unsupported provider "${String(provider)}".`);
}

function isRetryableStatus(status) {
  return status === 429 || (status >= 500 && status < 600);
}

function computeRetryDelayMs(response, attempt, baseDelayMs) {
  if (baseDelayMs === 0) return 0;
  const retryAfterRaw = response?.headers?.get?.('retry-after');
  if (retryAfterRaw && /^\d+$/.test(retryAfterRaw.trim())) {
    const seconds = Number(retryAfterRaw.trim());
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, 30_000);
    }
  }
  const effectiveBase = Math.max(baseDelayMs, 250);
  return Math.min(effectiveBase * 2 ** attempt, 30_000);
}

function writeFileAtomically(targetPath, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.byteLength === 0) {
    throw new Error(`Refusing to write empty image to ${targetPath}.`);
  }
  mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    writeFileSync(tmpPath, bytes);
    const writtenStat = statSync(tmpPath);
    if (writtenStat.size <= 0) {
      throw new Error(`Temporary image file ${tmpPath} is empty.`);
    }
    renameSync(tmpPath, targetPath);
  } finally {
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // Best-effort cleanup of temp file.
      }
    }
  }
}

function isNonEmptyFile(filePath) {
  if (!existsSync(filePath)) return false;
  try {
    return statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

async function generateSinglePreview({ job, providerConfig, fetchImpl, sleepImpl }) {
  const request = buildProviderRequest(providerConfig, job);
  const maxAttempts = providerConfig.maxRetries + 1;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
    });

    if (response.ok) {
      const bytes = await extractProviderImageBytes(providerConfig.provider, response, fetchImpl);
      writeFileAtomically(job.outputPath, bytes);
      return bytes.byteLength;
    }

    const errorBody = await response.text().catch(() => '');
    const snippet = errorBody ? `: ${errorBody.slice(0, 200).replace(/\s+/g, ' ').trim()}` : '';
    if (isRetryableStatus(response.status) && attempt + 1 < maxAttempts) {
      const waitMs = computeRetryDelayMs(response, attempt, providerConfig.delayMs);
      if (waitMs > 0) {
        await sleepImpl(waitMs);
      }
      continue;
    }

    throw new Error(
      `Provider "${providerConfig.provider}" returned HTTP ${response.status} for "${job.id}"${snippet}`,
    );
  }

  throw new Error(`Exhausted retries for "${job.id}".`);
}

function formatConfigurationGuide(providerConfig) {
  const lines = [
    'Preview image generation skipped: no active provider credentials found.',
    `Reason: ${providerConfig.missingCredentialsReason ?? 'Missing provider API key.'}`,
    '',
    'Configure one of the following environment variable sets to run live generation:',
    '  - OpenAI:    OPENAI_API_KEY (optional: IMAGE_PROVIDER=openai, OPENAI_IMAGE_MODEL, OPENAI_BASE_URL)',
    '  - Gemini:    GEMINI_API_KEY or GOOGLE_API_KEY (optional: IMAGE_PROVIDER=gemini, GEMINI_IMAGE_MODEL, GEMINI_BASE_URL)',
    '  - Stability: STABILITY_API_KEY (optional: IMAGE_PROVIDER=stability, STABILITY_BASE_URL)',
    '  - Custom:    IMAGE_PROVIDER=custom + IMAGE_GEN_ENDPOINT + IMAGE_GEN_API_KEY (optional: IMAGE_GEN_MODEL)',
    '',
    'To validate all prompts and 1:1 file mappings without credentials, run:',
    '  node scripts/generate-style-previews.mjs --dry-run',
  ];
  return `${lines.join('\n')}\n`;
}

function formatUsageHelp() {
  return [
    'Usage: node scripts/generate-style-previews.mjs [options]',
    '',
    'Options:',
    '  --dry-run                Validate database and print resolved prompts without API calls',
    '  --validate               Alias for --dry-run',
    '  --only <id1,id2,...>     Generate or validate only the listed prompt IDs',
    '  --out-dir <dir>          Override preview output directory',
    '  --base-subject <text>    Override shared base subject/scene',
    '  --force                  Overwrite existing non-empty preview image files',
    '  --json                   Output structured JSON report',
    '  -h, --help               Show this help message',
    '',
  ].join('\n');
}

/**
 * Main programmatic entrypoint for preview image validation and generation.
 * Accepts injectable dependencies (`fetchImpl`, `env`, `stdout`, `stderr`, `cwd`,
 * `database`, `databasePath`, `sleepImpl`) for deterministic testing.
 */
export async function runPreviewGeneration(options = {}) {
  const argv = options.argv ?? [];
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const sleepImpl = options.sleepImpl ?? DEFAULT_SLEEP;

  let args;
  try {
    args = parsePreviewArgs(argv);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Argument error: ${message}\n`);
    return {
      exitCode: 2,
      mode: 'error',
      provider: null,
      total: 0,
      generated: 0,
      skipped: 0,
      failed: 0,
      jobs: [],
      message,
    };
  }

  if (args.help) {
    stdout.write(formatUsageHelp());
    return {
      exitCode: 0,
      mode: 'help',
      provider: null,
      total: 0,
      generated: 0,
      skipped: 0,
      failed: 0,
      jobs: [],
      message: 'Displayed usage help.',
    };
  }

  let providerConfig;
  try {
    providerConfig = detectProviderConfig(env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Configuration error: ${message}\n`);
    return {
      exitCode: 2,
      mode: 'error',
      provider: null,
      total: 0,
      generated: 0,
      skipped: 0,
      failed: 0,
      jobs: [],
      message,
    };
  }

  let database = options.database ?? null;
  if (!database) {
    const databasePath = path.resolve(
      cwd,
      options.databasePath ?? path.join('data', 'prompt-styles', 'styles.json'),
    );
    try {
      const rawJson = readFileSync(databasePath, 'utf8');
      database = JSON.parse(rawJson);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const message = `Failed to load style database at ${databasePath}: ${detail}`;
      stderr.write(`${message}\n`);
      return {
        exitCode: 1,
        mode: 'error',
        provider: providerConfig.provider,
        total: 0,
        generated: 0,
        skipped: 0,
        failed: 0,
        jobs: [],
        message,
      };
    }
  }

  let resolved;
  try {
    resolved = resolvePreviewJobs(database, {
      cwd,
      only: args.only,
      outputDir: args.outDir ?? providerConfig.outputDir,
      baseSubject: args.baseSubject ?? providerConfig.baseSubject,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Validation error: ${message}\n`);
    return {
      exitCode: 1,
      mode: 'error',
      provider: providerConfig.provider,
      total: 0,
      generated: 0,
      skipped: 0,
      failed: 0,
      jobs: [],
      message,
    };
  }

  if (args.dryRun) {
    const dryRunReport = {
      mode: 'dry-run',
      provider: providerConfig.provider,
      configured: providerConfig.configured,
      baseSubject: resolved.baseSubject,
      outputDir: resolved.outputDir,
      total: resolved.jobs.length,
      jobs: resolved.jobs.map((job) => ({
        id: job.id,
        categoryId: job.categoryId,
        previewFilename: job.previewFilename,
        outputPath: job.outputPath,
        positivePrompt: job.positivePrompt,
        negativePrompt: job.negativePrompt,
      })),
    };

    if (args.json) {
      stdout.write(`${JSON.stringify(dryRunReport, null, 2)}\n`);
    } else {
      const lines = [
        `Dry-run validation passed: ${resolved.jobs.length} style preview job(s) resolved.`,
        `Base subject: ${resolved.baseSubject}`,
        `Output directory: ${resolved.outputDir}`,
        `Provider detected: ${providerConfig.provider ?? 'none (dry-run)'}`,
        '',
        ...resolved.jobs.map(
          (job) =>
            `- [${job.id}] -> ${job.previewFilename} | ${job.positivePrompt}${
              job.negativePrompt ? ` | Negative: ${job.negativePrompt}` : ''
            }`,
        ),
      ];
      stdout.write(`${lines.join('\n')}\n`);
    }

    return {
      exitCode: 0,
      mode: 'dry-run',
      provider: providerConfig.provider,
      total: resolved.jobs.length,
      generated: 0,
      skipped: 0,
      failed: 0,
      jobs: dryRunReport.jobs,
      baseSubject: resolved.baseSubject,
      outputDir: resolved.outputDir,
      message: `Validated ${resolved.jobs.length} preview job(s).`,
    };
  }

  if (!providerConfig.configured) {
    const guide = formatConfigurationGuide(providerConfig);
    if (args.json) {
      stdout.write(
        `${JSON.stringify(
          {
            mode: 'missing-credentials',
            provider: providerConfig.provider,
            configured: false,
            reason: providerConfig.missingCredentialsReason,
            total: resolved.jobs.length,
            generated: 0,
            skipped: resolved.jobs.length,
            failed: 0,
            outputDir: resolved.outputDir,
            supportedProviders: ['openai', 'gemini', 'stability', 'custom'],
          },
          null,
          2,
        )}\n`,
      );
    } else {
      stdout.write(guide);
    }

    return {
      exitCode: 0,
      mode: 'missing-credentials',
      provider: providerConfig.provider,
      total: resolved.jobs.length,
      generated: 0,
      skipped: resolved.jobs.length,
      failed: 0,
      jobs: [],
      baseSubject: resolved.baseSubject,
      outputDir: resolved.outputDir,
      message: providerConfig.missingCredentialsReason ?? 'Missing provider credentials.',
    };
  }

  if (typeof fetchImpl !== 'function') {
    const message = 'Global fetch is unavailable in this runtime.';
    stderr.write(`${message}\n`);
    return {
      exitCode: 1,
      mode: 'error',
      provider: providerConfig.provider,
      total: resolved.jobs.length,
      generated: 0,
      skipped: 0,
      failed: resolved.jobs.length,
      jobs: [],
      message,
    };
  }

  const results = new Array(resolved.jobs.length);
  const shouldSkipExisting = !args.force && providerConfig.skipExisting;
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= resolved.jobs.length) return;

      const job = resolved.jobs[index];
      if (shouldSkipExisting && isNonEmptyFile(job.outputPath)) {
        results[index] = {
          id: job.id,
          status: 'skipped',
          outputPath: job.outputPath,
          bytes: statSync(job.outputPath).size,
        };
        continue;
      }

      try {
        const bytes = await generateSinglePreview({
          job,
          providerConfig,
          fetchImpl,
          sleepImpl,
        });
        results[index] = {
          id: job.id,
          status: 'generated',
          outputPath: job.outputPath,
          bytes,
        };
      } catch (error) {
        const errMessage = error instanceof Error ? error.message : String(error);
        results[index] = {
          id: job.id,
          status: 'failed',
          outputPath: job.outputPath,
          error: errMessage,
        };
        stderr.write(`[${job.id}] failed: ${errMessage}\n`);
      }

      if (providerConfig.delayMs > 0 && nextIndex < resolved.jobs.length) {
        await sleepImpl(providerConfig.delayMs);
      }
    }
  }

  const workerCount = Math.min(providerConfig.concurrency, Math.max(1, resolved.jobs.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  const generated = results.filter((item) => item.status === 'generated').length;
  const skipped = results.filter((item) => item.status === 'skipped').length;
  const failed = results.filter((item) => item.status === 'failed').length;
  const exitCode = failed > 0 ? 1 : 0;

  if (args.json) {
    stdout.write(
      `${JSON.stringify(
        {
          mode: 'live',
          provider: providerConfig.provider,
          model: providerConfig.model,
          outputDir: resolved.outputDir,
          total: resolved.jobs.length,
          generated,
          skipped,
          failed,
          jobs: results,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    stdout.write(
      `Preview generation complete (${providerConfig.provider}): ${generated} generated, ${skipped} skipped, ${failed} failed (total ${resolved.jobs.length}).\n`,
    );
  }

  return {
    exitCode,
    mode: 'live',
    provider: providerConfig.provider,
    total: resolved.jobs.length,
    generated,
    skipped,
    failed,
    jobs: results,
    baseSubject: resolved.baseSubject,
    outputDir: resolved.outputDir,
    message: `Generated ${generated}, skipped ${skipped}, failed ${failed}.`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runPreviewGeneration({ argv: process.argv.slice(2) })
    .then((result) => {
      process.exitCode = result.exitCode;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
