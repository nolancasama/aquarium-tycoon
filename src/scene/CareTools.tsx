import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { rt, effect } from "../game/runtime";
import { getGame } from "../game/store";
import { TANKS, type TankDef } from "../game/data/tanks";
import type { TankRec } from "../game/logic/model";
import { toWorld } from "../game/world";
import { grimeBytes } from "../game/care/grime";
import {
  AUTO_CLEAN_SECONDS, autoCleaning, careTick, cleanAt, cleanerPath, cleanRelease, feedAt, feederSpot, feedRelease,
  frontZ, glassPoint, grimeFor, overOpening, spongeRadius, syncGrime, tubMouth, tubRest, tubScale
} from "../game/care/session";
import { additiveSprite } from "./materials";
import { project } from "./CameraRig";

/**
 * Manual care in the scene. Everything here lives in a tank's water-local
 * group (y = 0 at the bottom of the water) and reads the care runtime in
 * useFrame: no React state changes while the player wipes or pours.
 */

/** Each visible tank's dirt sheet, for pointer raycasts. */
const careMeshes = new Map<string, THREE.Mesh>();

/** Glass normal (x, z) of the front glass at x. */
function glassNormal(def: TankDef, x: number) {
  const e = 0.01;
  const dz = (frontZ(def, x + e) - frontZ(def, x - e)) / (2 * e);
  const len = Math.hypot(dz, 1);
  return { x: -dz / len, z: 1 / len };
}

/** The front glass as a sheet just inside it, mapped u across and v up (every shape). */
function frontSheet(def: TankDef) {
  const curved = def.shape === "round" || def.shape === "hex" || def.shape === "bow" || def.shape === "reef";
  const cols = curved ? 32 : 1;
  const x0 = -def.w / 2 + 0.012, x1 = def.w / 2 - 0.012;
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= cols; i++) {
    const x = x0 + (x1 - x0) * (i / cols);
    const z = frontZ(def, x) - 0.008;
    const u = (x + def.w / 2) / def.w;
    pos.push(x, 0.006, z, x, def.h - 0.012, z);
    uv.push(u, 0.006 / def.h, u, (def.h - 0.012) / def.h);
    if (i < cols) {
      const a = i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

const GRIME_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRIME_FRAG = /* glsl */ `
  uniform sampler2D uMask;
  uniform vec2 uCells;
  uniform float uSeed;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  void main() {
    float m = texture2D(uMask, vUv).r;
    vec2 q = vUv * uCells;
    // Soft blotches (a few cells across) and gentle downward streaks; no fine grain.
    float n = noise(q * 0.45) * 0.6 + noise(q * 1.3 + 7.0) * 0.4;
    float streak = noise(vec2(q.x * 1.6, q.y * 0.35) + 3.0);
    // Irregular edges: the mask is coarse, the noise breaks its outline up.
    float a = smoothstep(0.18, 0.58, m + (n - 0.5) * 0.5);
    vec3 col = mix(vec3(0.29, 0.40, 0.17), vec3(0.50, 0.53, 0.30), n);
    col = mix(col, vec3(0.36, 0.33, 0.18), smoothstep(0.55, 0.85, streak) * 0.35);
    float alpha = a * (0.58 + 0.22 * n + 0.1 * streak) * (0.78 + 0.22 * smoothstep(0.35, 0.95, m));
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
  }
`;

/** The dirt on the front glass, wiped away exactly where the sponge passes. */
export function GrimeGlass({ tank }: { tank: TankRec }) {
  const def = TANKS[tank.type];
  const geo = useMemo(() => frontSheet(def), [def]);
  const entry = grimeFor(tank);
  const { cols, rows } = entry.g;
  const tex = useMemo(() => {
    const t = new THREE.DataTexture(new Uint8Array(cols * rows), cols, rows, THREE.RedFormat, THREE.UnsignedByteType);
    t.unpackAlignment = 1;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  }, [cols, rows]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { uMask: { value: tex }, uCells: { value: new THREE.Vector2(cols, rows) }, uSeed: { value: (entry.g.w[0] * 997) % 13 } },
    vertexShader: GRIME_VERT,
    fragmentShader: GRIME_FRAG,
    transparent: true,
    depthWrite: false
  }), [tex, cols, rows, entry.g]);
  const ref = useRef<THREE.Mesh>(null);
  const uploaded = useRef(-1);
  const tankRef = useRef(tank);
  tankRef.current = tank;
  useEffect(() => () => { geo.dispose(); }, [geo]);
  useEffect(() => () => { tex.dispose(); mat.dispose(); }, [tex, mat]);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    careMeshes.set(tank.id, mesh);
    return () => { if (careMeshes.get(tank.id) === mesh) careMeshes.delete(tank.id); };
  }, [tank.id]);
  useFrame(() => {
    const g = syncGrime(tankRef.current).g;
    if (g.version !== uploaded.current && tex.image.data) {
      uploaded.current = g.version;
      grimeBytes(g, tex.image.data as Uint8Array);
      tex.needsUpdate = true;
    }
    if (ref.current) ref.current.visible = g.total > 0.5;
  });
  return <mesh ref={ref} geometry={geo} material={mat} renderOrder={3} />;
}

