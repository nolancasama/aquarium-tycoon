import { describe, expect, it } from "vitest";
import { createGrime, grimeClean, settle, wipe, wipeStroke } from "./grime";

const small = () => createGrime(1.6, 0.9, 1234);

describe("glass dirt", () => {
  it("matches the saved cleanliness, and grows in patches rather than evenly", () => {
    const g = small();
    settle(g, 60);
    expect(grimeClean(g)).toBeCloseTo(60, 0);
    const full = Array.from(g.d).filter((d) => d > 0.95).length;
    const clear = Array.from(g.d).filter((d) => d < 0.05).length;
    // Irregular patches: plenty of solid dirt and plenty of clear glass.
    expect(full).toBeGreaterThan(g.d.length * 0.15);
    expect(clear).toBeGreaterThan(g.d.length * 0.2);
    settle(g, 30);
    expect(grimeClean(g)).toBeCloseTo(30, 0);
  });

  it("is rebuilt identically from the same value (save and load)", () => {
    const a = small(), b = small();
    settle(a, 45);
    settle(b, 45);
    expect(Array.from(a.d)).toEqual(Array.from(b.d));
  });

  it("removes dirt only where the sponge passes", () => {
    const g = small();
    settle(g, 0);
    const idx = (u: number, v: number) => Math.floor(v * g.rows) * g.cols + Math.floor(u * g.cols);
    wipeStroke(g, 0.1, 0.5, 0.4, 0.5, 0.05, 0.09);
    expect(g.d[idx(0.25, 0.5)]).toBeLessThan(0.1);
    expect(g.d[idx(0.8, 0.5)]).toBe(1);
    expect(g.d[idx(0.25, 0.9)]).toBe(1);
  });

  it("gives nothing for wiping an already clean area again", () => {
    const g = small();
    settle(g, 0);
    // Scrub a wide band clean, then keep wiping inside it.
    for (let i = 0; i < 6; i++) wipeStroke(g, 0, 0.5, 1, 0.5, 0.12, 0.3);
    const before = grimeClean(g);
    for (let i = 0; i < 5; i++) expect(wipeStroke(g, 0.1, 0.5, 0.9, 0.5, 0.05, 0.09)).toBe(0);
    expect(grimeClean(g)).toBe(before);
  });

  it("a fast swipe leaves no gaps", () => {
    const g = small();
    settle(g, 0);
    wipeStroke(g, 0.05, 0.5, 0.95, 0.5, 0.05, 0.09);
    const row = Math.floor(0.5 * g.rows);
    const left = Math.ceil(0.1 * g.cols), right = Math.floor(0.9 * g.cols);
    for (let i = left; i < right; i++) expect(g.d[row * g.cols + i]).toBeLessThan(0.3);
  });

  it("reaches 85% from dirty with a reasonable number of strokes", () => {
    const g = small();
    settle(g, 20);
    let strokes = 0;
    // Back-and-forth rows, the way a child scrubs: no stroke-perfect coverage needed.
    for (let v = 0.05; v < 1 && grimeClean(g) < 85; v += 0.12) {
      wipeStroke(g, 0.02, v, 0.98, v + 0.03, 0.05, 0.09);
      wipeStroke(g, 0.98, v + 0.03, 0.02, v + 0.06, 0.05, 0.09);
      strokes += 2;
    }
    expect(grimeClean(g)).toBeGreaterThanOrEqual(85);
    expect(strokes).toBeLessThanOrEqual(18);
  });

  it("settle without growth keeps a wiped area clean while the player works", () => {
    const g = small();
    settle(g, 40);
    wipe(g, 0.5, 0.5, 0.2, 0.3);
    const wiped = grimeClean(g);
    expect(settle(g, 35, false)).toBe(false);
    expect(grimeClean(g)).toBe(wiped);
    // A cleaner tank (the automatic cleaner, a test hook) fades the rest.
    settle(g, 100);
    expect(grimeClean(g)).toBeCloseTo(100, 1);
  });
});
