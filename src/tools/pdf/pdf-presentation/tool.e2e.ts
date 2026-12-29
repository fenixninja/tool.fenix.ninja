import { expect, openTool, test, watchPage } from '@e2e/support';

test('presents a sample deck with keyboard nav, fullscreen fallback, laser, thumbnails, and timer', async ({
  page,
}) => {
  const watch = watchPage(page);
  await openTool(page, 'pdf/pdf-presentation');
  await page.getByRole('button', { name: 'Try a sample deck' }).click();

  await expect(page.locator('[data-slide-status]')).toHaveText('Slide 1 of 3', { timeout: 30_000 });

  // Keyboard navigation.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-slide-status]')).toHaveText('Slide 2 of 3');
  await page.keyboard.press('End');
  await expect(page.locator('[data-slide-status]')).toHaveText('Slide 3 of 3');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-slide-status]')).toHaveText('Slide 2 of 3');
  await page.keyboard.press('Home');
  await expect(page.locator('[data-slide-status]')).toHaveText('Slide 1 of 3');

  // Laser toggle.
  await page.keyboard.press('l');
  await expect(page.locator('[data-laser-toggle]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-laser-active="true"]')).toBeVisible();

  // Thumbnails toggle.
  await page.keyboard.press('t');
  await expect(page.locator('[data-thumbnails-strip]')).toBeVisible();

  // Timer pause/resume toggle.
  await expect(page.locator('[data-timer]')).toBeVisible();
  await page.keyboard.press('p');
  await expect(page.locator('[data-timer-toggle]')).toHaveAccessibleName('Start timer');

  // Blackout toggle.
  await page.keyboard.press('b');
  await expect(page.locator('[data-blackout-overlay]')).toBeVisible();
  await page.keyboard.press('b');
  await expect(page.locator('[data-blackout-overlay]')).toBeHidden();

  // Fullscreen toggle (native or CSS fallback).
  await page.keyboard.press('f');
  await expect(page.locator('[data-presentation]')).toHaveAttribute(
    'data-presentation-fullscreen',
    'true',
  );
  await page.keyboard.press('f');
  await expect(page.locator('[data-presentation]')).toHaveAttribute(
    'data-presentation-fullscreen',
    'false',
  );

  watch.assertClean();
});
