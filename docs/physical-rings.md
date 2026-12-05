# Physical gas-giant rings

The live renderer can use one SI ring model for the scattered light, shadows, optical transmission, and orbiting ice population. Run `npm run dev:web` and open [`/examples/ring-physics.html`](../examples/ring-physics.html) for a Saturn-scale preview. Its four camera placements show the same planet and ring band from orbit down to individual fragments.

## Configure a planet

```ts
planet.setRingDetail(116_464_000, 3.79312e16, {
  densityWaves: [
    { moonOrbitRadius: 134_000_000, mode: 4, amplitude: 0.4, dampingLength: 75_000, phase: 1.7 },
  ],
});
planet.setRingOrbitTime(simulationSeconds);
```

The first argument is the physical diameter in metres. The second is the standard gravitational parameter GM in m³/s². When the host supplies `planetMass`, the model derives GM from the configured mass and gravitational constant. If the host omits both, the library uses Saturn's reference GM for a standalone preview. The `setRingOrbitTime` clock drives Keplerian motion. Pass the optional second argument in radians when the host rotates the gas giant for appearance. The ring basis removes that visual rotation. The gas mesh tilt basis starts at `GAS_TILT_AZIMUTH`.

The authored `gasRingInner` and `gasRingOuter` ratios determine the SI boundaries. `gasRingOpacity` still scales the authored base profile. The existing C/B boundary, division and outer gap are retained, and `profile.referenceMix` controls how much the Saturn reference optical depths contribute to the existing profile. `regions` can set absolute optical depths for selected radial strips. Gaps use super-Gaussian full widths at half maximum. `RING_GAP_REFERENCES` supplies six optional widths and reductions for a caller to place. Pass `gaps: []` for a ring with no configured gaps.

`RingPhysicalOptions`, `RingPhysicalParameters` and `createRingPhysicalParameters` also support standalone SI calculations. `planet.ringPhysicalParameters` exposes the resolved model. The real-time renderer takes an immutable configuration snapshot when `setRingDetail` is called. Call it again to replace that configuration. Static export bakes a snapshot of the physical transmission into the annulus texture.

## Ring structures in the preview

The preview uses a Saturn-scale diameter and gravitational parameter. Its two synthetic satellites demonstrate the three default inner Lindblad resonance strengths. The synthetic embedded moonlet uses the default 100 m radius and 450 kg/m³ bulk density. For a real moon use `moonOrbitRadius`. A synthetic resonance can also be placed explicitly by supplying `radius`. A negative `direction` selects an outer Lindblad resonance with inward propagation.

The preview places two narrow optical-depth regions near the mode-4 and mode-6 waves and uses a procedural bending-wave position. Wave damping and amplitudes, ringlet harmonics, wake shape, and straw aggregate dimensions are configurable procedures.

## Rendering scales

- The JavaScript physics module uses cylindrical SI coordinates, a Gaussian centre distribution, a power-law particle-size distribution and seeded Poisson thinning in polar chunks. The renderer uses eye-relative offsets to keep metre-scale detail stable around a planet tens of thousands of kilometres across.
- The GLSL slab calculates transmission and scattered radiance on eight footprint samples. The original lighting calibration uses an effective incidence cosine of 0.03 for diffuse illumination at grazing angles. Radial and angular screen derivatives give the local projected wavelengths. Narrow gaps have additional quadrature over their clipped radial support. Wake and straw tiles are deterministic Poisson fields. Their regional mean is measured over at least 65,536 positions and their unresolved variation contributes to transmission separately from the mean.
- Wake spacing is derived from the instability wavelength and the surface mass density implied by the particle-size distribution. Strips sample that spacing at their centres and blend between charts. Adjacent wake charts preserve longitude continuity, and the fields advect with the Keplerian angular velocity and its differential shear.
- The continuous layer fades from 3 km to 100 m along the view ray. The renderer draws distant resolved particles as spots in a single batch and switches to instanced meshes around a projected diameter of 24 pixels. Meshes use eight reusable shapes with 80 or 320 triangles each. Each narrow radial row of rendered particles moves at its midpoint's Keplerian rate, so neighboring rows shear and chunk queries stay bounded after long time jumps.
- Faint sprites represent unresolved dust out to 10 km. Cleared radial lanes shape the slab and both particle populations. The slab averages those lanes once the camera is too far away to resolve them.

Run `npm test -- test/ring-field.test.js` for the renderer-independent calculations. The preview is used for screenshots.
