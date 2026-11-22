import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { coastCameraTick, releaseCoastCamera } from "../../game/flow/coast";
import { getGame } from "../../game/store";
import { isCameraArrival } from "../../game/cameraArrival";

/** Run before the shared rig; that rig still owns projection and HUD lens shift. */
export function CoastCamera() {
  const previous = useRef<{ screen: string; hall: number } | null>(null);
  useEffect(() => releaseCoastCamera, []);
  useFrame(({ size }, dt) => {
    const g = getGame();
    const arrival = isCameraArrival(previous.current, g);
    previous.current = { screen: g.screen, hall: g.hall };
    coastCameraTick(size.width / Math.max(1, size.height), Math.min(dt, 0.1), arrival);
  }, -0.5);
  return null;
}
