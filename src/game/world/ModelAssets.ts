import "@babylonjs/loaders/glTF";
import {
  AnimationGroup,
  AssetContainer,
  Color3,
  LoadAssetContainerAsync,
  MeshBuilder,
  MultiMaterial,
  PBRMaterial,
  PointLight,
  Scene,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import { CONTENT } from "../content";
import type { EnemyDef, ModelAssetDef, ModelClipName, SkinDef } from "../types";
import { createColorMaterial } from "./Materials";
import type { EnemyModel, EnemyModelAnimator, TintEntry } from "./Models";
import { bindImportedMaterial, getActiveSkin } from "./Skins";

type AssetClipMap = Partial<Record<ModelClipName, string>>;

const DEFAULT_CLIPS: Record<ModelClipName, string> = {
  idle: "Idle",
  walk: "Walk",
  attack: "Attack",
  stagger: "Stagger",
};

function collectSkinAssetIds(skin: SkinDef): string[] {
  const ids: string[] = [];
  const add = (id: string | undefined): void => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  add(skin.models?.hero);
  for (const id of Object.values(skin.models?.enemies ?? {})) add(id);
  for (const id of Object.values(skin.models?.obstacles ?? {})) add(id);
  for (const id of skin.models?.showcaseProps ?? []) add(id);
  return ids;
}

/**
 * Loads and caches glTF asset containers once per scene. Failures fall back to the
 * procedural models so a missing asset never breaks arena startup.
 */
class ModelAssetCache {
  private readonly containers = new Map<string, AssetContainer>();
  private readonly pending = new Map<string, Promise<AssetContainer | null>>();
  private readonly failed = new Set<string>();

  get(id: string): AssetContainer | null {
    return this.containers.get(id) ?? null;
  }

  async preloadForSkin(scene: Scene, skin: SkinDef): Promise<void> {
    const ids = collectSkinAssetIds(skin);
    await Promise.all(ids.map((id) => this.load(scene, id)));
  }

  private load(scene: Scene, id: string): Promise<AssetContainer | null> {
    const existing = this.containers.get(id);
    if (existing) return Promise.resolve(existing);
    if (this.failed.has(id)) return Promise.resolve(null);
    const inFlight = this.pending.get(id);
    if (inFlight) return inFlight;
    const def = CONTENT.modelAssets.find(id);
    if (!def) return Promise.resolve(null);
    const url = new URL(def.url, document.baseURI).href;
    const request = LoadAssetContainerAsync(url, scene)
      .then((container) => {
        this.containers.set(id, container);
        return container;
      })
      .catch((error: unknown) => {
        this.failed.add(id);
        console.warn(`[assets] Не удалось загрузить ${def.url}; используется процедурная модель.`, error);
        return null;
      })
      .finally(() => {
        this.pending.delete(id);
      });
    this.pending.set(id, request);
    return request;
  }
}

export const modelAssets = new ModelAssetCache();

/** Semantic animation player for glTF clips mapped to game states. */
class AssetAnimator implements EnemyModelAnimator {
  private readonly groups: Partial<Record<ModelClipName, AnimationGroup>> = {};
  private current: AnimationGroup | null = null;
  private currentClip: ModelClipName | null = null;

  constructor(groups: AnimationGroup[], clips: AssetClipMap | undefined) {
    const mapped: AssetClipMap = { ...DEFAULT_CLIPS, ...(clips ?? {}) };
    for (const clip of Object.keys(mapped) as ModelClipName[]) {
      const expected = mapped[clip];
      if (!expected) continue;
      const target = expected.toLowerCase();
      const group =
        groups.find((candidate) => candidate.name === expected) ??
        groups.find((candidate) => candidate.name.toLowerCase() === target) ??
        groups.find((candidate) => candidate.name.toLowerCase().replace(/\.\d+$/, "") === target) ??
        groups.find((candidate) => candidate.name.toLowerCase().startsWith(target));
      if (group) this.groups[clip] = group;
    }
  }

  play(clip: ModelClipName): void {
    if (this.currentClip === clip) return;
    const group = this.groups[clip];
    if (!group) return;
    this.current?.stop();
    this.current = group;
    this.currentClip = clip;
    const loop = clip === "idle" || clip === "walk" || clip === "stagger";
    group.start(loop, 1, group.from, group.to, false);
  }

  stop(): void {
    this.current?.stop();
    this.current = null;
    this.currentClip = null;
  }

  dispose(): void {
    for (const group of Object.values(this.groups)) {
      if (!group) continue;
      group.stop();
      group.dispose();
    }
    this.current = null;
    this.currentClip = null;
  }
}

interface AssetInstance {
  root: TransformNode;
  nodes: Map<string, TransformNode>;
  animator: AssetAnimator | null;
  tint: TintEntry[];
}

function bindImportedMaterials(root: TransformNode, skin: SkinDef): TintEntry[] {
  const materials = new Set<PBRMaterial>();
  for (const mesh of root.getChildMeshes(false)) {
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    const material = mesh.material;
    if (material instanceof PBRMaterial) {
      materials.add(material);
    } else if (material instanceof MultiMaterial) {
      for (const sub of material.subMaterials) {
        if (sub instanceof PBRMaterial) materials.add(sub);
      }
    }
  }
  const tint: TintEntry[] = [];
  for (const material of materials) {
    const emissive = material.emissiveColor;
    const explicitEmissive =
      material.emissiveIntensity > 0 && Math.abs(emissive.r) + Math.abs(emissive.g) + Math.abs(emissive.b) > 0.002;
    bindImportedMaterial(material, skin);
    if (!explicitEmissive) {
      tint.push({
        material,
        baseEmissive: material.emissiveColor.clone(),
        baseIntensity: material.emissiveIntensity,
      });
    }
  }
  return tint;
}

function instantiateAsset(scene: Scene, assetId: string, skin: SkinDef = getActiveSkin()): AssetInstance | null {
  const def: ModelAssetDef | undefined = CONTENT.modelAssets.find(assetId);
  const container = modelAssets.get(assetId);
  if (!def || !container) return null;
  let entries;
  try {
    entries = container.instantiateModelsToScene((name) => name, true);
  } catch (error) {
    console.warn(`[assets] Не удалось создать экземпляр ${assetId}; используется процедурная модель.`, error);
    return null;
  }
  const root = new TransformNode(`asset_${assetId}`, scene);
  const holder = new TransformNode(`asset_${assetId}_holder`, scene);
  holder.parent = root;
  for (const sourceRoot of entries.rootNodes) sourceRoot.parent = holder;
  holder.scaling.setAll(def.scale ?? 1);
  holder.rotation.y = def.rotationY ?? 0;

  const allNodes: TransformNode[] = [];
  for (const sourceRoot of entries.rootNodes) {
    if (sourceRoot instanceof TransformNode) allNodes.push(sourceRoot);
    for (const descendant of sourceRoot.getDescendants(false)) {
      if (descendant instanceof TransformNode) allNodes.push(descendant);
    }
  }
  const byName = new Map<string, TransformNode>();
  for (const node of allNodes) {
    const clean = node.name.replace(/\.\d+$/, "");
    if (!byName.has(clean)) byName.set(clean, node);
  }
  const nodes = new Map<string, TransformNode>();
  for (const [semantic, gltfName] of Object.entries(def.nodes ?? {})) {
    if (!gltfName) continue;
    const node = byName.get(gltfName.replace(/\.\d+$/, "")) ?? byName.get(semantic);
    if (node) nodes.set(semantic, node);
  }

  const tint = bindImportedMaterials(root, skin);
  const animator = entries.animationGroups.length > 0 ? new AssetAnimator(entries.animationGroups, def.animations) : null;
  return { root, nodes, animator, tint };
}

export function hasModelAsset(assetId: string | undefined): boolean {
  return Boolean(assetId && modelAssets.get(assetId));
}

/** Creates an animated enemy from a skin's glTF override; null means "use procedural model". */
export function createEnemyAssetModel(scene: Scene, def: EnemyDef, assetId: string): EnemyModel | null {
  const instance = instantiateAsset(scene, assetId, getActiveSkin());
  if (!instance) return null;
  const root = new TransformNode(`${assetId}_${def.id}_root`, scene);
  const body = new TransformNode(`${assetId}_${def.id}_body`, scene);
  body.parent = root;
  instance.root.parent = body;
  const node = (name: string): TransformNode | null => instance.nodes.get(name) ?? null;
  return {
    root,
    body,
    head: node("head"),
    armL: node("armL"),
    armR: node("armR"),
    legL: node("legL"),
    legR: node("legR"),
    jaw: node("jaw"),
    tint: instance.tint,
    weakMeshes: {},
    height: def.height,
    animator: instance.animator ?? undefined,
  };
}

/** Replaces an arena obstacle with a glTF prop fitted into its collision box. */
export function createObstacleAsset(scene: Scene, parent: TransformNode, assetId: string, box: { x: number; z: number; w: number; d: number; h: number }): TransformNode | null {
  const instance = instantiateAsset(scene, assetId, getActiveSkin());
  if (!instance) return null;
  const root = instance.root;
  root.computeWorldMatrix(true);
  const bounds = root.getHierarchyBoundingVectors(true);
  const size = bounds.max.subtract(bounds.min);
  const sx = (box.w * 0.96) / Math.max(0.001, size.x);
  const sy = (box.h * 0.98) / Math.max(0.001, size.y);
  const sz = (box.d * 0.96) / Math.max(0.001, size.z);
  root.scaling.set(sx, sy, sz);
  root.position.set(box.x, -bounds.min.y * sy, box.z);
  root.parent = parent;
  return root;
}

export interface HeroShowcase {
  root: TransformNode;
  dispose(): void;
}

/**
 * Menu-only showcase: the skin's animated hero on a pedestal, flanked by optional
 * decorative glTF props. Returns null when the skin does not define a hero model.
 */
export function createHeroShowcase(scene: Scene, parent: TransformNode, skin: SkinDef = getActiveSkin()): HeroShowcase | null {
  const heroId = skin.models?.hero;
  if (!heroId || !modelAssets.get(heroId)) return null;
  const hero = instantiateAsset(scene, heroId, skin);
  if (!hero) return null;

  const root = new TransformNode("heroShowcase", scene);
  root.parent = parent;
  const centerX = 0;
  const centerZ = 0.6;
  const animators: AssetAnimator[] = [];
  if (hero.animator) animators.push(hero.animator);

  const glowHex = skin.palette.glow ?? skin.accent;
  const keyLight = new PointLight("showcaseKeyLight", new Vector3(2.2, 4.1, 3.4), scene);
  keyLight.intensity = 1.85;
  keyLight.range = 12;
  keyLight.diffuse = Color3.FromHexString(skin.palette.armorLight ?? skin.accent);
  keyLight.specular = Color3.White();
  const rimLight = new PointLight("showcaseRimLight", new Vector3(-2.8, 3.0, -1.1), scene);
  rimLight.intensity = 1.45;
  rimLight.range = 10;
  rimLight.diffuse = Color3.FromHexString(glowHex);
  rimLight.specular = Color3.FromHexString(glowHex);
  const pedestalMat = createColorMaterial(scene, "showcasePedestal", "#1d242a", {
    role: "metalDark",
    metallic: 0.75,
    roughness: 0.38,
    selfLit: 0.05,
  });
  const trimMat = createColorMaterial(scene, "showcasePedestalTrim", glowHex, {
    role: "glow",
    emissive: glowHex,
    emissiveIntensity: 2.4,
    metallic: 0.2,
    roughness: 0.3,
  });
  const pedestal = MeshBuilder.CreateCylinder(
    "showcasePedestalMesh",
    { height: 0.36, diameterTop: 1.45, diameterBottom: 1.95, tessellation: 24 },
    scene,
  );
  pedestal.parent = root;
  pedestal.position.set(centerX, 0.18, centerZ);
  pedestal.material = pedestalMat;
  pedestal.receiveShadows = true;
  pedestal.isPickable = false;
  const ring = MeshBuilder.CreateTorus(
    "showcasePedestalRing",
    { diameter: 1.7, thickness: 0.055, tessellation: 32 },
    scene,
  );
  ring.parent = root;
  ring.position.set(centerX, 0.375, centerZ);
  ring.material = trimMat;
  ring.isPickable = false;

  hero.root.parent = root;
  hero.root.position.set(centerX, 0.37, centerZ);
  hero.animator?.play("idle");

  const propIds = skin.models?.showcaseProps ?? [];
  for (const side of [-1, 1]) {
    let slot = 0;
    for (const propId of propIds) {
      const prop = instantiateAsset(scene, propId, skin);
      if (!prop) continue;
      prop.root.parent = root;
      prop.root.position.set(side * (2.55 + slot * 1.35), 0.02, centerZ + 0.2 * side);
      prop.root.rotation.y = side * -0.28;
      if (prop.animator) {
        prop.animator.play("idle");
        animators.push(prop.animator);
      }
      slot += 1;
    }
  }

  return {
    root,
    dispose(): void {
      for (const animator of animators) animator.dispose();
      animators.length = 0;
      keyLight.dispose();
      rimLight.dispose();
      root.dispose(false, true);
    },
  };
}


