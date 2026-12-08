import type { MicLevelSummary } from "./micLevel";

/**
 * What one listening session was, judged before it can count as a miss.
 * Only "answer" (a transcript arrived) and "unheard" (credible speech, no
 * transcript) are the child's genuine attempts. Pressing the mic without
 * speaking is "silent" and never advances the miss ladder.
 */
export type AttemptKind = "answer" | "unheard" | "silent" | "technical" | "dead";

export interface AttemptEvidence {
  /** The recogniser produced any non-empty transcript. */
  heard: boolean;
  /** The recogniser fired speechstart (its own voice-activity detector). */
  speechStarted: boolean;
  /** Soft recognition errors (hard permission errors are handled before this). */
  errors: readonly string[];
  /** Local meter summary, or null when the meter was unavailable. */
  summary: MicLevelSummary | null;
}

// Short answers ("Three!") are ~300-500 ms; quiet children stay above ACTIVITY_RMS.
export const SPEECH_MIN_ACTIVE_MS = 200;
// A muted or broken microphone delivers digital silence; any real room is louder.
export const DEAD_SIGNAL_RMS = 0.002;
export const DEAD_SIGNAL_MIN_MS = 2000;
/** Consecutive technical failures before tap answers appear as a fallback. */
export const TECH_FALLBACK_AFTER = 3;

export function classifySpeechAttempt(e: AttemptEvidence): AttemptKind {
  if (e.heard) return "answer";
  if (e.errors.some((err) => err !== "no-speech")) return "technical";
  if (e.summary && e.summary.durationMs >= DEAD_SIGNAL_MIN_MS && e.summary.peakRms < DEAD_SIGNAL_RMS) return "dead";
  if (e.errors.includes("no-speech")) return "silent";
  // Both detectors must agree when both exist: classroom noise alone moves the meter.
  if (e.speechStarted && (!e.summary || e.summary.activeMs >= SPEECH_MIN_ACTIVE_MS)) return "unheard";
  return "silent";
}
