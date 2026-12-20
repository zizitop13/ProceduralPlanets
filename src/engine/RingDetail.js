import * as THREE from 'three';
import { RING_COLUMN_GLSL } from './ringDisturbancesGLSL.js';
import { TONEMAP_GLSL } from './PlanetPipeline.js';
import { RING_GRAZING_LIGHT_COSINE } from './gas.js';
import {
  chunkOpticalDepthBound,
  generateParticleCandidates,
  hash01,
  hashPair,
  mix,
  orbitalAngularVelocity,
  PARTICLE_LOD_THRESHOLDS,
  ringOpticalDepth,
  ringSurface,
  sampleRingParticleVerticalOffset,
  smoothstep,
  TAU,
  verticalPeakField,
  verticalStructureShadow,
  wrapAngle,
} from './ringPhysics.js';

import { planetShadowOnRing } from './ringTransmission.js';
import { ringParticleMaterial } from './ringMaterial.js';
import {
  particleGeometry,
  particleRotation,
  particleShape,
  RING_PARTICLE_BOUND,
} from './ringParticles.js';

export { particleGeometry } from './ringParticles.js';

// The continuous slab retains material outside the per-bin geometry budget.
const candidatesPerFrame = 24_000;
const candidatesPerChunk = 24;
const maxCachedChunks = 6000;
const [visiblePixels, silhouettePixels, meshPixels, mediumMeshPixels, detailedMeshPixels] =
  PARTICLE_LOD_THRESHOLDS;
// Subpixel grains are already integrated into the optical slab. A sparse
// sample gives their light a visible texture around and beyond the ship.
const dustRange = 10_000;
const dustCell = 150;

const ICE_LIGHT = /* glsl */ `
${TONEMAP_GLSL}
uniform vec3 uSunView, uPlanetView;
uniform float uAlbedo, uRoughness, uSunIntensity, uAmbient, uExposure, uRingOutput;
uniform float uSpecular, uPlanetshine, uShapeDeformation;
uniform int uRingParticleDebug;

float iceSpecular(vec3 normal, vec3 view, float roughness, float diffuse) {
  vec3 halfway = normalize(view + uSunView + vec3(1e-6));
  float exponent = clamp(2.0 / pow(roughness, 4.0) - 2.0, 2.0, 2048.0);
  float fresnel = 0.018 + 0.982 * pow(1.0 - clamp(dot(view, halfway), 0.0, 1.0), 5.0);
  return uSpecular * fresnel * pow(max(dot(normal, halfway), 0.0), exponent) * diffuse;
}

float icePhaseHG(float cosine, float asymmetry) {
  return (1.0 - asymmetry * asymmetry) /
    pow(max(1.0 + asymmetry * asymmetry - 2.0 * asymmetry * cosine, 1e-5), 1.5);
}

vec3 iceColor(vec3 reflectance, float stellar, float planetary) {
  vec3 color = reflectance * uAlbedo * uSunIntensity * uExposure *
    (stellar + uPlanetshine * planetary + uAmbient * 0.08);
  if (uRingOutput != 1.0) color = aces(color * 0.85);
  if (uRingOutput == 0.0) color = linearToSrgb(color);
  return color;
}

vec3 debugFamily(float family) {
  return 0.60 + 0.36 * cos(2.4 * family + vec3(0.0, 2.1, 4.2));
}
`;

