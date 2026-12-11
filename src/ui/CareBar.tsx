import { useEffect, useRef } from "react";
import { getGame, useGame } from "../game/store";
import { rt } from "../game/runtime";
import { TANKS } from "../game/data/tanks";
import { CLEAN_FINISH, tankById } from "../game/logic/model";
import { endCare, finishCare, glassPoint, sessionClean, tubRest } from "../game/care/session";
import { toWorld } from "../game/world";
import { project } from "../scene/CameraRig";
import { Icon } from "./icons";
import { Ja } from "./Talk";

/**
 * The bottom bar while feeding or cleaning by hand: what to do, a progress
 * bar, Finish (cleaning, from 85%) and Stop. Progress and the hint hand are
 * written to the DOM from one animation frame loop: no React update per
 * pointer move.
 */
export function CareBar() {
  const care = useGame((s) => s.care);
  const fill = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const hand = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const t0 = performance.now();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const loop = (now: number) => {
      frame = requestAnimationFrame(loop);
      const s = rt.care.session;
      if (!s) return;
      let value = 0;
      let good = false;
      if (s.kind === "clean") {
        value = sessionClean() ?? 0;
        good = value >= CLEAN_FINISH;
        if (status.current) status.current.textContent = good ? "It's clean!" : "It's dirty!";
      } else {
        value = s.budget > 0 ? (s.poured / s.budget) * 100 : 0;
        good = value >= 99;
        if (status.current) status.current.textContent = good ? "They're happy!" : "They're hungry!";
      }
      const v = Math.round(value);
      if (fill.current) fill.current.style.width = `${Math.max(3, value)}%`;
      if (label.current) label.current.textContent = `${v}%`;
      if (bar.current) {
        bar.current.dataset.value = String(v);
        bar.current.classList.toggle("good", good);
      }
      // Hands-on guidance: a hand shows the drag until the player has tried it.
      const el = hand.current;
      if (!el) return;
      const g = getGame();
      const tank = tankById(g.model, s.tankId);
      const wait = s.first ? 0.6 : 3;
      const age = (now - t0) / 1000;
      if (!tank || s.touched || s.ending !== null || age < wait || rt.camera.shot) {
        el.style.visibility = "hidden";
        return;
      }
      const def = TANKS[tank.type];
      const cycle = 2.2;
      const k = reduced ? 0.5 : ((age - wait) % cycle) / cycle;
      let local: { x: number; y: number; z: number };
      if (s.kind === "feed") {
        // From the tub up over the rim, then a little sideways (the pour).
        const rest = tubRest(def);
        const up = Math.min(1, k / 0.6), side = Math.max(0, (k - 0.6) / 0.4);
        local = { x: rest.x + (-def.w * 0.25 - rest.x) * up - def.w * 0.15 * side, y: rest.y + (def.h + 0.2 - rest.y) * up, z: rest.z * (1 - up) };
      } else {
        // A wiping zigzag across the lower glass.
        const zig = Math.abs(((k * 3) % 2) - 1);
        local = glassPoint(def, 0.25 + 0.5 * zig, 0.45 - 0.25 * k);
      }
      const w = toWorld(tank.slot, local);
      const p = project(w.x, w.y, w.z);
      if (!p) {
        el.style.visibility = "hidden";
        return;
      }
      const fade = reduced ? 1 : Math.min(1, k / 0.12, (1 - k) / 0.15);
      el.style.visibility = "visible";
      el.style.opacity = String(Math.max(0, fade));
      el.style.transform = `translate(${p.x - 8}px, ${p.y - 4}px)`;
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [care?.id]);

  if (!care) return null;
  const clean = care.kind === "clean";
  return (
    <>
      <div className={`bottombar care-bar ui ${care.kind}`} data-testid="care-bar" data-kind={care.kind}>
        <div className="care-main panel">
          <Icon id={clean ? "sponge" : "food"} size={38} />
          <div className="care-text">
            <span className="care-status" ref={status}>{clean ? "It's dirty!" : "They're hungry!"}</span>
            <Ja>{clean ? "スポンジで よごれを こすろう" : "えさを タンクの うえまで はこぼう"}</Ja>
          </div>
          <div className="care-meter" ref={bar} data-testid="care-progress" data-value="0">
            <div className="care-track">
              <div className="care-fill" ref={fill} />
              {clean && <div className="care-goal" style={{ left: `${CLEAN_FINISH}%` }} />}
            </div>
            <span className="care-pct" ref={label}>0%</span>
          </div>
          {clean && (
            <button className={`primary care-finish ${care.canFinish ? "ready" : ""}`} data-testid="btn-care-finish" disabled={!care.canFinish} onClick={finishCare}>
              <Icon id="check" size={24} /> Finish<Ja>おわり</Ja>
            </button>
          )}
          <button className="secondary care-stop" data-testid="btn-care-stop" onClick={() => endCare(true)}>
            {clean ? "Stop" : "Done"}<Ja>{clean ? "やめる" : "おわり"}</Ja>
          </button>
        </div>
      </div>
      <div className="care-hand" ref={hand} data-testid="care-hand" aria-hidden="true">
        <Icon id="hand" size={46} />
      </div>
    </>
  );
}
