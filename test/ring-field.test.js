import { describe, expect, it } from 'vitest';
import { RING_FADE_START_METERS, ringDistance, visitRingCells } from '../src/engine/ringField.js';

const radius = 55_957_000;
const mu = 9_482_800e9;
const field = {
  inner: 34_000_000, outer: 59_000_000, planetRadius: 30_000_000,
  mu, seconds: 0, spin: 0, seed: 73129,
};
const rocks = { range: 100, spacing: 10, thickness: 13 };

function sample(eye, seconds = 0, spin = 0) {
  const cells = new Map();
  visitRingCells({ ...field, eye, seconds, spin }, rocks,
    (x, y, z, rr, id) => cells.set(id, { x, y, z, rr }));
  return cells;
}

describe('physical ring detail', () => {
  it('samples the expanded particle field on either side of the ring', () => {
    const particles = { range: RING_FADE_START_METERS, spacing: 57, thickness: 20 };
    for (const height of [2500, -2500, 3100, -3100]) {
      let count = 0;
      visitRingCells({ ...field, eye: { x: radius, y: height, z: 0 } }, particles, (x, y, z) => {
        expect(Math.hypot(x, y, z)).toBeLessThan(3000);
        count++;
      });
      if (Math.abs(height) < 3000) expect(count).toBeGreaterThan(2000);
      else expect(count).toBe(0);
    }
  });

  it('uses the distance to the finite band on either side of the plane', () => {
    expect(ringDistance({ x: radius, y: -100, z: 0 }, field.inner, field.outer)).toBe(100);
    expect(ringDistance({ x: field.inner - 30, y: 40, z: 0 }, field.inner, field.outer)).toBe(50);
    expect(ringDistance({ x: field.outer + 30, y: -40, z: 0 }, field.inner, field.outer)).toBe(50);
    expect(sample({ x: radius, y: 110, z: 0 }).size).toBe(0);
  });

  it('keeps the same nearby cells when the camera travels with the orbit', () => {
    const time = 10;
    const bodySpin = 0.05;
    const phase = Math.sqrt(mu / radius ** 3) * time + bodySpin;
    const before = sample({ x: radius, y: 10, z: 0 });
    const after = sample({ x: radius * Math.cos(phase), y: 10, z: radius * Math.sin(phase) }, time, bodySpin);
    expect(before.size).toBeGreaterThan(200);
    let matched = 0;
    for (const [id, point] of before) {
      const current = after.get(id);
      if (!current) continue;
      const x = point.x * Math.cos(phase) - point.z * Math.sin(phase);
      const z = point.x * Math.sin(phase) + point.z * Math.cos(phase);
      expect(Math.hypot(current.x - x, current.y - point.y, current.z - z)).toBeLessThan(0.5);
      matched++;
    }
    expect(matched / before.size).toBeGreaterThan(0.95);
  });

  it('keeps stable IDs across the longitude seam', () => {
    const a = sample({ x: -radius, y: 0, z: 0.01 });
    const b = sample({ x: -radius, y: 0, z: -0.01 });
    let matched = 0;
    for (const [id, point] of a) {
      const current = b.get(id);
      if (!current) continue;
      expect(Math.abs(current.z - point.z - 0.02)).toBeLessThan(1e-6);
      matched++;
    }
    expect(matched).toBeGreaterThan(200);
  });
});
