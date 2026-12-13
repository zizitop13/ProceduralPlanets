import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { fract, hash01, hashPair, mix, smoothstep, TAU } from './ringPhysics.js';

const families = [
  { weight: 0.4, min: 1, max: 1.5 },
  { weight: 0.25, min: 1.2, max: 2 },
  { weight: 0.2, min: 1.8, max: 3 },
  { weight: 0.1, min: 2, max: 3.5 },
  { weight: 0.05, min: 1.5, max: 3 },
];
const variants = new Map();
const counts = {
  low: [6, 4, 3, 2, 1],
  medium: [13, 8, 6, 3, 2],
  high: [26, 16, 13, 6, 3],
};

export const RING_PARTICLE_BOUND = 3;

const direction = (u, v) => {
  const z = 2 * u - 1;
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  return new Vector3(radius * Math.cos(TAU * v), radius * Math.sin(TAU * v), z);
};

export function particleShapeFamily(seed) {
  let choice = hash01(seed, 0x6a2f5b1d);
  for (let family = 0; family < families.length - 1; family++) {
    choice -= families[family].weight;
    if (choice < 0) return family;
  }
  return families.length - 1;
}

export function particleShape(seed, quality = 'medium') {
  const family = particleShapeFamily(seed);
  const available = counts[quality] ?? counts.medium;
  const variant = hashPair(seed, 0x19a27bc3) % available[family];
  const id = 64 * family + variant;
  if (!variants.has(id)) {
    const shapeSeed = hashPair(0xac395d11, id);
    variants.set(id, shapeVariant(id, family, shapeSeed));
  }
  return variants.get(id);
}

function shapeVariant(id, family, seed) {
  const { min, max } = families[family];
  const ratio = mix(min, max, hash01(seed, 1));
  const minor = 1 / ratio;
  const middle = mix(minor, 1, family === 3 ? 0.83 : family === 2 ? 0.18 : hash01(seed, 2));
  const volumeScale = Math.cbrt(middle * minor);
  const axes = [1 / volumeScale, middle / volumeScale, minor / volumeScale];
  const shift = Math.floor(hash01(seed, 3) * 3);
  const rotatedAxes = [...axes.slice(shift), ...axes.slice(0, shift)];
  return { id, family, seed, axes: rotatedAxes, spriteAxes: particleSpriteAxes(rotatedAxes) };
}

// Shoemake's uniform quaternion, followed by deterministic spin in the
// particle's local axes. Modulo before sin/cos keeps time warp stable.
export function particleRotation(particleId, seconds, rotation, spin, axis) {
  const u = hash01(particleId, 45);
  const a = TAU * hash01(particleId, 46);
  const b = TAU * hash01(particleId, 47);
  const lower = Math.sqrt(1 - u),
    upper = Math.sqrt(u);
  rotation.set(lower * Math.sin(a), lower * Math.cos(a), upper * Math.sin(b), upper * Math.cos(b));
  const z = 2 * hash01(particleId, 48) - 1;
  const radius = Math.sqrt(Math.max(0, 1 - z * z));
  const azimuth = TAU * hash01(particleId, 49);
  axis.set(radius * Math.cos(azimuth), radius * Math.sin(azimuth), z);
  const period = particleRotationPeriod(particleId);
  return rotation.multiply(spin.setFromAxisAngle(axis, TAU * fract(seconds / period)));
}

export const particleRotationPeriod = (id) => 10 * 360 ** hash01(id, 50);

function noise3D(x, y, z, seed) {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    iz = Math.floor(z);
  const fx = smoothstep(0, 1, x - ix),
    fy = smoothstep(0, 1, y - iy),
    fz = smoothstep(0, 1, z - iz);
  const at = (dx, dy, dz) => 2 * hash01(seed, ix + dx, iy + dy, iz + dz) - 1;
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), fx), mix(at(0, 1, 0), at(1, 1, 0), fx), fy),
    mix(mix(at(0, 0, 1), at(1, 0, 1), fx), mix(at(0, 1, 1), at(1, 1, 1), fx), fy),
    fz,
  );
}

function aggregateComponents(seed) {
  return Array.from({ length: 2 + Math.floor(4 * hash01(seed, 51)) }, (_, i) => {
    const centre = direction(hash01(seed, i, 52), hash01(seed, i, 53)).multiplyScalar(
      mix(0.2, 0.8, hash01(seed, i, 54)),
    );
    return { centre, radius: mix(0.35, 0.75, hash01(seed, i, 55)) };
  });
}

// The overlapping spheres are combined in a radial envelope. Intersecting
// each with the vertex ray preserves lobes and a watertight shared surface.
function aggregateRadius(ray, components) {
  let radius = 0.62;
  for (const component of components) {
    const projected = component.centre.dot(ray);
    const discriminant = component.radius ** 2 + projected ** 2 - component.centre.lengthSq();
    if (discriminant > 0) radius = Math.max(radius, projected + Math.sqrt(discriminant));
  }
  return radius;
}

