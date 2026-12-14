import { describe, expect, it } from 'vitest';
import { ringDistance } from '../src/engine/ringField.js';
import {
  baseOpticalDepth,
  bendingWave,
  chunkOpticalDepthBound,
  createRingPhysicalParameters,
  detailWeight,
  generateParticlePopulation,
  hash01,
  hash32,
  moonletPropeller,
  opticalTransmission,
  orbitalAngularVelocity,
  orbitalPeriod,
  orbitalShear,
  orbitalSpeed,
  particleLOD,
  particleNumber,
  particleVerticalDistribution,
  projectedSize,
  radialGap,
  radialRinglets,
  radialTrackDensity,
  resonanceRadius,
  RING_TRACK_SPACING,
  ringCoordinates,
  ringOpticalDepth,
  ringParticlePosition,
  ringSurface,
  sampleCoverage,
  sampleParticleRadius,
  sampleVerticalOffset,
  selfGravityWake,
  spiralDensityWave,
  strawStructure,
  surfaceMassDensity,
  TAU,
  wakeSpacing,
} from '../src/engine/ringPhysics.js';

const innerRadius = 34_000_000,
  outerRadius = 59_000_000,
  radius = 50_000_000;
const model = (options) =>
  createRingPhysicalParameters({ innerRadius, outerRadius, wake: false, ...options });
const rings = model();

function integrate(start, end, samples, fn) {
  const width = (end - start) / samples;
  let sum = 0;
  for (let i = 0; i < samples; i++) sum += fn(start + (i + 0.5) * width);
  return width * sum;
}

describe('ring geometry and orbital mechanics', () => {
  it('converts an arbitrary orthonormal basis to physical cylindrical coordinates', () => {
    const { r, theta, z, u } = ringCoordinates(
      [10, 11, 12],
      [5, 8, 8],
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
      3,
      7,
    );
    expect(r).toBe(5);
    expect(theta).toBe(Math.atan2(4, 3));
    expect(z).toBe(5);
    expect(u).toBe(0.5);
    expect(ringDistance({ x: innerRadius - 30, y: -40, z: 0 }, innerRadius, outerRadius)).toBe(50);
  });

  it('derives circular speed, period and differential shear from one GM', () => {
    const omega = orbitalAngularVelocity(radius, rings);
    expect(omega ** 2 * radius ** 3).toBeCloseTo(rings.mu, -2);
    expect(orbitalSpeed(radius, rings)).toBe(omega * radius);
    expect(orbitalPeriod(radius, rings) * omega).toBeCloseTo(TAU, 14);
    const numeric =
      (orbitalAngularVelocity(radius + 10, rings) - orbitalAngularVelocity(radius - 10, rings)) /
      20;
    expect(numeric / orbitalShear(radius, rings)).toBeCloseTo(1, 8);
  });

  it('derives inner and outer Lindblad resonances from the same satellite rotation', () => {
    const moonOrbitRadius = 53_000_000;
    const definitions = [-1, 1].map((direction) => ({
      moonOrbitRadius,
      mode: 6,
      direction,
      dampingLength: 75_000,
      amplitude: 0.4,
      phase: 1.7,
    }));
    const p = model({
      densityWaves: [...definitions, { ...definitions[0], moonOrbitRadius: 100_000_000 }],
    });
    expect(p.densityWaves).toHaveLength(2);
    for (const wave of p.densityWaves) {
      expect(wave.radius).toBe(resonanceRadius(moonOrbitRadius, 6, wave.direction));
      expect(wave.patternSpeed).toBeCloseTo(orbitalAngularVelocity(moonOrbitRadius, p), 12);
      expect(wave.sigma).toBe(surfaceMassDensity(baseOpticalDepth(wave.radius, p), p));
      expect(Math.sign(wave.coefficient)).toBe(wave.direction);
      expect(spiralDensityWave(wave.radius - wave.direction, 0, 0, wave).factor).toBe(1);
      expect(spiralDensityWave(wave.radius, 0, 0, wave).wavelength).toBe(Infinity);
      const peak = spiralDensityWave(wave.radius + wave.direction * wave.dampingLength, 0, 0, wave);
      expect(peak.amplitude).toBeCloseTo(0.4, 14);
      expect(peak.wavelength).toBeCloseTo(
        TAU / Math.abs(wave.coefficient * wave.dampingLength),
        10,
      );
    }
  });

  it('uses the stated projection distances and complementary LOD weights', () => {
    const camera = { viewportWidthPx: 1920, horizontalFov: Math.PI / 3 };
    expect(projectedSize(1, 1, camera)).toBeCloseTo(1662.77, 2);
    for (const [diameter, distance] of [
      [20, 4157],
      [10, 2078],
      [1, 208],
      [0.1, 20.8],
      [0.01, 2.08],
      [0.002, 0.416],
    ]) {
      expect(Math.abs(projectedSize(diameter, distance, camera) - 8)).toBeLessThan(0.01);
    }
    expect(detailWeight(2)).toBe(0);
    expect(detailWeight(3)).toBe(0.5);
    expect(detailWeight(4)).toBe(1);
    for (const [index, threshold] of [0.5, 2, 8, 30, 100].entries()) {
      const weights = particleLOD(threshold);
      expect(weights[index]).toBeCloseTo(0.5);
      expect(weights[index + 1]).toBeCloseTo(0.5);
      expect(weights.reduce((a, b) => a + b)).toBeCloseTo(1, 15);
    }
  });
});

