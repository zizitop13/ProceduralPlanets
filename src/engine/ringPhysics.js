// Renderer-independent ring model. Lengths are metres, times seconds, angles
// radians, mass kilograms, and optical depth is dimensionless.
export const TAU = 2 * Math.PI;
export const UINT_RANGE = 2 ** 32;
export const SATURN_GM = 3.79312e16; // m³/s², for unconfigured Studio previews
export const RING_OPTICAL_DEPTH = Object.freeze({ gap: 0.005, c: 0.1, a: 0.5, b: 2, denseB: 4.6 });
export const RING_GAP_REFERENCES = Object.freeze({
  division: Object.freeze({ width: 4_800_000, opacityReduction: 0.9 }),
  encke: Object.freeze({ width: 325_000, opacityReduction: 0.995 }),
  keeler: Object.freeze({ width: 42_000, opacityReduction: 0.995 }),
  embedded: Object.freeze({ width: 1000, opacityReduction: 0.85 }),
  ringlet: Object.freeze({ width: 100, opacityReduction: 0.5 }),
  fine: Object.freeze({ width: 10, opacityReduction: 0.3 }),
});
export const RING_DEFAULTS = Object.freeze({
  gravitationalConstant: 6.6743e-11,
  scaleHeight: 6,
  minParticleRadius: 0.001,
  maxParticleRadius: 10,
  sizeExponent: 3,
  particleDensity: 450,
  albedo: 0.85,
  roughness: 0.65,
  iceColor: Object.freeze([1, 1, 1]),
  seed: 42055,
  trackStrength: 1,
  particleQuality: 'medium',
  starAngularRadius: 0.005,
  starDistance: 1e24,
});
export const RINGLET_LEVELS = 21;
export const RINGLET_WAVELENGTH = 1_000_000;
export const RINGLET_AMPLITUDE = 0.08;
export const RINGLET_AMPLITUDE_DECAY = 0.85;
export const RING_TRACK_SPACING = 1800;
export const RING_TRACK_CLEAR_HALF_WIDTH = 110;
export const RING_TRACK_EDGE = 95;
export const RING_TRACK_MEAN =
  1 - (2 * RING_TRACK_CLEAR_HALF_WIDTH + RING_TRACK_EDGE) / RING_TRACK_SPACING;
const RINGLET_LIMIT =
  (RINGLET_AMPLITUDE * (1 - RINGLET_AMPLITUDE_DECAY ** RINGLET_LEVELS)) /
  (1 - RINGLET_AMPLITUDE_DECAY);
export const RING_STRUCTURE_LIMITS = Object.freeze({
  gaps: 12,
  regions: 8,
  densityWaves: 8,
  bendingWaves: 4,
  moonlets: 8,
  edgeModes: 8,
  strawRegions: 4,
});
const WAKE_TILE_SPACINGS = 32;
export const RING_DENSITY_WAVE_DEFAULTS = Object.freeze([
  Object.freeze({ mode: 2, amplitude: 0.25, dampingLength: 150_000, phase: 0 }),
  Object.freeze({ mode: 4, amplitude: 0.4, dampingLength: 75_000, phase: 1.7 }),
  Object.freeze({ mode: 6, amplitude: 0.7, dampingLength: 30_000, phase: 3.1 }),
]);
export const BENDING_DEFAULTS = Object.freeze({
  mode: 3,
  wavelength: 20_000,
  chirp: 1e-9,
  amplitude: 100,
  dampingLength: 100_000,
  direction: -1,
  phase: 0,
});
export const WAKE_DEFAULTS = Object.freeze({
  pitch: (21 * Math.PI) / 180,
  spacingMultiplier: 1.5,
  minSpacing: 20,
  maxSpacing: 200,
  lengthInSpacings: 2,
  widthInSpacings: 0.25,
  strength: 0.6,
  strengthStart: 0.2,
  strengthEnd: 0.8,
  radialChartWidth: 4000,
  tileSpacings: WAKE_TILE_SPACINGS,
});
export const STRAW_DEFAULTS = Object.freeze({
  length: 1500,
  width: 150,
  minLength: 500,
  maxLength: 1600,
  minWidth: 75,
  maxWidth: 300,
  pitch: (12 * Math.PI) / 180,
  centreDensity: 1e-6,
  densityMultiplier: 3,
  fragmentationWavelength: 100,
  fragmentationAmplitude: 0.65,
  tileWidth: 16_000,
});

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const mix = (a, b, t) => a + (b - a) * t;
export const fract = (x) => x - Math.floor(x);
export const wrapAngle = (x) => TAU * (fract(x / TAU + 0.5) - 0.5);
export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function hash32(n) {
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}

// Order-sensitive integer folding, using uint32 arithmetic on CPU and GPU.
export const hashPair = (a, b) => hash32(a ^ hash32((b + 0x9e3779b9) >>> 0));
export function hash01(seed, ...keys) {
  return (keys.length ? keys.reduce(hashPair, seed) : hash32(seed)) / UINT_RANGE;
}
function randomStream(seed) {
  let counter = 0;
  return () => (hashPair(seed, counter++) + 0.5) / UINT_RANGE;
}

export function ringCoordinates(
  position,
  centre,
  normal,
  basisU,
  basisV,
  innerRadius,
  outerRadius,
) {
  const p = position.map((value, i) => value - centre[i]);
  const dot = (axis) => p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
  const x = dot(basisU),
    y = dot(basisV),
    r = Math.hypot(x, y);
  return {
    r,
    theta: Math.atan2(y, x),
    z: dot(normal),
    u: (r - innerRadius) / (outerRadius - innerRadius),
  };
}

export function projectedSize(length, depth, { viewportWidthPx, horizontalFov }) {
  return depth > 0 ? (viewportWidthPx * length) / (2 * Math.tan(horizontalFov / 2) * depth) : 0;
}
export const detailWeight = (pixels) => smoothstep(2, 4, pixels);

// The same phase Jacobian as phaseDetail in ringOpticsGLSL. Derivatives
// are radians per screen pixel before wrapping at a full turn.
export function waveFilter(dx, dy) {
  const pixels = TAU / Math.max(1e-12, Math.hypot(dx, dy));
  return detailWeight(pixels) * (1 - smoothstep(TAU / 4, TAU / 2, Math.abs(dx) + Math.abs(dy)));
}
export const PARTICLE_LOD_THRESHOLDS = Object.freeze([0.5, 2, 8, 30, 100]);
// Complementary probabilities, with index 0 reserved for the unresolved slab.
export function particleLOD(diameterPx) {
  const weights = [],
    thresholds = PARTICLE_LOD_THRESHOLDS;
  let previous = 1;
  for (const threshold of thresholds) {
    const weight = smoothstep(0.8 * threshold, 1.2 * threshold, diameterPx);
    weights.push(previous - weight);
    previous = weight;
  }
  weights.push(previous);
  return weights;
}

export function ringletPhase(seed, level) {
  return TAU * hash01(seed, level);
}
export function radialRinglets(r, innerRadius, seed, weight = () => 1) {
  let factor = 1,
    amplitude = RINGLET_AMPLITUDE,
    wavelength = RINGLET_WAVELENGTH;
  for (let i = 0; i < RINGLET_LEVELS; i++) {
    factor +=
      weight(wavelength, i) *
      amplitude *
      Math.cos(TAU * fract((r - innerRadius) / wavelength) + ringletPhase(seed, i));
    amplitude *= RINGLET_AMPLITUDE_DECAY;
    wavelength *= 0.5;
  }
  return factor;
}

