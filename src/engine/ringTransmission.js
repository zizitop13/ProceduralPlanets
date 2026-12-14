import {
  clamp,
  gaussianColumn,
  opticalTransmission,
  ringVerticalProfile,
  ringOpticalDepth,
  TAU,
} from './ringPhysics.js';

export const MAX_RING_PATH_DEPTH = 16;
const INITIAL_VOLUME_SAMPLES = 16;
const MAX_VOLUME_SAMPLES = 64;

/** Homogeneous slab. Finite annuli use finiteVolumeTransmission at grazing angles. */
export function ringTransmission(opticalDepth, cosine) {
  if (opticalDepth <= 0) return 1;
  return Math.max(Math.exp(-MAX_RING_PATH_DEPTH), opticalTransmission(opticalDepth, cosine));
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cylinderInterval(origin, direction, radius) {
  const [x, , z] = origin;
  const [dx, , dz] = direction;
  const a = dx * dx + dz * dz;
  const b = x * dx + z * dz;
  const r = Math.hypot(x, z);
  const c = (r - radius) * (r + radius);
  if (a === 0) return c <= 0 ? [-Infinity, Infinity] : [Infinity, -Infinity];
  const discriminant = b * b - a * c;
  if (discriminant < 0) return [Infinity, -Infinity];
  const q = -b - Math.sign(b || 1) * Math.sqrt(discriminant);
  if (q === 0) return [-b / a, -b / a];
  const t0 = q / a,
    t1 = c / q;
  return [Math.min(t0, t1), Math.max(t0, t1)];
}

/** XZ is the ring plane and +Y is the normal. Distances are in metres. */
export function finiteRingIntervals(origin, direction, p, maxDistance = Infinity) {
  const outer = cylinderInterval(origin, direction, p.outerRadius);
  const inner = cylinderInterval(origin, direction, p.innerRadius);
  let lo = Math.max(0, outer[0]),
    hi = Math.min(maxDistance, outer[1]);
  const y = origin[1],
    dy = direction[1];
  if (dy !== 0) {
    const a = (-p.halfThickness - y) / dy;
    const b = (p.halfThickness - y) / dy;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
  } else if (Math.abs(y) > p.halfThickness) {
    return [];
  }
  if (hi <= lo) return [];
  if (lo >= inner[1] || hi <= inner[0]) return [[lo, hi]];
  return [
    [lo, Math.min(hi, inner[0])],
    [Math.max(lo, inner[1]), hi],
  ].filter(([a, b]) => b > a);
}

export function finiteVolumeTransmission(
  origin,
  direction,
  time,
  p,
  { maxDistance = Infinity, opticalDepthAt = ringOpticalDepth, verticalDensityAt } = {},
) {
  const intervals = finiteRingIntervals(origin, direction, p, maxDistance);
  const extinction = (distance, step) => {
    const x = origin[0] + direction[0] * distance;
    const y = origin[1] + direction[1] * distance;
    const z = origin[2] + direction[2] * distance;
    const r = Math.hypot(x, z),
      theta = Math.atan2(z, x);
    const tau = opticalDepthAt(r, theta, time, p);
    if (verticalDensityAt) return tau * verticalDensityAt(r, theta, y, time, p) * step;
    // A tall peak elsewhere can make the bounding volume thousands of scale
    // heights deep. Integrate both local Gaussians over the entire interval.
    const profile = ringVerticalProfile(r, theta, time, p);
    const half = (0.5 * step * dot(direction, profile.normal)) / profile.normal[1];
    const centre = y - profile.height;
    const peak = centre - profile.peakHeight;
    return (
      tau *
      ((1 - profile.peakFraction) *
        gaussianColumn(centre - half, centre + half, p.scaleHeight, step) +
        profile.peakFraction *
          gaussianColumn(peak - half, peak + half, profile.peakScaleHeight, step))
    );
  };
  let opticalPathDepth = 0;
  for (const [lo, hi] of intervals) {
    let previous = -1;
    for (let count = INITIAL_VOLUME_SAMPLES; count <= MAX_VOLUME_SAMPLES; count *= 2) {
      const step = (hi - lo) / count;
      let sum = 0;
      for (let i = 0; i < count; i++) {
        sum += extinction(lo + (i + 0.5) * step, step);
        if (opticalPathDepth + sum >= MAX_RING_PATH_DEPTH) break;
      }
      if (
        count === MAX_VOLUME_SAMPLES ||
        Math.abs(sum - previous) < 1e-4 ||
        opticalPathDepth + sum >= MAX_RING_PATH_DEPTH
      ) {
        opticalPathDepth = Math.min(MAX_RING_PATH_DEPTH, opticalPathDepth + sum);
        break;
      }
      previous = sum;
    }
    if (opticalPathDepth >= MAX_RING_PATH_DEPTH) break;
  }
  return { opticalPathDepth, transmission: Math.exp(-opticalPathDepth) };
}

export function planetToRingIntersection(
  point,
  direction,
  innerRadius,
  outerRadius,
  distanceToStar = Infinity,
) {
  const distance = -point[1] / direction[1];
  if (!(Math.abs(direction[1]) > 1e-6 && distance > 0 && distance < distanceToStar)) return null;
  const x = point[0] + distance * direction[0],
    z = point[2] + distance * direction[2];
  const radius = Math.hypot(x, z);
  return radius >= innerRadius && radius <= outerRadius
    ? { distance, r: radius, theta: Math.atan2(z, x) }
    : null;
}

const stellarSamples = 8;
const disc = Array.from({ length: stellarSamples }, (_, i) => {
  const angle = TAU * (1 - 1 / ((1 + Math.sqrt(5)) / 2)) * i;
  const r = Math.sqrt((i + 0.5) / stellarSamples);
  return [r * Math.cos(angle), r * Math.sin(angle)];
});

export function ringShadowOnPlanet(point, direction, time, p, options = {}) {
  const { starAngularRadius = 0, distanceToStar = Infinity } = options;
  const toward = (ray) =>
    finiteVolumeTransmission(point, ray, time, p, {
      ...options,
      maxDistance: distanceToStar,
    }).transmission;
  if (starAngularRadius === 0) return toward(direction);
  const [lx, ly, lz] = direction;
  const tangent = Math.abs(ly) < 0.9 ? [-lz, 0, lx] : [ly, -lx, 0];
  const length = Math.hypot(...tangent);
  const [x, y, z] = tangent.map((v) => v / length);
  const bitangent = [ly * z - lz * y, lz * x - lx * z, lx * y - ly * x];
  const r = Math.tan(starAngularRadius);
  return (
    disc.reduce((sum, [a, b]) => {
      const ray = direction.map((v, i) => v + r * (a * [x, y, z][i] + b * bitangent[i]));
      const norm = Math.hypot(...ray);
      return sum + toward(ray.map((v) => v / norm));
    }, 0) / stellarSamples
  );
}

/** Visible unobscured fraction of the stellar disc, with a circular planet silhouette. */
export function planetShadowOnRing(point, sunDirection, planetRadius, starAngularRadius = 0.005) {
  const distance = Math.hypot(...point),
    axial = -dot(point, sunDirection);
  if (axial <= 0) return 1;
  const radius = Math.min(1, planetRadius / distance);
  const separation = Math.acos(clamp(axial / distance, -1, 1));
  const angularRadius = Math.asin(radius);
  // The planet is much larger in angular diameter than the sun at ring radii.
  // Integrate the visible circular stellar segment at the local planet limb.
  const d = separation - angularRadius;
  if (starAngularRadius <= 0) return Number(d > 0);
  const x = clamp(d / starAngularRadius, -1, 1);
  return (Math.acos(-x) + x * Math.sqrt(Math.max(0, 1 - x * x))) / Math.PI;
}

export function compositeRingColour(background, scattered, planetshine, specular, transmission) {
  return background.map(
    (channel, i) => channel * transmission + scattered[i] + planetshine[i] + specular[i],
  );
}
