import {
  RING_STRUCTURE_LIMITS,
  STRUCTURE_SHADOW_REACH,
  STRUCTURE_SHADOW_SAMPLES,
} from './ringPhysics.js';

// Coordinates and phases are relative to the renderer's double-precision anchor.
export const RING_DISTURBANCES_GLSL = /* glsl */ `
#define PR_EDGE_MODES ${RING_STRUCTURE_LIMITS.edgeModes}
uniform vec4 uPRMoonOrbit[PR_MOONS]; // argument of latitude, height, angular velocity, amplification
uniform vec4 uPRMoonInner[PR_MOONS], uPRMoonOuter[PR_MOONS]; // edge offset, encounter speed, frequency, amplitude
uniform vec4 uPRMoonMeta[PR_MOONS]; // vertical width, peak arc length, peak edge, gap index
uniform uint uPRMoonPeakSeed[PR_MOONS];
uniform float uPRMoonPeakHeight[PR_MOONS];
uniform vec2 uPRGapDynamics[PR_GAPS]; // embedded moonlet index, maximum displacement
uniform int uPREdgeModeCount, uPRHasPeaks;
uniform vec4 uPREdgeMode[PR_EDGE_MODES]; // gap index, side, azimuthal mode, amplitude
uniform float uPREdgePhase[PR_EDGE_MODES];
uniform float uPRWaveHeight, uPRPeakExtent, uPRBendSlopeBound;
uniform int uPRStructureSamples;

float ringMoonY(RingPoint p, int i) {
  vec3 moon = uPRMoon[i];
  return (uPRScale.y + moon.x) * ringWrap(p.theta + moon.z);
}

vec4 ringMoonEncounter(float pTheta, int i, float side) {
  vec4 edge = side < 0.0 ? uPRMoonInner[i] : uPRMoonOuter[i];
  if (edge.y <= 0.0 || edge.w == 0.0) return vec4(0.0);
  float s = -side * ringMoonY(RingPoint(0.0, pTheta), i);
  float wavelength = ringTurn * edge.y / edge.z;
  if (s <= 0.0 || s >= 64.0 * wavelength) return vec4(0.0);
  float time = s / edge.y;
  return vec4(time, edge.z * time, exp(-s / (8.0 * wavelength)), edge.w);
}

vec3 ringMoonHeight(RingPoint p, int i) {
  float side = p.dr < uPRMoon[i].x ? -1.0 : 1.0;
  vec4 edge = side < 0.0 ? uPRMoonInner[i] : uPRMoonOuter[i];
  float width = uPRMoonMeta[i].x;
  float x = p.dr - edge.x;
  if (width <= 0.0 || abs(x) > 4.0 * width) return vec3(0.0);
  vec4 encounter = ringMoonEncounter(p.theta, i, side);
  if (encounter.w == 0.0) return vec3(0.0);
  vec4 orbit = uPRMoonOrbit[i];
  float argument = ringWrap(orbit.x - orbit.z * encounter.x);
  float z = orbit.y * sin(argument);
  float impact = abs(edge.x - uPRMoon[i].x);
  float distance = length(vec2(impact, z));
  float ratio = x / width;
  float amplitude = encounter.z * encounter.w * orbit.w * exp(-0.5 * ratio * ratio);
  float fraction = z / distance;
  float waveSin = sin(encounter.y);
  float height = amplitude * fraction * waveSin;
  float wavelength = ringTurn * edge.y / edge.z;
  float fractionSlope = -orbit.y * orbit.z * cos(argument) * pow(impact / distance, 2.0) / (edge.y * distance);
  float tangentSlope = -side * amplitude * (
    fraction * edge.z / edge.y * cos(encounter.y) +
    (fractionSlope - fraction / (8.0 * wavelength)) * waveSin);
  return vec3(height, -height * ratio / width, tangentSlope * (uPRScale.y + uPRMoon[i].x));
}

float ringPeakNoise(uint seed, vec2 uv) {
  ivec2 ij = ivec2(floor(uv));
  vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(uv));
  uint u = uint(ij.x), v = uint(ij.y);
  float a = mix(ringHash01(ringHashPair(seed, u), v), ringHash01(ringHashPair(seed, u + 1u), v), f.x);
  float b = mix(ringHash01(ringHashPair(seed, u), v + 1u), ringHash01(ringHashPair(seed, u + 1u), v + 1u), f.x);
  return 2.0 * mix(a, b, f.y) - 1.0;
}

// Signed elevation, mass fraction, Gaussian scale height.
vec3 physicalGap(RingPoint p, int i);

vec3 ringPeak(RingPoint p) {
  if (uPRHasPeaks == 0) return vec3(0.0, 0.0, uPREye.z);
  float total = 0.0, height = 0.0;
  for (int i = 0; i < uPRMoonCount; i++) {
    vec4 cfg = uPRMoonMeta[i];
    if (cfg.y <= 0.0) continue;
    float edge = cfg.z < 0.0 ? uPRMoonInner[i].x : uPRMoonOuter[i].x;
    float shift = cfg.w >= 0.0 ? uPRGapDynamics[int(cfg.w)].y : 0.0;
    if (abs(p.dr - edge) > 15000.0 + shift) continue;
    float s = -cfg.z * ringMoonY(p, i);
    if (s < 0.0 || s > cfg.y) continue;
    if (cfg.w >= 0.0) {
      vec3 gap = physicalGap(p, int(cfg.w));
      edge = gap.x + 0.5 * cfg.z * gap.y;
    }
    float radial = p.dr - edge - cfg.z * 2500.0;
    if (abs(radial) > 12500.0) continue;
    float arc = smoothstep(0.0, 8000.0, s) * (1.0 - smoothstep(cfg.y - 8000.0, cfg.y, s));
    int row = int(floor(s / 8000.0));
    for (int j = -1; j <= 1; j++) {
      if (row + j < 0) continue;
      uint id = ringHashPair(uPRMoonPeakSeed[i], uint(row + j));
      float u = s - 8000.0 * (float(row + j) + mix(0.25, 0.75, ringHash01(id, 1u)));
      float v = radial - mix(-2500.0, 2500.0, ringHash01(id, 2u));
      vec2 sigma = vec2(mix(1000.0, 10000.0, ringHash01(id, 3u)),
        mix(500.0, 5000.0, ringHash01(id, 4u))) / 2.35482;
      vec2 offset = vec2(u, v) / sigma;
      float envelope = arc * exp(-0.5 * dot(offset, offset));
      if (envelope < 1e-5) continue;
      float breakup = 1.0 + 0.25 * ringPeakNoise(id, vec2(u, v) / 500.0)
        + 0.10 * ringPeakNoise(id, vec2(u, v) / 100.0);
      float amplitude = 100.0 * pow(uPRMoonPeakHeight[i] / 100.0, ringHash01(id, 5u));
      float sign = ringHash01(id, 6u) < 0.5 ? -1.0 : 1.0;
      height += sign * min(uPRMoonPeakHeight[i], amplitude * breakup) * envelope;
      total += envelope;
    }
  }
  height /= max(1.0, total);
  return vec3(height, 0.35 * min(total, 1.0), max(uPREye.z, 0.2 * abs(height)));
}

vec3 physicalGap(RingPoint p, int i) {
  vec3 gap = uPRGap[i];
  vec2 dynamics = uPRGapDynamics[i];
  if (dynamics.y <= 0.0 || (dynamics.x < 0.0 && uPREdgeModeCount == 0)) return gap;
  vec2 shift = vec2(0.0);
  if (dynamics.x >= 0.0) {
    vec4 inner = ringMoonEncounter(p.theta, int(dynamics.x), -1.0);
    vec4 outer = ringMoonEncounter(p.theta, int(dynamics.x), 1.0);
    shift = vec2(inner.w * inner.z * sin(inner.y), outer.w * outer.z * sin(outer.y));
  }
  for (int j = 0; j < uPREdgeModeCount; j++) {
    vec4 mode = uPREdgeMode[j];
    if (int(mode.x) != i) continue;
    float displacement = mode.w * cos(mode.z * p.theta + uPREdgePhase[j]);
    if (mode.y < 0.0) shift.x += displacement;
    else shift.y += displacement;
  }
  shift = clamp(shift, -dynamics.y, dynamics.y);
  return vec3(gap.x + 0.5 * (shift.x + shift.y), gap.y + shift.y - shift.x, gap.z);
}
`;

