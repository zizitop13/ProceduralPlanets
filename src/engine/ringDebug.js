export const RING_DEBUG_VIEWS = Object.freeze({
  ring_final_composite: 0,
  ring_tau_physical: 1,
  ring_tau_resolved: 2,
  ring_tau_unresolved: 3,
  ring_optical_path_depth: 4,
  ring_transmission: 5,
  ring_scattered_light: 6,
  ring_specular: 7,
  ring_planetshine: 8,
  ring_colour_zone: 9,
  ring_shadow_on_planet: 10,
  planet_shadow_on_ring: 11,
  ring_wave_phase: 12,
  ring_wave_wavelength: 13,
  ring_wave_filter_weight: 14,
  particle_shape_family: 16,
  particle_material_family: 17,
  particle_surface_contamination: 18,
  particle_lod: 19,
});

export const RING_DEBUG_FEATURES = Object.freeze({
  ringlets: 1 << 0,
  densityWaves: 1 << 1,
  bendingWaves: 1 << 2,
  straw: 1 << 3,
  wakes: 1 << 4,
  ringShadow: 1 << 5,
  planetShadow: 1 << 6,
  transmission: 1 << 7,
  planetshine: 1 << 8,
  specular: 1 << 9,
  shape: 1 << 10,
  contamination: 1 << 11,
  rotation: 1 << 12,
  volumetricIce: 1 << 13,
});

export function ringFeatureMask(features = {}) {
  let mask = 0;
  for (const [feature, bit] of Object.entries(RING_DEBUG_FEATURES))
    if (features[feature] !== false) mask |= bit;
  return mask;
}

export const RING_DEBUG_GLSL = /* glsl */ `
uniform int uPRDebugView, uPRDebugFeatures;
${Object.entries(RING_DEBUG_FEATURES)
  .map(
    ([feature, bit]) =>
      `const int PR_${feature.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase()} = ${bit};`,
  )
  .join('\n')}
bool ringFeatureEnabled(int bit) { return (uPRDebugFeatures & bit) != 0; }
`;
