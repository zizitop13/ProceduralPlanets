import { expect, test } from '@playwright/test';

test('isolates ring transmission and opens the two displaced-ring fixtures', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /shader|link_status/i.test(message.text())) {
      errors.push(message.text());
    }
  });
  // This preview renders on demand. Retain its drawing buffer for the
  // pixel probe even after Chromium has presented the frame.
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return getContext.call(
        this,
        type,
        type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options,
      );
    };
  });
  await page.goto('/examples/ring-physics.html');
  await expect(page.getByRole('button', { name: 'Planet orbit' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const preview = page.locator('canvas');
  const hasContent = () =>
    preview.evaluate((element) => {
      const copy = document.createElement('canvas');
      copy.width = copy.height = 32;
      const context = copy.getContext('2d');
      context.drawImage(element, 0, 0, 32, 32);
      return context
        .getImageData(0, 0, 32, 32)
        .data.some((channel, i) => i % 4 !== 3 && channel > 30);
    });
  await expect.poll(hasContent).toBe(true);
  const grabFrame = () =>
    preview.screenshot({ mask: [page.getByRole('navigation', { name: 'Camera views' })] });
  const before = await grabFrame();
  await page.getByText('Ring diagnostics', { exact: true }).click();
  await page.getByLabel('Display').selectOption('ring_transmission');
  await page.getByLabel('Background transmission').uncheck();
  await page.getByText('Ring diagnostics', { exact: true }).click();
  await expect.poll(async () => (await grabFrame()).equals(before)).toBe(false);
  for (const name of ['Moonlet waves', 'Dense edge peaks']) {
    const button = page.getByRole('button', { name });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(hasContent).toBe(true);
  }
  expect(errors).toEqual([]);
});
