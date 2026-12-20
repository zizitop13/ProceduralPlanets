import { expect, test } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { Planet } from '../src/engine/Planet.js';
import { RingDetail } from '../src/engine/RingDetail.js';
import { radialTrackDensity } from '../src/engine/ringPhysics.js';

test('uses spots at distance and keeps close ring rocks populated after time warp', () => {
  const radiusMeters = 30_000_000;
  const planet = new Planet({
    preset: 'ringed',
    radius: 11.5,
    gasTilt: 0,
    gasRingInner: 1.13,
    gasRingOuter: 1.97,
    gasRingOpacity: 0.055,
  });
  const metresPerUnit = radiusMeters / planet.params.radius;
  planet.setRingDetail(2 * radiusMeters, 9.4828e15);
  const ring = planet._updatePhysicalRing();
  planet.updateMatrixWorld();
  const width = 1536;
  const camera = new PerspectiveCamera(42, 16 / 9, 0.05 / metresPerUnit, 4_000_000);
  const focal = 0.5 * width * camera.projectionMatrix.elements[0];
  const detail = new RingDetail();
  try {
    function view(height, seconds) {
      camera.position.set(54_000_000, height, 0).divideScalar(metresPerUnit);
      camera.lookAt(54_000_050 / metresPerUnit, (height - 20) / metresPerUnit, 0);
      camera.updateMatrixWorld();
      ring.prepare(
        camera.position,
        planet.gasGroup.quaternion,
        camera,
        metresPerUnit,
        seconds,
        focal,
        0.05,
      );
      detail.prepare(planet, ring, camera, width, focal, seconds);
      const rocks = [...detail.rocks.values()].reduce((count, batch) => count + batch.count, 0);
      return { rocks, spots: detail.sprites.count };
    }

    function nearbyGrains() {
      const positions = detail.sprites.geometry.getAttribute('position');
      const sizes = detail.sprites.geometry.getAttribute('aDust');
      const path = detail.sprites.geometry.getAttribute('aIcePath');
      const point = new Vector3();
      let grains = 0;
      for (let i = 0; i < detail.sprites.count; i++) {
        if (sizes.getX(i) === 0 || point.fromBufferAttribute(positions, i).length() >= 100) continue;
        expect(path.getY(i)).toBeGreaterThan(0);
        grains++;
      }
      return grains;
    }

    const distant = view(500, 0);
    expect(nearbyGrains()).toBe(0);
    expect(distant.spots).toBeGreaterThan(100);
    expect(distant.rocks).toBeLessThan(distant.spots / 10);
    for (const seconds of [0, 1_000_000, 32_000_000]) {
      const close = view(10, seconds);
      expect(close.spots).toBeGreaterThan(100);
      expect(close.rocks).toBeGreaterThan(0);
      expect(detail.present).toBe(true);
      expect(nearbyGrains()).toBeGreaterThan(0);
      expect(detail.uniforms.uIceLayer.value.y).toBe(ring.model.scaleHeight);
      ring.setDebug('ring_final_composite', { volumetricIce: false });
      expect(view(10, seconds).rocks).toBe(close.rocks);
      expect(detail.uniforms.uIceLayer.value.y).toBe(0);
      expect(nearbyGrains()).toBe(0);
      ring.setDebug('ring_final_composite', {});
    }
  } finally {
    detail.dispose();
    planet.dispose();
  }
});

test.each([
  [1000, 0],
  [2000, 0.08],
  [2500, 0.54],
  [5000, 1],
  [7000, 1],
])('shows fine dust beyond a ship at a %im camera distance', (shipDistance, haze) => {
  const radiusMeters = 30_000_000;
  const planet = new Planet({
    preset: 'ringed', radius: 11.5, gasTilt: 0,
    gasRingInner: 1.13, gasRingOuter: 1.97, gasRingOpacity: 0.055,
  });
  const metresPerUnit = radiusMeters / planet.params.radius;
  planet.setRingDetail(2 * radiusMeters, 9.4828e15);
  const ring = planet._updatePhysicalRing();
  const camera = new PerspectiveCamera(42, 16 / 9, 0.05 / metresPerUnit, 4_000_000);
  const shipRadius = 56_500_000;
  camera.position.set(shipRadius, shipDistance * 0.32, -shipDistance * Math.sqrt(1 - 0.32 ** 2))
    .divideScalar(metresPerUnit);
  camera.lookAt(shipRadius / metresPerUnit, 0, 0);
  camera.updateMatrixWorld();
  planet.updateMatrixWorld();
  const width = 1536;
  const focal = 0.5 * width * camera.projectionMatrix.elements[0];
  const detail = new RingDetail();
  try {
    const focus = new Vector3(0, 0, -shipDistance);
    ring.prepare(camera.position, planet.gasGroup.quaternion, camera, metresPerUnit, 0, focal, 0.05, 0, focus);
    expect(ring.uniforms.uPRFocus.value.w).toBeCloseTo(haze);
    detail.prepare(planet, ring, camera, width, focal, 0);
    const sizes = detail.sprites.geometry.getAttribute('aDust');
    const positions = detail.sprites.geometry.getAttribute('position');
    const look = camera.getWorldDirection(new Vector3()).applyQuaternion(ring.basis.clone().invert());
    const ship = look.clone().multiplyScalar(shipDistance);
    const point = new Vector3();
    let beyondShip = 0;
    let aheadNearShip = 0;
    let fine = 0;
    let dust = 0;
    for (let i = 0; i < detail.sprites.count; i++) {
      const size = sizes.getX(i);
      if (size === 0) continue;
      dust++;
      if (size < 0.6) fine++;
      point.fromBufferAttribute(positions, i);
      const depth = point.dot(look);
      if (depth > shipDistance + 1000) beyondShip++;
      if (depth > shipDistance && point.distanceToSquared(ship) < 1000 ** 2) {
        aheadNearShip++;
      }
      expect(size).toBeLessThan(0.82);
      const radius = Math.hypot(ring.eye.x + point.x, ring.eye.z + point.z);
      expect(radialTrackDensity(radius - ring.model.innerRadius, ring.model.seed)).toBeGreaterThan(0);
    }
    expect(beyondShip).toBeGreaterThan(30);
    expect(aheadNearShip).toBeGreaterThan(0);
    expect(fine / dust).toBeGreaterThan(0.65);
    ring.prepare(camera.position, planet.gasGroup.quaternion, camera, metresPerUnit, 0, focal, 0.05);
    expect(ring.uniforms.uPRFocus.value.w).toBe(1);
  } finally {
    detail.dispose();
    planet.dispose();
  }
});