// Six consecutive octaves repeat over the longest wavelength of the
// group. Four 1D rows cover all 21 octaves with >=64 samples per cycle.
// Only use this shortcut when every octave is resolved.
export const RINGLET_ROW_WIDTH = 2048;
export const RINGLET_GROUP = 6;
export const RINGLET_ROWS = Math.ceil(RINGLET_LEVELS / RINGLET_GROUP);
function buildRingletChart(seed) {
  const values = new Float32Array(RINGLET_ROWS * RINGLET_ROW_WIDTH);
  for (let i = 0; i < RINGLET_LEVELS; i++) {
    const row = Math.floor(i / RINGLET_GROUP) * RINGLET_ROW_WIDTH;
    const amplitude = RINGLET_AMPLITUDE * RINGLET_AMPLITUDE_DECAY ** i;
    const phase = ringletPhase(seed, i);
    const rate = (TAU * 2 ** (i % RINGLET_GROUP)) / RINGLET_ROW_WIDTH;
    for (let j = 0; j < RINGLET_ROW_WIDTH; j++)
      values[row + j] += amplitude * Math.cos(j * rate + phase);
  }
  return values;
}

export function resolvedRinglets(r, p) {
  let factor = 1,
    cycles = (r - p.innerRadius) / RINGLET_WAVELENGTH;
  for (let i = 0; i < RINGLET_ROWS; i++) {
    const x = fract(cycles) * RINGLET_ROW_WIDTH,
      j = Math.floor(x),
      row = i * RINGLET_ROW_WIDTH;
    factor += mix(
      p.ringletChart[row + j],
      p.ringletChart[row + ((j + 1) % RINGLET_ROW_WIDTH)],
      x - j,
    );
    cycles *= 2 ** RINGLET_GROUP;
  }
  return factor;
}

export function radialGap(r, centre, width, opacityReduction) {
  return 1 - opacityReduction * Math.exp(-Math.LN2 * ((2 * (r - centre)) / width) ** 4);
}

// Keep metre-scale separations in the same radial frame as the wide gaps.
// Normalizing the tracks preserves the average opacity once they blur together.
export function radialTrackDensity(offset, seed) {
  const cell = Math.floor(offset / RING_TRACK_SPACING);
  const centre = RING_TRACK_SPACING * mix(0.28, 0.72, hash01(seed ^ 0x7f4a7c15, cell));
  const distance = Math.abs(offset - cell * RING_TRACK_SPACING - centre);
  return (
    smoothstep(
      RING_TRACK_CLEAR_HALF_WIDTH,
      RING_TRACK_CLEAR_HALF_WIDTH + RING_TRACK_EDGE,
      distance,
    ) / RING_TRACK_MEAN
  );
}
export const orbitalAngularVelocity = (r, { mu }) => Math.sqrt(mu / r ** 3);
export const orbitalSpeed = (r, p) => r * orbitalAngularVelocity(r, p);
export const orbitalPeriod = (r, p) => TAU / orbitalAngularVelocity(r, p);
export const orbitalShear = (r, p) => (-1.5 * orbitalAngularVelocity(r, p)) / r;

// Integrate a^(power-1), including logarithmic exponents and the continuous
// limit near them. expm1 avoids cancellation for q close to 1, 3 or 4.
export function powerIntegral(a, b, power) {
  const logRatio = Math.log(b / a);
  return power === 0 ? logRatio : (a ** power * Math.expm1(power * logRatio)) / power;
}
export function particleSizeDistribution(a, opticalDepth, p) {
  if (a < p.minParticleRadius || a > p.maxParticleRadius) return 0;
  return particleSizeConstant(opticalDepth, p) * a ** -p.sizeExponent;
}
export function particleSizeConstant(opticalDepth, p) {
  return (
    opticalDepth /
    (Math.PI * powerIntegral(p.minParticleRadius, p.maxParticleRadius, 3 - p.sizeExponent))
  );
}
export function particleNumber(a1, a2, opticalDepth, p) {
  return particleSizeConstant(opticalDepth, p) * powerIntegral(a1, a2, 1 - p.sizeExponent);
}
export function sampleParticleRadius(a1, a2, u, q) {
  const power = 1 - q,
    range = Math.log(a2 / a1);
  return a1 * Math.exp(power === 0 ? u * range : Math.log1p(u * Math.expm1(power * range)) / power);
}
export function surfaceMassDensity(opticalDepth, p) {
  return (
    ((4 * Math.PI) / 3) *
    p.particleDensity *
    particleSizeConstant(opticalDepth, p) *
    powerIntegral(p.minParticleRadius, p.maxParticleRadius, 4 - p.sizeExponent)
  );
}
export function particleSizeBins(p) {
  const bins = [];
  const count = Math.ceil(4 * Math.log10(p.maxParticleRadius / p.minParticleRadius));
  const opticalIntegral = powerIntegral(
    p.minParticleRadius,
    p.maxParticleRadius,
    3 - p.sizeExponent,
  );
  for (let i = 0; i < count; i++) {
    const min = p.minParticleRadius * 10 ** (i / 4);
    const max = Math.min(p.maxParticleRadius, p.minParticleRadius * 10 ** ((i + 1) / 4));
    if (max > min)
      bins.push({
        index: i,
        min,
        max,
        numberPerDepth: particleNumber(min, max, 1, p),
        opticalFraction: powerIntegral(min, max, 3 - p.sizeExponent) / opticalIntegral,
      });
  }
  return bins;
}

export function baseOpticalDepth(r, p) {
  const u = (r - p.innerRadius) / p.span;
  if (u < 0 || u > 1) return 0;
  const { cEdge, cassini, referenceMix, opacityScale } = p.profile;
  const c = smoothstep(0, cEdge, u),
    b = smoothstep(cEdge, cassini, u);
  const depthC = mix(mix(0.08, 0.28, c), RING_OPTICAL_DEPTH.c, referenceMix);
  const depthB = mix(
    mix(0.9, 1.9, b),
    mix(RING_OPTICAL_DEPTH.b, RING_OPTICAL_DEPTH.denseB, b),
    referenceMix,
  );
  const depthA = mix(0.65, RING_OPTICAL_DEPTH.a, referenceMix);
  let depth = mix(depthC, depthB, smoothstep(cEdge - 0.01, cEdge + 0.015, u));
  depth = mix(depth, depthA, smoothstep(cassini + 0.02, cassini + 0.035, u)) * opacityScale;
  for (const region of p.regions) {
    depth = mix(depth, region.opticalDepth, radialRegion(r, region));
  }
  return depth * smoothstep(0, 0.02, u) * (1 - smoothstep(0.975, 1, u));
}

function radialRegion(r, { inner, outer, edge }) {
  if (edge === 0) return Number(r >= inner && r <= outer);
  return smoothstep(inner, inner + edge, r) * (1 - smoothstep(outer - edge, outer, r));
}

export function resonanceRadius(moonOrbitRadius, mode, direction = 1) {
  return moonOrbitRadius * ((mode - direction) / mode) ** (2 / 3);
}
function prepareResonance(definition, p) {
  const { mode, direction = 1, amplitude, dampingLength, phase = 0, moonOrbitRadius } = definition;
  const radius =
    moonOrbitRadius === undefined
      ? definition.radius
      : resonanceRadius(moonOrbitRadius, mode, direction);
  if (radius < p.innerRadius || radius > p.outerRadius) return null;
  if (
    !Number.isInteger(mode) ||
    mode < 2 ||
    ![1, -1].includes(direction) ||
    !(dampingLength > 0 && Number.isFinite(dampingLength)) ||
    !(amplitude >= 0 && amplitude <= 1) ||
    !Number.isFinite(radius) ||
    !Number.isFinite(phase)
  )
    throw new RangeError('Invalid density-wave resonance');
  const sigma = surfaceMassDensity(baseOpticalDepth(radius, p), p);
  if (sigma === 0) return null;
  const patternSpeed = (orbitalAngularVelocity(radius, p) * (mode - direction)) / mode;
  // Inner Lindblad resonances propagate outwards. Negative signed modes
  // represent outer Lindblad resonances and reverse the radial winding.
  const coefficient =
    (direction * 3 * (mode - direction) * p.planetMass) / (TAU * sigma * radius ** 4);
  return {
    radius,
    mode,
    direction,
    amplitude,
    dampingLength,
    phase,
    patternSpeed,
    coefficient,
    sigma,
  };
}

