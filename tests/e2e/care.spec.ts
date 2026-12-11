import { expect, test, type Page } from "@playwright/test";
import { answer, boot, cameraStill, hook, playing, shot, state, waitFor } from "./helpers";
import { scrubTo, wipeRow } from "./care";

/**
 * Manual feeding and cleaning (ordinary indoor tanks without automation),
 * the automatic feeder and cleaner, Level 4 purchases and the free grant for
 * saves from before manual care.
 */

const tank = (id: string, type: string, slot: string, species: string[], base: number, care: { food: number; clean: number }, auto = false) => ({
  id, type, slot, ...care, fish: species.map((s, i) => ({ id: `f${base + i}`, species: s })), decor: [],
  upgrades: { filter: false, lamp: false, ...(auto ? { feeder: true, cleaner: true } : {}) }, light: null
});

function save(opts: { manualCare?: boolean; stage?: number; cleanedOnce?: boolean; fedOnce?: boolean; coins?: number; small?: { food: number; clean: number } } = {}) {
  const stage = opts.stage ?? 4;
  return {
    v: 3,
    model: {
      coins: opts.coins ?? 400,
      tanks: [
        tank("t1", "small", "A", ["clownfish", "bluetang"], 1, opts.small ?? { food: 30, clean: 25 }),
        tank("t2", "big", "B", ["clownfish", "crab"], 10, { food: 30, clean: 25 }, true)
      ],
      inv: { fish: [], decor: [], tanks: [] },
      progress: {
        stage, tutorial: "done", firstFish: "clownfish", fedOnce: opts.fedOnce ?? true, cleanedOnce: opts.cleanedOnce ?? true, counted: true, hearts: 6,
        photo: stage >= 5, star: stage >= 6, freePlay: stage >= 6, tipsTaught: true, said: ["orangePlease", "feedFish"],
        ...(opts.manualCare === false ? {} : { manualCare: true, autoCredits: 0 })
      },
      stats: { coinsEarned: 300, helped: 6, fishBought: 4, seconds: 900 },
      nextId: 40,
      paid: []
    }
  };
}

async function open(page: Page, data: ReturnType<typeof save>, tankId = "t1") {
  await page.addInitScript((s) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("at.save.v1", JSON.stringify(s));
      sessionStorage.setItem("seeded", "1");
    }
  }, data);
  const errors = await boot(page);
  await page.getByTestId("btn-continue").click();
  await waitFor(page, (s) => s.screen === "game" && s.tanks.some((t) => t.id === tankId), 15_000, "save loaded");
  await hook(page, "visitors", false);
  await playing(page);
  await hook(page, "set", { view: "tank", tankId, hall: 0 });
  await expect(page.getByTestId("btn-feed")).toBeVisible();
  await cameraStill(page);
  return errors;
}

const tankOf = async (page: Page, id: string) => (await state(page)).tanks.find((t) => t.id === id)!;
const dirt = (page: Page, u: number, v: number) => hook<number>(page, "dirt", "t1", u, v);

