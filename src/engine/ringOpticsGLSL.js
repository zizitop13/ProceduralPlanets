import {
  RINGLET_AMPLITUDE,
  RINGLET_AMPLITUDE_DECAY,
  RINGLET_LEVELS,
  RINGLET_GROUP,
  RINGLET_ROW_WIDTH,
  RINGLET_ROWS,
  RINGLET_WAVELENGTH,
  RING_OPTICAL_DEPTH,
  RING_STRUCTURE_LIMITS,
  RING_TRACK_CLEAR_HALF_WIDTH,
  RING_TRACK_EDGE,
  RING_TRACK_MEAN,
  RING_TRACK_SPACING,
} from './ringPhysics.js';
import { RING_ICE_GLSL } from './ringIceGLSL.js';
import { RING_DEBUG_GLSL } from './ringDebug.js';
import { RING_DISTURBANCES_GLSL, RING_STRUCTURE_SHADOW_GLSL } from './ringDisturbancesGLSL.js';

// The GPU mirror consumes the resolved SI model and the very same Poisson
// coverage maps as the CPU. Offsets in .x below are physical distances from
// a double-precision radial anchor, never texture or camera screen positions.
// Both the gas pass and the composite must agree on which side of the
// atmosphere the ring lies, even where an unobscured gap crosses the limb.
export const RING_FOREGROUND_GLSL = /* glsl */ `
bool ringBeforeAir(vec3 origin, vec3 ray) {
  float slope = dot(ray, uGasAxis);
  if (abs(slope) < 1e-8) return false;
  float t = -dot(origin, uGasAxis) / slope;
  if (t <= 0.0 || t >= raySphere(origin, ray, uAtmoTop).x) return false;
  float r = length(origin + t * ray) / uRadius;
  return r >= uGasRingInner && r <= uGasRingOuter;
}
`;

