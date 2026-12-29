import { expect, openTool, pngSize, savedFile, test, watchPage } from '@e2e/support';

test('loads sample photo, rotates with undo/redo, applies filter, compares, annotates, and exports PNG', async ({
  page,
}) => {
  const watch = watchPage(page);
  await openTool(page, 'image/photo-editor');

  await page.getByRole('button', { name: 'Try a sample photo' }).click();

  const canvas = page.getByRole('img', { name: /sample-photo\.png/ });
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const stage = page.getByRole('region', { name: 'Canvas preview' });
  await expect(stage).toContainText('1200 × 800 px');

  await page.getByRole('button', { name: 'Rotate right 90°' }).click();
  await expect(stage).toContainText('800 × 1200 px');

  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await undo.click();
  await expect(stage).toContainText('1200 × 800 px');

  await redo.click();
  await expect(stage).toContainText('800 × 1200 px');

  await page.getByRole('tab', { name: 'Filters' }).click();
  const grayscale = page.getByRole('switch', { name: 'Grayscale' });
  await grayscale.click();
  await expect(grayscale).toBeChecked();

  const compare = page.getByRole('button', { name: 'Compare' });
  await expect(compare).toHaveAttribute('aria-pressed', 'false');
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'true');
  await compare.click();
  await expect(compare).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('tab', { name: 'Annotate' }).click();
  const overlayInput = page.getByRole('textbox', { name: 'Overlay text' });
  await overlayInput.fill('Studio export');
  await expect(overlayInput).toHaveValue('Studio export');

  const saveButton = page.getByRole('button', { name: 'Save sample-photo-edited.png' });
  await expect(saveButton).toBeVisible();
  const file = await savedFile(page, () => saveButton.click());
  expect(file.name).toBe('sample-photo-edited.png');
  expect(pngSize(file.bytes)).toEqual({ width: 800, height: 1200 });

  watch.assertClean();
});
