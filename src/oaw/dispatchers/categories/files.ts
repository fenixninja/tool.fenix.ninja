import { ToolError } from '@/lib/errors';
import { bytesToBlob, mimeFromName, readBytes } from '@/lib/files-basic';
import { admitFiles, fileLimitError, resolveLimits, textLimitError } from '@/lib/limits';
import { apkReadout, inspectApk } from '@/tools/files/apk-inspector/logic';
import { planRenames, type SourceFile } from '@/tools/files/batch-file-rename/logic';
import type { Options as BatchRenameOptions } from '@/tools/files/batch-file-rename/options';
import { applyMark } from '@/tools/files/bom-remover/logic';
import type { Options as BomOptions, fields as bomFields } from '@/tools/files/bom-remover/options';
import { hashBlob } from '@/tools/files/checksum-file-tool/digest';
import {
  createList,
  createReadout,
  listFileName,
  parseList,
  verifyList,
  verifyReadout,
} from '@/tools/files/checksum-file-tool/logic';
import type { Options as ChecksumOptions } from '@/tools/files/checksum-file-tool/options';
import {
  CHUNK_BYTES as DUMMY_CHUNK_BYTES,
  MAX_MEMORY_BYTES,
  contentSource,
  fileName as dummyFileName,
  mimeFor as dummyMimeFor,
  patternBytes,
  sizeInBytes,
} from '@/tools/files/dummy-file-generator/logic';
import type { Options as DummyFileOptions } from '@/tools/files/dummy-file-generator/options';
import {
  archiveFileName as encryptedZipArchiveName,
  buildEncryptedZip,
  checkPassword,
} from '@/tools/files/encrypted-zip-creator/logic';
import type {
  Options as EncryptedZipOptions,
  fields as encryptedZipFields,
} from '@/tools/files/encrypted-zip-creator/options';
import { compareFiles, comparisonReadout } from '@/tools/files/file-compare/logic';
import type { Options as FileCompareOptions } from '@/tools/files/file-compare/options';
import {
  HEAD_BYTES as FILE_HEAD_BYTES,
  TAIL_BYTES as FILE_TAIL_BYTES,
  inspectFile,
} from '@/tools/files/file-inspector/logic';
import type {
  Options as FileInspectorOptions,
  fields as fileInspectorFields,
} from '@/tools/files/file-inspector/options';
import { joinParts, splitFile } from '@/tools/files/file-splitter-joiner/logic';
import type {
  Options as SplitterOptions,
  fields as splitterFields,
} from '@/tools/files/file-splitter-joiner/options';
import {
  analyze as analyzeFolderSizes,
  type Entry as SizeEntry,
} from '@/tools/files/folder-size-analyzer/logic';
import type { Options as FolderSizeOptions } from '@/tools/files/folder-size-analyzer/options';
import { folderTree } from '@/tools/files/folder-tree-generator/logic';
import type { Options as FolderTreeOptions } from '@/tools/files/folder-tree-generator/options';
import {
  compress as gzipCompress,
  compressedName,
  decompress as gzipDecompress,
  decompressedName,
  planFor as gzipPlanFor,
} from '@/tools/files/gzip-tool/logic';
import type { Options as GzipOptions, fields as gzipFields } from '@/tools/files/gzip-tool/options';
import { pageRange, pageReadout } from '@/tools/files/hex-viewer/logic';
import type {
  Options as HexViewerOptions,
  fields as hexViewerFields,
} from '@/tools/files/hex-viewer/options';
import {
  buildIcsFromDraft,
  exportCalendar,
  parseIcs,
  slugifyFilename,
  type BuilderDraft,
} from '@/tools/files/ics-calendar-tool/logic';
import type { ExportFormat as IcsExportFormat } from '@/tools/files/ics-calendar-tool/options';
import type { fields as lineEndingFields } from '@/tools/files/line-ending-converter/options';
import type { fields as mimeTypeFields } from '@/tools/files/mime-type-lookup/options';
import {
  baseName as odtBaseName,
  htmlFile as odtHtmlFile,
  odtReadout,
  readOdt,
} from '@/tools/files/odt-viewer/logic';
import { inspectExecutable } from '@/tools/files/pe-elf-inspector/logic';
import { plistReadout, readPlistBytes, readPlistText } from '@/tools/files/plist-viewer/logic';
import type {
  Options as PlistOptions,
  fields as plistFields,
} from '@/tools/files/plist-viewer/options';
import {
  analyzeTextStats,
  buildOutputFilename,
  decodeBytes,
  detectEncoding,
  encodeText,
} from '@/tools/files/text-encoding-converter/logic';
import type { Options as EncodingOptions } from '@/tools/files/text-encoding-converter/options';
import { inspectTorrent } from '@/tools/files/torrent-file-inspector/logic';
import type {
  Options as TorrentOptions,
  fields as torrentFields,
} from '@/tools/files/torrent-file-inspector/options';
import { transform as vcfTransform } from '@/tools/files/vcf-contacts-converter/logic';
import type {
  Options as VcfOptions,
  fields as vcfFields,
} from '@/tools/files/vcf-contacts-converter/options';
import { extractZip } from '@/tools/files/zip-extractor/logic';
import {
  archiveFileName as zipArchiveName,
  createZipFromFiles,
} from '@/tools/files/zip-maker/logic';
import type { fields as zipMakerFields } from '@/tools/files/zip-maker/options';
import {
  adaptCustom,
  adaptFileConverter,
  adaptInspector,
  adaptTextTransform,
  encodeRemoteFile,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

export const dispatchers: Record<string, ToolDispatcher> = {
  'files/apk-inspector': adaptInspector(
    async ({ file }, _options, { signal }) => {
      if (!file) return { sections: [] };
      const report = await inspectApk(async (offset, length) => {
        signal.throwIfAborted();
        return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
      }, file.size);
      return apkReadout(report);
    },
    { source: 'file' },
  ),

  'files/batch-file-rename': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as BatchRenameOptions;
    const rawOpts = input.options ?? {};
    const files = extractRemoteFiles(input);
    const sources: SourceFile[] = Array.isArray(rawOpts.names)
      ? rawOpts.names
          .filter((n): n is string => typeof n === 'string' && n.length > 0)
          .map((name) => ({ name, lastModified: Date.now() }))
      : files.map((file) => ({ name: file.name, lastModified: file.lastModified }));
    if (sources.length === 0) {
      throw new ToolError('Provide "files" or "options.names" to plan file renames.');
    }
    const plan = planRenames(sources, options);
    return {
      data: plan,
      textSummary: plan.items.map((item) => `${item.from} -> ${item.to}`).join('\n'),
    };
  }),

  'files/bom-remover': adaptFileConverter<typeof bomFields>({
    mode: 'each',
    convert: async (file, options: BomOptions, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return {
        name: file.name,
        blob: bytesToBlob(applyMark(bytes, file.name, options), file.type || 'text/plain'),
      };
    },
  }),

  'files/checksum-file-tool': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as ChecksumOptions;
    const files = extractRemoteFiles(input);
    if (files.length === 0) throw new ToolError('Missing required "files" input.');
    const limits = resolveLimits(tool.limits, tool.accepts);
    const admitted = admitFiles(files, limits);
    if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');

    const batch = admitted.accepted.map((file) => ({ path: file.name, size: file.size }));
    const hashFile = async (index: number, algorithm: ChecksumOptions['algorithm']) => {
      const target = admitted.accepted[index];
      if (!target) return null;
      const digest = await hashBlob(target, algorithm);
      return digest ? digest.hex : null;
    };

    if (typeof input.text === 'string' && input.text.trim()) {
      const parsed = parseList(input.text);
      const verification = await verifyList(parsed, batch, hashFile, undefined, signal);
      const readout = verifyReadout(parsed, verification);
      return {
        data: { verification, readout },
        textSummary: readout.summary?.text ?? 'Checksum verification complete.',
      };
    }

    const created = await createList(
      batch,
      options.algorithm,
      options.style,
      hashFile,
      undefined,
      signal,
    );
    const readout = createReadout(created);
    const outFile = await encodeRemoteFile({
      name: listFileName(options.algorithm),
      blob: bytesToBlob(new TextEncoder().encode(created.text), 'text/plain'),
    });
    return {
      data: { list: created.text, algorithm: created.algorithm, readout },
      outputs: [outFile],
      textSummary: created.text,
    };
  }),

  'files/dummy-file-generator': adaptCustom(async (input, { tool, fields, signal }) => {
    const options = resolveOptions(fields, tool, input.options) as DummyFileOptions;
    const size = sizeInBytes(options.amount, options.unit);
    const maxRemoteBytes = Math.min(MAX_MEMORY_BYTES, 16 * 1024 * 1024);
    if (size > maxRemoteBytes) {
      throw new ToolError(
        `Remote dummy file generation is capped at ${maxRemoteBytes} bytes; use the browser tool for larger files.`,
      );
    }
    const pattern = options.fill === 'text' ? patternBytes(options.pattern) : null;
    const source = contentSource(size, options.fill, pattern);
    const out = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += DUMMY_CHUNK_BYTES) {
      signal.throwIfAborted();
      const chunk = source.chunk(offset);
      out.set(chunk, offset);
    }
    const name = dummyFileName(options.name, options.amount, options.unit, options.fill);
    const mime = dummyMimeFor(options.fill);
    const file = await encodeRemoteFile({ name, blob: bytesToBlob(out, mime) });
    return {
      data: { name, size, mimeType: mime },
      outputs: [file],
      textSummary: `Generated ${name} (${size} bytes)`,
    };
  }),

  'files/encrypted-zip-creator': adaptFileConverter<typeof encryptedZipFields>({
    mode: 'combine',
    combine: async (files, options: EncryptedZipOptions, { signal, progress }) => {
      checkPassword(options.password);
      const entries = files.map((file) => ({
        name: file.name,
        blob: file,
        lastModified: file.lastModified,
      }));
      const blob = await buildEncryptedZip(entries, options, progress, signal);
      return { name: encryptedZipArchiveName(options.name), blob };
    },
  }),

  'files/file-compare': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    if (files.length < 2) throw new ToolError('Provide two files in "files" to compare.');
    const limits = resolveLimits(tool.limits, tool.accepts);
    const admitted = admitFiles(files.slice(0, 2), limits);
    if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');
    const [a, b] = admitted.accepted;
    if (!a || !b) throw new ToolError('Two valid files are required.');
    const options = resolveOptions(fields, tool, input.options) as FileCompareOptions;
    const result = await compareFiles(a, b, options, undefined, signal);
    const readout = comparisonReadout(result, { a: a.name, b: b.name });
    return {
      data: {
        identical: result.identical,
        sizeA: result.sizeA,
        sizeB: result.sizeB,
        firstDifference: result.firstDifference,
        differingBytes: result.differingBytes,
        sha256A: result.sha256A,
        sha256B: result.sha256B,
        readout,
      },
      textSummary: readout.summary?.text ?? 'Comparison complete.',
    };
  }),

  'files/file-inspector': adaptInspector<typeof fileInspectorFields>(
    async ({ file }, options: FileInspectorOptions, { signal }) => {
      if (!file) return { sections: [] };
      const slice = async (start: number, end: number) =>
        new Uint8Array(await file.slice(start, end).arrayBuffer());
      const head = await slice(0, FILE_HEAD_BYTES);
      const tail =
        file.size <= FILE_HEAD_BYTES ? head : await slice(file.size - FILE_TAIL_BYTES, file.size);
      signal.throwIfAborted();
      return inspectFile(
        {
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          browserType: file.type,
        },
        head,
        tail,
        options,
      );
    },
    { source: 'file' },
  ),

  'files/file-splitter-joiner': adaptFileConverter<typeof splitterFields>({
    mode: 'combine',
    combine: async (files, options: SplitterOptions, { signal, progress }) => {
      const hooks = { signal, progress };
      if (options.mode === 'join') return await joinParts(files, hooks);
      const outputs = [];
      for (const file of files) {
        outputs.push(...(await splitFile(file, options, hooks)));
      }
      return outputs;
    },
  }),

  'files/folder-size-analyzer': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FolderSizeOptions;
    const rawOpts = input.options ?? {};
    const files = extractRemoteFiles(input);
    const entries: SizeEntry[] = Array.isArray(rawOpts.entries)
      ? (rawOpts.entries as SizeEntry[]).filter(
          (e) => e && typeof e.path === 'string' && typeof e.size === 'number',
        )
      : files.map((file) => ({ path: file.name, size: file.size }));
    if (entries.length === 0) {
      throw new ToolError('Provide "files" or "options.entries" ({ path, size }[]).');
    }
    const readout = analyzeFolderSizes(entries, options);
    return {
      data: { readout },
      textSummary: readout.summary?.text ?? 'Folder size analysis complete.',
    };
  }),

  'files/folder-tree-generator': adaptCustom((input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as FolderTreeOptions;
    const rawOpts = input.options ?? {};
    const files = extractRemoteFiles(input);
    const scanFiles = Array.isArray(rawOpts.files)
      ? (rawOpts.files as Array<{ path: string; size?: number }>).map((f) => ({
          path: String(f.path),
          size: typeof f.size === 'number' ? f.size : 0,
        }))
      : files.map((f) => ({ path: f.name, size: f.size }));
    const scanFolders = Array.isArray(rawOpts.folders)
      ? rawOpts.folders.filter((f): f is string => typeof f === 'string')
      : [];
    const result = folderTree({ files: scanFiles, folders: scanFolders }, options);
    return {
      data: result,
      textSummary: result.text,
    };
  }),

  'files/gzip-tool': adaptFileConverter<typeof gzipFields>({
    mode: 'each',
    convert: async (file, options: GzipOptions, { signal, progress }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const plan = gzipPlanFor(bytes, file.name, options);
      if (plan.direction === 'compress') {
        const chunks = await gzipCompress(
          { bytes, name: file.name, lastModified: file.lastModified },
          plan.format,
          options,
          { signal, progress: (fraction) => progress(fraction) },
        );
        const type = plan.format === 'gzip' ? 'application/gzip' : 'application/octet-stream';
        return {
          name: compressedName(file.name, plan.format),
          blob: new Blob(chunks as Uint8Array<ArrayBuffer>[], { type }),
        };
      }
      const result = await gzipDecompress(bytes, plan.format, file.name, {
        signal,
        progress: (fraction) => progress(fraction),
      });
      return {
        name: decompressedName(file.name, result.storedName),
        blob: new Blob(result.chunks as Uint8Array<ArrayBuffer>[], {
          type: 'application/octet-stream',
        }),
      };
    },
  }),

  'files/hex-viewer': adaptInspector<typeof hexViewerFields>(
    async ({ file }, options: HexViewerOptions, { signal }) => {
      if (!file) return { sections: [] };
      const cursor = 0;
      const pageSize = Number(options.pageSize) || 256;
      const range = pageRange(cursor, file.size, pageSize);
      const bytes = new Uint8Array(await file.slice(range.start, range.end).arrayBuffer());
      signal.throwIfAborted();
      return pageReadout({
        bytes,
        start: range.start,
        size: file.size,
        cursor,
        selectionLength: 1,
        options,
      });
    },
    { source: 'file' },
  ),

  'files/ics-calendar-tool': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as Record<string, unknown>;
    const rawOpts = input.options ?? {};
    const limits = resolveLimits(tool.limits, tool.accepts);
    const files = extractRemoteFiles(input);
    const file = files[0];

    if (options.mode === 'create' || rawOpts.draft) {
      const draft: BuilderDraft = {
        summary: 'Team Sync',
        allDay: false,
        startDate: '2026-07-15',
        startTime: '10:00',
        endDate: '2026-07-15',
        endTime: '11:00',
        timezone: 'UTC',
        location: '',
        organizer: '',
        attendees: '',
        repeat: 'NONE',
        repeatCount: 4,
        reminder: '-PT15M',
        url: '',
        description: '',
        ...(rawOpts.draft && typeof rawOpts.draft === 'object'
          ? (rawOpts.draft as Partial<BuilderDraft>)
          : undefined),
      };
      const built = buildIcsFromDraft(draft);
      if (!built.ok) throw new ToolError(built.error);
      const filename = `${slugifyFilename(draft.summary, 'event')}.ics`;
      const outFile = await encodeRemoteFile({
        name: filename,
        blob: bytesToBlob(new TextEncoder().encode(built.ics), 'text/calendar'),
      });
      return {
        data: { ics: built.ics, filename },
        outputs: [outFile],
        textSummary: built.ics,
      };
    }

    let text: string;
    if (file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      text = await file.text();
    } else if (typeof input.text === 'string' && input.text.trim()) {
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      text = input.text;
    } else {
      throw new ToolError(
        'Provide an .ics "file" or "text" to inspect, or options.draft to create.',
      );
    }

    const parsed = parseIcs(text);
    if (!parsed.ok) throw new ToolError(parsed.error);
    const exportFmt = (
      typeof options.exportFormat === 'string' ? options.exportFormat : 'ics'
    ) as IcsExportFormat;
    const exported = exportCalendar(parsed.calendar, exportFmt);
    return {
      data: { calendar: parsed.calendar, exported: exported.content },
      textSummary: exported.content,
    };
  }),

  'files/line-ending-converter': adaptFileConverter<typeof lineEndingFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const { convertEndings } = await import('@/tools/files/line-ending-converter/logic');
      return {
        name: file.name,
        blob: bytesToBlob(convertEndings(bytes, file.name, options), file.type || 'text/plain'),
      };
    },
  }),

  'files/mime-type-lookup': adaptInspector<typeof mimeTypeFields>(
    async ({ text }) => {
      const { lookup } = await import('@/tools/files/mime-type-lookup/logic');
      return lookup(text);
    },
    { source: 'text' },
  ),

  'files/odt-viewer': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required .odt "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const bytes = await readBytes(file);
    signal.throwIfAborted();
    const doc = await readOdt(bytes);
    const readout = odtReadout(doc);
    const html = odtHtmlFile(doc, odtBaseName(file.name));
    const outFile = await encodeRemoteFile({
      name: `${odtBaseName(file.name)}.html`,
      blob: bytesToBlob(new TextEncoder().encode(html), 'text/html'),
    });
    return {
      data: {
        meta: doc.meta,
        stats: doc.stats,
        text: doc.text,
        readout,
      },
      outputs: [outFile],
      textSummary: doc.text,
    };
  }),

  'files/pe-elf-inspector': adaptInspector(
    async ({ file }, _options, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return inspectExecutable(bytes);
    },
    { source: 'file' },
  ),

  'files/plist-viewer': adaptInspector<typeof plistFields>(
    async ({ text, file }, options: PlistOptions, { signal }) => {
      if (file) {
        const bytes = await readBytes(file);
        signal.throwIfAborted();
        return plistReadout(readPlistBytes(bytes), options);
      }
      if (!text.trim()) return { sections: [] };
      return plistReadout(readPlistText(text), options);
    },
    { source: 'both' },
  ),

  'files/text-encoding-converter': adaptCustom(async (input, { tool, fields }) => {
    const options = resolveOptions(fields, tool, input.options) as EncodingOptions;
    const limits = resolveLimits(tool.limits, tool.accepts);
    const files = extractRemoteFiles(input);
    const file = files[0];

    let bytes: Uint8Array;
    let sourceName = 'text.txt';
    if (file) {
      const err = fileLimitError(file, limits);
      if (err) throw err;
      bytes = await readBytes(file);
      sourceName = file.name;
    } else if (typeof input.text === 'string') {
      const err = textLimitError(input.text, limits);
      if (err) throw err;
      bytes = new TextEncoder().encode(input.text);
    } else {
      throw new ToolError('Missing required "text" or "file" input.');
    }

    const detection = detectEncoding(bytes);
    const usedSource =
      options.sourceEncoding === 'auto' ? detection.encoding : options.sourceEncoding;
    const decoded = decodeBytes(bytes, usedSource);
    const encoded = encodeText(decoded.text, options.targetEncoding, options.fallback);
    const stats = analyzeTextStats(decoded.text);
    const outName = buildOutputFilename(sourceName, options.targetEncoding);
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(encoded.bytes, 'text/plain'),
    });

    return {
      data: {
        detection,
        usedEncoding: decoded.usedEncoding,
        hadInvalidBytes: decoded.hadInvalidBytes,
        stats,
        unmappableCount: encoded.unmappableCount,
        bomLength: encoded.bomLength,
        decodedText: decoded.text,
      },
      outputs: [outFile],
      textSummary: decoded.text,
    };
  }),

  'files/torrent-file-inspector': adaptInspector<typeof torrentFields>(
    async ({ file }, options: TorrentOptions, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return inspectTorrent(bytes, options);
    },
    { source: 'file' },
  ),

  'files/vcf-contacts-converter': adaptTextTransform<typeof vcfFields>(
    (input, options: VcfOptions) => vcfTransform(input, options),
  ),

  'files/zip-extractor': adaptFileConverter({
    mode: 'each',
    convert: async (file, _options, { signal }) => {
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      const extracted = await extractZip(bytes);
      return extracted.map((entry) => ({
        name: entry.path,
        blob: bytesToBlob(entry.data, mimeFromName(entry.path)),
      }));
    },
  }),

  'files/zip-maker': adaptFileConverter<typeof zipMakerFields>({
    mode: 'combine',
    combine: async (files, options, { signal, progress }) => {
      const blob = await createZipFromFiles(files, options.level, {
        signal,
        onProgress: progress,
      });
      return { name: zipArchiveName(options.name), blob };
    },
  }),
};
