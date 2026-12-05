import * as THREE from 'three';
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
  smoothstep,
  TAU,
  wrapAngle,
} from './ringPhysics.js';

// The continuous slab retains material outside the per-bin geometry budget.
const candidatesPerFrame = 24_000;
const candidatesPerChunk = 24;
const maxCachedChunks = 6000;
const variants = 8;
const visiblePixels = PARTICLE_LOD_THRESHOLDS[0];
const meshPixels = 24;
const detailedMeshPixels = 100;
// Subpixel grains are already integrated into the optical slab. A sparse
// sample gives their light a visible texture around and beyond the ship.
const dustRange = 10_000;
const dustCell = 150;
// Includes the largest possible stretching and noise in particleGeometry.
const rockBound = 2;
const flatOrigin = new THREE.Vector3();
const ICE_LIGHT = /* glsl */ `
${TONEMAP_GLSL}
uniform vec3 uSunView, uIceColor;
uniform float uAlbedo, uRoughness, uSunIntensity, uAmbient, uExposure, uRingOutput;
vec3 iceColor(float light, float tint) {
  vec3 color = uIceColor * (0.85 + 0.30 * tint) * uAlbedo * uSunIntensity * uExposure
    * (light + uAmbient * 0.08);
  if (uRingOutput != 1.0) color = aces(color * 0.85);
  if (uRingOutput == 0.0) color = linearToSrgb(color);
  return color;
}
`;

