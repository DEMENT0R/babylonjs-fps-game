import { CONTENT } from "./content";
import type { UpgradeDef, UpgradeId } from "./types";

export interface LoadoutStats {
  maxHealth: number;
  maxArmor: number;
  ammoMultiplier: number;
  dashRecharge: number;
  flameCooldown: number;
  burnMultiplier: number;
  damageMultiplier: number;
}

export const BASE_DASH_RECHARGE = 1.6;
export const BASE_FLAME_COOLDOWN = 7;
export const BASE_BURN_DURATION = 4;
export const BASE_BURN_DPS = 7;

/** Derives all upgrade-driven combat stats from the saved upgrade levels. */
export function computeStats(upgrades: Partial<Record<UpgradeId, number>>): LoadoutStats {
  const level = (id: UpgradeId): number => Math.max(0, Math.min(3, Math.floor(upgrades[id] ?? 0)));
  return {
    maxHealth: 100 + level("vitality") * 25,
    maxArmor: 100 + level("plating") * 25,
    ammoMultiplier: 1 + level("reserves") * 0.2,
    dashRecharge: BASE_DASH_RECHARGE * (1 - level("thruster") * 0.15),
    flameCooldown: BASE_FLAME_COOLDOWN * (1 - level("belcher") * 0.15),
    burnMultiplier: 1 + level("belcher") * 0.25,
    damageMultiplier: 1 + level("arsenal") * 0.1,
  };
}

export function upgradeLevel(upgrades: Partial<Record<UpgradeId, number>>, id: UpgradeId): number {
  return Math.max(0, Math.min(3, Math.floor(upgrades[id] ?? 0)));
}

/** Cost of buying the next level, or null when the upgrade is maxed. */
export function nextUpgradeCost(def: UpgradeDef, currentLevel: number): number | null {
  if (currentLevel >= def.maxLevel) return null;
  return def.costs[currentLevel] ?? null;
}

export function ammoCapacity(base: number, stats: LoadoutStats): number {
  return Math.round(base * stats.ammoMultiplier);
}

export function upgradeDefinitions(): UpgradeDef[] {
  return CONTENT.upgrades.list();
}
