import { commit, getGame, model, setGame, toast, updateModel } from "../store";
import { effect, rt } from "../runtime";
import { TANKS, type TankDef } from "../data/tanks";
import { foodsFor } from "../data/food";
import { CLEAN_FINISH, FEED_AMOUNT, cleanTo, feedBy, markCleaned, markFed, tankById, type TankRec } from "../logic/model";
import { createGrime, grimeClean, seedOf, settle, wipe, wipeStroke } from "./grime";
import type { CleanSession, FeedSession, GrimeEntry } from "./types";
import type { TankType } from "../types";
import { pelletsPerFeed, pourPellet } from "../sim";
import { latchRushCare } from "../rush/flow";
import { toWorld } from "../world";
import { audio } from "../../audio/audio";
import { speak } from "../flow/ask";

/**
 * Manual feeding and cleaning of an ordinary indoor tank (tanks without the
 * automatic feeder / cleaner). The scene turns pointer input into glass or
 * tub positions and calls in here; this module owns the rules: dirt comes off
 * only where the sponge passes, food counts only once it is poured over the
 * opening, one session can never pour more than one feeding, and the model
 * is committed a few times a second (never per pointer move).
 *
 * Coordinates are the tank's water-local frame: x across the front, y up from
 * the bottom of the water (0..h), z toward the viewer.
 */

const COMMIT_EVERY = 0.2;
/** Food points per second while the tub is tipped over the water. */
const POUR_RATE = 38;
/** Seconds the automatic magnetic cleaner takes for the whole front glass. */
export const AUTO_CLEAN_SECONDS = 2.8;
/** A session in its closing moment (the tub tips back, the sponge fades). */
const ENDING_SECONDS = 0.7;

let sessionId = 1;

export const session = () => rt.care.session;

// ------------------------------------------------------------------ glass

/** z of the front glass at x (water-local), for every supported tank shape. */
export function frontZ(def: TankDef, x: number): number {
  const ax = Math.min(Math.abs(x), def.w / 2);
  switch (def.shape) {
    case "bow":
      return def.d / 2 + (def.bulge ?? 0) * (1 - (2 * ax / def.w) ** 2);
    case "round":
      return (def.d / 2) * Math.sqrt(Math.max(0, 1 - (2 * ax / def.w) ** 2));
    case "hex":
      return Math.min(def.d / 2, def.d - (2 * def.d / def.w) * ax);
    case "reef": {
      const cut = 0.16;
      return ax > def.w / 2 - cut ? def.d / 2 - (ax - (def.w / 2 - cut)) : def.d / 2;
    }
    default:
      return def.d / 2;
  }
}

/** z of the back glass at x (every shape is symmetric front to back except the bow front). */
export function rearZ(def: TankDef, x: number): number {
  return def.shape === "bow" ? -def.d / 2 : -frontZ(def, x);
}

/** The automatic feeder sits on the back rim, left of centre; its outlet drops food just inside. */
export function feederSpot(type: TankType) {
  const def = TANKS[type];
  const x = -def.w * (def.shape === "round" || def.shape === "hex" ? 0.12 : 0.2);
  return { x, z: rearZ(def, x) };
}

export function feederOutlet(type: TankType) {
  const spot = feederSpot(type);
  return { x: spot.x, z: spot.z + 0.1, spread: 0.6 };
}

/** Glass point (water-local) of glass coordinates u, v in 0..1. */
export function glassPoint(def: TankDef, u: number, v: number) {
  const x = (u - 0.5) * def.w;
  return { x, y: v * def.h, z: frontZ(def, x) };
}

/** Sponge radius on the glass (m): bigger tanks get a bigger sponge, so a clean takes about as long. */
export function spongeRadius(def: TankDef) {
  return 0.085 * Math.min(def.w, def.h) + 0.012;
}

/** The glass dirt of a tank, created on first use from its saved cleanliness. */
export function grimeFor(tank: Pick<TankRec, "id" | "type" | "clean">): GrimeEntry {
  let entry = rt.care.grimes.get(tank.id);
  if (!entry || entry.type !== tank.type) {
    const def = TANKS[tank.type];
    entry = { type: tank.type, g: createGrime(def.w, def.h, seedOf(tank.id)) };
    settle(entry.g, tank.clean);
    rt.care.grimes.set(tank.id, entry);
  }
  return entry;
}

