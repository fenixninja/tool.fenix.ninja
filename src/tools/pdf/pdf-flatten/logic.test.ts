import { PDFDict, PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { ToolError } from '@/lib/errors';
import { clampQuality, flattenedFileName, flattenVectorPdf, parseDpi } from './logic';
import { s } from './strings';

describe('pdf-flatten helpers', () => {
  it('builds safe flattened file names', () => {
    expect(flattenedFileName('contract.pdf')).toBe('contract-flattened.pdf');
    expect(flattenedFileName('CONTRACT.PDF')).toBe('CONTRACT-flattened.pdf');
    expect(flattenedFileName('notes')).toBe('notes-flattened.pdf');
    expect(flattenedFileName('')).toBe('document-flattened.pdf');
  });

  it('parses DPI and clamps JPEG quality', () => {
    expect(parseDpi('72')).toBe(72);
    expect(parseDpi('150')).toBe(150);
    expect(parseDpi('200')).toBe(200);
    expect(parseDpi('300')).toBe(300);

    expect(clampQuality(10)).toBe(40);
    expect(clampQuality(85.4)).toBe(85);
    expect(clampQuality(150)).toBe(100);
    expect(clampQuality(Number.NaN)).toBe(85);
  });
});

describe('flattenVectorPdf', () => {
  it('flattens AcroForm fields while preserving vector text', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText('Original Document Text', { x: 50, y: 760, size: 14, font });

    const form = pdf.getForm();
    const field = form.createTextField('applicant');
    field.setText('Ada Lovelace');
    field.addToPage(page, { x: 50, y: 700, width: 200, height: 24 });
    const check = form.createCheckBox('approved');
    check.check();
    check.addToPage(page, { x: 50, y: 660, width: 18, height: 18 });

    const result = await flattenVectorPdf(await pdf.save());
    expect(result.pageCount).toBe(1);
    expect(result.flattenedFields).toBe(2);
    expect(result.flattenedAnnotations).toBe(0);
    expect(result.strippedAnnotations).toBe(0);
    expect(result.keptLinks).toBe(0);

    const out = await PDFDocument.load(result.bytes);
    expect(out.catalog.getAcroForm()).toBeUndefined();
    expect(out.getForm().getFields()).toHaveLength(0);
    expect(out.getPage(0).node.Annots()).toBeUndefined();
  });

  it('burns visible non-link annotations onto the page, strips popups, and keeps Link annotations', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText('Keep this selectable text', { x: 50, y: 760, size: 14, font });

    // Create a visible Highlight annotation with a Form XObject appearance stream.
    const apStream = pdf.context.flateStream('1 1 0 rg 0 0 100 20 re f', {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Form'),
      BBox: pdf.context.obj([0, 0, 100, 20]),
    });
    const apRef = pdf.context.register(apStream);
    const highlightAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Highlight'),
        Rect: pdf.context.obj([50, 740, 150, 760]),
        AP: pdf.context.obj({ N: apRef }),
      }),
    );

    // Create a Popup annotation (no appearance stream, should be stripped).
    const popupAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Popup'),
        Rect: pdf.context.obj([160, 700, 260, 760]),
      }),
    );

    // Create a Link annotation (must be preserved!).
    const linkAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: pdf.context.obj([50, 680, 200, 700]),
        A: pdf.context.obj({
          S: PDFName.of('URI'),
          URI: 'https://example.com',
        }),
      }),
    );

    // Create a Hidden annotation (flag bit 2, must NOT be burned, just stripped).
    const hiddenAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Stamp'),
        Rect: pdf.context.obj([50, 600, 150, 620]),
        F: 2,
        AP: pdf.context.obj({ N: apRef }),
      }),
    );

    page.node.set(
      PDFName.of('Annots'),
      pdf.context.obj([highlightAnnot, popupAnnot, linkAnnot, hiddenAnnot]),
    );

    const result = await flattenVectorPdf(await pdf.save());
    expect(result.flattenedAnnotations).toBe(1);
    expect(result.strippedAnnotations).toBe(2);
    expect(result.keptLinks).toBe(1);

    const out = await PDFDocument.load(result.bytes);
    const outAnnots = out.getPage(0).node.Annots();
    expect(outAnnots?.size()).toBe(1);
    const kept = outAnnots?.lookup(0);
    expect(kept).toBeInstanceOf(PDFDict);
    if (kept instanceof PDFDict) {
      expect(kept.lookup(PDFName.of('Subtype'))).toBe(PDFName.of('Link'));
    }
    // Verify the burned annotation XObject was added to page Resources.
    const xObjects = out.getPage(0).node.Resources()?.lookup(PDFName.of('XObject'));
    expect(xObjects).toBeDefined();
  });

  it('rejects damaged input and empty PDFs with ToolError', async () => {
    await expect(flattenVectorPdf(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(ToolError);

    const empty = await PDFDocument.create();
    await expect(flattenVectorPdf(await empty.save({ addDefaultPage: false }))).rejects.toThrow(
      s.noPages,
    );
  });

  it('handles PDFs with a clean page and no forms or annotations', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([400, 400]);
    page.drawRectangle({ x: 20, y: 20, width: 100, height: 100, color: rgb(0.2, 0.4, 0.8) });

    const result = await flattenVectorPdf(await pdf.save());
    expect(result.pageCount).toBe(1);
    expect(result.flattenedFields).toBe(0);
    expect(result.flattenedAnnotations).toBe(0);
    expect(result.strippedAnnotations).toBe(0);
    expect(result.keptLinks).toBe(0);
  });

  it('does not double-count flattened AcroForm widgets as stripped annotations when mixed with annotations', async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([595, 842]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText('Mixed form and annotations', { x: 50, y: 760, size: 14, font });

    const form = pdf.getForm();
    const nameField = form.createTextField('applicant');
    nameField.setText('Ada Lovelace');
    nameField.addToPage(page, { x: 50, y: 700, width: 200, height: 24 });
    const check = form.createCheckBox('approved');
    check.check();
    check.addToPage(page, { x: 50, y: 660, width: 18, height: 18 });

    const apStream = pdf.context.flateStream('1 1 0 rg 0 0 100 20 re f', {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Form'),
      BBox: pdf.context.obj([0, 0, 100, 20]),
    });
    const apRef = pdf.context.register(apStream);
    const highlightAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Highlight'),
        Rect: pdf.context.obj([50, 620, 150, 640]),
        AP: pdf.context.obj({ N: apRef }),
      }),
    );
    const popupAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Popup'),
        Rect: pdf.context.obj([160, 600, 260, 640]),
      }),
    );
    const linkAnnot = pdf.context.register(
      pdf.context.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: pdf.context.obj([50, 560, 200, 580]),
        A: pdf.context.obj({ S: PDFName.of('URI'), URI: 'https://example.com' }),
      }),
    );

    const existingAnnots = page.node.Annots();
    const entries = existingAnnots ? existingAnnots.asArray() : [];
    page.node.set(
      PDFName.of('Annots'),
      pdf.context.obj([...entries, highlightAnnot, popupAnnot, linkAnnot]),
    );

    const result = await flattenVectorPdf(await pdf.save());
    expect(result.pageCount).toBe(1);
    expect(result.flattenedFields).toBe(2);
    expect(result.flattenedAnnotations).toBe(1);
    expect(result.strippedAnnotations).toBe(1);
    expect(result.keptLinks).toBe(1);

    const out = await PDFDocument.load(result.bytes);
    expect(out.getForm().getFields()).toHaveLength(0);
    expect(out.getPage(0).node.Annots()?.size()).toBe(1);
  });
});
