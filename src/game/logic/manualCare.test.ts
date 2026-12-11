import { describe, expect, it } from "vitest";
import {
  AUTOMATION_FROM, buyTank, buyUpgrade, cleanTo, feedBy, grantLegacyAutomation, markCleaned, markFed, newModel,
  placeTank, remodelTank, UPGRADE_PRICE, type Model, type Result
} from "./model";
import { decodeSaveReport, encodeSave } from "./save";
import type { StageId } from "../types";

function ok(r: Result): Model {
  if (!r.ok) throw new Error(r.reason);
  return r.m;
}

const atStage = (stage: number, coins = 1000): Model => {
  const m = newModel();
  return { ...m, coins, progress: { ...m.progress, stage: stage as StageId, tutorial: "done", star: stage >= 6, freePlay: stage >= 6 } };
};

/** A save written before manual care: no manualCare flag, tank upgrades without feeder/cleaner. */
function legacySave(m: Model): string {
  const raw = JSON.parse(encodeSave(m));
  delete raw.model.progress.manualCare;
  delete raw.model.progress.autoCredits;
  for (const t of raw.model.tanks) t.upgrades = { filter: t.upgrades.filter, lamp: t.upgrades.lamp };
  return JSON.stringify(raw);
}

const load = (text: string) => {
  const r = decodeSaveReport(text);
  if (!r.data) throw new Error(r.report.error);
  return r;
};

describe("manual care rules", () => {
  it("a new game has manual care everywhere and no automation", () => {
    const m = newModel();
    expect(m.progress.manualCare).toBe(true);
    expect(m.tanks[0].upgrades).toEqual({ filter: false, lamp: false, feeder: false, cleaner: false });
  });

  it("automation can be bought from Level 4, per tank, without unlocking the Level 8 upgrades", () => {
    expect(AUTOMATION_FROM).toBe(4);
    const early = atStage(3);
    expect(buyUpgrade(early, "t1", "feeder")).toEqual({ ok: false, reason: "locked" });
    let m = atStage(4);
    expect(buyUpgrade(m, "t1", "filter")).toEqual({ ok: false, reason: "locked" });
    m = ok(buyUpgrade(m, "t1", "feeder"));
    expect(m.coins).toBe(1000 - UPGRADE_PRICE.feeder);
    expect(m.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: false });
    // The Level 8 "buy an upgrade" goal is not completed early.
    expect(m.progress.upgraded).toBe(false);
    expect(buyUpgrade(m, "t1", "feeder")).toEqual({ ok: false, reason: "owned" });
    m = ok(buyUpgrade(m, "t1", "cleaner"));
    expect(m.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: true });
    // A second tank is bought separately and starts manual.
    m = ok(buyTank(m, "big"));
    m = ok(placeTank(m, "big", "B"));
    expect(m.tanks[1].upgrades).toMatchObject({ feeder: false, cleaner: false });
  });

  it("automation at Level 8 counts as the upgrade goal", () => {
    const m = ok(buyUpgrade(atStage(8), "t1", "cleaner"));
    expect(m.progress.upgraded).toBe(true);
  });

  it("refuses automation it cannot pay for", () => {
    expect(buyUpgrade(atStage(4, UPGRADE_PRICE.cleaner - 1), "t1", "cleaner")).toEqual({ ok: false, reason: "coins" });
  });

  it("prices stay below a new tank's worth of coins per tank", () => {
    expect(UPGRADE_PRICE.feeder + UPGRADE_PRICE.cleaner).toBeLessThanOrEqual(150);
    expect(UPGRADE_PRICE.feeder).toBeGreaterThan(UPGRADE_PRICE.filter);
  });

  it("feeding by hand adds only what was poured, capped at full", () => {
    let m = newModel();
    m = { ...m, tanks: [{ ...m.tanks[0], fish: [{ id: "f9", species: "clownfish" }], food: 30 }] };
    m = ok(feedBy(m, "t1", 25));
    expect(m.tanks[0].food).toBe(55);
    expect(m.progress.fedOnce).toBe(false);
    m = ok(feedBy(m, "t1", 80));
    expect(m.tanks[0].food).toBe(100);
    expect(feedBy(m, "t1", 0).ok).toBe(false);
    expect(markFed(m).progress.fedOnce).toBe(true);
  });

  it("cleaning by hand only ever raises cleanliness", () => {
    let m = newModel();
    m = { ...m, tanks: [{ ...m.tanks[0], clean: 40 }] };
    m = ok(cleanTo(m, "t1", 70));
    expect(m.tanks[0].clean).toBe(70);
    expect(cleanTo(m, "t1", 60).ok).toBe(false);
    expect(cleanTo(m, "t1", 70).ok).toBe(false);
    expect(markCleaned(m).progress.cleanedOnce).toBe(true);
  });
});

