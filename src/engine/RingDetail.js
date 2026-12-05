import * as THREE from 'three';
import { GAS_OCTAVES, GAS_UNIFORMS_GLSL, RING_GLSL } from './gas.js';
import { NOISE_FUNCTIONS_GLSL, NOISE_UNIFORMS_GLSL } from './noiseGLSL.js';
import { TONEMAP_GLSL } from './PlanetPipeline.js';
import { ATMOSPHERE_GLSL, TOON_GLSL } from './surfaceGLSL.js';
import { RING_FADE_START_METERS, RING_ROCK_RANGE_METERS, visitRingCells } from './ringField.js';

const fineParticleRange = 1000;
const particleLayers = [
  { range: fineParticleRange, spacing: 19, thickness: 20, budget: 12000 },
  { range: RING_FADE_START_METERS, spacing: 57, thickness: 20, budget: 12000 },
];
const rocks = { range: RING_ROCK_RANGE_METERS, spacing: 10, thickness: 13, budget: 484 };

const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
${NOISE_UNIFORMS_GLSL}
${NOISE_FUNCTIONS_GLSL}
${TOON_GLSL}
${ATMOSPHERE_GLSL}
${GAS_UNIFORMS_GLSL}
${RING_GLSL}

uniform vec2 uRingRanges;
uniform vec2 uFineParticleRange;
uniform float uPixelScale;
uniform mat4 uRingToView;
uniform vec3 uRingEyeRadii;
uniform float uMetersToRadii;
attribute vec4 aRingDetail; // radial coordinate, diameter (m), random sample, particle layer
#ifndef RING_PARTICLES
attribute vec3 aRingCenter;
varying vec3 vRockPosition;
#endif
varying vec3 vAlbedo;
varying float vShadow;
varying float vOpacity;

