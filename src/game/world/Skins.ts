import { Color3, PBRMaterial, Scene } from "@babylonjs/core";
import { DEFAULT_SKIN } from "../content/skins";
import type {
  SkinArenaPalette,
  SkinBiomeOverride,
  SkinDef,
  SkinMaterialRole,
  SkinTextureGrade,
  ThemeName,
} from "../types";

export interface ResolvedSkinBiome {
  textureTheme: ThemeName;
  skyTheme: ThemeName;
  grade?: SkinTextureGrade;
  palette?: SkinArenaPalette;
}

export interface SkinMaterialState {
  role: SkinMaterialRole;
  baseColor: Color3;
  baseEmissive: Color3;
  /** Explicit emissive input (glow material) vs. subtle self-lit derived from albedo. */
  emissiveExplicit: boolean;
  selfLit: number;
  /** Weapon viewmodel material: skins resolve their dedicated `weapon` palette first. */
  weapon?: boolean;
}

const ROLE_LIST: SkinMaterialRole[] = [
  "flesh",
  "fleshDark",
  "fleshLight",
  "armor",
  "armorLight",
  "metal",
  "metalDark",
  "accent",
  "glow",
  "bone",
  "cloth",
  "dark",
  "wood",
];

const ROLE_LOOKUP: Record<string, SkinMaterialRole> = {};
for (const role of ROLE_LIST) ROLE_LOOKUP[role.toLowerCase()] = role;

let activeSkin: SkinDef = DEFAULT_SKIN;

/** Sets the process-wide skin used by material/model factories. */
export function setActiveSkin(skin: SkinDef): void {
  activeSkin = skin;
}

export function getActiveSkin(): SkinDef {
  return activeSkin;
}

/** Infers a semantic material role from the material name used by procedural/glTF authors. */
export function inferMaterialRole(
  name: string,
  options: { emissive?: boolean; role?: SkinMaterialRole } = {},
): SkinMaterialRole {
  if (options.role) return options.role;
  const lower = name.toLowerCase();
  const canonical = lower.replace(/^clone of\s+/, "").trim();
  const exact = ROLE_LOOKUP[canonical];
  if (exact) return exact;
  if (options.emissive || /glow|eye|iris|molten|vein|flame|flash|lamp|holo|beam|soft|core|cell|portal|sconce/.test(lower)) {
    return "glow";
  }
  if (/bone|claw|tooth|fang|horn|skull|spike|teeth/.test(lower)) return "bone";
  if (/flesh|skin|belly|hide/.test(lower)) {
    if (/light|belly/.test(lower)) return "fleshLight";
    if (/dark/.test(lower)) return "fleshDark";
    return "flesh";
  }
  if (/armor|plate/.test(lower)) return /light/.test(lower) ? "armorLight" : "armor";
  if (/cloth|suit|strap|glove|loin|banner|fabric|tabard|cape/.test(lower)) return "cloth";
  if (/wood|stock|grip/.test(lower)) return "wood";
  if (/accent|hazard|gold|bronze|rust|spot|trim/.test(lower)) return "accent";
  if (/metal|steel|gun|pipe|receiver|barrel|rifle|chrome|iron/.test(lower)) {
    return /dark|black/.test(lower) ? "metalDark" : "metal";
  }
  if (/dark|black|visor|mouth|pupil|rubber/.test(lower)) return "dark";
  return "metal";
}

function writeMetadata(material: PBRMaterial, state: SkinMaterialState): void {
  const existing = material.metadata && typeof material.metadata === "object" ? material.metadata : {};
  material.metadata = { ...existing, eternalSkin: state };
}

function isSkinMaterialState(value: unknown): value is SkinMaterialState {
  if (!value || typeof value !== "object") return false;
  if (!("role" in value && "baseColor" in value && "baseEmissive" in value)) return false;
  if (!("emissiveExplicit" in value && "selfLit" in value)) return false;
  return (
    typeof value.role === "string" &&
    Boolean(ROLE_LOOKUP[value.role.toLowerCase()]) &&
    value.baseColor instanceof Color3 &&
    value.baseEmissive instanceof Color3 &&
    typeof value.emissiveExplicit === "boolean" &&
    typeof value.selfLit === "number"
  );
}

