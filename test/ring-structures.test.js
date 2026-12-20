import { expect, test } from 'vitest';
import { PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { disturbances } from '../examples/ring-disturbances.js';
import {
  createRingPhysicalParameters,
  displacedRingGap,
  displacedRingParticleDistribution,
  moonletEdgeWave,
  moonletRelativeCoordinates,
  orbitalAngularVelocity,
  ringEdgeNaturalOscillation,
  ringSurface,
  sampleRingParticleVerticalOffset,
  spiralDensityWave,
  TAU,
  verticalPeakField,
  verticalStructureShadow,
  waveFilter,
  wrapAngle,
  radialRinglets,
  resolvedRinglets,
} from '../src/engine/ringPhysics.js';
import { PhysicalRing } from '../src/engine/ringRendering.ts';
import { finiteVolumeTransmission } from '../src/engine/ringTransmission.js';

const model = (options) =>
  createRingPhysicalParameters({
    innerRadius: 70e6,
    outerRadius: 139e6,
    wake: false,
    straw: false,
    ...options,
  });
const daphnis = model(disturbances.moonlet);
const dense = model(disturbances.peaks);
const peakR = 115045969;
const peakTheta = 0.03757280709380162;

test('42 km gap responds on opposite downstream sides with the local shear wavelength', () => {
  const moon = daphnis.moonlets[0];
  expect(moon.gapWidth).toBe(42000);
  for (const edge of moon.edges) {
    const theta = (-edge.side * edge.wavelength) / (4 * moon.orbitRadius);
    const { vRelative, x } = moonletRelativeCoordinates(edge.radius, theta, 0, 0, moon);
    expect(x).toBe(edge.side * 21000);
    expect(Math.sign(vRelative)).toBe(-edge.side);
    const wave = moonletEdgeWave(theta, 0, moon, edge.side);
    expect(wave.displacement).toBeGreaterThan(0);
    expect(moonletEdgeWave(-theta, 0, moon, edge.side).displacement).toBe(0);
    expect(wave.wavelength).toBeCloseTo(
      (TAU * Math.abs(vRelative)) / orbitalAngularVelocity(edge.radius, daphnis),
      6,
    );
    expect(wave.wavelength).toBeGreaterThan(197000);
    expect(wave.wavelength).toBeLessThan(199000);
    const sample = ringSurface(edge.radius, theta, 0, daphnis);
    expect(Math.abs(sample.height)).toBeGreaterThan(500);
    expect(Math.abs(sample.height)).toBeLessThan(1500);
    const h = (a) => ringSurface(edge.radius, a, 0, daphnis).height;
    expect((h(theta + 1e-8) - h(theta - 1e-8)) / 2e-8 / edge.radius).toBeCloseTo(
      sample.angularSlope / edge.radius,
      6,
    );
    const removed = model({ ...disturbances.moonlet, moonlets: [] });
    expect(ringSurface(edge.radius, theta, 0, removed).height).toBe(0);
    expect(displacedRingGap(removed.gaps[0], theta, 0, removed)).toEqual(removed.gaps[0]);
  }
  const wider = model({
    gaps: [],
    moonlets: [{ orbitRadius: moon.orbitRadius, radius: moon.radius, gapWidth: 84000 }],
  });
  expect(wider.moonlets[0].edges[0].wavelength / moon.edges[0].wavelength).toBeCloseTo(2, 2);
  expect(wider.moonlets[0].edges[0].amplitude).toBeLessThan(moon.edges[0].amplitude);
});

test('each of four edge modes keeps its own phase and cannot close the gap', () => {
  expect(new Set(dense.edgeModes.map((mode) => mode.patternSpeed)).size).toBe(4);
  for (const mode of dense.edgeModes) {
    const phi = 0.78;
    expect(ringEdgeNaturalOscillation(phi + 5e7 * mode.patternSpeed, 5e7, mode)).toBeCloseTo(
      ringEdgeNaturalOscillation(phi, 0, mode),
      5,
    );
  }
  const gap = dense.gaps[0];
  for (let i = 0; i < 128; i++) {
    const shifted = displacedRingGap(gap, (i * TAU) / 128, i * 82763, dense);
    expect(shifted.width).toBeGreaterThanOrEqual(0.52 * gap.width);
    expect(shifted.centre - shifted.width / 2).toBeGreaterThan(dense.innerRadius);
    expect(shifted.centre + shifted.width / 2).toBeLessThan(dense.outerRadius);
  }
});

test('a localized peak lifts a deterministic fraction of the particles and conserves column mass', () => {
  const peak = verticalPeakField(peakR, peakTheta, 0, dense);
  expect(peak.peakHeight).toBeGreaterThan(3400);
  expect(peak.peakHeight).toBeLessThanOrEqual(3500);
  expect(verticalPeakField(peakR, -peakTheta, 0, dense).peakFraction).toBe(0);
  expect(verticalPeakField(peakR - 1e6, peakTheta, 0, dense).peakFraction).toBe(0);
  let integral = 0,
    elevated = 0;
  for (let z = -8000; z <= 8000; z++)
    integral += displacedRingParticleDistribution(peakR, peakTheta, z, 0, dense);
  expect(integral).toBeCloseTo(1, 6);
  for (let particleId = 0; particleId < 10000; particleId++) {
    const particle = { particleId, verticalOffset: 0 };
    const offset = sampleRingParticleVerticalOffset(particle, peakR, peakTheta, 0, dense);
    if (offset > 0) elevated++;
    if (particleId < 10)
      expect(sampleRingParticleVerticalOffset(particle, peakR, peakTheta, 0, dense)).toBe(offset);
  }
  expect(Math.abs(elevated / 10000 - peak.peakFraction)).toBeLessThan(0.015);
  // A 6 m scale height is much thinner than a step through the 6.3 km bounding volume.
  for (const a of [peakTheta, -peakTheta]) {
    const ray = finiteVolumeTransmission(
      [peakR * Math.cos(a), 9000, peakR * Math.sin(a)],
      [0, -1, 0],
      0,
      dense,
      { opticalDepthAt: () => 0.5 },
    );
    expect(ray.opticalPathDepth).toBeCloseTo(0.5, 4);
  }
});

test('long shadows of the same elevated material shorten as stellar elevation rises', () => {
  const shadow = (offset, elevation) => {
    const angle = (elevation * Math.PI) / 180;
    return verticalStructureShadow(
      peakR - offset,
      peakTheta,
      0,
      0,
      [
        Math.cos(angle) * Math.cos(peakTheta),
        Math.sin(angle),
        Math.cos(angle) * Math.sin(peakTheta),
      ],
      dense,
    );
  };
  for (const elevation of [0.1, 0.5, 1, 5, 15, 45]) {
    const length = 3485 / Math.tan((elevation * Math.PI) / 180);
    const transmission = shadow(length, elevation);
    expect(transmission).toBeGreaterThan(0);
    expect(transmission).toBeLessThan(0.9);
    expect(shadow(length, 90)).toBeGreaterThan(transmission);
  }
  expect(shadow(200000, 5)).toBeCloseTo(1, 4);
  expect(shadow(40000, 15)).toBeCloseTo(1, 4);
});

test('resolved ringlet lookup agrees with all 21 harmonics across chart seams', () => {
  for (let i = 0; i < 500; i++) {
    const r = dense.innerRadius + 1e6 + (i - 250) * 1234.56789;
    const full = radialRinglets(r, dense.innerRadius, dense.seed);
    expect(Math.abs(resolvedRinglets(r, dense) - full)).toBeLessThan(0.00015);
  }
});

test('filter follows the projected wavelength and conserves nonlinear subpixel transmission', () => {
  expect(waveFilter(0, 0)).toBe(1);
  expect(waveFilter(TAU / 4, 0)).toBe(1);
  expect(waveFilter(TAU / 2, 0)).toBe(0);
  expect(waveFilter(0, TAU / 3)).toBeCloseTo(waveFilter(TAU / 3, 0));
  expect(waveFilter(TAU / 4, TAU / 4)).toBe(0);
  const average = (n, rotation) => {
    let transmission = 0;
    for (let i = 0; i < n; i++)
      transmission += Math.exp(-2 * (1 + 0.7 * Math.cos(TAU * (i / n + rotation)))) / n;
    return transmission;
  };
  const full = average(4096, 0);
  expect(full).toBeGreaterThan(Math.exp(-2));
  for (const rotation of [0, 0.17, 0.58, 0.84])
    expect(Math.abs(average(8, rotation) / full - 1)).toBeLessThan(1e-5);
});

test.each([
  ['low', 8, 4],
  ['medium', 16, 8],
  ['high', 32, 16],
])(
  '%s quality sets the integration budgets and releases every lookup texture',
  (particleQuality, volume, stellar) => {
    const ring = new PhysicalRing(116464000, 0, 1.2, 2.2, 1, 0, {
      particleQuality,
      wake: false,
      straw: false,
    });
    const u = ring.uniforms;
    expect(u.uPRVolumeSamples.value).toBe(volume);
    expect(u.uPRStellarSamples.value).toBe(stellar);
    expect(u.uPRStructureSamples.value).toBe(2 * volume);
    const disposed = [];
    for (const { value } of [u.uPRRingletChart, u.uPRWakeMap, u.uPRStrawMap])
      value.addEventListener('dispose', () => disposed.push(value));
    ring.dispose();
    expect(new Set(disposed).size).toBe(3);
  },
);

test('ring ice defers the shared noise bake until approach and handles a close jump', () => {
  const ring = new PhysicalRing(116464000, 0, 1.2, 2.2, 1, 0, { wake: false, straw: false });
  try {
    const { innerRadius, outerRadius, halfThickness } = ring.model;
    ring.eye.set(innerRadius - 2e6, 0, 0);
    expect(ring.iceNoiseLayers).toBe(0);
    ring.eye.set(outerRadius + 750000, 0, 0);
    expect(ring.iceNoiseLayers).toBe(8);
    ring.eye.set(outerRadius, halfThickness + 500000, 0);
    expect(ring.iceNoiseLayers).toBe(Infinity);
    ring.setDebug('ring_final_composite', { volumetricIce: false });
    expect(ring.iceNoiseLayers).toBe(0);
  } finally {
    ring.dispose();
  }
});

test('density wave phase agrees at the same physical point across camera and angular chart boundaries', () => {
  const ring = new PhysicalRing(116464000, 0, 1.2, 2.2, 1, 0, {
    densityWaves: [{ radius: 110e6, mode: 4, amplitude: 0.4, dampingLength: 75000, phase: 1.7 }],
    wake: false,
    straw: false,
  });
  const pointR = 110075000,
    pointTheta = Math.PI - 1e-6,
    seconds = 32e6;
  const wave = ring.model.densityWaves[0];
  const expected = spiralDensityWave(pointR, pointTheta, seconds, wave);
  try {
    for (const dr of [-150000, -100, 0, 0.001, 1500, 75000]) {
      const r = pointR + dr,
        theta = Math.PI + dr / pointR;
      ring.prepare(
        new Vector3(r * Math.cos(theta), 100, r * Math.sin(theta)),
        new Quaternion(),
        new PerspectiveCamera(),
        1,
        seconds,
        1662.77,
        0.05,
      );
      const config = ring.uniforms.uPRWave.value[0];
      const phase = ring.uniforms.uPRWavePhase.value[0];
      const delta = config.z * (pointR - r - config.x);
      const actual =
        config.y * wrapAngle(pointTheta - theta) +
        phase.z +
        phase.x * delta * (phase.w + 0.5 * delta);
      expect(wrapAngle(actual - expected.phase)).toBeCloseTo(0, 5);
    }
  } finally {
    ring.dispose();
  }
});