export function spiralDensityWave(r, theta, t, wave) {
  const x = wave.direction * (r - wave.radius);
  if (x < 0) return { factor: 1, amplitude: 0, phase: 0, wavelength: Infinity };
  const s = x / wave.dampingLength;
  const amplitude = wave.amplitude * s * Math.exp((1 - s ** 3) / 3);
  const k = wave.coefficient * x;
  const phase = wrapAngle(
    wave.direction * wave.mode * (theta - wrapAngle(wave.patternSpeed * t)) +
      0.5 * k * x +
      wave.phase,
  );
  return {
    factor: 1 + amplitude * Math.cos(phase),
    amplitude,
    phase,
    wavelength: k === 0 ? Infinity : TAU / Math.abs(k),
  };
}

export function bendingWave(r, theta, t, wave) {
  const x = wave.direction * (r - wave.radius);
  if (x < 0) return { height: 0, radialSlope: 0, angularSlope: 0 };
  const s = x / wave.dampingLength,
    decay = Math.exp(1 - s),
    envelope = s * decay;
  const k0 = TAU / wave.wavelength;
  const phase = wrapAngle(
    wave.mode * (theta - wrapAngle(wave.patternSpeed * t)) +
      x * (k0 + 0.5 * wave.chirp * x) +
      wave.phase,
  );
  const sin = Math.sin(phase),
    cos = Math.cos(phase);
  return {
    height: wave.amplitude * envelope * sin,
    radialSlope:
      wave.direction *
      wave.amplitude *
      (((decay * (1 - s)) / wave.dampingLength) * sin + envelope * cos * (k0 + wave.chirp * x)),
    angularSlope: wave.amplitude * envelope * wave.mode * cos,
  };
}

function moonletTangentialDistance(theta, t, moonlet) {
  const phase = wrapAngle(moonlet.angularVelocity * t);
  const meanAnomaly = wrapAngle(phase + moonlet.initialPhase - moonlet.periapsis);
  const longitude = phase + moonlet.initialPhase + 2 * moonlet.eccentricity * Math.sin(meanAnomaly);
  return moonlet.orbitRadius * wrapAngle(theta - longitude);
}

export function moonletRelativeCoordinates(r, theta, z, t, moonlet) {
  const x = r - moonlet.orbitRadius;
  return {
    x,
    y: moonletTangentialDistance(theta, t, moonlet),
    z,
    vRelative:
      moonlet.orbitRadius *
      moonlet.angularVelocity *
      Math.expm1(-1.5 * Math.log1p(x / moonlet.orbitRadius)),
  };
}

function moonletEncounter(y, edge) {
  const s = -edge.side * y;
  if (s <= 0 || s >= 64 * edge.wavelength) return null;
  const time = s / edge.speed;
  const longitude = edge.frequency * time;
  const envelope = Math.exp(-s / (8 * edge.wavelength));
  return { s, time, longitude, envelope };
}

export function moonletEdgeWave(theta, t, moonlet, side) {
  const edge = moonlet.edges[side < 0 ? 0 : 1];
  if (!edge) return { displacement: 0, wavelength: Infinity, downstream: 0 };
  const y = moonletTangentialDistance(theta, t, moonlet);
  const encounter = moonletEncounter(y, edge);
  return {
    displacement: encounter
      ? edge.amplitude * encounter.envelope * Math.sin(encounter.longitude)
      : 0,
    wavelength: edge.wavelength,
    downstream: -side * y,
  };
}

export function moonletVerticalWave(r, theta, t, moonlet) {
  const edge = moonlet.edges[r < moonlet.orbitRadius ? 0 : 1];
  if (!edge) return null;
  const x = r - edge.radius;
  if (Math.abs(x) > 4 * edge.verticalWidth) return null;
  const y = moonletTangentialDistance(theta, t, moonlet);
  const sample = moonletEncounter(y, edge);
  if (!sample) return null;
  const argument = wrapAngle(moonlet.angularVelocity * (t - sample.time) + moonlet.initialPhase);
  const z = moonlet.inclinationHeight * Math.sin(argument);
  const distance = Math.hypot(edge.impact, z);
  const radial = Math.exp(-0.5 * (x / edge.verticalWidth) ** 2);
  const amplitude = edge.amplitude * moonlet.verticalAmplification * radial * sample.envelope;
  const sin = Math.sin(sample.longitude);
  const cos = Math.cos(sample.longitude);
  const fraction = z / distance;
  const height = amplitude * fraction * sin;
  const fractionSlope =
    (-moonlet.inclinationHeight * moonlet.angularVelocity * Math.cos(argument) * edge.impact ** 2) /
    (edge.speed * distance ** 3);
  const tangentSlope =
    -edge.side *
    amplitude *
    (((fraction * edge.frequency) / edge.speed) * cos +
      (fractionSlope - fraction / (8 * edge.wavelength)) * sin);
  return {
    height,
    radialSlope: (-height * x) / edge.verticalWidth ** 2,
    angularSlope: tangentSlope * moonlet.orbitRadius,
  };
}

function peakNoise(seed, u, v) {
  const ix = Math.floor(u),
    iy = Math.floor(v);
  const x = smoothstep(0, 1, u - ix),
    y = smoothstep(0, 1, v - iy);
  return (
    2 *
      mix(
        mix(hash01(seed, ix, iy), hash01(seed, ix + 1, iy), x),
        mix(hash01(seed, ix, iy + 1), hash01(seed, ix + 1, iy + 1), x),
        y,
      ) -
    1
  );
}

export function verticalPeakField(r, theta, t, p) {
  let total = 0,
    height = 0;
  for (const moonlet of p.moonlets) {
    const peaks = moonlet.peaks;
    if (!peaks) continue;
    const edge = moonlet.edges[peaks.edge < 0 ? 0 : 1];
    const gap = p.gaps[moonlet.gapIndex];
    if (Math.abs(r - edge.radius) > 15_000 + (gap?.maxEdgeShift ?? 0)) continue;
    const y = moonletTangentialDistance(theta, t, moonlet);
    const s = -peaks.edge * y;
    if (s < 0 || s > peaks.arcLength) continue;
    const shifted = gap ? displacedRingGap(gap, theta, t, p) : null;
    const edgeRadius = shifted ? shifted.centre + (peaks.edge * shifted.width) / 2 : edge.radius;
    const radial = r - edgeRadius - peaks.edge * 2500;
    if (Math.abs(radial) > 12_500) continue;
    const arc =
      smoothstep(0, 8000, s) * (1 - smoothstep(peaks.arcLength - 8000, peaks.arcLength, s));
    const row = Math.floor(s / 8000);
    for (let i = Math.max(0, row - 1); i <= row + 1; i++) {
      const id = hashPair(peaks.seed, i);
      const u = s - 8000 * (i + mix(0.25, 0.75, hash01(id, 1)));
      const v = radial - mix(-2500, 2500, hash01(id, 2));
      const sigmaU = mix(1000, 10_000, hash01(id, 3)) / 2.35482;
      const sigmaV = mix(500, 5000, hash01(id, 4)) / 2.35482;
      const envelope = arc * Math.exp(-0.5 * ((u / sigmaU) ** 2 + (v / sigmaV) ** 2));
      if (envelope < 1e-5) continue;
      const fragmentation =
        1 + 0.25 * peakNoise(id, u / 500, v / 500) + 0.1 * peakNoise(id, u / 100, v / 100);
      const amplitude = 100 * (peaks.maxHeight / 100) ** hash01(id, 5);
      const sign = hash01(id, 6) < 0.5 ? -1 : 1;
      height += sign * Math.min(peaks.maxHeight, amplitude * fragmentation) * envelope;
      total += envelope;
    }
  }
  const peakHeight = height / Math.max(1, total);
  return {
    peakHeight,
    peakFraction: 0.35 * Math.min(total, 1),
    peakScaleHeight: Math.max(p.scaleHeight, 0.2 * Math.abs(peakHeight)),
  };
}

export function ringEdgeNaturalOscillation(theta, t, mode) {
  return (
    mode.amplitude * Math.cos(mode.mode * (theta - wrapAngle(mode.patternSpeed * t)) + mode.phase)
  );
}

