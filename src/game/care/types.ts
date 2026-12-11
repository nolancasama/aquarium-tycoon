import type { TankType } from "../types";
import type { Grime } from "./grime";

/** Per-frame state of a manual care session (runtime only, never saved). */
interface SessionBase {
  id: number;
  tankId: string;
  type: TankType;
  /** rt.time the session began. */
  t0: number;
  /** The player has pressed on the glass / picked up the food at least once. */
  touched: boolean;
  /** First manual session of this kind: hands-on guidance is shown. */
  first: boolean;
  /** rt.time of the next throttled model commit. */
  nextCommit: number;
  /** Set when the session is over (its end is being shown). */
  ending: number | null;
}

export interface CleanSession extends SessionBase {
  kind: "clean";
  /** Sponge on the glass, in glass units (u right, v up). */
  u: number;
  v: number;
  down: boolean;
  /** Last pressed point of the current stroke. */
  last: { u: number; v: number } | null;
  /** rt.time of the last stroke that removed dirt, and of the last wipe sound. */
  rubT: number;
  soundT: number;
  /** Cleanliness when the session began. */
  startClean: number;
}

export interface FeedSession extends SessionBase {
  kind: "feed";
  /** Food points this session may pour (the meter rises by exactly this much at most). */
  budget: number;
  poured: number;
  committed: number;
  /** Tub position in the tank's local frame (x across, y up from the floor, z toward the viewer). */
  x: number;
  y: number;
  z: number;
  /** Where the pointer wants the tub. */
  tx: number;
  ty: number;
  held: boolean;
  /** 0 upright .. 1 fully tipped. */
  tilt: number;
  pouring: boolean;
  pellets: number;
  pelletsTotal: number;
  soundT: number;
}

export type CareSession = CleanSession | FeedSession;

export interface GrimeEntry {
  type: TankType;
  g: Grime;
}