test("cleaning by hand: dirt comes off only where the sponge goes, Finish from 85%", async ({ page }) => {
  const errors = await open(page, save());
  await shot(page, "care-dirty-glass");
  await page.getByTestId("btn-clean").click();
  await waitFor(page, (s) => s.care?.kind === "clean", 5_000, "clean session");
  await expect(page.getByTestId("care-bar")).toBeVisible();
  await expect(page.getByTestId("btn-care-finish")).toBeDisabled();
  await cameraStill(page);
  await shot(page, "care-clean-start");
  // Find a dirty band and a dirty spot far from it.
  const rows = [0.15, 0.3, 0.45, 0.6];
  let row = rows[0];
  for (const v of rows) if ((await dirt(page, 0.5, v)) > 0.5) { row = v; break; }
  const farV = row < 0.5 ? 0.9 : 0.08;
  const farBefore = await dirt(page, 0.5, farV);
  const before = (await tankOf(page, "t1")).cleanExact;
  await wipeRow(page, row);
  expect(await dirt(page, 0.5, row)).toBeLessThan(0.15);
  expect(await dirt(page, 0.5, farV)).toBe(farBefore);
  await expect.poll(async () => (await tankOf(page, "t1")).cleanExact).toBeGreaterThan(before);
  await shot(page, "care-one-stroke");
  // The same row again and again: only the faint rim of the stroke still gives
  // a little, then nothing; a fresh dirty row gives far more.
  const gain = async (v: number) => {
    const a = (await state(page)).care!.clean!;
    await wipeRow(page, v);
    return (await state(page)).care!.clean! - a;
  };
  const gains: number[] = [];
  for (let i = 0; i < 6; i++) gains.push(await gain(row));
  expect(gains[5]).toBeLessThan(0.1);
  expect(gains[5]).toBeLessThanOrEqual(gains[0] + 1e-9);
  expect(await dirt(page, 0.5, row)).toBe(0);
  // On to the finish line; the leftover dirt stays.
  await scrubTo(page, 85);
  const s = await waitFor(page, (x) => Boolean(x.careUi?.canFinish), 5_000, "finish enabled");
  expect(s.care!.clean!).toBeGreaterThanOrEqual(85);
  await shot(page, "care-finish-ready");
  await page.getByTestId("btn-care-finish").click();
  const done = await waitFor(page, (x) => !x.careUi, 5_000, "clean over");
  const t = done.tanks.find((x) => x.id === "t1")!;
  expect(t.cleanExact).toBeGreaterThanOrEqual(85);
  const glass = await hook<number>(page, "glassClean", "t1");
  expect(Math.abs(glass - t.cleanExact)).toBeLessThan(1.5);
  if (glass < 99) expect(t.cleanExact).toBeLessThan(100);
  await expect(page.getByTestId("btn-clean")).toBeVisible();
  expect(errors).toEqual([]);
});

test("stopping a clean early keeps what was wiped; the first clean asks the English first", async ({ page }) => {
  const errors = await open(page, save({ cleanedOnce: false }));
  await page.getByTestId("btn-clean").click();
  await answer(page, "cleanPlease", "clean please");
  await waitFor(page, (s) => s.care?.kind === "clean", 10_000, "clean session after the English");
  expect((await state(page)).careUi!.first).toBe(true);
  await cameraStill(page);
  await page.waitForTimeout(900); // timed-mechanic: the hint hand appears 0.6 s into a first session
  await expect(page.getByTestId("care-hand")).toBeVisible();
  const before = (await tankOf(page, "t1")).cleanExact;
  await wipeRow(page, 0.3);
  await wipeRow(page, 0.5);
  await page.getByTestId("btn-care-stop").click();
  const s = await waitFor(page, (x) => !x.careUi, 5_000, "stopped");
  const t = s.tanks.find((x) => x.id === "t1")!;
  expect(t.cleanExact).toBeGreaterThan(before);
  expect(t.cleanExact).toBeLessThan(85);
  expect(s.progress.cleanedOnce).toBe(false);
  // Wiped glass stays wiped after leaving.
  expect(await dirt(page, 0.5, 0.3)).toBeLessThan(0.15);
  expect(errors).toEqual([]);
});

