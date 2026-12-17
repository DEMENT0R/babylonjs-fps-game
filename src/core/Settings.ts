import { DEFAULT_SKIN_ID, SKIN_IDS } from "../game/content/skins";

export type QualityLevel = "low" | "medium" | "high";
export type TouchMode = "auto" | "on" | "off";
export type DifficultyLevel = "easy" | "normal" | "hard";

export interface GameSettings {
  /** Selected visual theme/skin id from the skins registry. */
  skin: string;
  /** Incoming-damage preset selected on the game tab. */
  difficulty: DifficultyLevel;
  /** Soft aim magnetism for gamepad and touch input; mouse is never altered. */
  aimAssist: boolean;
  sensitivity: number;
  invertY: boolean;
  fov: number;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  quality: QualityLevel;
  renderScale: number;
  bloom: boolean;
  screenShake: boolean;
  showFps: boolean;
  crosshairSize: number;
  crosshairColor: string;
  vibration: boolean;
  touchMode: TouchMode;
}

export const DEFAULT_SETTINGS: GameSettings = {
  skin: DEFAULT_SKIN_ID,
  difficulty: "normal",
  aimAssist: true,
  sensitivity: 1,
  invertY: false,
  fov: 95,
  masterVolume: 0.8,
  musicVolume: 0.65,
  sfxVolume: 0.85,
  quality: "high",
  renderScale: 1,
  bloom: true,
  screenShake: true,
  showFps: false,
  crosshairSize: 1,
  crosshairColor: "#f4eadb",
  vibration: true,
  touchMode: "auto",
};

const STORAGE_KEY = "eternal-frontier.settings.v1";

type Listener = (settings: GameSettings) => void;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function sanitize(raw: Partial<GameSettings> | null | undefined): GameSettings {
  const source = raw ?? {};
  const merged: GameSettings = { ...DEFAULT_SETTINGS, ...source };
  if (typeof merged.skin !== "string" || !SKIN_IDS.includes(merged.skin)) merged.skin = DEFAULT_SKIN_ID;
  if (!["easy", "normal", "hard"].includes(merged.difficulty)) merged.difficulty = "normal";
  merged.aimAssist = Boolean(merged.aimAssist);
  merged.sensitivity = clamp(Number(merged.sensitivity) || 1, 0.15, 3);
  merged.fov = clamp(Number(merged.fov) || 95, 70, 120);
  merged.masterVolume = clamp(Number(merged.masterVolume) || 0, 0, 1);
  merged.musicVolume = clamp(Number(merged.musicVolume) || 0, 0, 1);
  merged.sfxVolume = clamp(Number(merged.sfxVolume) || 0, 0, 1);
  merged.renderScale = clamp(Number(merged.renderScale) || 1, 0.55, 1);
  merged.crosshairSize = clamp(Number(merged.crosshairSize) || 1, 0.5, 2.5);
  if (!["low", "medium", "high"].includes(merged.quality)) merged.quality = "high";
  if (!["auto", "on", "off"].includes(merged.touchMode)) merged.touchMode = "auto";
  if (typeof merged.crosshairColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(merged.crosshairColor)) {
    merged.crosshairColor = DEFAULT_SETTINGS.crosshairColor;
  }
  merged.invertY = Boolean(merged.invertY);
  merged.bloom = Boolean(merged.bloom);
  merged.screenShake = Boolean(merged.screenShake);
  merged.showFps = Boolean(merged.showFps);
  merged.vibration = Boolean(merged.vibration);
  return merged;
}

/** Loads, persists and broadcasts user settings. */
export class SettingsManager {
  private current: GameSettings;
  private readonly listeners = new Set<Listener>();

  constructor() {
    let stored: Partial<GameSettings> | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      stored = raw ? (JSON.parse(raw) as Partial<GameSettings>) : null;
    } catch {
      stored = null;
    }
    this.current = sanitize(stored);
  }

  get value(): GameSettings {
    return this.current;
  }

  set<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    if (this.current[key] === value) return;
    this.current = sanitize({ ...this.current, [key]: value });
    this.persist();
    for (const listener of this.listeners) listener(this.current);
  }

  reset(): void {
    this.current = { ...DEFAULT_SETTINGS };
    this.persist();
    for (const listener of this.listeners) listener(this.current);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private persist(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch {
      // Storage can be unavailable in private mode; settings still apply in memory.
    }
  }
}
