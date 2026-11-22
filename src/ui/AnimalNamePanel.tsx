import { useEffect, useRef, useState } from "react";
import { canNameAnimal, saveSelectedAnimalName, type NamingArea } from "../game/flow/animalNames";
import { animalName } from "../game/logic/animalNames";
import { setGame, useGame } from "../game/store";
import { SpeakerBadge, SpeakerHint, useNameSpeaker } from "./NameSpeaker";
import "./AnimalNamePanel.css";

function NameInput({ name, onClose }: { name: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(name);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    input.current?.focus();
    input.current?.select();
    return () => element?.close();
  }, []);
  const save = (value: string) => { saveSelectedAnimalName(value); onClose(); };
  return (
    <dialog ref={dialog} className="animal-name-dialog panel ui" aria-labelledby="animal-name-title"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault();
      }}
      onCancel={(event) => { event.preventDefault(); onClose(); }} data-testid="animal-name-dialog">
      <form onSubmit={(event) => { event.preventDefault(); save(draft); }}>
        <h2 id="animal-name-title">Name / なまえ</h2>
        <label htmlFor="animal-name-input">Your animal’s name / なまえ</label>
        <input ref={input} id="animal-name-input" data-testid="animal-name-input" value={draft}
          onChange={(event) => setDraft(event.target.value)} aria-describedby="animal-name-help"
          autoComplete="off" enterKeyHint="done" />
        <p id="animal-name-help">1–12 characters / 1〜12もじ<br />Japanese, letters, numbers, spaces, - and '.</p>
        <div className="animal-name-actions">
          <button className="primary" type="submit" data-testid="animal-name-save">OK</button>
          <button className="secondary" type="button" onClick={onClose}>Cancel / やめる</button>
        </div>
        <button className="secondary animal-name-default" type="button" onClick={() => save("")}
          data-testid="animal-name-default">Default name / もとの なまえ</button>
      </form>
    </dialog>
  );
}

/** The species word (not the pet name, which may be Japanese) with the shared speaker. */
function SpeciesLine({ area }: { area: NamingArea }) {
  const word = area === "coast" ? "Penguin" : "Dolphin";
  const { playing, silenced, play } = useNameSpeaker(word);
  return (
    <div className="animal-species">
      <button type="button" className="animal-species-speaker" aria-label={`Hear: ${word}`} data-testid="animal-species-speaker"
        onClick={(e) => { e.stopPropagation(); play(); }}>
        <SpeakerBadge playing={playing} silenced={silenced} size={36} />
        <span className="animal-species-word">{word}</span>
        <small lang="ja">{area === "coast" ? "ペンギン" : "イルカ"}</small>
      </button>
      <SpeakerHint className="side" />
    </div>
  );
}

function SelectedAnimal({ area, id }: { area: NamingArea; id: string }) {
  const name = useGame((s) => animalName(s.model, area, id));
  const [editing, setEditing] = useState(false);
  const nameButton = useRef<HTMLButtonElement>(null);
  const close = () => { setEditing(false); nameButton.current?.focus(); };
  return (
    <section className="animal-name-panel panel ui" aria-label="Selected animal" data-testid="animal-name-panel" data-animal-id={id}>
      <SpeciesLine area={area} />
      <div><strong data-testid="animal-selected-name">{name}</strong>
        <button className="secondary" ref={nameButton} onClick={() => setEditing(true)} data-testid="animal-name-open">Name / なまえ</button>
        <button className="secondary animal-name-close" aria-label="Close animal info" onClick={() => setGame({ animalSelection: null })}>×</button>
      </div>
      {editing && <NameInput name={name} onClose={close} />}
    </section>
  );
}

export function AnimalNamePanel({ area }: { area: NamingArea }) {
  const selected = useGame((s) => s.animalSelection);
  const free = useGame((s) => canNameAnimal(area, s));
  useEffect(() => () => { setGame({ animalSelection: null }); }, []);
  if (!free || selected?.area !== area) return null;
  return <SelectedAnimal key={selected.id} area={area} id={selected.id} />;
}