// ------------------------------------------------------------------ the sponge (manual cleaning)

const spongeBody = new THREE.MeshLambertMaterial({ color: "#ffd84a", emissive: "#5a4300" });
const spongePad = new THREE.MeshLambertMaterial({ color: "#3f9a5a", emissive: "#0c2a14" });

export function CareSponge({ tank }: { tank: TankRec }) {
  const def = TANKS[tank.type];
  const ref = useRef<THREE.Group>(null);
  const r = spongeRadius(def);
  const lastFx = useRef(-10);
  useFrame(() => {
    const grp = ref.current;
    const s = rt.care.session;
    if (!grp) return;
    if (s?.kind !== "clean" || s.tankId !== tank.id) {
      grp.visible = false;
      return;
    }
    grp.visible = true;
    // Before the first touch the sponge bobs gently where it waits.
    const idle = !s.touched ? Math.sin(rt.time * 3) * 0.02 : 0;
    const p = glassPoint(def, s.u, Math.max(0.05, Math.min(0.95, s.v + idle)));
    const n = glassNormal(def, p.x);
    grp.position.set(p.x + n.x * 0.035, p.y, p.z + n.z * 0.035);
    grp.rotation.y = Math.atan2(n.x, n.z);
    const rubbing = rt.time - s.rubT < 0.15;
    grp.rotation.z = rubbing ? Math.sin(rt.time * 28) * 0.18 : s.down ? 0.05 : 0;
    const out = s.ending !== null ? Math.max(0, 1 - (rt.time - s.ending) / 0.5) : 1;
    const press = s.down ? 0.92 : 1;
    grp.scale.set(out, out, out * press);
    // A few soapy sparkles while dirt comes off.
    if (rubbing && rt.time - lastFx.current > 0.35) {
      lastFx.current = rt.time;
      const w = toWorld(tank.slot, { x: p.x, y: p.y + 0.05, z: p.z + 0.06 });
      effect("sparkle", w.x, w.y, w.z, 1);
    }
  });
  // About the size of the area one stroke cleans: a soft yellow sponge with its green scouring side on the glass.
  const sx = r * 2.1, sy = r * 1.35;
  const body = useMemo(() => new RoundedBoxGeometry(sx, sy, 0.055, 3, Math.min(0.022, sy * 0.3)), [sx, sy]);
  const pad = useMemo(() => new RoundedBoxGeometry(sx * 0.97, sy * 0.95, 0.02, 2, 0.008), [sx, sy]);
  useEffect(() => () => { body.dispose(); pad.dispose(); }, [body, pad]);
  return (
    <group ref={ref} visible={false}>
      <group rotation={[-0.32, 0, 0]}>
        <mesh geometry={body} material={spongeBody} position={[0, 0, 0.026]} />
        <mesh geometry={pad} material={spongePad} position={[0, 0, -0.012]} />
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ the food tub (manual feeding)

const tubBody = new THREE.MeshLambertMaterial({ color: "#ff9a4a" });
const tubLabel = new THREE.MeshLambertMaterial({ color: "#fff6e6" });
const tubLid = new THREE.MeshLambertMaterial({ color: "#2f8f9d" });
const crumbMat = new THREE.PointsMaterial({ color: "#a8743c", size: 0.03, sizeAttenuation: true, transparent: true, opacity: 0.95, depthWrite: false });
const CRUMBS = 14;

export function FoodTub({ tank }: { tank: TankRec }) {
  const def = TANKS[tank.type];
  const sc = tubScale(def);
  const ref = useRef<THREE.Group>(null);
  const zone = useRef<THREE.Sprite>(null);
  const crumbs = useRef<THREE.Points>(null);
  const zoneMat = useMemo(() => additiveSprite("#fff3a0", 0), []);
  const crumbGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(CRUMBS * 3), 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, def.h, 0), def.w);
    return g;
  }, [def]);
  useEffect(() => () => { zoneMat.dispose(); crumbGeo.dispose(); }, [zoneMat, crumbGeo]);
  useFrame(() => {
    const s = rt.care.session;
    const grp = ref.current;
    const active = s?.kind === "feed" && s.tankId === tank.id;
    if (grp) grp.visible = active;
    if (zone.current) zone.current.visible = false;
    if (crumbs.current) crumbs.current.visible = false;
    if (!active || !grp || s.kind !== "feed") return;
    const out = s.ending !== null ? Math.max(0, 1 - (rt.time - s.ending) / 0.6) : Math.min(1, (rt.time - s.t0) / 0.25);
    grp.position.set(s.x, s.y + (!s.touched ? Math.sin(rt.time * 3) * 0.015 : 0), s.z);
    grp.rotation.z = s.tilt * 1.95;
    // A shake while it pours.
    grp.rotation.x = s.pouring ? Math.sin(rt.time * 30) * 0.06 : 0;
    grp.scale.setScalar(sc * out);
    // Where to pour: a soft glow over the opening, until food is going in.
    if (zone.current && s.ending === null && !s.pouring && (s.first || s.held)) {
      zone.current.visible = true;
      const ok = s.held && overOpening(def, s.x, s.y);
      zoneMat.opacity = (ok ? 0.5 : 0.28) + Math.sin(rt.time * 4) * 0.1;
    }
    if (crumbs.current && s.pouring) {
      crumbs.current.visible = true;
      const mouth = tubMouth(def, s.x, s.y, s.tilt);
      const arr = (crumbGeo.attributes.position as THREE.BufferAttribute).array as Float32Array;
      const drop = Math.max(0.05, mouth.y - (def.h - 0.03));
      for (let i = 0; i < CRUMBS; i++) {
        const k = (rt.time * 2.4 + i / CRUMBS) % 1;
        arr[i * 3] = mouth.x + Math.sin(i * 12.9898) * 0.025 * (0.4 + k);
        arr[i * 3 + 1] = mouth.y - k * drop;
        arr[i * 3 + 2] = s.z * 0.2 + Math.cos(i * 78.233) * 0.02;
      }
      crumbGeo.attributes.position.needsUpdate = true;
    }
  });
  const rest = tubRest(def);
  return (
    <>
      <group ref={ref} position={[rest.x, rest.y, rest.z]} visible={false}>
        <mesh material={tubBody}>
          <cylinderGeometry args={[0.055, 0.05, 0.17, 18]} />
        </mesh>
        <mesh material={tubLabel} position={[0, -0.005, 0]}>
          <cylinderGeometry args={[0.0565, 0.0545, 0.07, 18]} />
        </mesh>
        <mesh material={tubLid} position={[0, 0.095, 0]}>
          <cylinderGeometry args={[0.06, 0.06, 0.03, 18]} />
        </mesh>
      </group>
      <sprite ref={zone} material={zoneMat} position={[0, def.h + 0.16 * sc, 0]} scale={[def.w * 0.85, 0.3 * sc, 1]} visible={false} renderOrder={6} />
      <points ref={crumbs} geometry={crumbGeo} material={crumbMat} visible={false} renderOrder={6} />
    </>
  );
}

