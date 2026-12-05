export const RING_FADE_START_METERS = 3000;
export const RING_ROCK_RANGE_METERS = 100;
export const RING_NEAR_METERS = 0.05;

const TAU = 2 * Math.PI;

export function ringDistance(eye, inner, outer) {
  const radius = Math.hypot(eye.x, eye.z);
  return Math.hypot(eye.y, Math.max(inner - radius, radius - outer, 0));
}

function hash(row, column, seed) {
  let value = Math.imul(row, 0x9e3779b1) ^ Math.imul(column, 0x85ebca77) ^ seed;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

// Jittered polar cells tile the entire annulus. Only visit the rows and
// sectors within reach of the viewer, with IDs that wrap at longitude zero.
export function visitRingCells({ eye, inner, outer, planetRadius, mu, seconds, spin, seed },
  { range, spacing, thickness }, visit) {
  const verticalDistance = Math.max(0, Math.abs(eye.y) - thickness / 2);
  if (verticalDistance >= range) return;
  const horizontalRange = Math.sqrt((range - verticalDistance) * (range + verticalDistance));
  const eyeRadius = Math.hypot(eye.x, eye.z);
  const eyeAngle = Math.atan2(eye.z, eye.x);
  const cosEye = Math.cos(eyeAngle);
  const sinEye = Math.sin(eyeAngle);
  const first = Math.floor(Math.max(inner, eyeRadius - horizontalRange) / spacing);
  const last = Math.floor(Math.min(outer, eyeRadius + horizontalRange) / spacing);
  for (let row = first; row <= last; row++) {
    const rowRadius = (row + 0.5) * spacing;
    const sectors = Math.max(1, Math.round(TAU * rowRadius / spacing));
    const sectorAngle = TAU / sectors;
    const phase = ((Math.sqrt(mu / rowRadius ** 3) * seconds + spin) % TAU);
    const center = (eyeAngle - phase) / sectorAngle;
    const halfWidth = (eyeRadius <= horizontalRange ? Math.PI : Math.asin(horizontalRange / eyeRadius)) / sectorAngle;
    const start = Math.floor(center - halfWidth);
    const end = Math.min(start + sectors - 1, Math.floor(center + halfWidth));
    for (let col = start; col <= end; col++) {
      const sector = ((col % sectors) + sectors) % sectors;
      const bits = hash(row, sector, seed);
      const radius = (row + ((bits & 1023) + 0.5) / 1024) * spacing;
      if (radius < inner || radius > outer) continue;
      const angle = (col - center + (((bits >>> 10) & 1023) + 0.5) / 1024) * sectorAngle;
      const height = (((bits >>> 20) & 1023) / 1023 - 0.5) * thickness - eye.y;
      // Avoid subtracting large positions on the GPU. The half-angle keeps
      // even the small radial offset of a distant tangential cell.
      const radial = (radius - eyeRadius) - 2 * radius * Math.sin(angle * 0.5) ** 2;
      const tangent = radius * Math.sin(angle);
      if (radial * radial + tangent * tangent + height * height >= range * range) continue;
      const variation = hash(row, sector, seed ^ 0x62e2ac0d) / 0x100000000;
      visit(radial * cosEye - tangent * sinEye, height, radial * sinEye + tangent * cosEye,
        radius / planetRadius, variation);
    }
  }
}
