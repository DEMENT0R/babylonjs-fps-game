import { ContentRegistry } from "../registry";
import type {
  AmmoType,
  ArenaDef,
  EnemyDef,
  ItemDef,
  MissionDef,
  ModelAssetDef,
  NpcDef,
  QuestDef,
  SkinDef,
  UpgradeDef,
  WeaponDef,
} from "../types";
import { MISSIONS } from "./arenas";
import { ENEMIES } from "./enemies";
import { ITEMS } from "./items";
import { NPCS } from "./npcs";
import { QUESTS } from "./quests";
import { DEFAULT_SKIN_ID, MODEL_ASSETS, SKINS } from "./skins";
import { UPGRADES } from "./upgrades";
import { AMMO_DEFS, WEAPONS } from "./weapons";

export type { AmmoDef } from "../types";

export interface ContentIndex {
  weapons: ContentRegistry<WeaponDef>;
  ammo: Record<AmmoType, (typeof AMMO_DEFS)[AmmoType]>;
  enemies: ContentRegistry<EnemyDef>;
  items: ContentRegistry<ItemDef>;
  upgrades: ContentRegistry<UpgradeDef>;
  npcs: ContentRegistry<NpcDef>;
  quests: ContentRegistry<QuestDef>;
  missions: ContentRegistry<MissionDef>;
  arenas: ContentRegistry<ArenaDef>;
  skins: ContentRegistry<SkinDef>;
  modelAssets: ContentRegistry<ModelAssetDef>;
  /** Global order of arenas across missions; save.arenaIndex indexes into this list. */
  arenaOrder: ArenaDef[];
  validate(): void;
  arenaIndex(id: string): number;
  missionOf(arenaId: string): MissionDef;
  questOf(arenaId: string): QuestDef;
}

