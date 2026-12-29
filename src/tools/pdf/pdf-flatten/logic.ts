import type * as PdfLibModule from 'pdf-lib';
import type { PDFArray, PDFDict, PDFDocument, PDFObject, PDFRef, PDFStream } from 'pdf-lib';
import { fillPdfForm, readPdfForm } from '@/engines/pdf-form';
import { ToolError } from '@/lib/errors';
import { withSuffix } from '@/lib/files';
import { code } from '@/lib/strings';
import type { Options } from './options';
import { s } from './strings';

export type VectorFlattenResult = {
  bytes: Uint8Array<ArrayBuffer>;
  pageCount: number;
  flattenedFields: number;
  flattenedAnnotations: number;
  strippedAnnotations: number;
  keptLinks: number;
};

type PdfLib = typeof PdfLibModule;

const ANNOT_HIDDEN_FLAG = 2;
const ANNOT_NO_VIEW_FLAG = 32;

const N = {
  subtype: code`Subtype`,
  link: code`Link`,
  form: code`Form`,
  f: code`F`,
  ap: code`AP`,
  n: code`N`,
  as: code`AS`,
  rect: code`Rect`,
  bbox: code`BBox`,
  matrix: code`Matrix`,
  annots: code`Annots`,
  acroForm: code`AcroForm`,
  flatAnnot: code`FlatAnnot`,
};

/** Normalises a PDF filename to end with `-flattened.pdf`. */
export function flattenedFileName(pdfName: string): string {
  const normalized = /\.pdf$/i.test(pdfName) ? pdfName : `${pdfName || 'document'}.pdf`;
  return withSuffix(normalized, s.suffix);
}

/** Parses the selected DPI option into a numeric resolution. */
export function parseDpi(dpi: Options['dpi']): 72 | 150 | 200 | 300 {
  switch (dpi) {
    case '72':
      return 72;
    case '200':
      return 200;
    case '300':
      return 300;
    default:
      return 150;
  }
}

/** Clamps JPEG quality to the slider bounds (40..100). */
export function clampQuality(quality: number): number {
  if (!Number.isFinite(quality)) return 85;
  return Math.min(100, Math.max(40, Math.round(quality)));
}

function numberTuple(lib: PdfLib, array: PDFArray, length: number): number[] | null {
  if (array.size() < length) return null;
  const out: number[] = [];
  for (let i = 0; i < length; i += 1) {
    const item = array.lookup(i);
    if (!(item instanceof lib.PDFNumber)) return null;
    const value = item.asNumber();
    if (!Number.isFinite(value)) return null;
    out.push(value);
  }
  return out;
}

function transformBBox(
  bbox: readonly [number, number, number, number],
  matrix: readonly [number, number, number, number, number, number],
): [number, number, number, number] {
  const [x1, y1, x2, y2] = bbox;
  const [a, b, c, d, e, f] = matrix;
  const corners: [number, number][] = [
    [x1, y1],
    [x1, y2],
    [x2, y1],
    [x2, y2],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    const tx = a * x + c * y + e;
    const ty = b * x + d * y + f;
    minX = Math.min(minX, tx);
    minY = Math.min(minY, ty);
    maxX = Math.max(maxX, tx);
    maxY = Math.max(maxY, ty);
  }
  return [minX, minY, maxX, maxY];
}