/** Is the automatic magnetic cleaner still crossing this tank's glass? */
export function autoCleaning(tankId: string) {
  const t0 = rt.cleaning.get(tankId);
  return t0 !== undefined && rt.time - t0 >= 0 && rt.time - t0 < AUTO_CLEAN_SECONDS;
}

/**
 * Keep a tank's glass in step with its saved cleanliness. Dirt does not grow
 * back on a tank while the player is wiping it, and the automatic cleaner's
 * sweep removes dirt itself before the rest fades.
 */
export function syncGrime(tank: TankRec) {
  const entry = grimeFor(tank);
  if (autoCleaning(tank.id)) return entry;
  const s = rt.care.session;
  settle(entry.g, tank.clean, !(s?.kind === "clean" && s.tankId === tank.id));
  return entry;
}

/**
 * The magnetic cleaner's path over the glass at t (0..1): in from behind the
 * right-hand frame, sweeping rows from the top down, and back again.
 */
export function cleanerPath(def: TankDef, t: number) {
  const rv = (spongeRadius(def) * 1.3) / def.h;
  const rows = Math.max(3, Math.ceil(0.92 / (rv * 1.6)));
  const top = 1 - rv * 0.8, bottom = 0.06 + rv * 0.6;
  // Arc length: dock -> first row, the rows, the drops between rows, then home.
  const pad = 0.04;
  const legs: { u0: number; v0: number; u1: number; v1: number }[] = [];
  let u = 1 + pad, v = top;
  legs.push({ u0: u, v0: bottom, u1: u, v1: top });
  for (let r = 0; r < rows; r++) {
    const vy = top + (bottom - top) * (rows === 1 ? 0 : r / (rows - 1));
    if (r > 0) { legs.push({ u0: u, v0: v, u1: u, v1: vy }); v = vy; }
    const to = r % 2 === 0 ? -pad * 0.5 : 1 + pad * 0.5;
    legs.push({ u0: u, v0: v, u1: to, v1: v });
    u = to;
  }
  legs.push({ u0: u, v0: v, u1: 1 + pad, v1: bottom });
  const length = legs.reduce((n, l) => n + Math.hypot((l.u1 - l.u0) * def.w, (l.v1 - l.v0) * def.h), 0);
  let at = Math.max(0, Math.min(1, t)) * length;
  for (const l of legs) {
    const len = Math.hypot((l.u1 - l.u0) * def.w, (l.v1 - l.v0) * def.h);
    if (at <= len || l === legs[legs.length - 1]) {
      const k = len > 0 ? Math.min(1, at / len) : 1;
      return { u: l.u0 + (l.u1 - l.u0) * k, v: l.v0 + (l.v1 - l.v0) * k };
    }
    at -= len;
  }
  return { u: 1 + pad, v: bottom };
}

const autoLast = new Map<string, { u: number; v: number }>();

/** Run the automatic cleaners' wiping (called every frame). The model was already set to clean. */
export function stepAutoCleaners() {
  for (const [tankId, t0] of rt.cleaning) {
    const tank = tankById(model(), tankId);
    const entry = tank && rt.care.grimes.get(tankId);
    const age = rt.time - t0;
    if (!tank || !entry || !tank.upgrades.cleaner || age < 0) { autoLast.delete(tankId); continue; }
    if (age >= AUTO_CLEAN_SECONDS) {
      if (autoLast.delete(tankId)) settle(entry.g, tank.clean);
      continue;
    }
    const def = TANKS[tank.type];
    const p = cleanerPath(def, age / AUTO_CLEAN_SECONDS);
    const prev = autoLast.get(tankId) ?? p;
    const r = spongeRadius(def) * 1.3;
    wipeStroke(entry.g, prev.u, prev.v, p.u, p.v, r / def.w, r / def.h);
    autoLast.set(tankId, p);
  }
}

// ------------------------------------------------------------------ feeding geometry

export function tubScale(def: TankDef) {
  return Math.max(0.9, Math.min(1.6, def.h / 1.1));
}

