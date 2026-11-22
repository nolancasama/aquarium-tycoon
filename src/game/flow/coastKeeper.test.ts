import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCoast, stepCoast } from "../coast/coastRuntime";
import { CLEAN_SHOTS, cleanShotAt, keeperRt } from "../coast/keeper";
import { COAST_HALL } from "../data/rooms";
import { coastExhibitShot, COAST_VIEW_SECONDS } from "../coast/view";
import { clean, feed, newModel, newTank } from "../logic/model";
import { resetRuntime, rt } from "../runtime";
import { getGame, model, setGame } from "../store";
import { cleanTank, feedTank } from "./actions";
import { coastCameraTick, coastKeeperTick, frameCoastWaterForQuestion, releaseCoastCamera, setCoastUnderwater, setCoastView, startPenguinCare } from "./coast";

vi.mock("../../audio/audio", () => ({ audio: { play: vi.fn() } }));
vi.mock("../sim", () => ({ dropPellets: vi.fn(), dropPinch: vi.fn() }));
vi.mock("./visitors", () => ({ answerShow: vi.fn(), inspectRequestTank: vi.fn(), openRequest: vi.fn() }));
vi.mock("./ask", () => ({ ask: vi.fn(), say: vi.fn(async () => undefined), speak: vi.fn(async () => undefined) }));

function colony() {
  const m = newModel(), t = newTank("penguin-home", "penguins", "M");
  t.fish = [{ id: "penguin", species: "penguin" }];
  t.decor = [{ id: "station", kind: "penguinFeeder", slot: 1, variant: null }];
  t.food = 10;
  t.clean = 35;
  m.tanks = [t];
  m.progress.tutorial = "done";
  m.progress.coastOpen = true;
  m.progress.coastIntroSeen = true;
  return m;
}

function advance(seconds: number) {
  for (let i = 0; i < Math.ceil(seconds / 0.05); i++) {
    stepCoast(model(), 0.05, true);
    coastKeeperTick();
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("window", { setTimeout: vi.fn(), clearTimeout: vi.fn() });
  clearCoast();
  resetRuntime();
  setGame({ model: colony(), screen: "game", mode: "play", hall: COAST_HALL, view: "room", tankId: null,
    coastView: "penguins", coastUnderwater: false, coastActivity: null, previewAreas: ["coast"],
    settingsOpen: false, stageCard: null, prompt: null, line: null, panel: null, placing: null, toasts: [] });
});

afterEach(() => {
  releaseCoastCamera();
  setGame({ hall: 0 });
  clearCoast();
  resetRuntime();
  vi.unstubAllGlobals();
});

