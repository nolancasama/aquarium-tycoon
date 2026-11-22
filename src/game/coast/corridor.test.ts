import { afterEach, describe, expect, it } from "vitest";
import { EXHIBITS, PENGUIN_STAFF_DOOR } from "../data/coast";
import { newModel, newTank } from "../logic/model";
import { clearCoast, coastRt, habitatCtx, stepCoast, syncCoast } from "./coastRuntime";
import { consumeKeeperBenefit, KEEPER_CLEARANCE, KEEPER_CONTACT_GAP, KEEPER_DETOUR_AFTER, KEEPER_LEG_WAIT_BUDGET, KEEPER_LEG_WAIT_CAP, KEEPER_REROUTE_BACKOFF, keeperRt, startKeeperFeed, stepKeepers } from "./keeper";
import { landLegClear, newMover, PARAMS, PENGUIN_LAND_SEPARATION, speedCap, stepMover, type MoveCtx } from "./motion";
import type { KeeperCorridor } from "./corridor";

afterEach(clearCoast);

function colony(count: number, slot = 1, decorated = false) {
  const model = newModel(), tank = newTank("coast-penguins", "penguins", "M");
  tank.fish = Array.from({ length: count }, (_, i) => ({ id: `penguin-${i}`, species: "penguin" as const }));
  tank.decor = [{ id: "station", kind: "penguinFeeder", slot, variant: null }];
  if (decorated) for (let i = 0; i < 4; i++) if (i !== slot) tank.decor.push({ id: `decor-${i}`, kind: i % 2 ? "penguinNest" : "penguinRock", slot: i, variant: null });
  model.tanks = [tank]; model.progress.coastIntroSeen = true;
  return model;
}

/** Stable standing fixtures along the actual navigation route, then safe nearby overflow. */
function standOnRoute(model: ReturnType<typeof colony>, count: number) {
  syncCoast(model);
  expect(startKeeperFeed(model)).toBe(true);
  const ex = EXHIBITS.penguins, route = [{ ...PENGUIN_STAFF_DOOR }, ...keeperRt.feed.route];
  const items = habitatCtx(model, "penguins").landItems;
  const points: { x: number; z: number }[] = [];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], d = Math.hypot(b.x - a.x, b.z - a.z);
    for (let s = 0.9; s < d; s += 0.25) {
      const q = { x: a.x + (b.x - a.x) * s / d, z: a.z + (b.z - a.z) * s / d };
      if (landLegClear(ex, q, q, items, 0.35) && points.every((p) => Math.hypot(p.x - q.x, p.z - q.z) >= 1.12)) points.push(q);
    }
  }
  for (let z = -7.5; points.length < count && z < -2; z += 1.15) for (let x = -5; points.length < count && x < 5; x += 1.15) {
    const q = { x, z };
    if (landLegClear(ex, q, q, items, 0.35) && points.every((p) => Math.hypot(p.x - q.x, p.z - q.z) >= 1.12)) points.push(q);
  }
  [...coastRt.animals.values()].forEach(({ m }, i) => Object.assign(m, points[i], { y: ex.land.y, mode: "rest", area: "land", speed: 0, heading: 0, until: 1e9, path: [] }));
}

