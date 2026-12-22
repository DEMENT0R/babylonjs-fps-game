export type ThemeName = "foundry" | "hell" | "throne" | "tech";
export type ArenaRating = "S" | "A" | "B" | "C";
export type SkinMaterialRole =
  | "flesh"
  | "fleshDark"
  | "fleshLight"
  | "armor"
  | "armorLight"
  | "metal"
  | "metalDark"
  | "accent"
  | "glow"
  | "bone"
  | "cloth"
  | "dark"
  | "wood";

/** Optional color grade applied to procedural surface and sky canvases. */
export interface SkinTextureGrade {
  /** Hue rotation in degrees. */
  hue?: number;
  /** 1 = unchanged. */
  saturation?: number;
  /** 1 = unchanged. */
  brightness?: number;
  /** Optional multiply tint as #rrggbb. */
  tint?: string;
}

export interface SkinArenaPalette {
  clearColor?: string;
  fogColor?: string;
  fogDensity?: number;
  hemiSky?: string;
  hemiGround?: string;
  hemiIntensity?: number;
  keyColor?: string;
  keyIntensity?: number;
  fillColor?: string;
  fillIntensity?: number;
  accentColor?: string;
  emberColor?: string;
}

export interface SkinBiomeOverride {
  /** Base procedural texture painter to reuse for this biome. */
  textureTheme?: ThemeName;
  /** Sky painter to reuse for this biome. */
  skyTheme?: ThemeName;
  grade?: SkinTextureGrade;
  palette?: SkinArenaPalette;
}

export interface SkinArenaOverride extends SkinBiomeOverride {
  biomes?: Partial<Record<ThemeName, SkinBiomeOverride>>;
}

export interface SkinModelOverrides {
  /** Animated hero model displayed on the menu showcase pedestal. */
  hero?: string;
  /** Demons replaced by glTF assets; omitted entries keep the procedural model. */
  enemies?: Partial<Record<EnemyId, string>>;
  /** A small subset of arena obstacles replaced by glTF props. */
  obstacles?: Partial<Record<ObstacleKind, string>>;
  /** Optional decorative props placed on both sides of the menu hero pedestal. */
  showcaseProps?: string[];
}

export interface SkinDef {
  id: string;
  name: string;
  tagline: string;
  description: string;
  accent: string;
  /** CSS gradient colors for the skins panel preview. */
  preview: [string, string];
  tags: string[];
  /** Material role overrides for procedural and glTF materials. Undefined roles keep authored colors. */
  palette: Partial<Record<SkinMaterialRole, string>>;
  /** Weapon viewmodel material overrides; resolves before `palette`, then authored colors. */
  weapon?: Partial<Record<SkinMaterialRole, string>>;
  /** Weapon viewmodel geometry style (theme silhouette accents); defaults to `classic`. */
  weaponStyle?: WeaponStyle;
  arena?: SkinArenaOverride;
  models?: SkinModelOverrides;
}

export type ModelAssetCategory = "hero" | "enemy" | "obstacle" | "prop";

export interface ModelAssetNodes {
  torso?: string;
  head?: string;
  jaw?: string;
  armL?: string;
  armR?: string;
  legL?: string;
  legR?: string;
}

export type ModelClipName = "idle" | "walk" | "attack" | "stagger";

export interface ModelAssetDef {
  id: string;
  name: string;
  /** Public URL relative to the app base (GLB produced by tools/blender/generate_models.py). */
  url: string;
  category: ModelAssetCategory;
  scale?: number;
  rotationY?: number;
  /** Semantic node names inside the glTF hierarchy. */
  nodes?: ModelAssetNodes;
  /** Semantic animation role -> glTF animation clip name. */
  animations?: Partial<Record<ModelClipName, string>>;
}
export type AmmoType = "shells" | "bullets" | "cells" | "rockets";
export type WeaponId = "shotgun" | "heavyCannon" | "plasma" | "superShotgun" | "rocket";
export type WeaponViewModel = "shotgun" | "cannon" | "plasma" | "superShotgun" | "rocket";
/** Procedural weapon silhouette variant selected per skin (`SkinDef.weaponStyle`). */
export type WeaponStyle = "classic" | "cryo" | "reforged" | "uac";
export type EnemyId = "imp" | "zombie" | "cacodemon" | "hellKnight" | "mancubus" | "tyrant";
export type ItemId =
  | "healthSmall"
  | "healthLarge"
  | "armorShard"
  | "armorVest"
  | "ammoCache"
  | "ammoShells"
  | "ammoBullets"
  | "ammoCells"
  | "ammoRockets"
  | "fuelCan"
  | "token";