export function displacedRingGap(gap, theta, t, p) {
  const moonlet = p.moonlets[gap.moonletIndex];
  if (!moonlet && !gap.modes.length) return gap;
  let inner = moonlet ? moonletEdgeWave(theta, t, moonlet, -1).displacement : 0;
  let outer = moonlet ? moonletEdgeWave(theta, t, moonlet, 1).displacement : 0;
  for (const mode of gap.modes) {
    const shift = ringEdgeNaturalOscillation(theta, t, mode);
    if (mode.edge < 0) inner += shift;
    else outer += shift;
  }
  inner = clamp(inner, -gap.maxEdgeShift, gap.maxEdgeShift);
  outer = clamp(outer, -gap.maxEdgeShift, gap.maxEdgeShift);
  return { ...gap, centre: gap.centre + 0.5 * (inner + outer), width: gap.width + outer - inner };
}

export function ringSurface(r, theta, t, p) {
  let height = 0,
    radialSlope = 0,
    angularSlope = 0;
  for (const wave of p.bendingWaves) {
    const sample = bendingWave(r, theta, t, wave);
    height += sample.height;
    radialSlope += sample.radialSlope;
    angularSlope += sample.angularSlope;
  }
  for (const moonlet of p.moonlets) {
    const wave = moonletVerticalWave(r, theta, t, moonlet);
    if (!wave) continue;
    height += wave.height;
    radialSlope += wave.radialSlope;
    angularSlope += wave.angularSlope;
  }
  const tangentSlope = r > 0 ? angularSlope / r : 0;
  const cos = Math.cos(theta),
    sin = Math.sin(theta);
  const inverse = 1 / Math.hypot(1, radialSlope, tangentSlope);
  // Three.js uses XZ as the ring plane and +Y as the normal. The returned
  // slopes also work with any orthonormal cylindrical basis.
  const normal = [
    (-radialSlope * cos + tangentSlope * sin) * inverse,
    inverse,
    (-radialSlope * sin - tangentSlope * cos) * inverse,
  ];
  return { height, normal, radialSlope, angularSlope };
}

export function gaussianDensity(offset, scaleHeight) {
  return Math.exp(-0.5 * (offset / scaleHeight) ** 2) / (Math.sqrt(TAU) * scaleHeight);
}

export function ringVerticalProfile(r, theta, t, p) {
  return { ...ringSurface(r, theta, t, p), ...verticalPeakField(r, theta, t, p) };
}

export function displacedRingParticleDistribution(r, theta, z, t, p) {
  const profile = ringVerticalProfile(r, theta, t, p);
  const h = z - profile.height;
  return (
    (1 - profile.peakFraction) * gaussianDensity(h, p.scaleHeight) +
    profile.peakFraction * gaussianDensity(h - profile.peakHeight, profile.peakScaleHeight)
  );
}

export const particleVerticalDistribution = displacedRingParticleDistribution;

export function sampleRingParticleVerticalOffset(particle, r, theta, t, p) {
  if (!p.hasPeaks) return particle.verticalOffset;
  const peak = verticalPeakField(r, theta, t, p);
  return hash01(particle.particleId, 73) < peak.peakFraction
    ? peak.peakHeight + (particle.verticalOffset * peak.peakScaleHeight) / p.scaleHeight
    : particle.verticalOffset;
}
export function sampleVerticalOffset(scaleHeight, u1, u2) {
  return scaleHeight * Math.sqrt(-2 * Math.log(Math.max(1e-12, u1))) * Math.cos(TAU * u2);
}

export const STRUCTURE_SHADOW_SAMPLES = Object.freeze({ low: 16, medium: 32, high: 64 });
export const STRUCTURE_SHADOW_REACH = 2_500_000;

function erf(x) {
  const u = 1 / (1 + 0.3275911 * Math.abs(x));
  return (
    Math.sign(x) *
    (1 -
      ((((1.061405429 * u - 1.453152027) * u + 1.421413741) * u - 0.284496736) * u + 0.254829592) *
        u *
        Math.exp(-x * x))
  );
}

export function gaussianColumn(from, to, scale, length) {
  const difference = to - from;
  return Math.abs(difference) < 0.01 * scale
    ? length * gaussianDensity(0.5 * (from + to), scale)
    : (length * Math.abs(erf(to / (Math.SQRT2 * scale)) - erf(from / (Math.SQRT2 * scale)))) /
        (2 * Math.abs(difference));
}

export function verticalStructureShadow(r, theta, z, t, starDirection, p) {
  const bound = p.waveHeight + p.peakExtent;
  if (bound < 1) return 1;
  const [sx, sy, sz] = starDirection;
  const radial = sx * Math.cos(theta) + sz * Math.sin(theta);
  const tangent = -sx * Math.sin(theta) + sz * Math.cos(theta);
  const reach = Math.min(
    STRUCTURE_SHADOW_REACH,
    (bound + Math.abs(z) + 4 * p.scaleHeight) / Math.max(1e-12, Math.abs(sy)),
  );
  const radialReach = reach * Math.abs(radial) + reach ** 2 / (2 * r);
  const nearWave =
    Math.abs(sy) <= p.bendSlopeBound &&
    p.bendingWaves.some((wave) => {
      const downstream = (r - wave.radius) * wave.direction;
      return downstream >= -radialReach && downstream <= radialReach + 13 * wave.dampingLength;
    });
  const nearMoonlet = p.moonlets.some((moonlet) => {
    if (!moonlet.edges.length) return false;
    const shift = p.gaps[moonlet.gapIndex]?.maxEdgeShift ?? 0;
    if (
      !moonlet.edges.some(
        (edge) =>
          Math.abs(r - edge.radius) <=
          radialReach + shift + Math.max(15_000, 4 * edge.verticalWidth),
      )
    )
      return false;
    const y = moonletTangentialDistance(theta, t, moonlet);
    const arc = Math.max(
      moonlet.peaks?.arcLength ?? 0,
      ...moonlet.edges.map((edge) => 64 * edge.wavelength),
    );
    return Math.abs(y) < arc + reach * Math.abs(tangent);
  });
  if (!nearWave && !nearMoonlet) return 1;
  // The local slab already accounts for the receiving material; start
  // beyond its nearby overburden and integrate the disturbed column only.
  const start = Math.min(250, (4 * p.scaleHeight) / Math.max(0.01, Math.abs(sy)));
  if (reach <= start) return 1;
  // A low sun can place the occluder hundreds of kilometres away. Spend
  // three quarters of the samples around the displaced peak corridor.
  let focus;
  if (p.hasPeaks && Math.abs(radial) > 0.1) {
    for (const moon of p.moonlets) {
      if (!moon.peaks) continue;
      const side = moon.peaks.edge;
      let distance = 0;
      for (let k = 0; k < 3; k++) {
        const a = theta + Math.atan2(tangent * distance, r + radial * distance);
        const gap = displacedRingGap(p.gaps[moon.gapIndex], a, t, p);
        const centre = gap.centre + side * (0.5 * gap.width + 2500);
        distance += (centre - Math.hypot(r + radial * distance, tangent * distance)) / radial;
        distance = clamp(distance, start, reach);
      }
      const half = 9000 / Math.abs(radial);
      if (reach - start <= 2 * half) continue;
      focus = [Math.max(start, distance - half), Math.min(reach, distance + half)];
      break;
    }
  }
  const sample = (distance) => {
    const r2 = Math.hypot(r + radial * distance, tangent * distance);
    const a2 = theta + Math.atan2(tangent * distance, r + radial * distance);
    const profile = ringVerticalProfile(r2, a2, t, p);
    const height = z + sy * distance - profile.height;
    return { ...profile, r: r2, theta: a2, peak: height - profile.peakHeight, z: height };
  };
  let opticalDepth = 0,
    last = start,
    before = sample(start);
  for (let i = 1; i <= p.shadowSamples && opticalDepth < 16; i++) {
    const f = i / p.shadowSamples;
    const distance = !focus
      ? mix(start, reach, f * f)
      : f < 0.125
        ? mix(start, focus[0], f * 8)
        : f > 0.875
          ? mix(focus[1], reach, f * 8 - 7)
          : mix(focus[0], focus[1], (f - 0.125) / 0.75);
    const current = sample(distance);
    const midpoint = sample(0.5 * (last + distance));
    // Count a second crossing or a return toward the layer. The optical
    // scattering term already accounts for the receiving slab itself.
    const returning = before.z * (current.z - before.z) < 0;
    if (returning || midpoint.peakFraction > 0) {
      let tau = baseOpticalDepth(midpoint.r, p);
      for (const gap of p.gaps) {
        const shifted = displacedRingGap(gap, midpoint.theta, t, p);
        tau *= radialGap(midpoint.r, shifted.centre, shifted.width, shifted.opacityReduction);
      }
      const length = distance - last;
      opticalDepth +=
        tau *
        ((returning
          ? (1 - midpoint.peakFraction) * gaussianColumn(before.z, current.z, p.scaleHeight, length)
          : 0) +
          midpoint.peakFraction *
            gaussianColumn(before.peak, current.peak, midpoint.peakScaleHeight, length));
    }
    last = distance;
    before = current;
  }
  return Math.exp(-opticalDepth);
}

