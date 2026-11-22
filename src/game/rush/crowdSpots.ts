import { DOOR_W, DOOR_Z, ROOMS, ROOM_OF } from "../data/rooms";
import { PAD_TYPES, SLOT_FACING, SLOT_POS, TANKS } from "../data/tanks";
import type { TankRec } from "../logic/model";
import type { SlotId, TankType, Vec2 } from "../types";
import { ATRIUM_OBSTACLES, BENCH_FOOTPRINT, ENTRY, HALL1_OBSTACLES, OUTSIDE, PICO, REEF_VIEW_FACES, crossesObstacle, doorEast, doorWest, hallOfX, route, type WalkObstacle } from "../world";

export interface CrowdSpot extends Vec2 {
  id: string;
  room: number;
  browse: boolean;
}

type CrowdTank = Pick<TankRec, "slot" | "type">;
const spotCache = new Map<string, readonly CrowdSpot[]>();
const browseCache = new Map<number, readonly CrowdSpot[]>();
const footprintCache = new Map<SlotId, Map<TankType, WalkObstacle>>();
const COUNTER: WalkObstacle = { minX: PICO.x - 1.25, maxX: PICO.x + 1.25, minZ: PICO.z - 1.25, maxZ: PICO.z + 0.55 };
const BENCH_BODY: WalkObstacle = { minX: BENCH_FOOTPRINT.minX - 0.3, maxX: BENCH_FOOTPRINT.maxX + 0.3, minZ: BENCH_FOOTPRINT.minZ - 0.3, maxZ: BENCH_FOOTPRINT.maxZ + 0.3 };
const FIXED: readonly WalkObstacle[] = [...HALL1_OBSTACLES, ...ATRIUM_OBSTACLES, COUNTER, BENCH_BODY];
const inRect = (x: number, z: number, r: WalkObstacle) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;

/** Cached expanded footprints: callers may use this from the allocation-free steering pass. */
function footprint(slot: SlotId, type: TankType): WalkObstacle {
  let byType = footprintCache.get(slot);
  if (!byType) { byType = new Map(); footprintCache.set(slot, byType); }
  let r = byType.get(type);
  if (!r) {
    const p = SLOT_POS[slot], tank = TANKS[type], a = SLOT_FACING[slot];
    const halfX = Math.abs(Math.cos(a)) * tank.w / 2 + Math.abs(Math.sin(a)) * (tank.d / 2 + (tank.bulge ?? 0));
    const halfZ = Math.abs(Math.sin(a)) * tank.w / 2 + Math.abs(Math.cos(a)) * (tank.d / 2 + (tank.bulge ?? 0));
    r = { minX: p.x - halfX - 0.3, maxX: p.x + halfX + 0.3, minZ: p.z - halfZ - 0.3, maxZ: p.z + halfZ + 0.3 };
    byType.set(type, r);
  }
  return r;
}

// Geometry caches contain no reservations or visitor state and survive runtime resets.
const PAD_FOOTPRINTS: WalkObstacle[] = [];
for (const room of ROOMS) if (!room.wing) for (const slot of room.pads) {
  for (const type of PAD_TYPES[slot]) PAD_FOOTPRINTS.push(footprint(slot, type));
}

function floorContains(x: number, z: number, doorwayAllowed: boolean): boolean {
  const room = ROOMS[hallOfX(x)];
  if (!room || room.wing) return false;
  const b = room.bounds;
  if (x >= b.minX + 0.4 && x <= b.maxX - 0.4 && z >= b.minZ + 0.4 && z <= b.maxZ - 0.4) return true;
  if (!doorwayAllowed || Math.abs(z - DOOR_Z) > DOOR_W / 2 - 0.15) return false;
  return x >= OUTSIDE.x - 0.4 && x <= ROOMS[3].bounds.maxX - 0.4;
}

/** No visitor arrays, vectors, or scratch objects are allocated by this check. */
export function crowdWalkable(x: number, z: number, tanks: readonly CrowdTank[], doorwayAllowed = false): boolean {
  if (!floorContains(x, z, doorwayAllowed)) return false;
  for (let i = 0; i < FIXED.length; i++) if (inRect(x, z, FIXED[i])) return false;
  for (let i = 0; i < tanks.length; i++) {
    const t = tanks[i];
    if (!ROOMS[ROOM_OF[t.slot]]?.wing && inRect(x, z, footprint(t.slot, t.type))) return false;
  }
  return true;
}

function spotAllowed(x: number, z: number): boolean {
  if (!floorContains(x, z, false)) return false;
  for (const r of FIXED) if (inRect(x, z, r)) return false;
  for (const r of PAD_FOOTPRINTS) if (inRect(x, z, r)) return false;
  // Reserve both the bench approach and the entrance's through lane.
  if (x >= 2.85 && x <= BENCH_FOOTPRINT.maxX + 0.35 && z >= ENTRY.z - 0.35 && z <= 3.8) return false;
  if (hallOfX(x) === 0 && Math.abs(z - ENTRY.z) < 0.45) return false;
  if (Math.hypot(x - ENTRY.x, z - ENTRY.z) < 1) return false;
  for (let room = 1; room <= 3; room++) {
    const west = doorWest(room), east = doorEast(room);
    if (Math.hypot(x - west.x, z - west.z) < 1 || Math.hypot(x - east.x, z - east.z) < 1) return false;
  }
  return true;
}

