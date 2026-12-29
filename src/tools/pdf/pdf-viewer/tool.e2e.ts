import { expect, openTool, test, watchPage } from '@e2e/support';

test('opens sample PDF, switches bookmarks/thumbnails, rotates, zooms, and searches text', async ({
  page,
}) => {
  const watch = watchPage(page);
  await openTool(page, 'pdf/pdf-viewer');
  await page.getByRole('button', { name: 'Try a sample PDF' }).click();

  await expect(page.locator('[data-viewer-stage][data-viewer-page="1"]')).toBeVisible({
    timeout: 30_000,
  });

  // Rotation check.
  await page.getByRole('button', { name: 'Rotate view right' }).click();
  await expect(page.locator('[data-rotation]')).toHaveText('90°');

  // Zoom check.
  await page.getByRole('button', { name: '100%' }).click();
  await expect(page.locator('[data-zoom]')).toHaveText('100%');

  // Bookmarks tab & navigation to page 2.
  await page.getByRole('button', { name: 'Bookmarks' }).click();
  await page.getByRole('button', { name: /Appendix & Maintenance/ }).click();
  await expect(page.locator('[data-viewer-stage][data-viewer-page="2"]')).toBeVisible();

  // Cross-page search jumps back to page 1.
  await page.getByLabel('Search in PDF').fill('solar');
  await expect(page.locator('[data-search-status]')).toHaveText('1 of 2', { timeout: 15_000 });
  await expect(page.locator('[data-viewer-stage][data-viewer-page="1"]')).toBeVisible();

  watch.assertClean();
});
