import { isUtf8, parseRecipe, runRecipe, viewBytes, type ByteView } from '@/engines/byte-recipe';
import { createKeyCache } from '@/engines/password-encryption';
import { ToolError } from '@/lib/errors';
import type { FieldValues } from '@/lib/fields';
import { bytesToBlob, mimeFromName, readBytes } from '@/lib/files-basic';
import { fileLimitError, resolveLimits, textLimitError } from '@/lib/limits';
import {
  hashPassword as argon2Hash,
  verifyPassword as argon2Verify,
} from '@/tools/security/argon2-hash/compute';
import {
  hashReadout as argon2HashReadout,
  paramsFromOptions as argon2ParamsFromOptions,
  parseEncoded as parseArgon2Encoded,
  verifyReadout as argon2VerifyReadout,
} from '@/tools/security/argon2-hash/logic';
import type {
  Options as Argon2Options,
  fields as argon2Fields,
} from '@/tools/security/argon2-hash/options';
import {
  describeStrength as describeBackupStrength,
  generateCode,
} from '@/tools/security/backup-codes-generator/logic';
import type { fields as backupCodesFields } from '@/tools/security/backup-codes-generator/options';
import {
  hashPassword as bcryptHash,
  hashReadout as bcryptHashReadout,
  parseHash as parseBcryptHash,
  verifyPassword as bcryptVerify,
  verifyReadout as bcryptVerifyReadout,
} from '@/tools/security/bcrypt-generator/logic';
import type {
  Options as BcryptOptions,
  fields as bcryptFields,
} from '@/tools/security/bcrypt-generator/options';
import { decodeCertificates, decodeReadout } from '@/tools/security/certificate-decoder/logic';
import {
  copyableResult,
  loadRecipe,
  resultFileName,
  sampleSteps,
  summarize,
  toRecipe,
} from '@/tools/security/crypto-recipe-workbench/logic';
import type { fields as cryptoRecipeFields } from '@/tools/security/crypto-recipe-workbench/options';
import { cspReadout } from '@/tools/security/csp-generator/logic';
import type { fields as cspFields } from '@/tools/security/csp-generator/options';
import {
  generateRequestKey,
  requestContent,
  requestReadout,
  signRequest,
} from '@/tools/security/csr-generator/logic';
import type { Options as CsrOptions } from '@/tools/security/csr-generator/options';
import { HEAD_BYTES, inspectHeaders } from '@/tools/security/email-header-analyzer/logic';
import { convert as encryptFileConvert } from '@/tools/security/encrypt-file/logic';
import type {
  Options as EncryptFileOptions,
  fields as encryptFileFields,
} from '@/tools/security/encrypt-file/options';
import { transform as encryptTextTransform } from '@/tools/security/encrypt-text/logic';
import type {
  Options as EncryptTextOptions,
  fields as encryptTextFields,
} from '@/tools/security/encrypt-text/options';
import { openNote, parseFragment, sealNote } from '@/tools/security/encrypted-share-link/logic';
import { cleanImage } from '@/tools/security/exif-remover/logic';
import type {
  Options as ExifRemoverOptions,
  fields as exifRemoverFields,
} from '@/tools/security/exif-remover/options';
import { inspectPhoto as inspectExif } from '@/tools/security/exif-viewer/logic';
import { createMultiHasher, hashText } from '@/tools/security/hash-generator/logic';
import type { fields as hashGeneratorFields } from '@/tools/security/hash-generator/options';
import { hashReadout, type Digests } from '@/tools/security/hash-generator/readout';
import { inspect as inspectHashId } from '@/tools/security/hash-identifier/logic';
import { inspect as inspectHomoglyph } from '@/tools/security/homoglyph-detector/logic';
import { convert as jwkPemConvert } from '@/tools/security/jwk-pem-converter/logic';
import type {
  Options as JwkPemOptions,
  fields as jwkPemFields,
} from '@/tools/security/jwk-pem-converter/options';
import { signJwt } from '@/tools/security/jwt-generator/logic';
import type {
  Options as JwtOptions,
  fields as jwtFields,
} from '@/tools/security/jwt-generator/options';
import { formatKeyPair, generateKeyMaterial } from '@/tools/security/key-pair-generator/logic';
import type { Options as KeyPairOptions } from '@/tools/security/key-pair-generator/options';
import { inspect as inspectLuhn } from '@/tools/security/luhn-card-validator/logic';
import { cleanDocument } from '@/tools/security/office-metadata-remover/logic';
import type {
  Options as OfficeCleanOptions,
  fields as officeCleanFields,
} from '@/tools/security/office-metadata-remover/options';
import { generatePassphrase } from '@/tools/security/passphrase-generator/logic';
import type { fields as passphraseFields } from '@/tools/security/passphrase-generator/options';
import { generatePassword } from '@/tools/security/password-generator/logic';
import type { fields as passwordGeneratorFields } from '@/tools/security/password-generator/options';
import {
  checkPassword as checkPasswordStrength,
  knownWords,
  strengthReadout,
} from '@/tools/security/password-strength-checker/logic';
import type {
  Options as PasswordStrengthOptions,
  fields as passwordStrengthFields,
} from '@/tools/security/password-strength-checker/options';
import { convert as convertPemDer, inputFromBytes } from '@/tools/security/pem-der-converter/logic';
import type { Options as PemDerOptions } from '@/tools/security/pem-der-converter/options';
import { generatePin } from '@/tools/security/pin-generator/logic';
import type { fields as pinFields } from '@/tools/security/pin-generator/options';
import { generateBytes } from '@/tools/security/random-bytes-generator/logic';
import type { fields as randomBytesFields } from '@/tools/security/random-bytes-generator/options';
import { generateString } from '@/tools/security/random-string-generator/logic';
import type { fields as randomStringFields } from '@/tools/security/random-string-generator/options';
import { inspect as inspectSecurityHeaders } from '@/tools/security/security-headers-analyzer/logic';
import { fingerprintReadout, parseKeys } from '@/tools/security/ssh-key-fingerprint/logic';
import { analysisReadout, analyzeUrl } from '@/tools/security/suspicious-url-analyzer/logic';
import { redactForDisplay } from '@/tools/security/text-redactor/logic';
import type {
  Options as TextRedactorOptions,
  fields as textRedactorFields,
} from '@/tools/security/text-redactor/options';
import {
  adaptCalculator,
  adaptCustom,
  adaptFileConverter,
  adaptGenerator,
  adaptInspector,
  adaptTextTransform,
  encodeRemoteFile,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'security/argon2-hash': adaptInspector<typeof argon2Fields>(
    async ({ text }, options: Argon2Options, { signal }) => {
      if (options.mode === 'verify') {
        const parsed = parseArgon2Encoded(options.encoded);
        signal.throwIfAborted();
        const matches = await argon2Verify(text, options.encoded);
        return argon2VerifyReadout(parsed, matches);
      }
      const params = argon2ParamsFromOptions(options);
      signal.throwIfAborted();
      const result = await argon2Hash(text, params);
      return argon2HashReadout(result, options.salt === 'random');
    },
    { source: 'text' },
  ),

  'security/backup-codes-generator': adaptCustom((input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof backupCodesFields
    >;
    const rawCount = typeof input.count === 'number' ? input.count : 10;
    const amount = Math.min(100, Math.max(1, Math.floor(rawCount) || 1));
    const taken = new Set<string>();
    const results: string[] = [];
    for (let i = 0; i < amount; i += 1) {
      signal.throwIfAborted();
      results.push(generateCode(options, taken));
    }
    const joined = results.join('\n');
    return {
      data: { results, joined, strength: describeBackupStrength(options) },
      textSummary: joined,
    };
  }),

  'security/bcrypt-generator': adaptInspector<typeof bcryptFields>(
    async ({ text }, options: BcryptOptions, { signal }) => {
      if (options.mode === 'verify') {
        parseBcryptHash(options.hash);
        signal.throwIfAborted();
        const matches = await bcryptVerify(text, options.hash);
        return bcryptVerifyReadout(text, options.hash, matches);
      }
      signal.throwIfAborted();
      const hash = await bcryptHash(text, options.cost);
      return bcryptHashReadout(text, hash);
    },
    { source: 'text' },
  ),

  'security/certificate-decoder': adaptInspector(
    async ({ text, file }, _options, { signal }) => {
      const subject = file ? await readBytes(file) : text;
      signal.throwIfAborted();
      return decodeReadout(await decodeCertificates(subject, Date.now()));
    },
    { source: 'both' },
  ),

  'security/crypto-recipe-workbench': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as FieldValues<
      typeof cryptoRecipeFields
    >;
    const rawOpts = input.options ?? {};
    const limits = resolveLimits(tool.limits, tool.accepts);

    const files = extractRemoteFiles(input);
    const file = files[0];
    let bytes: Uint8Array;
    let inputName: string | null = null;
    if (file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      bytes = await readBytes(file);
      inputName = file.name;
    } else if (typeof input.text === 'string') {
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      bytes = new TextEncoder().encode(input.text);
    } else {
      throw new ToolError('Missing required "text" or "file" input.');
    }

    const steps =
      typeof rawOpts.recipe === 'string'
        ? toRecipe(loadRecipe(rawOpts.recipe, 1))
        : Array.isArray(rawOpts.steps)
          ? parseRecipe(JSON.stringify(rawOpts.steps))
          : toRecipe(sampleSteps(1));

    const run = await runRecipe(bytes, steps);
    signal.throwIfAborted();
    if (run.failure) {
      throw new ToolError(`Recipe step ${run.failure.step + 1} failed: ${run.failure.message}`);
    }

    const view = (options.view ?? 'auto') as ByteView;
    const utf8 = isUtf8(run.output);
    const preview = viewBytes(run.output, view, { maxBytes: 64 * 1024, utf8 });
    const summary = summarize(run, steps);
    const outName = resultFileName(inputName, steps, utf8);
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(run.output, utf8 ? 'text/plain' : 'application/octet-stream'),
    });
    let outputText: string | undefined;
    try {
      outputText = copyableResult(run.output, view, utf8);
    } catch {
      outputText = preview.text;
    }

    return {
      data: {
        summary,
        byteLength: run.output.byteLength,
        utf8,
        outputText,
        steps: run.steps.map((step) => ({
          status: step.status,
          byteLength: step.output?.byteLength ?? 0,
        })),
      },
      outputs: [outFile],
      textSummary: outputText,
    };
  }),

  'security/csp-generator': adaptCalculator<typeof cspFields>(cspReadout),

  'security/csr-generator': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as CsrOptions;
    const content = await requestContent(options);
    signal.throwIfAborted();
    const key = await generateRequestKey(options.keyType);
    signal.throwIfAborted();
    const signed = await signRequest(key, content);
    const readout = requestReadout(signed, options.keyType);
    const outputs = await Promise.all([
      encodeRemoteFile({
        name: signed.csrFilename,
        blob: bytesToBlob(new TextEncoder().encode(signed.csrPem), 'application/pkcs10'),
      }),
      encodeRemoteFile({
        name: signed.keyFilename,
        blob: bytesToBlob(new TextEncoder().encode(signed.keyPem), 'application/pkcs8'),
      }),
    ]);
    return {
      data: {
        csrPem: signed.csrPem,
        keyPem: signed.keyPem,
        csrFilename: signed.csrFilename,
        keyFilename: signed.keyFilename,
        subject: signed.subject,
        sans: signed.sans,
        signatureAlgorithm: signed.signatureAlgorithm,
        checkCommand: signed.checkCommand,
        readout,
      },
      outputs,
      textSummary: signed.csrPem,
    };
  }),

  'security/email-header-analyzer': adaptInspector(
    async ({ text, file }) => {
      if (file) {
        const head = await file.slice(0, HEAD_BYTES).text();
        return inspectHeaders(head, file.size > HEAD_BYTES);
      }
      return inspectHeaders(text);
    },
    { source: 'both' },
  ),

  'security/encrypt-file': adaptFileConverter<typeof encryptFileFields>({
    mode: 'each',
    convert: async (file, options: EncryptFileOptions, { signal, progress }) => {
      const keys = createKeyCache();
      try {
        return await encryptFileConvert(file, options, {
          keys,
          signal,
          onProgress: (fraction) => progress(fraction),
        });
      } finally {
        keys.clear();
      }
    },
  }),

  'security/encrypt-text': adaptTextTransform<typeof encryptTextFields>(
    async (input, options: EncryptTextOptions, signal) => {
      const keys = createKeyCache();
      try {
        return await encryptTextTransform(input, options, { keys, signal });
      } finally {
        keys.clear();
      }
    },
  ),

  'security/encrypted-share-link': adaptCustom(async (input, { tool }) => {
    const rawOpts = input.options ?? {};
    const mode = rawOpts.mode === 'open' ? 'open' : 'seal';
    const password = typeof rawOpts.password === 'string' ? rawOpts.password : null;
    const text = typeof input.text === 'string' ? input.text : '';
    const err = textLimitError(text, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;

    if (mode === 'open') {
      const fragment = typeof rawOpts.fragment === 'string' ? rawOpts.fragment : text;
      const parsed = parseFragment(fragment);
      if (!parsed) throw new ToolError('Missing or invalid encrypted share link fragment.');
      const note = await openNote(parsed, password);
      return {
        data: { mode: 'open', note, needsPassword: parsed.needsPassword },
        textSummary: note,
      };
    }

    const fragment = await sealNote(text, password && password.length > 0 ? password : null);
    return {
      data: { mode: 'seal', fragment },
      textSummary: fragment,
    };
  }),

  'security/exif-remover': adaptFileConverter<typeof exifRemoverFields>({
    mode: 'each',
    convert: async (file, options: ExifRemoverOptions, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return {
        name: file.name,
        blob: bytesToBlob(cleanImage(bytes, options), file.type || mimeFromName(file.name)),
      };
    },
  }),

  'security/exif-viewer': adaptInspector(
    async ({ file }, _options, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return inspectExif(bytes);
    },
    { source: 'file' },
  ),

  'security/hash-generator': adaptInspector<typeof hashGeneratorFields>(
    async ({ text, file }, options, { signal }) => {
      let digests: Digests;
      let size: number;
      if (file) {
        const hasher = createMultiHasher();
        const chunkBytes = 4 * 1024 * 1024;
        for (let offset = 0; offset < file.size; offset += chunkBytes) {
          signal.throwIfAborted();
          const chunk = new Uint8Array(await file.slice(offset, offset + chunkBytes).arrayBuffer());
          hasher.add(chunk);
        }
        digests = hasher.finish();
        size = file.size;
      } else {
        digests = hashText(text);
        size = Buffer.byteLength(text, 'utf8');
      }
      return hashReadout(digests, size, options);
    },
    { source: 'both' },
  ),

  'security/hash-identifier': adaptInspector(({ text }) => inspectHashId(text), {
    source: 'text',
  }),

  'security/homoglyph-detector': adaptInspector(({ text }) => inspectHomoglyph(text), {
    source: 'text',
  }),

  'security/jwk-pem-converter': adaptTextTransform<typeof jwkPemFields>(
    async (input, options: JwkPemOptions) => {
      const result = await jwkPemConvert(input, options);
      return {
        output: result.output,
        notice: result.private
          ? { tone: 'warn', text: 'Private key material included; handle with care.' }
          : { tone: 'info', text: `Converted ${result.count} key(s) (${result.direction}).` },
      };
    },
  ),

  'security/jwt-generator': adaptGenerator<typeof jwtFields>(
    async (options: JwtOptions) => (await signJwt(options)).token,
    { bulk: false },
  ),

  'security/key-pair-generator': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as KeyPairOptions;
    const material = await generateKeyMaterial(options.algorithm);
    signal.throwIfAborted();
    const formatted = await formatKeyPair(material, options.format, options.comment);
    const outputs = await Promise.all([
      encodeRemoteFile({
        name: formatted.publicFilename,
        blob: bytesToBlob(new TextEncoder().encode(formatted.publicKey), 'text/plain'),
      }),
      encodeRemoteFile({
        name: formatted.privateFilename,
        blob: bytesToBlob(new TextEncoder().encode(formatted.privateKey), 'text/plain'),
      }),
    ]);
    return {
      data: formatted,
      outputs,
      textSummary: `${formatted.fingerprint.label}: ${formatted.fingerprint.value}`,
    };
  }),

  'security/luhn-card-validator': adaptInspector(({ text }) => inspectLuhn(text), {
    source: 'text',
  }),

  'security/office-metadata-remover': adaptFileConverter<typeof officeCleanFields>({
    mode: 'each',
    convert: async (file, options: OfficeCleanOptions, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const cleaned = await cleanDocument(bytes, options);
      return {
        name: file.name,
        blob: bytesToBlob(cleaned, file.type || mimeFromName(file.name)),
      };
    },
  }),

  'security/passphrase-generator': adaptGenerator<typeof passphraseFields>(
    (options) => generatePassphrase(options),
    { bulk: { default: 1, max: 100 } },
  ),

  'security/password-generator': adaptGenerator<typeof passwordGeneratorFields>(
    (options) => generatePassword(options),
    { bulk: { default: 1, max: 100 } },
  ),

  'security/password-strength-checker': adaptInspector<typeof passwordStrengthFields>(
    async ({ text }, options: PasswordStrengthOptions, { signal }) => {
      const strength = await checkPasswordStrength(text, knownWords(options.known));
      signal.throwIfAborted();
      return strengthReadout(strength);
    },
    { source: 'text' },
  ),

  'security/pem-der-converter': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as PemDerOptions;
    const limits = resolveLimits(tool.limits, tool.accepts);
    const files = extractRemoteFiles(input);
    const file = files[0];
    let subject: string;
    if (file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      subject = inputFromBytes(await readBytes(file));
    } else if (typeof input.text === 'string') {
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      subject = input.text;
    } else {
      throw new ToolError('Missing required "text" or "file" input.');
    }
    signal.throwIfAborted();
    const conversion = convertPemDer(subject, options);
    return {
      data: {
        total: conversion.total,
        blocks: conversion.blocks.map((b) => ({
          index: b.index,
          kindName: b.kindName,
          pemLabel: b.pemLabel,
          pem: b.pem,
          base64: b.base64,
          readout: b.readout,
        })),
      },
      textSummary: conversion.blocks.map((b) => b.pem ?? b.base64).join('\n'),
    };
  }),

  'security/pin-generator': adaptGenerator<typeof pinFields>((options) => generatePin(options), {
    bulk: { default: 1, max: 100 },
  }),

  'security/random-bytes-generator': adaptGenerator<typeof randomBytesFields>(
    (options) => generateBytes(options),
    { bulk: { default: 1, max: 100 } },
  ),

  'security/random-string-generator': adaptGenerator<typeof randomStringFields>(
    (options) => generateString(options),
    { bulk: { default: 1, max: 500 } },
  ),

  'security/security-headers-analyzer': adaptInspector(({ text }) => inspectSecurityHeaders(text), {
    source: 'text',
  }),

  'security/ssh-key-fingerprint': adaptInspector(
    async ({ text, file }, _options, { signal }) => {
      const source = file ? await file.text() : text;
      signal.throwIfAborted();
      return fingerprintReadout(parseKeys(source));
    },
    { source: 'both' },
  ),

  'security/suspicious-url-analyzer': adaptInspector(
    async ({ text }) => analysisReadout(await analyzeUrl(text)),
    { source: 'text' },
  ),

  'security/text-redactor': adaptTextTransform<typeof textRedactorFields>(
    (input, options: TextRedactorOptions) => redactForDisplay(input, options),
  ),
};
