import type * as PdfLibModule from 'pdf-lib';
import type { PDFDict, PDFDocument, PDFObject, PDFPage, PDFRef, PDFStream } from 'pdf-lib';
import { fillPdfForm, readPdfForm, type FieldFill, type FillOptions } from '@/engines/pdf-form';
import { readGeometry as readPdfDocumentGeometry } from '@/engines/pdf-geometry';
import { assemblePages, copyPages } from '@/engines/pdf-pages/assemble';
import {
  MAX_PAGE_SIDE,
  MIN_PAGE_SIDE,
  addSource,
  livePages,
  removeEntries,
  reverseEntries,
  turnEntries,
  type PageList,
  type PlannedPage,
  type Turn,
} from '@/engines/pdf-pages/page-model';
import { parsePageRanges } from '@/engines/pdf-pages/ranges';
import { ToolError } from '@/lib/errors';
import { baseName, bytesToBlob, mimeFromName, readBytes, uniqueNames } from '@/lib/files-basic';
import { admitFiles, fileLimitError, resolveLimits } from '@/lib/limits';
import type { fields as addPdfMarginsFields } from '@/tools/pdf/add-pdf-margins/options';
import type { fields as duplicatePdfPagesFields } from '@/tools/pdf/duplicate-pdf-pages/options';
import type { fields as extractPdfPagesFields } from '@/tools/pdf/extract-pdf-pages/options';
import { filledName, fillableFields } from '@/tools/pdf/fill-pdf-form/logic';
import type { Options as FillPdfFormOptions } from '@/tools/pdf/fill-pdf-form/options';
import type { fields as insertBlankPdfPagesFields } from '@/tools/pdf/insert-blank-pdf-pages/options';
import { pageCopier } from '@/tools/pdf/merge-pdf/copy-pages';
import { checkPdf } from '@/tools/pdf/pdf-accessibility-checker/logic';
import {
  outputName as bookmarksOutputName,
  readOutline,
  writeOutline,
  type Entry as BookmarkEntry,
} from '@/tools/pdf/pdf-bookmarks-editor/logic';
import { formCsv, formJson, formReadout } from '@/tools/pdf/pdf-form-fields-inspector/logic';
import type { Options as PdfMetadataOptions } from '@/tools/pdf/pdf-metadata-editor/options';
import { countFile, countsReadout } from '@/tools/pdf/pdf-page-counter/logic';
import { dimensionsReadout } from '@/tools/pdf/pdf-page-dimensions/logic';
import type {
  Options as DimensionsOptions,
  fields as dimensionsFields,
} from '@/tools/pdf/pdf-page-dimensions/options';
import { inspectView } from '@/tools/pdf/pdf-structure-inspector/logic';
import type {
  Options as StructureOptions,
  fields as structureFields,
} from '@/tools/pdf/pdf-structure-inspector/options';
import type { fields as resizePdfPagesFields } from '@/tools/pdf/resize-pdf-pages/options';
import type { fields as rotatePdfFields } from '@/tools/pdf/rotate-pdf/options';
import type { fields as splitPdfFields } from '@/tools/pdf/split-pdf/options';
import {
  adaptCustom,
  adaptFileConverter,
  adaptInspector,
  encodeRemoteFile,
  extractRemoteFiles,
  resolveOptions,
} from '../adapters';
import type { ToolDispatcher } from '../types';

type PdfLib = typeof PdfLibModule;

async function openPdfNode(
  data: Uint8Array | ArrayBuffer,
  name?: string,
): Promise<{ lib: PdfLib; pdf: PDFDocument }> {
  const lib = await import('pdf-lib');
  let pdf: PDFDocument;
  try {
    pdf = await lib.PDFDocument.load(data, { updateMetadata: false, throwOnInvalidObject: true });
  } catch (cause) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    if (/encrypt/i.test(msg)) {
      throw new ToolError(
        name
          ? `"${name}" is encrypted and cannot be processed remotely.`
          : 'This PDF is encrypted and cannot be processed remotely.',
        { cause },
      );
    }
    throw new ToolError(
      name ? `"${name}" could not be read as a valid PDF.` : 'Could not read PDF file.',
      { cause },
    );
  }
  if (pdf.getPageCount() < 1) {
    throw new ToolError('This PDF contains no pages.');
  }
  return { lib, pdf };
}

async function savePdfNode(pdf: PDFDocument): Promise<Uint8Array<ArrayBuffer>> {
  return (await pdf.save()) as Uint8Array<ArrayBuffer>;
}

function pdfFileNameNode(original: string, suffix: string): string {
  const stem = original.replace(/\.pdf$/i, '').trim() || 'document';
  return `${stem}-${suffix}.pdf`;
}

function normalizeRotation(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  return (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
}

type Box = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };
type Sides = { top: number; right: number; bottom: number; left: number };

const POINTS_PER: Record<'mm' | 'in' | 'pt', number> = { mm: 72 / 25.4, in: 72, pt: 1 };

