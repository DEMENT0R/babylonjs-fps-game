import type { UpgradeId, WeaponId } from "../game/types";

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
  completed: boolean;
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
    completed: false,
  };
}

function sanitize(raw: Partial<CampaignSave> | null | undefined): CampaignSave {
  const base = freshCampaign();
  if (!raw || raw.version !== 1) return base;
  const weapons = Array.isArray(raw.unlockedWeapons)
    ? raw.unlockedWeapons.filter((w): w is WeaponId => typeof w === "string")
    : [];
  for (const w of STARTING_WEAPONS) if (!weapons.includes(w)) weapons.push(w);
  return {
    version: 1,
    hasProgress: Boolean(raw.hasProgress),
    arenaIndex: Math.max(0, Math.floor(Number(raw.arenaIndex) || 0)),
    unlockedWeapons: weapons,
    upgrades: raw.upgrades && typeof raw.upgrades === "object" ? { ...raw.upgrades } : {},
    tokens: Math.max(0, Math.floor(Number(raw.tokens) || 0)),
    totalKills: Math.max(0, Math.floor(Number(raw.totalKills) || 0)),
    totalDeaths: Math.max(0, Math.floor(Number(raw.totalDeaths) || 0)),
    totalGloryKills: Math.max(0, Math.floor(Number(raw.totalGloryKills) || 0)),
    totalChainsawKills: Math.max(0, Math.floor(Number(raw.totalChainsawKills) || 0)),
    totalTimeSec: Math.max(0, Number(raw.totalTimeSec) || 0),
    completed: Boolean(raw.completed),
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
