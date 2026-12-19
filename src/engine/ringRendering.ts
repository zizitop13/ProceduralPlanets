import {
  DataTexture,
  DataUtils,
  HalfFloatType,
  LinearFilter,
  Matrix3,
  Matrix4,
  Quaternion,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
} from 'three';
import type { Camera, Texture } from 'three';
import type { RingDebugFeatures } from '../../types/index.js';
import type { RingPhysicalOptions, RingPhysicalParameters } from '../../types/rings.js';
import {
  createRingPhysicalParameters,
  fract,
  moonletRelativeCoordinates,
  orbitalAngularVelocity,
  RING_DEFAULTS,
  RINGLET_LEVELS,
  RINGLET_ROW_WIDTH,
  RINGLET_ROWS,
  RINGLET_WAVELENGTH,
  RING_STRUCTURE_LIMITS,
  RING_TRACK_SPACING,
  SATURN_GM,
  smoothstep,
  surfaceMassDensity,
  TAU,
  UINT_RANGE,
  wrapAngle,
} from './ringPhysics.js';
import { RING_ICE_RANGE, ringDistance } from './ringField.js';
import { gnoise } from './PlanetHeightSampler.js';
import { ringFeatureMask, RING_DEBUG_VIEWS } from './ringDebug.js';
import { meanRingReflectance, prepareRingColourAnchor } from './ringMaterial.js';

const vectors = (length: number) => Array.from({ length }, () => new Vector4());
const uniform = <T>(value: T) => ({ value });

