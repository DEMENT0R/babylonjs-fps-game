import { CONTENT } from "../game/content";
import type { ArenaRating, UpgradeId, WeaponId } from "../game/types";

/** Ranking used to keep only the best rating per arena (S > A > B > C). */
export const RATING_RANK: Record<ArenaRating, number> = { S: 3, A: 2, B: 1, C: 0 };
export const RATING_ORDER: ArenaRating[] = ["S", "A", "B", "C"];

export interface CampaignSave {
  version: 1;
  hasProgress: boolean;
  /** Index into the flattened arena list; points at the next arena to play. */
  arenaIndex: number;
  unlockedWeapons: WeaponId[];
  upgrades: Partial<Record<UpgradeId, number>>;
  tokens: number;
  totalKills: number;
  totalDeaths: number;
  totalGloryKills: number;
  totalChainsawKills: number;
  totalTimeSec: number;
  totalScore: number;
  completed: boolean;
  /** Best arena rating per cleared arena id; doubles as the Master Levels unlock list. */
  bestRatings: Record<string, ArenaRating>;
}

const STORAGE_KEY = "eternal-frontier.campaign.v1";
export const STARTING_WEAPONS: WeaponId[] = ["shotgun", "heavyCannon"];

export function freshCampaign(): CampaignSave {
  return {
    version: 1,
    hasProgress: false,
    arenaIndex: 0,
    unlockedWeapons: [...STARTING_WEAPONS],
    upgrades: {},
    tokens: 0,
    totalKills: 0,
    totalDeaths: 0,
    totalGloryKills: 0,
    totalChainsawKills: 0,
    totalTimeSec: 0,
    totalScore: 0,
    completed: false,
    bestRatings: {},
  };
}

function nonNegativeInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.floor(num)) : 0;
}

function sanitize(raw: Partial<CampaignSave> | null | undefined): CampaignSave {
  const base = freshCampaign();
  if (!raw || raw.version !== 1) return base;
  const rawWeapons: unknown[] = Array.isArray(raw.unlockedWeapons) ? raw.unlockedWeapons : [];
  const weapons: WeaponId[] = [];
  for (const value of rawWeapons) {
    if (typeof value === "string" && CONTENT.weapons.has(value) && !weapons.includes(value as WeaponId)) {
      weapons.push(value as WeaponId);
    }
  }
  for (const w of STARTING_WEAPONS) if (!weapons.includes(w)) weapons.push(w);

  const rawUpgrades: Record<string, unknown> =
    raw.upgrades && typeof raw.upgrades === "object" ? (raw.upgrades as Record<string, unknown>) : {};
  const upgrades: Partial<Record<UpgradeId, number>> = {};
  for (const def of CONTENT.upgrades.list()) {
    const level = Math.min(def.maxLevel, nonNegativeInt(rawUpgrades[def.id]));
    if (level > 0) upgrades[def.id] = level;
  }

  const arenaIndex = Math.min(CONTENT.arenaOrder.length, nonNegativeInt(raw.arenaIndex));
  const totalTime = Number(raw.totalTimeSec);

  const rawRatings: unknown = raw.bestRatings;
  const bestRatings: Record<string, ArenaRating> = {};
  if (rawRatings && typeof rawRatings === "object") {
    for (const [id, rating] of Object.entries(rawRatings as Record<string, unknown>)) {
      if (!CONTENT.arenas.has(id)) continue;
      if (rating === "S" || rating === "A" || rating === "B" || rating === "C") bestRatings[id] = rating;
    }
  }

  return {
    version: 1,
    hasProgress: Boolean(raw.hasProgress),
    arenaIndex,
    unlockedWeapons: weapons,
    upgrades,
    tokens: nonNegativeInt(raw.tokens),
    totalKills: nonNegativeInt(raw.totalKills),
    totalDeaths: nonNegativeInt(raw.totalDeaths),
    totalGloryKills: nonNegativeInt(raw.totalGloryKills),
    totalChainsawKills: nonNegativeInt(raw.totalChainsawKills),
    totalTimeSec: Number.isFinite(totalTime) ? Math.max(0, totalTime) : 0,
    totalScore: nonNegativeInt(raw.totalScore),
    completed: Boolean(raw.completed),
    bestRatings,
  };
}

/** Persistent campaign progress. Saves are written at arena boundaries and purchases. */
export class SaveManager {
  private data: CampaignSave;
  private readonly listeners = new Set<(save: CampaignSave) => void>();

  constructor() {
    let stored: Partial<CampaignSave> | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      stored = raw ? (JSON.parse(raw) as Partial<CampaignSave>) : null;
    } catch {
      stored = null;
    }
    this.data = sanitize(stored);
  }

  get value(): CampaignSave {
    return this.data;
  }

  subscribe(listener: (save: CampaignSave) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  resetCampaign(): CampaignSave {
    this.data = freshCampaign();
    this.data.hasProgress = true;
    this.commit();
    return this.data;
  }

  update(mutator: (save: CampaignSave) => void): CampaignSave {
    mutator(this.data);
    this.commit();
    return this.data;
  }

  clearAll(): void {
    this.data = freshCampaign();
    this.commit();
  }

  private commit(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      // Ignore quota/private-mode failures; progress remains in memory.
    }
    for (const listener of this.listeners) listener(this.data);
  }
}