const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform mat4 uRingToView;
uniform float uUnitsPerMetre, uPixelScale;
attribute vec3 aIce; // radius (m), transmission toward the star, seed
attribute vec4 aIcePath; // local height, optical depth, peak height and fraction
uniform vec2 uIceLayer; // eye height above the layer and Gaussian scale in metres
varying float vTransmission;
const float ringTurn = 6.283185307179586;
${RING_COLUMN_GLSL}
attribute vec4 aMaterial; // linear reflectance, family index
attribute vec4 aRotation;
attribute float aShapeFamily;
varying float vDiameter;
vec3 rotateIce(vec3 p, vec4 q) { return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p); }
#ifdef ICE_SPRITE
${ICE_LIGHT}
attribute vec2 aDust; // apparent diameter (px) and opacity for subpixel grains
attribute vec4 aSilhouette; // calibrated semiaxes, shape seed
varying vec3 vColor;
varying vec4 vSilhouette; // projected ellipse parameters and shape seed
varying float vPointSize;
varying float vOpacity;
#else
uniform float uShapeDeformation;
attribute vec3 aCentre;
attribute float aFracture;
attribute float aLod;
varying vec3 vNormal, vViewCentre, vLocal, vSurfaceView;
varying vec3 vReflectance;
varying vec4 vSurface; // transmission, seed, fracture factor, material family
varying vec2 vShape; // family and LOD
#endif
void main() {
  mat3 toView = mat3(uRingToView) / uUnitsPerMetre;
  #ifdef ICE_SPRITE
    vec4 viewOffset = uRingToView * vec4(position, 1.0);
    float height = aIcePath.x;
    vDiameter = max(aDust.x, uPixelScale * (2.0 * aIce.x) * uUnitsPerMetre / max(-viewOffset.z, 1e-12));
    vOpacity = aDust.x > 0.0 ? aDust.y : 1.0;
    float resolveShape = smoothstep(${(0.8 * silhouettePixels).toFixed(1)}, ${(1.2 * silhouettePixels).toFixed(1)}, vDiameter)
      * uShapeDeformation;
    vec3 axes = mix(vec3(1.0), aSilhouette.xyz, resolveShape);
    vec3 x = toView * rotateIce(vec3(axes.x, 0.0, 0.0), aRotation);
    vec3 y = toView * rotateIce(vec3(0.0, axes.y, 0.0), aRotation);
    vec3 z = toView * rotateIce(vec3(0.0, 0.0, axes.z), aRotation);
    vec3 mx = vec3(x.x, y.x, z.x);
    vec3 my = vec3(x.y, y.y, z.y);
    // Cholesky factor of the unit ellipsoid projected into the view plane.
    float sx = max(length(mx), 1e-3);
    float shear = dot(mx, my) / sx;
    float sy = sqrt(max(dot(my, my) - shear * shear, 1e-6));
    vSilhouette = vec4(sx, shear, sy, aSilhouette.w);
    vPointSize = max(2.0, vDiameter * max(sx, length(my)) * (1.0 + 0.32 * resolveShape) + 2.0);
    gl_PointSize = vPointSize;
    vec3 view = normalize(-viewOffset.xyz);
    float scatteringCosine = dot(-uSunView, view);
    float diffuse = 0.25 * (0.75 * icePhaseHG(scatteringCosine, 0.55) +
      0.25 * icePhaseHG(scatteringCosine, -0.35));
    float planet = 0.25 * (1.0 + dot(uPlanetView, view));
    vec3 facetLocal = normalize(vec3(cos(aIce.z * 6.283), sin(aIce.z * 6.283), 0.43));
    vec3 facet = normalize(toView * rotateIce(facetLocal, aRotation));
    float highlight = iceSpecular(facet, view, uRoughness, max(dot(facet, uSunView), 0.0));
    vColor = iceColor(aMaterial.rgb, aIce.y * (diffuse + highlight), planet);
    if (uRingParticleDebug == 16) vColor = debugFamily(aShapeFamily);
    if (uRingParticleDebug == 17) vColor = debugFamily(aMaterial.a);
    if (uRingParticleDebug == 18) vColor = vec3(0.0);
    if (uRingParticleDebug == 19) {
      vColor = mix(debugFamily(1.0), debugFamily(2.0), resolveShape);
    }
  #else
    vec3 sphere = normalize(position);
    vLocal = mix(sphere, position, uShapeDeformation);
    vec3 rotated = rotateIce(vLocal, aRotation);
    vec4 viewOffset = uRingToView * vec4(aCentre + aIce.x * rotated, 1.0);
    float height = aIcePath.x + aIce.x * rotated.y;
    vViewCentre = (uRingToView * vec4(aCentre, 1.0)).xyz;
    vDiameter = uPixelScale * (2.0 * aIce.x) * uUnitsPerMetre / max(-vViewCentre.z, 1e-12);
    vSurfaceView = toView * rotated;
    vNormal = toView * rotateIce(normalize(mix(sphere, normal, uShapeDeformation)), aRotation);
    vReflectance = aMaterial.rgb;
    vSurface = vec4(aIce.y, aIce.z, aFracture * uShapeDeformation, aMaterial.a);
    vShape = vec2(aShapeFamily, aLod);
  #endif
  // Integrate only to the visible surface, so protruding facets stay sharp.
  vTransmission = 1.0;
  if (uIceLayer.y > 0.0) {
    float path = length(viewOffset.xyz) / uUnitsPerMetre;
    float column = ringStructureColumn(uIceLayer.x, height, uIceLayer.y, path);
    if (aIcePath.w > 0.0) {
      float scale = max(uIceLayer.y, 0.2 * abs(aIcePath.z));
      column = mix(column, ringStructureColumn(uIceLayer.x - aIcePath.z, height - aIcePath.z, scale, path), aIcePath.w);
    }
    vTransmission = exp(-aIcePath.y * column);
  }
  gl_Position = projectionMatrix * viewOffset;
  #include <logdepthbuf_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
uniform sampler2D uRingLight;
varying float vTransmission;
varying float vDiameter;
#ifdef ICE_SPRITE
uniform float uShapeDeformation;
varying vec3 vColor;
varying vec4 vSilhouette;
varying float vPointSize;
varying float vOpacity;
#else
${ICE_LIGHT}
uniform float uContamination;
varying vec3 vNormal, vViewCentre, vLocal, vSurfaceView;
varying vec3 vReflectance;
varying vec4 vSurface;
varying vec2 vShape;

float hashSurface(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float iceNoise(vec3 p) {
  vec3 point = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return 2.0 * mix(
    mix(mix(hashSurface(point), hashSurface(point + vec3(1,0,0)), f.x),
      mix(hashSurface(point + vec3(0,1,0)), hashSurface(point + vec3(1,1,0)), f.x), f.y),
    mix(mix(hashSurface(point + vec3(0,0,1)), hashSurface(point + vec3(1,0,1)), f.x),
      mix(hashSurface(point + vec3(0,1,1)), hashSurface(point + vec3(1,1,1)), f.x), f.y), f.z
  ) - 1.0;
}

float surfaceNoise(float frequency, vec3 offset) {
  float weight = smoothstep(2.0, 4.0, 0.5 * vDiameter / frequency);
  return weight > 0.0 ? iceNoise(frequency * vLocal + offset) * weight : 0.0;
}

vec3 bumpNormal(vec3 normal, float bump) {
  vec3 dx = dFdx(vSurfaceView), dy = dFdy(vSurfaceView);
  vec3 r1 = cross(dy, normal), r2 = cross(normal, dx);
  float determinant = dot(dx, r1);
  vec3 gradient = dFdx(bump) * r1 + dFdy(bump) * r2;
  return normalize(max(abs(determinant), 1e-10) * normal - sign(determinant) * gradient);
}
#endif
void main() {
  #ifdef ICE_SPRITE
    vec2 pixels = (gl_PointCoord - 0.5) * vec2(1.0, -1.0) * vPointSize;
    float radiusPx = 0.5 * vDiameter;
    vec2 local = pixels / max(radiusPx, 1e-3);
    local.x /= vSilhouette.x;
    local.y = (local.y - local.x * vSilhouette.y) / vSilhouette.z;
    float detail = uShapeDeformation * smoothstep(${(0.8 * silhouettePixels).toFixed(1)}, ${(1.2 * silhouettePixels).toFixed(1)}, vDiameter);
    // The harmonics have zero mean; division by their RMS boundary keeps
    // the projected area calibrated through the point-to-silhouette blend.
    float boundary = 1.0;
    if (detail > 0.0) {
      float angle = atan(local.y, local.x + 1e-7);
      float phase = vSilhouette.w * 6.2831853;
      boundary = (1.0 + detail * (0.16 * sin(3.0 * angle + phase) +
        0.10 * sin(5.0 * angle + 1.73 * phase) + 0.06 * sin(7.0 * angle + 2.31 * phase)))
        / sqrt(1.0 + 0.0196 * detail * detail);
    }
    float signedDistance = length(local) - boundary;
    float edge = max(0.5 * fwidth(signedDistance), 1e-4);
    float alpha = radiusPx < 0.5 ? 3.14159265 * radiusPx * radiusPx
      * max(0.0, 1.0 - abs(pixels.x)) * max(0.0, 1.0 - abs(pixels.y))
      : 1.0 - smoothstep(-edge, edge, signedDistance);
    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(vColor, alpha * vOpacity);
  #else
    vec3 seed = 43.0 * fract(vSurface.y * vec3(7.21, 12.17, 52.61));
    float fracture = step(1.0, vSurface.z);
    float fine = surfaceNoise(24.0, seed + 17.0);
    float coarse = surfaceNoise(8.0, seed + 17.0);
    float field = 0.5 + 0.325 * surfaceNoise(4.0, seed) + 0.175 * surfaceNoise(12.0, seed);
    float contaminationPatch = smoothstep(0.35, 0.70, field);
    float strength = (0.10 + 0.50 * fract(vSurface.y * 13.41)) * mix(1.0, 0.35, fracture);
    // Contrast around the expected mean keeps band reflectance consistent
    // with the unresolved population; true exposed facets stay brighter.
    float contamination = uContamination * strength * (contaminationPatch - smoothstep(0.35, 0.70, 0.5));
    float exposed = mix(1.0, 1.05 + 0.10 * max(0.0, vSurface.z - 1.0), fracture);
    vec3 color = clamp(vReflectance * exposed * (1.0 + 0.07 * coarse + 0.03 * fine)
      * (1.0 - vec3(0.35, 0.39, 0.44) * contamination), 0.0, 1.0);
    float rough = clamp(uRoughness + 0.20 * coarse + 0.10 * fine, 0.25, 0.95);
    rough = mix(rough, 0.25 + 0.30 * max(vSurface.z - 1.0, 0.0), fracture);
    float bump = 0.015 * surfaceNoise(16.0, seed) + 0.005 * surfaceNoise(48.0, seed);
    vec3 normal = bumpNormal(normalize(vNormal), bump * mix(1.0, 0.35, fracture));
    vec3 view = normalize(-vViewCentre);
    float diffuse = max(dot(normal, uSunView), 0.0);
    float planet = max(dot(normal, uPlanetView), 0.0);
    vec3 lit = iceColor(color, vSurface.x * (diffuse + iceSpecular(normal, view, rough, diffuse)), planet);
    if (uRingParticleDebug == 16) lit = debugFamily(vShape.x);
    if (uRingParticleDebug == 17) lit = debugFamily(vSurface.w);
    if (uRingParticleDebug == 18) lit = vec3(contaminationPatch * strength);
    if (uRingParticleDebug == 19) lit = debugFamily(vShape.y + 2.0);
    gl_FragColor = vec4(lit, 1.0);
  #endif
  if (vTransmission < 1.0) {
    // The ring pass stores premultiplied light and unresolved transmission.
    // Cap foreground extinction at the available column for this pixel.
    vec4 slab = texelFetch(uRingLight, ivec2(gl_FragCoord.xy), 0);
    float transmission = max(vTransmission, slab.a);
    #ifdef ICE_SPRITE
      gl_FragColor.a *= transmission;
    #else
      vec3 light = slab.rgb * (uExposure * 0.85);
      if (uRingOutput != 1.0) light = aces(light);
      if (uRingOutput == 0.0) light = linearToSrgb(light);
      gl_FragColor.rgb = mix(light, gl_FragColor.rgb, transmission);
    #endif
  }
  #include <logdepthbuf_fragment>
}
`;

function material(uniforms, sprite) {
  return new THREE.ShaderMaterial({
    name: sprite ? 'pp.ringParticles' : 'pp.ringFragments',
    uniforms,
    defines: sprite ? { ICE_SPRITE: 1 } : {},
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: sprite,
    depthWrite: !sprite,
  });
}

function createBatch(material, base = null) {
  const geometry = base
    ? new THREE.InstancedBufferGeometry().copy(base)
    : new THREE.BufferGeometry();
  base?.dispose();
  const object = base ? new THREE.Mesh(geometry, material) : new THREE.Points(geometry, material);
  object.visible = false;
  object.frustumCulled = false;
  return { geometry, object, count: 0, capacity: 0, instanced: !!base };
}

function ensureCapacity(batch) {
  if (batch.count < batch.capacity) return;
  // Release GPU buffers before replacing the attributes. Three recreates
  // the bindings when the enlarged batch first draws.
  if (batch.capacity > 0) batch.geometry.dispose();
  batch.capacity = Math.max(32, 2 * batch.capacity);
  const Attribute = batch.instanced ? THREE.InstancedBufferAttribute : THREE.BufferAttribute;
  const grow = (name, width) => {
    const data = new Float32Array(batch.capacity * width);
    const old = batch.geometry.getAttribute(name);
    if (old) data.set(old.array);
    batch.geometry.setAttribute(name, new Attribute(data, width).setUsage(THREE.DynamicDrawUsage));
  };
  // Keep the vertex data of the instanced shape when increasing capacity.
  grow(batch.instanced ? 'aCentre' : 'position', 3);
  grow('aIce', 3);
  grow('aIcePath', 4);
  grow('aMaterial', 4);
  grow('aRotation', 4);
  grow('aShapeFamily', 1);
  if (batch.instanced) grow('aLod', 1);
  else {
    grow('aDust', 2);
    grow('aSilhouette', 4);
  }
}

function commitBatch(batch) {
  const { object, geometry, count, instanced } = batch;
  object.visible = count > 0;
  if (instanced) geometry.instanceCount = count;
  else geometry.setDrawRange(0, count);
  if (!count) return;
  const common = ['aIce', 'aIcePath', 'aMaterial', 'aRotation', 'aShapeFamily'];
  const attributes = instanced ? ['aCentre', 'aLod'] : ['position', 'aDust', 'aSilhouette'];
  for (const name of [...common, ...attributes]) {
    const attr = geometry.getAttribute(name);
    attr.clearUpdateRanges?.();
    if (attr.addUpdateRange) attr.addUpdateRange(0, count * attr.itemSize);
    else {
      attr.updateRange.offset = 0;
      attr.updateRange.count = count * attr.itemSize;
    }
    attr.needsUpdate = true;
  }
}

const nearestPoint = (r, p) => Math.max(p.innerRadius, Math.min(p.outerRadius, r));

// Each narrow radial row orbits at its midpoint's Keplerian rate. Adjacent
// rows shear, but a chunk stays coherent and can be found after any number
// of orbits without scanning its entire history of displaced candidates.
function eachChunk(r, theta, reach, size, seconds, p, visit) {
  const first = Math.max(0, Math.floor((r - reach - p.innerRadius) / size));
  const last = Math.min(
    Math.ceil(p.span / size) - 1,
    Math.floor((r + reach - p.innerRadius) / size),
  );
  const thetaReach = reach >= r ? Math.PI : Math.asin(reach / r);
  for (let radialIndex = first; radialIndex <= last; radialIndex++) {
    const r1 = p.innerRadius + radialIndex * size,
      r2 = Math.min(p.outerRadius, r1 + size);
    const sectors = Math.max(1, Math.round((TAU * (r1 + r2)) / (2 * size))),
      angle = TAU / sectors;
    const phase = wrapAngle(orbitalAngularVelocity((r1 + r2) * 0.5, p) * seconds);
    const firstAngle = theta - phase - thetaReach;
    const start = Math.floor(firstAngle / angle);
    const count = Math.min(sectors, Math.ceil((firstAngle + 2 * thetaReach) / angle) - start);
    for (let j = 0; j < count; j++) {
      const angularIndex = (((start + j) % sectors) + sectors) % sectors;
      visit(
        {
          r1,
          r2,
          radialIndex,
          angularIndex,
          theta1: angularIndex * angle,
          theta2: (angularIndex + 1) * angle,
        },
        phase,
      );
    }
  }
}

const defaultUniforms = () => ({
  uRingLight: { value: null },
  uIceLayer: { value: new THREE.Vector2() },
  uRingToView: { value: new THREE.Matrix4() },
  uSunView: { value: new THREE.Vector3() },
  uPlanetView: { value: new THREE.Vector3() },
  uSpecular: { value: 1 },
  uPlanetshine: { value: 0 },
  uShapeDeformation: { value: 1 },
  uContamination: { value: 1 },
  uRingParticleDebug: { value: 0 },
  uSunIntensity: { value: 1 },
  uAmbient: { value: 0 },
  uExposure: { value: 1 },
  uAlbedo: { value: 0 },
  uRoughness: { value: 0 },
  uPixelScale: { value: 0 },
  uUnitsPerMetre: { value: 0 },
  uRingOutput: { value: 0 },
});

export class RingDetail {
  constructor() {
    this.uniforms = defaultUniforms();
    this.spriteMaterial = material(this.uniforms, true);
    this.fragmentMaterial = material(this.uniforms, false);
    this.sprites = createBatch(this.spriteMaterial);
    this.rocks = new Map();
    this.scene = new THREE.Scene();
    this.scene.add(this.sprites.object);
    this.camera = new THREE.PerspectiveCamera();
    this.tilt = new THREE.Matrix4();
    this.sun = new THREE.Vector3();
    this.sunDirection = [0, 0, 0];
    this.ringPoint = [0, 0, 0];
    this.offset = new THREE.Vector3();
    this.view = new THREE.Vector3();
    this.frustum = new THREE.Frustum();
    this.projection = new THREE.Matrix4();
    this.chunkBounds = new THREE.Sphere();
    this.rotation = new THREE.Quaternion();
    this.inverseTilt = new THREE.Quaternion();
    this.spin = new THREE.Quaternion();
    this.spinAxis = new THREE.Vector3();
    this.cache = new Map();
    this.model = null;
    this.present = false;
  }

  get materials() {
    return [this.spriteMaterial, this.fragmentMaterial];
  }

  batch(level, shape) {
    const key = `${level}:${shape.seed}`;
    let batch = this.rocks.get(key);
    if (!batch) {
      batch = createBatch(this.fragmentMaterial, particleGeometry(1, shape, level));
      this.rocks.set(key, batch);
      this.scene.add(batch.object);
    }
    return batch;
  }

  candidates(chunk, bin, model) {
    const key = `${bin.index}:${chunk.radialIndex}:${chunk.angularIndex}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    if (this.cache.size === maxCachedChunks) {
      // Evict old chunks together so cache lookups stay read-only and
      // long flights do not rescan deleted keys on each insertion.
      const oldest = this.cache.keys();
      for (let i = 0; i < maxCachedChunks / 8; i++) this.cache.delete(oldest.next().value);
    }
    const list = generateParticleCandidates(chunk, bin, model);
    this.cache.set(key, list);
    return list;
  }

  prepare(planet, ring, host, width, focal, seconds) {
    const { uniforms: u, camera, inverseTilt } = this;
    const { eye, uniforms: physical } = ring;
    const p = ring.renderModel ?? ring.model;
    const debugFeatures = ring.debugFeatures ?? {};
    const r = Math.hypot(eye.x, eye.z),
      theta = Math.atan2(eye.z, eye.x);
    const insideRadius = nearestPoint(r, p),
      edge = Math.abs(r - insideRadius);
    const vertical = Math.max(0, Math.abs(eye.y) - p.halfThickness);
    const distance = Math.hypot(edge, vertical);
    const projection = host.projectionMatrix.elements;
    const aspectX = width / (2 * focal),
      aspectY = 1 / projection[5];
    const cone = Math.hypot(
      1,
      aspectX * (1 + Math.abs(projection[8])),
      aspectY * (1 + Math.abs(projection[9])),
    );
    const maxDistance = (bin) =>
      ((2 * bin.max * focal) / (0.8 * PARTICLE_LOD_THRESHOLDS[0])) * cone;
    const active = p.bins.filter((bin) => maxDistance(bin) > distance);
    for (const bin of physical.uPRBins.value) bin.w = 0;
    this.present = false;
    if (!active.length && distance >= dustRange) return;
    if (p !== this.model) {
      this.cache.clear();
      this.model = p;
    }
    const scale = 1 / physical.uPRScale.value.x;
    inverseTilt.copy(ring.basis).invert();
    this.sun.copy(planet.uniforms.uSunDir.value).applyQuaternion(inverseTilt);
    this.sun.toArray(this.sunDirection);
    // Apply the host camera's linear transform to small metre offsets. Do
    // not truncate a world position to float32 before subtracting the eye.
    u.uRingToView.value
      .multiplyMatrices(host.matrixWorldInverse, planet.matrixWorld)
      .multiply(this.tilt.makeRotationFromQuaternion(ring.basis))
      .multiplyScalar(scale)
      .setPosition(0, 0, 0);
    u.uRingToView.value.elements[15] = 1;
    const units = this.view.setFromMatrixColumn(u.uRingToView.value, 0).length();
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(host.projectionMatrix, u.uRingToView.value),
    );
    u.uUnitsPerMetre.value = units;
    u.uSunView.value.copy(this.sun).transformDirection(u.uRingToView.value);
    u.uPlanetView.value.copy(eye).negate().transformDirection(u.uRingToView.value);
    const planetAngularRadius = Math.min(1, planet.ringDetail.radiusMeters / eye.length());
    const planetDaylight = 0.5 * (1 - this.sun.dot(eye) / Math.max(1, eye.length()));
    u.uPlanetshine.value =
      debugFeatures.planetshine === false ? 0 : 0.38 * planetAngularRadius ** 2 * planetDaylight;
    u.uSpecular.value = Number(debugFeatures.specular !== false);
    u.uShapeDeformation.value = Number(debugFeatures.shape !== false);
    u.uContamination.value = Number(debugFeatures.contamination !== false);
    u.uRingParticleDebug.value = ring.debugView ?? 0;
    u.uAlbedo.value = p.albedo;
    u.uRoughness.value = p.roughness;
    u.uSunIntensity.value = planet.uniforms.uSunIntensity.value;
    u.uAmbient.value = planet.uniforms.uAmbient.value;
    u.uExposure.value = planet.uniforms.uExposure.value;
    u.uPixelScale.value = focal;
    camera.projectionMatrix.copy(host.projectionMatrix);
    camera.projectionMatrixInverse.copy(host.projectionMatrixInverse);
    camera.far = host.far;
    const budget = candidatesPerFrame / Math.max(1, active.length);
    const cos = Math.cos(theta),
      sin = Math.sin(theta);
    for (const batch of this.rocks.values()) batch.count = 0;
    this.sprites.count = 0;
    this.chunkBounds.center.y = -eye.y;
    // Far above the primary layer only the lifted fraction can contribute.
    // Reinvest the skipped candidates in wider searches for the largest ice.
    const aboveLayer = Math.abs(eye.y) - p.waveHeight - 4 * p.scaleHeight;
    const lifted = p.hasPeaks ? smoothstep(0, 1000, aboveLayer) : 0;
    // Outside a disturbed edge, a slope bound gives a much tighter
    // conservative frustum test than the global vertical extent.
    let clearance = Infinity;
    for (const moon of p.moonlets) {
      const shift = p.gaps[moon.gapIndex]?.maxEdgeShift ?? 0;
      for (const edge of moon.edges)
        clearance = Math.min(
          clearance,
          Math.abs(edge.radius - r) - shift - Math.max(15000, 4 * edge.verticalWidth),
        );
    }
    const frame = {
      aboveLayer,
      clearance,
      layer: ringSurface(r, theta, seconds, p).height - eye.y,
      model: p,
      eyeHeight: eye.y,
      eyeRadius: r,
      eyeTheta: theta,
      cos,
      sin,
      seconds,
      focal,
      projection,
      units,
      clipNear: host.near / units,
      horizontalMargin: Math.hypot(projection[0], 1 + Math.abs(projection[8])),
      verticalMargin: Math.hypot(projection[5], 1 + Math.abs(projection[9])),
      planetRadius: planet.ringDetail.radiusMeters,
      quality: planet.ringDetail.options.particleQuality,
      rotate: debugFeatures.rotation !== false,
      planetShadow: debugFeatures.planetShadow !== false,
    };
    const volume = debugFeatures.volumetricIce !== false && !ring.debugView;
    u.uIceLayer.value.set(-frame.layer, volume ? p.scaleHeight : 0);
    for (const bin of active) {
      const size = Math.sqrt(candidatesPerChunk / Math.max(1e-16, p.maxBase * bin.numberPerDepth));
      const local = chunkOpticalDepthBound(
        Math.max(p.innerRadius, insideRadius - size),
        Math.min(p.outerRadius, insideRadius + size),
        p,
      );
      const density = Math.max(1e-16, local * bin.numberPerDepth);
      // Limit the search by both the local population estimate and the
      // number of chunks. This keeps work bounded across dense bands
      // without turning an entire size bin off at a boundary.
      const maxChunkReach = 0.5 * size * (Math.sqrt((4 * budget) / candidatesPerChunk) - 2);
      const reachByBudget = Math.min(maxChunkReach, Math.sqrt(budget / (Math.PI * density)));
      const peakReach = reachByBudget * (1 + 1.6 * lifted * smoothstep(1, 5, bin.max));
      const radius = Math.min(maxDistance(bin), Math.hypot(peakReach, vertical));
      if (radius <= distance) continue;
      const reach = Math.sqrt(Math.max(0, radius ** 2 - vertical ** 2));
      physical.uPRBins.value[bin.index].w = radius;
      eachChunk(r, theta, reach, size, seconds, p, (chunk, phase) => {
        if (!this.chunkVisible(chunk, phase, frame, RING_PARTICLE_BOUND * bin.max)) return;
        for (const candidate of this.candidates(chunk, bin, p)) {
          this.put(candidate, phase, radius, frame);
        }
      });
    }
    // Resolve a sparse sample of the remaining haze into individual grains.
    // Keep the search bounded and the same orbital chunk IDs across frames.
    const grains = (range, cell, seed) => {
      if (distance >= range) return;
      const reach = Math.sqrt(range ** 2 - vertical ** 2);
      eachChunk(r, theta, reach, cell, seconds, p, (chunk, phase) => {
        if (!this.chunkVisible(chunk, phase, frame, 0)) return;
        const id = hashPair(hashPair(p.seed ^ seed, chunk.radialIndex), chunk.angularIndex);
        this.put(
          {
            particleId: id,
            initialOrbitalPosition: {
              r: mix(chunk.r1, chunk.r2, hash01(id, 1)),
              theta: mix(chunk.theta1, chunk.theta2, hash01(id, 2)),
            },
            radius: 0,
            verticalOffset: p.scaleHeight * mix(-2, 2, hash01(id, 3)),
            materialSeed: id,
          },
          phase,
          range,
          frame,
          true,
        );
      });
    };
    grains(dustRange, dustCell, 0x58f38ded);
    if (volume) grains(300, 10, 0xd573b4ca);
    commitBatch(this.sprites);
    this.present = this.sprites.count > 0;
    for (const batch of this.rocks.values()) {
      commitBatch(batch);
      this.present ||= batch.count > 0;
    }
  }

  chunkVisible(chunk, phase, frame, padding) {
    const { eyeRadius, eyeTheta, cos, sin, model } = frame;
    const radius = (chunk.r1 + chunk.r2) * 0.5;
    const angle = wrapAngle((chunk.theta1 + chunk.theta2) * 0.5 + phase - eyeTheta);
    const radial = radius - eyeRadius - 2 * radius * Math.sin(0.5 * angle) ** 2;
    const tangent = radius * Math.sin(angle);
    const { center } = this.chunkBounds;
    center.x = radial * cos - tangent * sin;
    center.z = radial * sin + tangent * cos;
    const halfArc = 0.5 * chunk.r2 * (chunk.theta2 - chunk.theta1);
    const halfWidth = 0.5 * (chunk.r2 - chunk.r1) + halfArc;
    const extent = Math.abs(radius - eyeRadius) + chunk.r2 * Math.abs(angle) + halfWidth;
    const local = extent < frame.clearance;
    center.y = local ? frame.layer : -frame.eyeHeight;
    const height = local
      ? 4 * model.scaleHeight + model.bendSlopeBound * extent
      : model.halfThickness;
    this.chunkBounds.radius = Math.hypot(halfWidth, height) + padding;
    return this.frustum.intersectsSphere(this.chunkBounds);
  }

  put(particle, phase, range, frame, dust = false) {
    const { model: p, eyeHeight, eyeRadius, eyeTheta, cos, sin, seconds } = frame;
    if (frame.aboveLayer > range && (!p.hasPeaks || hash01(particle.particleId, 73) >= 0.35))
      return;
    const { r } = particle.initialOrbitalPosition;
    const theta = wrapAngle(particle.initialOrbitalPosition.theta + phase),
      a = wrapAngle(theta - eyeTheta);
    const radial = r - eyeRadius - 2 * r * Math.sin(0.5 * a) ** 2,
      tangent = r * Math.sin(a);
    if (
      radial ** 2 + tangent ** 2 > range ** 2 ||
      Math.abs(particle.verticalOffset) > 4 * p.scaleHeight
    )
      return;
    // Reject candidates beyond the horizontal part of the stochastic
    // budget boundary before computing their potentially expensive lift.
    if (
      !dust &&
      radial ** 2 + tangent ** 2 > 0.64 * range ** 2 &&
      hash01(particle.particleId, 72) >=
        1 - smoothstep(0.8 * range, range, Math.hypot(radial, tangent))
    )
      return;
    const bound = RING_PARTICLE_BOUND * particle.radius;
    const x = radial * cos - tangent * sin,
      z = radial * sin + tangent * cos;
    if (!dust && range < frame.clearance) {
      const error = p.bendSlopeBound * (Math.abs(r - eyeRadius) + r * Math.abs(a));
      const y = frame.layer + particle.verticalOffset;
      if (Math.abs(y) > range + error) return;
      this.chunkBounds.center.set(x, y, z);
      this.chunkBounds.radius = bound + error;
      if (!this.frustum.intersectsSphere(this.chunkBounds)) return;
    }
    const surface = ringSurface(r, theta, seconds, p);
    const height =
      surface.height + sampleRingParticleVerticalOffset(particle, r, theta, seconds, p);
    const h = height - eyeHeight;
    const distance = Math.hypot(radial, tangent, h);
    const rangeWeight = 1 - smoothstep(0.8 * range, range, distance);
    const dustOpacity = dust
      ? rangeWeight * (range < dustRange ? smoothstep(0, 3, distance) : smoothstep(100, 450, distance))
      : 0;
    if (dust ? dustOpacity <= 0 : hash01(particle.particleId, 72) >= rangeWeight) return;
    this.offset.set(x, h, z);
    const view = this.view.copy(this.offset).applyMatrix4(this.uniforms.uRingToView.value);
    const { clipNear, focal, horizontalMargin, planetRadius, projection, units, verticalMargin } =
      frame;
    const depth = -view.z / units;
    if (depth + bound <= clipNear) return;
    const width = bound * units;
    if (
      Math.abs(view.x * projection[0] + view.z * projection[8]) >
        -view.z + width * horizontalMargin ||
      Math.abs(view.y * projection[5] + view.z * projection[9]) > -view.z + width * verticalMargin
    )
      return;
    const diameter = (2 * particle.radius * focal) / Math.max(clipNear, depth);
    const threshold = hash01(particle.particleId, 18);
    const reachesNear = depth - bound <= clipNear;
    if (
      !dust &&
      !reachesNear &&
      threshold >= smoothstep(0.8 * visiblePixels, 1.2 * visiblePixels, diameter)
    )
      return;
    const tau = ringOpticalDepth(r, theta, seconds, p);
    if (dust ? threshold >= 1 - Math.exp(-18 * tau) : particle.mark >= tau) return;
    const shadow = this.stellarLight(
      p,
      r,
      height,
      theta,
      seconds,
      surface,
      tau,
      planetRadius,
      frame.planetShadow,
    );
    // A stable threshold partitions transitional coverage between the same
    // particle's representations. There is no overlap with the slab or a
    // second mesh while the particle crosses a projection threshold.
    const transition = (pixels) => threshold < smoothstep(0.8 * pixels, 1.2 * pixels, diameter);
    const mesh = !dust && (reachesNear || transition(meshPixels));
    const level = 1 + Number(transition(mediumMeshPixels)) + Number(transition(detailedMeshPixels));
    const shape = dust ? null : particleShape(particle.shapeSeed, frame.quality);
    const batch = mesh ? this.batch(level, shape) : this.sprites;
    ensureCapacity(batch);
    const index = batch.count++;
    const geometry = batch.geometry;
    geometry
      .getAttribute(mesh ? 'aCentre' : 'position')
      .setXYZ(index, this.offset.x, this.offset.y, this.offset.z);
    const id = particle.particleId;
    const { color, family } = ringParticleMaterial(
      r,
      particle.materialSeed,
      p,
      (2 * Math.max(depth, clipNear)) / focal,
    );
    const brightness = 0.85 + 0.3 * hash01(id, 66);
    geometry
      .getAttribute('aMaterial')
      .setXYZW(
        index,
        Math.min(1, color[0] * brightness),
        Math.min(1, color[1] * brightness),
        Math.min(1, color[2] * brightness),
        family,
      );
    geometry.getAttribute('aIce').setXYZ(index, particle.radius, shadow, hash01(id, 67));
    const peak = p.hasPeaks && range >= frame.clearance ? verticalPeakField(r, theta, seconds, p) : null;
    geometry
      .getAttribute('aIcePath')
      .setXYZW(index, height - surface.height, tau, peak?.peakHeight ?? 0, peak?.peakFraction ?? 0);
    const q = dust
      ? this.rotation.identity()
      : particleRotation(id, frame.rotate ? seconds : 0, this.rotation, this.spin, this.spinAxis);
    geometry.getAttribute('aRotation').setXYZW(index, q.x, q.y, q.z, q.w);
    geometry.getAttribute('aShapeFamily').setX(index, shape?.family ?? 0);
    if (mesh) geometry.getAttribute('aLod').setX(index, level);
    else {
      const axes = shape?.spriteAxes;
      geometry
        .getAttribute('aSilhouette')
        .setXYZW(
          index,
          axes?.[0] ?? 1,
          axes?.[1] ?? 1,
          axes?.[2] ?? 1,
          shape ? hash01(shape.seed, 65) : 0,
        );
      let size = dust ? mix(0.38, 0.82, hash01(id, 4) ** 2) : 0;
      if (dust && range < dustRange) size = Math.min(2, size * Math.max(1, (0.02 * focal) / depth));
      geometry.getAttribute('aDust').setXY(index, size, dustOpacity * 0.85);
    }
  }

  stellarLight(p, r, height, theta, seconds, surface, tau, planetRadius, planetShadow) {
    const point = this.ringPoint;
    point[0] = r * Math.cos(theta);
    point[1] = height;
    point[2] = r * Math.sin(theta);
    const shadow = planetShadow
      ? planetShadowOnRing(point, this.sunDirection, planetRadius, p.starAngularRadius)
      : 1;
    if (shadow === 0) return 0;
    const elevation = this.sunDirection.reduce(
      (sum, component, i) => sum + component * surface.normal[i],
      0,
    );
    const h = ((height - surface.height) * Math.sign(elevation)) / p.scaleHeight;
    // Approximate the Gaussian upper-tail probability by a logistic CDF.
    const overburden = 1 / (1 + Math.exp(1.5976 * h + 0.07056 * h ** 3));
    return (
      shadow *
      verticalStructureShadow(r, theta, height, seconds, this.sunDirection, p) *
      Math.exp((-tau * overburden) / Math.max(RING_GRAZING_LIGHT_COSINE, Math.abs(elevation)))
    );
  }

  render(renderer, target, { ringLight, output, depthTest, depthWrite }) {
    if (!this.present) return;
    this.uniforms.uRingLight.value = ringLight;
    this.uniforms.uRingOutput.value = output;
    this.spriteMaterial.depthTest = this.fragmentMaterial.depthTest = depthTest;
    this.fragmentMaterial.depthWrite = depthWrite;
    renderer.setRenderTarget(target);
    renderer.autoClear = false;
    renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.sprites.geometry.dispose();
    for (const batch of this.rocks.values()) batch.geometry.dispose();
    for (const mat of this.materials) mat.dispose();
    this.scene.clear();
    this.rocks.clear();
    this.cache.clear();
    this.present = false;
  }
}