function coverageTexture(tile: RingPhysicalParameters['wakeTile']) {
  const size = tile?.resolution ?? 1;
  const texture = new DataTexture(
    tile?.data ?? new Uint8Array(1),
    size,
    size,
    RedFormat,
    UnsignedByteType,
  );
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Stratified quantiles preserve both the average and the contrast used to
// integrate unresolved clusters in transmission space. Bilinear lookups
// use multiple deterministic subtexel phases to include their smoothing.
function coverageSamples(tile: RingPhysicalParameters['wakeTile']) {
  if (!tile) return new Float32Array(8);
  const histogram = new Uint32Array(256);
  const mask = tile.resolution - 1;
  for (let y = 0; y < tile.resolution; y++) {
    for (let x = 0; x < tile.resolution; x++) {
      const a = tile.data[y * tile.resolution + x];
      const b = tile.data[y * tile.resolution + ((x + 1) & mask)];
      const c = tile.data[((y + 1) & mask) * tile.resolution + x];
      const d = tile.data[((y + 1) & mask) * tile.resolution + ((x + 1) & mask)];
      histogram[Math.round((9 * a + 3 * b + 3 * c + d) / 16)]++;
      histogram[Math.round((a + 3 * b + 3 * c + 9 * d) / 16)]++;
    }
  }
  const result = new Float32Array(8);
  const stratum = (2 * tile.data.length) / 8;
  let index = 0,
    used = 0;
  for (let value = 0; value < histogram.length; value++) {
    let repeat = histogram[value];
    while (repeat > 0) {
      const take = Math.min(repeat, stratum - used);
      result[index] += ((value / 255) * take) / stratum;
      used += take;
      repeat -= take;
      if (used === stratum) {
        index++;
        used = 0;
      }
    }
  }
  return result;
}

export class PhysicalRing {
  readonly model: RingPhysicalParameters;
  renderModel: RingPhysicalParameters & { ringletsEnabled?: boolean };
  debugView = 0;
  debugFeatures: RingDebugFeatures = {};
  readonly eye = new Vector3();
  readonly basis = new Quaternion();
  private readonly axis = new Vector3(0, 1, 0);
  private readonly rotation = new Quaternion();
  private readonly localRotation = new Quaternion();
  private readonly worldBasis = new Matrix4();
  private readonly wakeMap: Texture;
  private readonly strawMap: Texture;
  readonly uniforms;

  constructor(
    diameter: number,
    mu: number,
    innerRatio: number,
    outerRatio: number,
    opacity: number,
    seedOffset: number,
    options: Partial<RingPhysicalOptions>,
  ) {
    const radius = diameter / 2;
    const seed = Math.fround(seedOffset * 0.037);
    const cEdge = 0.24 + gnoise(seed, 1.3, 0) * 0.08;
    const cassini = 0.64 + gnoise(seed, 4.7, 0) * 0.05;
    const gravitationalConstant =
      options.gravitationalConstant ?? RING_DEFAULTS.gravitationalConstant;
    const model = createRingPhysicalParameters({
      ...options,
      innerRadius: radius * innerRatio,
      outerRadius: radius * outerRatio,
      planetMass: options.planetMass ?? (mu || SATURN_GM) / gravitationalConstant,
      profile: { cEdge, cassini, opacityScale: opacity, ...options.profile },
    }) as RingPhysicalParameters;
    this.model = model;
    this.renderModel = model;
    const ringlets = new DataTexture(
      Uint16Array.from(model.ringletChart, DataUtils.toHalfFloat),
      RINGLET_ROW_WIDTH,
      RINGLET_ROWS,
      RedFormat,
      HalfFloatType,
    );
    ringlets.wrapS = RepeatWrapping;
    ringlets.minFilter = ringlets.magFilter = LinearFilter;
    ringlets.needsUpdate = true;
    this.wakeMap = coverageTexture(model.wakeTile);
    this.strawMap = coverageTexture(model.strawTile);
    this.uniforms = {
      uPRDebugView: uniform(0),
      uPRDebugFeatures: uniform(ringFeatureMask()),
      uPRScale: uniform(new Vector4(0, 0, 0, model.span)),
      uPREye: uniform(new Vector4(0, 0, model.scaleHeight, model.halfThickness)),
      uPRProfile: uniform(
        new Vector4(
          model.profile.cEdge,
          model.profile.cassini,
          model.profile.referenceMix,
          model.profile.opacityScale,
        ),
      ),
      uPRMaterial: uniform(new Vector4(...model.iceColor, model.albedo)),
      uPRTime: uniform(new Vector4(0, 0, model.roughness, surfaceMassDensity(1, model))),
      uPRSeed: uniform(model.seed >>> 0),
      uPRCoTurn: uniform(0),
      uPRRingToWorld: uniform(new Matrix3()),
      uPRProj: uniform(new Matrix4()),
      uPRInvProj: uniform(new Matrix4()),
      uPRFocalPx: uniform(0),
      uPRNear: uniform(0),
      uPRFocus: uniform(new Vector4(0, 0, 0, 1)),
      uPRStellarDisc: uniform(new Vector2(model.starAngularRadius, model.starDistance)),
      uPRBendSlopeBound: uniform(model.bendSlopeBound),
      uPRTrackStrength: uniform(model.trackStrength),
      uPRColourCells: uniform(new Vector3()),
      uPRColourPhase: uniform(new Vector3()),
      uPRRegionReflectance: uniform(
        Array.from({ length: RING_STRUCTURE_LIMITS.regions }, (_, i) =>
          new Vector3().fromArray(
            model.regions[i]?.materialProbabilities
              ? meanRingReflectance(model.regions[i].materialProbabilities)
              : [-1, -1, -1],
          ),
        ),
      ),
      uPRRingletChart: uniform(ringlets),
      uPRRingletCycles: uniform(new Float32Array(RINGLET_LEVELS)),
      uPRTrackAnchor: uniform(new Vector2()),
      uPRGapCount: uniform(model.gaps.length),
      uPRRegionCount: uniform(model.regions.length),
      uPRWaveCount: uniform(model.densityWaves.length),
      uPRBendCount: uniform(model.bendingWaves.length),
      uPRMoonCount: uniform(model.moonlets.length),
      uPRStrawCount: uniform(model.strawRegions.length),
      uPRGap: uniform(Array.from({ length: RING_STRUCTURE_LIMITS.gaps }, () => new Vector3())),
      uPRGapDynamics: uniform(
        Array.from({ length: RING_STRUCTURE_LIMITS.gaps }, () => new Vector2()),
      ),
      uPRRegion: uniform(vectors(RING_STRUCTURE_LIMITS.regions)),
      uPRWave: uniform(vectors(RING_STRUCTURE_LIMITS.densityWaves)),
      uPRWavePhase: uniform(vectors(RING_STRUCTURE_LIMITS.densityWaves)),
      uPRBend: uniform(vectors(RING_STRUCTURE_LIMITS.bendingWaves)),
      uPRBendPhase: uniform(vectors(RING_STRUCTURE_LIMITS.bendingWaves)),
      uPRMoon: uniform(Array.from({ length: RING_STRUCTURE_LIMITS.moonlets }, () => new Vector3())),
      uPRMoonOrbit: uniform(vectors(RING_STRUCTURE_LIMITS.moonlets)),
      uPRMoonInner: uniform(vectors(RING_STRUCTURE_LIMITS.moonlets)),
      uPRMoonOuter: uniform(vectors(RING_STRUCTURE_LIMITS.moonlets)),
      uPRMoonMeta: uniform(vectors(RING_STRUCTURE_LIMITS.moonlets)),
      uPRMoonPeakSeed: uniform(new Uint32Array(RING_STRUCTURE_LIMITS.moonlets)),
      uPRMoonPeakHeight: uniform(new Float32Array(RING_STRUCTURE_LIMITS.moonlets)),
      uPREdgeModeCount: uniform(model.edgeModes.length),
      uPREdgeMode: uniform(vectors(RING_STRUCTURE_LIMITS.edgeModes)),
      uPREdgePhase: uniform(new Float32Array(RING_STRUCTURE_LIMITS.edgeModes)),
      uPRHasPeaks: uniform(Number(model.hasPeaks)),
      uPRWaveHeight: uniform(model.waveHeight),
      uPRPeakExtent: uniform(model.peakExtent),
      uPRStructureSamples: uniform(model.shadowSamples),
      uPRVolumeSamples: uniform(model.shadowSamples / 2),
      uPRStellarSamples: uniform(model.shadowSamples / 4),
      uPRStrawRegion: uniform(vectors(RING_STRUCTURE_LIMITS.strawRegions)),
      uPRBinCount: uniform(model.bins.length),
      uPRBins: uniform(vectors(32)),
      uPRSizeExponent: uniform(model.sizeExponent),
      uPRWakeMap: uniform(this.wakeMap),
      uPRStrawMap: uniform(this.strawMap),
      uPRWake: uniform(
        new Vector4(
          model.wakeTile?.mean ?? -1,
          model.wake.strength,
          model.wake.strengthStart,
          model.wake.strengthEnd,
        ),
      ),
      uPRWakeSpacing: uniform(
        new Vector4(
          model.wake.minSpacing,
          model.wake.maxSpacing,
          model.wake.spacingMultiplier * TAU ** 2 * model.gravitationalConstant,
          model.wake.tileSpacings,
        ),
      ),
      uPRWakeChart: uniform(new Vector2(0, model.wake.radialChartWidth)),
      uPRWakeRow: uniform(0),
      uPRIceAnchor: uniform(
        new Vector2(0, Math.max(1, Math.round(TAU * (model.innerRadius + model.outerRadius) / (2 * 8192)))),
      ),
      uPRWakeWidth: uniform(model.wake.widthInSpacings),
      uPRStraw: uniform(
        new Vector3(
          model.strawTile?.mean ?? -1,
          model.straw.densityMultiplier - 1,
          model.strawRepeats,
        ),
      ),
      uPRStrawStart: uniform(0),
      uPRStrawSize: uniform(model.straw.tileWidth),
      uPRStrawWidth: uniform(model.straw.width),
      uPRWakeSamples: uniform(coverageSamples(model.wakeTile)),
      uPRStrawSamples: uniform(coverageSamples(model.strawTile)),
    };
    for (const bin of model.bins)
      this.uniforms.uPRBins.value[bin.index].set(bin.min, bin.max, bin.opticalFraction, 0);
  }

  // The planet pipeline shares one noise bake between clouds and ring ice.
  // Start it on approach, and finish immediately for a close camera jump.
  get iceNoiseLayers() {
    if (this.debugFeatures.volumetricIce === false) return 0;
    const { innerRadius, outerRadius, halfThickness } = this.model;
    const distance = ringDistance(this.eye, innerRadius, outerRadius) - halfThickness;
    if (distance > 2 * RING_ICE_RANGE) return 0;
    return distance > RING_ICE_RANGE ? 8 : Infinity;
  }

  setDebug(view: keyof typeof RING_DEBUG_VIEWS, features: RingDebugFeatures) {
    const model = this.model,
      u = this.uniforms;
    const mask = ringFeatureMask(features);
    this.debugView = RING_DEBUG_VIEWS[view] ?? 0;
    this.debugFeatures = features;
    u.uPRDebugView.value = this.debugView;
    u.uPRDebugFeatures.value = mask;
    u.uPRWaveCount.value = features.densityWaves === false ? 0 : model.densityWaves.length;
    u.uPRBendCount.value = features.bendingWaves === false ? 0 : model.bendingWaves.length;
    u.uPRWake.value.x = features.wakes === false ? -1 : (model.wakeTile?.mean ?? -1);
    u.uPRStraw.value.x = features.straw === false ? -1 : (model.strawTile?.mean ?? -1);
    this.renderModel =
      mask === ringFeatureMask()
        ? model
        : {
            ...model,
            ringletsEnabled: features.ringlets !== false,
            densityWaves: features.densityWaves === false ? [] : model.densityWaves,
            bendingWaves: features.bendingWaves === false ? [] : model.bendingWaves,
            wakeTile: features.wakes === false ? null : model.wakeTile,
            strawTile: features.straw === false ? null : model.strawTile,
          };
  }

  prepare(
    eye: Vector3,
    tilt: Quaternion,
    camera: Camera,
    metresPerUnit: number,
    seconds: number,
    focalPixels: number,
    nearDistanceMeters: number,
    bodySpin = 0,
    focusViewMeters?: Vector3,
  ) {
    const u = this.uniforms,
      p = this.model;
    // Remove the host's decorative axial rotation from the ring frame.
    // Particles and structures move inside that frame by their own equations.
    this.basis.copy(tilt).multiply(this.localRotation.setFromAxisAngle(this.axis, -bodySpin));
    this.eye
      .copy(eye)
      .applyQuaternion(this.rotation.copy(this.basis).invert())
      .multiplyScalar(metresPerUnit);
    const radius = Math.max(1, Math.hypot(this.eye.x, this.eye.z));
    const theta = Math.atan2(this.eye.z, this.eye.x),
      radialOffset = radius - p.innerRadius;
    const omega = orbitalAngularVelocity(radius, p);
    // Ring plane coordinates retain double precision until distances are
    // measured relative to this anchor. The anchor changes no physics.
    this.localRotation.setFromAxisAngle(this.axis, -theta);
    this.rotation.copy(this.basis).multiply(this.localRotation);
    u.uPRRingToWorld.value.setFromMatrix4(
      this.worldBasis.makeRotationFromQuaternion(this.rotation),
    );
    u.uPRScale.value.set(metresPerUnit, radius, radialOffset, p.span);
    prepareRingColourAnchor(radialOffset, u.uPRColourCells.value, u.uPRColourPhase.value);
    u.uPREye.value.x = p.outerRadius - radius;
    u.uPREye.value.y = this.eye.y;
    u.uPRTime.value.x = seconds;
    u.uPRTime.value.y = omega;
    u.uPRCoTurn.value =
      Math.floor(fract((theta - wrapAngle(omega * seconds)) / TAU) * UINT_RANGE) >>> 0;
    u.uPRProj.value.copy(camera.projectionMatrix);
    u.uPRInvProj.value.copy(camera.projectionMatrixInverse);
    u.uPRFocalPx.value = focalPixels;
    u.uPRNear.value = nearDistanceMeters;
    u.uPRFocus.value.w = 1;
    if (focusViewMeters) {
      const distance = focusViewMeters.length();
      const haze = 0.08 * smoothstep(1000, 2000, distance);
      const coverage = haze + (1 - haze) * smoothstep(2000, 3000, distance);
      u.uPRFocus.value.set(focusViewMeters.x, focusViewMeters.y, focusViewMeters.z, coverage);
    }
    for (let i = 0; i < RINGLET_LEVELS; i++)
      u.uPRRingletCycles.value[i] = fract(radialOffset / (RINGLET_WAVELENGTH * 2 ** -i));
    const track = Math.floor(radialOffset / RING_TRACK_SPACING);
    u.uPRTrackAnchor.value.set(track, radialOffset - track * RING_TRACK_SPACING);
    const chart = radialOffset / p.wake.radialChartWidth;
    u.uPRWakeChart.value.x = (chart - Math.floor(chart)) * p.wake.radialChartWidth;
    u.uPRWakeRow.value = Math.floor(chart);
    u.uPRIceAnchor.value.x = fract(radialOffset / 8192);
    u.uPRStrawStart.value = fract(radialOffset / p.straw.tileWidth);
    p.gaps.forEach((gap, i) => {
      u.uPRGap.value[i].set(gap.centre - radius, gap.width, gap.opacityReduction);
      u.uPRGapDynamics.value[i].set(gap.moonletIndex, gap.maxEdgeShift);
    });
    p.regions.forEach((region, i) =>
      u.uPRRegion.value[i].set(
        region.inner - radius,
        region.outer - radius,
        region.edge,
        region.opticalDepth,
      ),
    );
    p.strawRegions.forEach((region, i) =>
      u.uPRStrawRegion.value[i].set(
        region.inner - radius,
        region.outer - radius,
        region.edge,
        region.coverage,
      ),
    );
    p.densityWaves.forEach((wave, i) => {
      const signedMode = wave.direction * wave.mode;
      const anchor = Math.max(
        0,
        Math.min(9 * wave.dampingLength, wave.direction * (radius - wave.radius)),
      );
      const offset = wave.radius - radius + wave.direction * anchor;
      const phase =
        signedMode * (theta - wrapAngle(wave.patternSpeed * seconds)) +
        wave.phase +
        0.5 * wave.coefficient * anchor ** 2;
      u.uPRWave.value[i].set(offset, signedMode, wave.direction, wave.amplitude);
      u.uPRWavePhase.value[i].set(wave.coefficient, wave.dampingLength, wrapAngle(phase), anchor);
    });
    p.bendingWaves.forEach((wave, i) => {
      u.uPRBend.value[i].set(wave.radius - radius, wave.mode, wave.direction, wave.amplitude);
      u.uPRBendPhase.value[i].set(
        TAU / wave.wavelength,
        wave.chirp,
        wrapAngle(wave.mode * (theta - wrapAngle(wave.patternSpeed * seconds)) + wave.phase),
        wave.dampingLength,
      );
    });
    p.moonlets.forEach((moon, i) => {
      const { y } = moonletRelativeCoordinates(moon.orbitRadius, theta, 0, seconds, moon);
      u.uPRMoon.value[i].set(moon.orbitRadius - radius, moon.hillRadius, y / moon.orbitRadius);
      u.uPRMoonOrbit.value[i].set(
        wrapAngle(moon.angularVelocity * seconds + moon.initialPhase),
        moon.inclinationHeight,
        moon.angularVelocity,
        moon.verticalAmplification,
      );
      const [inner, outer] = moon.edges;
      if (inner && outer) {
        u.uPRMoonInner.value[i].set(
          inner.radius - radius,
          inner.speed,
          inner.frequency,
          inner.amplitude,
        );
        u.uPRMoonOuter.value[i].set(
          outer.radius - radius,
          outer.speed,
          outer.frequency,
          outer.amplitude,
        );
      }
      const peaks = moon.peaks || undefined;
      u.uPRMoonMeta.value[i].set(
        inner?.verticalWidth ?? 0,
        peaks?.arcLength ?? 0,
        peaks?.edge ?? 0,
        moon.gapIndex,
      );
      u.uPRMoonPeakSeed.value[i] = peaks?.seed ?? 0;
      u.uPRMoonPeakHeight.value[i] = peaks?.maxHeight ?? 0;
    });
    p.edgeModes.forEach((mode, i) => {
      u.uPREdgeMode.value[i].set(mode.gapIndex, mode.edge, mode.mode, mode.amplitude);
      u.uPREdgePhase.value[i] = wrapAngle(
        mode.mode * (theta - wrapAngle(mode.patternSpeed * seconds)) + mode.phase,
      );
    });
  }

  dispose() {
    this.uniforms.uPRRingletChart.value.dispose();
    this.wakeMap.dispose();
    this.strawMap.dispose();
  }
}
