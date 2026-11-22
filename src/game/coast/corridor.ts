import type { Vec2 } from "../types";

/** Runtime-only centreline. Updated only when staff choose a route. */
export interface KeeperCorridor {
  active: boolean;
  points: Vec2[];
  leg: number;
  x: number;
  z: number;
  forced?: boolean;
}

// Keeper envelope + penguin envelope + a small anticipation margin.
export const CORRIDOR_RADIUS = 1.17;
export const CORRIDOR_LOOKAHEAD = 3;

export function corridorDistance(c: KeeperCorridor, q: Vec2, progressive = true): number {
  let distance = Infinity, remaining = progressive ? CORRIDOR_LOOKAHEAD : Infinity;
  let ax = progressive ? c.x : c.points[0]?.x, az = progressive ? c.z : c.points[0]?.z;
  if (ax === undefined || az === undefined) return distance;
  for (let i = progressive ? c.leg + 1 : 1; i < c.points.length && remaining > 0; i++) {
    const to = c.points[i], dx = to.x - ax, dz = to.z - az;
    const length = Math.hypot(dx, dz), fraction = Math.min(1, remaining / (length || 1));
    const bx = dx * fraction, bz = dz * fraction;
    const t = Math.max(0, Math.min(1, ((q.x - ax) * bx + (q.z - az) * bz) / (bx * bx + bz * bz || 1)));
    distance = Math.min(distance, Math.hypot(q.x - ax - bx * t, q.z - az - bz * t));
    ax += bx; az += bz; remaining -= length;
  }
  return distance;
}

/** Closest full-route projection and its tangent, used only at a yield decision. */
export function corridorSide(c: KeeperCorridor, q: Vec2) {
  let best = Infinity;
  let result = { x: q.x, z: q.z, tx: 0, tz: 1, side: 1 };
  for (let i = 1; i < c.points.length; i++) {
    const a = c.points[i - 1], b = c.points[i], dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.z - a.z) * dz) / (length * length)));
    const x = a.x + dx * t, z = a.z + dz * t, distance = Math.hypot(q.x - x, q.z - z);
    if (distance < best) {
      best = distance;
      result = { x, z, tx: dx / length, tz: dz / length, side: (q.x - x) * dz - (q.z - z) * dx >= 0 ? 1 : -1 };
    }
  }
  return result;
}
