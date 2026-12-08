import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListenHandlers } from "../../audio/recognition";
import type { MicLevelSummary } from "../../audio/micLevel";
import { DEFAULT_SETTINGS, getGame, setGame } from "../store";
import { ask, cancelAsk, MIC_DEBOUNCE_MS, micPress } from "./ask";

const sessions: { h: ListenHandlers; cancel: ReturnType<typeof vi.fn> }[] = [];
let meterSummary: MicLevelSummary | null = null;
let clock = 1000;

vi.mock("../../audio/audio", () => ({ audio: { play: vi.fn(), setListening: vi.fn() } }));
vi.mock("../../audio/tts", () => ({ tts: { cancel: vi.fn(), speak: vi.fn(async () => {}) } }));
vi.mock("../../audio/micLevel", async (orig) => ({
  ...(await orig<typeof import("../../audio/micLevel")>()),
  canMeterDuringRecognition: async () => false,
  createMicLevel: () => ({ stop: () => meterSummary, start: async () => "unavailable", subscribe: () => () => {}, latest: { rms: 0, clipFraction: 0 }, available: false })
}));
vi.mock("../../audio/recognition", () => ({
  HARD_ERRORS: new Set(["not-allowed"]),
  recognition: {
    supported: true,
    listen: vi.fn((h: ListenHandlers) => {
      let ended = false;
      const end = () => { if (!ended) { ended = true; h.onEnd(); } };
      const cancel = vi.fn(end);
      sessions.push({ h: { ...h, onEnd: end }, cancel });
      return cancel;
    })
  }
}));

const last = () => sessions[sessions.length - 1].h;
const press = (advance = MIC_DEBOUNCE_MS + 50) => { clock += advance; micPress(); };
const talking: MicLevelSummary = { peakRms: 0.2, activeMs: 700, sustainedClipMs: 0, durationMs: 1800 };
const quietRoom: MicLevelSummary = { peakRms: 0.02, activeMs: 0, sustainedClipMs: 0, durationMs: 1800 };

describe("microphone spam never unlocks the answers", () => {
  beforeEach(() => {
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    sessions.length = 0;
    meterSummary = null;
    setGame({ prompt: null, mode: "play", micState: "ready", settings: { ...DEFAULT_SETTINGS } });
    void ask({ kind: "command", options: ["feedFish"], cancellable: true });
  });
  afterEach(() => { cancelAsk(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("20 presses without speaking (start then stop) leave misses at 0", () => {
    meterSummary = quietRoom;
    for (let i = 0; i < 20; i++) {
      press(); // start
      press(); // stop after the debounce
    }
    expect(getGame().prompt).toMatchObject({ misses: 0, buttons: false, status: "silent" });
  });

  it("20 silent sessions that time out with no-speech leave misses at 0", () => {
    meterSummary = quietRoom;
    for (let i = 0; i < 20; i++) {
      press();
      last().onError("no-speech");
      last().onEnd();
    }
    expect(getGame().prompt).toMatchObject({ misses: 0, buttons: false, status: "silent" });
  });

  it("a double tap does not stop the session it just started", () => {
    press();
    press(50);
    expect(getGame().prompt?.status).toBe("listening");
    expect(sessions[0].cancel).not.toHaveBeenCalled();
  });

  it("three genuine wrong answers unlock the buttons as before", () => {
    for (let i = 1; i <= 3; i++) {
      press();
      last().onSpeech?.();
      last().onResult(["clean the tank"], true);
      last().onEnd();
      expect(getGame().prompt?.misses).toBe(i);
    }
    expect(getGame().prompt).toMatchObject({ buttons: true, highlight: true });
  });

  it("credible speech without a transcript counts once, with the unheard message", () => {
    meterSummary = talking;
    press();
    last().onSpeech?.();
    last().onSpeech?.();
    last().onEnd();
    expect(getGame().prompt).toMatchObject({ misses: 1, status: "miss", micFeedback: "unheard" });
  });

  it("duplicate and stale callbacks count at most once per session", () => {
    press();
    const first = last();
    first.onResult(["clean the tank"], true);
    first.onEnd();
    first.onEnd();
    expect(getGame().prompt?.misses).toBe(1);
    press();
    // Late events from the finished session are ignored.
    first.onResult(["feed the fish"], true);
    first.onEnd();
    expect(getGame().prompt).toMatchObject({ misses: 1, status: "listening" });
  });

  it("network failures are not misses, but three in a row show tap answers", () => {
    for (let i = 0; i < 3; i++) {
      press();
      last().onError("network");
      last().onEnd();
    }
    expect(getGame().prompt).toMatchObject({ misses: 0, status: "retry", buttons: true, highlight: false });
  });

  it("a silent session resets the technical streak", () => {
    press(); last().onError("network"); last().onEnd();
    press(); last().onError("network"); last().onEnd();
    press(); last().onError("no-speech"); last().onEnd();
    press(); last().onError("network"); last().onEnd();
    expect(getGame().prompt).toMatchObject({ misses: 0, buttons: false });
  });

  it("a permission error still switches to buttons at once", () => {
    press();
    last().onError("not-allowed");
    last().onEnd();
    expect(getGame()).toMatchObject({ micState: "blocked" });
    expect(getGame().prompt).toMatchObject({ misses: 0, buttons: true });
  });

  it("leaving the activity during recognition stops it and counts nothing", () => {
    press();
    const s = sessions[0];
    cancelAsk();
    expect(s.cancel).toHaveBeenCalled();
    expect(getGame().prompt).toBeNull();
    s.h.onResult(["clean the tank"], true);
    s.h.onEnd();
    expect(getGame().prompt).toBeNull();
  });

  it("a correct answer still succeeds at once", () => {
    vi.stubGlobal("window", { setTimeout: () => 0 });
    press();
    last().onResult(["feed the fish"], false);
    expect(getGame().prompt).toMatchObject({ status: "correct", misses: 0 });
  });
});
