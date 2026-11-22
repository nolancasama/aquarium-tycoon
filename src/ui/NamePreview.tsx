import { SPECIES } from "../game/data/fish";
import type { SpeciesId } from "../game/types";
import { FishPicture } from "./Portraits";
import { Ja } from "./Ja";
import { previewName } from "./namePreviewLogic";
import { SpeakerBadge, useNameSpeaker } from "./NameSpeaker";
import "./NamePreview.css";

/**
 * Local vocabulary feedback: never dispatches an answer or a shop action.
 * The English name stays hidden until tapped: the order itself is the English
 * the child must produce ("A clownfish, please!").
 */
export function NamePreview({ species }: { species: SpeciesId }) {
  const def = SPECIES[species];
  const { tap, playing, silenced, play } = useNameSpeaker(def.name);

  return <div className="name-preview">
    <button type="button" className="name-preview-button" aria-label={`Hear: ${previewName(def.name)}`}
      onClick={(e) => { e.stopPropagation(); play(); }}
      onKeyDown={(e) => e.stopPropagation()} onKeyUp={(e) => e.stopPropagation()}>
      <span key={tap} className={tap ? "name-preview-picture pulse" : "name-preview-picture"}>
        <FishPicture species={species} size={110} />
      </span>
      <SpeakerBadge playing={playing} silenced={silenced} className="name-preview-speaker" />
    </button>
    {tap > 0 && <span className="name-preview-label" role="status">
      {previewName(def.name)}<Ja>{def.ja}</Ja>
    </span>}
  </div>;
}