export const RING_OPTICS_GLSL = /* glsl */ `
${RING_DEBUG_GLSL}
#define PR_GAPS ${RING_STRUCTURE_LIMITS.gaps}
#define PR_REGIONS ${RING_STRUCTURE_LIMITS.regions}
#define PR_WAVES ${RING_STRUCTURE_LIMITS.densityWaves}
#define PR_BENDS ${RING_STRUCTURE_LIMITS.bendingWaves}
#define PR_MOONS ${RING_STRUCTURE_LIMITS.moonlets}
#define PR_STRAW_REGIONS ${RING_STRUCTURE_LIMITS.strawRegions}
const float ringTurn = 6.283185307179586;
const float ringUintRange = 4294967296.0;

uniform vec4 uPRScale;       // m/local unit, anchor radius, anchor minus Ri, ring span
uniform vec4 uPREye;         // outer radius minus anchor, eye height, Gaussian H, rendering bound
uniform vec4 uPRProfile;     // artistic C/B and division positions, reference mix, opacity scale
uniform vec4 uPRMaterial;    // linear ice RGB, single-scattering albedo
uniform vec4 uPRTime;        // time (s), anchor Ω, roughness, Σ per unit optical depth (kg/m²)
uniform uint uPRSeed;
uniform uint uPRCoTurn;      // anchor longitude minus orbital angle, in 2^32 ticks/turn
uniform mat3 uPRRingToWorld; // radial, normal and tangential basis of the anchor
uniform mat4 uPRProj, uPRInvProj;
uniform float uPRFocalPx;
uniform float uPRNear;
uniform float uPRRingletCycles[${RINGLET_LEVELS}];
uniform float uPRTrackStrength;
uniform vec2 uPRTrackAnchor;  // radial track index and remainder at the anchor
uniform float uPRWakeRow, uPRWakeWidth;

uniform int uPRGapCount, uPRRegionCount, uPRWaveCount, uPRBendCount, uPRMoonCount, uPRStrawCount, uPRBinCount;
uniform vec3 uPRGap[PR_GAPS];
uniform vec4 uPRRegion[PR_REGIONS];
uniform vec4 uPRWave[PR_WAVES], uPRWavePhase[PR_WAVES];
uniform vec4 uPRBend[PR_BENDS], uPRBendPhase[PR_BENDS];
uniform vec3 uPRMoon[PR_MOONS];
uniform vec4 uPRStrawRegion[PR_STRAW_REGIONS];
uniform vec4 uPRBins[32];    // min radius, max radius, optical fraction, explicit render range (m)
uniform float uPRSizeExponent;
uniform sampler2D uPRWakeMap, uPRStrawMap, uPRRingletChart;
uniform vec4 uPRWake;        // mean coverage (-1 off), strength, start τ, end τ
uniform vec4 uPRWakeSpacing; // min, max, critical-wavelength multiplier times G, tile size in spacings
uniform vec2 uPRWakeChart;   // anchor remainder and radial chart width
uniform vec3 uPRStraw;       // mean coverage (-1 off), density multiplier minus one, longitude repeats
uniform float uPRStrawStart, uPRStrawSize, uPRStrawWidth;
uniform int uPRVolumeSamples, uPRStellarSamples;
uniform float uPRWakeSamples[8], uPRStrawSamples[8];

uint ringHash32(uint n) {
  n = (n ^ (n >> 16u)) * 0x7feb352du;
  n = (n ^ (n >> 15u)) * 0x846ca68bu;
  return n ^ (n >> 16u);
}
uint ringHashPair(uint a, uint b) { return ringHash32(a ^ ringHash32(b + 0x9e3779b9u)); }
float ringHash01(uint a, uint b) { return float(ringHashPair(a, b)) / ringUintRange; }
float ringWrap(float a) { return abs(a) <= 0.5 * ringTurn ? a : a - ringTurn * floor(a / ringTurn + 0.5); }

struct RingPoint {
  float dr;    // r - anchor, metres (keeps metre-scale structure precise)
  float theta; // signed longitude relative to the anchor
};

${RING_DISTURBANCES_GLSL}

RingPoint physicalCoordinates(vec2 offset) {
  float x = uPRScale.y + offset.x;
  float radius = length(vec2(x, offset.y));
  // Stable hypot(a, b) - a, with a large a and a metre-scale b.
  float dr = x > 0.0 ? offset.x + offset.y * (offset.y / (radius + x)) : radius - uPRScale.y;
  return RingPoint(dr, atan(offset.y, x));
}

float ringRegion(float dr, vec4 p) {
  return p.z == 0.0 ? step(p.x, dr) * step(dr, p.y)
    : smoothstep(p.x, p.x + p.z, dr) * (1.0 - smoothstep(p.y - p.z, p.y, dr));
}
float physicalBase(float dr) {
  float u = (dr + uPRScale.z) / uPRScale.w;
  if (u < 0.0 || u > 1.0) return 0.0;
  float c = smoothstep(0.0, uPRProfile.x, u), b = smoothstep(uPRProfile.x, uPRProfile.y, u);
  float depthC = mix(mix(0.08, 0.28, c), ${RING_OPTICAL_DEPTH.c.toFixed(2)}, uPRProfile.z);
  float depthB = mix(mix(0.9, 1.9, b), mix(${RING_OPTICAL_DEPTH.b.toFixed(2)}, ${RING_OPTICAL_DEPTH.denseB.toFixed(2)}, b), uPRProfile.z);
  float depth = mix(depthC, depthB, smoothstep(uPRProfile.x - 0.01, uPRProfile.x + 0.015, u));
  depth = mix(depth, mix(0.65, ${RING_OPTICAL_DEPTH.a.toFixed(2)}, uPRProfile.z), smoothstep(uPRProfile.y + 0.02, uPRProfile.y + 0.035, u)) * uPRProfile.w;
  for (int i = 0; i < uPRRegionCount; i++) depth = mix(depth, uPRRegion[i].w, ringRegion(dr, uPRRegion[i]));
  return depth * smoothstep(0.0, 0.02, u) * (1.0 - smoothstep(0.975, 1.0, u));
}

float phaseDetail(vec2 derivative) {
  // Inverse local projection Jacobian: pixels per contour wavelength, also
  // valid when a radial wave is foreshortened towards the planet's equator.
  float pixels = ringTurn / max(length(derivative), 1e-12);
  float phaseFootprint = abs(derivative.x) + abs(derivative.y); // fwidth(phase)
  return smoothstep(2.0, 4.0, pixels) * (1.0 - smoothstep(0.25 * ringTurn, 0.5 * ringTurn, phaseFootprint));
}

float ringFilteredCos(float phase, float weight, int sampleIndex, float rotation) {
  // Eight evenly stratified phase samples have exactly zero mean cosine.
  // They retain subpixel variance before the nonlinear optical calculation.
  return mix(cos(ringTurn * (float(sampleIndex) / 8.0 + rotation)), cos(phase), weight);
}

// Phase and gradient use the same local origin, including at a chart boundary.
vec4 ringWaveState(RingPoint p, vec2 dr, vec2 da, int i) {
  vec4 config = uPRWave[i], phaseConfig = uPRWavePhase[i];
  float delta = config.z * (p.dr - config.x);
  float x = phaseConfig.w + delta;
  float s = x / phaseConfig.y;
  if (s < 0.0 || s > 9.0) return vec4(0.0);
  float k = phaseConfig.x * x;
  float quadratic = phaseConfig.x * delta * (phaseConfig.w + 0.5 * delta);
  float phase = ringWrap(config.y * p.theta + phaseConfig.z + quadratic);
  float amplitude = config.w * s * exp((1.0 - s * s * s) / 3.0);
  float weight = phaseDetail(k * config.z * dr + config.y * da);
  return vec4(phase, k, amplitude, weight);
}

vec3 ringWaveDiagnostic(RingPoint p, vec2 dr, vec2 da) {
  vec4 strongest = vec4(0.0);
  for (int i = 0; i < uPRWaveCount; i++) {
    vec4 state = ringWaveState(p, dr, da, i);
    if (state.z > strongest.z) strongest = state;
  }
  if (strongest.z <= 0.0) return vec3(0.0);
  float wavelength = ringTurn / max(abs(strongest.y), 1e-8);
  return vec3(fract(strongest.x / ringTurn), clamp(log2(1.0 + wavelength) / 20.0, 0.0, 1.0), strongest.w);
}

float physicalRinglets(RingPoint p, vec2 radialDerivative, int sampleIndex) {
  float amplitude = ${RINGLET_AMPLITUDE}, scale = 1.0 / ${RINGLET_WAVELENGTH.toFixed(1)};
  float field = 1.0;
  if (abs(radialDerivative.x) + abs(radialDerivative.y) <= ${0.25 * RINGLET_WAVELENGTH * 2 ** (1 - RINGLET_LEVELS)}) {
    for (int row = 0; row < ${RINGLET_ROWS}; row++) {
      float cycle = uPRRingletCycles[row * ${RINGLET_GROUP}] + p.dr * scale;
      vec2 uv = vec2(fract(cycle) + ${0.5 / RINGLET_ROW_WIDTH}, (float(row) + 0.5) / ${RINGLET_ROWS}.0);
      field += textureLod(uPRRingletChart, uv, 0.0).r;
      scale *= ${2 ** RINGLET_GROUP}.0;
    }
    return field;
  }
  for (int i = 0; i < ${RINGLET_LEVELS}; i++) {
    float phase = ringTurn * fract(fract(p.dr * scale) + uPRRingletCycles[i] + ringHash01(uPRSeed, uint(i)));
    float weight = phaseDetail(ringTurn * scale * radialDerivative);
    // Odd strides permute the eight strata to decorrelate neighbouring octaves.
    int stratum = (sampleIndex * (1 + 2 * (i % 4))) % 8;
    field += amplitude * ringFilteredCos(phase, weight, stratum, ringHash01(uPRSeed, uint(i + 200)));
    scale *= 2.0;
    amplitude *= ${RINGLET_AMPLITUDE_DECAY};
  }
  return field;
}

// Returns surface height, ∂z/∂r, and (1/r)∂z/∂θ in the ring's SI basis.
vec3 ringHeight(RingPoint p) {
  vec3 height = vec3(0.0);
  for (int i = 0; i < uPRBendCount; i++) {
    vec4 config = uPRBend[i], phaseConfig = uPRBendPhase[i];
    float x = config.z * (p.dr - config.x);
    if (x < 0.0) continue;
    float s = x / phaseConfig.w;
    if (s > 40.0) continue;
    float decay = exp(1.0 - s), envelope = s * decay;
    float phase = ringWrap(config.y * p.theta + phaseConfig.z + x * (phaseConfig.x + 0.5 * phaseConfig.y * x));
    float sn = sin(phase), cs = cos(phase);
    height += config.w * vec3(envelope * sn,
      config.z * (decay * (1.0 - s) * sn / phaseConfig.w + envelope * cs * (phaseConfig.x + phaseConfig.y * x)),
      envelope * config.y * cs / (uPRScale.y + p.dr));
  }
  for (int i = 0; i < uPRMoonCount; i++) {
    vec3 wave = ringMoonHeight(p, i);
    height += vec3(wave.xy, wave.z / max(1.0, uPRScale.y + p.dr));
  }
  return height;
}

vec3 ringNormal(RingPoint p, vec3 height) {
  float cs = cos(p.theta), sn = sin(p.theta);
  return normalize(vec3(-height.y * cs + height.z * sn, 1.0, -height.y * sn - height.z * cs));
}

// Exact angular rate except close to the anchor, where the Kepler derivative
// and the next Taylor terms avoid subtracting two almost identical floats.
float ringOmegaDelta(float dr) {
  float x = dr / uPRScale.y;
  if (abs(x) < 0.01) return uPRTime.y * x * (-1.5 + x * (1.875 - 2.1875 * x));
  return uPRTime.y * (pow(1.0 + x, -1.5) - 1.0);
}

uint ringCoTurn(RingPoint p, float dr) {
  float turns = (p.theta - ringOmegaDelta(dr) * uPRTime.x) / ringTurn;
  float offset = abs(turns - trunc(turns));
  uint ticks = uint(offset * ringUintRange);
  return turns >= 0.0 ? uPRCoTurn + ticks : uPRCoTurn - ticks;
}
// Integer multiplication preserves longitude phase even with hundreds of
// thousands of repeats around the ring. Overflows are intentional (mod 2^32).
float ringLongitude(uint coTurn, float repeats) { return float(coTurn * uint(repeats)) / ringUintRange; }

vec2 ringWakeChart(RingPoint p, float dr, uint coTurn, float phase) {
  float radius = uPRScale.y + dr;
  float omega = uPRTime.y + ringOmegaDelta(dr);
  float critical = uPRWakeSpacing.z * uPRTime.w * physicalBase(dr) / (omega * omega);
  float size = uPRWakeSpacing.w * clamp(critical, uPRWakeSpacing.x, uPRWakeSpacing.y);
  float repeats = max(1.0, floor(ringTurn * radius / size + 0.5));
  // Coverage maps have one level. Implicit derivatives inside the ray loops
  // can force shader translators to unroll the enclosing loops.
  float coverage = textureLod(uPRWakeMap, vec2((p.dr - dr) / size, ringLongitude(coTurn, repeats) + phase), 0.0).r;
  return vec2(coverage, uPRWakeWidth * size / uPRWakeSpacing.w);
}

${RING_ICE_GLSL}

float ringGapAt(float dr, vec3 gap) {
  float x = 2.0 * (dr - gap.x) / gap.y;
  return 1.0 - gap.z * exp(-0.69314718056 * (x * x) * (x * x));
}

${RING_STRUCTURE_SHADOW_GLSL}

float ringTrackDensity(float dr, vec2 derivative) {
  const float spacing = ${RING_TRACK_SPACING.toFixed(1)};
  const float clearWidth = ${RING_TRACK_CLEAR_HALF_WIDTH.toFixed(1)};
  const float edge = ${RING_TRACK_EDGE.toFixed(1)};
  float detail = 1.0 - smoothstep(edge, spacing * 0.5, abs(derivative.x) + abs(derivative.y));
  if (detail <= 0.0) return 1.0;
  float offset = uPRTrackAnchor.y + dr;
  float cell = floor(offset / spacing);
  uint id = uint(max(0.0, uPRTrackAnchor.x + cell));
  float centre = spacing * mix(0.28, 0.72, ringHash01(uPRSeed ^ 0x7f4a7c15u, id));
  float distance = abs(offset - cell * spacing - centre);
  float track = smoothstep(clearWidth, clearWidth + edge, distance) / ${RING_TRACK_MEAN};
  return mix(1.0, track, detail * uPRTrackStrength);
}

float physicalDepth(RingPoint p, vec2 radialDerivative, vec2 angularDerivative, float footprint, int sampleIndex) {
  float base = physicalBase(p.dr);
  if (base == 0.0) return 0.0;
  float depth = base * ringTrackDensity(p.dr, radialDerivative);
  if (ringFeatureEnabled(PR_RINGLETS)) depth *= physicalRinglets(p, radialDerivative, sampleIndex);
  float coverage = 0.0;
  for (int i = 0; i < uPRWaveCount; i++) {
    vec4 state = ringWaveState(p, radialDerivative, angularDerivative, i);
    float amplitude = state.z;
    if (amplitude <= 0.0) continue;
    float c = ringFilteredCos(state.x, state.w, (3 * sampleIndex) % 8, ringHash01(uPRSeed, uint(i + 300)));
    depth *= 1.0 + amplitude * c;
    coverage = max(coverage, smoothstep(0.30, 0.60, amplitude) * smoothstep(0.15, 0.85, 0.5 * (1.0 - c)));
  }
  for (int i = 0; i < uPRStrawCount; i++) coverage = max(coverage, uPRStrawRegion[i].w * ringRegion(p.dr, uPRStrawRegion[i]));
  float strength = uPRWake.y * smoothstep(uPRWake.z, uPRWake.w, base);
  if ((uPRWake.x >= 0.0 && strength > 0.0) || (uPRStraw.x >= 0.0 && coverage > 0.0)) {
    float chart = (p.dr + uPRWakeChart.x) / uPRWakeChart.y, row = floor(chart);
    float blend = smoothstep(0.0, 1.0, fract(chart));
    // Match the two co-rotating CPU charts, including the clamped outer edge.
    vec2 dr = clamp((row + vec2(0.0, 1.0)) * uPRWakeChart.y - uPRWakeChart.x,
                    -uPRScale.z, uPRScale.w - uPRScale.z);
    uint index = uint(max(0.0, row + uPRWakeRow));
    vec2 phase = vec2(ringHash01(uPRSeed, index), ringHash01(uPRSeed, index + 1u));
    uint turnA = ringCoTurn(p, dr.x), turnB = ringCoTurn(p, dr.y);
    if (uPRWake.x >= 0.0 && strength > 0.0) {
      float w = mix(uPRWakeSamples[sampleIndex], uPRWakeSamples[(5 * sampleIndex + 3) % 8], blend);
      if (footprint < uPRWakeWidth * uPRWakeSpacing.y) {
        vec2 a = ringWakeChart(p, dr.x, turnA, phase.x);
        vec2 b = ringWakeChart(p, dr.y, turnB, phase.y);
        vec2 coverage = mix(a, b, blend);
        w = mix(w, coverage.x, 1.0 - smoothstep(0.5 * coverage.y, coverage.y, footprint));
      }
      depth *= (1.0 - strength + 4.0 * strength * w) / (1.0 - strength + 4.0 * strength * uPRWake.x);
    }
    if (uPRStraw.x >= 0.0 && coverage > 0.0) {
      float field = uPRStrawSamples[(sampleIndex * 3 + 1) % 8];
      float resolve = 1.0 - smoothstep(0.5 * uPRStrawWidth, uPRStrawWidth, footprint);
      if (resolve > 0.0) {
        float x = uPRStrawStart + p.dr / uPRStrawSize;
        float a = textureLod(uPRStrawMap, vec2(x, ringLongitude(turnA, uPRStraw.z) + phase.x), 0.0).r;
        float b = textureLod(uPRStrawMap, vec2(x, ringLongitude(turnB, uPRStraw.z) + phase.y), 0.0).r;
        field = mix(field, mix(a, b, blend), resolve);
      }
      float amount = uPRStraw.y * coverage;
      depth *= (1.0 + amount * field) / (1.0 + amount * uPRStraw.x);
    }
  }
  for (int i = 0; i < uPRMoonCount; i++) {
    vec3 moon = uPRMoon[i];
    float x = (p.dr - moon.x) / moon.y;
    if (abs(x) > 10.0) continue;
    float y = ringWrap(p.theta + moon.z) * ((uPRScale.y + moon.x) / moon.y);
    vec2 a = vec2(x + 2.0, (y - 10.0) / 30.0), b = vec2(x - 2.0, (y + 10.0) / 30.0);
    depth *= max(0.05, 1.0 - 0.85 * exp(-0.5 * min(dot(a, a), dot(b, b))));
  }
  return depth;
}

// Beer–Lambert transmission and slab single scattering. Each footprint sample
// is reduced in this space, so dense clusters do not fill in transparent gaps.
vec2 ringMoments(float tau, vec3 incidence) {
  float view = tau * incidence.x, sun = tau * incidence.y;
  float transmission = exp(-min(view, 16.0));
  float scatter = view / max(view + sun, 1e-18) * (1.0 - exp(-view - sun));
  if (incidence.z < 1.0) {
    float delta = sun - view;
    float transmitted = abs(delta) < 0.001 ? view * exp(-view) : view / delta * (exp(-view) - exp(-sun));
    scatter = mix(transmitted, scatter, incidence.z);
  }
  return vec2(transmission, max(scatter, 0.0));
}

bool ringGapUnresolved(vec3 gap, float width) { return gap.y < 2.0 * width; }
vec2 ringGapMoments(float depth, RingPoint point, float rCentre, float width, vec3 incidence) {
  float r = point.dr;
  float resolved = 1.0;
  for (int i = 0; i < uPRGapCount; i++) {
    vec3 gap = physicalGap(point, i);
    if (!ringGapUnresolved(gap, width)) resolved *= ringGapAt(r, gap);
  }
  vec2 result = ringMoments(depth * resolved, incidence);
  // Integrate unresolved gaps over just the clipped support of the feature.
  // This importance quadrature preserves integrated transmission even when
  // ordinary pixel samples would all miss a metre-wide transparent gap.
  for (int i = 0; i < uPRGapCount; i++) {
    vec3 gap = physicalGap(point, i);
    if (!ringGapUnresolved(gap, width)) continue;
    float lo = max(rCentre - 0.5 * width, gap.x - gap.y) - gap.x;
    float hi = min(rCentre + 0.5 * width, gap.x + gap.y) - gap.x;
    if (hi <= lo) continue;
    vec2 correction = vec2(0.0);
    for (int j = 0; j < 8; j++) {
      float x = mix(lo, hi, (float(j) + 0.5) / 8.0), prior = resolved;
      for (int k = 0; k < i; k++) {
        vec3 previous = physicalGap(point, k);
        if (ringGapUnresolved(previous, width)) prior *= ringGapAt(x + gap.x, previous);
      }
      float a = 2.0 * x / gap.y;
      float depletion = 1.0 - gap.z * exp(-0.69314718056 * a * a * a * a);
      correction += ringMoments(depth * prior * depletion, incidence) - ringMoments(depth * prior, incidence);
    }
    result += correction * ((hi - lo) / (8.0 * width));
  }
  return vec2(clamp(result.x, 0.0, 1.0), max(0.0, result.y));
}

vec2 ringSampleOffset(int i) {
  return vec2((float(i) + 0.5) / 8.0, (float((i * 3) % 8) + 0.5) / 8.0) - 0.5;
}

float ringBinResolvedFraction(vec4 bin, float pixelsPerMetre) {
  float q = 3.0 - uPRSizeExponent, lo = bin.x, hi = bin.y;
  if (2.0 * hi * pixelsPerMetre <= 0.4) return 0.0;
  if (2.0 * lo * pixelsPerMetre >= 0.6) return 1.0;
  float weight = 0.0;
  for (int i = 0; i < 4; i++) {
    float t = (float(i) + 0.5) / 4.0;
    float radius = abs(q) < 0.001 ? lo * pow(hi / lo, t) : pow(mix(pow(lo, q), pow(hi, q), t), 1.0 / q);
    weight += smoothstep(0.4, 0.6, 2.0 * radius * pixelsPerMetre);
  }
  return weight / 4.0;
}

float ringUnresolvedFraction(float path, float depth) {
  float resolved = 0.0;
  for (int i = 0; i < uPRBinCount; i++) {
    vec4 bin = uPRBins[i];
    if (path >= bin.w) continue;
    // Budget-bound chunks blend into the continuous slab. The shader removes
    // precisely their optical-depth share, including the 0.4–0.6 px transition.
    float rangeWeight = 1.0 - smoothstep(0.8 * bin.w, bin.w, path);
    resolved += bin.z * rangeWeight * ringBinResolvedFraction(bin, uPRFocalPx / max(depth, 1e-9));
  }
  return clamp(1.0 - resolved, 0.0, 1.0);
}

vec2 physicalRingMoments(RingPoint p, vec2 dr, vec2 da, float footprint, vec3 incidence, float unresolved) {
  vec2 result = vec2(0.0);
  float radialWidth = abs(dr.x) + abs(dr.y);
  for (int i = 0; i < 8; i++) {
    vec2 offset = ringSampleOffset(i);
    RingPoint samplePoint = RingPoint(p.dr + dot(dr, offset), ringWrap(p.theta + dot(da, offset)));
    float depth = physicalDepth(samplePoint, dr, da, footprint, i) * unresolved;
    result += ringGapMoments(depth, samplePoint, p.dr, radialWidth, incidence);
  }
  return result / 8.0;
}

vec2 ringAngularDerivative(RingPoint p) { return vec2(ringWrap(dFdx(p.theta)), ringWrap(dFdy(p.theta))); }
`;

