import type { ModelAssetDef, SkinDef } from "../types";

export const DEFAULT_SKIN_ID = "classic";

/**
 * Visual themes/skins. A skin can restyle every existing procedural 3D object through
 * semantic material roles + texture grading, or replace selected models with glTF assets.
 */
export const SKINS: SkinDef[] = [
  {
    id: "classic",
    name: "Кузнечный закал",
    tagline: "Оригинальная палитра и процедурные модели",
    description:
      "Базовая тема ETERNAL FRONTIER: процедурные демоны, оружие и окружение без перекраски. Используется как эталон для сравнения остальных скинов.",
    accent: "#ff8a2a",
    preview: ["#ff9d2e", "#2a1710"],
    tags: ["Процедурные модели", "Базовая палитра", "Оригинал"],
    palette: {},
  },
  {
    id: "cryo",
    name: "Криогенный разлом",
    tagline: "Замороженная кузница · только существующие 3D-объекты",
    description:
      "Перекрашивает все текущие процедурные объекты — демонов, оружие, предметы, ВЕГУ и окружение — в ледяную сталь и циан. Текстуры арен и небо проходят цветовую коррекцию, а GLB-модели не подключаются.",
    accent: "#5fdcff",
    preview: ["#9feaff", "#123b5a"],
    tags: ["Существующие объекты", "Цветовая коррекция", "Ледяная палитра"],
    palette: {
      flesh: "#6d8fa8",
      fleshDark: "#33485c",
      fleshLight: "#a8c9df",
      armor: "#26384a",
      armorLight: "#547491",
      metal: "#3d5569",
      metalDark: "#1a2735",
      accent: "#8fe7ff",
      glow: "#5fdcff",
      bone: "#d7e8f2",
      cloth: "#1c3042",
      dark: "#0e1720",
      wood: "#2b3a46",
    },
    arena: {
      grade: { hue: 186, saturation: 0.88, brightness: 1, tint: "#e2f4ff" },
      biomes: {
        foundry: {
          palette: {
            clearColor: "#04090f",
            fogColor: "#0c2234",
            fogDensity: 0.012,
            hemiSky: "#b9e6ff",
            hemiGround: "#06111d",
            hemiIntensity: 0.62,
            keyColor: "#d6efff",
            keyIntensity: 2.5,
            fillColor: "#4f7dff",
            fillIntensity: 0.95,
            accentColor: "#4fd8ff",
            emberColor: "#8fe8ff",
          },
        },
        hell: {
          palette: {
            clearColor: "#03070d",
            fogColor: "#0b1e2e",
            fogDensity: 0.014,
            hemiSky: "#a7d6ff",
            hemiGround: "#050d17",
            hemiIntensity: 0.66,
            keyColor: "#c7e8ff",
            keyIntensity: 2.7,
            fillColor: "#6b6cff",
            fillIntensity: 0.8,
            accentColor: "#5cdcff",
            emberColor: "#9ceaff",
          },
        },
        throne: {
          palette: {
            clearColor: "#050712",
            fogColor: "#101c33",
            fogDensity: 0.013,
            hemiSky: "#c4d4ff",
            hemiGround: "#070a14",
            hemiIntensity: 0.58,
            keyColor: "#deebff",
            keyIntensity: 2.45,
            fillColor: "#ff5aa8",
            fillIntensity: 0.9,
            accentColor: "#79e4ff",
            emberColor: "#a6ecff",
          },
        },
      },
    },
  },
  {
    id: "reforged",
    name: "Перекованные",
    tagline: "Blender-модели героя, демонов и окружения",
    description:
      "Подключает новые glTF-модели, собранные в Blender: героя-Палача на подиуме главного меню, анимированных Импа, Какодемона и Рыцаря Ада, а также колонны, баррикады, алтарь и укрытия. Процедурные объекты, для которых нет замены, перекрашиваются в обсидиан и токсичный нефрит.",
    accent: "#62ffb2",
    preview: ["#62ffb2", "#202a31"],
    tags: ["Blender GLB", "Анимированные демоны", "3D-герой", "Окружение"],
    palette: {
      flesh: "#5c6b72",
      fleshDark: "#2a333a",
      fleshLight: "#8fa1aa",
      armor: "#1c242b",
      armorLight: "#48565f",
      metal: "#46565f",
      metalDark: "#1b242a",
      accent: "#c9a227",
      glow: "#62ffb2",
      bone: "#d8d0ba",
      cloth: "#3c1522",
      dark: "#0d1115",
      wood: "#3a281d",
    },
    arena: {
      grade: { hue: 92, saturation: 0.9, brightness: 0.94, tint: "#dfffe9" },
      biomes: {
        foundry: {
          palette: {
            clearColor: "#030806",
            fogColor: "#0c2117",
            fogDensity: 0.012,
            hemiSky: "#b7ffd6",
            hemiGround: "#06120c",
            hemiIntensity: 0.6,
            keyColor: "#d8ffe8",
            keyIntensity: 2.45,
            fillColor: "#4f7dff",
            fillIntensity: 0.75,
            accentColor: "#62ffb2",
            emberColor: "#8dffc4",
          },
        },
        hell: {
          palette: {
            clearColor: "#040704",
            fogColor: "#0d2615",
            fogDensity: 0.014,
            hemiSky: "#9dffc2",
            hemiGround: "#041008",
            hemiIntensity: 0.62,
            keyColor: "#c9ffdc",
            keyIntensity: 2.65,
            fillColor: "#6b4cff",
            fillIntensity: 0.7,
            accentColor: "#6dffb0",
            emberColor: "#a6ffc8",
          },
        },
        throne: {
          palette: {
            clearColor: "#05070a",
            fogColor: "#12251c",
            fogDensity: 0.013,
            hemiSky: "#c4ffda",
            hemiGround: "#050c09",
            hemiIntensity: 0.56,
            keyColor: "#e4ffee",
            keyIntensity: 2.4,
            fillColor: "#ff3b6e",
            fillIntensity: 0.85,
            accentColor: "#62ffb2",
            emberColor: "#a6ffc8",
          },
        },
      },
    },
    models: {
      hero: "hero_praetor",
      enemies: {
        imp: "mob_imp_reaper",
        hellKnight: "mob_hellknight_dread",
        cacodemon: "mob_cacodemon_orb",
      },
      obstacles: {
        pillar: "env_pillar",
        barrier: "env_barrier",
        cover: "env_cover",
        altar: "env_altar",
        crate: "env_crate",
      },
      showcaseProps: ["env_brazier"],
    },
  },
];

