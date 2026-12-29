import { s } from './strings';

/** Builds a 3-slide 16:9 sample PDF deck for testing the presenter. */
export async function sampleFile(): Promise<File> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const slides: { title: string; sub?: string; body: string; bg: [number, number, number] }[] = [
    {
      title: s.sampleSlide1Title,
      sub: s.sampleSlide1Sub,
      body: s.sampleSlide1Body,
      bg: [0.96, 0.98, 1],
    },
    {
      title: s.sampleSlide2Title,
      body: s.sampleSlide2Body,
      bg: [0.98, 0.97, 0.95],
    },
    {
      title: s.sampleSlide3Title,
      body: s.sampleSlide3Body,
      bg: [0.95, 0.98, 0.96],
    },
  ];

  for (const [index, slide] of slides.entries()) {
    const page = pdf.addPage([960, 540]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: 960,
      height: 540,
      color: rgb(slide.bg[0], slide.bg[1], slide.bg[2]),
    });
    page.drawRectangle({ x: 0, y: 526, width: 960, height: 14, color: rgb(0.05, 0.48, 0.47) });
    page.drawText(slide.title, {
      x: 64,
      y: 380,
      size: 34,
      font: bold,
      color: rgb(0.1, 0.13, 0.18),
    });
    if (slide.sub) {
      page.drawText(slide.sub, {
        x: 64,
        y: 340,
        size: 16,
        font: regular,
        color: rgb(0.35, 0.4, 0.48),
      });
    }
    page.drawText(slide.body, {
      x: 64,
      y: 260,
      size: 18,
      font: regular,
      color: rgb(0.2, 0.24, 0.3),
    });
    page.drawText(s.slideOf(index + 1, slides.length), {
      x: 64,
      y: 44,
      size: 12,
      font: regular,
      color: rgb(0.45, 0.5, 0.56),
    });
  }

  const bytes = (await pdf.save()) as Uint8Array<ArrayBuffer>;
  return new File([bytes], s.sampleName, { type: 'application/pdf' });
}