// Intersect the actual finite annulus in an eye-relative SI frame. Behind
// the inner hole a ray can meet the ring again on the opposite side.
export const RING_RAY_GLSL = /* glsl */ `
vec2 ringCylinder(vec2 origin, vec2 direction, float edgeFromAnchor) {
  float a = dot(direction, direction);
  float radial = physicalCoordinates(origin).dr;
  if (a < 1e-20) return radial <= edgeFromAnchor ? vec2(-1e24, 1e24) : vec2(1.0, 0.0);
  float b = dot(origin, direction) + uPRScale.y * direction.x;
  float c = (radial - edgeFromAnchor) * (2.0 * uPRScale.y + radial + edgeFromAnchor);
  float d = b * b - a * c;
  if (d < 0.0) return vec2(1.0, 0.0);
  float root = sqrt(d);
  float q = -b - (b < 0.0 ? -root : root);
  if (q == 0.0) return vec2(-b / a);
  float t1 = q / a, t2 = c / q;
  return vec2(min(t1, t2), max(t1, t2));
}

vec4 ringRayIntervals(vec3 origin, vec3 dir, float minDistance, float maxDistance) {
  vec2 outerLimits = ringCylinder(origin.xz, dir.xz, uPREye.x);
  vec2 innerLimits = ringCylinder(origin.xz, dir.xz, -uPRScale.z);
  vec2 limits = vec2(max(minDistance, outerLimits.x), min(maxDistance, outerLimits.y));
  if (abs(dir.y) > 1e-12) {
    vec2 d = (vec2(-uPREye.w, uPREye.w) - origin.y) / dir.y;
    limits = vec2(max(limits.x, min(d.x, d.y)), min(limits.y, max(d.x, d.y)));
  } else if (abs(origin.y) > uPREye.w) {
    limits.y = -1.0;
  }
  if (innerLimits.x < innerLimits.y && limits.x < innerLimits.y && innerLimits.x < limits.y) {
    return vec4(limits.x, min(limits.y, innerLimits.x), max(limits.x, innerLimits.y), limits.y);
  }
  return vec4(limits, 1.0, 0.0);
}

float ringErf(float x) {
  // Abramowitz and Stegun 7.1.26 (maximum absolute error 1.5e-7).
  float t = 1.0 / (1.0 + 0.3275911 * abs(x));
  return sign(x) * (1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t
    - 0.284496736) * t + 0.254829592) * t * exp(-x * x));
}

float ringGaussianColumn(float centre, float slope, vec2 relative, float height) {
  float distance = relative.y - relative.x;
  if (abs(slope) * distance < 0.01 * height) {
    float h = (centre + slope * (relative.x + relative.y) * 0.5) / height;
    return distance * exp(-0.5 * h * h) / (sqrt(ringTurn) * height);
  }
  vec2 heights = (centre + slope * relative) / (sqrt(2.0) * height);
  return abs(ringErf(heights.y) - ringErf(heights.x)) / (2.0 * abs(slope));
}

// Differentiate perspective projection along a vertical displacement.
// When the peak is unresolved its share stays in the central layer.
float ringLiftWeight(vec3 direction, float distance, float lift) {
  mat3 toView = mat3(viewMatrix) * uPRRingToWorld;
  vec3 ray = toView * direction;
  vec3 up = toView[1];
  float cosine = max(-ray.z, 1e-6);
  vec2 slope = up.xy + ray.xy * (up.z / cosine);
  float pixels = length(slope) * abs(lift) * uPRFocalPx / max(distance * cosine, 1e-6);
  return smoothstep(2.0, 4.0, pixels);
}

// Keep the two columns separate for lighting. Both draw from the same
// optical depth, including when a subpixel peak collapses into the layer.
vec2 ringColumn(vec3 peak, float centre, float slope, vec2 relative) {
  float base = ringGaussianColumn(centre, slope, relative, uPREye.z);
  float raised = peak.y > 0.0 ? ringGaussianColumn(centre - peak.x, slope, relative, peak.z) : 0.0;
  return vec2((1.0 - peak.y) * base, peak.y * raised);
}

struct RingRay {
  RingPoint point;
  vec3 normal;
  float distance;
  float column;
};

RingRay ringRaySegment(vec3 origin, vec3 dir, vec2 limits) {
  float low = limits.x;
  float high = limits.y;
  float plane = abs(dir.y) > 1e-9 ? -origin.y / dir.y : low;
  if (high <= low) {
    float t = clamp(plane, 0.0, uPRScale.y * 4.0);
    return RingRay(physicalCoordinates(origin.xz + dir.xz * t), vec3(0.0, 1.0, 0.0), t, 0.0);
  }
  float t = clamp(plane, low, high);
  for (int i = 0; i < 3; i++) {
    RingPoint p = physicalCoordinates(origin.xz + dir.xz * t);
    vec3 h = ringHeight(p);
    vec3 normal = ringNormal(p, h);
    float slope = dot(dir, normal) / normal.y;
    if (abs(slope) < 1e-9) break;
    t = clamp(t - (origin.y + dir.y * t - h.x) / slope, low, high);
  }
  RingPoint p = physicalCoordinates(origin.xz + dir.xz * t);
  vec3 h = ringHeight(p), normal = ringNormal(p, h);
  float slope = dot(dir, normal) / normal.y;
  vec2 column = ringColumn(ringPeak(p), origin.y + dir.y * t - h.x, slope, limits - t);
  return RingRay(p, normal, t, column.x + column.y);
}

// A peak projects above its footprint. Trace the full column whenever
// the line of sight can meet a second layer in a displaced arc.
bool crossesPeakArc(RingPoint p, vec3 ray, float span) {
  if (uPRHasPeaks == 0) return false;
  float reach = span * length(ray.xz);
  for (int i = 0; i < uPRMoonCount; i++) {
    vec4 meta = uPRMoonMeta[i];
    if (meta.y <= 0.0) continue;
    vec3 gap = physicalGap(p, int(meta.w));
    float edge = gap.x + meta.z * 0.5 * gap.y;
    float s = -meta.z * ringMoonY(p, i);
    if (abs(p.dr - edge) <= 15000.0 + reach && s >= -reach && s <= meta.y + reach) return true;
  }
  return false;
}

// Optical depth, change in slab illumination, and light from raised ice.
vec3 ringVolumeOpticalDepth(vec3 origin, vec3 direction, vec2 limits,
    vec2 radialDerivative, vec2 angularDerivative, float footprint, float viewCosine) {
  float span = limits.y - limits.x;
  if (span <= 0.0) return vec3(0.0);
  // Four Gaussian scale heights cover the local layer. Integrating a linear
  // height profile exactly inside each step also resolves tilted thin peaks.
  int multiplier = span < 96.0 * uPREye.z ? 1 : span < 384.0 * uPREye.z ? 2 : 4;
  int count = min(64, multiplier * uPRVolumeSamples);
  float stepLength = span / float(count);
  // The global bounds include kilometre-high waves even inside the thin
  // layer. Reserve nearby samples before crossing the rest of a grazing ray.
  float nearWeight = 0.0;
  #ifdef PP_RING_VIEW
  nearWeight = ringIceWeight(limits.x) * smoothstep(256.0, 2048.0, span);
  #endif
  // Fix near sample positions across neighbouring rays. Changing the
  // spacing with the exit point draws horizontal stripes across a crest.
  nearWeight *= 1.0 - smoothstep(uPREye.w, 2.0 * uPREye.w, abs(origin.y));
  float localSpan = 320.0 * float(count);
  float firstStep = min(320.0, max(0.35 * abs(origin.y), 2.0 * uPREye.z));
  float previous = limits.x;
  float opticalDepth = 0.0;
  vec2 light = vec2(0.0);
  for (int i = 0; i < count; i++) {
    float t = limits.x + (float(i) + 0.5) * stepLength;
    vec2 relative = vec2(-0.5, 0.5) * stepLength;
    if (nearWeight > 0.0) {
      float f = float(i + 1) / float(count);
      float local = mix(firstStep * float(i + 1), localSpan * f, f);
      float tail = max(0.0, span - localSpan) * pow(max(0.0, 4.0 * f - 3.0), 4.0);
      float next = limits.x + min(span, mix(span * f, local + tail, nearWeight));
      if (next <= previous) break;
      t = 0.5 * (previous + next);
      relative = vec2(-0.5, 0.5) * (next - previous);
      previous = next;
    }
    vec3 offset = origin + direction * t;
    RingPoint p = physicalCoordinates(offset.xz);
    vec3 h = ringHeight(p), normal = ringNormal(p, h);
    float slope = dot(direction, normal) / normal.y;
    float z = offset.y - h.x;
    vec3 peak = ringPeak(p);
    if (viewCosine > 0.0 && peak.y > 0.0) peak.y *= ringLiftWeight(direction, t, peak.x);
    vec2 layers = ringColumn(peak, z, slope, relative);
    float column = layers.x + layers.y;
    if (column < 1e-7) continue;
    // Above the horizon the plane intersection can lie at the eye.
    // Filter the lifted material at its own distance instead.
    float raised = 0.0;
    #ifdef PP_RING_VIEW
    raised = ringIceWeight(t) * layers.y / column;
    #endif
    float pixel = t / max(1.0, viewCosine * uPRFocalPx);
    float width = mix(footprint, pixel, raised);
    vec2 dr = mix(radialDerivative, vec2(pixel, 0.0), raised);
    vec2 da = mix(angularDerivative, vec2(0.0, pixel / (uPRScale.y + p.dr)), raised);
    float depth = physicalDepth(p, dr, da, width, i % 8);
    for (int j = 0; j < uPRGapCount; j++) depth *= ringGapAt(p.dr, physicalGap(p, j));
    if (viewCosine > 0.0) depth *= ringUnresolvedFraction(t, t * viewCosine);
    vec2 gain = vec2(0.0);
    #ifdef PP_RING_VIEW
    if (viewCosine > 0.0 && ringIceWeight(t) > 0.0) {
      float elevated = layers.y / column;
      float sigma = mix(uPREye.z, peak.z, elevated);
      // A thin Gaussian can fall between adjacent steps. Shade its actual
      // intersection inside this interval, not an empty midpoint.
      float shift = abs(slope) < 1e-6 ? 0.0 : clamp((elevated * peak.x - z) / slope, relative.x, relative.y);
      vec3 at = offset + shift * direction;
      vec3 sun = transpose(uPRRingToWorld) * uSunDir;
      vec2 ice = ringIceSample(physicalCoordinates(at.xz), at.y, sun, width, t + shift, 2.0 * sigma);
      column *= ice.x;
      // Raised ice sees the sun above the shadow it casts on the plane.
      // Attenuate through the part of its Gaussian facing the star.
      float altitude = (z + shift * slope - peak.x) * sign(sun.y) / peak.z;
      float sunColumn = 0.5 * (1.0 - ringStructureErf(altitude * 0.707107));
      float shade = exp(-depth * ice.x * peak.y * sunColumn / max(abs(sun.y), 0.03));
      gain = vec2(ice.y * (1.0 - raised) - 1.0, ice.y * raised * shade);
    }
    #endif
    float stepDepth = depth * column;
    light += exp(-opticalDepth) * (1.0 - exp(-stepDepth)) * gain;
    opticalDepth += stepDepth;
    if (opticalDepth >= 16.0) break;
  }
  return vec3(min(16.0, opticalDepth), light);
}

float ringSolarTransmission(vec3 origin, vec3 ray, float maxDistance, vec2 dr, vec2 da, float footprint, int sampleIndex) {
  vec4 intervals = ringRayIntervals(origin, ray, 0.0, maxDistance);
  if (intervals.x >= intervals.y && intervals.z >= intervals.w) return 1.0;
  bool grazing = abs(ray.y) < 0.01;
  float transmission = 1.0, path = 0.0;
  int count = intervals.z < intervals.w ? 2 : 1;
  for (int i = 0; i < count; i++) {
    vec2 section = i == 0 ? intervals.xy : intervals.zw;
    if (section.x >= section.y) continue;
    if (grazing) {
      path += ringVolumeOpticalDepth(origin, ray, section, dr, da, footprint, 0.0).x;
      if (path >= 16.0) break;
      continue;
    }
    RingRay hit = ringRaySegment(origin, ray, section);
    if (hit.column <= 0.0) continue;
    float depth = physicalDepth(hit.point, dr, da, footprint, sampleIndex);
    transmission *= ringGapMoments(depth, hit.point, hit.point.dr, abs(dr.x) + abs(dr.y),
      vec3(hit.column, 0.0, 1.0)).x;
  }
  return grazing ? exp(-min(16.0, path)) : transmission;
}
`;