function simulate(model: ReturnType<typeof colony>, limit = 80) {
  let elapsed = 0, wait = 0, minimumBirdGap = Infinity, minimumKeeperGap = Infinity, maximumStep = 0;
  const ex = EXHIBITS.penguins, items = habitatCtx(model, "penguins").landItems;
  const ate = new Set<string>();
  for (; elapsed < limit && keeperRt.feed.phase !== "idle"; elapsed += 0.05) {
    const before = keeperRt.feed.phase, staff = { x: keeperRt.feed.x, z: keeperRt.feed.z };
    const birds = [...coastRt.animals.values()].map(({ m }) => ({ x: m.x, y: m.y, z: m.z, mode: m.mode, cap: speedCap(m) }));
    stepCoast(model, 0.05, true);
    const phase = String(keeperRt.feed.phase);
    if ((before === "walkOut" || before === "walkBack") && !keeperRt.feed.walking) wait += 0.05;
    expect(Math.hypot(keeperRt.feed.x - staff.x, keeperRt.feed.z - staff.z)).toBeLessThanOrEqual(1.15 * 0.05 + 1e-6);
    const animals = [...coastRt.animals.values()];
    for (let i = 0; i < animals.length; i++) {
      const a = animals[i].m, b = birds[i], moved = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      maximumStep = Math.max(maximumStep, moved);
      const walking = [a.mode, b.mode].every((mode) => mode === "rest" || mode === "walk");
      expect(moved, `displacement ${a.id}: ${b.mode} -> ${a.mode}`).toBeLessThanOrEqual((walking ? PARAMS.penguin.walk : Math.max(b.cap, speedCap(a))) * 0.05 + 1e-6);
      if (a.area === "land" && (a.mode === "rest" || a.mode === "walk")) expect(landLegClear(ex, a, a, items, PARAMS.penguin.body), `geometry ${a.id} ${a.x},${a.z}`).toBe(true);
      if (Math.abs(a.y - ex.land.y) < 0.85 && phase !== "idle" && phase !== "doorClosing") minimumKeeperGap = Math.min(minimumKeeperGap, Math.hypot(a.x - keeperRt.feed.x, a.z - keeperRt.feed.z));
      if (a.feeding?.stage === "eating") ate.add(a.id);
      for (let j = i + 1; j < animals.length; j++) {
        const b = animals[j].m;
        if (a.area === "land" && b.area === "land") minimumBirdGap = Math.min(minimumBirdGap, Math.hypot(a.x - b.x, a.z - b.z));
      }
    }
  }
  return { elapsed: +elapsed.toFixed(2), wait: +wait.toFixed(2), phase: keeperRt.feed.phase, minimumBirdGap, minimumKeeperGap, maximumStep, ate: ate.size };
}

function expectSafeCompletion(result: ReturnType<typeof simulate>) {
  expect(result.phase, JSON.stringify(result)).toBe("idle");
  expect(result.elapsed).toBeLessThan(80);
  expect(result.minimumBirdGap).toBeGreaterThanOrEqual(PENGUIN_LAND_SEPARATION - 1e-6);
  expect(result.minimumKeeperGap).toBeGreaterThanOrEqual(KEEPER_CLEARANCE - 1e-6);
  expect(keeperRt.feed.corridor.active).toBe(false);
  expect(consumeKeeperBenefit("feed")).toBe(true);
  expect(consumeKeeperBenefit("feed")).toBe(false);
}

