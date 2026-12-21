import { Color3, PBRMaterial, Scene, Texture } from "@babylonjs/core";
import type { SkinDef, SkinMaterialRole, ThemeName } from "../types";
import { bindColorMaterial, getActiveSkin, inferMaterialRole, resolveSkinBiome } from "./Skins";
import { getSurfaceTextures, type SurfaceName } from "./Textures";

export interface ThemePalette {
  clearColor: Color3;
  fogColor: Color3;
  fogDensity: number;
  hemiSky: Color3;
  hemiGround: Color3;
  hemiIntensity: number;
  keyColor: Color3;
  keyIntensity: number;
  fillColor: Color3;
  fillIntensity: number;
  accentColor: Color3;
  emberColor: Color3;
}

export const THEME_PALETTES: Record<ThemeName, ThemePalette> = {
  foundry: {
    clearColor: Color3.FromHexString("#0b0807"),
    fogColor: Color3.FromHexString("#2a1710"),
    fogDensity: 0.011,
    hemiSky: Color3.FromHexString("#ffc08c"),
    hemiGround: Color3.FromHexString("#16222e"),
    hemiIntensity: 0.6,
    keyColor: Color3.FromHexString("#ffd2a2"),
    keyIntensity: 2.5,
    fillColor: Color3.FromHexString("#3f8dff"),
    fillIntensity: 0.9,
    accentColor: Color3.FromHexString("#ff7a2a"),
    emberColor: Color3.FromHexString("#ff9a3c"),
  },
  hell: {
    clearColor: Color3.FromHexString("#120504"),
    fogColor: Color3.FromHexString("#3d0d09"),
    fogDensity: 0.014,
    hemiSky: Color3.FromHexString("#ff8050"),
    hemiGround: Color3.FromHexString("#150404"),
    hemiIntensity: 0.65,
    keyColor: Color3.FromHexString("#ff8a4a"),
    keyIntensity: 2.7,
    fillColor: Color3.FromHexString("#6b4cff"),
    fillIntensity: 0.7,
    accentColor: Color3.FromHexString("#ff4a1f"),
    emberColor: Color3.FromHexString("#ff5a1f"),
  },
  throne: {
    clearColor: Color3.FromHexString("#09040f"),
    fogColor: Color3.FromHexString("#1b0c24"),
    fogDensity: 0.013,
    hemiSky: Color3.FromHexString("#b98cff"),
    hemiGround: Color3.FromHexString("#0a0610"),
    hemiIntensity: 0.55,
    keyColor: Color3.FromHexString("#ffd3a8"),
    keyIntensity: 2.4,
    fillColor: Color3.FromHexString("#ff2f5a"),
    fillIntensity: 1.0,
    accentColor: Color3.FromHexString("#ff3b5f"),
    emberColor: Color3.FromHexString("#ffb45a"),
  },
  tech: {
    clearColor: Color3.FromHexString("#05090c"),
    fogColor: Color3.FromHexString("#0c1820"),
    fogDensity: 0.009,
    hemiSky: Color3.FromHexString("#bfe6f0"),
    hemiGround: Color3.FromHexString("#0a1218"),
    hemiIntensity: 0.72,
    keyColor: Color3.FromHexString("#dff4ff"),
    keyIntensity: 2.6,
    fillColor: Color3.FromHexString("#3f8dff"),
    fillIntensity: 0.85,
    accentColor: Color3.FromHexString("#3fe0d0"),
    emberColor: Color3.FromHexString("#8ff0e6"),
  },
};

export interface SurfaceOptions {
  uScale?: number;
  vScale?: number;
  roughness?: number;
  metallic?: number;
  emissiveIntensity?: number;
  bumpLevel?: number;
  unique?: boolean;
  name?: string;
}

const SURFACE_DEFAULTS: Record<SurfaceName, { metallic: number; roughness: number; bump: number }> = {
  floor: { metallic: 0.4, roughness: 0.6, bump: 0.8 },
  wall: { metallic: 0.35, roughness: 0.65, bump: 0.9 },
  rock: { metallic: 0.05, roughness: 0.9, bump: 1.2 },
  metal: { metallic: 0.75, roughness: 0.42, bump: 0.7 },
  trim: { metallic: 0.65, roughness: 0.42, bump: 0.6 },
  lava: { metallic: 0.0, roughness: 0.5, bump: 0.8 },
  flesh: { metallic: 0.02, roughness: 0.58, bump: 1.0 },
  bone: { metallic: 0.08, roughness: 0.72, bump: 0.8 },
};

