/**
 * The dirt on a tank's front glass as a small grid of cells (0 clean .. 1
 * dirty). Pure data: the scene uploads it as a texture, manual cleaning wipes
 * it, and `settle` keeps its total in step with the tank's saved `clean` value.
 *
 * Dirt grows in irregular patches: every cell has a fixed growth weight from
 * seeded value noise (more near the sand and the corners), and new dirt goes
 * to the heaviest unsaturated cells first. The pattern is rebuilt from the
 * saved value after a reload, so the amount of visible dirt always matches the
 * cleanliness shown in the status panel.
 */

export interface Grime {
  cols: number;
  rows: number;
  /** Dirt per cell, row-major from the bottom-left (u right, v up). */
  d: Float32Array;
  /** Growth weight per cell (> 0). */
  w: Float32Array;
  /** Sum of d, kept in step with every change. */
  total: number;
  /** Bumped on every change, so a texture uploads only when needed. */
  version: number;
}

/** Cell size on the glass (m); a small tank is about 36 x 20 cells. */
const CELL = 0.045;

export function grimeSize(w: number, h: number) {
  return {
    cols: Math.max(16, Math.min(128, Math.round(w / CELL))),
    rows: Math.max(12, Math.min(64, Math.round(h / CELL)))
  };
}

function hash(x: number, y: number, seed: number) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** Smooth value noise on a lattice of `cell` grid units. */
function noise(x: number, y: number, cell: number, seed: number) {
  const gx = x / cell, gy = y / cell;
  const x0 = Math.floor(gx), y0 = Math.floor(gy);
  const fx = gx - x0, fy = gy - y0;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed), b = hash(x0 + 1, y0, seed);
  const c = hash(x0, y0 + 1, seed), d = hash(x0 + 1, y0 + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

export function seedOf(id: string) {
  let s = 7;
  for (let i = 0; i < id.length; i++) s = (Math.imul(s, 31) + id.charCodeAt(i)) | 0;
  return s >>> 0;
}

export function createGrime(w: number, h: number, seed: number): Grime {
  const { cols, rows } = grimeSize(w, h);
  const n = cols * rows;
  const weights = new Float32Array(n);
  // Patch scale relative to the glass: a few blotches across any tank.
  const big = Math.max(3, cols / 5), small = Math.max(2, cols / 14);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const u = (i + 0.5) / cols, v = (j + 0.5) / rows;
      const blot = noise(i, j * 1.15, big, seed) * 0.7 + noise(i, j, small, seed + 17) * 0.3;
      // Algae settles low on the glass and creeps from the frame edges.
      const low = Math.max(0, 0.45 - v) * 0.55;
      const edge = Math.max(0, 0.12 - Math.min(u, 1 - u, v, 1 - v)) * 2.2;
      const s = Math.min(1, Math.max(0, blot + low + edge - 0.32));
      weights[j * cols + i] = 0.004 + s * s * s;
    }
  }
  return { cols, rows, d: new Float32Array(n), w: weights, total: 0, version: 0 };
}

/** Cleanliness (0..100) the glass shows. */
export function grimeClean(g: Grime) {
  return Math.max(0, Math.min(100, 100 * (1 - g.total / g.d.length)));
}

/** Add dirt (in cells' worth) to the heaviest unsaturated cells first. */
function addDirt(g: Grime, amount: number) {
  for (let pass = 0; pass < 6 && amount > 1e-6; pass++) {
    let weight = 0;
    for (let i = 0; i < g.d.length; i++) if (g.d[i] < 1) weight += g.w[i];
    if (weight <= 0) break;
    // Concentrate on the patch cores: each pass fills them before spreading out.
    let added = 0;
    const k = amount / weight;
    for (let i = 0; i < g.d.length; i++) {
      const cur = g.d[i];
      if (cur >= 1) continue;
      const next = Math.min(1, cur + k * g.w[i]);
      added += next - cur;
      g.d[i] = next;
    }
    g.total += added;
    amount -= added;
  }
}

/** Fade every cell evenly (the glass became cleaner some other way). */
function fadeDirt(g: Grime, target: number) {
  if (g.total <= 0) return;
  const k = Math.max(0, target / g.total);
  let total = 0;
  for (let i = 0; i < g.d.length; i++) {
    g.d[i] = g.d[i] * k < 0.004 ? 0 : g.d[i] * k;
    total += g.d[i];
  }
  g.total = total;
}

/**
 * Bring the glass in step with a cleanliness value: new dirt grows into the
 * patches as the tank gets dirtier; a tank cleaned some other way fades.
 * `grow: false` only removes (used while the player is wiping this tank).
 */
export function settle(g: Grime, clean: number, grow = true) {
  const target = (1 - Math.max(0, Math.min(100, clean)) / 100) * g.d.length;
  const diff = target - g.total;
  if (Math.abs(diff) < 0.02 * Math.max(1, g.d.length / 400)) return false;
  if (diff > 0) {
    if (!grow) return false;
    addDirt(g, diff);
  } else fadeDirt(g, target);
  g.version++;
  return true;
}

/**
 * One sponge stamp at (u, v) on the glass, radius (ru, rv) in glass units.
 * Dirt under the core comes off fast, the rim less. Returns the dirt removed
 * (in cells), so wiping an already clean area returns 0.
 */
export function wipe(g: Grime, u: number, v: number, ru: number, rv: number, strength = 0.45): number {
  const cx = u * g.cols - 0.5, cy = v * g.rows - 0.5;
  const rx = Math.max(0.5, ru * g.cols), ry = Math.max(0.5, rv * g.rows);
  const i0 = Math.max(0, Math.floor(cx - rx)), i1 = Math.min(g.cols - 1, Math.ceil(cx + rx));
  const j0 = Math.max(0, Math.floor(cy - ry)), j1 = Math.min(g.rows - 1, Math.ceil(cy + ry));
  let removed = 0;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const idx = j * g.cols + i;
      const cur = g.d[idx];
      if (cur <= 0) continue;
      const dist = Math.hypot((i - cx) / rx, (j - cy) / ry);
      if (dist >= 1) continue;
      const k = dist < 0.7 ? 1 : (1 - dist) / 0.3;
      // A faint film left at the edge of a stroke counts as clean.
      const next = cur * (1 - strength * k) < 0.05 ? 0 : cur * (1 - strength * k);
      removed += cur - next;
      g.d[idx] = next;
    }
  }
  if (removed > 0) {
    g.total = Math.max(0, g.total - removed);
    g.version++;
  }
  return removed;
}

/** Stamps along a stroke, close enough that a fast swipe leaves no gaps. */
export function wipeStroke(g: Grime, u0: number, v0: number, u1: number, v1: number, ru: number, rv: number): number {
  const steps = Math.max(1, Math.ceil(Math.hypot((u1 - u0) / ru, (v1 - v0) / rv) / 0.3));
  let removed = 0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    removed += wipe(g, u0 + (u1 - u0) * t, v0 + (v1 - v0) * t, ru, rv);
  }
  return removed;
}

/** Texture bytes (one per cell) for the shader. */
export function grimeBytes(g: Grime, out: Uint8Array) {
  for (let i = 0; i < g.d.length; i++) out[i] = Math.round(g.d[i] * 255);
  return out;
}