export type UpgradeId = "vitality" | "plating" | "reserves" | "thruster" | "belcher" | "arsenal";
export type NpcId = "vega";
export type QuestType = "purge" | "goreNest" | "boss";
export type ObstacleKind = "crate" | "cover" | "pillar" | "barrier" | "rock" | "altar" | "block";
export type ItemModel =
  | "healthSmall"
  | "healthLarge"
  | "armorShard"
  | "armorVest"
  | "ammoCache"
  | "ammoShells"
  | "ammoBullets"
  | "ammoCells"
  | "ammoRockets"
  | "fuelCan"
  | "token";

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

export type AltFireKind = "projectile" | "precision" | "blast" | "meathook" | "salvo";

export interface AltFireDef {
  id: string;
  name: string;
  description: string;
  kind: AltFireKind;
  cooldown: number;
  ammoCost: number;
  damage?: number;
  projectileSpeed?: number;
  splashDamage?: number;
  splashRadius?: number;
  radius?: number;
  range?: number;
  color?: string;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  shortName: string;
  slot: number;
  description: string;
  tactic: string;
  viewmodel: WeaponViewModel;
  ammoType: AmmoType;
  ammoCost: number;
  auto: boolean;
  /** Shots per second. */
  fireRate: number;
  kind: "hitscan" | "projectile";
  pellets: number;
  spread: number;
  damage: number;
  maxRange: number;
  falloff: number;
  projectileSpeed?: number;
  projectileRadius?: number;
  splashDamage?: number;
  splashRadius?: number;
  projectileColor?: string;
  recoil: number;
  shake: number;
  sfx: string;
  color: string;
  alt: AltFireDef;
}

export interface AmmoDef {
  id: AmmoType;
  name: string;
  short: string;
  max: number;
  color: string;
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

export interface WeakPointDef {
  id: string;
  label: string;
  /** World-space offset from feet, before enemy yaw rotation. */
  offset: [number, number, number];
  radius: number;
  multiplier: number;
  /** When set, the weak point can be destroyed by damage before the enemy dies. */
  hp?: number;
  /** Destroying every weak point with this flag disables the cannon attacks. */
  breaksCannon?: boolean;
}

export type EnemyAttackKind = "melee" | "fireball" | "plasma" | "cannon" | "charge" | "slam" | "volley";

export interface EnemyAttackDef {
  kind: EnemyAttackKind;
  damage: number;
  range: number;
  minRange?: number;
  cooldown: number;
  windup: number;
  projectileSpeed?: number;
  projectileRadius?: number;
  splashRadius?: number;
  splashDamage?: number;
  count?: number;
  spread?: number;
  color?: string;
  radius?: number;
}

export interface EnemyDropDef {
  item: ItemId;
  chance: number;
  min?: number;
  max?: number;
}

export interface EnemyDef {
  id: EnemyId;
  name: string;
  role: string;
  lore: string;
  tactic: string;
  threat: number;
  health: number;
  speed: number;
  radius: number;
  height: number;
  aimHeight: number;
  flying: boolean;
  scale: number;
  staggerThreshold: number;
  gloryKillable: boolean;
  chainsawCost: number;
  score: number;
  ranged: boolean;
  preferredRange: number;
  meleeRange: number;
  attacks: EnemyAttackDef[];
  weakPoints: WeakPointDef[];
  drops: EnemyDropDef[];
  color: string;
  /** Blood/decal tint; defaults to a dark red if omitted. */
  bloodColor?: string;
  boss?: boolean;
  summonAt?: number[];
  summons?: { enemy: EnemyId; count: number }[];
}

// ---------------------------------------------------------------------------
// Items, upgrades, NPCs, quests
// ---------------------------------------------------------------------------

export type ItemKind = "health" | "armor" | "ammo" | "fuel" | "token";

export interface ItemDef {
  id: ItemId;
  name: string;
  kind: ItemKind;
  description: string;
  color: string;
  model: ItemModel;
  sfx: string;
  amount?: number;
  ammo?: Partial<Record<AmmoType, number>>;
  ttl?: number;
}

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  description: string;
  icon: string;
  maxLevel: number;
  costs: number[];
  format: (level: number) => string;
}