function themeSurfaceTuning(theme: ThemeName, surface: SurfaceName): { metallic: number; roughness: number } {
  const base = SURFACE_DEFAULTS[surface];
  if (surface === "floor") {
    if (theme === "hell") return { metallic: 0.12, roughness: 0.86 };
    if (theme === "throne") return { metallic: 0.5, roughness: 0.34 };
    if (theme === "tech") return { metallic: 0.62, roughness: 0.34 };
    return { metallic: 0.55, roughness: 0.52 };
  }
  if (surface === "wall") {
    if (theme === "hell") return { metallic: 0.05, roughness: 0.88 };
    if (theme === "tech") return { metallic: 0.32, roughness: 0.5 };
  }
  if ((surface === "metal" || surface === "trim") && theme === "tech") return { metallic: 0.82, roughness: 0.28 };
  if (surface === "metal" && theme === "throne") return { metallic: 0.78, roughness: 0.34 };
  return { metallic: base.metallic, roughness: base.roughness };
}

interface SurfaceRecord {
  material: PBRMaterial;
  surface: SurfaceName;
  options: SurfaceOptions;
}

/** Cache of textured PBR materials for a single arena build. */
export class MaterialLibrary {
  private readonly cache = new Map<string, PBRMaterial>();
  private readonly all: PBRMaterial[] = [];
  private readonly records: SurfaceRecord[] = [];
  private readonly ownedTextures: Texture[] = [];
  private uniqueCounter = 0;

  constructor(
    private readonly scene: Scene,
    readonly theme: ThemeName,
  ) {}

  get(surface: SurfaceName, options: SurfaceOptions = {}): PBRMaterial {
    const uScale = options.uScale ?? 1;
    const vScale = options.vScale ?? 1;
    const unique = options.unique ?? false;
    const key = `${surface}|${uScale}|${vScale}|${options.roughness ?? ""}|${options.metallic ?? ""}|${options.emissiveIntensity ?? ""}|${options.bumpLevel ?? ""}|${unique ? "u" : "s"}`;
    if (!unique) {
      const cached = this.cache.get(key);
      if (cached) return cached;
    }

    const name = options.name ?? `mat_${surface}_${this.theme}_${(this.uniqueCounter += 1)}`;
    const material = new PBRMaterial(name, this.scene);
    const tuning = themeSurfaceTuning(this.theme, surface);
    material.metallic = options.metallic ?? tuning.metallic;
    material.roughness = options.roughness ?? tuning.roughness;
    material.albedoColor = Color3.White();
    material.backFaceCulling = true;
    material.maxSimultaneousLights = 4;
    material.environmentIntensity = 0.5;
    material.ambientColor = new Color3(0.16, 0.16, 0.16);

    const record: SurfaceRecord = { material, surface, options };
    this.records.push(record);
    this.assignTextures(record);
    this.all.push(material);
    if (!unique) this.cache.set(key, material);
    return material;
  }

  /** Rebuilds surface textures for the active skin (live theme switch). */
  applySkin(): void {
    for (const texture of this.ownedTextures) texture.dispose();
    this.ownedTextures.length = 0;
    for (const record of this.records) this.assignTextures(record);
  }

  private assignTextures(record: SurfaceRecord): void {
    const { material, surface, options } = record;
    const skin: SkinDef = getActiveSkin();
    const biome = resolveSkinBiome(skin, this.theme);
    const source = getSurfaceTextures(this.scene, biome.textureTheme, surface, biome.grade);
    const uScale = options.uScale ?? 1;
    const vScale = options.vScale ?? 1;
    const name = material.name;

    const albedo = source.albedo.clone();
    albedo.name = `${name}_albedo`;
    albedo.uScale = uScale;
    albedo.vScale = vScale;
    albedo.wrapU = Texture.WRAP_ADDRESSMODE;
    albedo.wrapV = Texture.WRAP_ADDRESSMODE;
    albedo.gammaSpace = true;
    material.albedoTexture = albedo;
    this.ownedTextures.push(albedo);

    if (source.bump) {
      const bump = source.bump.clone();
      bump.name = `${name}_normal`;
      bump.uScale = uScale;
      bump.vScale = vScale;
      bump.wrapU = Texture.WRAP_ADDRESSMODE;
      bump.wrapV = Texture.WRAP_ADDRESSMODE;
      bump.gammaSpace = false;
      material.bumpTexture = bump;
      material.bumpTexture.level = options.bumpLevel ?? SURFACE_DEFAULTS[surface].bump;
      this.ownedTextures.push(bump);
    } else {
      material.bumpTexture = null;
    }

    if (source.emissive) {
      const emissive = source.emissive.clone();
      emissive.name = `${name}_emissive`;
      emissive.uScale = uScale;
      emissive.vScale = vScale;
      emissive.wrapU = Texture.WRAP_ADDRESSMODE;
      emissive.wrapV = Texture.WRAP_ADDRESSMODE;
      material.emissiveTexture = emissive;
      material.emissiveColor = Color3.White();
      material.emissiveIntensity = options.emissiveIntensity ?? (surface === "lava" ? 2.8 : 1.5);
      this.ownedTextures.push(emissive);
    } else {
      material.emissiveTexture = null;
      material.emissiveColor = Color3.Black();
      material.emissiveIntensity = 1;
    }
  }

