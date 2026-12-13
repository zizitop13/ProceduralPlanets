import { expect, test } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { RingDetail } from '../src/engine/RingDetail.js';
import {
  particleGeometry,
  particleProjectedArea,
  particleRotation,
  particleRotationPeriod,
  particleShape,
  particleShapeFamily,
  RING_PARTICLE_BOUND,
} from '../src/engine/ringParticles.js';

const axisRatios = [
  [1, 1.5],
  [1.2, 2],
  [1.8, 3],
  [2, 3.5],
  [1.5, 3],
];
const seedFor = (family) =>
  Array.from({ length: 512 }, (_, i) => i).find((seed) => particleShapeFamily(seed) === family);

test('assigns the five shape families without changing the configured variant budget', () => {
  const count = 16_384;
  const frequencies = [0, 0, 0, 0, 0];
  const variants = { low: new Set(), medium: new Set(), high: new Set() };
  for (let seed = 0; seed < count; seed++) {
    frequencies[particleShapeFamily(seed)]++;
    for (const [quality, set] of Object.entries(variants)) {
      set.add(particleShape(seed, quality).id);
    }
  }
  expect(Object.values(variants).map((set) => set.size)).toEqual([16, 32, 64]);
  [0.4, 0.25, 0.2, 0.1, 0.05].forEach((weight, i) => {
    expect(Math.abs(frequencies[i] / count - weight)).toBeLessThan(0.01);
  });
});

test.each(axisRatios.map((range, family) => [family, range]))(
  'calibrates reusable family %i geometry across the three mesh levels',
  (family, [minRatio, maxRatio]) => {
    const radius = 0.38;
    const shape = particleShape(seedFor(family));
    const geometry = [1, 2, 3].map((level) => particleGeometry(radius, shape, level));
    try {
      for (const rock of geometry) {
        const positions = rock.getAttribute('position').array;
        rock.computeBoundingBox();
        const axes = rock.boundingBox.getSize(new Vector3()).toArray();
        const ratio = Math.max(...axes) / Math.min(...axes);
        expect(ratio).toBeGreaterThanOrEqual(minRatio);
        expect(ratio).toBeLessThanOrEqual(maxRatio);
        rock.computeBoundingSphere();
        expect(rock.boundingSphere.radius).toBeLessThan(radius * RING_PARTICLE_BOUND);
        const area = particleProjectedArea(positions, 23, 49);
        expect(Math.abs(area / (Math.PI * radius ** 2) - 1)).toBeLessThan(0.05);
        const { volume, densityScale } = rock.userData;
        expect(volume).toBeGreaterThan(0);
        expect(volume * densityScale).toBeCloseTo((4 / 3) * Math.PI * radius ** 3, 10);
        if (family === 1)
          expect(rock.getAttribute('aFracture').array.some((w) => w >= 1)).toBe(true);
      }
      const repeat = particleGeometry(radius, shape, 2);
      expect(repeat.getAttribute('position').array).toEqual(
        geometry[1].getAttribute('position').array,
      );
      repeat.dispose();
    } finally {
      geometry.forEach((rock) => rock.dispose());
    }
  },
);

test('uses deterministic, periodic uniform quaternions independent of scale', () => {
  const spin = new Quaternion(),
    axis = new Vector3();
  const orientation = (seed, seconds) =>
    particleRotation(seed, seconds, new Quaternion(), spin, axis);
  const mean = [0, 0, 0, 0];
  const count = 4096;
  for (let seed = 0; seed < count; seed++) {
    const period = particleRotationPeriod(seed);
    expect(period).toBeGreaterThanOrEqual(10);
    expect(period).toBeLessThanOrEqual(3600);
    const first = orientation(seed, 0);
    first.toArray().forEach((value, i) => {
      mean[i] += value ** 2 / count;
    });
    const time = 72_000_000 + seed * 12.5;
    expect(Math.abs(orientation(seed, time).dot(orientation(seed, time + period)))).toBeCloseTo(
      1,
      9,
    );
  }
  for (const value of mean) expect(Math.abs(value - 0.25)).toBeLessThan(0.02);
  expect(
    Math.abs(orientation(91, 0).dot(orientation(91, particleRotationPeriod(91) / 4))),
  ).toBeLessThan(0.99);
});

test('disposes reusable particle batches and shared shader materials', () => {
  const renderer = new RingDetail();
  const shape = particleShape(61);
  const fragment = renderer.batch(2, shape);
  expect(renderer.batch(2, shape)).toBe(fragment);
  const assets = [fragment.geometry, renderer.sprites.geometry, ...renderer.materials];
  const disposed = [];
  for (const asset of assets) asset.addEventListener('dispose', () => disposed.push(asset));
  renderer.dispose();
  expect(disposed).toHaveLength(assets.length);
  expect(renderer.scene.children).toHaveLength(0);
  expect(renderer.rocks.size).toBe(0);
});