function toPoints(value: number, unit: 'mm' | 'in' | 'pt'): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new ToolError('Length values must be non-negative finite numbers.');
  }
  return value * POINTS_PER[unit];
}

function checkPageSize(size: Size): void {
  if (size.width > 14_400 + 1e-6 || size.height > 14_400 + 1e-6) {
    throw new ToolError('Resulting PDF page dimensions exceed the 200-inch maximum.');
  }
  if (!(size.width >= 3 - 1e-6) || !(size.height >= 3 - 1e-6)) {
    throw new ToolError('Resulting PDF page dimensions are below the minimum size.');
  }
}

function normalizeBox(box: Box): Box {
  return {
    x: Math.min(box.x, box.x + box.width),
    y: Math.min(box.y, box.y + box.height),
    width: Math.abs(box.width),
    height: Math.abs(box.height),
  };
}

function intersectBoxes(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function displayedSize(size: Size, rotation: number): Size {
  return normalizeRotation(rotation) % 180 === 0
    ? { width: size.width, height: size.height }
    : { width: size.height, height: size.width };
}

function unrotateSides(sides: Sides, rotation: number): Sides {
  const { top, right, bottom, left } = sides;
  switch (normalizeRotation(rotation)) {
    case 90:
      return { left: top, top: right, right: bottom, bottom: left };
    case 180:
      return { bottom: top, left: right, top: bottom, right: left };
    case 270:
      return { right: top, bottom: right, left: bottom, top: left };
    default:
      return { top, right, bottom, left };
  }
}

function readPageGeometry(page: PDFPage): { media: Box; visible: Box; rotation: number } {
  const media = normalizeBox(page.getMediaBox());
  const crop = normalizeBox(page.getCropBox());
  return {
    media,
    visible: intersectBoxes(media, crop) ?? media,
    rotation: normalizeRotation(page.getRotation().angle),
  };
}

async function reshapePageNode(
  lib: PdfLib,
  page: PDFPage,
  options: { box: Box; clip: Box; transform?: { scale: number; dx: number; dy: number } },
): Promise<void> {
  const { PDFArray, PDFContentStream, PDFDict, PDFName, PDFNumber } = lib;
  const transform = options.transform ?? { scale: 1, dx: 0, dy: 0 };
  const { context } = page.doc;
  const { clip, box } = options;

  page.node.normalize();
  const contents = page.node.Contents();
  page.node.set(
    PDFName.Contents,
    contents instanceof PDFArray ? contents.clone(context) : context.obj([]),
  );
  const start = [lib.pushGraphicsState()];
  if (transform.scale !== 1 || transform.dx !== 0 || transform.dy !== 0) {
    start.push(
      lib.concatTransformationMatrix(
        transform.scale,
        0,
        0,
        transform.scale,
        transform.dx,
        transform.dy,
      ),
    );
  }
  start.push(lib.rectangle(clip.x, clip.y, clip.width, clip.height), lib.clip(), lib.endPath());
  const startRef = context.register(PDFContentStream.of(context.obj({}), start));
  const endRef = context.register(PDFContentStream.of(context.obj({}), [lib.popGraphicsState()]));
  page.node.wrapContentStreams(startRef, endRef);

  const move = (list: unknown) => {
    if (!(list instanceof PDFArray)) return;
    for (let index = 0; index + 1 < list.size(); index += 2) {
      const x = list.lookup(index);
      const y = list.lookup(index + 1);
      if (!(x instanceof PDFNumber) || !(y instanceof PDFNumber)) continue;
      list.set(index, PDFNumber.of(transform.scale * x.asNumber() + transform.dx));
      list.set(index + 1, PDFNumber.of(transform.scale * y.asNumber() + transform.dy));
    }
  };
  const annots = page.node.Annots();
  for (let index = 0; annots && index < annots.size(); index += 1) {
    const annot = annots.lookup(index);
    if (!(annot instanceof PDFDict)) continue;
    for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
      move(annot.lookup(PDFName.of(key)));
    }
    const ink = annot.lookup(PDFName.of('InkList'));
    for (let stroke = 0; ink instanceof PDFArray && stroke < ink.size(); stroke += 1) {
      move(ink.lookup(stroke));
    }
    const rd = annot.lookup(PDFName.of('RD'));
    if (rd instanceof PDFArray && transform.scale !== 1) {
      rd.scalePDFNumbers(transform.scale, transform.scale);
    }
  }

  page.setMediaBox(box.x, box.y, box.width, box.height);
  page.setCropBox(box.x, box.y, box.width, box.height);
  for (const name of ['BleedBox', 'TrimBox', 'ArtBox']) {
    page.node.delete(PDFName.of(name));
  }
}