// ------------------------------------------------------------------ automatic feeder

const deviceMat = new THREE.MeshLambertMaterial({ color: "#24313d" });
const deviceTrim = new THREE.MeshLambertMaterial({ color: "#3d5263" });
const ledMat = new THREE.MeshBasicMaterial({ color: "#7dffb0" });

/**
 * A slim hopper on the back rim, the same dark grey as the lamp bar. Its
 * little drum turns and the food drops from its outlet. Under the round
 * tank's lid only the outlet shows.
 */
export function AutoFeeder({ tank }: { tank: TankRec }) {
  const def = TANKS[tank.type];
  const spot = feederSpot(tank.type);
  const round = def.shape === "round";
  const w = Math.max(0.12, Math.min(0.18, def.w * 0.07));
  const z = round ? spot.z + 0.12 : spot.z + 0.17;
  const body = useRef<THREE.Group>(null);
  const drum = useRef<THREE.Mesh>(null);
  const led = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const t = rt.time - (rt.feeding.get(tank.id) ?? -10);
    const on = t >= 0 && t < 1.2;
    if (drum.current) drum.current.rotation.x = on ? t * 14 : 0;
    if (body.current) body.current.position.y = on ? Math.sin(t * 60) * 0.002 : 0;
    if (led.current) led.current.visible = on && Math.floor(t * 6) % 2 === 0;
  });
  if (round) {
    return (
      <group position={[spot.x, def.h + 0.01, z]}>
        <mesh material={deviceMat}><cylinderGeometry args={[0.03, 0.022, 0.04, 10]} /></mesh>
        <mesh ref={drum} material={deviceTrim} position={[0, -0.025, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.012, 0.012, 0.04, 8]} /></mesh>
        <mesh ref={led} material={ledMat} position={[0, 0.0, 0.031]} visible={false}><sphereGeometry args={[0.006, 6, 4]} /></mesh>
      </group>
    );
  }
  return (
    <group ref={body} position={[spot.x, 0, 0]}>
      <group position={[0, def.h + 0.03, z]}>
        <mesh material={deviceMat}><boxGeometry args={[w, 0.05, 0.065]} /></mesh>
        <mesh material={deviceTrim} position={[0, 0.027, 0]}><boxGeometry args={[w * 0.92, 0.006, 0.055]} /></mesh>
        {/* The outlet drum under the front edge. */}
        <mesh ref={drum} material={deviceTrim} position={[0, -0.032, 0.012]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.013, 0.013, w * 0.5, 8]} /></mesh>
        <mesh ref={led} material={ledMat} position={[w * 0.38, 0.006, 0.034]} visible={false}><sphereGeometry args={[0.006, 6, 4]} /></mesh>
      </group>
    </group>
  );
}

