import { describe, expect, it } from "vitest";
import { SPECIES } from "../game/data/fish";
import { canSpeakPreview, NAME_HINT_MAX_VIEWS, previewSilenced, previewText, showNameHint } from "./namePreviewLogic";

describe("vocabulary preview", () => {
  it.each(["Crab", "Octopus", "Sea turtle", "Stingray", "Angelfish"])("speaks %s as a short exclamation", (name) => {
    expect(previewText(name)).toBe(`${name}!`);
  });
  it("uses existing display names and preserves multiword spacing", () => {
    expect(previewText(SPECIES.turtle.name)).toBe("Sea turtle!");
    expect(previewText(SPECIES.bluetang.name)).toBe("Blue tang!");
  });
  const idle = { available: true, muted: false, listening: false, speaking: false };
  it("speaks only when audio is available and idle", () => expect(canSpeakPreview(idle)).toBe(true));
  it.each([{ available: false }, { muted: true }, { listening: true }, { speaking: true }])("shows visual feedback only for %j", (condition) => {
    expect(canSpeakPreview({ ...idle, ...condition })).toBe(false);
  });
});

describe("speaker discovery hint", () => {
  it("shows until a speaker is tapped, a few times at most", () => {
    expect(showNameHint({})).toBe(true);
    expect(showNameHint({ nameHintViews: NAME_HINT_MAX_VIEWS - 1 })).toBe(true);
    expect(showNameHint({ nameHintViews: NAME_HINT_MAX_VIEWS })).toBe(false);
    expect(showNameHint({ namePreviewUsed: true, nameHintViews: 0 })).toBe(false);
  });
  it("crosses the speaker only when speech can never play", () => {
    expect(previewSilenced({ available: true, muted: false })).toBe(false);
    expect(previewSilenced({ available: false, muted: false })).toBe(true);
    expect(previewSilenced({ available: true, muted: true })).toBe(true);
  });
  it("every species name has a speakable preview", () => {
    for (const def of Object.values(SPECIES)) expect(previewText(def.name)).toMatch(/^[A-Z][a-z -]*!$/);
  });
});
