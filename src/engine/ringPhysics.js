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
  iceColor: Object.freeze([0.9, 0.92, 0.94]),
  seed: 42055,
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
  lengthInSpacings: 6,
  widthInSpacings: 0.25,
  strength: 0.85,
  strengthStart: 0.2,
  strengthEnd: 0.8,
  radialChartWidth: 4000,
  tileSpacings: WAKE_TILE_SPACINGS,
});
export const STRAW_DEFAULTS = Object.freeze({
  length: 1500,
  width: 150,
  minLength: 500,
  maxLength: 5000,
  minWidth: 75,
  maxWidth: 300,
  pitch: (12 * Math.PI) / 180,
  centreDensity: 1e-6,
  densityMultiplier: 5,
  fragmentationWavelength: 100,
  fragmentationAmplitude: 0.4,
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

export function radialGap(r, centre, width, opacityReduction) {
  return 1 - opacityReduction * Math.exp(-Math.LN2 * ((2 * (r - centre)) / width) ** 4);
}

// Keep metre-scale separations in the same radial frame as the wide gaps.
// Normalizing the tracks preserves the average opacity once they blur together.
export function radialTrackDensity(offset, seed) {
  const cell = Math.floor(offset / RING_TRACK_SPACING);
  const centre = RING_TRACK_SPACING * mix(0.28, 0.72, hash01(seed ^ 0x7f4a7c15, cell));
  const distance = Math.abs(offset - cell * RING_TRACK_SPACING - centre);
  return smoothstep(
    RING_TRACK_CLEAR_HALF_WIDTH, RING_TRACK_CLEAR_HALF_WIDTH + RING_TRACK_EDGE, distance,
  ) / RING_TRACK_MEAN;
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

export function particleVerticalDistribution(r, theta, z, t, p) {
  const h = z - ringSurface(r, theta, t, p).height;
  return Math.exp(-0.5 * (h / p.scaleHeight) ** 2) / (Math.sqrt(TAU) * p.scaleHeight);
}
export function sampleVerticalOffset(scaleHeight, u1, u2) {
  return scaleHeight * Math.sqrt(-2 * Math.log(Math.max(1e-12, u1))) * Math.cos(TAU * u2);
}

export function opticalTransmission(opticalDepth, cosine) {
  return opticalDepth === 0 ? 1 : Math.exp(-opticalDepth / Math.abs(cosine));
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
// wavelength at its centre. Both charts shear at the particle's actual Ω(r).
export function wakeChart(row, p) {
  const radius = clamp(p.innerRadius + row * p.wake.radialChartWidth, p.innerRadius, p.outerRadius);
  const size = p.wake.tileSpacings * wakeSpacing(radius, baseOpticalDepth(radius, p), p);
  const repeats = Math.max(1, Math.round((TAU * radius) / size));
  return { radius, size, repeats };
}

export function selfGravityWake(r, theta, t, opticalDepth, p) {
  const strength =
    p.wake.strength * smoothstep(p.wake.strengthStart, p.wake.strengthEnd, opticalDepth);
  if (!p.wakeTile || strength === 0) return 1;
  const position = (r - p.innerRadius) / p.wake.radialChartWidth,
    row = Math.floor(position);
  const turns = fract((theta - wrapAngle(orbitalAngularVelocity(r, p) * t)) / TAU);
  const coverage = (index) => {
    const chart = wakeChart(index, p);
    return sampleCoverage(
      p.wakeTile,
      (r - chart.radius) / chart.size,
      turns * chart.repeats + 0.5 * (index & 1),
    );
  };
  const w = mix(coverage(row), coverage(row + 1), smoothstep(0, 1, position - row));
  return (1 - strength + 4 * strength * w) / (1 - strength + 4 * strength * p.wakeTile.mean);
}

export function strawStructure(r, theta, t, coverage, p) {
  if (!p.strawTile || coverage <= 0) return 1;
  const turns = fract((theta - wrapAngle(orbitalAngularVelocity(r, p) * t)) / TAU);
  const aggregate = sampleCoverage(
    p.strawTile,
    (r - p.innerRadius) / p.straw.tileWidth,
    turns * p.strawRepeats,
  );
  const amount = (p.straw.densityMultiplier - 1) * coverage;
  return (1 + amount * aggregate) / (1 + amount * p.strawTile.mean);
}

export function moonletPropeller(r, theta, t, moonlet) {
  const x = r - moonlet.orbitRadius;
  const y =
    moonlet.orbitRadius *
    wrapAngle(theta - moonlet.initialPhase - wrapAngle(moonlet.angularVelocity * t));
  const hill = moonlet.hillRadius;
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
  let depth = base * radialTrackDensity(r - p.innerRadius, p.seed)
    * radialRinglets(r, p.innerRadius, p.seed);
  for (const gap of p.gaps) depth *= radialGap(r, gap.centre, gap.width, gap.opacityReduction);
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
    ![p.albedo, p.roughness, ...p.iceColor].every((x) => x >= 0 && x <= 1) ||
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
  p.regions = (options.regions ?? []).map((region) => ({ edge: 0, ...region }));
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
    .map((moonlet) => {
      const { orbitRadius, initialPhase = 0, radius = 100, density = 450 } = moonlet;
      if (!(orbitRadius >= innerRadius && orbitRadius <= outerRadius)) return null;
      const mass = moonlet.mass ?? ((4 * Math.PI) / 3) * radius ** 3 * density;
      if (!(mass > 0 && Number.isFinite(mass) && Number.isFinite(initialPhase)))
        throw new RangeError('Invalid embedded moonlet');
      return {
        orbitRadius,
        initialPhase,
        mass,
        hillRadius: orbitRadius * Math.cbrt(mass / (3 * p.planetMass)),
        angularVelocity: orbitalAngularVelocity(orbitRadius, p),
      };
    })
    .filter(Boolean);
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
  p.bins = particleSizeBins(p);
  // Capacity protects the fixed-size shader uniform arrays. Default: 16 bins.
  if (p.bins.length > 32)
    throw new RangeError('At most eight decades of particle sizes are supported');
  p.halfThickness =
    4 * p.scaleHeight +
    p.maxParticleRadius +
    p.bendingWaves.reduce((sum, wave) => sum + wave.amplitude, 0);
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
  return bound * (1 + RINGLET_LIMIT) * waveBound * wakeBound * (p.strawTile ? strawBound : 1) / RING_TRACK_MEAN;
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
  return { r, theta, z: ringSurface(r, theta, seconds, p).height + particle.verticalOffset };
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
