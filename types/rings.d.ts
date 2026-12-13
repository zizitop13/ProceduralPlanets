/** Physics and configuration use metres, seconds, radians and kilograms. */
export interface RingGap {
  centre: number;
  width: number;
  opacityReduction: number;
}
export interface RingRegion {
  inner: number;
  outer: number;
  edge?: number;
  opticalDepth: number;
  /** Relative weights for frosted, neutral, ivory, beige, grey, dusty and cold ice. */
  materialProbabilities?: readonly number[];
}
export interface RingStrawRegion {
  inner: number;
  outer: number;
  edge?: number;
  coverage: number;
}
export interface RingDensityWave {
  /** Azimuthal mode m ≥ 2. Positive direction means an inner Lindblad resonance. */
  mode: number;
  direction?: 1 | -1;
  amplitude: number;
  dampingLength: number;
  phase?: number;
  /** Use a physical satellite orbit or set an explicit synthetic radius. */
  moonOrbitRadius?: number;
  radius?: number;
}
export interface RingBendingWave {
  radius: number;
  mode?: number;
  wavelength?: number;
  chirp?: number;
  amplitude?: number;
  dampingLength?: number;
  direction?: 1 | -1;
  phase?: number;
  moonOrbitRadius?: number;
}
export interface RingMoonlet {
  orbitRadius: number;
  initialPhase?: number;
  mass?: number;
  radius?: number;
  density?: number;
  /** Radians relative to the ring plane. */
  inclination?: number;
  eccentricity?: number;
  /** Longitude of periapsis in radians. */
  periapsis?: number;
  gapWidth?: number;
  verticalAmplification?: number;
  peaks?: false | { arcLength?: number; edge?: -1 | 1; maxHeight?: number };
}
export interface RingEdgeMode {
  /** Centre of the configured gap whose edge oscillates. */
  gapCentre: number;
  edge: -1 | 1;
  mode: number;
  amplitude: number;
  phase?: number;
  moonOrbitRadius?: number;
  resonanceRadius?: number;
  /** Required for free one-lobed modes without a non-Keplerian potential, in radians/s. */
  patternSpeed?: number;
}
export interface ResolvedRingEdgeMode {
  gapIndex: number;
  edge: -1 | 1;
  mode: number;
  amplitude: number;
  phase: number;
  patternSpeed: number;
}
export interface ResolvedRingGap extends RingGap {
  maxEdgeShift: number;
  moonletIndex: number;
  modes: readonly ResolvedRingEdgeMode[];
}
export interface RingProfile {
  cEdge: number;
  cassini: number;
  referenceMix: number;
  opacityScale: number;
}
export interface RingWakeSettings {
  pitch: number;
  spacingMultiplier: number;
  minSpacing: number;
  maxSpacing: number;
  lengthInSpacings: number;
  widthInSpacings: number;
  strength: number;
  strengthStart: number;
  strengthEnd: number;
  radialChartWidth: number;
  tileSpacings: number;
}
export interface RingStrawSettings {
  length: number;
  width: number;
  minLength: number;
  maxLength: number;
  minWidth: number;
  maxWidth: number;
  pitch: number;
  centreDensity: number;
  densityMultiplier: number;
  fragmentationWavelength: number;
  fragmentationAmplitude: number;
  tileWidth: number;
}
export interface RingPhysicalOptions {
  innerRadius: number;
  outerRadius: number;
  gravitationalConstant?: number;
  planetMass?: number;
  scaleHeight?: number;
  /** Relative contrast of the local, cleared 1.8 km lanes. */
  trackStrength?: number;
  /** Number of reusable shape variants (16, 32, or 64 respectively). Defaults to medium. */
  particleQuality?: 'low' | 'medium' | 'high';
  minParticleRadius?: number;
  maxParticleRadius?: number;
  sizeExponent?: number;
  particleDensity?: number;
  albedo?: number;
  roughness?: number;
  iceColor?: readonly [number, number, number];
  /** Apparent stellar half angle in radians, for the ring penumbra. */
  starAngularRadius?: number;
  /** Distance to the star in metres when known. */
  starDistance?: number;
  seed?: number;
  /** Solve for an effective bulk density at this optical-depth reference. */
  massReference?: { opticalDepth: number; surfaceDensity: number };
  profile?: Partial<RingProfile>;
  gaps?: readonly RingGap[];
  regions?: readonly RingRegion[];
  densityWaves?: readonly RingDensityWave[];
  bendingWaves?: readonly RingBendingWave[];
  moonlets?: readonly RingMoonlet[];
  edgeModes?: readonly RingEdgeMode[];
  strawRegions?: readonly RingStrawRegion[];
  wake?: false | Partial<RingWakeSettings>;
  straw?: false | Partial<RingStrawSettings>;
}
export type PlanetRingPhysicalOptions = Omit<RingPhysicalOptions, 'innerRadius' | 'outerRadius'>;
export interface RingCoverageTile {
  data: Uint8Array;
  resolution: number;
  mean: number;
  size: number;
}
export interface RingSizeBin {
  index: number;
  min: number;
  max: number;
  numberPerDepth: number;
  opticalFraction: number;
}
export interface ResolvedRingDensityWave {
  radius: number;
  mode: number;
  direction: 1 | -1;
  amplitude: number;
  dampingLength: number;
  phase: number;
  patternSpeed: number;
  coefficient: number;
  sigma: number;
}
export interface ResolvedRingMoonlet {
  orbitRadius: number;
  initialPhase: number;
  mass: number;
  hillRadius: number;
  angularVelocity: number;
  radius: number;
  density: number;
  inclination: number;
  eccentricity: number;
  periapsis: number;
  gapWidth: number;
  gapCentre: number;
  gapIndex: number;
  inclinationHeight: number;
  verticalAmplification: number;
  peaks?: false | { arcLength: number; edge: -1 | 1; maxHeight: number; seed: number };
  edges: readonly {
    side: -1 | 1;
    radius: number;
    impact: number;
    speed: number;
    frequency: number;
    amplitude: number;
    wavelength: number;
    verticalWidth: number;
  }[];
}
export interface RingPhysicalParameters extends Required<
  Pick<
    RingPhysicalOptions,
    | 'innerRadius'
    | 'outerRadius'
    | 'gravitationalConstant'
    | 'planetMass'
    | 'scaleHeight'
    | 'minParticleRadius'
    | 'maxParticleRadius'
    | 'sizeExponent'
    | 'particleDensity'
    | 'albedo'
    | 'roughness'
    | 'iceColor'
    | 'seed'
    | 'trackStrength'
    | 'particleQuality'
    | 'starAngularRadius'
    | 'starDistance'
  >