describe('physical optical depth', () => {
  it('creates clear radial lanes and retains average density across each track', () => {
    const density = (offset) => radialTrackDensity(offset, rings.seed);
    expect(integrate(0, 4 * RING_TRACK_SPACING, 2048, density) / (4 * RING_TRACK_SPACING)).toBeCloseTo(1, 5);
    const samples = Array.from({ length: 181 }, (_, i) => density(i * 10));
    expect(samples.filter((value) => value === 0).length).toBeGreaterThanOrEqual(21);
    expect(samples[0]).toBeGreaterThan(1);
  });

  it('uses a stable unsigned hash and 21 bounded radial harmonics', () => {
    expect(hash32(0)).toBe(0);
    expect(hash32(1)).toBe(0x688990c0);
    expect(hash32(-1)).toBe(hash32(0xffffffff));
    expect(hash01(42055, 3, 7)).not.toBe(hash01(42055, 7, 3));
    const wavelengths = [];
    expect(
      radialRinglets(radius, innerRadius, 42055, (wavelength) => {
        wavelengths.push(wavelength);
        return 0;
      }),
    ).toBe(1);
    expect(wavelengths).toHaveLength(21);
    expect(wavelengths.at(-1)).toBeCloseTo(0.9536743, 7);
    const mean =
      integrate(innerRadius, innerRadius + 1_000_000, 8192, (r) =>
        radialRinglets(r, innerRadius, 42055),
      ) / 1e6;
    // High powers of two alias on a regular quadrature grid; integrate the
    // exact lowest 12 frequencies for the mean and bound every full sample.
    const bandLimited =
      integrate(innerRadius, innerRadius + 1_000_000, 8192, (r) =>
        radialRinglets(r, innerRadius, 42055, (wavelength, i) => Number(i < 12)),
      ) / 1e6;
    expect(mean).toBeGreaterThan(0.46);
    expect(mean).toBeLessThan(1.54);
    expect(bandLimited).toBeCloseTo(1, 8);
  });

  it('keeps the super-Gaussian half-width and permits exactly empty gaps', () => {
    const p = model({ gaps: [{ centre: radius, width: 100, opacityReduction: 1 }] });
    expect(radialGap(radius, radius, 100, 1)).toBe(0);
    expect(radialGap(radius - 50, radius, 100, 1)).toBe(0.5);
    expect(radialGap(radius + 50, radius, 100, 1)).toBe(0.5);
    expect(ringOpticalDepth(radius, 1, 0, p)).toBe(0);
    expect(ringOpticalDepth(outerRadius + 1, 1, 0, p)).toBe(0);
    expect(ringOpticalDepth(radius + 500, 1, 0, p)).toBeGreaterThan(0);
    expect(opticalTransmission(0, 0)).toBe(1);
    expect(opticalTransmission(1, 0)).toBe(0);
    expect((opticalTransmission(0, 1) + opticalTransmission(2, 1)) / 2).toBeGreaterThan(
      opticalTransmission(1, 1),
    );
  });

  it('derives wake size from Σ and normalizes both clustered fields', () => {
    const p = model({
      wake: {},
      strawRegions: [{ inner: radius - 500, outer: radius + 500, coverage: 1 }],
    });
    const spacing = wakeSpacing(radius, 0.5, p);
    expect(spacing).toBeCloseTo(
      Math.min(
        200,
        Math.max(
          20,
          (1.5 * TAU ** 2 * p.gravitationalConstant * surfaceMassDensity(0.5, p)) /
            orbitalAngularVelocity(radius, p) ** 2,
        ),
      ),
    );
    for (const tile of [p.wakeTile, p.strawTile]) {
      expect(tile.data.length).toBeGreaterThanOrEqual(65536);
      expect(tile.mean).toBeGreaterThan(0.05);
      expect(tile.mean).toBeLessThan(0.95);
      expect(sampleCoverage(tile, 0.23, 0.42)).toBeCloseTo(sampleCoverage(tile, 1.23, -2.58), 12);
    }
    const strata = 65_536;
    let wake = 0,
      straw = 0,
      periodic = 0;
    for (let i = 0; i < strata; i++) {
      const theta = TAU * hash01(513, i, 0);
      const r = radius - 16000 + 32000 * hash01(513, i, 1);
      wake += selfGravityWake(r, theta, 130, 0.67, p);
      straw += strawStructure(r, theta, 130, 0.8, p);
      periodic += Math.abs(
        selfGravityWake(r, theta, 130, 0.67, p) - selfGravityWake(r, theta + TAU, 130, 0.67, p),
      );
    }
    expect(wake / strata).toBeCloseTo(1, 2);
    expect(straw / strata).toBeCloseTo(1, 2);
    expect(periodic / strata).toBeLessThan(1e-8);
  });

  it('keeps short clumps together across a day of differential rotation', () => {
    const p = model({
      wake: {},
      strawRegions: [{ inner: radius - 500, outer: radius + 500, coverage: 1 }],
    });
    const day = 86400;
    // Follow two neighbouring points near a chart centre at that centre's rate.
    // The adjacent chart contributes less than 0.000004 at this offset.
    const advance = orbitalAngularVelocity(radius, p) * day;
    for (const field of [selfGravityWake, strawStructure]) {
      const samples = [];
      for (let i = 0; i < 64; i++) {
        const theta = TAU * hash01(77, i);
        const r = radius + (i % 2 ? 4 : -4);
        const initial = field(r, theta, 0, 0.8, p);
        samples.push(initial);
        expect(field(r, theta + advance, day, 0.8, p)).toBeCloseTo(initial, 4);
      }
      expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.1);
    }
  });

  it('scales co-orbiting moonlet depletion by the Hill radius', () => {
    const time = 1500,
      p = model({
        gaps: [],
        moonlets: [{ orbitRadius: radius, initialPhase: 0.6 }, { orbitRadius: 1000 }],
      });
    expect(p.moonlets).toHaveLength(1);
    const moon = p.moonlets[0],
      hill = moon.hillRadius,
      longitude = 0.6 + time * moon.angularVelocity;
    expect(hill ** 3 / radius ** 3).toBeCloseTo(moon.mass / (3 * p.planetMass), 25);
    for (const sign of [-1, 1]) {
      expect(
        moonletPropeller(
          radius + sign * 2 * hill,
          longitude - (sign * 10 * hill) / radius,
          time,
          moon,
        ),
      ).toBeCloseTo(0.15, 10);
    }
    expect(moonletPropeller(radius + 20 * hill, longitude, time, moon)).toBe(1);
  });
});