function addSpot(spots: CrowdSpot[], x: number, z: number, room: number, prefix: string, browse: boolean): void {
  if (!spotAllowed(x, z) || spots.some((p) => Math.hypot(x - p.x, z - p.z) < 0.7 - 1e-8)) return;
  spots.push(Object.freeze({ id: `${prefix}:${spots.length}`, x, z, room, browse }));
}

/** Two stable rows, cached by pad and tank size. No saved data is involved. */
export function crowdSpots(slot: SlotId, type: TankType): readonly CrowdSpot[] {
  const key = `${slot}:${type}`;
  const cached = spotCache.get(key);
  if (cached) return cached;
  const spots: CrowdSpot[] = [], room = ROOM_OF[slot];
  if (!ROOMS[room]?.wing) {
    if (slot === "I") {
      for (let face = 0; face < REEF_VIEW_FACES.length; face++) {
        const a = REEF_VIEW_FACES[face], b = REEF_VIEW_FACES[(face + 1) % REEF_VIEW_FACES.length];
        const dx = b.x - a.x, dz = b.z - a.z, length = Math.hypot(dx, dz);
        const count = Math.floor(length / 0.8);
        for (let row = 0; row < 2; row++) for (let i = 0; i <= count; i++) {
          const f = i / count;
          addSpot(spots, a.x + dx * f + dz / length * row * 0.8, a.z + dz * f - dx / length * row * 0.8, room, key, false);
        }
      }
    } else {
      const tank = TANKS[type], p = SLOT_POS[slot], a = SLOT_FACING[slot];
      const spacing = 0.7, count = Math.max(1, Math.ceil((tank.w + 0.4) / spacing));
      const width = count * spacing;
      for (let row = 0; row < 2; row++) for (let i = 0; i <= count; i++) {
        const localX = -width / 2 + (i + row * 0.5) * spacing;
        const localZ = tank.d / 2 + (tank.bulge ?? 0) + 0.7 + row * 0.8;
        addSpot(spots, p.x + localX * Math.cos(a) + localZ * Math.sin(a), p.z - localX * Math.sin(a) + localZ * Math.cos(a), room, key, false);
      }
    }
  }
  const result = Object.freeze(spots);
  spotCache.set(key, result);
  return result;
}

/** A depth neighbour is in the other row, nearly behind this spot on screen. */
export function hasDepthNeighbour(spot: CrowdSpot, occupied: readonly CrowdSpot[]): boolean {
  return occupied.some((other) => Math.abs(other.x - spot.x) <= 0.35 + 1e-8 && Math.abs(other.z - spot.z) >= 0.7 && Math.abs(other.z - spot.z) <= 0.9);
}

/** Shared room IDs mean overflow visitors cannot reserve the same floor point via different tanks. */
export function browseSpots(room: number): readonly CrowdSpot[] {
  const cached = browseCache.get(room);
  if (cached) return cached;
  const spots: CrowdSpot[] = [], def = ROOMS[room];
  if (def && !def.wing) {
    const b = def.bounds;
    for (const z of [0.65, room === 3 ? 2.9 : 2.55]) for (let x = b.minX + 1.6; x <= b.maxX - 1.5; x += 1.1) {
      addSpot(spots, x, z, room, `browse:${room}`, true);
    }
  }
  const result = Object.freeze(spots);
  browseCache.set(room, result);
  return result;
}

/** A small visibility graph, built only on destination decisions, around the same solid geometry as steering. */
export function crowdRoute(from: Vec2, to: Vec2, tanks: readonly CrowdTank[]): Vec2[] {
  const base = route(from, to), result: Vec2[] = [];
  let previous = from;
  const obstacles = [...FIXED, ...tanks.filter((t) => !ROOMS[ROOM_OF[t.slot]]?.wing).map((t) => footprint(t.slot, t.type))];
  const clear = (a: Vec2, b: Vec2) => !obstacles.some((r) => crossesObstacle(a, b, r));
  for (const goal of base) {
    if (clear(previous, goal)) { result.push(goal); previous = goal; continue; }
    const room = hallOfX(previous.x);
    const points: Vec2[] = [previous, goal];
    for (const r of obstacles) {
      if (r.maxX < ROOMS[room].bounds.minX || r.minX > ROOMS[room].bounds.maxX) continue;
      for (const x of [r.minX - 0.035, r.maxX + 0.035]) for (const z of [r.minZ - 0.035, r.maxZ + 0.035]) {
        if (crowdWalkable(x, z, tanks, true)) points.push({ x, z });
      }
    }
    const distance = points.map(() => Infinity), parent = points.map(() => -1), seen = points.map(() => false);
    distance[0] = 0;
    for (let step = 0; step < points.length; step++) {
      let at = -1;
      for (let i = 0; i < points.length; i++) if (!seen[i] && (at < 0 || distance[i] < distance[at])) at = i;
      if (at < 0 || !Number.isFinite(distance[at]) || at === 1) break;
      seen[at] = true;
      for (let i = 1; i < points.length; i++) if (!seen[i] && clear(points[at], points[i])) {
        const d = distance[at] + Math.hypot(points[i].x - points[at].x, points[i].z - points[at].z);
        if (d < distance[i]) { distance[i] = d; parent[i] = at; }
      }
    }
    if (!Number.isFinite(distance[1])) return [];
    const segment: Vec2[] = [];
    for (let at = 1; at > 0; at = parent[at]) segment.unshift(points[at]);
    result.push(...segment);
    previous = goal;
  }
  return result;
}
