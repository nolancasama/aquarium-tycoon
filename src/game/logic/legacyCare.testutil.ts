import { isWingHabitat } from "../data/tanks";
import type { TankType } from "../types";

/**
 * What loading a save from before manual care does to its tank records, and
 * nothing else: every ordinary indoor tank gains the free automatic feeder and
 * cleaner; the outdoor and tunnel habitats keep their own care (both false).
 */
export function grandfathered<T extends { type: string; upgrades: object }>(tanks: T[]): T[] {
  return tanks.map((t) => {
    const care = !isWingHabitat(t.type as TankType);
    return { ...t, upgrades: { ...t.upgrades, feeder: care, cleaner: care } };
  });
}
