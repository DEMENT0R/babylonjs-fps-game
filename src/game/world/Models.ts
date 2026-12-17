import { Color3, Mesh, MeshBuilder, PBRMaterial, Scene, TransformNode } from "@babylonjs/core";
import type { EnemyDef, ItemDef, ModelClipName } from "../types";
import { createColorMaterial, type ColorMaterialOptions } from "./Materials";
import { createEnemyAssetModel } from "./ModelAssets";
import { getActiveSkin } from "./Skins";

export interface TintEntry {
  material: PBRMaterial;
  baseEmissive: Color3;
  baseIntensity: number;
}

export interface EnemyModelAnimator {
  play(clip: ModelClipName): void;
  stop(): void;
  dispose(): void;
}

export interface EnemyModel {
  root: TransformNode;
  body: TransformNode;
  head: TransformNode | null;
  armL: TransformNode | null;
  armR: TransformNode | null;
  legL: TransformNode | null;
  legR: TransformNode | null;
  jaw: TransformNode | null;
  tint: TintEntry[];
  /** Meshes belonging to destroyable weak points, keyed by WeakPointDef.id. */
  weakMeshes: Record<string, Mesh[]>;
  height: number;
  /** When present, limbs are driven by baked glTF clips instead of procedural swings. */
  animator?: EnemyModelAnimator;
}

export interface VegaModel {
  root: TransformNode;
  ringOuter: TransformNode;
  ringInner: TransformNode;
  holo: TransformNode;
  core: Mesh;
}

export interface GoreNestModel {
  root: TransformNode;
  core: Mesh;
  sacs: TransformNode[];
  tendrils: TransformNode[];
  pulseMaterials: PBRMaterial[];
}

class ModelKit {
  constructor(readonly scene: Scene) {}

  node(name: string, parent: TransformNode, x = 0, y = 0, z = 0): TransformNode {
    const node = new TransformNode(name, this.scene);
    node.parent = parent;
    node.position.set(x, y, z);
    return node;
  }

  private finish(mesh: Mesh, parent: TransformNode, material: PBRMaterial, x: number, y: number, z: number): Mesh {
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    return mesh;
  }

  box(
    name: string,
    parent: TransformNode,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    const mesh = MeshBuilder.CreateBox(name, { width, height, depth }, this.scene);
    mesh.rotation.set(rx, ry, rz);
    return this.finish(mesh, parent, material, x, y, z);
  }

  sphere(
    name: string,
    parent: TransformNode,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 12 }, this.scene);
    mesh.scaling.set(dx, dy, dz);
    mesh.rotation.set(rx, ry, rz);
    return this.finish(mesh, parent, material, x, y, z);
  }

  cyl(
    name: string,
    parent: TransformNode,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    height: number,
    diameterTop: number,
    diameterBottom: number,
    rx = 0,
    ry = 0,
    rz = 0,
    tessellation = 12,
  ): Mesh {
    const mesh = MeshBuilder.CreateCylinder(
      name,
      { height, diameterTop, diameterBottom, tessellation },
      this.scene,
    );
    mesh.rotation.set(rx, ry, rz);
    return this.finish(mesh, parent, material, x, y, z);
  }

  cone(
    name: string,
    parent: TransformNode,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    height: number,
    diameter: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    return this.cyl(name, parent, material, x, y, z, height, 0.001, diameter, rx, ry, rz, 10);
  }

  torus(
    name: string,
    parent: TransformNode,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    diameter: number,
    thickness: number,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    const mesh = MeshBuilder.CreateTorus(
      name,
      { diameter, thickness, tessellation: 20 },
      this.scene,
    );
    mesh.rotation.set(rx, ry, rz);
    return this.finish(mesh, parent, material, x, y, z);
  }
}

interface MaterialBag {
  tint: TintEntry[];
  make(name: string, color: string, options?: ColorMaterialOptions): PBRMaterial;
  glow(name: string, color: string, intensity?: number): PBRMaterial;
}

function createMaterialBag(scene: Scene): MaterialBag {
  const tint: TintEntry[] = [];
  return {
    tint,
    make(name, color, options = {}) {
      const softened = options.selfLit !== undefined ? { ...options, selfLit: options.selfLit * 0.38 } : options;
      const material = createColorMaterial(scene, name, color, softened);
      tint.push({ material, baseEmissive: material.emissiveColor.clone(), baseIntensity: material.emissiveIntensity });
      return material;
    },
    glow(name, color, intensity = 2.8) {
      return createColorMaterial(scene, name, color, {
        emissive: color,
        emissiveIntensity: intensity,
        metallic: 0.1,
        roughness: 0.3,
      });
    },
  };
}

const PI = Math.PI;

// ---------------------------------------------------------------------------
// Enemy models
// ---------------------------------------------------------------------------