  dispose(): void {
    for (const material of this.all) material.dispose(false, false);
    for (const texture of this.ownedTextures) texture.dispose();
    this.all.length = 0;
    this.records.length = 0;
    this.ownedTextures.length = 0;
    this.cache.clear();
  }
}

export interface ColorMaterialOptions {
  metallic?: number;
  roughness?: number;
  /** Emissive color; when omitted the material receives subtle self-illumination instead. */
  emissive?: string;
  emissiveIntensity?: number;
  alpha?: number;
  selfLit?: number;
  backFaceCulling?: boolean;
  /** Semantic role used by skins to recolor this material; inferred from the name when omitted. */
  role?: SkinMaterialRole;
  /** Marks weapon viewmodel materials so skins resolve their `weapon` palette first. */
  weapon?: boolean;
  /** When false, the material is left untouched by skin palettes (e.g. warm muzzle flash). */
  recolor?: boolean;
}

/** Creates a unique untextured PBR material (for models, pickups, effects). */
export function createColorMaterial(
  scene: Scene,
  name: string,
  color: string,
  options: ColorMaterialOptions = {},
): PBRMaterial {
  const material = new PBRMaterial(name, scene);
  const albedo = Color3.FromHexString(color);
  const emissiveHex = options.emissive;
  const explicitEmissive = emissiveHex !== undefined;
  const baseEmissive = explicitEmissive ? Color3.FromHexString(emissiveHex) : albedo.clone();
  const selfLit = options.selfLit ?? 0.09;
  material.albedoColor = albedo.clone();
  material.metallic = options.metallic ?? 0.25;
  material.roughness = options.roughness ?? 0.55;
  material.backFaceCulling = options.backFaceCulling ?? true;
  material.maxSimultaneousLights = 4;
  if (explicitEmissive) {
    material.emissiveColor = baseEmissive.clone();
    material.emissiveIntensity = options.emissiveIntensity ?? 1.8;
  } else {
    material.emissiveColor = albedo.scale(selfLit);
    material.emissiveIntensity = 1;
  }
  if (options.alpha !== undefined && options.alpha < 1) {
    material.alpha = options.alpha;
    material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    material.backFaceCulling = false;
    material.needDepthPrePass = true;
  }
  const role = inferMaterialRole(name, { role: options.role, emissive: explicitEmissive });
  if (options.recolor !== false) {
    bindColorMaterial(material, role, albedo, explicitEmissive, baseEmissive, selfLit, options.weapon === true);
  }
  return material;
}

/** Shared palette lookup helper with the active skin's arena/biome overrides applied. */
export function paletteFor(theme: ThemeName, skin: SkinDef = getActiveSkin()): ThemePalette {
  const base = THEME_PALETTES[theme];
  const override = resolveSkinBiome(skin, theme).palette;
  if (!override) return base;
  return {
    clearColor: override.clearColor ? Color3.FromHexString(override.clearColor) : base.clearColor,
    fogColor: override.fogColor ? Color3.FromHexString(override.fogColor) : base.fogColor,
    fogDensity: override.fogDensity ?? base.fogDensity,
    hemiSky: override.hemiSky ? Color3.FromHexString(override.hemiSky) : base.hemiSky,
    hemiGround: override.hemiGround ? Color3.FromHexString(override.hemiGround) : base.hemiGround,
    hemiIntensity: override.hemiIntensity ?? base.hemiIntensity,
    keyColor: override.keyColor ? Color3.FromHexString(override.keyColor) : base.keyColor,
    keyIntensity: override.keyIntensity ?? base.keyIntensity,
    fillColor: override.fillColor ? Color3.FromHexString(override.fillColor) : base.fillColor,
    fillIntensity: override.fillIntensity ?? base.fillIntensity,
    accentColor: override.accentColor ? Color3.FromHexString(override.accentColor) : base.accentColor,
    emberColor: override.emberColor ? Color3.FromHexString(override.emberColor) : base.emberColor,
  };
}