test("feeding by hand: food only counts poured over the opening, once per feeding", async ({ page }) => {
  const errors = await open(page, save({ small: { food: 30, clean: 100 } }));
  await page.getByTestId("btn-feed").click();
  await waitFor(page, (s) => s.care?.kind === "feed", 5_000, "food tub");
  await cameraStill(page);
  await shot(page, "feed-start");
  const hook2 = <T,>(kind: string) => hook<{ x: number; y: number }>(page, "careWhere", kind) as Promise<T>;
  // A press far from the tub does not pick it up.
  const outside = await hook2<{ x: number; y: number }>("outside");
  await page.mouse.move(outside.x, outside.y);
  await page.mouse.down();
  await page.mouse.move(outside.x + 40, outside.y - 40, { steps: 4 });
  await page.mouse.up();
  expect((await state(page)).care!.poured).toBe(0);
  // Lifted beside the tank (not over the opening): nothing pours.
  const tub = await hook2<{ x: number; y: number }>("tub");
  await page.mouse.move(tub.x, tub.y);
  await page.mouse.down();
  await page.mouse.move(outside.x, outside.y, { steps: 10 });
  await page.waitForTimeout(800); // timed-mechanic: held beside the tank for longer than a pour takes to start
  let s = await state(page);
  expect(s.care!.poured).toBe(0);
  // Food only goes down (hunger) while nothing is poured.
  const foodBefore = s.tanks.find((t) => t.id === "t1")!.foodExact;
  expect(foodBefore).toBeLessThanOrEqual(30);
  const budget = s.care!.budget!;
  expect(budget).toBe(60);
  // Over the opening: it tips and pours, and the meter rises with the food.
  const zone = await hook2<{ x: number; y: number }>("zone");
  await page.mouse.move(zone.x, zone.y, { steps: 8 });
  s = await waitFor(page, (x) => (x.care?.poured ?? 0) > 5, 5_000, "pouring");
  expect(s.pellets).toBeGreaterThan(0);
  await shot(page, "feed-pouring");
  await waitFor(page, (x) => !x.care || Boolean(x.care.ending), 10_000, "poured");
  await page.mouse.up();
  s = await waitFor(page, (x) => !x.careUi, 5_000, "feeding over");
  // Exactly one feeding went in (less a moment's hunger), never more.
  const food = s.tanks.find((t) => t.id === "t1")!.foodExact;
  expect(food - foodBefore).toBeGreaterThan(budget - 3);
  expect(food - foodBefore).toBeLessThanOrEqual(budget + 0.01);
  await expect(page.getByTestId("food-strip")).toBeVisible();
  // Dragging on afterwards does nothing: the tub is gone with its session.
  const tub2 = await hook<{ x: number; y: number } | null>(page, "careWhere", "tub");
  expect(tub2).toBeNull();
  expect((await state(page)).careUi).toBeNull();
  expect(errors).toEqual([]);
});

test("a touchscreen drag scrubs the glass and lifts the food", async ({ page }) => {
  const errors = await open(page, save({ small: { food: 30, clean: 20 } }));
  const cdp = await page.context().newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] });
  const drag = async (a: { x: number; y: number }, b: { x: number; y: number }, steps = 12) => {
    await touch("touchStart", a);
    for (let i = 1; i <= steps; i++) await touch("touchMove", { x: a.x + (b.x - a.x) * i / steps, y: a.y + (b.y - a.y) * i / steps });
    return async () => touch("touchEnd");
  };
  await page.getByTestId("btn-clean").click();
  await waitFor(page, (s) => s.care?.kind === "clean", 5_000, "clean session");
  await cameraStill(page);
  const before = (await state(page)).care!.clean!;
  const a = await hook<{ x: number; y: number }>(page, "careWhere", "glass", 0.05, 0.25);
  const b = await hook<{ x: number; y: number }>(page, "careWhere", "glass", 0.95, 0.25);
  await (await drag(a, b))();
  expect((await state(page)).care!.clean!).toBeGreaterThan(before);
  await page.getByTestId("btn-care-stop").click();
  await waitFor(page, (s) => !s.careUi, 5_000, "clean stopped");
  await page.getByTestId("btn-feed").click();
  await waitFor(page, (s) => s.care?.kind === "feed", 5_000, "food tub");
  await cameraStill(page);
  const tub = await hook<{ x: number; y: number }>(page, "careWhere", "tub");
  const zone = await hook<{ x: number; y: number }>(page, "careWhere", "zone");
  const release = await drag(tub, zone);
  await waitFor(page, (s) => !s.care || Boolean(s.care.ending), 10_000, "poured by touch");
  await release();
  await waitFor(page, (s) => !s.careUi, 5_000, "feeding over");
  expect((await tankOf(page, "t1")).foodExact).toBeGreaterThan(85);
  expect(errors).toEqual([]);
});