async function writeComposedPagesNode(
  sources: Array<{ id: string; name: string; data: Uint8Array }>,
  parts: readonly (readonly PlannedPage[])[],
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const byId = new Map(sources.map((source) => [source.id, source]));
  const opened = new Map<string, PDFDocument>();
  let pdfLib: PdfLib | null = null;
  for (const part of parts) {
    if (part.length === 0) throw new ToolError('Cannot produce an empty PDF part.');
    for (const page of part) {
      if ('blank' in page || opened.has(page.source)) continue;
      const source = byId.get(page.source);
      if (!source) throw new ToolError(`Missing source "${page.source}".`);
      signal.throwIfAborted();
      const loaded = await openPdfNode(source.data, source.name);
      pdfLib = loaded.lib;
      opened.set(page.source, loaded.pdf);
    }
  }
  const lib = pdfLib ?? (await import('pdf-lib'));
  const written: Uint8Array<ArrayBuffer>[] = [];
  for (const part of parts) {
    signal.throwIfAborted();
    const real: { document: PDFDocument; index: number; turn?: Turn }[] = [];
    for (const page of part) {
      if ('blank' in page) {
        const { width, height } = page.blank;
        if (
          width < MIN_PAGE_SIDE ||
          width > MAX_PAGE_SIDE ||
          height < MIN_PAGE_SIDE ||
          height > MAX_PAGE_SIDE
        ) {
          throw new ToolError(`Invalid blank page dimensions: ${width}x${height} pt.`);
        }
      } else {
        const doc = opened.get(page.source);
        if (!doc) throw new ToolError(`Missing source "${page.source}".`);
        real.push({ document: doc, index: page.pageIndex, turn: page.turn });
      }
    }
    const target = await assemblePages(real, { signal });
    for (const [at, page] of target.getPages().entries()) {
      const turn = real[at]?.turn ?? 0;
      if (turn !== 0) {
        page.setRotation(lib.degrees(normalizeRotation(page.getRotation().angle + turn)));
      }
    }
    for (const [pos, page] of part.entries()) {
      if ('blank' in page) target.insertPage(pos, [page.blank.width, page.blank.height]);
    }
    written.push(await savePdfNode(target));
  }
  return written;
}

