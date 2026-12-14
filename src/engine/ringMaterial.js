import { hash01, mix, smoothstep } from './ringPhysics.js';

export const RING_ICE_PALETTE = Object.freeze([
  Object.freeze([0.9, 0.92, 0.94]),
  Object.freeze([0.84, 0.85, 0.86]),
  Object.freeze([0.88, 0.84, 0.76]),
  Object.freeze([0.78, 0.73, 0.66]),
  Object.freeze([0.65, 0.66, 0.67]),
  Object.freeze([0.48, 0.46, 0.43]),
  Object.freeze([0.65, 0.7, 0.76]),
]);

const cRing = [0.2, 0.25, 0.2, 0.2, 0.1, 0.03, 0.02];
const bRing = [0.55, 0.25, 0.1, 0.05, 0.03, 0.01, 0.01];
const aRing = [0.45, 0.25, 0.15, 0.08, 0.04, 0.01, 0.02];
const colourScales = [
  [100_000, 0.06],
  [10_000, 0.03],
  [1000, 0.015],
];

export function radialRingMaterial(r, p) {
  const u = (r - p.innerRadius) / p.span;
  const { cEdge, cassini } = p.profile;
  const b = smoothstep(cEdge - 0.01, cEdge + 0.015, u);
  const a = smoothstep(cassini + 0.02, cassini + 0.035, u);
  const probabilities = cRing.map((weight, i) => mix(mix(weight, bRing[i], b), aRing[i], a));
  for (const region of p.regions) {
    const weights = region.materialProbabilities;
    if (!weights || r < region.inner || r > region.outer) continue;
    const blend =
      region.edge === 0
        ? 1
        : smoothstep(region.inner, region.inner + region.edge, r) *
          (1 - smoothstep(region.outer - region.edge, region.outer, r));
    for (let i = 0; i < probabilities.length; i++)
      probabilities[i] = mix(probabilities[i], weights[i], blend);
  }
  return probabilities;
}

// All shape families have the same expected area for a given nominal radius,
// so the probability-weighted palette also gives the area-weighted colour.
export function meanRingReflectance(probabilities) {
  return [0, 1, 2].map((channel) =>
    probabilities.reduce((total, weight, i) => total + weight * RING_ICE_PALETTE[i][channel], 0),
  );
}

function variation(r, radialFootprint, p) {
  let brightness = 1;
  for (const [wavelength, amplitude] of colourScales) {
    const x = (r - p.innerRadius) / wavelength;
    const cell = Math.floor(x);
    const a = 2 * hash01(p.seed ^ 0xc3465d23, cell) - 1;
    const b = 2 * hash01(p.seed ^ 0xc3465d23, cell + 1) - 1;
    brightness +=
      amplitude *
      mix(a, b, smoothstep(0, 1, x - cell)) *
      (1 - smoothstep(0.25, 0.5, radialFootprint / wavelength));
  }
  return brightness;
}

export function ringParticleMaterial(r, materialSeed, p, radialFootprint = 0) {
  const probabilities = radialRingMaterial(r, p);
  let choice = hash01(materialSeed, 341);
  let family = 0;
  for (; family < probabilities.length - 1; family++) {
    choice -= probabilities[family];
    if (choice < 0) break;
  }
  const brightness = variation(r, radialFootprint, p);
  const color = RING_ICE_PALETTE[family].map((channel, i) => channel * brightness * p.iceColor[i]);
  return { family, color };
}

export const RING_REFLECTANCE_GLSL = /* glsl */ `
uniform vec3 uPRRegionReflectance[PR_REGIONS];
uniform vec3 uPRColourCells, uPRColourPhase; // radial charts at the current anchor

vec3 radialRingReflectance(RingPoint point, vec2 derivative) {
  float u = (point.dr + uPRScale.z) / uPRScale.w;
  vec3 colour = mix(
    mix(vec3(${meanRingReflectance(cRing)}), vec3(${meanRingReflectance(bRing)}),
        smoothstep(uPRProfile.x - 0.01, uPRProfile.x + 0.015, u)),
    vec3(${meanRingReflectance(aRing)}), smoothstep(uPRProfile.y + 0.02, uPRProfile.y + 0.035, u));
  for (int i = 0; i < uPRRegionCount; i++) {
    vec3 regional = uPRRegionReflectance[i];
    if (regional.x >= 0.0) colour = mix(colour, regional, ringRegion(point.dr, uPRRegion[i]));
  }
  float brightness = 1.0, footprint = abs(derivative.x) + abs(derivative.y);
  ${colourScales
    .map(
      ([wavelength, amplitude], i) => `{
    float x = point.dr / ${wavelength.toFixed(1)} + uPRColourPhase[${i}];
    float baseCell = floor(x);
    uint cell = uint(int(baseCell + uPRColourCells[${i}]));
    float a = 2.0 * ringHash01(uPRSeed ^ 0xc3465d23u, cell) - 1.0;
    float b = 2.0 * ringHash01(uPRSeed ^ 0xc3465d23u, cell + 1u) - 1.0;
    brightness += ${amplitude} * mix(a, b, smoothstep(0.0, 1.0, fract(x))) *
      (1.0 - smoothstep(0.25, 0.5, footprint / ${wavelength.toFixed(1)}));
  }`,
    )
    .join('\n')}
  return colour * uPRMaterial.rgb * brightness;
}
`;

export function prepareRingColourAnchor(offset, cells, remainders) {
  const [a, b, c] = colourScales.map(([wavelength]) => offset / wavelength);
  cells.set(Math.floor(a), Math.floor(b), Math.floor(c));
  remainders.set(a - cells.x, b - cells.y, c - cells.z);
}
