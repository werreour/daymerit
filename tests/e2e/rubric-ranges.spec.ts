import { test, expect } from '@playwright/test';
test('scoring ranges distinguish endpoints, preserve criteria and fit narrow panels', async ({
  page,
}) => {
  await page.setExtraHTTPHeaders({ 'x-preview-fixture': 'true' });
  await page.route('**/api/rubric', (route) =>
    route.fulfill({
      json: {
        notes: '## General instruction\n\nChoose a score from the evidence.',
        version: 1,
        updatedAt: new Date().toISOString(),
        rules: [
          {
            id: 'run',
            title: 'Running',
            unit: 'run',
            points: { min: 5, max: 10 },
            criteria: '**7 points** for meaningful effort.',
          },
          {
            id: 'scroll',
            title: 'Mindless scrolling',
            unit: 'session',
            points: { min: -8, max: -2 },
            criteria: 'Subtract according to duration.',
          },
          {
            id: 'reflect',
            title: 'A deliberately long reflection activity title',
            unit: 'session',
            points: { min: -2, max: 2 },
            criteria: 'Use the agreed context.',
          },
          {
            id: 'zero',
            title: 'Neutral observation',
            unit: 'entry',
            points: 0,
            criteria: 'No points.',
          },
        ],
      },
    }),
  );
  const languages: Record<string, string> = {
    en: 'to',
    ru: 'до',
    es: 'a',
    pt: 'a',
    fr: 'à',
    de: 'bis',
    it: 'a',
    uk: 'до',
    ja: '〜',
    zh: '至',
  };
  for (const [language, separator] of Object.entries(languages)) {
    await page.goto('/?screen=rubric&month=2026-12&lang=' + language);
    const ranges = page.locator('.rubric-score-range');
    await expect(ranges).toHaveCount(3);
    await expect(ranges.nth(0)).toHaveText('+5' + separator + '+10');
    await expect(ranges.nth(1)).toHaveText('−8' + separator + '−2');
    await expect(ranges.nth(2)).toHaveClass(/neutral/);
    await expect(ranges.nth(2).locator('.negative')).toHaveText('−2');
    await expect(ranges.nth(2).locator('.positive')).toHaveText('+2');
    await expect(ranges.nth(2)).toHaveAttribute(
      'aria-label',
      new RegExp('−2 ' + separator + ' \\+2'),
    );
    await expect(page.locator('.rubric-rule').first().locator('.markdown strong')).toHaveText(
      '7 points',
    );
    const fits = await ranges.evaluateAll((nodes) =>
      nodes.every((node) => {
        const range = node.getBoundingClientRect();
        const row = node.closest('.rubric-rule-heading')!.getBoundingClientRect();
        return range.right <= row.right + 1 && range.left >= row.left && range.height <= 25;
      }),
    );
    expect(fits).toBe(true);
    await page.screenshot({
      path: 'output/ui-review/rubric-range-' + test.info().project.name + '-' + language + '.png',
      animations: 'disabled',
    });
  }
});