export const dispatchers: Record<string, ToolDispatcher> = {
  'pdf/add-pdf-margins': adaptFileConverter<typeof addPdfMarginsFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const sides: Sides = {
        top: toPoints(options.top, options.unit),
        right: toPoints(options.right, options.unit),
        bottom: toPoints(options.bottom, options.unit),
        left: toPoints(options.left, options.unit),
      };
      if (sides.top + sides.right + sides.bottom + sides.left === 0) {
        throw new ToolError('Enter at least one non-zero margin.');
      }
      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      for (const [index, page] of pdf.getPages().entries()) {
        signal.throwIfAborted();
        const geometry = readPageGeometry(page);
        const shown =
          options.mirror && index % 2 === 1
            ? { ...sides, left: sides.right, right: sides.left }
            : sides;
        const own = unrotateSides(shown, geometry.rotation);
        const box: Box = {
          x: geometry.visible.x - own.left,
          y: geometry.visible.y - own.bottom,
          width: geometry.visible.width + own.left + own.right,
          height: geometry.visible.height + own.top + own.bottom,
        };
        checkPageSize(displayedSize(box, geometry.rotation));
        await reshapePageNode(lib, page, { box, clip: geometry.visible });
      }
      return {
        name: pdfFileNameNode(file.name, 'margins'),
        blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
      };
    },
  }),

  'pdf/delete-pdf-pages': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const rawOpts = input.options ?? {};
    const pagesSpec = typeof rawOpts.pages === 'string' ? rawOpts.pages : '1';
    const data = await readBytes(file);
    const { pdf } = await openPdfNode(data, file.name);
    const pageCount = pdf.getPageCount();
    const toRemove = parsePageRanges(pagesSpec, pageCount, {
      allowDuplicates: true,
      allowDescending: true,
    });
    let list: PageList = addSource(
      { pages: [], selected: new Set(), anchor: null, sources: [], minted: 0 },
      's0',
      pageCount,
    );
    const removeIds = toRemove
      .map((idx) => list.pages[idx]?.id)
      .filter((id): id is string => Boolean(id));
    list = removeEntries(list, removeIds);
    const kept = livePages(list);
    if (kept.length === 0) throw new ToolError('Cannot delete every page of a PDF.');
    const planned: PlannedPage[] = kept.map((entry) => ({
      source: 's0',
      pageIndex: entry.pageIndex,
      turn: entry.rotation,
    }));
    const [outBytes] = await writeComposedPagesNode(
      [{ id: 's0', name: file.name, data }],
      [planned],
      signal,
    );
    const outName = pdfFileNameNode(file.name, 'pages-deleted');
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(outBytes!, 'application/pdf'),
    });
    return {
      data: { removedCount: pageCount - kept.length, keptCount: kept.length },
      outputs: [outFile],
      textSummary: `Deleted ${pageCount - kept.length} page(s); ${kept.length} page(s) kept.`,
    };
  }),

  'pdf/duplicate-pdf-pages': adaptFileConverter<typeof duplicatePdfPagesFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const { pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const pageCount = pdf.getPageCount();
      const chosen = new Set(
        parsePageRanges(options.pages, pageCount, { allowDuplicates: true, allowDescending: true }),
      );
      const total = pageCount + chosen.size * options.copies;
      if (total > 10_000) throw new ToolError(`Output exceeds maximum of 10,000 pages (${total}).`);
      const order: number[] = [];
      for (let i = 0; i < pageCount; i += 1) {
        order.push(i);
        if (options.placement === 'after' && chosen.has(i)) {
          for (let c = 0; c < options.copies; c += 1) order.push(i);
        }
      }
      if (options.placement === 'end') {
        const sorted = [...chosen].sort((a, b) => a - b);
        for (let c = 0; c < options.copies; c += 1) order.push(...sorted);
      }
      const result = await copyPages(pdf, order, { signal });
      return {
        name: pdfFileNameNode(file.name, 'duplicated'),
        blob: bytesToBlob(await savePdfNode(result), 'application/pdf'),
      };
    },
  }),

  'pdf/extract-pdf-pages': adaptFileConverter<typeof extractPdfPagesFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const { pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const pageCount = pdf.getPageCount();
      const spec = options.select === 'list' ? options.pages : options.select;
      const listed = parsePageRanges(spec, pageCount, {
        allowDuplicates: true,
        allowDescending: true,
      });
      let chosen = listed;
      if (options.mode === 'remove') {
        const removed = new Set(listed);
        chosen = Array.from({ length: pageCount }, (_, i) => i).filter((i) => !removed.has(i));
        if (chosen.length === 0) throw new ToolError('Cannot remove all pages from the PDF.');
      }
      const indices = options.reverse ? [...chosen].reverse() : chosen;
      const result = await copyPages(pdf, indices, { signal });
      return {
        name: pdfFileNameNode(file.name, options.mode === 'remove' ? 'removed' : 'extracted'),
        blob: bytesToBlob(await savePdfNode(result), 'application/pdf'),
      };
    },
  }),

  'pdf/fill-pdf-form': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as FillPdfFormOptions;
    const bytes = await readBytes(file);
    const form = await readPdfForm(bytes);
    signal.throwIfAborted();

    const rawOpts = input.options ?? {};
    const rawFills =
      rawOpts.values && typeof rawOpts.values === 'object' && !Array.isArray(rawOpts.values)
        ? (rawOpts.values as Record<string, unknown>)
        : {};
    const fillable = new Set(fillableFields(form).map((f) => f.name));
    const fills: FieldFill[] = [];
    for (const [name, value] of Object.entries(rawFills)) {
      if (!fillable.has(name)) continue;
      if (
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        value === null ||
        (Array.isArray(value) && value.every((x) => typeof x === 'string'))
      ) {
        fills.push({ name, value: value as FieldFill['value'] });
      }
    }

    const fillOpts: FillOptions = {
      flatten: options.flatten,
    };
    const result = await fillPdfForm(bytes, fills, fillOpts);
    signal.throwIfAborted();
    const outName = filledName(file.name, options.flatten);
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(result.bytes, 'application/pdf'),
    });
    return {
      data: {
        name: outName,
        appliedFills: fills.length,
        readerDrawn: result.readerDrawn,
        fieldCount: form.fields.length,
      },
      outputs: [outFile],
      textSummary: `Filled ${fills.length} field(s) into ${outName}.`,
    };
  }),

  'pdf/insert-blank-pdf-pages': adaptFileConverter<typeof insertBlankPdfPagesFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const pages = pdf.getPages();
      const pageCount = pages.length;
      const slots = new Array<number>(pageCount + 1).fill(0);
      if (options.mode === 'pad') {
        const multiple = Number(options.padTo);
        const remainder = pageCount % multiple;
        if (remainder === 0)
          throw new ToolError(`Document already has a multiple of ${multiple} pages.`);
        slots[pageCount] = multiple - remainder;
      } else if (options.mode === 'every') {
        if (options.interval > pageCount) {
          throw new ToolError(`Interval (${options.interval}) exceeds page count (${pageCount}).`);
        }
        for (let p = options.interval; p <= pageCount; p += options.interval) {
          slots[p] = options.count;
        }
      } else {
        const chosen = new Set(
          parsePageRanges(options.pages, pageCount, {
            allowDuplicates: true,
            allowDescending: true,
          }),
        );
        const shift = options.mode === 'after' ? 1 : 0;
        for (const index of chosen) slots[index + shift] = options.count;
      }
      const added = slots.reduce((s, v) => s + v, 0);
      if (pageCount + added > 10_000) throw new ToolError('Output exceeds 10,000 pages.');

      for (let slot = slots.length - 1; slot >= 0; slot -= 1) {
        const blanks = slots[slot] ?? 0;
        if (blanks === 0) continue;
        signal.throwIfAborted();
        const like = pages[Math.max(0, slot - 1)];
        if (!like) continue;
        const { width, height } = like.getCropBox();
        const rotation = like.getRotation().angle;
        for (let c = 0; c < blanks; c += 1) {
          const blank = pdf.insertPage(slot, [width, height]);
          if (rotation % 360 !== 0) blank.setRotation(lib.degrees(rotation));
        }
      }
      return {
        name: pdfFileNameNode(file.name, 'blank-pages'),
        blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
      };
    },
  }),

  'pdf/merge-pdf': adaptFileConverter({
    mode: 'combine',
    minFiles: 2,
    combine: async (files, _options, { signal }) => {
      const { lib, pdf: merged } = await (async () => {
        const l = await import('pdf-lib');
        return { lib: l, pdf: await l.PDFDocument.create() };
      })();
      void lib;
      for (const file of files) {
        signal.throwIfAborted();
        const { pdf: source } = await openPdfNode(await readBytes(file), file.name);
        const copy = await pageCopier(source);
        for (const page of copy(merged, source.getPageIndices())) merged.addPage(page);
      }
      if (merged.getPageCount() === 0) throw new ToolError('The PDFs contain no pages.');
      const first = (files[0]?.name ?? 'document').replace(/\.pdf$/i, '');
      return {
        name: `${first}-merged.pdf`,
        blob: bytesToBlob(await savePdfNode(merged), 'application/pdf'),
      };
    },
  }),

  'pdf/pdf-accessibility-checker': adaptInspector(
    async ({ file }, _options, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return await checkPdf(bytes, file.name);
    },
    { source: 'file' },
  ),

  'pdf/pdf-attachment-extractor': adaptFileConverter({
    mode: 'each',
    convert: async (file, _options, { signal }) => {
      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();

      const found: Array<{ name: string; stream: PDFStream }> = [];
      const seen = new Set<PDFRef | PDFStream>();
      const decodeText = (v: PDFObject | undefined) =>
        v instanceof lib.PDFString || v instanceof lib.PDFHexString ? v.decodeText() : undefined;

      const addSpec = (spec: PDFObject | undefined, fallback?: string) => {
        const dict = pdf.context.lookup(spec);
        if (!(dict instanceof lib.PDFDict)) return;
        const ef = dict.lookup(lib.PDFName.of('EF'));
        if (!(ef instanceof lib.PDFDict)) return;
        for (const key of ['UF', 'F', 'DOS', 'Mac', 'Unix']) {
          const raw = ef.get(lib.PDFName.of(key));
          const stream = pdf.context.lookup(raw);
          if (!(stream instanceof lib.PDFStream)) continue;
          const id = raw instanceof lib.PDFRef ? raw : stream;
          if (seen.has(id)) return;
          seen.add(id);
          const name =
            decodeText(dict.lookup(lib.PDFName.of('UF'))) ??
            decodeText(dict.lookup(lib.PDFName.of('F'))) ??
            fallback ??
            `attachment-${found.length + 1}`;
          found.push({ name, stream });
          return;
        }
      };

      const names = pdf.catalog.lookup(lib.PDFName.of('Names'));
      const tree =
        names instanceof lib.PDFDict ? names.lookup(lib.PDFName.of('EmbeddedFiles')) : undefined;
      if (tree instanceof lib.PDFDict) {
        const stack: PDFDict[] = [tree];
        const visited = new Set<PDFDict>();
        while (stack.length > 0) {
          const node = stack.pop()!;
          if (visited.has(node)) continue;
          visited.add(node);
          const arr = node.lookup(lib.PDFName.of('Names'));
          if (arr instanceof lib.PDFArray) {
            for (let i = 0; i + 1 < arr.size(); i += 2) {
              addSpec(arr.get(i + 1), decodeText(arr.lookup(i)));
            }
          }
          const kids = node.lookup(lib.PDFName.of('Kids'));
          if (kids instanceof lib.PDFArray) {
            for (let i = kids.size() - 1; i >= 0; i -= 1) {
              const kid = kids.lookup(i);
              if (kid instanceof lib.PDFDict) stack.push(kid);
            }
          }
        }
      }

      const fileAtt = lib.PDFName.of('FileAttachment');
      for (const page of pdf.getPages()) {
        const annots = page.node.Annots();
        if (!annots) continue;
        for (let i = 0; i < annots.size(); i += 1) {
          const annot = annots.lookup(i);
          if (!(annot instanceof lib.PDFDict)) continue;
          if (annot.lookup(lib.PDFName.of('Subtype')) !== fileAtt) continue;
          addSpec(annot.get(lib.PDFName.of('FS')));
        }
      }

      if (found.length === 0) throw new ToolError('No attachments found in this PDF.');
      const cleanNames = uniqueNames(
        found.map((item, idx) => {
          const last = item.name.split(/[\\/]/).pop() ?? '';
          return last.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_') || `attachment-${idx + 1}`;
        }),
      );
      const folder = baseName(file.name).replace(/[\\/]/g, '_') || 'pdf';
      return found.map((item, idx) => {
        signal.throwIfAborted();
        const bytes =
          item.stream instanceof lib.PDFRawStream && item.stream.dict.has(lib.PDFName.of('Filter'))
            ? lib.decodePDFRawStream(item.stream).decode()
            : item.stream.getContents();
        const outName = cleanNames[idx] ?? `attachment-${idx + 1}`;
        return {
          name: `${folder}/${outName}`,
          blob: bytesToBlob(bytes, mimeFromName(outName)),
        };
      });
    },
  }),

  'pdf/pdf-bookmarks-editor': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const bytes = await readBytes(file);
    signal.throwIfAborted();
    const rawOpts = input.options ?? {};

    if (Array.isArray(rawOpts.entries)) {
      const entries = (rawOpts.entries as Array<Record<string, unknown>>).map(
        (e, i): BookmarkEntry => ({
          key: typeof e.key === 'number' ? e.key : i,
          source: typeof e.source === 'number' ? e.source : null,
          title: typeof e.title === 'string' ? e.title : `Bookmark ${i + 1}`,
          page: typeof e.page === 'number' ? e.page : 1,
          depth: typeof e.depth === 'number' ? e.depth : 0,
          open: typeof e.open === 'boolean' ? e.open : true,
        }),
      );
      const updated = await writeOutline(bytes, entries, {
        showPanel: rawOpts.showPanel === true,
      });
      const outName = bookmarksOutputName(file.name);
      const outFile = await encodeRemoteFile({
        name: outName,
        blob: bytesToBlob(updated, 'application/pdf'),
      });
      return {
        data: { entryCount: entries.length, name: outName },
        outputs: [outFile],
        textSummary: `Updated ${entries.length} bookmark(s) in ${outName}.`,
      };
    }

    const outline = await readOutline(bytes);
    return {
      data: outline,
      textSummary: `Read ${outline.entries.length} bookmark(s) across ${outline.pageCount} page(s).`,
    };
  }),

  'pdf/pdf-form-fields-inspector': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const bytes = await readBytes(file);
    signal.throwIfAborted();
    const form = await readPdfForm(bytes);
    const readout = formReadout(form);
    const json = formJson(form, file.name);
    const csv = await formCsv(form);
    return {
      data: { form, readout, json, csv },
      textSummary: readout.summary?.text ?? `Found ${form.fields.length} form field(s).`,
    };
  }),

  'pdf/pdf-metadata-editor': adaptCustom(async (input, { tool, fields, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const options = resolveOptions(fields, tool, input.options) as PdfMetadataOptions;
    const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
    signal.throwIfAborted();
    const rawOpts = input.options ?? {};
    const infoKeys = ['title', 'author', 'subject', 'keywords', 'creator', 'producer'] as const;
    const setters: Record<(typeof infoKeys)[number], (v: string) => void> = {
      title: (v) => pdf.setTitle(v),
      author: (v) => pdf.setAuthor(v),
      subject: (v) => pdf.setSubject(v),
      keywords: (v) =>
        pdf.setKeywords(
          v
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        ),
      creator: (v) => pdf.setCreator(v),
      producer: (v) => pdf.setProducer(v),
    };
    let updatedAny = false;
    for (const key of infoKeys) {
      if (typeof rawOpts[key] === 'string') {
        setters[key](rawOpts[key]);
        updatedAny = true;
      }
    }
    if (options.removeXmp) {
      const metaKey = lib.PDFName.of('Metadata');
      const ref = pdf.catalog.get(metaKey);
      pdf.catalog.delete(metaKey);
      if (ref instanceof lib.PDFRef) pdf.context.delete(ref);
    }
    const infoObj = {
      title: pdf.getTitle() ?? '',
      author: pdf.getAuthor() ?? '',
      subject: pdf.getSubject() ?? '',
      keywords: pdf.getKeywords() ?? '',
      creator: pdf.getCreator() ?? '',
      producer: pdf.getProducer() ?? '',
      pageCount: pdf.getPageCount(),
    };
    if (!updatedAny && !options.removeXmp) {
      return {
        data: infoObj,
        textSummary: `Read metadata from ${file.name} (${infoObj.pageCount} pages).`,
      };
    }
    const outName = pdfFileNameNode(file.name, 'metadata');
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
    });
    return {
      data: infoObj,
      outputs: [outFile],
      textSummary: `Updated metadata in ${outName}.`,
    };
  }),

  'pdf/pdf-page-counter': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    if (files.length === 0) throw new ToolError('Missing required PDF "file" or "files" input.');
    const admitted = admitFiles(files, resolveLimits(tool.limits, tool.accepts));
    if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');
    const results = [];
    for (const file of admitted.accepted) {
      signal.throwIfAborted();
      const geom = await readPdfDocumentGeometry(await readBytes(file));
      results.push({
        name: file.name,
        ok: true as const,
        count: countFile(geom.pages, geom.encrypted),
      });
    }
    const readout = countsReadout(results);
    return {
      data: { results, readout },
      textSummary: readout?.summary?.text ?? `Counted ${results.length} PDF(s).`,
    };
  }),

  'pdf/pdf-page-dimensions': adaptInspector<typeof dimensionsFields>(
    async ({ file }, options: DimensionsOptions, { signal }) => {
      if (!file) return { sections: [] };
      const geometry = await readPdfDocumentGeometry(await readBytes(file));
      signal.throwIfAborted();
      return dimensionsReadout(geometry, options);
    },
    { source: 'file' },
  ),

  'pdf/pdf-page-organizer': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    if (files.length === 0) throw new ToolError('Missing required PDF "file" or "files" input.');
    const admitted = admitFiles(files, resolveLimits(tool.limits, tool.accepts));
    if (admitted.refused.length > 0) throw new ToolError(admitted.refused[0] ?? 'File refused.');
    const rawOpts = input.options ?? {};

    let list: PageList = { pages: [], selected: new Set(), anchor: null, sources: [], minted: 0 };
    const sources: Array<{ id: string; name: string; data: Uint8Array }> = [];
    for (const [idx, file] of admitted.accepted.entries()) {
      signal.throwIfAborted();
      const data = await readBytes(file);
      const { pdf } = await openPdfNode(data, file.name);
      const id = `s${idx}`;
      sources.push({ id, name: file.name, data });
      list = addSource(list, id, pdf.getPageCount());
    }

    if (Array.isArray(rawOpts.rotatePages) && rawOpts.rotatePages.length > 0) {
      const turn = Number(rawOpts.turn ?? 90) as Turn;
      const ids = (rawOpts.rotatePages as number[])
        .map((n) => list.pages[n - 1]?.id)
        .filter((id): id is string => Boolean(id));
      list = turnEntries(list, ids, turn);
    }
    if (rawOpts.reverse === true) {
      list = reverseEntries(
        list,
        list.pages.map((p) => p.id),
      );
    }

    const kept = livePages(list);
    const planned: PlannedPage[] = kept.map((entry) => ({
      source: entry.source!,
      pageIndex: entry.pageIndex,
      turn: entry.rotation,
    }));
    const [outBytes] = await writeComposedPagesNode(sources, [planned], signal);
    const outName = pdfFileNameNode(admitted.accepted[0]!.name, 'organized');
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(outBytes!, 'application/pdf'),
    });
    return {
      data: { pageCount: kept.length, name: outName },
      outputs: [outFile],
      textSummary: `Organized ${kept.length} page(s) into ${outName}.`,
    };
  }),

  'pdf/pdf-structure-inspector': adaptInspector<typeof structureFields>(
    async ({ file }, options: StructureOptions, { signal }) => {
      if (!file) return { sections: [] };
      const bytes = await readBytes(file);
      signal.throwIfAborted();
      return await inspectView(bytes, options.view, signal);
    },
    { source: 'file' },
  ),

  'pdf/remove-pdf-metadata': adaptFileConverter({
    mode: 'each',
    convert: async (file, _options, { signal }) => {
      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const { context } = pdf;
      const trailer = context.trailerInfo;
      const metadataKey = lib.PDFName.of('Metadata');
      const privateKeys = ['PieceInfo', 'LastModified'].map((k) => lib.PDFName.of(k));

      for (const [, obj] of context.enumerateIndirectObjects()) {
        const dict =
          obj instanceof lib.PDFStream ? obj.dict : obj instanceof lib.PDFDict ? obj : null;
        if (!dict) continue;
        dict.delete(metadataKey);
        for (const k of privateKeys) dict.delete(k);
      }
      trailer.Info = undefined;
      trailer.ID = undefined;
      return {
        name: pdfFileNameNode(file.name, 'no-metadata'),
        blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
      };
    },
  }),

  'pdf/reorder-pdf-pages': adaptCustom(async (input, { tool, signal }) => {
    const files = extractRemoteFiles(input);
    const file = files[0];
    if (!file) throw new ToolError('Missing required PDF "file" input.');
    const err = fileLimitError(file, resolveLimits(tool.limits, tool.accepts));
    if (err) throw err;
    const data = await readBytes(file);
    const { pdf } = await openPdfNode(data, file.name);
    const pageCount = pdf.getPageCount();
    const rawOpts = input.options ?? {};
    const order =
      typeof rawOpts.order === 'string'
        ? parsePageRanges(rawOpts.order, pageCount, {
            allowDuplicates: true,
            allowDescending: true,
          })
        : Array.from({ length: pageCount }, (_, i) => pageCount - 1 - i);
    const result = await copyPages(pdf, order, { signal });
    const outName = pdfFileNameNode(file.name, 'reordered');
    const outFile = await encodeRemoteFile({
      name: outName,
      blob: bytesToBlob(await savePdfNode(result), 'application/pdf'),
    });
    return {
      data: { pageCount: order.length, name: outName },
      outputs: [outFile],
      textSummary: `Reordered ${order.length} page(s) into ${outName}.`,
    };
  }),

  'pdf/resize-pdf-pages': adaptFileConverter<typeof resizePdfPagesFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const mm = (v: number) => toPoints(v, 'mm');
      const PAPER: Record<string, Size> = {
        a3: { width: mm(297), height: mm(420) },
        a4: { width: mm(210), height: mm(297) },
        a5: { width: mm(148), height: mm(210) },
        letter: { width: 612, height: 792 },
        legal: { width: 612, height: 1008 },
      };
      const paper: Size =
        options.size !== 'custom'
          ? { ...(PAPER[options.size] ?? PAPER.a4!) }
          : {
              width: toPoints(options.width, options.unit),
              height: toPoints(options.height, options.unit),
            };
      checkPageSize(paper);

      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      for (const page of pdf.getPages()) {
        signal.throwIfAborted();
        const { visible, rotation } = readPageGeometry(page);
        const shown = displayedSize(visible, rotation);
        const short = Math.min(paper.width, paper.height);
        const long = Math.max(paper.width, paper.height);
        const landscape =
          options.orientation === 'match'
            ? shown.width > shown.height
            : options.orientation === 'landscape';
        const oriented = landscape
          ? { width: long, height: short }
          : { width: short, height: long };
        const target = displayedSize(oriented, rotation);
        let scale = Math.min(target.width / visible.width, target.height / visible.height);
        if (!options.enlarge) scale = Math.min(scale, 1);
        const dx = (target.width - visible.width * scale) / 2 - scale * visible.x;
        const dy = (target.height - visible.height * scale) / 2 - scale * visible.y;
        await reshapePageNode(lib, page, {
          box: { x: 0, y: 0, width: target.width, height: target.height },
          clip: visible,
          transform: { scale, dx, dy },
        });
      }
      return {
        name: pdfFileNameNode(file.name, 'resized'),
        blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
      };
    },
  }),

  'pdf/rotate-pdf': adaptFileConverter<typeof rotatePdfFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const { lib, pdf } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const spec = options.select === 'list' ? options.pages : options.select;
      const indices = [
        ...new Set(
          parsePageRanges(spec, pdf.getPageCount(), {
            allowDuplicates: true,
            allowDescending: true,
          }),
        ),
      ];
      const turn = Number(options.angle);
      const pages = pdf.getPages();
      for (const idx of indices) {
        const page = pages[idx];
        if (page) {
          page.setRotation(lib.degrees(normalizeRotation(page.getRotation().angle + turn)));
        }
      }
      return {
        name: pdfFileNameNode(file.name, 'rotated'),
        blob: bytesToBlob(await savePdfNode(pdf), 'application/pdf'),
      };
    },
  }),

  'pdf/split-pdf': adaptFileConverter<typeof splitPdfFields>({
    mode: 'each',
    convert: async (file, options, { signal }) => {
      const { lib, pdf: source } = await openPdfNode(await readBytes(file), file.name);
      signal.throwIfAborted();
      const pageCount = source.getPageCount();
      let groups: Array<{ pages: number[]; label: string }>;
      if (options.mode === 'each') {
        groups = Array.from({ length: pageCount }, (_, i) => ({
          pages: [i],
          label: `page-${i + 1}`,
        }));
      } else if (options.mode === 'chunks') {
        const size = Math.max(1, Math.floor(options.chunkSize));
        groups = [];
        for (let start = 0; start < pageCount; start += size) {
          const end = Math.min(pageCount, start + size);
          groups.push({
            pages: Array.from({ length: end - start }, (_, k) => start + k),
            label: start + 1 === end ? `page-${start + 1}` : `pages-${start + 1}-${end}`,
          });
        }
      } else {
        const parts = options.ranges
          .split(/[,;\n]+/)
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length === 0) throw new ToolError('Enter page ranges to split.');
        groups = parts.map((part) => {
          const indices = parsePageRanges(part, pageCount, {
            allowDuplicates: false,
            allowDescending: false,
          });
          const first = (indices[0] ?? 0) + 1;
          const last = (indices[indices.length - 1] ?? 0) + 1;
          return {
            pages: indices,
            label: first === last ? `page-${first}` : `pages-${first}-${last}`,
          };
        });
        if (options.combine) {
          groups = [{ pages: groups.flatMap((g) => g.pages), label: 'extracted' }];
        }
      }

      const base = file.name.replace(/\.pdf$/i, '') || 'document';
      const copy = await pageCopier(source);
      const outputs = [];
      for (const group of groups) {
        signal.throwIfAborted();
        const part = await lib.PDFDocument.create();
        for (const page of copy(part, group.pages)) part.addPage(page);
        outputs.push({
          name: `${base}-${group.label}.pdf`,
          blob: bytesToBlob(await savePdfNode(part), 'application/pdf'),
        });
      }
      return outputs;
    },
  }),
};
