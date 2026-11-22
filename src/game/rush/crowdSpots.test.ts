import { describe, expect, it } from "vitest";
import { ROOMS, ROOM_OF } from "../data/rooms";
import { PAD_TYPES, SLOT_POS, TANKS } from "../data/tanks";
import type { SlotId } from "../types";
import { ATRIUM_OBSTACLES, HALL1_OBSTACLES, REEF_VIEW_FACES, crossesObstacle, doorEast, doorWest, insideRoom } from "../world";
import { browseSpots, crowdRoute, crowdSpots, crowdWalkable, hasDepthNeighbour } from "./crowdSpots";

describe("cosmetic Rush Hour viewing geometry", () => {
  it("caches safe rows spaced at least 70 cm apart on every non-wing pad", () => {
    for (const room of ROOMS) if (!room.wing) for (const slot of room.pads) for (const type of PAD_TYPES[slot]) {
      const spots = crowdSpots(slot, type);
      expect(crowdSpots(slot, type)).toBe(spots);
      expect(spots.length, `${slot}:${type}`).toBeGreaterThan(0);
      for (let i = 0; i < spots.length; i++) {
        const p = spots[i];
        expect(insideRoom(p), p.id).toBe(true);
        expect(crowdWalkable(p.x, p.z, [{ slot, type }]), p.id).toBe(true);
        expect(p.room).toBe(ROOM_OF[slot]);
        for (const r of [...HALL1_OBSTACLES, ...ATRIUM_OBSTACLES]) expect(crossesObstacle(p, p, r), p.id).toBe(false);
        for (let door = 1; door <= 3; door++) {
          expect(Math.hypot(p.x - doorWest(door).x, p.z - doorWest(door).z)).toBeGreaterThanOrEqual(1);
          expect(Math.hypot(p.x - doorEast(door).x, p.z - doorEast(door).z)).toBeGreaterThanOrEqual(1);
        }
        for (let j = i + 1; j < spots.length; j++) expect(Math.hypot(p.x - spots[j].x, p.z - spots[j].z)).toBeGreaterThanOrEqual(0.7 - 1e-8);
      }
    }
  });

  it("provides two rows 80 cm apart and enough safe overflow for a one-tank rush", () => {
    const front = SLOT_POS.A.z + TANKS.small.d / 2 + 0.7;
    const rows = crowdSpots("A", "small");
    expect(rows.some((p) => Math.abs(p.z - front) < 1e-8)).toBe(true);
    expect(rows.some((p) => Math.abs(p.z - front - 0.8) < 1e-8)).toBe(true);
    const first = rows.filter((p) => Math.abs(p.z - front) < 1e-8);
    const second = rows.filter((p) => Math.abs(p.z - front - 0.8) < 1e-8);
    const spacing = 0.7;
    expect(second.some((p) => first.some((q) => Math.abs(Math.abs(p.x - q.x) - spacing / 2) < 1e-8))).toBe(true);
    expect(first.some((p) => Math.abs(p.x - SLOT_POS.A.x) > TANKS.small.w / 2)).toBe(true);
    expect(rows.length + browseSpots(0).length).toBeGreaterThanOrEqual(18);
    for (let room = 0; room <= 3; room++) {
      const browse = browseSpots(room);
      expect(browseSpots(room)).toBe(browse);
      expect(browse.length).toBeGreaterThan(0);
      for (let i = 0; i < browse.length; i++) {
        expect(insideRoom(browse[i])).toBe(true);
        expect(crowdWalkable(browse[i].x, browse[i].z, [])).toBe(true);
        for (let j = i + 1; j < browse.length; j++) expect(Math.hypot(browse[i].x - browse[j].x, browse[i].z - browse[j].z)).toBeGreaterThanOrEqual(0.7 - 1e-8);
      }
    }
  });

  it("recognizes occupied spots in the other screen-depth row", () => {
    const spot = { id: "a", room: 0, browse: false, x: 0, z: 0 };
    expect(hasDepthNeighbour(spot, [{ ...spot, id: "b", x: 0.3, z: 0.8 }])).toBe(true);
    expect(hasDepthNeighbour(spot, [{ ...spot, id: "c", x: 0.5, z: 0.8 }])).toBe(false);
  });

  it("uses all four shared reef faces", () => {
    const spots = crowdSpots("I", "reef");
    for (const corner of REEF_VIEW_FACES) expect(spots.some((p) => Math.hypot(p.x - corner.x, p.z - corner.z) < 0.9)).toBe(true);
    expect(spots.some((p) => p.x < 34.5)).toBe(true);
    expect(spots.some((p) => p.x > 41.4)).toBe(true);
    expect(spots.some((p) => p.z < -3.15)).toBe(true);
    expect(spots.some((p) => p.z > 1.25)).toBe(true);
  });

  it("keeps cosmetic routes clear of tanks, furniture, walls, and benches", () => {
    const tanks = [{ slot: "A" as SlotId, type: "small" as const }, { slot: "B" as SlotId, type: "big" as const }];
    for (const goal of [...crowdSpots("A", "small"), ...crowdSpots("B", "big"), ...browseSpots(0)]) {
      const path = crowdRoute({ x: -5.3, z: 1.5 }, goal, tanks);
      expect(path.at(-1)).toEqual(goal);
      let from = { x: -5.3, z: 1.5 };
      for (const point of path) {
        for (let n = 1; n <= 20; n++) {
          const f = n / 20;
          expect(crowdWalkable(from.x + (point.x - from.x) * f, from.z + (point.z - from.z) * f, tanks, true), goal.id).toBe(true);
        }
        from = point;
      }
    }
    expect(crowdWalkable(-6, 1.5, tanks)).toBe(false);
    expect(crowdWalkable(-6, 1.5, tanks, true)).toBe(true);
    expect(crowdWalkable(-6, 0, tanks, true)).toBe(false);
    expect(crowdWalkable(-2.6, -2.4, tanks, true)).toBe(false);
  });
});
