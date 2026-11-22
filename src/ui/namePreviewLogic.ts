/** Display names retain spaces, without reading multiword names as title case. */
export function previewName(name: string): string {
  const lower = name.trim().toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function previewText(name: string): string {
  return `${previewName(name)}!`;
}

export function canSpeakPreview(state: { available: boolean; muted: boolean; listening: boolean; speaking: boolean }): boolean {
  return state.available && !state.muted && !state.listening && !state.speaking;
}

/** Speech that can never play here (no TTS, or SFX volume at zero): show a crossed speaker. */
export function previewSilenced(state: { available: boolean; muted: boolean }): boolean {
  return !state.available || state.muted;
}

/** "Tap the speaker to listen!" appears a few times, and never after a speaker has been tapped. */
export const NAME_HINT_MAX_VIEWS = 4;

export function showNameHint(settings: { namePreviewUsed?: boolean; nameHintViews?: number }): boolean {
  return !settings.namePreviewUsed && (settings.nameHintViews ?? 0) < NAME_HINT_MAX_VIEWS;
}