function fracturePlanes(seed) {
  return Array.from({ length: 3 + Math.floor(5 * hash01(seed, 71)) }, (_, i) => ({
    normal: direction(hash01(seed, i, 72), hash01(seed, i, 73)),
    offset: mix(0.55, 0.95, hash01(seed, i, 74)),
    brightness: hash01(seed, i, 75),
  }));
}

function fractureMesh(faces, { normal, offset, brightness }) {
  const clipped = [],
    intersections = new Map();
  for (const face of faces) {
    const polygon = [];
    let last = face.vertices.at(-1),
      lastDistance = last.dot(normal) - offset;
    for (const vertex of face.vertices) {
      const distance = vertex.dot(normal) - offset;
      if (lastDistance > 0 !== distance > 0) {
        const point = last.clone().lerp(vertex, lastDistance / (lastDistance - distance));
        polygon.push(point);
        intersections.set(
          point
            .toArray()
            .map((x) => Math.round(x * 1e7))
            .join(','),
          point,
        );
      }
      if (distance <= 0) polygon.push(vertex);
      last = vertex;
      lastDistance = distance;
    }
    if (polygon.length >= 3) clipped.push({ ...face, vertices: polygon });
  }
  if (intersections.size < 3) return clipped;
  const edge = [...intersections.values()];
  const centre = edge
    .reduce((sum, point) => sum.add(point), new Vector3())
    .multiplyScalar(1 / edge.length);
  const u = edge[0].clone().sub(centre).normalize();
  const v = normal.clone().cross(u);
  const sorted = edge
    .map((point) => ({
      point,
      angle: Math.atan2(point.dot(v) - centre.dot(v), point.dot(u) - centre.dot(u)),
    }))
    .sort((a, b) => a.angle - b.angle);
  for (let i = 0; i < sorted.length; i++) {
    clipped.push({
      vertices: [centre, sorted[i].point, sorted[(i + 1) % sorted.length].point],
      fracture: 1 + brightness,
    });
  }
  return clipped;
}

function meshFaces({ family, seed }, level) {
  // Three's detail is edge segments minus one. Levels 1–4 have 80–5120
  // triangles before clipping; cap triangles retain their planar normals.
  const sphere = new IcosahedronGeometry(1, 2 ** level - 1);
  const points = sphere.getAttribute('position');
  const offsets = [41, 42, 43].map((k) => 31 * hash01(seed, k));
  const components = family === 4 ? aggregateComponents(seed) : null;
  let faces = [];
  for (let i = 0; i < points.count; i += 3) {
    const vertices = [];
    for (let j = 0; j < 3; j++) {
      const unit = new Vector3().fromBufferAttribute(points, i + j);
      const noise = (frequency) =>
        noise3D(
          unit.x * frequency + offsets[0],
          unit.y * frequency + offsets[1],
          unit.z * frequency + offsets[2],
          seed,
        );
      const deformation =
        1 + 0.22 * noise(2.5) + 0.12 * noise(5) + 0.06 * noise(11) + 0.03 * noise(23);
      vertices.push(
        unit.multiplyScalar(deformation * (components ? aggregateRadius(unit, components) : 1)),
      );
    }
    faces.push({ vertices, fracture: 0 });
  }
  sphere.dispose();
  if (family === 1) faces = fracturePlanes(seed).reduce(fractureMesh, faces);
  return faces;
}

function geometryVolume(positions) {
  let volume = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = positions.subarray(i, i + 9);
    volume += x0 * (y1 * z2 - z1 * y2) + y0 * (z1 * x2 - x1 * z2) + z0 * (x1 * y2 - y1 * x2);
  }
  return Math.abs(volume) / 6;
}

