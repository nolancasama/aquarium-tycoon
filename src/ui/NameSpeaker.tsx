import { useEffect, useRef, useState } from "react";
import { tts } from "../audio/tts";
import { getGame, updateSettings, useGame } from "../game/store";
import { Ja } from "./Ja";
import { canSpeakPreview, previewSilenced, previewText, showNameHint } from "./namePreviewLogic";
import "./NamePreview.css";

/**
 * Shared "hear the animal's name" behaviour for every speaker in the game.
 * Uses the game's TTS (preview-owned speech only; never queued behind a prompt).
 */
export function useNameSpeaker(name: string) {
  const [tap, setTap] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [silenced, setSilenced] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const run = useRef(0);
  useEffect(() => () => { clearTimeout(timer.current); run.current++; }, []);

  function play() {
    setTap((n) => n + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setTap(0), 1800);
    const { settings, prompt } = getGame();
    if (!settings.namePreviewUsed) updateSettings({ namePreviewUsed: true });
    const state = { available: tts.available, muted: settings.sfx === 0 };
    setSilenced(previewSilenced(state));
    // No global cancel: a queued game prompt must keep its own speech.
    tts.cancelPreview();
    const id = ++run.current;
    if (canSpeakPreview({ ...state, listening: prompt?.status === "listening", speaking: tts.isSpeaking() })) {
      setPlaying(true);
      void tts.speak(previewText(name), { rate: 0.82, preview: true }).then(() => {
        if (run.current === id) setPlaying(false);
      });
    } else {
      setPlaying(false);
    }
  }

  return { tap, playing, silenced: tap > 0 && silenced, play };
}

/** The one speaker style used everywhere: a round badge with sound waves. */
export function SpeakerBadge({ playing, silenced, size = 30, className = "" }: { playing: boolean; silenced: boolean; size?: number; className?: string }) {
  const fresh = useGame((s) => !s.settings.namePreviewUsed);
  const state = silenced ? "off" : playing ? "playing" : fresh ? "fresh" : "";
  return (
    <span className={`speaker-badge ${state} ${className}`} style={{ width: size, height: size }} aria-hidden="true" data-testid="speaker-badge">
      <svg viewBox="0 0 48 48" width={size * 0.66} height={size * 0.66}>
        <path d="M8 18h8l10-9v30l-10-9H8z" fill="currentColor" />
        {silenced
          ? <path d="M33 18l10 12M43 18L33 30" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          : <>
            <path className="wave w1" d="M32 17a9 9 0 0 1 0 14" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
            <path className="wave w2" d="M37 11a17 17 0 0 1 0 26" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
          </>}
      </svg>
    </span>
  );
}

/**
 * "Tap the speaker to listen!" beside the speakers, until a speaker is first tapped.
 * Shown a few times only, never modal; each mount counts as one view.
 */
export function SpeakerHint({ className = "" }: { className?: string }) {
  const [visible] = useState(() => showNameHint(getGame().settings));
  const used = useGame((s) => s.settings.namePreviewUsed);
  useEffect(() => {
    if (!visible) return;
    updateSettings({ nameHintViews: (getGame().settings.nameHintViews ?? 0) + 1 });
  }, [visible]);
  if (!visible || used) return null;
  return (
    <span className={`speaker-hint ${className}`} data-testid="speaker-hint">
      <SpeakerBadge playing={false} silenced={false} size={22} />
      <span><b>Tap the speaker to listen!</b><Ja>スピーカーを タップして きいてみよう！</Ja></span>
    </span>
  );
}
