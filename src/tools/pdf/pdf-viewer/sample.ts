import { code } from '@/lib/strings';
import { s } from './strings';

const LEFT = 72;

/** Builds a multi-page sample PDF with real outline bookmarks for the viewer. */
export async function sampleFile(): Promise<File> {
  const { PDFDocument, PDFHexString, PDFName, PDFNumber, StandardFonts, rgb } =
    await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const grey = rgb(0.4, 0.44, 0.5);

  const page1 = pdf.addPage([612, 792]);
  page1.drawText(s.sampleTitle, { x: LEFT, y: 712, size: 22, font: bold });
  page1.drawText(s.sampleSubtitle, { x: LEFT, y: 688, size: 11, font: regular, color: grey });
  page1.drawText(s.sampleHeading1, { x: LEFT, y: 636, size: 14, font: bold });
  s.sampleBody1.split('\n').forEach((line, i) => {
    page1.drawText(line, { x: LEFT, y: 612 - i * 18, size: 11, font: regular });
  });
  page1.drawText(s.sampleHeading2, { x: LEFT, y: 540, size: 14, font: bold });
  s.sampleBody2.split('\n').forEach((line, i) => {
    page1.drawText(line, { x: LEFT, y: 516 - i * 18, size: 11, font: regular });
  });
  page1.drawText(s.pageOf(1, 2), { x: LEFT, y: 48, size: 9, font: regular, color: grey });

  const page2 = pdf.addPage([612, 792]);
  page2.drawText(s.samplePage2Title, { x: LEFT, y: 712, size: 20, font: bold });
  page2.drawText(s.sampleHeading3, { x: LEFT, y: 652, size: 14, font: bold });
  s.sampleBody3.split('\n').forEach((line, i) => {
    page2.drawText(line, { x: LEFT, y: 628 - i * 18, size: 11, font: regular });
  });
  page2.drawText(s.pageOf(2, 2), { x: LEFT, y: 48, size: 9, font: regular, color: grey });

  // Attach a clean PDF outline with 3 bookmarks pointing to pages 1 and 2.
  const ctx = pdf.context;
  const outlinesRef = ctx.nextRef();
  const bm1Ref = ctx.nextRef();
  const bm2Ref = ctx.nextRef();
  const bm3Ref = ctx.nextRef();

  const makeBookmark = (
    title: string,
    pageRef: typeof page1.ref,
    top: number,
    prevRef: typeof bm1Ref | null,
    nextRef: typeof bm1Ref | null,
  ) => {
    const dict = ctx.obj({});
    dict.set(PDFName.of(code`Title`), PDFHexString.fromText(title));
    dict.set(PDFName.of(code`Parent`), outlinesRef);
    if (prevRef) dict.set(PDFName.of(code`Prev`), prevRef);
    if (nextRef) dict.set(PDFName.of(code`Next`), nextRef);
    dict.set(PDFName.of(code`Dest`), ctx.obj([pageRef, PDFName.of(code`XYZ`), null, top, null]));
    return dict;
  };

  ctx.assign(bm1Ref, makeBookmark(s.sampleBookmark1, page1.ref, 792, null, bm2Ref));
  ctx.assign(bm2Ref, makeBookmark(s.sampleBookmark2, page1.ref, 560, bm1Ref, bm3Ref));
  ctx.assign(bm3Ref, makeBookmark(s.sampleBookmark3, page2.ref, 792, bm2Ref, null));

  const outlinesDict = ctx.obj({});
  outlinesDict.set(PDFName.of(code`Type`), PDFName.of(code`Outlines`));
  outlinesDict.set(PDFName.of(code`First`), bm1Ref);
  outlinesDict.set(PDFName.of(code`Last`), bm3Ref);
  outlinesDict.set(PDFName.of(code`Count`), PDFNumber.of(3));
  ctx.assign(outlinesRef, outlinesDict);
  pdf.catalog.set(PDFName.of(code`Outlines`), outlinesRef);

  const bytes = (await pdf.save()) as Uint8Array<ArrayBuffer>;
  return new File([bytes], s.sampleName, { type: 'application/pdf' });
}