describe("penguin keeper care actions", () => {
  it.each([1366 / 768, 390 / 844])("snaps the first arrival frame, then blends within the Coast at aspect %s", (aspect) => {
    setGame({ coastRevealing: false });
    Object.assign(rt.camera.pos, { x: -200, y: 80, z: 500 });
    Object.assign(rt.camera.target, { x: -220, y: 0, z: 480 });
    coastCameraTick(aspect, 0, true);
    const initial = coastExhibitShot("penguins", aspect, false);
    expect(rt.camera.shot).toEqual(initial);
    Object.assign(rt.camera.pos, initial.pos);
    Object.assign(rt.camera.target, initial.target);
    setCoastUnderwater();
    coastCameraTick(aspect, COAST_VIEW_SECONDS / 2);
    expect(rt.camera.shot).not.toEqual(initial);
    expect(rt.camera.shot).not.toEqual(coastExhibitShot("penguins", aspect, true));
    coastCameraTick(aspect, COAST_VIEW_SECONDS / 2);
    expect(rt.camera.shot).toEqual(coastExhibitShot("penguins", aspect, true));
    setGame({ hall: 0 });
    coastCameraTick(aspect, 0);
    Object.assign(rt.camera.pos, { x: -200, y: 80, z: 500 });
    setGame({ hall: COAST_HALL, coastUnderwater: false });
    coastCameraTick(aspect, 0, true);
    expect(rt.camera.shot).toEqual(initial);
  });

  it("borrows a water/count framing and restores the selected lower gallery, including overlapping requests", () => {
    setGame({ coastUnderwater: true, coastRevealing: false });
    coastCameraTick(1366 / 768, 1);
    const gallery = structuredClone(rt.camera.shot);
    const restoreOld = frameCoastWaterForQuestion();
    const restoreCount = frameCoastWaterForQuestion(true);
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot!.pos.y).toBeGreaterThan(10);
    restoreOld();
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot!.pos.y).toBeGreaterThan(10);
    restoreCount();
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot).toEqual(gallery);
    expect(getGame().coastUnderwater).toBe(true);
    setGame({ hall: 0 });
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot).toBeNull();
  });

  it("guards direct and repeated Feed/Clean actions until one feeding finishes", async () => {
    const before = model(), expected = feed(before, before.tanks[0].id);
    if (!expected.ok) throw new Error(expected.reason);
    await feedTank();
    for (let i = 0; i < 4; i++) {
      await feedTank();
      await cleanTank();
      startPenguinCare("feed");
      startPenguinCare("clean");
    }
    expect(keeperRt.feed.phase).toBe("doorOpening");
    expect(model().tanks[0].food).toBe(10);
    expect(model().tanks[0].clean).toBe(35);
    advance(0.3);
    expect(model().tanks[0].food).toBe(10);
    advance(100);
    expect(keeperRt.feed.phase).toBe("idle");
    expect(model().tanks[0].food).toBe(expected.m.tanks[0].food);
    expect(model().tanks[0].clean).toBe(35);
    expect(model().progress.fedOnce).toBe(true);
    expect(model().coins).toBe(before.coins);
    const settled = model();
    coastKeeperTick();
    expect(model()).toBe(settled);
  });

  it("keeps the existing cleaning maths, applying it once at the end of the montage", async () => {
    const before = model(), expected = clean(before, before.tanks[0].id);
    if (!expected.ok) throw new Error(expected.reason);
    await cleanTank();
    for (let i = 0; i < 4; i++) { await cleanTank(); await feedTank(); }
    advance(4.8);
    expect(keeperRt.clean.phase).toBe("montage");
    expect(model().tanks[0].clean).toBe(35);
    expect(model().tanks[0].food).toBe(10);
    advance(0.3);
    expect(keeperRt.clean.phase).toBe("idle");
    expect(model().tanks[0].clean).toBe(expected.m.tanks[0].clean);
    expect(model().progress.cleanedOnce).toBe(true);
    expect(model().coins).toBe(before.coins);
    setGame({ model: { ...model(), tanks: model().tanks.map((t) => ({ ...t, clean: 70 })) } });
    coastKeeperTick();
    expect(model().tanks[0].clean).toBe(70);
  });

  for (const underwater of [false, true]) {
    it.each([1366 / 768, 1024 / 768, 1024 / 600])(`Clean keeps the selected ${underwater ? "Underwater" : "Penguins"} view and camera for all five cleaners at aspect %s`, async (aspect) => {
      setGame({ coastUnderwater: underwater, coastRevealing: false });
      coastCameraTick(aspect, 1);
      const selected = structuredClone(rt.camera.shot);
      await cleanTank();
      expect(keeperRt.clean.phase).toBe("montage");
      for (const shot of CLEAN_SHOTS) {
        coastCameraTick(aspect, 0.016);
        expect(rt.camera.shot).toEqual(selected);
        expect(getGame().coastUnderwater).toBe(underwater);
        expect(getGame().coastView).toBe("penguins");
        expect(cleanShotAt(keeperRt.clean.elapsed)?.workers).toHaveLength(5);
        expect(keeperRt.clean.frame).toBe(shot.start);
        expect(model().tanks[0].clean).toBe(35);
        advance(1);
      }
      coastCameraTick(aspect, 1);
      expect(keeperRt.clean.phase).toBe("idle");
      expect(rt.camera.shot).toEqual(selected);
    });
  }

  it("switching views by hand during Clean neither restarts nor repeats the montage, and cleans once", async () => {
    const before = model(), expected = clean(before, before.tanks[0].id);
    if (!expected.ok) throw new Error(expected.reason);
    await cleanTank();
    advance(1.5);
    const elapsed = keeperRt.clean.elapsed;
    setCoastUnderwater();
    expect(getGame().coastUnderwater).toBe(true);
    coastCameraTick(1366 / 768, 1);
    expect(keeperRt.clean.elapsed).toBe(elapsed);
    advance(1);
    setCoastView("penguins");
    expect(getGame().coastUnderwater).toBe(false);
    advance(3);
    expect(keeperRt.clean.phase).toBe("idle");
    expect(model().tanks[0].clean).toBe(expected.m.tanks[0].clean);
    advance(2);
    expect(model().tanks[0].clean).toBe(expected.m.tanks[0].clean);
  });

  it("leaving during Clean releases the camera, and the coast view returns unchanged", async () => {
    coastCameraTick(1366 / 768, 1);
    const selected = structuredClone(rt.camera.shot);
    await cleanTank();
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot).toEqual(selected);
    setGame({ hall: 0 });
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot).toBeNull();
    setGame({ hall: COAST_HALL, coastRevealing: false });
    coastCameraTick(1366 / 768, 1);
    expect(rt.camera.shot).toEqual(selected);
  });

  it.each(["feed", "clean"] as const)("settles unfinished %s exactly once when leaving and re-enters idle", async (kind) => {
    const before = model(), expected = (kind === "feed" ? feed : clean)(before, before.tanks[0].id);
    if (!expected.ok) throw new Error(expected.reason);
    await (kind === "feed" ? feedTank() : cleanTank());
    advance(0.1);
    setGame({ hall: 0 });
    coastKeeperTick();
    expect(model().tanks[0].food).toBe(expected.m.tanks[0].food);
    expect(model().tanks[0].clean).toBe(expected.m.tanks[0].clean);
    expect(keeperRt.feed.phase).toBe("idle");
    expect(keeperRt.feed.door).toBe(0);
    expect(keeperRt.clean.phase).toBe("idle");
    const settled = model();
    stepCoast(model(), 0.1, false);
    coastKeeperTick();
    setGame({ hall: COAST_HALL });
    advance(1);
    expect(model()).toBe(settled);
    expect(getGame().coastView).toBe("penguins");
    expect(keeperRt.feed.phase).toBe("idle");
    expect(keeperRt.clean.phase).toBe("idle");
  });

  it.each(["feed", "clean"] as const)("ending a preview during %s preserves the restored model", async (kind) => {
    const snapshot = model();
    setGame({ model: { ...snapshot, progress: { ...snapshot.progress } } });
    await (kind === "feed" ? feedTank() : cleanTank());
    advance(0.1);
    // endPreview restores its snapshot and removes preview access in one store update.
    setGame({ previewAreas: [], model: snapshot });
    coastKeeperTick();
    stepCoast(model(), 0.1, false);
    coastKeeperTick();
    expect(model()).toBe(snapshot);
    expect(model().tanks[0].food).toBe(10);
    expect(model().tanks[0].clean).toBe(35);
    expect(keeperRt.feed.phase).toBe("idle");
    expect(keeperRt.clean.phase).toBe("idle");
  });
});
