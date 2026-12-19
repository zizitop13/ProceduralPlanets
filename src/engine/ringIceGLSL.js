import { RING_ICE_RANGE } from './ringField.js';

// The same precomputed Perlin-Worley shapes and erosion used by planet clouds.
// Only the view ray needs this detail. Planet shadows keep the mean column.
export const RING_ICE_GLSL = /* glsl */ `
#ifdef PP_RING_VIEW
uniform highp sampler3D uCloudNoise, uCloudErosion;
uniform vec2 uPRIceAnchor; // radial phase and integer longitude repeats

float ringIceWeight(float distance) {
  return ringFeatureEnabled(PR_VOLUMETRIC_ICE) ? 1.0 - smoothstep(200000.0, ${RING_ICE_RANGE.toFixed(1)}, distance) : 0.0;
}

// Use the wake strips' orbital frame rather than wind or a camera-relative
// drift. Integer harmonics preserve continuity across the longitude seam.
vec3 ringIceFrame(RingPoint p, float z, float row) {
  float dr = clamp(row * uPRWakeChart.y - uPRWakeChart.x, -uPRScale.z, uPRScale.w - uPRScale.z);
  float phase = ringHash01(uPRSeed, uint(max(0.0, row + uPRWakeRow)));
  float turn = ringLongitude(ringCoTurn(p, dr), uPRIceAnchor.y);
  return vec3(uPRIceAnchor.x + p.dr / 8192.0, z / 8192.0, turn + phase);
}

float iceBillows(vec3 uv, float footprint) {
  // Coarse relief survives across the approach. Resolve finer ice only
  // where the screen footprint can distinguish individual cells.
  vec2 n = textureLod(uCloudNoise, uv * vec3(2.0, 5.0, 1.0), 0.0).rg;
  float shape = (n.g - n.r + 1.0) / (2.0 - n.r);
  float variation = 4.5 * (shape - 0.77);
  if (footprint < 120.0) {
    vec2 fine = textureLod(uCloudNoise, uv.zxy * vec3(13.0, 17.0, 29.0), 0.0).rg;
    variation += (1.0 - smoothstep(30.0, 120.0, footprint)) * 2.4 * (fine.g - 0.66);
  }
  if (footprint < 16.0) {
    float erosion = textureLod(uCloudErosion, uv * vec3(131.0, 251.0, 79.0), 0.0).r;
    variation += (1.0 - smoothstep(4.0, 16.0, footprint)) * 2.2 * (0.5 - erosion);
  }
  return clamp(1.0 + variation, 0.08, 2.4);
}

// Relative extinction and directional light. The extra sunward tap
// picks out illuminated rims while the slab handles mean self-shadow.
vec2 iceCell(vec3 uv, vec3 sun, float footprint, float scale) {
  float density = iceBillows(uv, footprint);
  float ahead = iceBillows(uv + sun * (scale / 8192.0), footprint);
  return vec2(density, exp(clamp(0.85 * (density - ahead), -1.6, 0.55)));
}

vec2 ringIceSample(RingPoint p, float z, vec3 sun, float footprint, float distance, float scale) {
  float weight = ringIceWeight(distance);
  if (weight <= 0.0) return vec2(1.0);
  float chart = (p.dr + uPRWakeChart.x) / uPRWakeChart.y;
  float row = floor(chart);
  vec2 a = iceCell(ringIceFrame(p, z, row), sun, footprint, scale);
  vec2 b = iceCell(ringIceFrame(p, z, row + 1.0), sun, footprint, scale);
  return mix(vec2(1.0), mix(a, b, smoothstep(0.0, 1.0, fract(chart))), weight);
}
#endif
`;
