import { isWingHall } from "./data/rooms";

/**
 * Snap on entering the game, and on travel into or out of a wing (hub, coast,
 * lagoon, sanctuary, tunnel): those areas are not side by side, so easing from
 * the previous area is a visible pan across the world. Neighbouring indoor
 * halls keep their deliberate sideways slide (flow/actions.ts switchHall).
 * View/activity changes within the same area keep their own camera movement.
 */
export function isCameraArrival(previous: { screen: string; hall: number } | null, current: { screen: string; hall: number }): boolean {
  if (current.screen !== "game") return false;
  if (previous === null || previous.screen !== "game") return true;
  return previous.hall !== current.hall && (isWingHall(previous.hall) || isWingHall(current.hall));
}
