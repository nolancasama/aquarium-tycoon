import { expect, test, type Page } from "@playwright/test";
import { boot, hook, startNew, state, waitFor } from "./helpers";

const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __ttsSpoken: string[] }).__ttsSpoken);
const settings = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("at.settings.v1") ?? "{}"));
let id = 400;
const tank = (type: string, slot: string, species: string[] = []) => ({
  id: `t${id++}`, type, slot, food: 90, clean: 95,
  fish: species.map((s) => ({ id: `f${id++}`, species: s })), decor: [], upgrades: { filter: false, lamp: false }
});
function lateSave(coins: number) {
  return {
    coins, inv: { fish: [], decor: [], tanks: [] },
    tanks: [tank("small", "A", ["clownfish"]), tank("ocean", "C", ["turtle"]), tank("cylinder", "G", ["moonjelly"]),
      tank("reef", "I", ["clownfish", "bluetang", "yellowfish", "angelfish"]), tank("sharks", "L", ["blacktip", "eagleray", "zebrashark"])],
    progress: { stage: 8, tutorial: "done", firstFish: "clownfish", fedOnce: true, cleanedOnce: true, counted: true,
      hearts: 10, photo: true, star: true, freePlay: true, hallOpen: true, galleryOpen: true, atriumOpen: true,
      atriumIntroSeen: true, superStar: true, tipsTaught: true, tickets: true, said: [], hubIntroSeen: true,
      tunnelOpen: true, tunnelIntroSeen: true, tunnel: { milestone: 5, observed: 9, helped: 3, findDone: true, whereDone: true, countDone: true, trophy: true } },
    rush: { unlocked: true, introSeen: true, phase: "waiting", untilNext: 900, pendingFor: 0, event: null, lastCommitted: null,
      stats: { events: 0, bronze: 0, silver: 0, gold: 0, successes: 0, best: null, bestReady: 0 }, rewards: [] },
    stats: { coinsEarned: 1000, helped: 20, fishBought: 15, seconds: 2500 }, nextId: id + 50, paid: []
  };
}

const idleAudio = (page: Page) => page.waitForFunction(() => (window as unknown as { __ttsPending: number }).__ttsPending === 0);

test("first speaker tap clears the hint and the invite for good", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = await boot(page);
  await startNew(page, "tap");
  await idleAudio(page);
  const hint = page.getByTestId("speaker-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("Tap the speaker to listen!");
  const badge = page.locator(".name-preview-speaker").first();
  await expect(badge).toHaveClass(/fresh/);
  const box = await badge.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(28);
  await page.screenshot({ path: ".tmp/speaker-hint/shop-before.png" });

  await page.evaluate(() => { (window as unknown as { __ttsMs: number }).__ttsMs = 2500; });
  await page.getByRole("button", { name: "Hear: Clownfish", exact: true }).click();
  await expect.poll(async () => (await spoken(page)).includes("Clownfish!")).toBe(true);
  await expect(badge).toHaveClass(/playing/);
  await expect(hint).toHaveCount(0);
  await page.screenshot({ path: ".tmp/speaker-hint/shop-playing.png" });
  await expect(badge).not.toHaveClass(/playing/, { timeout: 5000 });
  await expect(badge).not.toHaveClass(/fresh/);
  expect((await settings(page)).namePreviewUsed).toBe(true);
  expect(errors).toEqual([]);
});

test("the hint stops after a few showings even without a tap", async ({ page }) => {
  await page.addInitScript(() => {
    const key = "at.settings.v1";
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), nameHintViews: 4 }));
  });
  await boot(page);
  await startNew(page, "tap");
  await expect(page.getByRole("button", { name: "Hear: Clownfish", exact: true })).toBeVisible();
  await expect(page.getByTestId("speaker-hint")).toHaveCount(0);
  // The gentle invite remains until the speaker is discovered.
  await expect(page.locator(".name-preview-speaker").first()).toHaveClass(/fresh/);
});

test("sound off: the speaker shows it is silent and the name still appears", async ({ page }) => {
  await boot(page);
  await startNew(page, "tap");
  await idleAudio(page);
  await hook(page, "set", { settings: { ...(await page.evaluate(() => JSON.parse(localStorage.getItem("at.settings.v1")!))), sfx: 0 } });
  const before = (await spoken(page)).length;
  await page.getByRole("button", { name: "Hear: Clownfish", exact: true }).click();
  await expect(page.locator(".name-preview-label")).toContainText("Clownfish");
  await expect(page.locator(".name-preview-speaker").first()).toHaveClass(/off/);
  expect((await spoken(page)).length).toBe(before);
});

test("Dolphin Lagoon info card speaks the species word", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript((m) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("at.save.v1", JSON.stringify({ v: 3, model: m }));
      sessionStorage.setItem("seeded", "1");
    }
  }, lateSave(700));
  const errors = await boot(page, "fast=1&seed=9");
  await page.getByTestId("btn-continue").click();
  await waitFor(page, (s) => s.screen === "game", 20_000, "game");
  await hook(page, "visitors", false, true);
  expect(await hook(page, "preview", "lagoon")).toBe(true);
  await hook(page, "outdoor", "lagoon");
  await waitFor(page, (s) => (s as unknown as { roomId: string; fade: number }).roomId === "lagoon" && (s as unknown as { fade: number }).fade === 0 && s.mode === "play", 20_000, "lagoon");
  for (let i = 0; i < 12; i++) {
    if (!(await state(page)).line) { await page.waitForTimeout(400); if (!(await state(page)).line) break; }
    await page.getByTestId("next").click({ timeout: 2000 }).catch(() => undefined);
  }
  await idleAudio(page);
  const id = (await hook<{ dolphins: { id: string }[] }>(page, "lagoon")).dolphins[0]!.id;
  await hook(page, "set", { animalSelection: { area: "lagoon", id } });
  const speaker = page.getByRole("button", { name: "Hear: Dolphin", exact: true });
  await expect(speaker).toBeVisible();
  const box = await speaker.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: ".tmp/speaker-hint/lagoon-card.png" });
  const before = await state(page);
  await speaker.click();
  await expect.poll(async () => (await spoken(page)).includes("Dolphin!")).toBe(true);
  await expect(page.getByTestId("animal-name-panel")).toBeVisible();
  const after = await state(page);
  expect(after.coins).toBe(before.coins);
  expect(errors).toEqual([]);
});
