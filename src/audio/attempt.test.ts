import { describe, expect, it } from "vitest";
import { classifySpeechAttempt, type AttemptEvidence } from "./attempt";

const talking = { peakRms: 0.2, activeMs: 900, sustainedClipMs: 0, durationMs: 2500 };
const room = { peakRms: 0.02, activeMs: 0, sustainedClipMs: 0, durationMs: 2500 };
const base: AttemptEvidence = { heard: false, speechStarted: false, errors: [], summary: null };

describe("which listening sessions are the child's attempts", () => {
  it("any transcript is a genuine attempt, even with a later error", () => {
    expect(classifySpeechAttempt({ ...base, heard: true })).toBe("answer");
    expect(classifySpeechAttempt({ ...base, heard: true, errors: ["network"], summary: room })).toBe("answer");
  });

  it("silence and an immediate stop never count", () => {
    expect(classifySpeechAttempt({ ...base, errors: ["no-speech"], summary: room })).toBe("silent");
    expect(classifySpeechAttempt(base)).toBe("silent");
    expect(classifySpeechAttempt({ ...base, summary: { ...room, durationMs: 120 } })).toBe("silent");
  });

  it("background noise alone (meter active, recogniser heard no speech) is silent", () => {
    expect(classifySpeechAttempt({ ...base, summary: talking })).toBe("silent");
    expect(classifySpeechAttempt({ ...base, speechStarted: true, errors: ["no-speech"], summary: talking })).toBe("silent");
  });

  it("credible speech without a transcript counts, including short quiet answers", () => {
    expect(classifySpeechAttempt({ ...base, speechStarted: true, summary: talking })).toBe("unheard");
    expect(classifySpeechAttempt({ ...base, speechStarted: true, summary: { ...room, peakRms: 0.015, activeMs: 200 } })).toBe("unheard");
    // Without a meter the recogniser's own speech detection decides.
    expect(classifySpeechAttempt({ ...base, speechStarted: true })).toBe("unheard");
  });

  it("a speechstart blip with almost no sound does not count", () => {
    expect(classifySpeechAttempt({ ...base, speechStarted: true, summary: { ...room, activeMs: 130 } })).toBe("silent");
  });

  it("network and service failures are technical, never misses", () => {
    expect(classifySpeechAttempt({ ...base, errors: ["network"] })).toBe("technical");
    expect(classifySpeechAttempt({ ...base, speechStarted: true, errors: ["aborted"], summary: talking })).toBe("technical");
  });

  it("digital silence over a full session is a dead microphone", () => {
    expect(classifySpeechAttempt({ ...base, errors: ["no-speech"], summary: { ...room, peakRms: 0 } })).toBe("dead");
    expect(classifySpeechAttempt({ ...base, summary: { ...room, peakRms: 0, durationMs: 1500 } })).toBe("silent");
  });
});
