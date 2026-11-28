import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { newRushState } from "../../src/game/rush/types";
import { afterOpeningLine, boot, cameraStill, hook, playing, shot, state } from "../e2e/helpers";

// Visual tier captures: the rush crowd, the awards panel and the cabinet with rewards.
const SAVE = {
  v: 3,
  model: {
    coins: 500,
    tanks: [
      { id: "t1", type: "small", slot: "A", fish: [{ id: "f1", species: "clownfish" }], decor: [], food: 90, clean: 90 },
      { id: "t2", type: "big", slot: "B", fish: [{ id: "f2", species: "bluetang" }], decor: [], food: 90, clean: 90 }
    ],
    inv: { fish: [], decor: [], tanks: [] },
    progress: { stage: 8, tutorial: "done", hallOpen: true, star: true, superStar: true, freePlay: true, fedOnce: true, cleanedOnce: true, counted: true, hearts: 8, said: [], firstFish: "clownfish" },
    stats: { coinsEarned: 100, helped: 6, fishBought: 2, seconds: 900 },
    nextId: 10, paid: [],
    rush: {
      ...newRushState(), unlocked: true, introSeen: true, untilNext: 600,
      stats: { events: 26, bronze: 6, silver: 8, gold: 12, successes: 26, best: "gold", bestReady: 2 },
      rewards: ["cabinet", "bronzeDisplay", "floorPattern", "goldSign", "bubbleFountain", "bench", "sharkStatue"]
    }
  }
};

async function setup(page: Page, save = SAVE) {
  await page.addInitScript((save) => {
    if (sessionStorage.getItem("rush-seeded")) return;
    sessionStorage.setItem("rush-seeded", "1");
    localStorage.setItem("at.save.v1", JSON.stringify(save));
    localStorage.setItem("at.settings.v1", JSON.stringify({ mic: false, japanese: true, music: 0, sfx: 0, audioSetupDone: true }));
  }, save);
  const errors = await boot(page);
  await page.getByTestId("btn-continue").click();
  await playing(page);
  await afterOpeningLine(page);
  return errors;
}

async function startRush(page: Page) {
  await hook(page, "visitors", false, true);
  await hook(page, "rushUntilNext", 0);
  await hook(page, "rushAdvance", 1);
  await page.getByTestId("rush-start").click();
  await hook(page, "rushRemaining", 0);
  await hook(page, "rushAdvance", 1);
}

/** Stable review filenames, separate from the numbered general visual captures. */
async function crowdReviewShot(page: Page, name: string, hall: 0 | 1) {
  await expect.poll(async () => (await hook<{ event: { remaining: number } }>(page, "rushState")).event.remaining,
    { timeout: 75_000, message: "rush has reached its middle with the crowd filled" }).toBeLessThanOrEqual(60);
  await expect.poll(async () => {
    const s = await state(page) as unknown as {
      visitors: { cosmetic: boolean; state: string; x: number; z: number }[];
    };
    const minX = hall === 0 ? -6 : 6;
    return s.visitors.filter((v) => v.cosmetic && v.state !== "gone" && v.state !== "leave" && v.x > minX && v.x < minX + 12 && v.z > -4 && v.z < 4).length;
  }, { timeout: 75_000, message: "live crowd has reached the photographed hall" }).toBeGreaterThanOrEqual(6);
  await cameraStill(page);
  expect((await hook<{ phase: string }>(page, "rushState")).phase).toBe("rush");
  const dir = path.join(process.cwd(), ".tmp", "rush-crowd-review");
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
}

test.beforeEach(() => {
  process.env.SHOTS = "1";
});

test("rush crowd with two tanks, awards panel and cabinet", async ({ page }) => {
  const errors = await setup(page);
  await shot(page, "visual-cabinet-all");
  await page.getByTestId("btn-rush-awards").click();
  await expect(page.getByTestId("rush-awards")).toBeVisible();
  await shot(page, "visual-awards");
  await page.getByTestId("rush-awards-close").click();
  await startRush(page);
  // timed-mechanic: capture crowd arrivals nine seconds into the rush.
  await page.waitForTimeout(9000);
  await shot(page, "visual-crowd-9s");
  // timed-mechanic: capture the same crowd twelve seconds later.
  await page.waitForTimeout(12000);
  await shot(page, "visual-crowd-21s");
  await crowdReviewShot(page, "hall-two-tanks", 0);
  expect(errors).toEqual([]);
});

test("rush crowd spreads around one tank", async ({ page }) => {
  const errors = await setup(page, { ...SAVE, model: { ...SAVE.model, progress: { ...SAVE.model.progress, hallOpen: false }, tanks: SAVE.model.tanks.slice(0, 1) } });
  expect((await state(page)).tanks).toHaveLength(1);
  await startRush(page);
  await crowdReviewShot(page, "hall-one-tank", 0);
  expect(errors).toEqual([]);
});

test("rush crowd in Ocean Hall", async ({ page }) => {
  const tanks = [SAVE.model.tanks[0], { ...SAVE.model.tanks[0], id: "t3", type: "ocean", slot: "C", fish: [{ id: "f3", species: "turtle" }] }, { ...SAVE.model.tanks[1], slot: "D" }];
  const errors = await setup(page, { ...SAVE, model: { ...SAVE.model, tanks } });
  await page.getByTestId("btn-hall-next").click();
  await expect.poll(async () => (await state(page)).hall).toBe(1);
  await cameraStill(page);
  await startRush(page);
  await crowdReviewShot(page, "ocean-hall", 1);
  expect(errors).toEqual([]);
});