describe("existing saves keep automatic care", () => {
  function midGame(): Model {
    let m = atStage(5, 300);
    m = ok(buyTank(m, "big"));
    m = ok(placeTank(m, "big", "B"));
    m = { ...m, tanks: m.tanks.map((t) => (t.id === "t1" ? { ...t, fish: [{ id: "f50", species: "clownfish" }], food: 61, clean: 47 } : t)) };
    return m;
  }

  it("grants feeder and cleaner to every owned indoor tank, empty ones too, at any level, for free", () => {
    for (const stage of [1, 3, 5]) {
      const m = { ...midGame(), progress: { ...midGame().progress, stage: stage as StageId, tutorial: "done" as const } };
      const { data, report } = load(legacySave(m));
      const tanks = data!.model.tanks.filter((t) => t.slot === "A" || (stage >= 4 && t.slot === "B"));
      for (const t of tanks) expect(t.upgrades).toMatchObject({ feeder: true, cleaner: true });
      expect(data!.model.coins).toBe(m.coins);
      expect(data!.model.progress.manualCare).toBe(true);
      expect(report.careGrant).toBeGreaterThan(0);
    }
  });

  it("keeps everything else exactly: animals, care values, coins, level, progress", () => {
    const m = midGame();
    const { data } = load(legacySave(m));
    const out = data!.model;
    expect(out.coins).toBe(m.coins);
    expect(out.progress.stage).toBe(m.progress.stage);
    expect(out.tanks.map((t) => [t.id, t.type, t.slot, t.fish, t.food, t.clean, t.upgrades.filter, t.upgrades.lamp]))
      .toEqual(m.tanks.map((t) => [t.id, t.type, t.slot, t.fish, t.food, t.clean, t.upgrades.filter, t.upgrades.lamp]));
  });

  it("is idempotent: reloading never grants again, and tanks bought afterwards stay manual", () => {
    // Only the starter tank exists when the old save is first loaded.
    const first = load(legacySave(atStage(5, 300))).data!.model;
    expect(first.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: true });
    let m = ok(buyTank(first, "big"));
    m = ok(placeTank(m, "big", "B"));
    const again = load(encodeSave(m));
    expect(again.report.careGrant).toBeUndefined();
    const bought = again.data!.model.tanks.find((t) => t.slot === "B")!;
    expect(bought.upgrades).toMatchObject({ feeder: false, cleaner: false });
    expect(again.data!.model.tanks.find((t) => t.slot === "A")!.upgrades).toMatchObject({ feeder: true, cleaner: true });
    const third = load(encodeSave(again.data!.model));
    expect(third.report.careGrant).toBeUndefined();
    expect(third.data!.model.tanks.map((t) => t.upgrades)).toEqual(again.data!.model.tanks.map((t) => t.upgrades));
  });

  it("a brand-new game saved and loaded gets nothing", () => {
    const { data, report } = load(encodeSave(newModel()));
    expect(report.careGrant).toBeUndefined();
    expect(data!.model.tanks[0].upgrades).toMatchObject({ feeder: false, cleaner: false });
  });

  it("a boxed tank owned at the grant arrives automated; the next one does not", () => {
    let m = atStage(5, 500);
    m = ok(buyTank(m, "big"));
    const loaded = load(legacySave(m)).data!.model;
    expect(loaded.progress.autoCredits).toBe(1);
    let after = ok(placeTank(loaded, "big", "B"));
    expect(after.tanks.find((t) => t.slot === "B")!.upgrades).toMatchObject({ feeder: true, cleaner: true });
    expect(after.progress.autoCredits).toBe(0);
    after = load(encodeSave(after)).data!.model;
    expect(after.progress.autoCredits).toBe(0);
  });

  it("automation survives remodelling and growing a tank", () => {
    let m = grantLegacyAutomation({ ...atStage(8, 1000), progress: { ...atStage(8, 1000).progress, manualCare: undefined } });
    expect(m.tanks[0].upgrades.feeder).toBe(true);
    m = ok(buyUpgrade(m, "t1", "bigger"));
    expect(m.tanks[0].type).toBe("big");
    expect(m.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: true });
    const remodel = remodelTank(m, "t1", "cave");
    if (remodel.ok) expect(remodel.m.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: true });
    expect(load(encodeSave(m)).data!.model.tanks[0].upgrades).toMatchObject({ feeder: true, cleaner: true });
  });

  it("grantLegacyAutomation leaves the outdoor and tunnel habitats alone", () => {
    const m = newModel();
    const withHabitat: Model = { ...m, progress: { ...m.progress, manualCare: undefined }, tanks: [...m.tanks, { ...m.tanks[0], id: "t77", type: "sharks", slot: "L" }] };
    const out = grantLegacyAutomation(withHabitat);
    expect(out.tanks[1].upgrades).toMatchObject({ feeder: false, cleaner: false });
    expect(grantLegacyAutomation(out)).toBe(out);
  });
});
