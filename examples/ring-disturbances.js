import { RING_OPTICAL_DEPTH } from '../src/engine/ringPhysics.js';

export const daphnisRadius = 136_505_000;
const daphnisGap = { centre: daphnisRadius, width: 42_000, opacityReduction: 1 };
export const denseEdge = 115_000_000;
const denseGap = { centre: denseEdge + 400_000, width: 800_000, opacityReduction: 1 };
export const disturbances = {
  moonlet: {
    trackStrength: 0,
    gaps: [daphnisGap],
    regions: [
      {
        inner: daphnisRadius - 2_000_000,
        outer: daphnisRadius + 2_000_000,
        edge: 60_000,
        opticalDepth: RING_OPTICAL_DEPTH.a,
      },
    ],
    moonlets: [
      {
        orbitRadius: daphnisRadius,
        radius: 4000,
        density: 400,
        gapWidth: daphnisGap.width,
        inclination: (0.0036 * Math.PI) / 180,
        eccentricity: 0.00003,
        initialPhase: 0,
        verticalAmplification: 1.75,
      },
    ],
  },
  peaks: {
    trackStrength: 0,
    gaps: [denseGap],
    regions: [
      {
        inner: denseEdge - 2_000_000,
        outer: denseEdge + 1_000_000,
        edge: 100_000,
        opticalDepth: RING_OPTICAL_DEPTH.denseB,
      },
    ],
    moonlets: [
      {
        orbitRadius: denseEdge + 30_000,
        radius: 4000,
        density: 400,
        initialPhase: 0,
        peaks: { arcLength: 20_000_000 },
      },
    ],
    edgeModes: [
      {
        gapCentre: denseGap.centre,
        edge: -1,
        mode: 2,
        amplitude: 75_000,
        moonOrbitRadius: 182_000_000,
      },
      {
        gapCentre: denseGap.centre,
        edge: -1,
        mode: 1,
        amplitude: 20_000,
        patternSpeed: 3e-7,
        phase: 1.5,
      },
      {
        gapCentre: denseGap.centre,
        edge: -1,
        mode: 2,
        amplitude: 20_000,
        resonanceRadius: denseEdge - 90_000,
        phase: 2.4,
      },
      {
        gapCentre: denseGap.centre,
        edge: -1,
        mode: 3,
        amplitude: 12_000,
        resonanceRadius: denseEdge - 180_000,
        phase: 3.2,
      },
    ],
  },
};