const HUMANOID_NODES = {
  torso: "torso",
  head: "head",
  jaw: "jaw",
  armL: "armL",
  armR: "armR",
  legL: "legL",
  legR: "legR",
};

const HUMANOID_CLIPS = {
  idle: "Idle",
  walk: "Walk",
  attack: "Attack",
  stagger: "Stagger",
};

/** glTF assets referenced by skins. `url` is relative to the deployed app base. */
export const MODEL_ASSETS: ModelAssetDef[] = [
  {
    id: "hero_praetor",
    name: "Палач «Претор»",
    url: "assets/models/hero_praetor.glb",
    category: "hero",
    scale: 1.22,
    nodes: HUMANOID_NODES,
    animations: HUMANOID_CLIPS,
  },
  {
    id: "mob_imp_reaper",
    name: "Имп-жнец",
    url: "assets/models/mob_imp_reaper.glb",
    category: "enemy",
    nodes: HUMANOID_NODES,
    animations: HUMANOID_CLIPS,
  },
  {
    id: "mob_hellknight_dread",
    name: "Рыцарь Ада «Ужас»",
    url: "assets/models/mob_hellknight_dread.glb",
    category: "enemy",
    nodes: HUMANOID_NODES,
    animations: HUMANOID_CLIPS,
  },
  {
    id: "mob_cacodemon_orb",
    name: "Какодемон-орб",
    url: "assets/models/mob_cacodemon_orb.glb",
    category: "enemy",
    nodes: { torso: "torso", jaw: "jaw", armL: "armL", armR: "armR" },
    animations: HUMANOID_CLIPS,
  },
  {
    id: "env_pillar",
    name: "Некро-колонна",
    url: "assets/models/env_pillar.glb",
    category: "obstacle",
  },
  {
    id: "env_barrier",
    name: "Энергобаррикада",
    url: "assets/models/env_barrier.glb",
    category: "obstacle",
  },
  {
    id: "env_cover",
    name: "Укрытие «Щит»",
    url: "assets/models/env_cover.glb",
    category: "obstacle",
  },
  {
    id: "env_altar",
    name: "Алтарь Перековки",
    url: "assets/models/env_altar.glb",
    category: "obstacle",
  },
  {
    id: "env_crate",
    name: "Бронированный контейнер",
    url: "assets/models/env_crate.glb",
    category: "obstacle",
  },
  {
    id: "env_brazier",
    name: "Жаровня",
    url: "assets/models/env_brazier.glb",
    category: "prop",
    scale: 1.15,
  },
];

export const SKIN_IDS: string[] = SKINS.map((skin) => skin.id);

export const DEFAULT_SKIN: SkinDef = SKINS.find((skin) => skin.id === DEFAULT_SKIN_ID) ?? SKINS[0];