void main() {
  float tau = ringDepth(aRingDetail.x, 0.000025);
  float shade = 0.55 + 0.65 * aRingDetail.z;
  vAlbedo = ringAlbedo(aRingDetail.x) * shade;
  #ifdef RING_PARTICLES
    vec3 center = position;
    vec3 offset = center;
    float distance = length(center);
    float fade = 1.0 - smoothstep(uRingRanges.x, uRingRanges.y, distance);
    float coarseBlend = smoothstep(uFineParticleRange.x, uFineParticleRange.y, distance);
    float layerBlend = mix(1.0 - coarseBlend, coarseBlend, aRingDetail.w);
    // Keep sparse sprites visible through the blend into the textured band.
    float particleFade = mix(fade, sqrt(fade), aRingDetail.w);
    float opticalDepthScale = mix(2.0, 4.0, aRingDetail.w);
    vOpacity = particleFade * layerBlend * (1.0 - exp(-tau * opticalDepthScale)) * (0.25 + 0.5 * aRingDetail.z);
  #else
    vec3 center = aRingCenter;
    // The asymmetric profile is fixed per rock. The underlying sphere has
    // a radius of 0.5, so the authored diameter remains a hard upper bound.
    float twist = aRingDetail.z * 6.2831853;
    float s = sin(twist);
    float c = cos(twist);
    vec3 stone = position * vec3(1.0, mix(0.52, 0.88, aRingDetail.z), 0.77);
    stone *= 0.84 + 0.16 * sin(dot(position, vec3(19.0, 27.0, 43.0)) + twist);
    vec3 offset = center + vec3(c * stone.x - s * stone.z, stone.y, s * stone.x + c * stone.z) * aRingDetail.y;
    float fade = 1.0 - smoothstep(uRingRanges.x * 0.55, uRingRanges.x, length(center));
    vOpacity = fade * step(aRingDetail.z, 1.0 - exp(-tau * 2.6));
    vRockPosition = offset;
  #endif
  vec3 radius = uRingEyeRadii + center * uMetersToRadii;
  float sunward = dot(radius, uSunDir);
  vShadow = sunward > 0.0 ? 1.0 : smoothstep(0.985, 1.01, length(radius - uSunDir * sunward));

  vec4 viewOffset = uRingToView * vec4(offset, 1.0);
  gl_Position = projectionMatrix * viewOffset;
  #ifdef RING_PARTICLES
    // At long range one sprite stands in for several unresolved particles.
    float minSize = mix(1.4, 3.2, aRingDetail.w);
    gl_PointSize = clamp(uPixelScale * aRingDetail.y * length(uRingToView[0].xyz) / max(-viewOffset.z, 1e-12), minSize, 12.0);
  #endif
  #include <logdepthbuf_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
${TONEMAP_GLSL}
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uAmbient;
uniform float uExposure;
uniform float uRingOutput;
varying vec3 vAlbedo;
varying float vShadow;
varying float vOpacity;
#ifndef RING_PARTICLES
varying vec3 vRockPosition;
#endif

void main() {
  float alpha = vOpacity;
  #ifdef RING_PARTICLES
    vec2 uv = gl_PointCoord * 2.0 - 1.0;
    alpha *= 1.0 - smoothstep(0.1, 1.0, dot(uv, uv));
    float diffuse = 0.42;
  #else
    // Coverage fades at the 100 m boundary while the surviving pixels keep
    // solid depth, so rock faces and nearby transparent objects sort correctly.
    float threshold = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
    if (alpha <= threshold) discard;
    vec3 normal = normalize(cross(dFdx(vRockPosition), dFdy(vRockPosition)));
    float diffuse = max(dot(normal, uSunDir), 0.0);
    alpha = 1.0;
  #endif
  if (alpha <= 0.0) discard;
  vec3 color = vAlbedo * (diffuse * vShadow + 0.035 + uAmbient * 0.1) * uSunIntensity * uExposure;
  if (uRingOutput != 1.0) color = aces(color * 0.85);
  if (uRingOutput == 0.0) color = linearToSrgb(color);
  gl_FragColor = vec4(color, alpha);
  #include <logdepthbuf_fragment>
}
`;

function createBatch(base, layers, uniforms) {
  const isPoints = !base;
  const budget = layers.reduce((sum, layer) => sum + layer.budget, 0);
  const geometry = isPoints ? new THREE.BufferGeometry() : new THREE.InstancedBufferGeometry();
  if (base) {
    geometry.setAttribute('position', base.getAttribute('position'));
    geometry.setIndex(base.getIndex());
    base.dispose();
  }
  const Attribute = isPoints ? THREE.BufferAttribute : THREE.InstancedBufferAttribute;
  const centers = new Attribute(new Float32Array(budget * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const detail = new Attribute(new Float32Array(budget * 4), 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(isPoints ? 'position' : 'aRingCenter', centers);
  geometry.setAttribute('aRingDetail', detail);
  const material = new THREE.ShaderMaterial({
    name: isPoints ? 'pp.ringParticles' : 'pp.ringRocks',
    defines: isPoints ? { OCTAVES: GAS_OCTAVES, RING_PARTICLES: 1 } : { OCTAVES: GAS_OCTAVES },
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: isPoints,
    depthWrite: !isPoints,
  });
  const object = isPoints ? new THREE.Points(geometry, material) : new THREE.Mesh(geometry, material);
  object.frustumCulled = false;
  return { object, geometry, material, centers, detail, layers, isPoints };
}

function fillBatch(batch, field) {
  const { layers, isPoints, centers, detail, geometry, object } = batch;
  let count = 0;
  for (const [index, layer] of layers.entries()) {
    const end = count + layer.budget;
    visitRingCells(field, layer, (x, y, z, rr, variation) => {
      if (count === end) return;
      const sample = (variation * 1229) % 1;
      const diameter = isPoints ? 0.035 + sample * 0.14 : 0.22 + sample * 0.73;
      centers.setXYZ(count, x, y, z);
      detail.setXYZW(count, rr, diameter, variation, index);
      count++;
    });
  }
  object.visible = count > 0;
  if (isPoints) geometry.setDrawRange(0, count);
  else geometry.instanceCount = count;
  if (!count) return;
  for (const attr of [centers, detail]) {
    attr.clearUpdateRanges?.();
    if (attr.addUpdateRange) attr.addUpdateRange(0, count * attr.itemSize);
    else { attr.updateRange.offset = 0; attr.updateRange.count = count * attr.itemSize; }
    attr.needsUpdate = true;
  }
}

const sharedKeys = [
  'uSeedOffset', 'uRadius', 'uLoopBias', 'uGasRingInner', 'uGasRingOuter', 'uGasRingOpacity',
  'uGasRingColor', 'uSunIntensity', 'uAmbient', 'uExposure',
];

export class RingDetail {
  constructor() {
    this.uniforms = Object.fromEntries(sharedKeys.map(key => [key, { value: null }]));
    Object.assign(this.uniforms, {
      uSunDir: { value: new THREE.Vector3() },
      uRingRanges: { value: new THREE.Vector2(rocks.range, RING_FADE_START_METERS) },
      uFineParticleRange: { value: new THREE.Vector2(fineParticleRange * 0.55, fineParticleRange) },
      uRingToView: { value: new THREE.Matrix4() },
      uRingEyeRadii: { value: new THREE.Vector3() },
      uMetersToRadii: { value: 0 },
      uPixelScale: { value: 0 },
      uRingOutput: { value: 0 },
    });
    this.particles = createBatch(null, particleLayers, this.uniforms);
    this.rocks = createBatch(new THREE.IcosahedronGeometry(0.5, 1), [rocks], this.uniforms);
    this.scene = new THREE.Scene();
    this.scene.add(this.rocks.object, this.particles.object);
    this.camera = new THREE.PerspectiveCamera();
    this.inverseTilt = new THREE.Quaternion();
    this.tilt = new THREE.Matrix4();
    this.eye = new THREE.Vector3();
  }

  get materials() { return [this.particles.material, this.rocks.material]; }

  bind(planet) {
    for (const key of sharedKeys) this.uniforms[key].value = planet.uniforms[key].value;
  }

  render(renderer, target, planet, host, localEye, { distance, height, output, depthTest, depthWrite }) {
    const { uniforms: u, camera, eye, inverseTilt } = this;
    const { radius, gasRingInner, gasRingOuter, seed } = planet.params;
    const { radiusMeters, mu } = planet.ringDetail;
    const metersToLocal = radius / radiusMeters;
    inverseTilt.copy(planet.gasGroup.quaternion).invert();
    eye.copy(localEye).applyQuaternion(inverseTilt).divideScalar(metersToLocal);
    const field = {
      eye, inner: radiusMeters * gasRingInner, outer: radiusMeters * gasRingOuter,
      planetRadius: radiusMeters, mu, seconds: planet.ringOrbitTime, spin: planet.ringBodySpin, seed,
    };
    fillBatch(this.particles, field);
    if (distance < rocks.range + rocks.thickness / 2) fillBatch(this.rocks, field);
    else this.rocks.object.visible = false;
    if (!this.particles.object.visible && !this.rocks.object.visible) return;

    this.bind(planet);
    u.uSunDir.value.copy(planet.uniforms.uSunDir.value).applyQuaternion(inverseTilt);
    u.uRingEyeRadii.value.copy(eye).divideScalar(radiusMeters);
    u.uMetersToRadii.value = 1 / radiusMeters;
    u.uRingOutput.value = output;
    u.uPixelScale.value = height * host.projectionMatrix.elements[5] * 0.5;
    // Apply the host view's linear transform to the small offsets, leaving
    // translation at zero. Clip / log depth then matches the host geometry.
    u.uRingToView.value.multiplyMatrices(host.matrixWorldInverse, planet.matrixWorld)
      .multiply(this.tilt.makeRotationFromQuaternion(planet.gasGroup.quaternion))
      .multiplyScalar(metersToLocal).setPosition(0, 0, 0);
    u.uRingToView.value.elements[15] = 1;
    camera.projectionMatrix.copy(host.projectionMatrix);
    camera.projectionMatrixInverse.copy(host.projectionMatrixInverse);
    camera.far = host.far;
    this.particles.material.depthTest = this.rocks.material.depthTest = depthTest;
    this.rocks.material.depthWrite = depthWrite;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    renderer.render(this.scene, camera);
  }

  dispose() {
    for (const { geometry, material } of [this.particles, this.rocks]) {
      geometry.dispose();
      material.dispose();
    }
  }
}