// ------------------------------------------------------------------ automatic magnetic cleaner

const puckMat = new THREE.MeshLambertMaterial({ color: "#2b3a44" });
const puckRim = new THREE.MeshLambertMaterial({ color: "#58717f" });
const padMat = new THREE.MeshLambertMaterial({ color: "#4f6f5d" });

/**
 * Two magnets either side of the front glass: a dark handle outside and a
 * scrubbing pad inside. Docked out of sight behind the right-hand frame; it
 * slides out, sweeps the glass row by row (the dirt comes off along its
 * path, game/care/session.ts) and slides back.
 */
export function MagCleaner({ tank }: { tank: TankRec }) {
  const def = TANKS[tank.type];
  const ref = useRef<THREE.Group>(null);
  const r = spongeRadius(def) * 1.05;
  useFrame(() => {
    const grp = ref.current;
    if (!grp) return;
    const on = autoCleaning(tank.id);
    grp.visible = on;
    if (!on) return;
    const k = (rt.time - (rt.cleaning.get(tank.id) ?? 0)) / AUTO_CLEAN_SECONDS;
    const p = cleanerPath(def, k);
    const g = glassPoint(def, Math.min(1, Math.max(0, p.u)), p.v);
    const n = glassNormal(def, g.x);
    // Beyond the glass edge it is hidden behind the frame: it shrinks into the dock.
    const edge = Math.max(0, p.u - 1, -p.u);
    const shown = Math.max(0, 1 - edge / 0.04);
    grp.position.set(g.x, g.y, g.z);
    grp.rotation.y = Math.atan2(n.x, n.z);
    grp.scale.setScalar(Math.max(0.001, shown));
  });
  return (
    <group ref={ref} visible={false}>
      <mesh material={puckMat} position={[0, 0, 0.035]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[r * 0.62, r * 0.66, 0.03, 20]} /></mesh>
      <mesh material={puckRim} position={[0, 0, 0.053]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[r * 0.3, r * 0.3, 0.008, 16]} /></mesh>
      <mesh material={padMat} position={[0, 0, -0.022]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[r * 0.6, r * 0.6, 0.014, 20]} /></mesh>
    </group>
  );
}

