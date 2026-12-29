import { expect, expectNoSidewaysScroll, openTool, savedFile, test, watchPage } from '@e2e/support';

const ID = 'data/json-studio';

test('formats, explores tree, queries JSONPath, compares diffs, and converts JSON', async ({
  page,
}) => {
  const watch = watchPage(page);
  await openTool(page, ID);

  await page.getByRole('button', { name: 'Load sample' }).first().click();

  // Format & Validate
  await expect(
    page.getByRole('region', { name: 'Formatted output' }).getByText('Valid JSON'),
  ).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Formatted output' })).toHaveValue(
    /9007199254740993/,
  );

  // Interactive Tree
  await page.getByRole('tab', { name: 'Tree' }).click();
  await expect(page.getByRole('button', { name: 'Copy JSONPath: $', exact: true })).toBeVisible();

  // JSONPath Query (via worker)
  await page.getByRole('tab', { name: 'Query' }).click();
  await page.getByLabel('JSONPath expression').fill('$.store.book[*].title');
  await expect(page.getByText('2 matches', { exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'JSONPath query' })
      .getByText('Sayings of the Century')
      .first(),
  ).toBeVisible();

  // Diff
  await page.getByRole('tab', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Load diff sample' }).click();
  await expect(page.getByText('$.store.currency')).toBeVisible();

  // Convert (YAML + export)
  await page.getByRole('tab', { name: 'Convert' }).click();
  await expect(page.getByRole('textbox', { name: 'Converted output' })).toHaveValue(/Fenix Books/);
  const saved = await savedFile(page, () =>
    page.getByRole('button', { name: /^Save/ }).first().click(),
  );
  expect(saved.name).toBe('converted.yaml');
  expect(saved.bytes.toString('utf8')).toContain('Fenix Books');

  await expectNoSidewaysScroll(page, 'JSON Studio');
  watch.assertClean();
});
