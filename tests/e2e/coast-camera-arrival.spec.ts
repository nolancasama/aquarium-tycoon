import { expect, test, type Page } from "@playwright/test";
import { boot, hook, state, waitFor } from "./helpers";

/**
 * Travel into a wing (map -> Penguin Coast) must show the destination view on
 * its first visible frame: no pan across the world from the previous area.
 * The indoor arrow slide (Hall 1 -> Ocean Hall) is the control: it must still
 * move, which also proves the per-frame sampler can see camera motion.
 */

let id = 900;
const tank = (type: string, slot: string, species: string[]) => ({
  id: `t${id++}`, type, slot, food: 90, clean: 95,
  fish: species.map((s) => ({ id: `f${id++}`, species: s })), decor: [], upgrades: { filter: false, lamp: false }
});
const SAVE = {
  coins: 700, inv: { fish: [], decor: [], tanks: [] },
  tanks: [tank("small", "A", ["clownfish"]), tank("ocean", "C", ["turtle"]), tank("cylinder", "G", ["moonjelly"]),
    tank("reef", "I", ["clownfish", "bluetang", "yellowfish", "angelfish"]), tank("sharks", "L", ["blacktip", "eagleray", "zebrashark"])],
  progress: { stage: 8, tutorial: "done", firstFish: "clownfish", fedOnce: true, cleanedOnce: true, counted: true,
    hearts: 10, photo: true, star: true, freePlay: true, hallOpen: true, galleryOpen: true, atriumOpen: true,
    atriumIntroSeen: true, superStar: true, tipsTaught: true, tickets: true, said: [], hubIntroSeen: true,
    tunnelOpen: true, tunnelIntroSeen: true, tunnel: { milestone: 5, observed: 9, helped: 3, findDone: true, whereDone: true, countDone: true, trophy: true } },
  rush: { unlocked: true, introSeen: true, phase: "waiting", untilNext: 900, pendingFor: 0, event: null, lastCommitted: null,
    stats: { events: 0, bronze: 0, silver: 0, gold: 0, successes: 0, best: null, bestReady: 0 }, rewards: [] },
  stats: { coinsEarned: 1000, helped: 20, fishBought: 15, seconds: 2500 }, nextId: 2000, paid: []
};

type Sample = { room: string; fade: number; x: number; y: number; z: number };

async function load(page: Page) {
  await page.addInitScript((m) => {
    if (!sessionStorage.getItem("seeded")) {
      localStorage.setItem("at.save.v1", JSON.stringify({ v: 3, model: m }));
      sessionStorage.setItem("seeded", "1");
    }
    localStorage.setItem("at.settings.v1", JSON.stringify({ mic: false, music: 0, sfx: 0, japanese: true, audioSetupDone: true }));
  }, SAVE);
  const errors = await boot(page, "fast=1&seed=9");
  await page.getByTestId("btn-continue").click();
  await waitFor(page, (s) => s.screen === "game", 20_000, "game");
  await hook(page, "visitors", false, true);
  await calm(page);
  return errors;
}

async function calm(page: Page) {
  for (let i = 0; i < 12; i++) {
    if (!(await state(page)).line) { await page.waitForTimeout(400); if (!(await state(page)).line) return; }
    await page.getByTestId("next").click({ timeout: 2000 }).catch(() => undefined);
  }
}

/** Record room, fade and camera position on every animation frame. */
async function startSampling(page: Page) {
  await page.evaluate(() => {
    const w = window as never as { __camSamples: Sample[]; __camStop: boolean; __at: { state(): { roomId: string; fade: number; camera: { pos: { x: number; y: number; z: number } } } } };
    w.__camSamples = [];
    w.__camStop = false;
    const tick = () => {
      if (w.__camStop) return;
      const s = w.__at.state();
      w.__camSamples.push({ room: s.roomId, fade: s.fade, x: s.camera.pos.x, y: s.camera.pos.y, z: s.camera.pos.z });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
async function stopSampling(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as never as { __camSamples: Sample[]; __camStop: boolean };
    w.__camStop = true;
    return w.__camSamples;
  });
}
const dist = (a: Sample, b: Sample) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** Largest distance from the settled view over the destination's visible frames. */
function arrivalTravel(samples: Sample[], room: string) {
  const visible = samples.filter((s) => s.room === room && s.fade < 1);
  expect(visible.length, `visible ${room} frames`).toBeGreaterThan(5);
  const final = visible[visible.length - 1];
  return Math.max(...visible.map((s) => dist(s, final)));
}

async function mapTravel(page: Page, room: string) {
  await calm(page);
  await page.getByTestId("btn-map").click();
  await startSampling(page);
  await page.getByTestId(`map-${room}`).click();
  await waitFor(page, (s) => (s as unknown as { roomId: string }).roomId === room && (s as unknown as { fade: number }).fade === 0, 15_000, `in ${room}`);
  await page.waitForTimeout(1500);
  return stopSampling(page);
}

for (const [width, height] of [[1366, 768], [390, 844]] as const) {
  test(`map travel into Penguin Coast shows the penguin view on the first visible frame (${width}x${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = await load(page);
    await hook(page, "coastTo", 5);
    // The first-visit reveal is an intentional tour; see it once, then test ordinary arrivals.
    await hook(page, "set", { hall: 6, view: "room", tankId: null, panel: null, coastView: "penguins" });
    const reveal = page.getByTestId("coast-reveal");
    if (await reveal.isVisible().catch(() => false)) await reveal.click().catch(() => undefined);
    await calm(page);
    await hook(page, "set", { hall: 0, view: "room", tankId: null, panel: null });
    await page.waitForTimeout(1200);

    const fromHall = await mapTravel(page, "coast");
    const travelHall = arrivalTravel(fromHall, "coast");
    await page.screenshot({ path: `.tmp/coast-camera-review/hall-to-coast-${width}x${height}.png` });

    await mapTravel(page, "hub");
    const fromHub = await mapTravel(page, "coast");
    const travelHub = arrivalTravel(fromHub, "coast");
    await page.screenshot({ path: `.tmp/coast-camera-review/hub-to-coast-${width}x${height}.png` });

    console.log(JSON.stringify({ width, height, travelHall, travelHub }));
    expect(travelHall).toBeLessThan(0.3);
    expect(travelHub).toBeLessThan(0.3);
    expect(errors).toEqual([]);
  });
}

test("the indoor arrow slide between neighbouring halls still moves (sampler control)", async ({ page }) => {
  const errors = await load(page);
  await hook(page, "set", { hall: 0, view: "room", tankId: null, panel: null });
  await page.waitForTimeout(1200);
  await startSampling(page);
  // Same state change as the arrow (switchHall sets the hall directly for neighbouring rooms).
  await hook(page, "set", { hall: 1 });
  await page.waitForTimeout(2000);
  const samples = await stopSampling(page);
  const travel = arrivalTravel(samples, "ocean");
  console.log(JSON.stringify({ control: travel }));
  expect(travel).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});