export function opticalTransmission(opticalDepth, cosine) {
  return opticalDepth === 0 ? 1 : Math.exp(-opticalDepth / Math.abs(cosine));
}

export function normalizeRingMaterialProbabilities(weights) {
  const sum = weights.reduce((total, weight) => total + weight, 0);
  if (
    weights.length !== 7 ||
    !(sum > 0) ||
    weights.some((weight) => weight < 0 || !Number.isFinite(weight))
  ) {
    throw new RangeError('Ring material probabilities require seven finite nonnegative weights');
  }
  return weights.map((weight) => weight / sum);
}

// Sample a Poisson count by adding unit-rate exponential interarrival times.
// This has no underflow at large means (unlike multiplying uniform samples).
export function poissonCount(mean, random) {
  let count = 0,
    distance = -Math.log(random());
  while (distance < mean) {
    count++;
    distance -= Math.log(random());
  }
  return count;
}

// Rasterise a Poisson point process on a torus. Points outside four Gaussian
// standard deviations have negligible weight. R8 quantisation is shared by
// CPU lookups and GPU linear filtering, including across the periodic seam.
function rasterisePopulation(seed, size, resolution, density, shape) {
  const random = randomStream(seed),
    sums = new Float64Array(resolution ** 2),
    cell = size / resolution;
  const count = poissonCount(density * size ** 2, random);
  for (let j = 0; j < count; j++) {
    const x = random() * size,
      y = random() * size;
    const { sigmaU, sigmaV, pitch, fragmentation } = shape(random);
    const sin = Math.sin(pitch),
      cos = Math.cos(pitch);
    const rx = 4 * Math.hypot(sigmaU * sin, sigmaV * cos),
      ry = 4 * Math.hypot(sigmaU * cos, sigmaV * sin);
    for (let row = Math.floor((y - ry) / cell); row <= Math.ceil((y + ry) / cell); row++) {
      const dy = (row + 0.5) * cell - y,
        offset = (row & (resolution - 1)) * resolution;
      for (let col = Math.floor((x - rx) / cell); col <= Math.ceil((x + rx) / cell); col++) {
        const dx = (col + 0.5) * cell - x;
        const u = -dx * sin + dy * cos,
          v = dx * cos + dy * sin;
        const d2 = (u / sigmaU) ** 2 + (v / sigmaV) ** 2;
        if (d2 <= 16)
          sums[offset + (col & (resolution - 1))] += Math.exp(-0.5 * d2) * fragmentation(u);
      }
    }
  }
  const data = Uint8Array.from(sums, (sum) => Math.round(-Math.expm1(-sum) * 255));
  // Uniform regional quadrature at every texel centre (>= 65,536 positions).
  // For a periodic bilinear field this also integrates the interpolated map.
  const mean = data.reduce((sum, value) => sum + value, 0) / (255 * data.length);
  return { data, size, resolution, mean };
}

export function sampleCoverage(tile, x, y) {
  const { data, resolution } = tile;
  const px = fract(x) * resolution - 0.5,
    py = fract(y) * resolution - 0.5;
  const ix = Math.floor(px),
    iy = Math.floor(py),
    mask = resolution - 1;
  const row = (iy & mask) * resolution,
    next = ((iy + 1) & mask) * resolution;
  return (
    mix(
      mix(data[row + (ix & mask)], data[row + ((ix + 1) & mask)], px - ix),
      mix(data[next + (ix & mask)], data[next + ((ix + 1) & mask)], px - ix),
      py - iy,
    ) / 255
  );
}

export function wakeSpacing(r, opticalDepth, p) {
  const critical =
    (TAU ** 2 * p.gravitationalConstant * surfaceMassDensity(opticalDepth, p)) /
    orbitalAngularVelocity(r, p) ** 2;
  return clamp(p.wake.spacingMultiplier * critical, p.wake.minSpacing, p.wake.maxSpacing);
}

// A chart is a short annular strip with a periodic longitude. Adjacent wake
// charts are blended so accumulated changes to spacing do not stretch the
// pattern near the longitude seam. Each chart uses the local instability
// wavelength at its centre.
export function wakeChart(row, p) {
  const radius = clamp(p.innerRadius + row * p.wake.radialChartWidth, p.innerRadius, p.outerRadius);
  const size = p.wake.tileSpacings * wakeSpacing(radius, baseOpticalDepth(radius, p), p);
  const repeats = Math.max(1, Math.round((TAU * radius) / size));
  return { radius, size, repeats };
}

// Advect each strip at its centre's orbital rate. Differential rotation
// between strips remains, but cannot shear individual clumps indefinitely.
function clusterCoverage(r, theta, t, p, tile) {
  const position = (r - p.innerRadius) / p.wake.radialChartWidth,
    row = Math.floor(position);
  const coverage = (index) => {
    const chart = wakeChart(index, p);
    const turns = fract((theta - wrapAngle(orbitalAngularVelocity(chart.radius, p) * t)) / TAU);
    const phase = hash01(p.seed, index);
    if (tile === p.strawTile)
      return sampleCoverage(
        tile,
        (r - p.innerRadius) / p.straw.tileWidth,
        turns * p.strawRepeats + phase,
      );
    return sampleCoverage(tile, (r - chart.radius) / chart.size, turns * chart.repeats + phase);
  };
  return mix(coverage(row), coverage(row + 1), smoothstep(0, 1, position - row));
}

export function selfGravityWake(r, theta, t, opticalDepth, p) {
  const strength =
    p.wake.strength * smoothstep(p.wake.strengthStart, p.wake.strengthEnd, opticalDepth);
  if (!p.wakeTile || strength === 0) return 1;
  const w = clusterCoverage(r, theta, t, p, p.wakeTile);
  return (1 - strength + 4 * strength * w) / (1 - strength + 4 * strength * p.wakeTile.mean);
}

export function strawStructure(r, theta, t, coverage, p) {
  if (!p.strawTile || coverage <= 0) return 1;
  const aggregate = clusterCoverage(r, theta, t, p, p.strawTile);
  const amount = (p.straw.densityMultiplier - 1) * coverage;
  return (1 + amount * aggregate) / (1 + amount * p.strawTile.mean);
}

export function moonletPropeller(r, theta, t, moonlet) {
  const x = r - moonlet.orbitRadius;
  const hill = moonlet.hillRadius;
  if (Math.abs(x) > 10 * hill) return 1;
  const y = moonletTangentialDistance(theta, t, moonlet);
  const lobe = (sign) =>
    Math.exp(
      -0.5 * (((x - sign * 2 * hill) / hill) ** 2 + ((y + sign * 10 * hill) / (30 * hill)) ** 2),
    );
  return Math.max(0.05, 1 - 0.85 * Math.max(lobe(-1), lobe(1)));
}

