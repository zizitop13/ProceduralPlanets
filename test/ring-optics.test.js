import { describe, expect, it } from 'vitest';
import {
  compositeRingColour,
  finiteRingIntervals,
  finiteVolumeTransmission,
  planetShadowOnRing,
  planetToRingIntersection,
  ringShadowOnPlanet,
  ringTransmission,
} from '../src/engine/ringTransmission.js';
import {
  meanRingReflectance,
  radialRingMaterial,
  ringParticleMaterial,
} from '../src/engine/ringMaterial.js';
import { createRingPhysicalParameters } from '../src/engine/ringPhysics.js';

const ring = createRingPhysicalParameters({
  innerRadius: 35e6,
  outerRadius: 58e6,
  gaps: [],
  wake: false,
  straw: false,
});
const constantDepth = { opticalDepthAt: () => 0.5 };

describe('physical ring transmission', () => {
  it('uses the analytical slab across the reference optical depths and view elevations', () => {
    for (const tau of [0, 0.05, 0.1, 0.5, 2, 4.6]) {
      for (const degrees of [90, 45, 30, 10, 5, 1, -10]) {
        const mu = Math.sin((degrees * Math.PI) / 180);
        const analytical = Math.exp(-Math.min(tau / Math.abs(mu), 16));
        expect(Math.abs(ringTransmission(tau, mu) / analytical - 1)).toBeLessThan(1e-5);
      }
    }
    expect(ringTransmission(0, 0)).toBe(1);
    expect(ringTransmission(2, 0)).toBe(Math.exp(-16));
  });

  it('clips both annuli and the vertical Gaussian and adds neither depth nor light in empty space', () => {
    const r = 43e6;
    expect(finiteRingIntervals([0, 0, 0], [1, 0, 0], ring)).toEqual([[35e6, 58e6]]);
    expect(finiteRingIntervals([59e6, 0, 0], [-1, 0, 0], ring)).toEqual([
      [1e6, 24e6],
      [94e6, 117e6],
    ]);
    const surface = finiteVolumeTransmission([r, 100, 0], [0, -1, 0], 0, ring, constantDepth);
    const inside = finiteVolumeTransmission([r, 0, 0], [0, -1, 0], 0, ring, constantDepth);
    expect(surface.opticalPathDepth).toBeCloseTo(0.5, 3);
    expect(inside.opticalPathDepth).toBeCloseTo(surface.opticalPathDepth / 2, 6);
    expect(
      finiteVolumeTransmission([r, ring.halfThickness + 1, 0], [1, 0, 0], 0, ring, constantDepth)
        .transmission,
    ).toBe(1);
    expect(
      finiteVolumeTransmission([r, 0, 0], [1, 0, 0], 0, ring, constantDepth).transmission,
    ).toBe(Math.exp(-16));
    const sky = [0.2, 0.5, 0.8];
    expect(compositeRingColour(sky, [0, 0, 0], [0, 0, 0], [0, 0, 0], 1)).toEqual(sky);
    expect(compositeRingColour(sky, [0.2, 0, 0], [0, 0.5, 0], [0, 0, 1], 0)).toEqual([0.2, 0.5, 1]);
  });

  it('matches finite slab transmission at all reference depths even with a tall bounding volume', () => {
    const p = { ...ring, halfThickness: 6400 };
    for (const tau of [0, 0.05, 0.1, 0.5, 2, 4.6]) {
      const options = { opticalDepthAt: () => tau };
      const point = [43e6, -10000, 0];
      expect(ringShadowOnPlanet(point, [0, 1, 0], 0, p, options)).toBeCloseTo(Math.exp(-tau), 6);
      for (const angle of [1, 5, 10, 30, 45, 90]) {
        const elevation = (angle * Math.PI) / 180;
        const ray = [Math.cos(elevation), Math.sin(elevation), 0];
        const measured = finiteVolumeTransmission(point, ray, 0, p, options);
        const analytical = ringTransmission(tau, ray[1]);
        expect(Math.abs(measured.transmission / analytical - 1)).toBeLessThan(1e-5);
      }
    }
  });

  it('shadows only if the stellar ray crosses ring material while the planet is in front of the star', () => {
    const point = [0, -25e6, 0],
      direction = [Math.sqrt(0.75), 0.5, 0];
    const hit = planetToRingIntersection(point, direction, ring.innerRadius, ring.outerRadius);
    expect(hit.r).toBeCloseTo(25e6 * Math.sqrt(3), 5);
    expect(
      planetToRingIntersection(point, direction, ring.innerRadius, ring.outerRadius, 49e6),
    ).toBeNull();
    expect(ringShadowOnPlanet(point, direction, 0, ring, constantDepth)).toBeCloseTo(
      Math.exp(-1),
      4,
    );
    expect(
      ringShadowOnPlanet(point, direction, 0, ring, { ...constantDepth, starAngularRadius: 0.005 }),
    ).toBeCloseTo(Math.exp(-1), 3);
    expect(
      ringShadowOnPlanet(point, [direction[0], -direction[1], 0], 0, ring, constantDepth),
    ).toBe(1);
    expect(ringShadowOnPlanet(point, [1, 0, 0], 0, ring, constantDepth)).toBe(1);
    expect(planetShadowOnRing([-40e6, 0, 0], [1, 0, 0], 30e6)).toBe(0);
    expect(planetShadowOnRing([40e6, 0, 0], [1, 0, 0], 30e6)).toBe(1);
    expect(
      planetShadowOnRing([-Math.sqrt(40e6 ** 2 - 30e6 ** 2), 30e6, 0], [1, 0, 0], 30e6),
    ).toBeCloseTo(0.5, 9);
  });
});

it('preserves normalized material fractions and the area-weighted colour across LOD', () => {
  const model = createRingPhysicalParameters({
    innerRadius: 35e6,
    outerRadius: 58e6,
    wake: false,
    straw: false,
    regions: [
      {
        inner: 46e6,
        outer: 48e6,
        opticalDepth: 0.5,
        materialProbabilities: [2, 1, 1, 0, 0, 0, 0],
      },
    ],
  });
  for (const r of [36e6, 39e6, 46e6, 47e6, 50e6, 57e6]) {
    const probabilities = radialRingMaterial(r, model);
    expect(probabilities.reduce((sum, p) => sum + p, 0)).toBeCloseTo(1, 7);
    expect(ringParticleMaterial(r, 42055, model)).toEqual(ringParticleMaterial(r, 42055, model));
  }
  const r = 47e6,
    weights = radialRingMaterial(r, model);
  expect(weights).toEqual([0.5, 0.25, 0.25, 0, 0, 0, 0]);
  const mean = meanRingReflectance(weights);
  const population = [0, 0, 0];
  const count = 5000;
  for (let id = 0; id < count; id++) {
    const { color } = ringParticleMaterial(r, id, model, 100_000);
    for (let i = 0; i < 3; i++) population[i] += color[i] / count;
  }
  for (let i = 0; i < 3; i++) expect(Math.abs(population[i] / mean[i] - 1)).toBeLessThan(0.05);
});