function resolveNormalAppearance(
  lib: PdfLib,
  pdf: PDFDocument,
  annot: PDFDict,
): { stream: PDFStream; ref: PDFRef | null } | null {
  const ap = annot.lookup(lib.PDFName.of(N.ap));
  if (!(ap instanceof lib.PDFDict)) return null;

  const rawN = ap.get(lib.PDFName.of(N.n));
  if (!rawN) return null;

  let candidate: PDFObject | undefined = pdf.context.lookup(rawN);
  let ref: PDFRef | null = rawN instanceof lib.PDFRef ? rawN : null;

  if (candidate instanceof lib.PDFDict && !(candidate instanceof lib.PDFStream)) {
    const state = annot.lookup(lib.PDFName.of(N.as));
    if (state instanceof lib.PDFName) {
      const stateRaw = candidate.get(state);
      if (stateRaw) {
        ref = stateRaw instanceof lib.PDFRef ? stateRaw : null;
        candidate = pdf.context.lookup(stateRaw);
      }
    }
  }

  if (!(candidate instanceof lib.PDFStream)) return null;
  const subtype = candidate.dict.lookup(lib.PDFName.of(N.subtype));
  if (subtype instanceof lib.PDFName && subtype !== lib.PDFName.of(N.form)) {
    return null;
  }
  return { stream: candidate, ref };
}

async function openPdfLib(bytes: Uint8Array): Promise<{ lib: PdfLib; pdf: PDFDocument }> {
  const lib = await import('pdf-lib');
  try {
    return { lib, pdf: await lib.PDFDocument.load(bytes, { updateMetadata: false }) };
  } catch (cause) {
    if (/encrypt/i.test(cause instanceof Error ? cause.message : String(cause))) {
      throw new ToolError(s.encrypted, { detail: s.encryptedHelp, cause });
    }
    throw new ToolError(s.couldNotRead, { detail: s.damaged, cause });
  }
}

async function collectAcroFormWidgetTags(bytes: Uint8Array): Promise<Set<string>> {
  const { lib, pdf } = await openPdfLib(bytes);
  pdf.catalog.getAcroForm()?.dict.delete(lib.PDFName.of('XFA'));
  const tags = new Set<string>();
  const form = pdf.getForm();
  for (const field of form.getFields()) {
    tags.add(field.ref.tag);
    for (const widget of field.acroField.getWidgets()) {
      const widgetRef = pdf.context.getObjectRef(widget.dict);
      if (widgetRef) tags.add(widgetRef.tag);
    }
    const kids = field.acroField.normalizedEntries().Kids;
    for (let i = 0; i < kids.size(); i += 1) {
      const kid = kids.get(i);
      if (kid instanceof lib.PDFRef) tags.add(kid.tag);
    }
  }
  return tags;
}

/**
 * Flattens a PDF in vector mode:
 * 1. Flattens interactive AcroForm fields via `@/engines/pdf-form`.
 * 2. Burns visible non-link page annotations with Form XObject appearances onto
 *    the page content stream and removes all non-link annotations (keeping links).
 * 3. Preserves selectable vector text and document pages.
 */
