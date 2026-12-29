import { expect, openTool, test, watchPage } from '@e2e/support';

test('opens the editor preset with the highlight tool selected', async ({ page }) => {
  const watch = watchPage(page);
  await openTool(page, 'pdf/pdf-annotate');
  await page.getByRole('button', { name: 'Try a sample PDF' }).click();
  await expect(page.locator('[data-stage][data-stage-page="1"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-tool-button="highlight"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  watch.assertClean();
});