export function waveStrawCoverage(wave) {
  return (
    smoothstep(0.3, 0.6, wave.amplitude) * smoothstep(0.15, 0.85, (1 - Math.cos(wave.phase)) / 2)
  );
}

export function ringOpticalDepth(r, theta, t, p) {
  const base = baseOpticalDepth(r, p);
  if (base === 0) return 0;
  let depth = base * mix(1, radialTrackDensity(r - p.innerRadius, p.seed), p.trackStrength);
  if (p.ringletsEnabled !== false) depth *= resolvedRinglets(r, p);
  for (const gap of p.gaps) {
    const boundary = displacedRingGap(gap, theta, t, p);
    depth *= radialGap(r, boundary.centre, boundary.width, gap.opacityReduction);
  }
  if (depth === 0) return 0;
  let coverage = 0;
  for (const wave of p.densityWaves) {
    const sample = spiralDensityWave(r, theta, t, wave);
    depth *= sample.factor;
    coverage = Math.max(coverage, waveStrawCoverage(sample));
  }
  for (const region of p.strawRegions)
    coverage = Math.max(coverage, region.coverage * radialRegion(r, region));
  depth *= selfGravityWake(r, theta, t, base, p) * strawStructure(r, theta, t, coverage, p);
  for (const moonlet of p.moonlets) depth *= moonletPropeller(r, theta, t, moonlet);
  return depth;
}

function checkRegionalBounds({ inner, outer, edge }) {
  return (
    Number.isFinite(inner) &&
    Number.isFinite(outer) &&
    inner < outer &&
    edge >= 0 &&
    edge <= (outer - inner) / 2
  );
}

function prepareMoonlet(definition, p, index) {
  const {
    orbitRadius,
    initialPhase = 0,
    radius = 100,
    density = 400,
    inclination = (0.0036 * Math.PI) / 180,
    eccentricity = definition.gapWidth > 0 ? 0.00003 : 0,
    periapsis = 0,
    verticalAmplification = 1,
  } = definition;
  if (!(orbitRadius >= p.innerRadius && orbitRadius <= p.outerRadius)) return null;
  const mass = definition.mass ?? ((TAU * 2) / 3) * radius ** 3 * density;
  if (
    ![mass, radius, density].every((value) => value > 0 && Number.isFinite(value)) ||
    ![initialPhase, inclination, periapsis, verticalAmplification, eccentricity].every(
      Number.isFinite,
    ) ||
    Math.abs(inclination) >= Math.PI / 2 ||
    verticalAmplification < 0 ||
    eccentricity < 0 ||
    eccentricity >= 0.05
  )
    throw new RangeError('Invalid embedded moonlet');
  const hillRadius = orbitRadius * Math.cbrt(mass / (3 * p.planetMass));
  const angularVelocity = orbitalAngularVelocity(orbitRadius, p);
  let gap = p.gaps.find(({ centre, width }) => Math.abs(orbitRadius - centre) < width / 2);
  if (!gap && definition.gapWidth > 0) {
    if (p.gaps.length === RING_STRUCTURE_LIMITS.gaps) throw new RangeError('Too many ring gaps');
    gap = { centre: orbitRadius, width: definition.gapWidth, opacityReduction: 1 };
    p.gaps.push(gap);
  }
  const gapWidth = gap?.width ?? definition.gapWidth ?? 0;
  if (!(gapWidth >= 0 && Number.isFinite(gapWidth)))
    throw new RangeError('Invalid moonlet gap width');
  const gapCentre = gap?.centre ?? orbitRadius;
  const edges =
    gapWidth > 0
      ? [-1, 1].map((side) => {
          const edgeRadius = gapCentre + (side * gapWidth) / 2;
          if (!(edgeRadius > 0)) throw new RangeError('Invalid moonlet gap boundary');
          const impact = Math.abs(edgeRadius - orbitRadius),
            frequency = orbitalAngularVelocity(edgeRadius, p);
          const speed = Math.max(
            0.01,
            Math.abs(
              orbitRadius *
                angularVelocity *
                Math.expm1(-1.5 * Math.log1p((edgeRadius - orbitRadius) / orbitRadius)),
            ),
          );
          // Inside 3 Hill radii use a softened, bounded response through the encounter.
          const close = 1 - smoothstep(2 * hillRadius, 3 * hillRadius, impact);
          const effectiveImpact = Math.hypot(impact, hillRadius * close);
          const impulse = (2 * p.gravitationalConstant * mass) / (effectiveImpact * speed);
          const amplitude = mix(
            impulse / frequency,
            Math.min(impulse / frequency, 2 * hillRadius),
            close,
          );
          return {
            side,
            radius: edgeRadius,
            impact,
            frequency,
            speed,
            amplitude,
            wavelength: (TAU * speed) / frequency,
            verticalWidth: clamp(0.18 * gapWidth, 1000, 10_000),
          };
        })
      : [];
  const peaks = definition.peaks && {
    arcLength: 20_000_000,
    edge: -1,
    maxHeight: 3500,
    ...definition.peaks,
    seed: hashPair(p.seed ^ 0x81152693, index),
  };
  if (
    peaks &&
    (!edges.length ||
      ![-1, 1].includes(peaks.edge) ||
      !Number.isFinite(peaks.arcLength) ||
      peaks.arcLength < 16_000 ||
      peaks.arcLength > Math.PI * orbitRadius ||
      !(peaks.maxHeight >= 100 && peaks.maxHeight <= 3500))
  )
    throw new RangeError('Invalid moonlet peak arc');
  return {
    orbitRadius,
    initialPhase,
    mass,
    radius,
    density,
    inclination,
    eccentricity,
    periapsis,
    gapWidth,
    gapCentre,
    gapIndex: p.gaps.indexOf(gap),
    hillRadius,
    angularVelocity,
    verticalAmplification,
    edges,
    peaks,
    inclinationHeight: orbitRadius * Math.sin(inclination),
  };
}

function prepareEdgeMode(mode, p) {
  const {
    gapCentre,
    edge,
    mode: lobes,
    amplitude,
    phase = 0,
    moonOrbitRadius,
    resonanceRadius,
  } = mode;
  const gapIndex = p.gaps.findIndex((gap) => gap.centre === gapCentre);
  if (
    gapIndex < 0 ||
    ![-1, 1].includes(edge) ||
    !Number.isInteger(lobes) ||
    lobes < 1 ||
    !(amplitude >= 0 && Number.isFinite(amplitude)) ||
    !Number.isFinite(phase)
  )
    throw new RangeError('Invalid ring edge oscillation');
  const patternSpeed =
    moonOrbitRadius !== undefined
      ? orbitalAngularVelocity(moonOrbitRadius, p)
      : resonanceRadius !== undefined && lobes > 1
        ? orbitalAngularVelocity(resonanceRadius, p) * (1 - 1 / lobes)
        : mode.patternSpeed;
  if (!Number.isFinite(patternSpeed)) throw new RangeError('Ring edge mode needs a pattern speed');
  return { gapIndex, edge, mode: lobes, amplitude, phase, patternSpeed };
}

