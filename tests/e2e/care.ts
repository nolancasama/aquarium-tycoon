import { expect, type Page } from "@playwright/test";
import { cameraStill, hook, state, waitFor } from "./helpers";

/**
 * Real pointer drags for manual care: the sponge over the glass and the food
 * tub up to the tank's opening. Points come from the game's own projection of
 * the close-up (`__at.careWhere`), so they land where things are drawn.
 */

type P = { x: number; y: number };
const where = async (page: Page, kind: "tub" | "zone" | "outside" | "glass", u = 0.5, v = 0.5) => {
  const p = await hook<P | null>(page, "careWhere", kind, u, v);
  if (!p) throw new Error(`care point ${kind} not on screen`);
  return p;
};

/** One mouse stroke across the glass at height v (from u0 to u1). */
export async function wipeRow(page: Page, v: number, u0 = 0.04, u1 = 0.96, steps = 14) {
  const a = await where(page, "glass", u0, v), b = await where(page, "glass", u1, v);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps });
  await page.mouse.up();
}

/** Scrub row by row (up to three sweeps of the glass) until it reaches `target`. */
export async function scrubTo(page: Page, target = 85) {
  for (let sweep = 0; sweep < 3; sweep++) {
    for (let v = 0.06 + sweep * 0.025; v < 1; v += 0.075) {
      const s = await state(page);
      if (!s.care || s.care.ending || (s.care.clean ?? 0) >= target) return;
      await wipeRow(page, v);
    }
  }
}

/** Start the manual feed (btn-feed already pressed) and lift the tub over the opening until the session ends. */
export async function pourFood(page: Page) {
  await waitFor(page, (s) => s.care?.kind === "feed", 5_000, "food tub");
  await cameraStill(page);
  const tub = await where(page, "tub");
  const zone = await where(page, "zone");
  await page.mouse.move(tub.x, tub.y);
  await page.mouse.down();
  await page.mouse.move(zone.x, zone.y, { steps: 12 });
  // Pouring is timed (about 1.6 s of real time for a whole feeding).
  await waitFor(page, (s) => !s.care || Boolean(s.care.ending), 10_000, "food poured");
  await page.mouse.up();
  await waitFor(page, (s) => !s.careUi, 5_000, "feeding over");
}

/** Clean by hand to `target` (at least the finish line) and press Finish (a spotless glass finishes by itself). */
export async function cleanByHand(page: Page, target = 85) {
  await waitFor(page, (s) => s.care?.kind === "clean", 5_000, "sponge");
  await cameraStill(page);
  await scrubTo(page, target);
  if ((await state(page)).careUi) {
    await expect(page.getByTestId("btn-care-finish")).toBeEnabled();
    await page.getByTestId("btn-care-finish").click();
  }
  await waitFor(page, (s) => !s.careUi, 5_000, "cleaning over");
}