> {
  readonly mu: number;
  readonly span: number;
  readonly halfThickness: number;
  readonly waveHeight: number;
  readonly hasPeaks: boolean;
  readonly peakExtent: number;
  readonly ringletChart: Float32Array;
  readonly bendSlopeBound: number;
  readonly shadowSamples: number;
  readonly maxBase: number;
  readonly profile: RingProfile;
  readonly gaps: readonly ResolvedRingGap[];
  readonly regions: readonly (RingRegion & { edge: number })[];
  readonly densityWaves: readonly ResolvedRingDensityWave[];
  readonly bendingWaves: readonly (Required<Omit<RingBendingWave, 'moonOrbitRadius'>> & {
    patternSpeed: number;
  })[];
  readonly moonlets: readonly ResolvedRingMoonlet[];
  readonly edgeModes: readonly ResolvedRingEdgeMode[];
  readonly strawRegions: readonly Required<RingStrawRegion>[];
  readonly wake: RingWakeSettings;
  readonly straw: RingStrawSettings;
  readonly wakeTile: RingCoverageTile | null;
  readonly strawTile: RingCoverageTile | null;
  readonly strawRepeats: number;
  readonly bins: readonly RingSizeBin[];
}
export interface RingParticleChunk {
  r1: number;
  r2: number;
  theta1: number;
  theta2: number;
  radialIndex: number;
  angularIndex: number;
}
export interface RingParticle {
  particleId: number;
  initialOrbitalPosition: { r: number; theta: number };
  radius: number;
  verticalOffset: number;
  rotation: [number, number, number];
  angularVelocity: number;
  shapeSeed: number;
  materialSeed: number;
}
export type RingVector = readonly [number, number, number];
export const RING_DEFAULTS: Readonly<
  Pick<
    RingPhysicalParameters,
    | 'gravitationalConstant'
    | 'scaleHeight'
    | 'minParticleRadius'
    | 'maxParticleRadius'
    | 'sizeExponent'
    | 'particleDensity'
    | 'albedo'
    | 'roughness'
    | 'iceColor'
    | 'seed'
    | 'trackStrength'
    | 'particleQuality'
    | 'starAngularRadius'
    | 'starDistance'
  >
>;
export const RING_GAP_REFERENCES: Readonly<
  Record<
    'division' | 'encke' | 'keeler' | 'embedded' | 'ringlet' | 'fine',
    Readonly<Pick<RingGap, 'width' | 'opacityReduction'>>
  >