const VERTEX = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform mat4 uRingToView;
uniform float uUnitsPerMetre, uPixelScale;
attribute vec3 aIce; // radius (m), stellar light, material sample
#ifdef ICE_SPRITE
${ICE_LIGHT}
attribute vec2 aDust; // apparent diameter (px) and opacity for distant grains
varying vec3 vColor;
varying float vDiameter;
varying float vPointSize;
varying float vOpacity;
#else
attribute vec3 aCentre;
attribute vec4 aRotation;
varying vec3 vNormal;
varying vec2 vLight;
varying vec3 vViewCentre;
vec3 rotateIce(vec3 p, vec4 q) { return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p); }
#endif
void main() {
  #ifdef ICE_SPRITE
    vec4 viewOffset = uRingToView * vec4(position, 1.0);
    vDiameter = uPixelScale * (2.0 * aIce.x) * uUnitsPerMetre / max(-viewOffset.z, 1e-12);
    // Keep nearby rocks at their projected size and make the distant spots finer.
    float distance = length(viewOffset.xyz) / uUnitsPerMetre;
    float shrink = smoothstep(100.0, 500.0, distance)
      * (1.0 - smoothstep(8.0, ${(0.8 * meshPixels).toFixed(1)}, vDiameter));
    vDiameter *= mix(1.0, mix(0.42, 0.9, aIce.z * aIce.z), shrink);
    vDiameter = max(vDiameter, aDust.x);
    vOpacity = aDust.x > 0.0 ? aDust.y : 1.0;
    vPointSize = max(2.0, vDiameter + 1.0);
    gl_PointSize = vPointSize;
    // Evaluate the integrated spherical phase once per spot.
    float diffuse = 0.25 * (1.0 + dot(uSunView, normalize(-viewOffset.xyz)));
    vColor = iceColor(diffuse * aIce.y, aIce.z);
  #else
    vec3 offset = aCentre + aIce.x * rotateIce(position, aRotation);
    vec4 viewOffset = uRingToView * vec4(offset, 1.0);
    vViewCentre = (uRingToView * vec4(aCentre, 1.0)).xyz;
    vNormal = mat3(uRingToView) * rotateIce(normal, aRotation) / uUnitsPerMetre;
    vLight = aIce.yz;
  #endif
  gl_Position = projectionMatrix * viewOffset;
  #include <logdepthbuf_vertex>
}
`;

const FRAGMENT = /* glsl */ `
#include <logdepthbuf_pars_fragment>
#ifdef ICE_SPRITE
varying vec3 vColor;
varying float vDiameter;
varying float vPointSize;
varying float vOpacity;
#else
${ICE_LIGHT}
varying vec3 vNormal;
varying vec2 vLight;
varying vec3 vViewCentre;
#endif
void main() {
  #ifdef ICE_SPRITE
    vec2 pixels = (gl_PointCoord - 0.5) * vPointSize;
    float radiusPx = 0.5 * vDiameter;
    float alpha = radiusPx < 0.5 ? 3.14159265 * radiusPx * radiusPx
      * max(0.0, 1.0 - abs(pixels.x)) * max(0.0, 1.0 - abs(pixels.y))
      : 1.0 - smoothstep(radiusPx - 0.5, radiusPx + 0.5, length(pixels));
    if (alpha <= 0.0) discard;
    gl_FragColor = vec4(vColor, alpha * vOpacity);
  #else
    vec3 normal = normalize(vNormal);
    float diffuse = max(dot(normal, uSunView), 0.0);
    vec3 halfway = normalize(normalize(-vViewCentre) + uSunView + vec3(1e-6));
    float specular = (1.0 - uRoughness) * 0.15 * pow(max(dot(normal, halfway), 0.0), mix(64.0, 4.0, uRoughness));
    gl_FragColor = vec4(iceColor((diffuse + specular) * vLight.x, vLight.y), 1.0);
  #endif
  #include <logdepthbuf_fragment>
}
`;

// Seeded trilinear value noise with zero-slope lattice interpolation. Its
// convex interpolation keeps the requested [-1, 1] deformation bound.
function noise3D(x, y, z, seed) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = smoothstep(0, 1, x - ix),
    fy = smoothstep(0, 1, y - iy),
    fz = smoothstep(0, 1, z - iz);
  const a = (dx, dy, dz) => 2 * hash01(seed, ix + dx, iy + dy, iz + dz) - 1;
  return mix(
    mix(mix(a(0, 0, 0), a(1, 0, 0), fx), mix(a(0, 1, 0), a(1, 1, 0), fx), fy),
    mix(mix(a(0, 0, 1), a(1, 0, 1), fx), mix(a(0, 1, 1), a(1, 1, 1), fx), fy),
    fz,
  );
}

export function particleGeometry(radius, shapeSeed, subdivision) {
  // Three's detail parameter subdivides each edge into (detail + 1) segments.
  const geometry = new THREE.IcosahedronGeometry(1, 2 ** subdivision - 1);
  const positions = geometry.getAttribute('position');
  const scale = [0, 1, 2].map((i) => 0.7 + 0.6 * hash01(shapeSeed, i));
  const volumeScale = Math.cbrt(scale[0] * scale[1] * scale[2]);
  const offset = [3, 4, 5].map((i) => 31 * hash01(shapeSeed, i));
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i),
      z = positions.getZ(i);
    const noise = (frequency) =>
      noise3D(
        frequency * x + offset[0],
        frequency * y + offset[1],
        frequency * z + offset[2],
        shapeSeed,
      );
    const length =
      (radius * (1 + 0.12 * noise(3) + 0.06 * noise(7) + 0.02 * noise(17))) / volumeScale;
    positions.setXYZ(i, length * x * scale[0], length * y * scale[1], length * z * scale[2]);
  }
  geometry.computeVertexNormals();
  return geometry;
}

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
  if (batch.instanced) grow('aRotation', 4);
  else grow('aDust', 2);
}

function commitBatch(batch) {
  const { object, geometry, count, instanced } = batch;
  object.visible = count > 0;
  if (instanced) geometry.instanceCount = count;
  else geometry.setDrawRange(0, count);
  if (!count) return;
  for (const name of instanced ? ['aCentre', 'aIce', 'aRotation'] : ['position', 'aIce', 'aDust']) {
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
  uRingToView: { value: new THREE.Matrix4() },
  uSunView: { value: new THREE.Vector3() },
  uIceColor: { value: new THREE.Vector3() },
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
    this.offset = new THREE.Vector3();
    this.view = new THREE.Vector3();
    this.frustum = new THREE.Frustum();
    this.projection = new THREE.Matrix4();
    this.chunkBounds = new THREE.Sphere();
    this.rotation = new THREE.Quaternion();
    this.inverseTilt = new THREE.Quaternion();
    this.euler = new THREE.Euler();
    this.cache = new Map();
    this.model = null;
    this.present = false;
  }

  get materials() {
    return [this.spriteMaterial, this.fragmentMaterial];
  }

  batch(level, seed) {
    const shape = seed % variants,
      key = level * variants + shape;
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
    const { model: p, eye, uniforms: physical } = ring;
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
    u.uIceColor.value.fromArray(p.iceColor);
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
    const frame = {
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
    };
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
      const radius = Math.min(maxDistance(bin), Math.hypot(reachByBudget, vertical));
      if (radius <= distance) continue;
      const reach = Math.sqrt(Math.max(0, radius ** 2 - vertical ** 2));
      physical.uPRBins.value[bin.index].w = radius;
      eachChunk(r, theta, reach, size, seconds, p, (chunk, phase) => {
        if (!this.chunkVisible(chunk, phase, frame, rockBound * bin.max)) return;
        for (const candidate of this.candidates(chunk, bin, p)) {
          this.put(candidate, phase, radius, frame);
        }
      });
    }
    if (distance < dustRange) {
      const reach = Math.sqrt(dustRange ** 2 - vertical ** 2);
      eachChunk(r, theta, reach, dustCell, seconds, p, (chunk, phase) => {
        if (!this.chunkVisible(chunk, phase, frame, 0)) return;
        const id = hashPair(hashPair(p.seed ^ 0x58f38ded, chunk.radialIndex), chunk.angularIndex);
        this.put({
          particleId: id,
          initialOrbitalPosition: {
            r: mix(chunk.r1, chunk.r2, hash01(id, 1)),
            theta: mix(chunk.theta1, chunk.theta2, hash01(id, 2)),
          },
          radius: 0,
          verticalOffset: p.scaleHeight * mix(-2, 2, hash01(id, 3)),
          materialSeed: id,
        }, phase, dustRange, frame, true);
      });
    }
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
    this.chunkBounds.radius =
      Math.hypot(0.5 * (chunk.r2 - chunk.r1) + halfArc, model.halfThickness) + padding;
    return this.frustum.intersectsSphere(this.chunkBounds);
  }

  put(particle, phase, range, frame, dust = false) {
    const { model: p, eyeHeight, eyeRadius, eyeTheta, cos, sin, seconds } = frame;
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
    const surface = ringSurface(r, theta, seconds, p);
    const height = surface.height + particle.verticalOffset;
    const h = height - eyeHeight;
    const distance = Math.hypot(radial, tangent, h);
    const rangeWeight = 1 - smoothstep(0.8 * range, range, distance);
    const dustOpacity = dust ? rangeWeight * smoothstep(100, 450, distance) : 0;
    if (dust ? dustOpacity <= 0 : hash01(particle.particleId, 72) >= rangeWeight) return;
    this.offset.set(radial * cos - tangent * sin, h, radial * sin + tangent * cos);
    const view = this.view.copy(this.offset).applyMatrix4(this.uniforms.uRingToView.value);
    const { clipNear, focal, horizontalMargin, planetRadius, projection, units, verticalMargin } =
      frame;
    const depth = -view.z / units;
    const bound = rockBound * particle.radius;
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
      !dust && !reachesNear &&
      threshold >= smoothstep(0.8 * visiblePixels, 1.2 * visiblePixels, diameter)
    )
      return;
    const tau = ringOpticalDepth(r, theta, seconds, p);
    if (dust ? threshold >= 1 - Math.exp(-18 * tau) : particle.mark >= tau) return;
    const shadow = this.stellarLight(particle, p, r, height, theta, surface, tau, planetRadius);
    // A point vanishes when its centre crosses the near plane. Keep the
    // actual mesh when its visible surface can straddle that plane.
    const mesh =
      !dust && (reachesNear || threshold < smoothstep(0.8 * meshPixels, 1.2 * meshPixels, diameter));
    const subdivision =
      threshold < smoothstep(0.8 * detailedMeshPixels, 1.2 * detailedMeshPixels, diameter) ? 2 : 1;
    const batch = mesh ? this.batch(subdivision, particle.shapeSeed) : this.sprites;
    ensureCapacity(batch);
    const index = batch.count++;
    batch.geometry
      .getAttribute(batch.instanced ? 'aCentre' : 'position')
      .setXYZ(index, this.offset.x, this.offset.y, this.offset.z);
    batch.geometry
      .getAttribute('aIce')
      .setXYZ(index, particle.radius, shadow, particle.materialSeed / 2 ** 32);
    if (batch.instanced) {
      const q = this.rotation.setFromEuler(this.euler.set(...particle.rotation));
      batch.geometry.getAttribute('aRotation').setXYZW(index, q.x, q.y, q.z, q.w);
    } else {
      const size = dust ? mix(0.38, 0.82, hash01(particle.particleId, 4) ** 2) : 0;
      batch.geometry.getAttribute('aDust').setXY(index, size, dustOpacity * 0.85);
    }
  }

  stellarLight(particle, p, r, height, theta, surface, tau, planetRadius) {
    flatOrigin.set(r * Math.cos(theta), height, r * Math.sin(theta));
    const along = flatOrigin.dot(this.sun);
    const shadow =
      along >= 0
        ? 1
        : smoothstep(
            0.985,
            1.01,
            Math.sqrt(Math.max(0, flatOrigin.lengthSq() - along * along)) / planetRadius,
          );
    const elevation = this.sun.dot(flatOrigin.fromArray(surface.normal));
    const h = (particle.verticalOffset * Math.sign(elevation)) / p.scaleHeight;
    // Approximate the Gaussian upper-tail probability by a logistic CDF.
    const overburden = 1 / (1 + Math.exp(1.5976 * h + 0.07056 * h ** 3));
    return (
      shadow *
      Math.exp((-tau * overburden) / Math.max(RING_GRAZING_LIGHT_COSINE, Math.abs(elevation)))
    );
  }

  render(renderer, target, { output, depthTest, depthWrite }) {
    if (!this.present) return;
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
    this.cache.clear();
  }
}