export function createContent(): ContentIndex {
  const weapons = new ContentRegistry<WeaponDef>("weapons", WEAPONS);
  const enemies = new ContentRegistry<EnemyDef>("enemies", ENEMIES);
  const items = new ContentRegistry<ItemDef>("items", ITEMS);
  const upgrades = new ContentRegistry<UpgradeDef>("upgrades", UPGRADES);
  const npcs = new ContentRegistry<NpcDef>("npcs", NPCS);
  const quests = new ContentRegistry<QuestDef>("quests", QUESTS);
  const missions = new ContentRegistry<MissionDef>("missions", MISSIONS);
  const arenas = new ContentRegistry<ArenaDef>("arenas");
  const arenaOrder: ArenaDef[] = [];
  const skins = new ContentRegistry<SkinDef>("skins", SKINS);
  const modelAssets = new ContentRegistry<ModelAssetDef>("modelAssets", MODEL_ASSETS);

  for (const mission of missions.list()) {
    for (const arena of mission.arenas) {
      arenas.register(arena);
      arenaOrder.push(arena);
    }
  }

  const missionOf = (arenaId: string): MissionDef => {
    const arena = arenas.get(arenaId);
    return missions.get(arena.missionId);
  };

  const questOf = (arenaId: string): QuestDef => {
    const arena = arenas.get(arenaId);
    const quest = quests.get(arena.questId);
    if (quest.arenaId !== arenaId) {
      throw new Error(`content: quest "${quest.id}" is bound to "${quest.arenaId}", not "${arenaId}"`);
    }
    return quest;
  };

  const index: ContentIndex = {
    weapons,
    ammo: AMMO_DEFS,
    enemies,
    items,
    upgrades,
    npcs,
    quests,
    missions,
    arenas,
    arenaOrder,
    skins,
    modelAssets,
    validate() {
      const slots = new Set<number>();
      for (const weapon of weapons.list()) {
        if (slots.has(weapon.slot)) throw new Error(`content: duplicate weapon slot ${weapon.slot}`);
        slots.add(weapon.slot);
        if (!AMMO_DEFS[weapon.ammoType]) throw new Error(`content: weapon "${weapon.id}" has unknown ammo`);
      }
      for (const enemy of enemies.list()) {
        if (enemy.bloodColor && !/^#[0-9a-fA-F]{6}$/.test(enemy.bloodColor)) {
          throw new Error(`content: enemy "${enemy.id}" has invalid bloodColor "${enemy.bloodColor}"`);
        }
        for (const drop of enemy.drops) items.get(drop.item);
      }
      for (const arena of arenaOrder) {
        const mission = missions.get(arena.missionId);
        if (!mission.arenas.some((entry) => entry.id === arena.id)) {
          throw new Error(`content: arena "${arena.id}" is not listed in mission "${mission.id}"`);
        }
        quests.get(arena.questId);
        if (arena.unlockWeapon && !weapons.has(arena.unlockWeapon)) {
          throw new Error(`content: arena "${arena.id}" unlocks unknown weapon "${arena.unlockWeapon}"`);
        }
        if (arena.npc && !npcs.has(arena.npc.npc)) {
          throw new Error(`content: arena "${arena.id}" references unknown npc "${arena.npc.npc}"`);
        }
        for (const wave of arena.waves) {
          for (const group of wave.spawns) {
            enemies.get(group.enemy);
            if (group.count < 1) throw new Error(`content: arena "${arena.id}" has empty spawn group`);
          }
        }
        for (const item of arena.items) items.get(item.item);
        for (const drop of enemies.list().flatMap((enemy) => enemy.drops)) items.get(drop.item);
        if (arena.spawnPoints.length === 0) throw new Error(`content: arena "${arena.id}" has no spawn points`);
        if (arena.width < 24 || arena.depth < 24) throw new Error(`content: arena "${arena.id}" is too small`);
      }
      for (const quest of quests.list()) {
        if (!arenas.has(quest.arenaId)) {
          throw new Error(`content: quest "${quest.id}" references unknown arena "${quest.arenaId}"`);
        }
      }
      const hexColor = /^#[0-9a-fA-F]{6}$/;
      const themes: Record<string, true> = { foundry: true, hell: true, throne: true, tech: true };
      const weaponStyles: Record<string, true> = { classic: true, cryo: true, reforged: true, uac: true };
      for (const asset of modelAssets.list()) {
        if (!/^assets\/models\/[a-z0-9_-]+\.glb$/i.test(asset.url)) {
          throw new Error(`content: model asset "${asset.id}" has invalid url "${asset.url}"`);
        }
      }
      for (const skin of skins.list()) {
        if (!hexColor.test(skin.accent)) throw new Error(`content: skin "${skin.id}" has invalid accent`);
        if (skin.weaponStyle && !weaponStyles[skin.weaponStyle]) throw new Error(`content: skin "${skin.id}" has invalid weaponStyle`);
        for (const color of skin.preview) {
          if (!hexColor.test(color)) throw new Error(`content: skin "${skin.id}" has invalid preview color`);
        }
        for (const [role, color] of Object.entries(skin.palette)) {
          if (!color || !hexColor.test(color)) throw new Error(`content: skin "${skin.id}" has invalid ${role} color`);
        }
        const override = skin.arena;
        const checkBiome = (biome: NonNullable<typeof override>, label: string): void => {
          if (biome.textureTheme && !themes[biome.textureTheme]) throw new Error(`content: skin "${skin.id}" ${label} has invalid textureTheme`);
          if (biome.skyTheme && !themes[biome.skyTheme]) throw new Error(`content: skin "${skin.id}" ${label} has invalid skyTheme`);
          if (biome.grade?.tint && !hexColor.test(biome.grade.tint)) throw new Error(`content: skin "${skin.id}" ${label} has invalid grade tint`);
          for (const [key, value] of Object.entries(biome.palette ?? {})) {
            if (typeof value === "string" && !hexColor.test(value)) {
              throw new Error(`content: skin "${skin.id}" ${label} has invalid palette.${key}`);
            }
          }
        };
        if (override) {
          checkBiome(override, "arena");
          for (const [theme, biome] of Object.entries(override.biomes ?? {})) {
            if (biome) checkBiome(biome, `biomes.${theme}`);
          }
        }
        const refs = new Set<string>();
        if (skin.models?.hero) refs.add(skin.models.hero);
        for (const id of Object.values(skin.models?.enemies ?? {})) if (id) refs.add(id);
        for (const id of Object.values(skin.models?.obstacles ?? {})) if (id) refs.add(id);
        for (const id of skin.models?.showcaseProps ?? []) refs.add(id);
        for (const ref of refs) {
          if (!modelAssets.has(ref)) throw new Error(`content: skin "${skin.id}" references unknown model asset "${ref}"`);
        }
      }
      if (!skins.has(DEFAULT_SKIN_ID)) throw new Error(`content: default skin "${DEFAULT_SKIN_ID}" is not registered`);
    },
    arenaIndex(id: string) {
      const position = arenaOrder.findIndex((arena) => arena.id === id);
      if (position < 0) throw new Error(`content: unknown arena "${id}"`);
      return position;
    },
    missionOf,
    questOf,
  };

  index.validate();
  return index;
}

/** Shared immutable content registry. */
export const CONTENT: ContentIndex = createContent();

export { AMMO_DEFS } from "./weapons";
