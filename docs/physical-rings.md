# Physical gas-giant rings

The live renderer shares one SI ring model across scattered light, shadows, transmission and orbiting ice. Run `npm run dev:web` and open [`/examples/ring-physics.html`](../examples/ring-physics.html) for the Saturn-scale preview. The orbit, wave, particle and ice views share a ring model. **Moonlet waves** and **Dense edge peaks** switch to dedicated fixtures. Open **Ring diagnostics** to isolate a lighting term or structure, or to change the stellar elevation and simulation time.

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

The preview uses a Saturn-scale diameter and gravitational parameter. Its two synthetic satellites demonstrate the three default inner Lindblad resonance strengths. The synthetic embedded moonlet uses the default 100 m radius and 400 kg/m³ bulk density. For a real moon use `moonOrbitRadius`. A synthetic resonance can also be placed explicitly by supplying `radius`. A negative `direction` selects an outer Lindblad resonance with inward propagation.

The preview places two narrow optical-depth regions near the mode-4 and mode-6 waves and uses a procedural bending-wave position. Wave damping and amplitudes, ringlet harmonics, wake shape, and straw aggregate dimensions are configurable procedures.

The moonlet fixture uses an 8 km diameter body in a 42 km gap and a 0.0036° inclination. Gravity and local shear set the relative flow direction on either side of the orbit. A damped forcing envelope sets the rendered wave amplitude. Inclined passages lift the particle distribution into the observed 500–1,500 m range. [Cassini Wavy Shadows](https://science.nasa.gov/resource/wavy-shadows/).

The dense-edge fixture seeds peaks in a 20,000 km disturbed arc. The procedural peak distribution uses 100–3,500 m amplitudes and a mean spacing of 8 km. Cassini measured peaks about 2,500 m tall in the photographed part of Saturn's B ring. The four reference edge modes have amplitudes of 75, 20, 20 and 12 km. The satellite sets the forced mode's pattern speed. Resonance radii set the two free multi-lobed speeds, and an explicit apsidal precession rate sets the eccentric mode. [Cassini Tallest Peaks](https://science.nasa.gov/resource/the-tallest-peaks/).

Both fixtures place particles in an orbiting vertical density field. Shifting a normalized Gaussian vertically preserves its integrated density. A stellar ray through elevated material reduces the light reaching neighboring particles and the unresolved ring. The length of a peak's shadow increases with height and decreases with stellar elevation, with the flat-plane approximation `L = height / tan(elevation)`. The fixtures use analytic, damped waves and seeded profiles in place of a collisional simulation.

## Physical inputs and approximations

- Beer–Lambert transmission is `T = exp(-tauPath)`. For an infinite, homogeneous sheet `tauPath = tauVertical / abs(cosine)`. At grazing angles a bounded ring volume limits the path. Compositing uses premultiplied scattered light and the remaining transmission.
- The reference optical depths and ring widths are drawn from Saturn measurements and illustrative values derived from them. The modeled bands use 0.1 for the C region, 0.5 for the A region, and 2–4.6 in dense B regions. Ring temperatures, grain chemistry and individual collision histories are outside the model. [NASA Saturnian Rings Fact Sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html).
- The radial palette, fragment proportions, contamination, clump dimensions and spin periods are procedural parameters. Footprint filtering preserves thin and unresolved density features as optical transmission and scattered light. Cassini provided visual references for wave troughs and wake structure, regional textures, and transmission against a bright planet. [Moon Waves and Moon Wakes](https://science.nasa.gov/resource/moon-waves-and-moon-wakes/), [Texture Belts](https://science.nasa.gov/photojournal/texture-belts/), [Translucent Rings](https://science.nasa.gov/photojournal/translucent-rings/).

## Rendering scales

- The JavaScript physics module uses cylindrical SI coordinates, a Gaussian centre distribution, a power-law particle-size distribution and seeded Poisson thinning in polar chunks. The renderer uses eye-relative offsets to keep metre-scale detail stable around a planet tens of thousands of kilometres across.
- The GLSL slab calculates transmission and scattered radiance on eight footprint samples. The original lighting calibration uses an effective incidence cosine of 0.03 for diffuse illumination at grazing angles. Radial and angular screen derivatives give the local projected wavelengths. Narrow gaps have additional quadrature over their clipped radial support. Wake and straw tiles are deterministic Poisson fields. Their regional mean is measured over at least 65,536 positions and their unresolved variation contributes to transmission separately from the mean.
- Wake spacing is derived from the instability wavelength and the surface mass density implied by the particle-size distribution. Strips sample that spacing at their centres and blend between charts. Wakes and straw rotate at each strip’s central Keplerian rate so adjacent strips shear without stretching individual clumps. Both fields fade into the optical samples as a pixel grows from half a structure width to a full width.
- The explicit population uses projected size in pixels. The detail tiers start at 0.5, 2, 8, 30 and 100 px. The renderer uses instanced fragment meshes and a batched silhouette for smaller resolved fragments. Shapes keep their seed and spin through the transition. Low, medium and high quality use 16, 32 and 64 reusable shape variants. Each narrow radial row moves at its midpoint's Keplerian rate so neighboring rows shear and chunk queries stay bounded after long time jumps.
- Within 500 km, the view ray starts sampling the planet cloud shape and erosion volumes in the co-rotating wake charts. The effect reaches full weight at 200 km. The thin layer uses four height samples. Grazing views and moonlet peaks use the existing bounded volume march, with separate illumination for ice raised above the slab. The cloud detail changes the appearance of unresolved ice only. The physical density, gravity and planet shadow use the same mean column as before.
- Faint sprites represent unresolved dust out to 10 km. An additional sample resolves grains within 300 m. Foreground ice attenuates particle surfaces using the local Gaussian column and the transmission and light in the ring buffer. Cleared radial lanes shape the slab and both particle populations. The slab averages those lanes once the camera is too far away to resolve them.

## Numerical model

### Optical path and illumination

All orbital lengths are metres, times are seconds and angles are radians. The disc normal is +Y. Camera depth uses the host projection. The shader works in an eye-relative radial and tangential frame with double-precision phase anchors from [ringRendering.ts](../src/engine/ringRendering.ts).

- A ray is clipped against the outer cylinder, the inner hole, the vertical bounds, the camera near plane and the planet or star distance. Up to two intervals contribute. For a local layer with height coordinate `h(s) = h0 + m s`, its column over `[a,b]` is `abs(Φ(h(b)/H) − Φ(h(a)/H)) / abs(m)`. Here Φ is the standard normal CDF. A nearly horizontal step uses its midpoint density. This integration still resolves a 6 m sheet inside kilometre-high bounds.
- The slant path is the sum of vertical depth times local columns. At depth 16 integration stops, leaving a maximum background fraction of approximately `1.13 × 10⁻⁷`. The finite-volume CPU reference doubles its initial 16 samples until the depth changes by less than 0.0001 or it reaches 64. The shader chooses the initial, doubled or quadrupled sample count at spans of 96 and 384 scale heights, capped at 64. The ordinary slab uses an analytic column unless grazing, split, inside or looking through a peak.
- On the gas surface only the direct stellar irradiance receives the ring shadow. The finite stellar disc uses deterministic golden-angle samples with radius proportional to the square root of the sample quantile. The reverse shadow uses a circular stellar segment behind the planet's apparent limb. This approximates the planet's limb by a line over the small stellar disc.
- The ring emits premultiplied linear scattered, reflected and planet-lit radiance. Destination RGB is multiplied by transmission. The atmosphere attenuates the gas before foreground ring blending, and the ring attenuates background in-scatter. The limb no longer attenuates the foreground ice. The phase function mixes normalized Henyey–Greenstein lobes at 0.55 and −0.35 with weights 0.75 and 0.25. Albedo 0.85, ice Fresnel reflectance 0.018 and default roughness 0.65 are rendering assumptions.
- The size distribution is `n(a) = C a⁻³` from 1 mm to 10 m in radius, with `C = τ / (π ln(aMax/aMin))`. Every bin contributes the integral of its cross section. The expected resolved fraction includes screen coverage and distance to the chunk budget boundary. The remainder stays in the optical integral. The ship approach suppresses diffuse sheet brightness locally while retaining background extinction.

### Phase and edge disturbances

For a density wave, `x` measures downstream radial distance, `s = x / L`, and the contrast envelope is `A s exp((1 − s³)/3)`. The phase is the signed azimuthal mode times the angle relative to the pattern plus `k' x² / 2` and an initial phase. The local shear and surface density determine the wave number gradient. The derivative of the unwrapped phase gives wavelength in pixels. The two smooth ramps span 2–4 pixels and π/2–π radians per pixel. Eight fixed phase strata preserve variance in unresolved transmission. The highest-frequency radial ringlet has a wavelength of about 0.954 m. When all 21 octaves are resolved, four 2,048-sample periodic rows evaluate the same sum with linear interpolation.

The local moonlet response uses `Ω(r) = sqrt(GM/r³)`, `v = a[Ω(r) − Ω(a)]`, and `λ = 2π |v| / Ω(r)`. The inner and outer edges have opposite downstream coordinates. The encounter impulse `2Gm / (b |v|)` is softened within three Hill radii. Its epicyclic displacement decays over eight wavelengths. Vertical forcing uses the inclined orbit at encounter time, a Gaussian radial envelope and an empirical amplification of 1.75 in the Daphnis fixture. Removing the moonlet removes its response immediately.

A localized peak uses a seeded, fragmented Gaussian envelope with radial and tangential full widths of 0.5–5 and 1–10 km. At most 35% of the column moves into the second layer. Its scale height is the greater of 6 m and 20% of absolute peak height. The projected vertical displacement fades between 2 and 4 pixels, returning the unresolved share to the principal column. The stellar ray still sees the full displaced distribution. Secondary crossings use quadratic ray intervals, with denser sampling near the displaced edge for long oblique shadows. The 2,500 km search limit and finite sampling can truncate or soften very long shadows.

The independent edge modes sum `A cos(m(θ − Ωp t) + φ)`. Each side is bounded by the smaller of 24% of gap width and 45% of neighboring clearance. The forced two-lobed response and three free modes follow [Spitale and Porco](https://arxiv.org/abs/0912.3489) and the [Cassini B-ring sequence](https://science.nasa.gov/resource/galactic-behavior-for-the-outer-b-ring/). The [Daphnis images](https://science.nasa.gov/resource/the-realm-of-daphnis/) and [Cassini close-ups](https://www.space.com/35538-saturn-rings-amazing-closeup-cassini-photos.html) guide appearance. The fixtures are synthetic orbital examples. The peak seed, damping, fragmentation and mode amplitudes are adjustable procedural choices.

### Materials and quality

[ringMaterial.js](../src/engine/ringMaterial.js) defines seven **linear RGB** ice families and their normalized C, B and A probabilities. A region can override these with seven nonnegative `materialProbabilities`. Shared brightness noise has amplitudes 6%, 3% and 1.5% at wavelengths of 100, 10 and 1 km. The area-weighted colour drives the slab. The material seed selects one family per explicit particle. The Studio colour supplies a mild tint.

[ringParticles.js](../src/engine/ringParticles.js) assigns 40% compact, 25% fractured, 20% elongated, 10% flattened and 5% aggregate shapes. Axis ratios span 1–1.5, 1.2–2, 1.8–3, 2–3.5 and 1.5–3 respectively. Clipped caps and irregular faces have separate material responses. Shape normalization uses rasterized silhouette areas over multiple orientations. Signed tetrahedral volumes determine a density correction for the nominal mass. The mesh's geometric volume can differ from a sphere of the same cross section.

The 2–8 px approximation projects the rotating ellipsoid and adds three silhouette harmonics. It does not allocate an impostor atlas. Geometry retains its seed and body-space surface coordinates across detail levels. A stable per-particle variate selects complementary representations across 0.8–1.2 times each threshold. This preserves expected area over the population, with a possible individual silhouette change. Uniform initial orientations and log-uniform 10–3,600 s spin periods are procedural. The shared renderer keeps its original 24,000 candidate search budget, with more reach for large fragments in a lifted layer.

| `particleQuality` | Shapes | Initial / maximum volume samples | Stellar disc | Local shadow |
| ----------------- | -----: | -------------------------------: | -----------: | -----------: |
| low               |     16 |                           8 / 32 |            4 |           16 |
| medium (default)  |     32 |                          16 / 64 |            8 |           32 |
| high              |     64 |                          32 / 64 |           16 |           64 |

Use `planet.setRingDebug('ring_transmission', { wakes: false })` to isolate the field. Calling `planet.setRingDebug()` restores the composite and all features. The standalone preview exposes the same 19 views and 14 switches. Disable `volumetricIce` for the previous sheet and particle treatment. Its clock only advances when the simulation time input changes.

Run `npm test` for the renderer-independent calculations and `npm run test:browser -- ring-physics.spec.js ring-camera.spec.js` for the preview and Studio interaction checks.