>;
export const RING_OPTICAL_DEPTH: Readonly<{
  gap: number;
  c: number;
  a: number;
  b: number;
  denseB: number;
}>;
export const RING_DENSITY_WAVE_DEFAULTS: readonly Readonly<
  Required<Pick<RingDensityWave, 'mode' | 'amplitude' | 'dampingLength' | 'phase'>>
>[];
export function resonanceRadius(moonOrbitRadius: number, mode: number, direction?: 1 | -1): number;
export function createRingPhysicalParameters(options: RingPhysicalOptions): RingPhysicalParameters;
export function ringCoordinates(
  position: RingVector,
  centre: RingVector,
  normal: RingVector,
  basisU: RingVector,
  basisV: RingVector,
  inner: number,
  outer: number,
): { r: number; theta: number; z: number; u: number };
export function projectedSize(
  length: number,
  depth: number,
  camera: { viewportWidthPx: number; horizontalFov: number },
): number;
export function detailWeight(pixels: number): number;
export function radialRinglets(
  r: number,
  innerRadius: number,
  seed: number,
  weight?: (wavelength: number, level: number) => number,
): number;
export function radialGap(
  r: number,
  centre: number,
  width: number,
  opacityReduction: number,
): number;
export function orbitalAngularVelocity(r: number, p: Pick<RingPhysicalParameters, 'mu'>): number;
export function orbitalSpeed(r: number, p: Pick<RingPhysicalParameters, 'mu'>): number;
export function orbitalPeriod(r: number, p: Pick<RingPhysicalParameters, 'mu'>): number;
export function orbitalShear(r: number, p: Pick<RingPhysicalParameters, 'mu'>): number;
export function baseOpticalDepth(r: number, p: RingPhysicalParameters): number;
export function ringOpticalDepth(
  r: number,
  theta: number,
  t: number,
  p: RingPhysicalParameters,
): number;
export function particleSizeDistribution(
  radius: number,
  opticalDepth: number,
  p: RingPhysicalParameters,
): number;
export function particleNumber(
  a1: number,
  a2: number,
  opticalDepth: number,
  p: RingPhysicalParameters,
): number;
export function surfaceMassDensity(opticalDepth: number, p: RingPhysicalParameters): number;
export function opticalTransmission(opticalDepth: number, cosine: number): number;
export function particleVerticalDistribution(
  r: number,
  theta: number,
  z: number,
  t: number,
  p: RingPhysicalParameters,
): number;
export function ringSurface(
  r: number,
  theta: number,
  t: number,
  p: RingPhysicalParameters,
): {
  height: number;
  normal: RingVector;
  radialSlope: number;
  angularSlope: number;
};
export function moonletRelativeCoordinates(
  r: number,
  theta: number,
  z: number,
  t: number,
  moonlet: ResolvedRingMoonlet,
): { x: number; y: number; z: number; vRelative: number };
export function moonletEdgeWave(
  theta: number,
  t: number,
  moonlet: ResolvedRingMoonlet,
  side: -1 | 1,
): { displacement: number; wavelength: number; downstream: number };
export function moonletVerticalWave(
  r: number,
  theta: number,
  t: number,
  moonlet: ResolvedRingMoonlet,
): { height: number; radialSlope: number; angularSlope: number } | null;
export function verticalPeakField(
  r: number,
  theta: number,
  t: number,
  p: RingPhysicalParameters,
): { peakHeight: number; peakFraction: number; peakScaleHeight: number };
export function ringEdgeNaturalOscillation(
  theta: number,
  t: number,
  mode: ResolvedRingEdgeMode,
): number;
export function displacedRingGap(
  gap: ResolvedRingGap,
  theta: number,
  t: number,
  p: RingPhysicalParameters,
): ResolvedRingGap;
export const displacedRingParticleDistribution: typeof particleVerticalDistribution;
export function verticalStructureShadow(
  r: number,
  theta: number,
  z: number,
  t: number,
  starDirection: RingVector,
  p: RingPhysicalParameters,
): number;
export function ringParticlePosition(
  particle: RingParticle,
  t: number,
  p: RingPhysicalParameters,
): { r: number; theta: number; z: number };
export function generateParticlePopulation(
  chunk: RingParticleChunk,
  bin: RingSizeBin,
  p: RingPhysicalParameters,
  seconds?: number,
): RingParticle[];
export function particleLOD(diameterPx: number): number[];