// Estimate true silhouettes using a rasterised union of projected triangles,
// so concave aggregates are not counted twice. Antipodal projections have
// identical cross-sections, so sample a Fibonacci spiral on one hemisphere.
export function particleProjectedArea(positions, samples = 16, resolution = 40) {
  let area = 0;
  const projected = new Float64Array((positions.length * 2) / 3);
  const mask = new Uint8Array(resolution ** 2);
  for (let i = 0; i < samples; i++) {
    const z = (i + 0.5) / samples;
    const ray = direction((1 + z) / 2, fract(i * 0.618033988749895));
    const u = new Vector3(-ray.y, ray.x, 0).normalize(),
      v = ray.clone().cross(u);
    let extent = 0;
    for (let j = 0, k = 0; j < positions.length; j += 3, k += 2) {
      const x = positions[j],
        y = positions[j + 1],
        z = positions[j + 2];
      projected[k] = u.x * x + u.y * y;
      projected[k + 1] = v.x * x + v.y * y + v.z * z;
      extent = Math.max(extent, Math.abs(projected[k]), Math.abs(projected[k + 1]));
    }
    const pixelsPerUnit = resolution / (2 * extent);
    for (let j = 0; j < projected.length; j++)
      projected[j] = projected[j] * pixelsPerUnit + resolution / 2;
    mask.fill(0);
    let covered = 0;
    for (let j = 0; j < projected.length; j += 6) {
      const ax = projected[j],
        ay = projected[j + 1];
      const bx = projected[j + 2],
        by = projected[j + 3];
      const cx = projected[j + 4],
        cy = projected[j + 5];
      const side = Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
      if (!side) continue;
      const x1 = Math.min(resolution - 1, Math.floor(Math.max(ax, bx, cx)));
      const y1 = Math.min(resolution - 1, Math.floor(Math.max(ay, by, cy)));
      const abx = side * (bx - ax),
        aby = side * (by - ay);
      const bcx = side * (cx - bx),
        bcy = side * (cy - by);
      const cax = side * (ax - cx),
        cay = side * (ay - cy);
      for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= y1; y++) {
        const py = y + 0.5;
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= x1; x++) {
          const index = y * resolution + x;
          if (mask[index]) continue;
          const px = x + 0.5;
          if (
            abx * (py - ay) >= aby * (px - ax) &&
            bcx * (py - by) >= bcy * (px - bx) &&
            cax * (py - cy) >= cay * (px - cx)
          ) {
            mask[index] = 1;
            covered++;
          }
        }
      }
    }
    area += covered / pixelsPerUnit ** 2;
  }
  return area / samples;
}

function spheroidCrossSection([a, b, c]) {
  let sum = 0;
  const samples = 48;
  for (let i = 0; i < samples; i++) {
    const z = (i + 0.5) / samples;
    const ray = direction((1 + z) / 2, fract(i * 0.618033988749895));
    sum += Math.hypot(ray.x / a, ray.y / b, ray.z / c);
  }
  return (Math.PI * a * b * c * sum) / samples;
}

export function particleSpriteAxes(axes) {
  const scale = Math.sqrt(Math.PI / spheroidCrossSection(axes));
  return axes.map((axis) => axis * scale);
}

function smoothIceNormals(geometry, fracture, smoothing) {
  const sums = new Map(),
    keys = [];
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  const normal = new Vector3();
  for (let i = 0; i < positions.count; i++) {
    if (fracture[i]) continue;
    const key = [positions.getX(i), positions.getY(i), positions.getZ(i)]
      .map((x) => Math.round(x * 1e6))
      .join(',');
    keys[i] = key;
    if (!sums.has(key)) sums.set(key, new Vector3());
    sums.get(key).add(normal.fromBufferAttribute(normals, i));
  }
  for (const sum of sums.values()) sum.normalize();
  for (let i = 0; i < positions.count; i++) {
    if (fracture[i]) continue;
    normal.fromBufferAttribute(normals, i).lerp(sums.get(keys[i]), smoothing).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
}

export function particleGeometry(radius, shape, level) {
  if (typeof shape === 'number') shape = particleShape(shape);
  const faces = meshFaces(shape, level);
  const min = new Vector3(Infinity, Infinity, Infinity),
    max = new Vector3(-Infinity, -Infinity, -Infinity);
  for (const { vertices } of faces)
    for (const point of vertices) {
      min.min(point);
      max.max(point);
    }
  const centre = min.clone().add(max).multiplyScalar(0.5);
  const scale = new Vector3(...shape.axes).multiplyScalar(2).divide(max.sub(min));
  const xyz = [],
    fracture = [];
  const point = new Vector3();
  for (const face of faces) {
    const { vertices } = face;
    for (let i = 2; i < vertices.length; i++) {
      for (const index of [0, i - 1, i]) {
        point.copy(vertices[index]).sub(centre).multiply(scale);
        xyz.push(point.x, point.y, point.z);
        fracture.push(face.fracture);
      }
    }
  }
  const positions = new Float32Array(xyz);
  const projectedArea = particleProjectedArea(positions);
  const calibration = radius * Math.sqrt(Math.PI / projectedArea);
  for (let i = 0; i < positions.length; i++) positions[i] *= calibration;
  const volume = geometryVolume(positions);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aFracture', new Float32BufferAttribute(fracture, 1));
  geometry.computeVertexNormals();
  // Rounded ice and aggregates still show their irregular outlines and
  // filtered bump detail. Angular-family fracture caps stay faceted.
  const smoothing = [0.65, 0, 0.5, 0.6, 0.4][shape.family];
  if (smoothing > 0) smoothIceNormals(geometry, fracture, smoothing);
  // Radius in the model is the optical-equivalent sphere radius. Its
  // reference mass uses the separately measured mesh volume and this
  // internal bulk-density correction rather than assuming equal volume.
  geometry.userData = {
    volume,
    densityScale: (4 * Math.PI * radius ** 3) / (3 * volume),
    meanProjectedArea: projectedArea * calibration ** 2,
  };
  return geometry;
}