/** Resolve physical parameters and derive the coupled size/density fields. */
export function createRingPhysicalParameters(options) {
  const { innerRadius, outerRadius } = options;
  if (!(innerRadius > 0 && outerRadius > innerRadius && Number.isFinite(outerRadius)))
    throw new RangeError('Invalid SI ring radii');
  const p = { ...RING_DEFAULTS, ...options, span: outerRadius - innerRadius };
  p.planetMass = options.planetMass ?? SATURN_GM / p.gravitationalConstant;
  p.mu = p.gravitationalConstant * p.planetMass;
  if (
    ![p.mu, p.scaleHeight, p.minParticleRadius, p.maxParticleRadius, p.particleDensity].every(
      (x) => x > 0 && Number.isFinite(x),
    ) ||
    p.maxParticleRadius <= p.minParticleRadius ||
    !Number.isFinite(p.sizeExponent) ||
    !(p.starDistance > 0 && p.starAngularRadius >= 0 && p.starAngularRadius < Math.PI / 2) ||
    ![p.trackStrength, p.albedo, p.roughness, ...p.iceColor].every((x) => x >= 0 && x <= 1) ||
    !Number.isInteger(p.seed) ||
    p.iceColor.length !== 3
  )
    throw new RangeError('Invalid ring material or gravity parameters');
  if (options.massReference) {
    const { opticalDepth, surfaceDensity } = options.massReference;
    if (!(opticalDepth > 0 && surfaceDensity > 0 && Number.isFinite(surfaceDensity)))
      throw new RangeError('Invalid ring surface-density reference');
    p.particleDensity *= surfaceDensity / surfaceMassDensity(opticalDepth, p);
  }
  p.profile = {
    cEdge: 0.24,
    cassini: 0.64,
    referenceMix: 0.25,
    opacityScale: 1,
    ...options.profile,
  };
  const { cEdge, cassini, opacityScale, referenceMix } = p.profile;
  if (!(
    cEdge > 0 &&
    cEdge < cassini &&
    cassini < 1 &&
    opacityScale >= 0 &&
    Number.isFinite(opacityScale) &&
    referenceMix >= 0 &&
    referenceMix <= 1
  ))
    throw new RangeError('Invalid radial ring profile');
  for (const [key, count] of Object.entries(RING_STRUCTURE_LIMITS)) {
    if ((options[key]?.length ?? 0) > count)
      throw new RangeError(`At most ${count} ring ${key} are supported`);
  }
  p.gaps = (
    options.gaps ?? [
      {
        centre: innerRadius + (cassini + 0.012) * p.span,
        width: 0.024 * p.span,
        opacityReduction: 0.995,
      },
      {
        centre: innerRadius + (0.915 + (cEdge - 0.24) * 0.2) * p.span,
        width: 0.006 * p.span,
        opacityReduction: 0.995,
      },
    ]
  ).map((gap) => ({ ...gap }));
  if (
    p.gaps.some(
      (gap) =>
        !Number.isFinite(gap.centre) ||
        !(gap.width > 0 && Number.isFinite(gap.width)) ||
        !(gap.opacityReduction >= 0 && gap.opacityReduction <= 1),
    )
  )
    throw new RangeError('Invalid ring gap');
  p.regions = (options.regions ?? []).map((region) => ({
    edge: 0,
    ...region,
    materialProbabilities:
      region.materialProbabilities &&
      normalizeRingMaterialProbabilities(region.materialProbabilities),
  }));
  p.strawRegions = (options.strawRegions ?? []).map((region) => ({ edge: 0, ...region }));
  if (
    p.regions.some(
      (region) =>
        !checkRegionalBounds(region) ||
        !(region.opticalDepth >= 0 && Number.isFinite(region.opticalDepth)),
    ) ||
    p.strawRegions.some(
      (region) => !checkRegionalBounds(region) || !(region.coverage >= 0 && region.coverage <= 1),
    )
  ) {
    throw new RangeError('Invalid radial ring region');
  }
  p.densityWaves = (options.densityWaves ?? [])
    .map((wave) => prepareResonance(wave, p))
    .filter(Boolean);
  p.bendingWaves = (options.bendingWaves ?? [])
    .map((wave) => {
      const configured = { ...BENDING_DEFAULTS, ...wave };
      const { radius, mode, direction, wavelength, dampingLength, amplitude, chirp, phase } =
        configured;
      if (
        !Number.isFinite(radius) ||
        !Number.isInteger(mode) ||
        mode < 1 ||
        ![1, -1].includes(direction) ||
        !(wavelength > 0 && dampingLength > 0 && amplitude >= 10 && amplitude <= 1000) ||
        !Number.isFinite(chirp) ||
        !Number.isFinite(phase)
      )
        throw new RangeError('Invalid bending wave');
      const patternSpeed =
        configured.moonOrbitRadius === undefined
          ? (orbitalAngularVelocity(radius, p) * (mode - direction)) / mode
          : orbitalAngularVelocity(configured.moonOrbitRadius, p);
      if (!Number.isFinite(patternSpeed))
        throw new RangeError('Invalid bending-wave pattern speed');
      return { ...configured, patternSpeed };
    })
    .filter((wave) => wave.radius >= innerRadius && wave.radius <= outerRadius);
  p.moonlets = (options.moonlets ?? [])
    .map((moonlet, i) => prepareMoonlet(moonlet, p, i))
    .filter(Boolean);
  p.edgeModes = (options.edgeModes ?? []).map((mode) => prepareEdgeMode(mode, p));
  p.gaps = p.gaps.map((gap, i, gaps) => {
    // Divide the clearance between neighbouring nominal boundaries so neither
    // edge can close the gap or cross into another authored gap.
    const clearance = Math.min(
      gap.centre - gap.width / 2 - innerRadius,
      outerRadius - (gap.centre + gap.width / 2),
      ...gaps.map((other, j) =>
        i === j ? Infinity : Math.abs(gap.centre - other.centre) - 0.5 * (gap.width + other.width),
      ),
    );
    return {
      ...gap,
      maxEdgeShift: Math.max(0, Math.min(0.24 * gap.width, 0.45 * clearance)),
      moonletIndex: p.moonlets.findIndex((moonlet) => moonlet.gapCentre === gap.centre),
      modes: p.edgeModes.filter((mode) => mode.gapIndex === i),
    };
  });
  p.wake = { ...WAKE_DEFAULTS, ...options.wake };
  p.straw = { ...STRAW_DEFAULTS, ...options.straw };
  if (!(
    p.wake.minSpacing > 0 &&
    p.wake.maxSpacing >= p.wake.minSpacing &&
    p.wake.radialChartWidth > 0 &&
    p.wake.tileSpacings > 0 &&
    p.wake.lengthInSpacings > 0 &&
    p.wake.widthInSpacings > 0 &&
    p.wake.strength >= 0 &&
    p.wake.strength < 1 &&
    p.wake.strengthStart < p.wake.strengthEnd &&
    p.straw.minLength > 0 &&
    p.straw.maxLength >= p.straw.minLength &&
    p.straw.minWidth > 0 &&
    p.straw.maxWidth >= p.straw.minWidth &&
    p.straw.tileWidth > 0 &&
    p.straw.fragmentationWavelength > 0 &&
    p.straw.centreDensity >= 0 &&
    p.straw.densityMultiplier >= 1 &&
    p.straw.length > 0 &&
    p.straw.width > 0 &&
    p.straw.fragmentationAmplitude >= 0 &&
    p.straw.fragmentationAmplitude <= 1
  ))
    throw new RangeError('Invalid ring cluster parameters');
  p.ringletChart = buildRingletChart(p.seed);
  p.bins = particleSizeBins(p);
  // Capacity protects the fixed-size shader uniform arrays. Default: 16 bins.
  if (p.bins.length > 32)
    throw new RangeError('At most eight decades of particle sizes are supported');
  // Bound |grad h| using max(s exp(1-s)) = 1 and max(s² exp(1-s)) = 4/e.
  // Steeper rays cannot cross the bending sheet a second time.
  p.bendSlopeBound = p.bendingWaves.reduce(
    (sum, wave) =>
      sum +
      wave.amplitude *
        (Math.E / wave.dampingLength +
          TAU / wave.wavelength +
          (4 / Math.E) * Math.abs(wave.chirp) * wave.dampingLength +
          wave.mode / p.innerRadius),
    0,
  );
  p.waveHeight = p.bendingWaves.reduce((sum, wave) => sum + wave.amplitude, 0);
  p.waveHeight += p.moonlets.reduce(
    (sum, moonlet) =>
      sum +
      Math.max(
        0,
        ...moonlet.edges.map(
          (edge) =>
            (edge.amplitude * moonlet.verticalAmplification * Math.abs(moonlet.inclinationHeight)) /
            Math.hypot(edge.impact, moonlet.inclinationHeight),
        ),
      ),
    0,
  );
  p.hasPeaks = p.moonlets.some((moonlet) => moonlet.peaks);
  p.peakExtent = Math.max(
    0,
    ...p.moonlets.map(({ peaks }) =>
      peaks ? peaks.maxHeight + 4 * Math.max(p.scaleHeight, 0.2 * peaks.maxHeight) : 0,
    ),
  );
  p.shadowSamples =
    STRUCTURE_SHADOW_SAMPLES[options.particleQuality] ?? STRUCTURE_SHADOW_SAMPLES.medium;
  p.halfThickness = p.waveHeight + p.maxParticleRadius + Math.max(p.peakExtent, 4 * p.scaleHeight);
  const maxBase = Math.max(
    mix(1.9, RING_OPTICAL_DEPTH.denseB, referenceMix) * opacityScale,
    ...p.regions.map((region) => region.opticalDepth),
  );
  p.wakeTile =
    options.wake !== false && maxBase > p.wake.strengthStart && p.wake.strength > 0
      ? rasterisePopulation(
          hashPair(p.seed, 830),
          p.wake.tileSpacings,
          512,
          1 / p.wake.lengthInSpacings,
          () => ({
            sigmaU: p.wake.lengthInSpacings / 2.35482,
            sigmaV: p.wake.widthInSpacings / 2.35482,
            pitch: p.wake.pitch,
            fragmentation: () => 1,
          }),
        )
      : null;
  p.strawRepeats = Math.max(
    1,
    Math.round((TAU * (innerRadius + outerRadius)) / (2 * p.straw.tileWidth)),
  );
  p.strawTile =
    options.straw !== false &&
    (p.densityWaves.some((wave) => wave.amplitude > 0.3) || p.strawRegions.length)
      ? rasterisePopulation(
          hashPair(p.seed, 941),
          p.straw.tileWidth,
          1024,
          p.straw.centreDensity,
          (random) => {
            const phase = TAU * random(),
              settings = p.straw;
            // Fixed log-space variation around the reference length and width;
            // endpoints remain the authored defaults when the scale is unchanged.
            const length =
              (sampleParticleRadius(settings.minLength, settings.maxLength, random(), 1) *
                settings.length) /
              STRAW_DEFAULTS.length;
            const width =
              (sampleParticleRadius(settings.minWidth, settings.maxWidth, random(), 1) *
                settings.width) /
              STRAW_DEFAULTS.width;
            return {
              sigmaU: length / Math.sqrt(8),
              sigmaV: width / Math.sqrt(8),
              pitch: settings.pitch,
              fragmentation: (u) =>
                1 -
                settings.fragmentationAmplitude +
                settings.fragmentationAmplitude *
                  Math.cos((TAU * u) / settings.fragmentationWavelength + phase) ** 2,
            };
          },
        )
      : null;
  p.maxBase = maxBase;
  return p;
}