test("the automatic feeder and cleaner work at one press, with their devices", async ({ page }) => {
  const errors = await open(page, save(), "t2");
  await shot(page, "auto-devices-idle");
  await page.getByTestId("btn-feed").click();
  const fed = await waitFor(page, (s) => s.pellets > 0, 5_000, "feeder dropped food");
  expect(fed.careUi).toBeNull();
  expect(fed.tanks.find((t) => t.id === "t2")!.food).toBeGreaterThan(85);
  await shot(page, "auto-feeder");
  await page.getByTestId("btn-clean").click();
  const cleaned = await waitFor(page, (s) => s.tanks.find((t) => t.id === "t2")!.clean === 100, 5_000, "cleaned");
  expect(cleaned.careUi).toBeNull();
  // The magnetic cleaner crosses the glass; dirt goes along its path, then all of it.
  await page.waitForTimeout(900); // timed-mechanic: the magnetic cleaner is part-way along its 2.8 s path
  await shot(page, "auto-cleaner-mid");
  await expect.poll(() => hook<number>(page, "glassClean", "t2"), { timeout: 6_000 }).toBeGreaterThan(99);
  expect(errors).toEqual([]);
});

test("Level 4 sells an automatic feeder and cleaner for one tank at a time", async ({ page }) => {
  const errors = await open(page, save({ coins: 400 }));
  await page.getByTestId("btn-upgrade").click();
  await expect(page.getByTestId("upgrade-panel")).toBeVisible();
  await expect(page.getByTestId("btn-up-feeder")).toBeVisible();
  await expect(page.getByTestId("btn-up-cleaner")).toBeVisible();
  // The Level 8 upgrades stay hidden.
  await expect(page.getByTestId("btn-up-filter")).toHaveCount(0);
  await shot(page, "upgrade-panel-level4");
  await page.getByTestId("btn-up-feeder").click();
  const s = await state(page);
  expect(s.coins).toBe(400 - 60);
  expect(s.tanks.find((t) => t.id === "t1")!.upgrades).toMatchObject({ feeder: true, cleaner: false });
  await page.getByTestId("upgrade-close").click();
  // Feeding this tank is now one press; cleaning is still by hand.
  await page.getByTestId("btn-feed").click();
  await waitFor(page, (x) => x.pellets > 0, 5_000, "auto feed");
  expect((await state(page)).careUi).toBeNull();
  await page.getByTestId("btn-clean").click();
  await waitFor(page, (x) => x.care?.kind === "clean", 5_000, "manual clean");
  await page.getByTestId("btn-care-stop").click();
  expect(errors).toEqual([]);
});

test("below Level 4 there is nothing to buy yet", async ({ page }) => {
  const errors = await open(page, save({ stage: 3 }));
  await expect(page.getByTestId("btn-upgrade")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a save from before manual care keeps one-press care on every tank it owned, once", async ({ page }) => {
  const errors = await open(page, save({ manualCare: false, stage: 5 }));
  let s = await state(page);
  expect(s.manualCare).toBe(true);
  expect(s.coins).toBe(400);
  for (const t of s.tanks) expect(t.upgrades).toMatchObject({ feeder: true, cleaner: true });
  await page.getByTestId("btn-feed").click();
  s = await waitFor(page, (x) => x.pellets > 0, 5_000, "instant feed as before");
  expect(s.careUi).toBeNull();
  await page.getByTestId("btn-clean").click();
  s = await waitFor(page, (x) => x.tanks.find((t) => t.id === "t1")!.clean === 100, 5_000, "instant clean as before");
  expect(s.careUi).toBeNull();
  // Reload: still automated, nothing granted twice.
  await page.reload();
  await expect(page.getByTestId("title")).toBeVisible();
  await page.getByTestId("btn-continue").click();
  s = await waitFor(page, (x) => x.screen === "game", 15_000, "reloaded");
  expect(s.manualCare).toBe(true);
  for (const t of s.tanks) expect(t.upgrades).toMatchObject({ feeder: true, cleaner: true });
  expect(errors).toEqual([]);
});