export interface NpcDef {
  id: NpcId;
  name: string;
  role: string;
  interactionLabel: string;
  lines: string[];
  lore: string;
}

export interface QuestDef {
  id: string;
  title: string;
  description: string;
  type: QuestType;
  arenaId: string;
  rewardTokens: number;
}

// ---------------------------------------------------------------------------
// Arenas and missions
// ---------------------------------------------------------------------------

export interface ObstacleDef {
  id?: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  kind: ObstacleKind;
}

export interface HazardDef {
  x: number;
  z: number;
  w: number;
  d: number;
  dps: number;
}

export interface SpawnPointDef {
  x: number;
  z: number;
  air?: boolean;
}

export interface WaveGroupDef {
  enemy: EnemyId;
  count: number;
}

export interface WaveDef {
  spawns: WaveGroupDef[];
  delay?: number;
}

export interface FixedItemDef {
  item: ItemId;
  x: number;
  z: number;
}

export interface NpcPlacementDef {
  npc: NpcId;
  x: number;
  z: number;
}

export interface ArenaDef {
  id: string;
  missionId: string;
  name: string;
  theme: ThemeName;
  width: number;
  depth: number;
  playerStart: { x: number; z: number; yaw: number };
  obstacles: ObstacleDef[];
  hazards: HazardDef[];
  spawnPoints: SpawnPointDef[];
  waves: WaveDef[];
  nest?: { x: number; z: number; hp: number };
  items: FixedItemDef[];
  npc?: NpcPlacementDef;
  questId: string;
  unlockWeapon?: WeaponId;
  initialDelay?: number;
  nextWaveThreshold?: number;
}

export interface MissionDef {
  id: string;
  title: string;
  subtitle: string;
  year: string;
  briefing: string;
  arenas: ArenaDef[];
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type FeedTone = "info" | "warn" | "good" | "glory" | "saw" | "armor";

export type GameEventMap = {
  toast: { text: string; tone?: "info" | "warn" | "good"; duration?: number };
  subtitle: { speaker: string; text: string; duration?: number };
  feed: { text: string; tone?: FeedTone; points?: number };
  hitmarker: { weak: boolean; kill: boolean };
  damageTaken: { angle: number; amount: number };
  goreSplash: { strength: number };
  bossChanged: { name: string; hp: number; max: number } | null;
  combo: { count: number; score: number };
  arenaCleared: { arenaId: string };
  weaponChanged: { weapon: WeaponId };
  saveChanged: void;
  objectiveChanged: { title: string; detail: string };
}

// ---------------------------------------------------------------------------
// Runtime helper structs shared across systems
// ---------------------------------------------------------------------------

export interface HitInfo {
  weakPointId?: string;
  weakPointLabel?: string;
  point: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
  source: "hitscan" | "projectile" | "blast" | "burn" | "melee" | "bloodPunch" | "bloodPunchWave";
}

export interface StaticHit {
  distance: number;
  x: number;
  y: number;
  z: number;
}

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export const AMMO_ORDER: AmmoType[] = ["shells", "bullets", "cells", "rockets"];