describe("keeper progressive corridor", () => {
  it("detours around a pinned yielding bird and completes both route legs", () => {
    const model = colony(1), ex = EXHIBITS.penguins;
    expect(startKeeperFeed(model)).toBe(true);
    const f = keeperRt.feed, bird = newMover("pinned", "penguin", ex, 27);
    Object.assign(bird, { x: -3, z: -5, y: ex.land.y, mode: "rest", area: "land", until: 1e9,
      yielding: { spot: null, starts: 0, retry: 1e9, walking: false } });
    Object.assign(f, { x: -3, z: -6, phase: "walkBack", leg: 0, legWait: KEEPER_LEG_WAIT_CAP });
    f.route = [{ x: -3, y: ex.land.y, z: -4 }, { x: -3, y: ex.land.y, z: -3 }];
    f.corridor.forced = true;
    const items = habitatCtx(model, "penguins").landItems;
    let elapsed = 0, closest = Infinity, detoured = false;
    for (; elapsed < KEEPER_LEG_WAIT_CAP + KEEPER_DETOUR_AFTER + 6 && f.phase === "walkBack"; elapsed += 0.05) {
      const x = f.x, z = f.z;
      stepKeepers(model, 0.05, [bird]); // The bird is pinned: no yield candidate can move it.
      closest = Math.min(closest, Math.hypot(f.x - bird.x, f.z - bird.z));
      detoured ||= Math.abs(f.x + 3) > 1e-6;
      expect(Math.hypot(f.x - x, f.z - z)).toBeLessThanOrEqual(1.15 * 0.05 + 1e-6);
      expect(landLegClear(ex, f, f, items, 0.7)).toBe(true);
    }
    expect(f.phase).toBe("doorClosing");
    expect(f.leg).toBe(2);
    expect(detoured).toBe(true);
    expect(closest).toBeGreaterThanOrEqual(KEEPER_CONTACT_GAP - 1e-6);
    expect(elapsed).toBeLessThan(KEEPER_LEG_WAIT_CAP + KEEPER_DETOUR_AFTER + 6);
  });
  it("backs off failed reroutes and forces a yielding bird aside at the wait cap", () => {
    const model = colony(1), ex = EXHIBITS.penguins;
    expect(startKeeperFeed(model)).toBe(true);
    const f = keeperRt.feed, bird = newMover("boxed", "penguin", ex, 27);
    const goal = f.route[0];
    Object.assign(bird, goal, { mode: "rest", area: "land", until: 1e9, yielding: { spot: null, starts: 0, retry: 1e9, walking: false } });
    f.phase = "walkBack"; f.route = [goal]; f.leg = 0;
    f.corridor.points = [{ x: f.x, z: f.z }, goal]; f.corridor.leg = 0;
    const staff = { x: f.x, z: f.z, active: true, r: KEEPER_CLEARANCE };
    const ctx: MoveCtx = { time: 0, landItems: habitatCtx(model, "penguins").landItems, toy: null, movers: [bird], corridor: f.corridor, staff };
    let lastAttempt = -Infinity, previousAttempts = 0, forcedAt = -1, closest = Infinity, keeperOnLand = false;
    for (let i = 0; i < 500 && f.phase === "walkBack"; i++) {
      const before = { x: f.x, z: f.z, bx: bird.x, bz: bird.z };
      stepKeepers(model, 0.05, [bird]);
      staff.x = f.x; staff.z = f.z; ctx.time += 0.05;
      stepMover(bird, ex, 0.05, ctx);
      if (f.rerouteAttempts !== previousAttempts) {
        expect(ctx.time - lastAttempt).toBeGreaterThanOrEqual(KEEPER_REROUTE_BACKOFF - 1e-6);
        lastAttempt = ctx.time; previousAttempts = f.rerouteAttempts;
      }
      if (f.corridor.forced && forcedAt < 0) forcedAt = ctx.time;
      closest = Math.min(closest, Math.hypot(f.x - bird.x, f.z - bird.z));
      expect(Math.hypot(f.x - before.x, f.z - before.z)).toBeLessThanOrEqual(1.15 * 0.05 + 1e-6);
      expect(Math.hypot(bird.x - before.bx, bird.z - before.bz)).toBeLessThanOrEqual(PARAMS.penguin.walk * 0.05 + 1e-6);
      expect(landLegClear(ex, bird, bird, ctx.landItems, PARAMS.penguin.body)).toBe(true);
      const clearLand = landLegClear(ex, f, f, ctx.landItems, 0.7);
      if (keeperOnLand) expect(clearLand).toBe(true);
      keeperOnLand ||= clearLand; // The authored staff threshold starts outside the land shelf.
    }
    expect(previousAttempts).toBeGreaterThan(1);
    expect(forcedAt).toBeGreaterThanOrEqual(KEEPER_LEG_WAIT_CAP);
    expect(f.phase).toBe("doorClosing");
    expect(ctx.time - forcedAt).toBeLessThan(5);
    expect(closest).toBeGreaterThan(0.5);
  });
  it("caps grace for an immobile bird occupying the work point, choosing a safe close approach", () => {
    const model = colony(1);
    expect(startKeeperFeed(model)).toBe(true);
    const goal = keeperRt.feed.route.at(-1)!;
    const bird = newMover("immobile", "penguin", EXHIBITS.penguins, 27);
    Object.assign(bird, goal, { mode: "rest", area: "land", until: 1e9 });
    let elapsed = 0, maxLegWait = 0;
    for (; elapsed < 60 && keeperRt.feed.phase !== "idle"; elapsed += 0.05) {
      stepKeepers(model, 0.05, [bird]);
      maxLegWait = Math.max(maxLegWait, keeperRt.feed.legWait);
    }
    expect(keeperRt.feed.phase).toBe("idle");
    expect(maxLegWait).toBeLessThanOrEqual(KEEPER_LEG_WAIT_BUDGET + 0.1);
    expect(keeperRt.feed.totalWait).toBeLessThanOrEqual(2 * KEEPER_LEG_WAIT_BUDGET + 0.1);
    expect(keeperRt.feed.corridor.active).toBe(false);
  });

  it("anticipates a walking bird entering the local corridor and releases it after staff pass", () => {
    const ex = EXHIBITS.penguins, m = newMover("incoming", "penguin", ex, 72, 0);
    Object.assign(m, { x: -4.4, z: -6, y: ex.land.y, area: "land", mode: "walk", heading: Math.PI / 2, speed: 0.42, path: [{ x: -2, z: -6, y: ex.land.y }] });
    const corridor: KeeperCorridor = { active: true, points: [{ x: -3, z: -8 }, { x: -3, z: -2 }], x: -3, z: -8, leg: 0 };
    const ctx: MoveCtx = { time: 0, landItems: [], toy: null, movers: [m], corridor };
    stepMover(m, ex, 0.05, ctx);
    expect(m.yielding).toBeDefined();
    corridor.active = false; ctx.time += 0.05;
    stepMover(m, ex, 0.05, ctx);
    expect(m.yielding).toBeUndefined();
  });

  it("asks a standing bird to move only when the keeper's lookahead reaches it", () => {
    const ex = EXHIBITS.penguins, m = newMover("later", "penguin", ex, 72, 0);
    Object.assign(m, { x: -3, z: -2.5, y: ex.land.y, area: "land", mode: "rest", until: 1e9, speed: 0, path: [] });
    const corridor: KeeperCorridor = { active: true, points: [{ x: -3, z: -8 }, { x: -3, z: -2 }], x: -3, z: -8, leg: 0 };
    const ctx: MoveCtx = { time: 0, landItems: [], toy: null, movers: [m], corridor };
    stepMover(m, ex, 0.05, ctx);
    expect(m.yielding).toBeUndefined();
    expect(m.mode).toBe("rest");
    corridor.z = -4.5; ctx.time += 0.05;
    stepMover(m, ex, 0.05, ctx);
    expect(m.yielding).toBeDefined();
  });

  it("leaves distant resting birds and swimmers doing their own activity during the outward walk", () => {
    const model = colony(3);
    standOnRoute(model, 3);
    const animals = [...coastRt.animals.values()], far = animals[1].m, swimmer = animals[2].m;
    Object.assign(far, { x: -5.2, z: -7.4, y: EXHIBITS.penguins.land.y, mode: "rest", area: "land", until: 1e9, path: [] });
    Object.assign(swimmer, { x: -3.6, z: 2.7, y: 1.05, mode: "swim", area: "water", heading: Math.PI / 2, speed: 0.9, boutEnd: 1e9, nextBreath: 1e9, path: [{ x: 1.85, y: 1.05, z: 2.7 }] });
    let swimmerDistance = 0;
    for (let i = 0; i < 500 && (keeperRt.feed.phase === "doorOpening" || keeperRt.feed.phase === "walkOut"); i++) {
      const x = swimmer.x, z = swimmer.z;
      stepCoast(model, 0.05, true);
      swimmerDistance += Math.hypot(swimmer.x - x, swimmer.z - z);
      expect(far.mode).toBe("rest");
      expect(far.x).toBe(-5.2); expect(far.z).toBe(-7.4);
      expect(swimmer.mode).toBe("swim");
    }
    expect(swimmerDistance).toBeGreaterThan(1);
    expect(keeperRt.feed.phase).toBe("tip");
  });

  it.each([1, 3, 5, 6])("finishes both legs around %s standing penguins with much less waiting than baseline", (count) => {
    const model = colony(count), before = JSON.stringify(model);
    standOnRoute(model, count);
    const result = simulate(model);
    expectSafeCompletion(result);
    const baseline = { 1: 6.1, 3: 5.1, 5: 99.2, 6: 99.2 }[count]!;
    expect(result.wait, JSON.stringify(result)).toBeLessThan(baseline * 0.7);
    expect(JSON.stringify(model)).toBe(before);
  });

  it.each([0, 1, 2, 3].flatMap((slot) => [false, true].map((decorated) => ({ slot, decorated }))))("finishes at every station slot, including fully occupied decoration slots: $slot / $decorated", ({ slot, decorated }) => {
    const model = colony(6, slot, decorated);
    standOnRoute(model, 6);
    expectSafeCompletion(simulate(model));
  });

  it("finishes six back-to-back feeds and preserves each penguin's three-fish meal", () => {
    const model = colony(6), before = JSON.stringify(model);
    standOnRoute(model, 6);
    for (let feed = 0; feed < 6; feed++) {
      if (feed) expect(startKeeperFeed(model)).toBe(true);
      expectSafeCompletion(simulate(model));
      for (let i = 0; i < 6000 && [...coastRt.animals.values()].some(({ m }) => m.feeding); i++) stepCoast(model, 0.05, true);
      expect(coastRt.stationFood?.fish).toBe(0);
      expect([...coastRt.animals.values()].every(({ m }) => !m.feeding)).toBe(true);
      expect(JSON.stringify(model)).toBe(before);
    }
  });
});
