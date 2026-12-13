// ============================================================================
// procedural-planets — public API.
//
//   Planet          a procedural terrestrial planet, gas giant or star
//                   (THREE.Object3D: add it to your scene, move it around)
//   PlanetRenderer  draws the Planets of a scene with your WebGLRenderer,
//                   composited over (and depth-tested against) your frame
//   PlanetViewer    a self-contained canvas + camera + controls viewer
//   bakePlanet      a static, cheap THREE.Group with baked textures
//   PlanetPass      EffectComposer pass wrapping PlanetRenderer
//   PlanetWeather   planet.weather: regional, timed storms / hurricanes /
//                   rain / clear skies and lightning
// ============================================================================

export {
  Planet, PLANET_TYPES, findPreset, listPresets, validateParams, normalizeParam, resolvePlanetParams,
} from '../engine/Planet.js';
export { PlanetRenderer } from '../engine/PlanetRenderer.js';
export {
  PlanetWeather, WEATHER_TYPES, MAX_WEATHER_SYSTEMS, latLonToDirection, directionToLatLon, normalizeWeatherSystem,
} from '../engine/weather.js';
export { PlanetViewer } from '../engine/PlanetViewer.js';
export { bakePlanet } from '../engine/PlanetBaker.js';
export { PlanetPass } from './PlanetPass.js';
export {
  DEFAULT_PARAMS, PLANET_PRESETS, GAS_PRESETS, STAR_PRESETS,
  GAS_DEFAULTS, STAR_DEFAULTS, migrateParams,
} from '../engine/presets.js';
export { GAS_TILT_AZIMUTH } from '../engine/gas.js';
export { DEFAULT_STAR_BODY } from '../engine/star.js';
export { PARAM_DOCS } from './paramDocs.js';
export * from '../engine/graph/index.js';
export { RING_DEBUG_FEATURES, RING_DEBUG_VIEWS } from '../engine/ringDebug.js';

export {
  RING_DEFAULTS, RING_OPTICAL_DEPTH, RING_GAP_REFERENCES, RING_DENSITY_WAVE_DEFAULTS,
  createRingPhysicalParameters, ringCoordinates, resonanceRadius,
  projectedSize, detailWeight, radialRinglets, radialGap, orbitalAngularVelocity, orbitalSpeed,
  orbitalPeriod, orbitalShear, baseOpticalDepth, ringOpticalDepth, opticalTransmission, ringSurface,
  particleSizeDistribution, particleNumber, surfaceMassDensity, particleVerticalDistribution,
  ringParticlePosition, generateParticlePopulation, particleLOD,
  moonletRelativeCoordinates, moonletEdgeWave, moonletVerticalWave, verticalPeakField,
  ringEdgeNaturalOscillation, displacedRingGap, displacedRingParticleDistribution, verticalStructureShadow,
} from '../engine/ringPhysics.js';

export const VERSION = '0.5.1';
