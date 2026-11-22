import { describe, expect, it } from "vitest";
import { isCameraArrival } from "./cameraArrival";

describe("area camera arrival decision", () => {
  it("snaps on initial game rendering, continue/reload and travel to another hall", () => {
    expect(isCameraArrival(null, { screen: "game", hall: 6 })).toBe(true);
    expect(isCameraArrival({ screen: "title", hall: 6 }, { screen: "game", hall: 6 })).toBe(true);
    expect(isCameraArrival({ screen: "game", hall: 5 }, { screen: "game", hall: 6 })).toBe(true);
    expect(isCameraArrival({ screen: "game", hall: 6 }, { screen: "game", hall: 5 })).toBe(true);
    expect(isCameraArrival({ screen: "game", hall: 0 }, { screen: "game", hall: 6 })).toBe(true);
  });

  it("keeps the sideways slide between neighbouring indoor halls", () => {
    expect(isCameraArrival({ screen: "game", hall: 0 }, { screen: "game", hall: 1 })).toBe(false);
    expect(isCameraArrival({ screen: "game", hall: 2 }, { screen: "game", hall: 1 })).toBe(false);
  });

  it("leaves view switches, question shots, celebrations and activities to their existing camera owners", () => {
    const area = { screen: "game", hall: 6 };
    const underwater = { ...area, view: "underwater" };
    expect(isCameraArrival(area, underwater)).toBe(false);
    expect(isCameraArrival(area, area)).toBe(false);
    expect(isCameraArrival(area, { screen: "results", hall: 6 })).toBe(false);
    expect(isCameraArrival(null, { screen: "title", hall: 0 })).toBe(false);
  });
});
