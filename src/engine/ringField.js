export const RING_ICE_RANGE = 500_000;
export const RING_NEAR_METERS = 0.05;

// Distance from a point to the annulus used for camera movement and clipping.
export function ringDistance(eye, inner, outer) {
  const radius = Math.hypot(eye.x, eye.z);
  return Math.hypot(eye.y, Math.max(inner - radius, radius - outer, 0));
}