/** Where the food tub waits: in front of the lower right of the glass. */
export function tubRest(def: TankDef) {
  const s = tubScale(def);
  const x = def.w / 2 - 0.22 * s;
  return { x, y: 0.2 * s, z: frontZ(def, x) + 0.2 * s };
}

/** The tub's mouth, tipped toward -x by `tilt` (0..1). */
export function tubMouth(def: TankDef, x: number, y: number, tilt: number) {
  const half = 0.11 * tubScale(def);
  const a = tilt * 1.95;
  return { x: x - Math.sin(a) * half, y: y + Math.cos(a) * half };
}

/** The tub can pour: held over the opening and high enough above the rim. */
export function overOpening(def: TankDef, x: number, y: number) {
  const s = tubScale(def);
  const mouth = tubMouth(def, x, y, 1);
  return y >= def.h + 0.1 * s && Math.abs(mouth.x) <= def.w / 2 - 0.12 && Math.abs(x) <= def.w / 2 + 0.05;
}

/** The tub slides back over the opening as it rises above the rim. */
function tubZ(def: TankDef, y: number) {
  const rest = tubRest(def);
  const k = Math.max(0, Math.min(1, (y - (def.h - 0.12)) / 0.2));
  return rest.z * (1 - k);
}

// ------------------------------------------------------------------ sessions

function base(tank: TankRec, first: boolean) {
  return { id: sessionId++, tankId: tank.id, type: tank.type as TankType, t0: rt.time, touched: false, first, nextCommit: rt.time + COMMIT_EVERY, ending: null };
}

/** Clean: the camera stays on the close-up, the sponge appears on the glass. */
export function startClean(tank: TankRec) {
  const first = !model().progress.cleanedOnce;
  grimeFor(tank);
  const s: CleanSession = { ...base(tank, first), kind: "clean", u: 0.5, v: 0.32, down: false, last: null, rubT: -10, soundT: -10, startClean: tank.clean };
  rt.care.session = s;
  setGame({ care: { id: s.id, kind: "clean", tankId: tank.id, canFinish: tank.clean >= CLEAN_FINISH, first }, foodStrip: null, panel: null });
}

/** Feed: the food tub appears beside the glass, ready to be lifted to the top. */
export function startFeed(tank: TankRec) {
  const def = TANKS[tank.type];
  const first = !model().progress.fedOnce;
  const budget = Math.max(1, Math.min(FEED_AMOUNT, 100 - tank.food));
  const rest = tubRest(def);
  const s: FeedSession = {
    ...base(tank, first), kind: "feed", budget, poured: 0, committed: 0,
    x: rest.x, y: rest.y, z: rest.z, tx: rest.x, ty: rest.y, held: false, tilt: 0, pouring: false,
    pellets: 0, pelletsTotal: Math.max(3, Math.round(pelletsPerFeed(tank.id) * budget / FEED_AMOUNT)), soundT: -10
  };
  rt.care.session = s;
  setGame({ care: { id: s.id, kind: "feed", tankId: tank.id, canFinish: false, first }, foodStrip: null, panel: null });
}

/** Cleanliness the glass of the current cleaning session shows. */
export function sessionClean(): number | null {
  const s = rt.care.session;
  if (s?.kind !== "clean") return null;
  const entry = rt.care.grimes.get(s.tankId);
  return entry ? grimeClean(entry.g) : null;
}

// ------------------------------------------------------------------ input (from the scene)

/** Pointer pressed or moved on the glass at (u, v); null when it left the glass. */
export function cleanAt(u: number | null, v: number | null, press: boolean) {
  const s = rt.care.session;
  if (s?.kind !== "clean" || s.ending !== null) return;
  if (u === null || v === null) {
    s.last = null;
    return;
  }
  if (!press && !s.down) return;
  s.down = true;
  s.touched = true;
  const tank = tankById(model(), s.tankId);
  const entry = tank && grimeFor(tank);
  if (!tank || !entry) return;
  const def = TANKS[tank.type];
  const r = spongeRadius(def);
  const from = s.last ?? { u, v };
  const removed = s.last ? wipeStroke(entry.g, from.u, from.v, u, v, r / def.w, r / def.h) : wipe(entry.g, u, v, r / def.w, r / def.h);
  s.u = u;
  s.v = v;
  s.last = { u, v };
  if (removed > 0.05) {
    s.rubT = rt.time;
    if (rt.time - s.soundT > 0.16) {
      s.soundT = rt.time;
      audio.play("wipe");
    }
  }
}