describe('particle statistics', () => {
  it('normalizes the logarithmic bins and shared optical-depth to mass conversion', () => {
    expect(rings.bins).toHaveLength(16);
    expect(surfaceMassDensity(0.5, rings)).toBeCloseTo(326, 0);
    for (const exponent of [1, 2.5, 3, 3 + 1e-9, 4]) {
      const p = model({ sizeExponent: exponent });
      expect(p.bins.reduce((sum, bin) => sum + bin.opticalFraction, 0)).toBeCloseTo(1, 12);
      expect(
        p.bins.reduce((sum, bin) => sum + bin.numberPerDepth, 0) / particleNumber(0.001, 10, 1, p),
      ).toBeCloseTo(1, 12);
      const a = sampleParticleRadius(0.001, 10, 0.7, exponent);
      expect(particleNumber(0.001, a, 1, p) / particleNumber(0.001, 10, 1, p)).toBeCloseTo(0.7, 8);
    }
    const authoritative = model({ massReference: { opticalDepth: 0.5, surfaceDensity: 500 } });
    expect(surfaceMassDensity(0.5, authoritative)).toBeCloseTo(500, 10);
  });

  it('displaces the Gaussian centre and derives its normal analytically', () => {
    const p = model({ bendingWaves: [{ radius, amplitude: 174 }] });
    const theta = 0.53,
      t = 3100,
      r = radius - 49_298;
    const wave = p.bendingWaves[0],
      surface = ringSurface(r, theta, t, p);
    expect(bendingWave(radius + 1, theta, t, wave).height).toBe(0);
    const delta = 0.01;
    const dr =
      (ringSurface(r + delta, theta, t, p).height - ringSurface(r - delta, theta, t, p).height) /
      (2 * delta);
    expect(surface.radialSlope).toBeCloseTo(dr, 7);
    expect(Math.hypot(...surface.normal)).toBeCloseTo(1, 13);
    for (const [sigmas, fraction] of [
      [1, 0.682689],
      [2, 0.9545],
      [3, 0.9973],
      [4, 0.999937],
    ]) {
      const h = sigmas * p.scaleHeight;
      expect(
        integrate(surface.height - h, surface.height + h, 1024, (z) =>
          particleVerticalDistribution(r, theta, z, t, p),
        ),
      ).toBeCloseTo(fraction, 5);
    }
    expect(sampleVerticalOffset(6, 0, 0)).toBe(sampleVerticalOffset(6, 1e-12, 0));
    expect(p.halfThickness).toBe(4 * 6 + 10 + 174);
  });

  it('thins seeded Poisson chunks by the full field and keeps orbital identities', () => {
    const p = model({
      gaps: [],
      densityWaves: [
        { radius: radius - 150_000, mode: 2, amplitude: 0.25, dampingLength: 150_000 },
      ],
    });
    const chunk = {
      r1: radius - 20,
      r2: radius + 20,
      theta1: 0,
      theta2: 40 / radius,
      radialIndex: 5,
      angularIndex: 0,
    };
    const bin = p.bins[12];
    const first = generateParticlePopulation(chunk, bin, p);
    expect(first).toEqual(generateParticlePopulation(chunk, bin, p));
    const bound = chunkOpticalDepthBound(chunk.r1, chunk.r2, p);
    const iterations = 256;
    let actual = 0,
      expected = 0;
    for (let i = 0; i < iterations; i++) {
      const shifted = {
        ...chunk,
        angularIndex: i,
        theta1: i * chunk.theta2,
        theta2: (i + 1) * chunk.theta2,
      };
      const sample = generateParticlePopulation(shifted, bin, p);
      actual += sample.length;
      for (const particle of sample) {
        const { r, theta } = particle.initialOrbitalPosition;
        expect(ringOpticalDepth(r, theta, 0, p)).toBeLessThanOrEqual(bound);
        expect(particle.radius).toBeGreaterThanOrEqual(bin.min);
        expect(particle.radius).toBeLessThanOrEqual(bin.max);
      }
      expected +=
        1600 * bin.numberPerDepth * ringOpticalDepth(radius, (i + 0.5) * chunk.theta2, 0, p);
    }
    expect(Math.abs(actual - expected)).toBeLessThan(4 * Math.sqrt(expected));
    expect(first.length).toBeGreaterThan(0);
    const particle = first[0],
      t = 10;
    const position = ringParticlePosition(particle, t, p);
    expect(position.theta).toBeCloseTo(
      particle.initialOrbitalPosition.theta + particle.angularVelocity * t,
      14,
    );
    expect(position.z).toBe(particle.verticalOffset);
  });
});