// ------------------------------------------------------------------ input

const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const inv = new THREE.Matrix4();
const local = new THREE.Ray();
const hits: THREE.Intersection[] = [];

/**
 * Pointer input for manual care, on the canvas. The sponge follows a press on
 * the glass; the food tub follows a drag that starts on (or near) it. One
 * pointer at a time; mouse and touch behave the same.
 */
export function CareInput() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const pointer = useRef<number | null>(null);
  useFrame((_, dt) => careTick(Math.min(0.1, dt)));
  useEffect(() => {
    const el = gl.domElement;
    const aim = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      camera.updateMatrixWorld();
      ray.setFromCamera(ndc, camera);
    };
    const apply = (e: PointerEvent, press: boolean) => {
      const s = rt.care.session;
      if (!s || s.ending !== null) return false;
      const mesh = careMeshes.get(s.tankId);
      if (!mesh) return false;
      aim(e);
      if (s.kind === "clean") {
        hits.length = 0;
        mesh.raycast(ray, hits);
        const hit = hits.sort((a, b) => a.distance - b.distance)[0];
        if (hit?.uv) cleanAt(hit.uv.x, hit.uv.y, press);
        else if (!press) cleanAt(null, null, false);
        return Boolean(hit?.uv) || !press;
      }
      // Feeding: the pointer moves the tub in the plane where it waits.
      const parent = mesh.parent;
      if (!parent) return false;
      parent.updateMatrixWorld();
      inv.copy(parent.matrixWorld).invert();
      local.copy(ray.ray).applyMatrix4(inv);
      const def = TANKS[s.type];
      const z = tubRest(def).z;
      if (Math.abs(local.direction.z) < 1e-4) return false;
      const t = (z - local.origin.z) / local.direction.z;
      if (t <= 0) return false;
      const x = local.origin.x + local.direction.x * t, y = local.origin.y + local.direction.y * t;
      if (press) {
        // Pick the tub up only near it (a generous circle on screen).
        const tank = getGame().model.tanks.find((x2) => x2.id === s.tankId);
        const w = tank && toWorld(tank.slot, { x: s.x, y: s.y, z: s.z });
        const p = w && project(w.x, w.y, w.z);
        if (!p || Math.hypot(p.x - e.clientX, p.y - e.clientY) > Math.max(110, el.clientHeight * 0.14)) return false;
      }
      feedAt(x, y);
      return true;
    };
    const down = (e: PointerEvent) => {
      if (!rt.care.session || pointer.current !== null) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (apply(e, true)) {
        pointer.current = e.pointerId;
        el.setPointerCapture?.(e.pointerId);
      }
    };
    const move = (e: PointerEvent) => {
      if (pointer.current !== e.pointerId) return;
      apply(e, false);
    };
    const up = (e: PointerEvent) => {
      if (pointer.current !== e.pointerId) return;
      pointer.current = null;
      el.releasePointerCapture?.(e.pointerId);
      cleanRelease();
      feedRelease();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("lostpointercapture", up);
    };
  }, [camera, gl]);
  return null;
}