export const RING_COLUMN_GLSL = /* glsl */ `
float ringStructureErf(float x) {
  float t = 1.0 / (1.0 + 0.3275911 * abs(x));
  return sign(x) * (1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t * exp(-x * x));
}

float ringStructureColumn(float from, float to, float scale, float length) {
  float delta = to - from;
  if (abs(delta) < 0.01 * scale) return length * exp(-0.5 * pow(0.5 * abs(from + to) / scale, 2.0))
    / (sqrt(ringTurn) * scale);
  vec2 a = vec2(from, to) / (sqrt(2.0) * scale);
  return length * abs(ringStructureErf(a.x) - ringStructureErf(a.y)) / (2.0 * abs(delta));
}
`;

export const RING_STRUCTURE_SHADOW_GLSL = /* glsl */ `
${RING_COLUMN_GLSL}
vec2 ringPointXZ(RingPoint point) {
  float radius = uPRScale.y + point.dr;
  float halfSin = sin(0.5 * point.theta);
  return vec2(point.dr - 2.0 * radius * halfSin * halfSin, radius * sin(point.theta));
}

// Local stellar ray across the disturbance, with linear-Gaussian integration
// in each interval. The local column is handled by the slab lighting.
float verticalStructureShadow(RingPoint point, float z, vec3 sun) {
  float bound = uPRWaveHeight + uPRPeakExtent;
  if (bound < 1.0) return 1.0;
  float radius = uPRScale.y + point.dr;
  vec2 radial = vec2(cos(point.theta), sin(point.theta));
  float reach = min(${STRUCTURE_SHADOW_REACH.toFixed(1)},
    (bound + abs(z) + 4.0 * uPREye.z) / max(1e-12, abs(sun.y)));
  float radialReach = reach * abs(dot(sun.xz, radial)) + reach * reach / (2.0 * radius);
  bool nearWave = false;
  for (int i = 0; i < uPRBendCount; i++) {
    vec4 bend = uPRBend[i];
    float damping = uPRBendPhase[i].w;
    float downstream = (point.dr - bend.x) * bend.z;
    nearWave = nearWave || (abs(sun.y) <= uPRBendSlopeBound && downstream >= -radialReach && downstream <= radialReach + 13.0 * damping);
  }
  for (int i = 0; i < uPRMoonCount && !nearWave; i++) {
    vec4 inner = uPRMoonInner[i], outer = uPRMoonOuter[i];
    vec4 meta = uPRMoonMeta[i];
    float shift = meta.w >= 0.0 ? uPRGapDynamics[int(meta.w)].y : 0.0;
    if (meta.x <= 0.0 || min(abs(point.dr - inner.x), abs(point.dr - outer.x)) >
      radialReach + shift + max(15000.0, 4.0 * meta.x)) continue;
    float arc = max(meta.y, 64.0 * ringTurn * max(inner.y / inner.z, outer.y / outer.z));
    nearWave = abs(ringMoonY(point, i)) < arc + reach * abs(dot(sun.xz, vec2(-radial.y, radial.x)));
  }
  if (!nearWave) return 1.0;
  float start = min(250.0, 4.0 * uPREye.z / max(0.01, abs(sun.y)));
  if (reach <= start) return 1.0;
  vec2 origin = ringPointXZ(point);
  // Concentrate samples where the stellar ray crosses a displaced peak
  // corridor. Keep both tails for the rest of the disturbed layer.
  vec2 focus = vec2(0.0);
  float slope = dot(sun.xz, radial);
  if (uPRHasPeaks != 0 && abs(slope) > 0.1 && (reach - start) * abs(slope) > 18000.0) {
    for (int i = 0; i < uPRMoonCount; i++) {
      vec4 meta = uPRMoonMeta[i];
      if (meta.y <= 0.0) continue;
      float t = 0.0;
      for (int k = 0; k < 3; k++) {
        RingPoint at = physicalCoordinates(origin + sun.xz * t);
        vec3 gap = physicalGap(at, int(meta.w));
        float centre = gap.x + meta.z * (0.5 * gap.y + 2500.0);
        t = clamp(t + (centre - at.dr) / slope, start, reach);
      }
      focus = clamp(t + vec2(-9000.0, 9000.0) / abs(slope), start, reach);
      break;
    }
  }
  float depth = 0.0, last = start;
  RingPoint previous = physicalCoordinates(origin + sun.xz * start);
  float before = z + sun.y * start - ringHeight(previous).x;
  float beforePeak = before - ringPeak(previous).x;
  for (int i = 1; i <= ${STRUCTURE_SHADOW_SAMPLES.high}; i++) {
    if (i > uPRStructureSamples) break;
    float fraction = float(i) / float(uPRStructureSamples);
    float distance = focus.y == 0.0 ? mix(start, reach, fraction * fraction)
      : fraction < 0.125 ? mix(start, focus.x, fraction * 8.0)
      : fraction > 0.875 ? mix(focus.y, reach, fraction * 8.0 - 7.0)
      : mix(focus.x, focus.y, (fraction - 0.125) / 0.75);
    RingPoint p = physicalCoordinates(origin + sun.xz * distance);
    float current = z + sun.y * distance - ringHeight(p).x;
    float currentPeak = current - ringPeak(p).x;
    RingPoint midpoint = physicalCoordinates(origin + sun.xz * (0.5 * (last + distance)));
    vec3 peak = ringPeak(midpoint);
    bool returning = before * (current - before) < 0.0;
    if (returning || peak.y > 0.0) {
      float tau = physicalBase(midpoint.dr);
      for (int j = 0; j < uPRGapCount; j++) tau *= ringGapAt(midpoint.dr, physicalGap(midpoint, j));
      depth += tau * (
        (returning ? (1.0 - peak.y) * ringStructureColumn(before, current, uPREye.z, distance - last) : 0.0)
        + peak.y * ringStructureColumn(beforePeak, currentPeak, peak.z, distance - last));
    }
    if (depth >= 16.0) break;
    last = distance;
    before = current;
    beforePeak = currentPeak;
  }
  return exp(-depth);
}
`;