export function cleanRelease() {
  const s = rt.care.session;
  if (s?.kind !== "clean") return;
  s.down = false;
  s.last = null;
}

/** Pointer pressed or moved: the tub follows (x, y in the water-local frame). */
export function feedAt(x: number, y: number) {
  const s = rt.care.session;
  if (s?.kind !== "feed" || s.ending !== null) return;
  const def = TANKS[s.type];
  s.held = true;
  s.touched = true;
  s.tx = Math.max(-def.w / 2 - 0.25, Math.min(def.w / 2 + 0.25, x));
  s.ty = Math.max(0.1, Math.min(def.h + 0.55 * tubScale(def), y));
}

export function feedRelease() {
  const s = rt.care.session;
  if (s?.kind !== "feed") return;
  s.held = false;
}

// ------------------------------------------------------------------ per frame

function commitClean(s: CleanSession) {
  const entry = rt.care.grimes.get(s.tankId);
  if (!entry) return;
  if (commit(cleanTo(model(), s.tankId, grimeClean(entry.g))).ok) latchRushCare();
}

function commitFeed(s: FeedSession) {
  const amount = s.poured - s.committed;
  if (amount <= 0.001) return;
  if (commit(feedBy(model(), s.tankId, amount)).ok) {
    s.committed = s.poured;
    latchRushCare();
  }
}

/** Advance the session in progress (called every frame by the scene). */
export function careTick(dt: number) {
  stepAutoCleaners();
  const s = rt.care.session;
  if (!s) return;
  const g = getGame();
  const tank = tankById(g.model, s.tankId);
  // Leaving the close-up (or anything replacing the tank) ends the session; progress so far is kept.
  if (s.ending === null && (!tank || tank.type !== s.type || g.screen !== "game" || g.view !== "tank" || g.tankId !== s.tankId)) {
    endCare(false);
    return;
  }
  if (s.ending !== null) {
    if (rt.time - s.ending >= ENDING_SECONDS) {
      rt.care.session = null;
      if (getGame().care?.id === s.id) setGame({ care: null });
    }
    if (s.kind === "feed") stepTub(s, dt);
    return;
  }
  if (s.kind === "clean") {
    const clean = sessionClean() ?? 0;
    if (rt.time >= s.nextCommit) {
      s.nextCommit = rt.time + COMMIT_EVERY;
      commitClean(s);
    }
    if (clean >= CLEAN_FINISH && !g.care?.canFinish && g.care?.id === s.id) {
      audio.play("correct");
      setGame({ care: { ...g.care, canFinish: true } });
    }
    // Spotless: nothing left to do.
    if (clean >= 99.6 && !s.down) finishCare();
    return;
  }
  stepTub(s, dt);
  if (s.pouring) {
    const before = s.poured;
    s.poured = Math.min(s.budget, s.poured + POUR_RATE * dt);
    if (s.poured > before) {
      const def = TANKS[s.type];
      const mouth = tubMouth(def, s.x, s.y, s.tilt);
      const x = Math.max(-def.w / 2 + 0.1, Math.min(def.w / 2 - 0.1, mouth.x));
      while (s.pellets < s.pelletsTotal && s.poured / s.budget >= (s.pellets + 0.5) / s.pelletsTotal) {
        pourPellet(s.tankId, s.type, s.pellets, x, Math.min(0.12, frontZ(def, x) - 0.12));
        s.pellets++;
      }
      if (rt.time - s.soundT > 0.22) {
        s.soundT = rt.time;
        audio.play("pour");
      }
    }
  }
  if (rt.time >= s.nextCommit) {
    s.nextCommit = rt.time + COMMIT_EVERY;
    commitFeed(s);
  }
  if (s.poured >= s.budget - 1e-6) finishCare();
}

