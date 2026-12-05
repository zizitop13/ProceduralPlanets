import { expect, test } from '@playwright/test';

test('standalone Studio previews ring particles and rocks at measured distances', async ({ page }) => {
  await page.route('**/api/**', route =>
    route.fulfill({ json: { user: null, projects: [], authenticated: false } }));
  await page.route('**/src/engine/presets.js*', async route => {
    const response = await route.fetch();
    const body = (await response.text())
      .replace(/octaves:\s*\d+/, 'octaves: 3').replace(/chunkRes:\s*\d+/, 'chunkRes: 16')
      .replace(/maxDepth:\s*\d+/, 'maxDepth: 4').replace(/cloudsEnabled:\s*true/, 'cloudsEnabled: false')
      .replace(/atmoEnabled:\s*true/, 'atmoEnabled: false');
    await route.fulfill({ response, body });
  });
  await page.goto('/');
  await expect(page.locator('#pp-loader')).toHaveCount(0, { timeout: 90000 });
  await page.evaluate(async () => {
    const { projectStore } = await import('/src/project/ProjectStore.js');
    await projectStore.save({ id: 'ring-preview', metadata: { name: 'Ring Preview', templateId: 'blank' },
      params: { mode: 'gas', renderVersion: 3, radius: 2000, gasRingsEnabled: true } });
  });
  await page.locator('.lp-card-main').filter({ hasText: 'Ring Preview' }).click();
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Free camera', exact: true }).click();
  await expect(page.getByText('Saturn scale preview')).toBeVisible();

  for (const [meters, label, withRocks] of [[2500, '2.5 km', false], [60, '60.0 m', true]]) {
    await page.evaluate(meters => {
      const { camera, planet } = window.planetStudio;
      const { radius, gasRingInner, gasRingOuter } = planet.params;
      const unit = radius / planet.ringDetail.radiusMeters;
      const midBand = radius * (gasRingInner + gasRingOuter) / 2;
      camera.position.set(midBand, meters * unit, 0).applyQuaternion(planet.gasGroup.quaternion);
      camera.lookAt(camera.position.clone().set(midBand + meters * unit, 0, 0).applyQuaternion(planet.gasGroup.quaternion));
    }, meters);
    await expect(page.getByText('Distance to rings: ' + label, { exact: false })).toBeVisible();
    await expect.poll(() => page.evaluate(() => {
      const detail = window.planetStudio.planetRenderer._ringDetail;
      return [
        Boolean(detail?.particles.object.visible && detail.particles.geometry.drawRange.count > 0),
        Boolean(detail?.rocks.object.visible && detail.rocks.geometry.instanceCount > 0),
      ];
    })).toEqual([true, withRocks]);
  }

  await expect(page.getByText('Q/E to roll', { exact: false })).toBeVisible();
  const pose = () => page.evaluate(() => {
    const { camera } = window.planetStudio;
    return {
      position: camera.position.toArray(),
      forward: camera.getWorldDirection(camera.position.clone()).toArray(),
      orientation: camera.quaternion.toArray(),
    };
  });
  const rollSince = orientation => page.evaluate(orientation => {
    const current = window.planetStudio.camera.quaternion;
    const relative = current.clone().fromArray(orientation).invert().multiply(current);
    return 2 * Math.atan2(relative.z, relative.w);
  }, orientation);
  const before = await pose();
  for (const [key, direction] of [['KeyQ', 1], ['KeyE', -1]]) {
    const { orientation } = await pose();
    await page.keyboard.down(key);
    try {
      await expect.poll(async () => direction * await rollSince(orientation)).toBeGreaterThan(0.05);
    } finally {
      await page.keyboard.up(key);
    }
  }
  const after = await pose();
  expect(after.position).toEqual(before.position);
  after.forward.forEach((value, index) => expect(value).toBeCloseTo(before.forward[index], 8));
});