function buildImp(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("impRoot", scene);
  const body = kit.node("impBody", root);
  const skin = mats.make("impSkin", "#8f2f1f", { roughness: 0.62, metallic: 0.08, selfLit: 0.09 });
  const skinDark = mats.make("impSkinDark", "#571a14", { roughness: 0.68, metallic: 0.06, selfLit: 0.07 });
  const armor = mats.make("impArmor", "#2c2826", { roughness: 0.42, metallic: 0.68, selfLit: 0.08 });
  const bone = mats.make("impBone", "#c9b28b", { roughness: 0.55, metallic: 0.1, selfLit: 0.07 });
  const eye = mats.glow("impEye", "#ff9a2e", 3.3);

  const makeLeg = (sign: number, parent: TransformNode): TransformNode => {
    const leg = kit.node(`impLeg${sign}`, parent, sign * 0.2, 0.94, 0);
    kit.sphere("impHip", leg, skinDark, 0, 0, 0, 0.24, 0.24, 0.24);
    kit.cyl("impThigh", leg, skin, 0, -0.26, 0, 0.5, 0.2, 0.16);
    kit.sphere("impKnee", leg, skinDark, 0, -0.52, 0.02, 0.19, 0.19, 0.2);
    kit.cyl("impShin", leg, skin, 0, -0.74, 0, 0.44, 0.15, 0.11);
    kit.box("impHoof", leg, armor, 0, -0.9, 0.08, 0.22, 0.12, 0.36);
    kit.cone("impToeClaw", leg, bone, 0, -0.9, 0.3, 0.16, 0.08, -PI / 2);
    return leg;
  };
  const legL = makeLeg(-1, body);
  const legR = makeLeg(1, body);

  kit.sphere("impPelvis", body, skinDark, 0, 1.04, 0, 0.46, 0.38, 0.4);
  kit.sphere("impTorso", body, skin, 0, 1.33, 0, 0.68, 0.76, 0.5);
  kit.box("impChestPlate", body, armor, 0, 1.44, 0.23, 0.48, 0.26, 0.12, -0.12);
  kit.box("impBelt", body, armor, 0, 1.04, 0.03, 0.5, 0.09, 0.44);
  for (let i = 0; i < 3; i++) {
    kit.cone("impSpine", body, bone, 0, 1.48 + i * 0.13, -0.25 + i * 0.015, 0.24 - i * 0.03, 0.1, -1.15);
  }
  kit.cyl("impTail", body, skinDark, 0, 1.0, -0.34, 0.58, 0.1, 0.16, -2.0);

  const head = kit.node("impHead", body, 0, 1.72, 0.06);
  kit.sphere("impSkull", head, skin, 0, 0, 0, 0.38, 0.4, 0.4);
  kit.box("impJaw", head, skinDark, 0, -0.14, 0.14, 0.26, 0.11, 0.22, 0.16);
  kit.box("impBrow", head, armor, 0, 0.1, 0.17, 0.3, 0.07, 0.1, -0.15);
  kit.sphere("impEyeL", head, eye, -0.11, 0.03, 0.19, 0.072, 0.05, 0.05);
  kit.sphere("impEyeR", head, eye, 0.11, 0.03, 0.19, 0.072, 0.05, 0.05);
  kit.cone("impHornL", head, bone, -0.2, 0.25, 0, 0.34, 0.13, -0.2, 0, 0.62);
  kit.cone("impHornR", head, bone, 0.2, 0.25, 0, 0.34, 0.13, -0.2, 0, -0.62);

  const makeArm = (sign: number): TransformNode => {
    const arm = kit.node(`impArm${sign}`, body, sign * 0.43, 1.54, 0.02);
    arm.rotation.x = -0.16;
    arm.rotation.z = sign * 0.12;
    kit.sphere("impShoulder", arm, skin, 0, 0, 0, 0.24, 0.24, 0.24);
    kit.cyl("impUpperArm", arm, skin, 0, -0.19, 0, 0.38, 0.16, 0.13);
    kit.sphere("impElbow", arm, skinDark, 0, -0.39, 0, 0.17, 0.17, 0.17);
    kit.cyl("impForearm", arm, skin, 0, -0.57, 0, 0.4, 0.14, 0.12);
    kit.box("impBracer", arm, armor, 0, -0.58, 0.02, 0.17, 0.16, 0.19);
    for (const offset of [-0.06, 0, 0.06]) {
      kit.cone("impClaw", arm, bone, offset, -0.84, 0.04, 0.2, 0.06, PI);
    }
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  return { root, body, head, armL, armR, legL, legR, jaw: null, tint: mats.tint, weakMeshes: {}, height: 2.05 };
}

function buildZombie(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("zombieRoot", scene);
  const body = kit.node("zombieBody", root);
  const armor = mats.make("zombieArmor", "#3d4a3e", { roughness: 0.55, metallic: 0.42, selfLit: 0.09 });
  const armorDark = mats.make("zombieArmorDark", "#202723", { roughness: 0.6, metallic: 0.45, selfLit: 0.07 });
  const cloth = mats.make("zombieCloth", "#2c2f2a", { roughness: 0.85, metallic: 0.02, selfLit: 0.06 });
  const skin = mats.make("zombieSkin", "#7d866f", { roughness: 0.72, metallic: 0.02, selfLit: 0.07 });
  const gun = mats.make("zombieGun", "#1b1f22", { roughness: 0.38, metallic: 0.78, selfLit: 0.09 });
  const visor = mats.make("zombieVisor", "#0d1216", { roughness: 0.2, metallic: 0.7, selfLit: 0.04 });
  const eye = mats.glow("zombieEye", "#ff7a2a", 3.2);
  const cell = mats.glow("zombieCell", "#7fffa8", 2.2);

  const makeLeg = (sign: number): TransformNode => {
    const leg = kit.node(`zombieLeg${sign}`, body, sign * 0.17, 0.9, 0);
    kit.sphere("zombieHip", leg, armorDark, 0, 0, 0, 0.24, 0.22, 0.24);
    kit.cyl("zombieThigh", leg, armor, 0, -0.24, 0, 0.44, 0.21, 0.17);
    kit.sphere("zombieKnee", leg, armorDark, 0, -0.47, 0.02, 0.2, 0.2, 0.21);
    kit.box("zombieShin", leg, armorDark, 0, -0.69, 0, 0.18, 0.4, 0.2);
    kit.box("zombieBoot", leg, armorDark, 0, -0.85, 0.07, 0.21, 0.13, 0.35);
    return leg;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  kit.box("zombieBelt", body, armorDark, 0, 0.92, 0, 0.44, 0.1, 0.3);
  kit.box("zombieAbdomen", body, cloth, 0, 1.08, 0, 0.4, 0.26, 0.27);
  kit.box("zombieChest", body, armor, 0, 1.32, 0, 0.52, 0.44, 0.34);
  kit.box("zombieChestPlate", body, armorDark, 0, 1.38, 0.2, 0.4, 0.25, 0.08, -0.06);
  kit.sphere("zombiePack", body, armorDark, 0, 1.34, -0.24, 0.4, 0.46, 0.24);
  kit.cyl("zombieTank", body, gun, -0.1, 1.42, -0.34, 0.3, 0.1, 0.1);
  kit.cyl("zombieTankGlow", body, cell, 0.1, 1.4, -0.37, 0.08, 0.03, 0.03);
  kit.sphere("zombieShoulderL", body, armorDark, -0.35, 1.5, 0, 0.28, 0.2, 0.3);
  kit.sphere("zombieShoulderR", body, armorDark, 0.35, 1.5, 0, 0.28, 0.2, 0.3);

  const head = kit.node("zombieHead", body, 0, 1.66, 0.02);
  kit.sphere("zombieHelmet", head, armor, 0, 0, 0, 0.32, 0.31, 0.34);
  kit.box("zombieVisor", head, visor, 0, 0.02, 0.23, 0.24, 0.1, 0.09, -0.08);
  kit.sphere("zombieEyeL", head, eye, -0.07, 0.025, 0.28, 0.055, 0.045, 0.035);
  kit.sphere("zombieEyeR", head, eye, 0.07, 0.025, 0.28, 0.055, 0.045, 0.035);
  kit.cyl("zombieMask", head, gun, 0, -0.11, 0.2, 0.17, 0.14, 0.11, PI / 2);
  kit.cyl("zombieMaskL", head, armorDark, -0.09, -0.13, 0.22, 0.14, 0.08, 0.08, PI / 2);
  kit.cyl("zombieMaskR", head, armorDark, 0.09, -0.13, 0.22, 0.14, 0.08, 0.08, PI / 2);

  const makeArm = (sign: number): TransformNode => {
    const arm = kit.node(`zombieArm${sign}`, body, sign * 0.37, 1.48, 0);
    arm.rotation.x = sign > 0 ? -1.12 : -0.22;
    arm.rotation.z = sign * 0.08;
    kit.sphere("zombieShoulder", arm, armor, 0, 0, 0, 0.24, 0.24, 0.26);
    kit.cyl("zombieUpperArm", arm, cloth, 0, -0.19, 0, 0.36, 0.17, 0.14);
    kit.sphere("zombieElbow", arm, armorDark, 0, -0.38, 0, 0.17, 0.17, 0.17);
    kit.cyl("zombieForearm", arm, armor, 0, -0.56, 0, 0.36, 0.16, 0.13);
    kit.sphere("zombieHand", arm, skin, 0, -0.77, 0, 0.15, 0.17, 0.15);
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // Rifle held along the raised right arm's local -Y axis.
  kit.box("zombieRifleBody", armR, gun, 0, -0.86, 0.02, 0.11, 0.34, 0.16);
  kit.box("zombieRifleStock", armR, armorDark, 0, -0.66, 0.02, 0.09, 0.2, 0.13);
  kit.cyl("zombieRifleBarrel", armR, gun, 0, -1.2, 0.02, 0.46, 0.05, 0.065);
  kit.box("zombieRifleCell", armR, cell, 0, -0.86, 0.105, 0.06, 0.12, 0.02);
  kit.box("zombieRifleGrip", armR, armorDark, 0, -0.73, 0.1, 0.05, 0.14, 0.08);

  return { root, body, head, armL, armR, legL, legR, jaw: null, tint: mats.tint, weakMeshes: {}, height: 1.95 };
}

function buildCacodemon(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("cacoRoot", scene);
  const body = kit.node("cacoBody", root);
  const flesh = mats.make("cacoFlesh", "#a13025", { roughness: 0.55, metallic: 0.04, selfLit: 0.1 });
  const fleshDark = mats.make("cacoFleshDark", "#5b1917", { roughness: 0.62, metallic: 0.04, selfLit: 0.08 });
  const spot = mats.make("cacoSpot", "#cc5a36", { roughness: 0.5, metallic: 0.04, selfLit: 0.1 });
  const bone = mats.make("cacoBone", "#d9c79f", { roughness: 0.5, metallic: 0.08, selfLit: 0.08 });
  const mouth = mats.make("cacoMouth", "#240607", { roughness: 0.8, metallic: 0.0, selfLit: 0.05 });
  const eyeWhite = mats.make("cacoEyeWhite", "#d5e6c6", { roughness: 0.25, metallic: 0.05, emissive: "#a9dc8f", emissiveIntensity: 0.6 });
  const iris = mats.glow("cacoIris", "#70ff4a", 3.0);
  const pupil = mats.make("cacoPupil", "#050805", { roughness: 0.2, metallic: 0.1, selfLit: 0.02 });

  kit.sphere("cacoBodyMain", body, flesh, 0, 1.36, 0, 1.82, 1.56, 1.8);
  for (const [x, y, z, d] of [
    [-0.62, 1.72, 0.35, 0.34],
    [0.58, 1.62, 0.42, 0.3],
    [-0.5, 1.2, 0.55, 0.26],
    [0.68, 1.2, 0.3, 0.28],
    [-0.25, 1.9, -0.3, 0.32],
    [0.35, 1.45, -0.65, 0.36],
  ]) {
    kit.sphere("cacoWart", body, spot, x, y, z, d, d, d);
  }
  // Back spines.
  for (const [x, y, z, rz] of [
    [-0.55, 1.85, -0.45, 0.5],
    [0, 2.02, -0.5, 0],
    [0.55, 1.85, -0.45, -0.5],
    [-0.8, 1.35, -0.35, 0.9],
    [0.8, 1.35, -0.35, -0.9],
  ]) {
    kit.cone("cacoSpine", body, bone, x, y, z, 0.42, 0.18, -0.45, 0, rz);
  }

  // Mouth cavity and upper fangs.
  kit.sphere("cacoMouthCavity", body, mouth, 0, 1.08, 0.62, 1.05, 0.6, 0.62);
  for (let i = -4; i <= 4; i++) {
    const x = i * 0.105;
    const z = 0.86 - Math.abs(i) * 55 * 0.0014;
    kit.cone("cacoUpperFang", body, bone, x, 1.26 - Math.abs(i) * 0.008, z, 0.24, 0.085, PI);
  }

  // Giant central eye.
  kit.sphere("cacoEyeWhite", body, eyeWhite, 0, 1.44, 0.72, 0.6, 0.6, 0.52);
  kit.sphere("cacoIris", body, iris, 0, 1.44, 0.92, 0.32, 0.32, 0.16);
  kit.sphere("cacoPupil", body, pupil, 0, 1.44, 1.0, 0.13, 0.2, 0.06);
  kit.box("cacoBrow", body, fleshDark, 0, 1.77, 0.72, 0.78, 0.15, 0.24, -0.3);

  // Horns.
  kit.cone("cacoHornL", body, bone, -0.68, 1.96, 0.06, 0.56, 0.28, -0.18, 0, 0.6);
  kit.cone("cacoHornR", body, bone, 0.68, 1.96, 0.06, 0.56, 0.28, -0.18, 0, -0.6);

  // Arms / side tentacles.
  const makeArm = (sign: number): TransformNode => {
    const arm = kit.node(`cacoArm${sign}`, body, sign * 0.85, 1.2, 0.05);
    arm.rotation.z = sign * 0.72;
    arm.rotation.x = -0.2;
    kit.sphere("cacoArmRoot", arm, fleshDark, 0, 0, 0, 0.34, 0.34, 0.34);
    kit.cyl("cacoArmSeg1", arm, fleshDark, 0, -0.2, 0, 0.42, 0.24, 0.19);
    kit.sphere("cacoArmJoint", arm, flesh, 0, -0.42, 0, 0.2, 0.2, 0.2);
    kit.cyl("cacoArmSeg2", arm, fleshDark, 0, -0.58, 0, 0.34, 0.18, 0.13);
    for (const offset of [-0.05, 0, 0.05]) {
      kit.cone("cacoClaw", arm, bone, offset, -0.8, 0.03, 0.2, 0.07, PI);
    }
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  // Jaw with lower fangs.
  const jaw = kit.node("cacoJaw", body, 0, 1.03, 0.46);
  kit.sphere("cacoJawMass", jaw, fleshDark, 0, -0.12, 0.18, 1.0, 0.32, 0.74);
  for (let i = -4; i <= 4; i++) {
    kit.cone("cacoLowerFang", jaw, bone, i * 0.1, 0.01, 0.42 - Math.abs(i) * 0.02, 0.2, 0.075);
  }

  return { root, body, head: null, armL, armR, legL: null, legR: null, jaw, tint: mats.tint, weakMeshes: {}, height: 2.0 };
}

function buildHellKnight(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("hkRoot", scene);
  const body = kit.node("hkBody", root);
  const skin = mats.make("hkSkin", "#60392a", { roughness: 0.68, metallic: 0.06, selfLit: 0.08 });
  const skinDark = mats.make("hkSkinDark", "#35201a", { roughness: 0.72, metallic: 0.05, selfLit: 0.06 });
  const armor = mats.make("hkArmor", "#2b2d32", { roughness: 0.4, metallic: 0.74, selfLit: 0.08 });
  const bronze = mats.make("hkBronze", "#8c5a2a", { roughness: 0.38, metallic: 0.8, selfLit: 0.09 });
  const bone = mats.make("hkBone", "#d2bc96", { roughness: 0.52, metallic: 0.1, selfLit: 0.07 });
  const eye = mats.glow("hkEye", "#ff8426", 3.3);

  const makeLeg = (sign: number): TransformNode => {
    const leg = kit.node(`hkLeg${sign}`, body, sign * 0.3, 1.18, 0);
    kit.sphere("hkHip", leg, skinDark, 0, 0, 0, 0.38, 0.36, 0.38);
    kit.cyl("hkThigh", leg, skin, 0, -0.3, 0, 0.58, 0.36, 0.29);
    kit.sphere("hkKnee", leg, armor, 0, -0.6, 0.04, 0.3, 0.3, 0.32);
    kit.cyl("hkShin", leg, armor, 0, -0.86, 0, 0.5, 0.29, 0.23);
    kit.box("hkThighPlate", leg, armor, 0, -0.3, 0.16, 0.32, 0.36, 0.1, -0.08);
    kit.box("hkHoof", leg, armor, 0, -1.1, 0.09, 0.36, 0.2, 0.5);
    kit.cone("hkHoofClaw", leg, bone, 0, -1.1, 0.38, 0.2, 0.14, -PI / 2);
    return leg;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  kit.sphere("hkPelvis", body, armor, 0, 1.14, 0, 0.72, 0.46, 0.52);
  kit.box("hkLoin", body, skinDark, 0, 0.96, 0.2, 0.26, 0.44, 0.12);
  kit.sphere("hkTorso", body, skin, 0, 1.64, 0, 0.98, 0.92, 0.7);
  kit.box("hkChestPlate", body, armor, 0, 1.76, 0.3, 0.84, 0.48, 0.2, -0.1);
  kit.box("hkChestTrim", body, bronze, 0, 1.93, 0.38, 0.6, 0.08, 0.08, -0.1);
  kit.box("hkAbsPlate", body, armor, 0, 1.42, 0.3, 0.5, 0.18, 0.1);
  kit.sphere("hkBackPlate", body, armor, 0, 1.68, -0.28, 0.78, 0.7, 0.3);
  kit.sphere("hkChestCore", body, eye, 0, 1.72, 0.41, 0.11, 0.11, 0.05);

  for (const sign of [-1, 1]) {
    kit.sphere("hkShoulderPad", body, armor, sign * 0.62, 1.98, 0, 0.58, 0.4, 0.6);
    kit.box("hkShoulderTrim", body, bronze, sign * 0.62, 2.16, 0.02, 0.34, 0.06, 0.46);
    kit.cone("hkShoulderSpike", body, bone, sign * 0.74, 2.28, 0, 0.38, 0.16, -0.15, 0, sign * -0.55);
    kit.cone("hkShoulderSpike2", body, bone, sign * 0.58, 2.26, -0.16, 0.3, 0.22, -0.45, 0, sign * -0.3);
  }

  const head = kit.node("hkHead", body, 0, 2.22, 0.08);
  kit.sphere("hkSkull", head, skin, 0, 0, 0, 0.44, 0.45, 0.47);
  kit.box("hkBrow", head, bronze, 0, 0.11, 0.2, 0.43, 0.12, 0.16, -0.12);
  kit.box("hkJaw", head, skinDark, 0, -0.16, 0.16, 0.3, 0.14, 0.25, 0.14);
  kit.sphere("hkEyeL", head, eye, -0.13, 0.03, 0.23, 0.08, 0.058, 0.05);
  kit.sphere("hkEyeR", head, eye, 0.13, 0.03, 0.23, 0.08, 0.058, 0.05);
  kit.cone("hkTeethL", head, bone, -0.08, -0.1, 0.29, 0.12, 0.045);
  kit.cone("hkTeethR", head, bone, 0.08, -0.1, 0.29, 0.12, 0.045);
  // Curved horns made of two segments per side.
  for (const sign of [-1, 1]) {
    kit.cyl("hkHornBase", head, bone, sign * 0.25, 0.28, -0.01, 0.32, 0.13, 0.18, -0.25, 0, sign * -0.62);
    kit.cone("hkHornTip", head, bone, sign * 0.48, 0.45, -0.08, 0.44, 0.13, -0.32, 0, sign * -1.0);
  }

  const makeArm = (sign: number): TransformNode => {
    const arm = kit.node(`hkArm${sign}`, body, sign * 0.68, 1.92, 0);
    arm.rotation.x = -0.2;
    arm.rotation.z = sign * 0.15;
    kit.sphere("hkShoulder", arm, skin, 0, 0, 0, 0.36, 0.36, 0.36);
    kit.cyl("hkUpperArm", arm, skin, 0, -0.27, 0, 0.52, 0.3, 0.26);
    kit.sphere("hkElbow", arm, armor, 0, -0.55, 0, 0.26, 0.26, 0.26);
    kit.cyl("hkForearm", arm, armor, 0, -0.82, 0, 0.5, 0.33, 0.38);
    kit.box("hkGauntlet", arm, armor, 0, -1.12, 0, 0.4, 0.34, 0.44);
    kit.box("hkGauntletTrim", arm, bronze, 0, -1.02, 0.02, 0.42, 0.07, 0.46);
    kit.sphere("hkFist", arm, skinDark, 0, -1.35, 0.02, 0.37, 0.36, 0.38);
    for (const offset of [-0.11, 0, 0.11]) {
      kit.cone("hkKnuckleSpike", arm, bone, offset, -1.5, 0.13, 0.2, 0.075, PI);
    }
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  return { root, body, head, armL, armR, legL, legR, jaw: null, tint: mats.tint, weakMeshes: {}, height: 2.7 };
}

function buildMancubus(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("mancubusRoot", scene);
  const body = kit.node("mancubusBody", root);
  const skin = mats.make("mancubusSkin", "#8b5e4a", { roughness: 0.68, metallic: 0.04, selfLit: 0.09 });
  const bellyMat = mats.make("mancubusBelly", "#a57b5f", { roughness: 0.6, metallic: 0.03, selfLit: 0.1 });
  const skinDark = mats.make("mancubusSkinDark", "#573831", { roughness: 0.72, metallic: 0.04, selfLit: 0.07 });
  const armor = mats.make("mancubusArmor", "#2a2c30", { roughness: 0.45, metallic: 0.7, selfLit: 0.08 });
  const armorLight = mats.make("mancubusArmorLight", "#4a5055", { roughness: 0.42, metallic: 0.72, selfLit: 0.09 });
  const rust = mats.make("mancubusRust", "#7d3a1c", { roughness: 0.62, metallic: 0.45, selfLit: 0.08 });
  const hazard = mats.make("mancubusHazard", "#d9902a", { roughness: 0.5, metallic: 0.4, selfLit: 0.12 });
  const pipe = mats.make("mancubusPipe", "#545a60", { roughness: 0.36, metallic: 0.8, selfLit: 0.09 });
  const eye = mats.glow("mancubusEye", "#ff9a3a", 3.3);
  const cannonGlow = createColorMaterial(scene, "mancubusCannonCore", "#ff8a2a", {
    emissive: "#ff8a2a",
    emissiveIntensity: 2.8,
    metallic: 0.2,
    roughness: 0.3,
  });

  const makeLeg = (sign: number): TransformNode => {
    const leg = kit.node(`mancubusLeg${sign}`, body, sign * 0.42, 0.68, 0);
    kit.sphere("mancubusHip", leg, skinDark, 0, 0, 0, 0.42, 0.38, 0.42);
    kit.cyl("mancubusThigh", leg, skin, 0, -0.16, 0, 0.34, 0.4, 0.36);
    kit.cyl("mancubusShin", leg, armor, 0, -0.42, 0, 0.3, 0.36, 0.32);
    kit.box("mancubusBoot", leg, armor, 0, -0.57, 0.1, 0.42, 0.22, 0.58);
    return leg;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  kit.sphere("mancubusPelvis", body, skinDark, 0, 0.74, 0, 0.95, 0.52, 0.75);
  kit.sphere("mancubusBelly", body, bellyMat, 0, 1.25, 0.06, 1.72, 1.36, 1.46);
  kit.sphere("mancubusChest", body, skin, 0, 1.86, 0, 1.15, 0.74, 0.85);
  // Armor harness and side plates.
  kit.box("mancubusCollar", body, armor, 0, 2.0, 0.3, 0.86, 0.26, 0.34, -0.2);
  kit.box("mancubusChestTrim", body, hazard, 0, 1.92, 0.49, 0.44, 0.07, 0.06, -0.2);
  kit.box("mancubusBellyPlate", body, armor, 0, 0.82, 0.66, 0.74, 0.24, 0.12, 0.25);
  for (const sign of [-1, 1]) {
    kit.box("mancubusSidePlate", body, armorLight, sign * 0.77, 1.32, 0.04, 0.18, 0.56, 0.82, 0, 0, sign * -0.14);
    kit.cyl("mancubusPipe", body, pipe, sign * 0.58, 1.86, -0.3, 0.72, 0.12, 0.12, 0.2, 0, sign * 0.32);
    kit.torus("mancubusPipeRing", body, rust, sign * 0.58, 1.72, -0.32, 0.2, 0.05, 0.2);
  }
  kit.box("mancubusBackPack", body, armor, 0, 1.62, -0.55, 0.95, 0.8, 0.34);
  kit.cyl("mancubusBackTankL", body, rust, -0.3, 1.86, -0.74, 0.5, 0.2, 0.2);
  kit.cyl("mancubusBackTankR", body, rust, 0.3, 1.86, -0.74, 0.5, 0.2, 0.2);

  const head = kit.node("mancubusHead", body, 0, 2.22, 0.32);
  kit.sphere("mancubusSkull", head, skin, 0, 0, 0, 0.32, 0.3, 0.32);
  kit.box("mancubusBrow", head, armor, 0, 0.08, 0.12, 0.32, 0.08, 0.14, -0.1);
  kit.sphere("mancubusEyeL", head, eye, -0.085, 0.03, 0.16, 0.06, 0.045, 0.04);
  kit.sphere("mancubusEyeR", head, eye, 0.085, 0.03, 0.16, 0.06, 0.045, 0.04);
  kit.cyl("mancubusRebreather", head, armorLight, 0, -0.1, 0.2, 0.2, 0.16, 0.13, PI / 2);
  kit.cyl("mancubusFilterL", head, rust, -0.11, -0.13, 0.22, 0.14, 0.085, 0.085, PI / 2);
  kit.cyl("mancubusFilterR", head, rust, 0.11, -0.13, 0.22, 0.14, 0.085, 0.085, PI / 2);

  const weakMeshes: Record<string, Mesh[]> = {};
  const makeCannonArm = (sign: number, key: string): TransformNode => {
    const arm = kit.node(`mancubusArm${sign}`, body, sign * 1.02, 1.68, 0.05);
    arm.rotation.x = -1.3;
    arm.rotation.z = sign * 0.08;
    kit.sphere("mancubusShoulder", arm, armor, 0, 0, 0, 0.58, 0.58, 0.58);
    kit.cyl("mancubusUpperArm", arm, armor, 0, -0.24, 0, 0.38, 0.48, 0.42);
    kit.cyl("mancubusCannon", arm, pipe, 0, -0.82, 0, 0.95, 0.44, 0.38);
    kit.cyl("mancubusCannonBand", arm, hazard, 0, -1.05, 0, 0.12, 0.47, 0.47);
    kit.torus("mancubusMuzzleRing", arm, armor, 0, -1.3, 0, 0.46, 0.08);
    kit.cyl("mancubusMuzzleHole", arm, skinDark, 0, -1.31, 0, 0.05, 0.26, 0.26);
    const core = kit.sphere("mancubusCannonCore", arm, cannonGlow, 0, -0.62, 0, 0.36, 0.36, 0.36);
    const ring = kit.torus("mancubusCannonCoreRing", arm, cannonGlow, 0, -0.62, 0, 0.42, 0.065);
    const side = kit.box("mancubusCannonVent", arm, cannonGlow, sign * 0.21, -0.62, 0, 0.04, 0.2, 0.2);
    weakMeshes[key] = [core, ring, side];
    return arm;
  };
  const armL = makeCannonArm(-1, "cannonL");
  const armR = makeCannonArm(1, "cannonR");

  return { root, body, head, armL, armR, legL, legR, jaw: null, tint: mats.tint, weakMeshes, height: 2.5 };
}

function buildTyrant(scene: Scene, kit: ModelKit, mats: MaterialBag): EnemyModel {
  const root = new TransformNode("tyrantRoot", scene);
  const body = kit.node("tyrantBody", root);
  const armor = mats.make("tyrantArmor", "#1e1c24", { roughness: 0.34, metallic: 0.78, selfLit: 0.08 });
  const armorLight = mats.make("tyrantArmorLight", "#3b3845", { roughness: 0.36, metallic: 0.74, selfLit: 0.09 });
  const gold = mats.make("tyrantGold", "#c7903c", { roughness: 0.32, metallic: 0.85, selfLit: 0.1 });
  const skin = mats.make("tyrantSkin", "#5c1d17", { roughness: 0.66, metallic: 0.06, selfLit: 0.09 });
  const skinDark = mats.make("tyrantSkinDark", "#32100d", { roughness: 0.7, metallic: 0.05, selfLit: 0.07 });
  const cloth = mats.make("tyrantCloth", "#451018", { roughness: 0.9, metallic: 0.02, selfLit: 0.06 });
  const bone = mats.make("tyrantBone", "#d8c19a", { roughness: 0.5, metallic: 0.1, selfLit: 0.08 });
  const molten = mats.glow("tyrantMolten", "#ff3b1f", 3.4);
  const eye = mats.glow("tyrantEye", "#ff5a1f", 3.6);

  const makeLeg = (sign: number): TransformNode => {
    const leg = kit.node(`tyrantLeg${sign}`, body, sign * 0.56, 2.05, 0);
    kit.sphere("tyrantHip", leg, armor, 0, 0, 0, 0.78, 0.72, 0.78);
    kit.cyl("tyrantThigh", leg, skin, 0, -0.5, 0, 0.98, 0.68, 0.56);
    kit.box("tyrantThighPlate", leg, armor, 0, -0.48, 0.3, 0.62, 0.62, 0.2, -0.08);
    kit.box("tyrantThighTrim", leg, gold, 0, -0.24, 0.4, 0.5, 0.1, 0.08, -0.08);
    kit.sphere("tyrantKnee", leg, armorLight, 0, -1.02, 0.08, 0.54, 0.52, 0.58);
    kit.cone("tyrantKneeSpike", leg, bone, 0, -1.02, 0.4, 0.4, 0.2, PI / 2);
    kit.cyl("tyrantShin", leg, armor, 0, -1.48, 0, 0.82, 0.54, 0.44);
    kit.box("tyrantHoof", leg, armor, 0, -1.9, 0.14, 0.6, 0.34, 0.86);
    for (const offset of [-0.18, 0.18]) {
      kit.cone("tyrantHoofClaw", leg, bone, offset, -1.92, 0.6, 0.32, 0.2, -PI / 2);
    }
    return leg;
  };
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  kit.sphere("tyrantPelvis", body, armor, 0, 2.02, 0, 1.42, 0.84, 0.95);
  kit.box("tyrantBelt", body, gold, 0, 2.24, 0.02, 1.16, 0.14, 0.98);
  kit.box("tyrantLoin", body, cloth, 0, 1.66, 0.46, 0.62, 0.95, 0.1, 0.08);
  kit.box("tyrantLoinTrim", body, gold, 0, 1.25, 0.52, 0.68, 0.09, 0.07, 0.08);
  kit.sphere("tyrantTorso", body, skin, 0, 2.95, 0, 1.95, 1.65, 1.3);
  kit.box("tyrantChestPlate", body, armor, 0, 3.12, 0.48, 1.6, 0.84, 0.36, -0.12);
  kit.box("tyrantChestPlateL", body, armorLight, -0.63, 3.2, 0.55, 0.42, 0.56, 0.3, -0.1, 0, 0.12);
  kit.box("tyrantChestPlateR", body, armorLight, 0.63, 3.2, 0.55, 0.42, 0.56, 0.3, -0.1, 0, -0.12);
  kit.box("tyrantChestTrim", body, gold, 0, 3.46, 0.64, 1.3, 0.1, 0.1, -0.12);
  // Glowing chest sigil and magma fissures.
  kit.torus("tyrantSigilRing", body, molten, 0, 3.08, 0.72, 0.42, 0.08, PI / 2);
  kit.sphere("tyrantSigilCore", body, molten, 0, 3.08, 0.74, 0.18, 0.18, 0.08);
  kit.box("tyrantFissureA", body, molten, -0.34, 2.9, 0.69, 0.06, 0.42, 0.04, 0, 0, -0.5);
  kit.box("tyrantFissureB", body, molten, 0.38, 2.84, 0.69, 0.055, 0.34, 0.04, 0, 0, 0.62);
  kit.box("tyrantFissureC", body, molten, 0.1, 3.32, 0.71, 0.05, 0.24, 0.04, 0, 0, 0.25);
  kit.sphere("tyrantBackPlate", body, armor, 0, 3.0, -0.46, 1.45, 1.25, 0.5);
  for (let i = 0; i < 5; i++) {
    kit.cone("tyrantSpineSpike", body, bone, 0, 2.72 + i * 0.26, -0.78, 0.44 - i * 0.04, 0.2, -1.4);
  }

  // Massive pauldrons.
  for (const sign of [-1, 1]) {
    kit.sphere("tyrantPauldron", body, armor, sign * 1.06, 3.48, 0, 1.02, 0.74, 1.06);
    kit.box("tyrantPauldronTrim", body, gold, sign * 1.06, 3.8, 0.02, 0.5, 0.1, 0.8);
    kit.cone("tyrantPauldronSpikeA", body, bone, sign * 1.22, 3.92, 0.18, 0.55, 0.22, -0.2, 0, sign * -0.5);
    kit.cone("tyrantPauldronSpikeB", body, bone, sign * 1.05, 3.96, -0.2, 0.44, 0.18, -0.5, 0, sign * -0.25);
    kit.cone("tyrantPauldronSpikeC", body, bone, sign * 1.3, 3.8, -0.05, 0.4, 0.16, 0, 0, sign * -0.8);
  }

  const head = kit.node("tyrantHead", body, 0, 3.78, 0.35);
  kit.sphere("tyrantSkull", head, skin, 0, 0, 0, 0.8, 0.84, 0.86);
  kit.box("tyrantBrow", head, armor, 0, 0.23, 0.34, 0.84, 0.22, 0.32, -0.1);
  kit.box("tyrantBrowTrim", head, gold, 0, 0.35, 0.36, 0.56, 0.07, 0.22, -0.1);
  kit.box("tyrantJaw", head, skinDark, 0, -0.32, 0.28, 0.58, 0.27, 0.5, 0.12);
  kit.sphere("tyrantEyeL", head, eye, -0.26, 0.06, 0.42, 0.15, 0.09, 0.08);
  kit.sphere("tyrantEyeR", head, eye, 0.26, 0.06, 0.42, 0.15, 0.09, 0.08);
  for (const offset of [-0.18, -0.06, 0.06, 0.18]) {
    kit.cone("tyrantFang", head, bone, offset, -0.19, 0.53, 0.22, 0.08, PI);
  }
  // Great horns and crown.
  for (const sign of [-1, 1]) {
    kit.cyl("tyrantHornBase", head, bone, sign * 0.44, 0.44, 0, 0.56, 0.24, 0.32, -0.2, 0, sign * -0.55);
    kit.cyl("tyrantHornMid", head, bone, sign * 0.78, 0.76, -0.1, 0.52, 0.18, 0.24, -0.32, 0, sign * -0.95);
    kit.cone("tyrantHornTip", head, bone, sign * 0.95, 0.98, -0.22, 0.58, 0.18, -0.3, 0, sign * -0.55);
  }
  for (const [offset, height] of [
    [-0.2, 0.34],
    [0, 0.46],
    [0.2, 0.34],
  ]) {
    kit.cone("tyrantCrownSpike", head, gold, offset, 0.52, -0.05, height, 0.12, -0.15);
  }

  const makeArm = (sign: number): TransformNode => {
    const arm = kit.node(`tyrantArm${sign}`, body, sign * 1.06, 3.42, 0);
    arm.rotation.x = -0.25;
    arm.rotation.z = sign * 0.18;
    kit.sphere("tyrantShoulder", arm, skin, 0, 0, 0, 0.64, 0.64, 0.64);
    kit.cyl("tyrantUpperArm", arm, skin, 0, -0.5, 0, 0.98, 0.6, 0.52);
    kit.box("tyrantUpperPlate", arm, armor, 0, -0.48, 0.26, 0.58, 0.62, 0.18, -0.04);
    kit.sphere("tyrantElbow", arm, armor, 0, -1.02, 0.02, 0.56, 0.55, 0.58);
    kit.cyl("tyrantForearm", arm, armor, 0, -1.46, 0, 0.9, 0.62, 0.7);
    kit.box("tyrantForearmFissure", arm, molten, 0, -1.46, 0.35, 0.08, 0.5, 0.04, 0, 0, 0.25);
    kit.torus("tyrantWristRing", arm, gold, 0, -1.92, 0, 0.72, 0.09);
    kit.sphere("tyrantFist", arm, skinDark, 0, -2.3, 0.04, 0.74, 0.72, 0.78);
    for (const offset of [-0.22, 0, 0.22]) {
      kit.cone("tyrantKnuckleSpike", arm, bone, offset, -2.32, 0.4, 0.3, 0.11, PI / 2);
    }
    return arm;
  };
  const armL = makeArm(-1);
  const armR = makeArm(1);

  return { root, body, head, armL, armR, legL, legR, jaw: null, tint: mats.tint, weakMeshes: {}, height: 4.7 };
}

export function createEnemyModel(scene: Scene, def: EnemyDef): EnemyModel {
  const assetId = getActiveSkin().models?.enemies?.[def.id];
  if (assetId) {
    const imported = createEnemyAssetModel(scene, def, assetId);
    if (imported) return imported;
  }
  const kit = new ModelKit(scene);
  const mats = createMaterialBag(scene);
  switch (def.id) {
    case "imp":
      return buildImp(scene, kit, mats);
    case "zombie":
      return buildZombie(scene, kit, mats);
    case "cacodemon":
      return buildCacodemon(scene, kit, mats);
    case "hellKnight":
      return buildHellKnight(scene, kit, mats);
    case "mancubus":
      return buildMancubus(scene, kit, mats);
    case "tyrant":
      return buildTyrant(scene, kit, mats);
  }
}

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

export function createItemModel(scene: Scene, def: ItemDef): TransformNode {
  const kit = new ModelKit(scene);
  const root = new TransformNode(`item_${def.id}`, scene);
  const metal = createColorMaterial(scene, `itemMetal_${def.id}`, "#3a4046", {
    metallic: 0.72,
    roughness: 0.4,
    selfLit: 0.07,
  });
  const dark = createColorMaterial(scene, `itemDark_${def.id}`, "#1a1d20", {
    metallic: 0.55,
    roughness: 0.5,
    selfLit: 0.045,
  });
  const glow = createColorMaterial(scene, `itemGlow_${def.id}`, def.color, {
    emissive: def.color,
    emissiveIntensity: 0.72,
    metallic: 0.2,
    roughness: 0.3,
  });
  const accent = createColorMaterial(scene, `itemAccent_${def.id}`, "#f2a51f", {
    roughness: 0.5,
    metallic: 0.4,
    selfLit: 0.09,
  });

  switch (def.model) {
    case "healthSmall":
      kit.box("medCrossA", root, glow, 0, 0, 0, 0.34, 0.12, 0.14);
      kit.box("medCrossB", root, glow, 0, 0, 0, 0.12, 0.34, 0.14);
      kit.sphere("medCore", root, glow, 0, 0, 0, 0.2, 0.2, 0.2);
      kit.torus("medRing", root, metal, 0, 0, 0, 0.46, 0.035, PI / 2);
      break;
    case "healthLarge":
      kit.box("medCrossA", root, glow, 0, 0.04, 0, 0.48, 0.16, 0.2);
      kit.box("medCrossB", root, glow, 0, 0.04, 0, 0.16, 0.48, 0.2);
      kit.cyl("medCanister", root, metal, 0, -0.08, 0, 0.26, 0.4, 0.4);
      kit.torus("medCanisterRing", root, glow, 0, 0, 0, 0.46, 0.055);
      kit.box("medLatch", root, accent, 0, 0.16, 0.14, 0.14, 0.08, 0.08);
      break;
    case "armorShard":
      kit.cyl("armorDiamond", root, glow, 0, 0, 0, 0.34, 0.02, 0.26, 0, 0, 0, 4);
      kit.cyl("armorDiamondDown", root, glow, 0, -0.17, 0, 0.2, 0.26, 0.001, 0, 0, 0, 4);
      break;
    case "armorVest":
      kit.box("armorVestBody", root, metal, 0, 0, 0, 0.46, 0.42, 0.16);
      kit.box("armorVestPlate", root, glow, 0, 0.02, 0.1, 0.3, 0.28, 0.06);
      kit.box("armorVestStrapL", root, dark, -0.2, 0.18, 0, 0.08, 0.12, 0.2);
      kit.box("armorVestStrapR", root, dark, 0.2, 0.18, 0, 0.08, 0.12, 0.2);
      break;
    case "ammoCache":
      kit.box("ammoCacheBox", root, metal, 0, 0, 0, 0.56, 0.34, 0.38);
      kit.box("ammoCacheLid", root, dark, 0, 0.19, 0, 0.58, 0.06, 0.4);
      kit.box("ammoCacheLatchA", root, glow, -0.16, 0.02, 0.2, 0.1, 0.14, 0.04);
      kit.box("ammoCacheLatchB", root, glow, 0.16, 0.02, 0.2, 0.1, 0.14, 0.04);
      kit.box("ammoCacheStripe", root, accent, 0, -0.06, 0.2, 0.5, 0.05, 0.02);
      break;
    case "ammoShells":
      kit.box("shellBox", root, createColorMaterial(scene, "itemShellBox", "#7a2a1d", { roughness: 0.6, selfLit: 0.14 }), 0, -0.04, 0, 0.5, 0.26, 0.34);
      for (const x of [-0.15, 0, 0.15]) {
        kit.cyl("shell", root, accent, x, 0.15, 0, 0.16, 0.11, 0.11);
      }
      break;
    case "ammoBullets":
      kit.box("bulletBox", root, createColorMaterial(scene, "itemBulletBox", "#4a5140", { roughness: 0.6, selfLit: 0.14 }), 0, -0.04, 0, 0.52, 0.26, 0.34);
      for (const x of [-0.16, -0.05, 0.06, 0.17]) {
        kit.cyl("bullet", root, metal, x, 0.14, 0, 0.14, 0.06, 0.07);
        kit.cone("bulletTip", root, accent, x, 0.25, 0, 0.1, 0.06);
      }
      break;
    case "ammoCells":
      kit.cyl("cellCanister", root, metal, 0, 0, 0, 0.46, 0.3, 0.3);
      kit.torus("cellRingTop", root, glow, 0, 0.14, 0, 0.34, 0.06);
      kit.torus("cellRingBottom", root, glow, 0, -0.14, 0, 0.34, 0.06);
      kit.cyl("cellCore", root, glow, 0, 0.24, 0, 0.1, 0.16, 0.2);
      break;
    case "ammoRockets":
      kit.box("rocketCase", root, createColorMaterial(scene, "itemRocketCase", "#3f4635", { roughness: 0.6, selfLit: 0.14 }), 0, -0.04, 0, 0.62, 0.24, 0.36);
      for (const x of [-0.18, 0, 0.18]) {
        kit.cyl("rocketBody", root, metal, x, 0.12, 0, 0.36, 0.1, 0.1, 0, 0, PI / 2);
        kit.cone("rocketTip", root, accent, x, 0.12, 0.26, 0.18, 0.1, PI / 2);
      }
      break;
    case "fuelCan":
      kit.box("fuelBody", root, createColorMaterial(scene, "itemFuelBody", "#7d8f2f", { roughness: 0.55, metallic: 0.3, selfLit: 0.16 }), 0, 0, 0, 0.34, 0.46, 0.26);
      kit.box("fuelStripe", root, glow, 0, 0.02, 0.14, 0.24, 0.12, 0.03);
      kit.cyl("fuelCap", root, dark, 0.1, 0.27, 0, 0.1, 0.09, 0.09);
      kit.box("fuelHandle", root, dark, 0, 0.28, 0, 0.24, 0.07, 0.09);
      kit.torus("fuelRing", root, glow, 0, 0, 0, 0.58, 0.03, PI / 2);
      break;
    case "token":
      kit.cyl("tokenCoin", root, glow, 0, 0, 0, 0.08, 0.34, 0.34, PI / 2, 0, 0, 6);
      kit.torus("tokenRing", root, accent, 0, 0, 0, 0.46, 0.045, PI / 2);
      kit.cyl("tokenCore", root, dark, 0, 0, 0, 0.1, 0.16, 0.16, PI / 2, 0, 0, 6);
      break;
  }
  return root;
}

// ---------------------------------------------------------------------------
// VEGA terminal NPC
// ---------------------------------------------------------------------------

export function createVegaModel(scene: Scene): VegaModel {
  const kit = new ModelKit(scene);
  const root = new TransformNode("vegaRoot", scene);
  const metal = createColorMaterial(scene, "vegaMetal", "#2c3238", { metallic: 0.78, roughness: 0.36, selfLit: 0.1 });
  const dark = createColorMaterial(scene, "vegaDark", "#14181c", { metallic: 0.6, roughness: 0.5, selfLit: 0.08 });
  const glow = createColorMaterial(scene, "vegaGlow", "#59d8ff", { emissive: "#3fc8ff", emissiveIntensity: 0.8, metallic: 0.1, roughness: 0.3 });
  const soft = createColorMaterial(scene, "vegaSoft", "#59d8ff", { emissive: "#2ea8ff", emissiveIntensity: 0.14, alpha: 0.28, metallic: 0, roughness: 0.2 });

  kit.cyl("vegaBase", root, metal, 0, 0.12, 0, 0.24, 0.9, 1.1);
  kit.cyl("vegaBaseGlow", root, glow, 0, 0.25, 0, 0.04, 0.94, 0.94);
  kit.cyl("vegaColumn", root, dark, 0, 0.75, 0, 0.9, 0.26, 0.42);
  kit.cyl("vegaEmitter", root, metal, 0, 1.3, 0, 0.24, 0.5, 0.32);
  kit.torus("vegaEmitterRing", root, glow, 0, 1.32, 0, 0.42, 0.05);

  const ringOuter = kit.node("vegaRingOuter", root, 0, 1.95, 0);
  kit.torus("vegaRingOuterMesh", ringOuter, glow, 0, 0, 0, 0.95, 0.04, PI / 2);
  const ringInner = kit.node("vegaRingInner", root, 0, 1.95, 0);
  kit.torus("vegaRingInnerMesh", ringInner, glow, 0, 0, 0, 0.66, 0.028, PI / 2);
  const holo = kit.node("vegaHolo", root, 0, 1.95, 0);
  kit.sphere("vegaHoloSphere", holo, soft, 0, 0, 0, 0.62, 0.7, 0.62);
  kit.sphere("vegaCore", holo, glow, 0, 0, 0, 0.2, 0.2, 0.2);
  kit.box("vegaGlyphA", holo, glow, 0, 0, 0.3, 0.05, 0.26, 0.02);
  kit.box("vegaGlyphB", holo, glow, 0, 0.06, 0.31, 0.18, 0.05, 0.02);
  kit.box("vegaGlyphC", holo, glow, 0, -0.08, 0.31, 0.1, 0.04, 0.02);
  kit.cyl("vegaBeam", root, soft, 0, 1.95, 0, 1.55, 0.32, 0.56, 0, 0, 0, 16).material = soft;

  return { root, ringOuter, ringInner, holo, core: holo.getChildMeshes()[1] as Mesh };
}

// ---------------------------------------------------------------------------
// Gore Nest objective
// ---------------------------------------------------------------------------

export function createGoreNestModel(scene: Scene): GoreNestModel {
  const kit = new ModelKit(scene);
  const root = new TransformNode("goreNestRoot", scene);
  const flesh = createColorMaterial(scene, "nestFlesh", "#7a2430", { roughness: 0.58, metallic: 0.02, selfLit: 0.12 });
  const fleshDark = createColorMaterial(scene, "nestFleshDark", "#3e121a", { roughness: 0.66, metallic: 0.02, selfLit: 0.08 });
  const vein = createColorMaterial(scene, "nestVein", "#d84a5a", { emissive: "#ff4d5e", emissiveIntensity: 0.7, roughness: 0.45, metallic: 0.05 });
  const coreMat = createColorMaterial(scene, "nestCore", "#ff6a2a", { emissive: "#ff6a2a", emissiveIntensity: 2.8, roughness: 0.3, metallic: 0.1 });
  const bone = createColorMaterial(scene, "nestBone", "#bfa987", { roughness: 0.55, metallic: 0.08, selfLit: 0.12 });

  kit.sphere("nestBase", root, fleshDark, 0, 0.35, 0, 2.8, 0.8, 2.6);
  kit.sphere("nestBody", root, flesh, 0, 1.15, 0, 2.2, 1.9, 2.1);
  const core = kit.sphere("nestCore", root, coreMat, 0, 1.42, 0.82, 0.82, 0.82, 0.6);
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * PI * 2;
    const x = Math.cos(angle) * 0.85;
    const z = Math.sin(angle) * 0.6;
    kit.torus("nestCoreClaw", root, fleshDark, x, 1.42, z + 0.55, 0.42, 0.11, PI / 2, 0, angle * 0.3);
  }

  const tendrils: TransformNode[] = [];
  const tendrilAngles = [-2.4, -1.3, -0.45, 0.45, 1.3, 2.4];
  tendrilAngles.forEach((angle, index) => {
    const baseX = Math.sin(angle) * 0.85;
    const baseZ = Math.cos(angle) * 0.6;
    const tendril = kit.node(`nestTendril${index}`, root, baseX, 1.5, baseZ);
    tendril.rotation.z = Math.sin(angle) * 0.55;
    tendril.rotation.x = -Math.cos(angle) * 0.45;
    const length = 1.25 + (index % 3) * 0.22;
    kit.cyl("nestTendrilStem", tendril, flesh, 0, length * 0.5, 0, length, 0.16, 0.34);
    kit.sphere("nestTendrilJoint", tendril, vein, 0, length * 0.55, 0, 0.24, 0.24, 0.24);
    kit.cone("nestTendrilTip", tendril, bone, 0, length + 0.22, 0, 0.44, 0.16);
    tendrils.push(tendril);
  });

  const sacs: TransformNode[] = [];
  for (const [x, y, z, d] of [
    [-0.95, 0.78, 0.45, 0.62],
    [0.95, 0.86, 0.35, 0.56],
    [0.2, 0.56, 0.84, 0.48],
  ]) {
    const sac = kit.node(`nestSac${sacs.length}`, root, x, y, z);
    kit.sphere("nestSacBody", sac, flesh, 0, 0, 0, d, d * 1.1, d);
    kit.sphere("nestSacVein", sac, vein, 0, 0.05, d * 0.35, d * 0.45, d * 0.55, d * 0.3);
    sacs.push(sac);
  }
  // Roots around the base anchor it to the arena floor.
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * PI * 2 + 0.3;
    kit.cyl("nestRoot", root, fleshDark, Math.sin(angle) * 1.35, 0.18, Math.cos(angle) * 1.2, 0.3, 0.22, 0.42, -Math.cos(angle) * 0.25, 0, Math.sin(angle) * 0.25);
  }

  return { root, core, sacs, tendrils, pulseMaterials: [coreMat, vein] };
}
