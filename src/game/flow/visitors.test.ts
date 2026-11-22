import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buyFish, newModel, newTank, placeFish } from "../logic/model";
import { requestReward, type Request } from "../logic/requests";
import { resetRuntime, rt } from "../runtime";
import { getGame, model, setGame } from "../store";
import { BENCH_FACING, BENCH_FRONT, BENCH_SEAT, ENTRY, SEATS, insideRoom, seatApproach, seatExit } from "../world";
import { crowdWalkable } from "../rush/crowdSpots";
import { answerShow, cancelShow, helped, openRequest, leave, numbersAround, numberSlots, resetVisitors, sampleVisitorCrowdFrame, scripted, seedVisitors, spawnVisitor, stepVisitors, visitorCrowdStats, visitorsTick, walkTo, whatColorChoices } from "./visitors";
import { CROWD_CAP, CROWD_EXTRA, RUSH_QUESTIONS, RUSH_SECONDS } from "../rush/config";
import { newRushState } from "../rush/types";
import { IT_COLOR_PHRASE, NUMBER_PHRASE, PHRASES, type PhraseId } from "../logic/english";
import { makeRng } from "../logic/rng";
import type { ColorId } from "../types";

vi.mock("../../audio/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("./actions", () => ({ openTank: vi.fn() }));
vi.mock("./ask", () => ({
  ask: vi.fn(),
  fastMode: () => false,
  say: vi.fn(async () => undefined),
  speak: vi.fn(async () => undefined),
  wait: vi.fn(async () => undefined)
}));

const request: Request = { kind: "show", color: "orange", fishOnly: true };
const answer = { type: "fish", species: "clownfish" } as const;

function rushAt(remaining = RUSH_SECONDS, id = "rush-1") {
  const m = model();
  const rush = m.rush ?? newRushState();
  setGame({
    model: {
      ...m,
      progress: { ...m.progress, tutorial: "done", freePlay: true, hallOpen: true },
      rush: {
        ...rush, unlocked: true, introSeen: true, phase: "rush",
        event: {
          id, tankIds: ["t1"], ready: ["t1"], prepTotal: 120, remaining,
          result: { ready: 1, eligible: 1, medal: "gold", bonus: 13, newRewards: [] }
        }
      }
    },
    mode: "play", line: null, settingsOpen: false, fade: 0
  });
}

beforeEach(() => {
  vi.stubGlobal("window", { setTimeout: vi.fn() });
  resetRuntime();
  resetVisitors();
  scripted.busy = false;
  const bought = buyFish(newModel(), "clownfish");
  if (!bought.ok) throw new Error(bought.reason);
  const placed = placeFish(bought.m, bought.m.inv.fish[0].id, "t1");
  if (!placed.ok) throw new Error(placed.reason);
  setGame({ model: placed.m, mode: "play", screen: "game", view: "room", request: null, prompt: null, placing: null, stageCard: null });
});

afterEach(() => {
  resetRuntime();
  resetVisitors();
  vi.unstubAllGlobals();
});

describe("visitor and judge answer choices", () => {
  it("offers active colour answers across seeds and active counting answers in both input modes", () => {
    const choices: PhraseId[] = [];
    for (let seed = 1; seed <= 48; seed++) {
      for (const color of Object.keys(IT_COLOR_PHRASE) as ColorId[]) {
        const three = whatColorChoices(color, makeRng(seed));
        expect(three).toHaveLength(3);
        expect(new Set(three).size).toBe(3);
        expect(three).toContain(IT_COLOR_PHRASE[color]);
        choices.push(...three);
      }
    }
    for (let n = 1; n <= 10; n++) {
      const tap = numbersAround(n);
      const speech = numberSlots(n);
      expect(tap).toContain(NUMBER_PHRASE[n]);
      expect(speech).toContain(NUMBER_PHRASE[n]);
      choices.push(...tap, ...speech);
    }
    for (const id of choices) {
      expect(PHRASES[id]).toBeDefined();
      expect(PHRASES[id].key).not.toMatch(/^(in|on|under|by|above)$/i);
      expect(PHRASES[id].en).not.toMatch(/\b(?:Can it|Where is)\b/i);
    }
  });
});

describe("Rush Hour visitors", () => {
  it("brings small arrival units up to the cosmetic limit and leaves naturally without tipping", () => {
    seedVisitors(777);
    rushAt();
    for (let i = 0; i < 3; i++) spawnVisitor("adult", null);
    visitorsTick(0);
    const firstGroup = rt.visitors.filter((v) => v.cosmetic);
    expect(firstGroup.length).toBeGreaterThanOrEqual(1);
    expect(firstGroup.length).toBeLessThanOrEqual(3);
    for (const remaining of [75, 60, 45, 30, 15, 1]) { rushAt(remaining); visitorsTick(0); }
    const crowd = rt.visitors.filter((v) => v.cosmetic);
    expect(crowd.length).toBeLessThanOrEqual(CROWD_EXTRA);
    expect(rt.visitors).toHaveLength(CROWD_CAP);
    expect(crowd.every((v) => !v.request)).toBe(true);
    const coins = model().coins;
    for (const v of crowd) v.seen.push("t1");
    setGame({ model: { ...model(), rush: { ...model().rush!, phase: "results" } } });
    visitorsTick(0);
    expect(crowd.every((v) => v.state === "leave" && v.path.length > 0)).toBe(true);
    expect(model().coins).toBe(coins);
    expect(model().paid.some((key) => key.startsWith("tip:"))).toBe(false);
  });

  it("honours the hard hall cap when other visitors already fill the room", () => {
    rushAt();
    for (let i = 0; i < CROWD_CAP; i++) spawnVisitor("adult", null);
    visitorsTick(0);
    expect(rt.visitors).toHaveLength(CROWD_CAP);
    expect(rt.visitors.some((v) => v.cosmetic)).toBe(false);
  });

  it("spills one-tank arrivals onto browse spots after the soft capacity", () => {
    seedVisitors(777);
    rushAt();
    for (let elapsed = 0; elapsed <= 30; elapsed += 3) {
      rushAt(RUSH_SECONDS - elapsed);
      visitorsTick(0);
    }
    const crowd = rt.visitors.filter((v) => v.cosmetic && v.state !== "leave");
    expect(crowd.filter((v) => v.crowdSpot && !v.crowdSpot.browse).length).toBeLessThanOrEqual(4);
    expect(crowd.filter((v) => v.crowdSpot?.browse).length).toBeGreaterThan(1);
    expect(crowd.every((v) => v.at === "t1")).toBe(true);
  });

  it("builds to 18 by 40 seconds, stays full and replaces departed cosmetics", () => {
    seedVisitors(777);
    rushAt();
    for (let i = 0; i < 3; i++) spawnVisitor("adult", null);
    // Sample real walking, looking and ordinary spawning, with a capable frame rate.
    for (let frame = 0; frame <= 70 * 30; frame++) {
      const elapsed = frame / 30;
      rt.time += 1 / 30;
      if (frame % 30 === 0) rushAt(RUSH_SECONDS - elapsed);
      sampleVisitorCrowdFrame(1 / 60, true);
      stepVisitors(1 / 30);
      visitorsTick(1 / 30);
      if (elapsed >= 40) {
        expect(visitorCrowdStats().active).toBeGreaterThanOrEqual(CROWD_CAP - 2);
        expect(visitorCrowdStats().active).toBeLessThanOrEqual(CROWD_CAP);
        expect(visitorCrowdStats().cosmetic).toBe(CROWD_EXTRA);
      }
    }
    const leavers = rt.visitors.filter((v) => v.cosmetic).slice(0, 3);
    for (const v of leavers) leave(v);
    for (let frame = 0; frame < 18 * 30; frame++) {
      rt.time += 1 / 30;
      if (frame % 30 === 0) rushAt(20 - frame / 30);
      stepVisitors(1 / 30);
      visitorsTick(1 / 30);
      expect(visitorCrowdStats().active).toBeLessThanOrEqual(CROWD_CAP);
    }
    expect(leavers.every((v) => !rt.visitors.includes(v))).toBe(true);
    expect(visitorCrowdStats().cosmetic).toBe(CROWD_EXTRA);
    expect(visitorCrowdStats().active).toBeGreaterThanOrEqual(CROWD_CAP - 2);
  });

  it("reserves distinct first spots for small groups and staggers their door entry", () => {
    seedVisitors(777);
    const second = newTank("other-rush", "small", "B");
    second.fish = [{ id: "other-fish", species: "clownfish" }];
    setGame({ model: { ...model(), tanks: [...model().tanks, second] } });
    rushAt();
    visitorsTick(0);
    let group = rt.visitors.filter((v) => v.cosmetic && v.crowdGroup === rt.visitors.find((v) => v.cosmetic)?.crowdGroup);
    for (let elapsed = 3; group.length < 2 && elapsed < 30; elapsed += 3) {
      const previous = new Set(rt.visitors.map((v) => v.id));
      rushAt(RUSH_SECONDS - elapsed);
      visitorsTick(0);
      const arrivals = rt.visitors.filter((v) => v.cosmetic && !previous.has(v.id));
      for (const v of arrivals) {
        const members = arrivals.filter((other) => other.crowdGroup === v.crowdGroup);
        if (members.length > 1) { group = members; break; }
      }
    }
    expect(group.length).toBeGreaterThanOrEqual(2);
    expect(group.length).toBeLessThanOrEqual(3);
    expect(new Set(group.map((v) => v.at)).size).toBe(1);
    expect(group.every((v) => v.crowdSpot)).toBe(true);
    expect(new Set(group.map((v) => v.crowdSpot!.id)).size).toBe(group.length);
    for (let a = 0; a < group.length; a++) for (let b = a + 1; b < group.length; b++) {
      expect(Math.hypot(group[a].crowdSpot!.x - group[b].crowdSpot!.x, group[a].crowdSpot!.z - group[b].crowdSpot!.z)).toBeGreaterThanOrEqual(0.7 - 1e-6);
    }
    expect(new Set(group.map((v) => v.step)).size).toBe(group.length);
    rt.time += 0.2;
    stepVisitors(0.1);
    expect(group[0].moving).toBe(true);
    expect(group[group.length - 1].moving).toBe(false);
    const positions = group.map((v) => ({ x: v.x, z: v.z }));
    rt.time += 1;
    stepVisitors(0.1);
    expect(new Set(group.map((v, i) => Math.hypot(v.x - positions[i].x, v.z - positions[i].z))).size).toBeGreaterThan(1);
  });

  for (const tankCount of [1, 2]) {
    it(`keeps a settled 15-person rush separated, safe and progressing with ${tankCount} tank(s)`, () => {
      seedVisitors(777);
      if (tankCount === 2) {
        const second = newTank("second-crowd-tank", "small", "B");
        second.fish = [{ id: "second-crowd-fish", species: "clownfish" }];
        setGame({ model: { ...model(), tanks: [...model().tanks, second] } });
      }
      const journeys = new Map<string, { first: number; looks: number; travelled: number; x: number; z: number; state: string; destinations: Set<string> }>();
      let overlapSum = 0, samples = 0, worstOverlap = 0;
      for (let frame = 0; frame <= 75 * 30; frame++) {
        const elapsed = frame / 30;
        rt.time += 1 / 30;
        if (frame % 30 === 0) rushAt(RUSH_SECONDS - elapsed);
        sampleVisitorCrowdFrame(1 / 60, true);
        stepVisitors(1 / 30);
        visitorsTick(1 / 30);
        for (const v of rt.visitors) {
          if (!v.cosmetic || v.state === "leave" || v.state === "gone") continue;
          let journey = journeys.get(v.id);
          if (!journey) {
            journey = { first: elapsed, looks: 0, travelled: 0, x: v.x, z: v.z, state: "", destinations: new Set() };
            journeys.set(v.id, journey);
          }
          journey.travelled += Math.hypot(v.x - journey.x, v.z - journey.z);
          journey.x = v.x; journey.z = v.z;
          if (v.state === "look" && journey.state !== "look") journey.looks++;
          journey.state = v.state;
          if (v.at) journey.destinations.add(v.at);
          if (insideRoom(v)) expect(crowdWalkable(v.x, v.z, model().tanks, true)).toBe(true);
          if (v.state === "look") expect(insideRoom(v)).toBe(true);
        }
        if (elapsed >= 40 && frame % 30 === 0) {
          const stats = visitorCrowdStats();
          expect(stats.cosmetic).toBe(CROWD_EXTRA);
          overlapSum += stats.overlapPairs;
          worstOverlap = Math.max(worstOverlap, stats.overlapPairs);
          samples++;
        }
      }
      expect(overlapSum / samples).toBeLessThan(0.5);
      expect(worstOverlap).toBeLessThanOrEqual(3);
      const settled = [...journeys.values()].filter((journey) => journey.first <= 30);
      expect(settled.length).toBeGreaterThanOrEqual(CROWD_EXTRA);
      expect(settled.every((journey) => journey.looks >= 2 && journey.travelled > 3)).toBe(true);
      if (tankCount === 2) expect(settled.some((journey) => journey.destinations.size === 2)).toBe(true);
    });
  }

  it("lets members of an arrival unit choose different later destinations", () => {
    seedVisitors(777);
    const otherTanks = [newTank("crowd-b", "small", "B"), newTank("crowd-c", "small", "C")];
    otherTanks.forEach((tank, i) => { tank.fish = [{ id: `crowd-fish-${i}`, species: "clownfish" }]; });
    setGame({ model: { ...model(), tanks: [...model().tanks, ...otherTanks] } });
    const firstTargets = new Map<string, string>();
    const groups = new Map<string, Set<string>>();
    let diverged = false;
    const destinations = new Set<string>();
    for (let frame = 0; frame < 90 * 30; frame++) {
      rt.time += 1 / 30;
      if (frame % 30 === 0) rushAt(Math.max(1, RUSH_SECONDS - frame / 30));
      stepVisitors(1 / 30);
      visitorsTick(1 / 30);
      for (const v of rt.visitors) if (v.cosmetic && v.crowdGroup && v.at) {
        if (!firstTargets.has(v.id)) firstTargets.set(v.id, v.at);
        destinations.add(v.at);
        const members = groups.get(v.crowdGroup) ?? new Set<string>();
        members.add(v.id);
        groups.set(v.crowdGroup, members);
      }
      for (const members of groups.values()) {
        if (members.size < 2) continue;
        const live = rt.visitors.filter((v) => members.has(v.id));
        if (live.some((v) => v.at !== firstTargets.get(v.id)) && new Set(live.map((v) => v.at)).size > 1) diverged = true;
      }
    }
    expect(destinations).toEqual(new Set(["t1", "crowd-b", "crowd-c"]));
    for (const members of groups.values()) expect(new Set([...members].map((id) => firstTargets.get(id))).size).toBe(1);
    expect(diverged).toBe(true);
  });

  it("reports close standing pairs on demand while excluding seated and outside visitors", () => {
    const first = spawnVisitor("adult", null);
    const second = spawnVisitor("child", null, { cosmetic: true });
    const seated = spawnVisitor("adult", request, { atBench: true });
    const outside = spawnVisitor("adult", null);
    Object.assign(first, { x: 0, z: 0.5, state: "look", path: [] });
    Object.assign(second, { x: 0.3, z: 0.5, state: "walk", path: [] });
    Object.assign(seated, { x: 0.1, z: 0.5 });
    Object.assign(outside, { x: -7, z: 0.5 });
    expect(visitorCrowdStats().overlapPairs).toBe(1);
    expect(visitorCrowdStats().closestPairDistance).toBeCloseTo(0.3);
    second.x = 1;
    expect(visitorCrowdStats().overlapPairs).toBe(0);
    expect(visitorCrowdStats().closestPairDistance).toBeCloseTo(1);
  });

  it("reduces cosmetics only after their look, preserving requests and scripts", () => {
    rushAt();
    const ordinary = spawnVisitor("adult", request, { atBench: true });
    const character = spawnVisitor("judge", null, { scripted: true });
    spawnVisitor("adult", null, { scripted: true });
    for (let i = 0; i < CROWD_EXTRA; i++) {
      const v = spawnVisitor("child", null, { cosmetic: true });
      Object.assign(v, { state: "look", at: "t1", path: [], until: 100 });
    }
    for (let frame = 0; frame < 201; frame++) sampleVisitorCrowdFrame(0.04, true); // 8 s at 25 fps
    expect(visitorCrowdStats().tier).toBe("moderate");
    visitorsTick(0);
    expect(rt.visitors.filter((v) => v.cosmetic).every((v) => v.state === "look" && v.until === 100)).toBe(true);
    expect(ordinary.request).toBe(request);
    expect(character.scripted).toBe(true);
    rt.time = 101;
    stepVisitors(0);
    expect(rt.visitors.filter((v) => v.cosmetic && v.state === "leave")).toHaveLength(4);
    expect(ordinary.state).toBe("sit");
    expect(ordinary.request).toBe(request);
    expect(character.state).toBe("walk");
    visitorsTick(0);
    expect(rt.visitors).toHaveLength(18); // Visible leavers are still counted, never deleted.
  });

  it("cleans up visitors and runtime tracking across several consecutive rushes", () => {
    for (let event = 0; event < 3; event++) {
      const ordinary = rt.visitors.filter((v) => !v.cosmetic).length;
      for (let i = ordinary; i < 3; i++) spawnVisitor("adult", null);
      for (const elapsed of [0, 8, 16, 24, 32, 40]) {
        rushAt(RUSH_SECONDS - elapsed, `repeat-${event}`);
        visitorsTick(0);
      }
      expect(visitorCrowdStats().active).toBe(CROWD_CAP);
      for (let frame = 0; frame < 20 * 30; frame++) {
        rt.time += 1 / 30;
        stepVisitors(1 / 30);
      }
      expect(visitorCrowdStats().reactionTimers).toBeGreaterThan(0);
      setGame({ model: { ...model(), rush: { ...model().rush!, phase: "waiting", event: null } } });
      visitorsTick(0);
      for (let frame = 0; frame < 45 * 30; frame++) {
        rt.time += 1 / 30;
        stepVisitors(1 / 30);
      }
      expect(visitorCrowdStats()).toMatchObject({ cosmetic: 0, reactionTimers: 0, trackedCosmetics: 0 });
    }
  });

  it("reserves normal arrival and English-question capacity even with a full cosmetic crowd", () => {
    rushAt();
    for (let i = 0; i < CROWD_EXTRA; i++) spawnVisitor("child", null, { cosmetic: true });
    rt.spawnClock = rt.nextSpawn;
    visitorsTick(0);
    expect(rt.visitors.filter((v) => !v.cosmetic)).toHaveLength(1);
    rushAt(60);
    visitorsTick(0);
    expect(rt.visitors.some((v) => !v.cosmetic && v.request)).toBe(true);
    expect(rt.visitors.length).toBeLessThanOrEqual(CROWD_CAP);
  });

  it("chooses open Gallery and Atrium destinations on demand, excluding closed rooms and the tunnel", () => {
    const m = model();
    const gallery = newTank("gallery-rush", "cylinder", "F");
    const atrium = newTank("atrium-rush", "reef", "I");
    const tunnel = newTank("tunnel-rush", "sharks", "L");
    gallery.fish = [{ id: "jelly-rush", species: "moonjelly" }];
    atrium.fish = [{ id: "reef-rush", species: "clownfish" }];
    tunnel.fish = [{ id: "shark-rush", species: "blacktip" }];
    setGame({ model: { ...m, tanks: [...m.tanks, gallery, atrium, tunnel], progress: { ...m.progress, galleryOpen: true, atriumOpen: true, tunnelOpen: true } } });
    rushAt();
    visitorsTick(0);
    rushAt(1);
    visitorsTick(0);
    const crowd = rt.visitors.filter((visitor) => visitor.cosmetic);
    expect(crowd.every((v) => v.plan.length === 0)).toBe(true);
    expect(new Set(crowd.map((v) => v.at))).toEqual(new Set(["t1", gallery.id, atrium.id]));
    resetRuntime();
    resetVisitors();
    setGame({ model: { ...model(), progress: { ...model().progress, galleryOpen: false, atriumOpen: false } } });
    visitorsTick(0);
    const v = rt.visitors.find((visitor) => visitor.cosmetic)!;
    expect(v.plan).toEqual([]);
    expect(v.at).toBe("t1");
  });

  it("defensively prevents cosmetic requests and help rewards while ordinary tips still pay", async () => {
    const cosmetic = spawnVisitor("adult", request, { cosmetic: true });
    expect(cosmetic.request).toBeNull();
    cosmetic.seen.push("t1");
    const coins = model().coins;
    await helped(cosmetic, request, "t1");
    leave(cosmetic);
    expect(model().coins).toBe(coins);
    expect(model().stats.helped).toBe(0);
    const ordinary = spawnVisitor("adult", null);
    ordinary.seen.push("t1");
    leave(ordinary);
    expect(model().coins).toBeGreaterThan(coins);
  });

  it("persists the short-question offer budget across runtime reloads without awarding coins", () => {
    const coins = model().coins;
    rushAt(60);
    visitorsTick(0);
    let offered = rt.visitors.find((v) => v.request);
    expect(offered).toBeDefined();
    expect(offered!.cosmetic).toBe(false);
    expect(offered!.request!.kind).toBe("chatLike");
    leave(offered!);
    rushAt(30);
    visitorsTick(0);
    offered = rt.visitors.find((v) => v.request);
    expect(offered).toBeDefined();
    expect(model().paid.filter((key) => key.startsWith("rush-1:question:"))).toHaveLength(RUSH_QUESTIONS);
    expect(model().coins).toBe(coins);
    resetRuntime();
    resetVisitors();
    rushAt(1);
    visitorsTick(0);
    expect(rt.visitors.some((v) => v.request)).toBe(false);
    expect(model().coins).toBe(coins);
  });
});

function walkingVisitor(req: Request | null = request, scriptedVisitor = false) {
  const v = spawnVisitor("child", req, { scripted: scriptedVisitor });
  v.x = ENTRY.x;
  v.z = ENTRY.z;
  stepVisitors(0);
  return v;
}

describe("walking visitor request lifecycle", () => {
  it("stops an eligible walker, keeps it facing the player, and pays once despite repeated taps", async () => {
    const v = walkingVisitor();
    const other = walkingVisitor();
    const coins = model().coins;
    const reward = requestReward(request, model().tanks[0]);
    expect(getGame().waiting?.id).toBe(v.id);

    const conversation = openRequest(v.id);
    const stopped = { x: v.x, z: v.z };
    expect(v.state).toBe("help");
    expect(v.path).toEqual([]);
    expect(v.moving).toBe(false);
    expect(v.yaw).toBeCloseTo(Math.atan2(rt.camera.pos.x - v.x, rt.camera.pos.z - v.z));
    expect(getGame().waiting).toBeNull();

    await openRequest(v.id);
    await openRequest(other.id);
    stepVisitors(100);
    expect({ x: v.x, z: v.z }).toEqual(stopped);
    expect(v.state).toBe("help");
    expect(getGame().request?.visitorId).toBe(v.id);
    expect(answerShow(answer, "t1", {})).toBe(true);
    expect(answerShow(answer, "t1", {})).toBe(false);
    await conversation;

    expect(v.state).toBe("leave");
    expect(v.helped).toBe(true);
    expect(model().coins).toBe(coins + reward);
    expect(model().stats.helped).toBe(1);
    await openRequest(v.id);
    await helped(v, request, "t1");
    expect(model().coins).toBe(coins + reward);
    expect(model().paid.filter((key) => key === `help:${v.id}`)).toHaveLength(1);
  });

  it("resumes a cancelled walking request to a correctly aligned seat and can complete it there", async () => {
    const v = walkingVisitor();
    const coins = model().coins;
    const conversation = openRequest(v.id);
    cancelShow();
    await conversation;
    expect(v.state).toBe("walk");
    expect(v.path.length).toBeGreaterThan(0);
    expect(model().coins).toBe(coins);
    for (let i = 0; i < 1000 && v.state === "walk"; i++) stepVisitors(0.05);
    expect(v.state).toBe("sit");
    expect(v.x).toBe(BENCH_SEAT.x);
    expect(v.z).toBe(BENCH_SEAT.z);
    expect(v.yaw).toBe(BENCH_FACING);
    expect(getGame().waiting?.id).toBe(v.id);

    const seatedConversation = openRequest(v.id);
    expect(answerShow(answer, "t1", {})).toBe(true);
    await seatedConversation;
    expect(v.state).toBe("leave");
    expect(model().stats.helped).toBe(1);
    expect(model().coins).toBe(coins + requestReward(request, model().tanks[0]));
  });

  it("ignores outside, ordinary, and scripted visitors", async () => {
    const outside = spawnVisitor("child", request);
    const ordinary = walkingVisitor(null);
    const scriptedVisitor = walkingVisitor(request, true);
    for (const v of [outside, ordinary, scriptedVisitor]) {
      const path = [...v.path];
      await openRequest(v.id);
      expect(v.state).toBe("walk");
      expect(v.path).toEqual(path);
    }
    expect(getGame().request).toBeNull();
    expect(getGame().waiting).toBeNull();
    expect(model().stats.helped).toBe(0);
  });
});


describe("first tutorial visitor bench movement", () => {
  it("walks in, turns, and sits back in one continuous motion; stands forward before leaving", () => {
    // New-game model and the tutorial's exact child/show-request spawn path.
    const v = spawnVisitor("child", request);
    let previous = { x: v.x, z: v.z };
    let sitFrames = 0;
    for (let i = 0; i < 2000 && v.state !== "sit"; i++) {
      const seatBefore = v.seat;
      stepVisitors(1 / 60);
      expect(Math.hypot(v.x - previous.x, v.z - previous.z)).toBeLessThan(0.04);
      if (v.seat > 0 && v.seat < 1) {
        // Already facing away from the seat, and the hips move back from the first frame.
        expect(Math.abs(v.yaw - BENCH_FACING)).toBeLessThan(0.04);
        expect(v.z).toBe(BENCH_FRONT.z);
        if (seatBefore > 0) expect(v.x).toBeGreaterThanOrEqual(previous.x);
        if (seatBefore > 0 && v.seat < 0.6) expect(v.x).toBeGreaterThan(previous.x);
        sitFrames++;
      }
      previous = { x: v.x, z: v.z };
    }
    expect(sitFrames).toBeGreaterThan(30);
    expect(v.state).toBe("sit");
    expect(v.seat).toBe(1);
    expect(v.x).toBe(BENCH_SEAT.x);
    expect(v.request).toEqual(request);
    leave(v);
    // Setting up departure also preserves the actual seated position.
    expect(v.x).toBe(BENCH_SEAT.x);
    while (v.seat > 0) {
      stepVisitors(1 / 60);
      expect(Math.hypot(v.x - previous.x, v.z - previous.z)).toBeLessThan(0.04);
      previous = { x: v.x, z: v.z };
    }
    expect(v.x).toBe(BENCH_FRONT.x);
    expect(v.z).toBe(BENCH_FRONT.z);
  });
});

describe("ordinary seating lifecycle", () => {
  const advance = (seconds: number) => {
    for (let i = 0; i < Math.ceil(seconds * 60); i++) { rt.time += 1 / 60; stepVisitors(1 / 60); }
  };

  it("spreads rest opportunities across the tour, so later-room benches get visitors too", () => {
    const m = model();
    m.tanks.push(newTank("reef", "reef", "I"));
    m.tanks[1].fish = [{ id: "reef-fish", species: "clownfish" }];
    let hallRests = 0, atriumRests = 0, skipped = 0;
    for (let seed = 1; seed <= 80; seed++) {
      rt.visitors = [];
      seedVisitors(seed);
      const v = spawnVisitor("adult", null);
      Object.assign(v, { x: 0, z: 0.9, path: [], state: "look", at: "t1", seen: ["t1"], plan: ["reef"], until: -1 });
      stepVisitors(0);
      if (v.seatId) { hallRests++; continue; }
      Object.assign(v, { x: 38, z: 1.25, path: [], state: "look", at: "reef", seen: ["t1", "reef"], plan: [], until: -1 });
      stepVisitors(0);
      if (v.seatId) atriumRests++;
      else skipped++;
    }
    expect(hallRests).toBeGreaterThan(0);
    expect(atriumRests).toBeGreaterThan(0);
    expect(skipped).toBeGreaterThan(hallRests + atriumRests);
  });

  it("sometimes rests after a tank, resumes sightseeing, and pays the same tips once", async () => {
    seedVisitors(1);
    // A deterministic sweep demonstrates both decisions through the real controller.
    let sat = 0, skipped = 0;
    for (let seed = 1; seed <= 12; seed++) {
      rt.visitors = [];
      seedVisitors(seed);
      const v = spawnVisitor("adult", null);
      Object.assign(v, { x: 0, z: 0.9, path: [], state: "look", at: "t1", seen: ["t1"], plan: ["t1"], until: -1 });
      stepVisitors(0);
      if (!v.seatId) { skipped++; continue; }
      sat++;
      const seat = SEATS.find((s) => s.id === v.seatId)!;
      const before = model().coins;
      advance(8);
      expect(v.state).toBe("sit");
      expect(v.until - rt.time).toBeGreaterThan(0);
      expect(v.until - rt.time).toBeLessThanOrEqual(14);
      expect(v.x).toBe(seat.x);
      expect(v.yaw).toBe(seat.facing);
      await openRequest(v.id);
      expect(getGame().request).toBeNull();
      expect(v.state).toBe("sit");
      rt.time = v.until + 0.01;
      stepVisitors(0);
      expect(v.seatId).toBeUndefined();
      advance(8);
      expect(v.seat).toBe(0);
      expect(v.restDecided).toBe(true);
      leave(v);
      const paid = model().coins;
      expect(paid).toBeGreaterThan(before);
      leave(v);
      expect(model().coins).toBe(paid);
    }
    expect(sat).toBeGreaterThan(0);
    expect(skipped).toBeGreaterThan(0);
  });

  it("carries on when every ordinary seat is already reserved", () => {
    for (const seat of SEATS.filter((s) => s.room === 0 && !s.requestOnly)) {
      const occupied = spawnVisitor("child", null);
      occupied.seatId = seat.id;
    }
    seedVisitors(1);
    const v = spawnVisitor("adult", null);
    Object.assign(v, { x: 0, z: 0.9, path: [], state: "look", at: "t1", seen: ["t1"], plan: ["t1"], until: -1 });
    stepVisitors(0);
    expect(v.seatId).toBeUndefined();
    expect(v.state).toBe("walk");
    expect(v.at).toBe("t1");
    expect(v.path.length).toBeGreaterThan(0);
  });

  for (const seat of SEATS.filter((s) => s.room === 3)) {
    it(`${seat.id}: sits and stands continuously, releasing on leave or reroute`, () => {
      const v = spawnVisitor("child", null);
      Object.assign(v, { ...seat.approach, yaw: seat.facing, seatId: seat.id, path: seatApproach(seat.approach, seat), plan: [], restDecided: true });
      let previous = { x: v.x, z: v.z };
      for (let i = 0; i < 240; i++) {
        advance(1 / 60);
        expect(Math.hypot(v.x - previous.x, v.z - previous.z)).toBeLessThan(0.04);
        previous = { x: v.x, z: v.z };
      }
      expect(v.state).toBe("sit");
      expect(v.seat).toBe(1);
      expect(v.yaw).toBe(seat.facing);
      leave(v);
      expect(v.seatId).toBeUndefined();
      expect(v.path.slice(0, -1)).toEqual(seatExit(v, ENTRY, seat, true));
      advance(1.4);
      expect(v.seat).toBe(0);
      expect(v.state).toBe("leave");

      const walker = spawnVisitor("adult", null);
      Object.assign(walker, { x: seat.front.x, z: (seat.front.z + seat.approach.z) / 2, seatId: seat.id });
      leave(walker);
      expect(walker.seatId).toBeUndefined();
      expect(walker.path[0]).toEqual(seat.approach);
      const rerouted = spawnVisitor("adult", null);
      Object.assign(rerouted, { ...seat.front, seatId: seat.id });
      void walkTo(rerouted, [ENTRY]);
      expect(rerouted.seatId).toBeUndefined();
      expect(rerouted.path[0]).toEqual(seat.approach);
    });
  }
});