function readMetadata(material: PBRMaterial): SkinMaterialState | null {
  const metadata = material.metadata;
  if (!metadata || typeof metadata !== "object" || !("eternalSkin" in metadata)) return null;
  return isSkinMaterialState(metadata.eternalSkin) ? metadata.eternalSkin : null;
}

/** Applies a skin palette to a bound PBR material (procedural or imported glTF). */
export function applySkinToMaterial(material: PBRMaterial, skin: SkinDef = activeSkin): void {
  const state = readMetadata(material);
  if (!state) return;
  const mappedHex = (state.weapon ? skin.weapon?.[state.role] : undefined) ?? skin.palette[state.role];
  const color = mappedHex ? Color3.FromHexString(mappedHex) : state.baseColor;
  material.albedoColor.copyFrom(color);
  if (state.emissiveExplicit) {
    if (mappedHex) material.emissiveColor.copyFrom(color);
    else material.emissiveColor.copyFrom(state.baseEmissive);
  } else {
    material.emissiveColor.copyFrom(color.scale(state.selfLit));
  }
}

/** Binds a material created by createColorMaterial to the active skin palette. */
export function bindColorMaterial(
  material: PBRMaterial,
  role: SkinMaterialRole,
  baseColor: Color3,
  emissiveExplicit: boolean,
  baseEmissive: Color3,
  selfLit: number,
  weapon = false,
  skin: SkinDef = activeSkin,
): void {
  writeMetadata(material, {
    role,
    baseColor: baseColor.clone(),
    baseEmissive: baseEmissive.clone(),
    emissiveExplicit,
    selfLit,
    weapon,
  });
  applySkinToMaterial(material, skin);
}

/**
 * Binds an imported glTF PBR material. Authored colors stay as fallback; skin palette
 * overrides per semantic role inferred from the material name.
 */
export function bindImportedMaterial(material: PBRMaterial, skin: SkinDef = activeSkin): void {
  if (readMetadata(material)) {
    applySkinToMaterial(material, skin);
    return;
  }
  const emissive = material.emissiveColor ?? Color3.Black();
  const emissiveExplicit =
    material.emissiveIntensity > 0 && Math.abs(emissive.r) + Math.abs(emissive.g) + Math.abs(emissive.b) > 0.002;
  const baseColor = material.albedoColor ? material.albedoColor.clone() : Color3.White();
  const role = inferMaterialRole(material.name, { emissive: emissiveExplicit });
  if (emissiveExplicit) {
    // Blender authors emission strength for offline renders; cap it so bloom keeps the role hue.
    material.emissiveIntensity = Math.min(material.emissiveIntensity, 0.9);
  }
  writeMetadata(material, {
    role,
    baseColor,
    baseEmissive: emissiveExplicit ? emissive.clone() : Color3.Black(),
    emissiveExplicit,
    selfLit: 0,
  });
  applySkinToMaterial(material, skin);
}

/** Re-themes every bound material currently in the scene (live palette switch). */
export function applySkinToScene(scene: Scene, skin: SkinDef): void {
  for (const material of scene.materials) {
    if (material instanceof PBRMaterial) applySkinToMaterial(material, skin);
  }
}

/** Resolves a biome override for an arena theme (skin arena settings on top of base biome). */
export function resolveSkinBiome(skin: SkinDef, theme: ThemeName): ResolvedSkinBiome {
  const arena = skin.arena;
  const specific: SkinBiomeOverride | undefined = arena?.biomes?.[theme];
  const textureTheme = specific?.textureTheme ?? arena?.textureTheme ?? theme;
  const skyTheme = specific?.skyTheme ?? arena?.skyTheme ?? textureTheme;
  const grade = specific?.grade ?? arena?.grade;
  let palette: SkinArenaPalette | undefined;
  if (arena?.palette || specific?.palette) {
    palette = { ...(arena?.palette ?? {}), ...(specific?.palette ?? {}) };
  }
  return { textureTheme, skyTheme, grade, palette };
}