// Conservative bound for thinning. All base-profile transitions are monotone
// over an interval, so bounding each mix by its endpoint ranges is sufficient.
export function chunkOpticalDepthBound(r1, r2, p) {
  const { cEdge, cassini, referenceMix, opacityScale } = p.profile;
  const lo = (r1 - p.innerRadius) / p.span,
    hi = (r2 - p.innerRadius) / p.span;
  const maxC = mix(mix(0.08, 0.28, smoothstep(0, cEdge, hi)), RING_OPTICAL_DEPTH.c, referenceMix);
  const b = smoothstep(cEdge, cassini, hi);
  const maxB = mix(
    mix(0.9, 1.9, b),
    mix(RING_OPTICAL_DEPTH.b, RING_OPTICAL_DEPTH.denseB, b),
    referenceMix,
  );
  const depthA = mix(0.65, RING_OPTICAL_DEPTH.a, referenceMix);
  let bound = mix(maxC, maxB, smoothstep(cEdge - 0.01, cEdge + 0.015, hi));
  const a = (u) => smoothstep(cassini + 0.02, cassini + 0.035, u);
  bound = Math.max(mix(bound, depthA, a(lo)), mix(bound, depthA, a(hi))) * opacityScale;
  for (const region of p.regions)
    if (r1 <= region.outer && r2 >= region.inner) bound = Math.max(bound, region.opticalDepth);
  let waveBound = 1,
    strawBound = 1;
  for (const wave of p.densityWaves) {
    const s = clamp(
      1,
      Math.min(wave.direction * (r1 - wave.radius), wave.direction * (r2 - wave.radius)) /
        wave.dampingLength,
      Math.max(wave.direction * (r1 - wave.radius), wave.direction * (r2 - wave.radius)) /
        wave.dampingLength,
    );
    if (s <= 0) continue;
    const amplitude = wave.amplitude * s * Math.exp((1 - s ** 3) / 3);
    waveBound *= 1 + amplitude;
    strawBound = Math.max(
      strawBound,
      1 + (p.straw.densityMultiplier - 1) * smoothstep(0.3, 0.6, amplitude),
    );
  }
  for (const region of p.strawRegions)
    if (r1 <= region.outer && r2 >= region.inner) {
      strawBound = Math.max(strawBound, 1 + (p.straw.densityMultiplier - 1) * region.coverage);
    }
  const strength = p.wake.strength * smoothstep(p.wake.strengthStart, p.wake.strengthEnd, bound);
  const wakeBound = p.wakeTile
    ? (1 + 3 * strength) / (1 - strength + 4 * strength * p.wakeTile.mean)
    : 1;
  return (
    (bound * (1 + RINGLET_LIMIT) * waveBound * wakeBound * (p.strawTile ? strawBound : 1)) /
    RING_TRACK_MEAN
  );
}

export function generateParticleCandidates(chunk, bin, p) {
  const { r1, r2, theta1, theta2, radialIndex, angularIndex } = chunk;
  const bound = chunkOpticalDepthBound(r1, r2, p);
  const deltaR2 = (r2 - r1) * (r2 + r1),
    angle = theta2 - theta1;
  const chunkId = hashPair(hashPair(hashPair(p.seed, radialIndex), angularIndex), bin.index);
  // Drawing Poisson(bound × number × area) and thinning each candidate gives
  // exactly Poisson(area × mean density) without numerical integration of τ.
  const count = poissonCount(
    0.5 * deltaR2 * angle * bound * bin.numberPerDepth,
    randomStream(chunkId),
  );
  const candidates = [];
  for (let i = 0; i < count; i++) {
    const particleId = hashPair(chunkId, i),
      random = randomStream(particleId);
    const r = Math.sqrt(r1 * r1 + random() * deltaR2),
      theta = theta1 + angle * random();
    const radius = sampleParticleRadius(bin.min, bin.max, random(), p.sizeExponent);
    const verticalOffset = sampleVerticalOffset(p.scaleHeight, random(), random());
    candidates.push({
      particleId,
      initialOrbitalPosition: { r, theta },
      radius,
      verticalOffset,
      rotation: [TAU * random(), TAU * random(), TAU * random()],
      angularVelocity: orbitalAngularVelocity(r, p),
      shapeSeed: hashPair(particleId, 17),
      materialSeed: hashPair(particleId, 23),
      mark: random() * bound,
    });
  }
  return candidates;
}

export function particleOrbitalAngle(particle, seconds) {
  return wrapAngle(
    particle.initialOrbitalPosition.theta + wrapAngle(particle.angularVelocity * seconds),
  );
}

export function ringParticlePosition(particle, seconds, p) {
  const { r } = particle.initialOrbitalPosition;
  const theta = particleOrbitalAngle(particle, seconds);
  return {
    r,
    theta,
    z:
      ringSurface(r, theta, seconds, p).height +
      sampleRingParticleVerticalOffset(particle, r, theta, seconds, p),
  };
}

export function generateParticlePopulation(chunk, bin, p, seconds = 0) {
  return generateParticleCandidates(chunk, bin, p).filter(
    (particle) =>
      particle.mark <
      ringOpticalDepth(
        particle.initialOrbitalPosition.r,
        particleOrbitalAngle(particle, seconds),
        seconds,
        p,
      ),
  );
}