function stepTub(s: FeedSession, dt: number) {
  const def = TANKS[s.type];
  const rest = tubRest(def);
  const tx = s.held && s.ending === null ? s.tx : rest.x;
  const ty = s.held && s.ending === null ? s.ty : rest.y;
  const k = 1 - Math.exp(-dt * (s.held ? 18 : 6));
  s.x += (tx - s.x) * k;
  s.y += (ty - s.y) * k;
  s.z = tubZ(def, s.y);
  const valid = s.ending === null && s.held && overOpening(def, s.x, s.y);
  s.tilt = Math.max(0, Math.min(1, s.tilt + (valid ? 1 : -1) * dt * 5));
  s.pouring = valid && s.tilt > 0.7 && s.poured < s.budget;
}

/** The world point of the current tub (e2e, hints). */
export function tubWorld() {
  const s = rt.care.session;
  const tank = s && tankById(model(), s.tankId);
  if (s?.kind !== "feed" || !tank) return null;
  return toWorld(tank.slot, { x: s.x, y: s.y, z: s.z });
}

// ------------------------------------------------------------------ ending

/**
 * Finish: a clean of at least CLEAN_FINISH (or one that was already that
 * clean) completes the cleaning lesson; a feeding that poured food completes
 * the feeding lesson. Remaining dirt stays where it is.
 */
export function finishCare() {
  const s = rt.care.session;
  if (!s || s.ending !== null) return;
  const tank = tankById(model(), s.tankId);
  s.ending = rt.time;
  if (s.kind === "clean") {
    s.down = false;
    commitClean(s);
    const clean = sessionClean() ?? 0;
    if (clean >= CLEAN_FINISH || (tank && tank.clean >= CLEAN_FINISH)) {
      const first = !model().progress.cleanedOnce;
      updateModel(markCleaned);
      audio.play("happy");
      if (tank) {
        const def = TANKS[tank.type];
        for (const u of [0.25, 0.5, 0.75]) {
          const p = toWorld(tank.slot, glassPoint(def, u, 0.55));
          effect("sparkle", p.x, p.y, p.z + 0.05, 4);
        }
      }
      toast({ en: "It's clean!", ja: "ピカピカに なったね!", tone: "good" });
      if (first) void speak("It's clean!");
    }
  } else {
    s.held = false;
    commitFeed(s);
    if (s.poured > 0 && tank) {
      const first = !model().progress.fedOnce;
      updateModel(markFed);
      audio.play("happy");
      const fed = tankById(model(), s.tankId) ?? tank;
      // The usual food words, after the food is in.
      setGame({ foodStrip: { id: s.id, tankId: s.tankId, foods: foodsFor(fed.fish), until: rt.time + 4 } });
      if (first) void speak("They're happy!");
    }
  }
}

/** Stop early (or leave): everything already wiped or poured is kept. */
export function endCare(keepFinish = true) {
  const s = rt.care.session;
  if (!s) return;
  if (s.kind === "clean") {
    s.down = false;
    commitClean(s);
  } else {
    s.held = false;
    commitFeed(s);
    if (s.poured > 0) updateModel(markFed);
  }
  if (keepFinish && s.ending === null) {
    s.ending = rt.time;
    return;
  }
  rt.care.session = null;
  if (getGame().care?.id === s.id) setGame({ care: null });
}

/** The session as plain data (e2e hooks). */
export function careSnapshot() {
  const s = rt.care.session;
  if (!s) return null;
  if (s.kind === "clean") return { kind: s.kind, tankId: s.tankId, clean: sessionClean(), down: s.down, ending: s.ending !== null };
  return { kind: s.kind, tankId: s.tankId, poured: s.poured, budget: s.budget, pouring: s.pouring, tilt: s.tilt, x: s.x, y: s.y, ending: s.ending !== null };
}

/** A cleaning session's glass is visibly dirty here (tests: localized removal). */
export function dirtAt(tankId: string, u: number, v: number) {
  const entry = rt.care.grimes.get(tankId);
  if (!entry) return null;
  const g = entry.g;
  const i = Math.min(g.cols - 1, Math.max(0, Math.floor(u * g.cols)));
  const j = Math.min(g.rows - 1, Math.max(0, Math.floor(v * g.rows)));
  return g.d[j * g.cols + i];
}
