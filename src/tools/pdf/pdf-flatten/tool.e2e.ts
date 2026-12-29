import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { expect, openTool, savedFile, test, watchPage } from '@e2e/support';

test('flattens AcroForm fields and non-link annotations while keeping links', async ({ page }) => {
  const watch = watchPage(page);
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  sheet.drawText('Contract Summary', { x: 50, y: 760, size: 16, font });

  const form = pdf.getForm();
  const nameField = form.createTextField('signer');
  nameField.setText('Grace Hopper');
  nameField.addToPage(sheet, { x: 50, y: 700, width: 200, height: 22 });

  const linkAnnot = pdf.context.register(
    pdf.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Link'),
      Rect: pdf.context.obj([50, 640, 200, 660]),
      A: pdf.context.obj({ S: PDFName.of('URI'), URI: 'https://example.com' }),
    }),
  );
  sheet.node.set(PDFName.of('Annots'), pdf.context.obj([linkAnnot]));

  await openTool(page, 'pdf/pdf-flatten');
  await page.locator('[data-tool] input[type="file"]').setInputFiles({
    name: 'contract.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await pdf.save()),
  });

  await page.getByRole('button', { name: 'Flatten PDF' }).click();
  const download = page.getByRole('button', { name: 'Save contract-flattened.pdf', exact: true });
  await expect(download).toBeVisible({ timeout: 30_000 });

  const saved = await savedFile(page, () => download.click());
  expect(saved.name).toBe('contract-flattened.pdf');

  const out = await PDFDocument.load(saved.bytes);
  expect(out.getForm().getFields()).toHaveLength(0);
  expect(out.getPage(0).node.Annots()?.size()).toBe(1);
  watch.assertClean();
});