export async function flattenVectorPdf(bytes: Uint8Array): Promise<VectorFlattenResult> {
  const initialForm = await readPdfForm(bytes);
  if (initialForm.pageCount === 0) {
    throw new ToolError(s.noPages);
  }

  let workingBytes = bytes;
  let flattenedFields = 0;
  let flattenedWidgetTags = new Set<string>();

  if (initialForm.fields.length > 0) {
    flattenedWidgetTags = await collectAcroFormWidgetTags(bytes);
    const filled = await fillPdfForm(bytes, [], { flatten: true });
    workingBytes = filled.bytes;
    flattenedFields = initialForm.fields.length;
  }

  const { lib, pdf } = await openPdfLib(workingBytes);
  const linkName = lib.PDFName.of(N.link);
  const subtypeName = lib.PDFName.of(N.subtype);
  const flagsName = lib.PDFName.of(N.f);
  const rectName = lib.PDFName.of(N.rect);
  const bboxName = lib.PDFName.of(N.bbox);
  const matrixName = lib.PDFName.of(N.matrix);
  const annotsName = lib.PDFName.of(N.annots);
  const acroFormName = lib.PDFName.of(N.acroForm);

  let flattenedAnnotations = 0;
  let strippedAnnotations = 0;
  let keptLinks = 0;

  for (const page of pdf.getPages()) {
    const annots = page.node.Annots();
    if (!annots || annots.size() === 0) continue;

    const keptRefs: PDFObject[] = [];
    let wrappedPage = false;

    for (let i = 0; i < annots.size(); i += 1) {
      const rawEntry = annots.get(i);
      const annot = annots.lookup(i);
      if (!(annot instanceof lib.PDFDict)) {
        if (
          annot === undefined &&
          rawEntry instanceof lib.PDFRef &&
          flattenedWidgetTags.has(rawEntry.tag)
        ) {
          continue;
        }
        strippedAnnotations += 1;
        continue;
      }

      const subtype = annot.lookup(subtypeName);
      if (subtype === linkName) {
        keptRefs.push(rawEntry);
        keptLinks += 1;
        continue;
      }

      const flagsObj = annot.lookup(flagsName);
      const flags = flagsObj instanceof lib.PDFNumber ? flagsObj.asNumber() : 0;
      const hidden = (flags & ANNOT_HIDDEN_FLAG) !== 0 || (flags & ANNOT_NO_VIEW_FLAG) !== 0;

      const appearance = hidden ? null : resolveNormalAppearance(lib, pdf, annot);
      const rectObj = annot.lookup(rectName);
      const rectNums = rectObj instanceof lib.PDFArray ? numberTuple(lib, rectObj, 4) : null;

      let burned = false;
      if (appearance && rectNums) {
        const [rx1, ry1, rx2, ry2] = rectNums as [number, number, number, number];
        const minX = Math.min(rx1, rx2);
        const maxX = Math.max(rx1, rx2);
        const minY = Math.min(ry1, ry2);
        const maxY = Math.max(ry1, ry2);
        const rw = maxX - minX;
        const rh = maxY - minY;

        const bboxObj = appearance.stream.dict.lookup(bboxName);
        const bboxNums = bboxObj instanceof lib.PDFArray ? numberTuple(lib, bboxObj, 4) : null;

        if (bboxNums && rw > 0 && rh > 0) {
          const matrixObj = appearance.stream.dict.lookup(matrixName);
          const matrixNums =
            matrixObj instanceof lib.PDFArray ? numberTuple(lib, matrixObj, 6) : null;
          const [tx1, ty1, tx2, ty2] = transformBBox(
            bboxNums as [number, number, number, number],
            (matrixNums ?? [1, 0, 0, 1, 0, 0]) as [number, number, number, number, number, number],
          );
          const bw = tx2 - tx1;
          const bh = ty2 - ty1;

          if (bw > 0 && bh > 0) {
            if (!wrappedPage) {
              page.node.wrapContentStreams(
                pdf.context.getPushGraphicsStateContentStream(),
                pdf.context.getPopGraphicsStateContentStream(),
              );
              wrappedPage = true;
            }
            const ref =
              appearance.ref ??
              pdf.context.getObjectRef(appearance.stream) ??
              pdf.context.register(appearance.stream);
            const xObjKey = page.node.newXObject(N.flatAnnot, ref);
            const sx = rw / bw;
            const sy = rh / bh;
            const tx = minX - tx1 * sx;
            const ty = minY - ty1 * sy;

            page.pushOperators(
              lib.pushGraphicsState(),
              lib.concatTransformationMatrix(sx, 0, 0, sy, tx, ty),
              lib.drawObject(xObjKey),
              lib.popGraphicsState(),
            );
            burned = true;
          }
        }
      }

      if (burned) flattenedAnnotations += 1;
      else strippedAnnotations += 1;
    }

    if (keptRefs.length === 0) {
      page.node.delete(annotsName);
    } else {
      page.node.set(annotsName, pdf.context.obj(keptRefs));
    }
  }

  // Clean up any leftover empty AcroForm dictionary.
  if (pdf.catalog.has(acroFormName)) {
    pdf.catalog.delete(acroFormName);
  }

  const saved = (await pdf.save({ updateFieldAppearances: false })) as Uint8Array<ArrayBuffer>;
  return {
    bytes: saved,
    pageCount: pdf.getPageCount(),
    flattenedFields,
    flattenedAnnotations,
    strippedAnnotations,
    keptLinks,
  };
}
