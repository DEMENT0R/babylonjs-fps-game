import { Mesh, MeshBuilder, PBRMaterial, Scene, TransformNode } from "@babylonjs/core";
import type { WeaponStyle, WeaponViewModel } from "../types";
import { createColorMaterial, type ColorMaterialOptions } from "./Materials";

export interface WeaponModel {
  root: TransformNode;
  muzzle: TransformNode;
  flash: TransformNode;
  /** Preferred camera-local rest position for this weapon. */
  rest: { x: number; y: number; z: number };
  scale: number;
}

const PI = Math.PI;

class GunKit {
  constructor(readonly scene: Scene) {}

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
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.isPickable = false;
    return mesh;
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
  ): Mesh {
    const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 12 }, this.scene);
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.scaling.set(dx, dy, dz);
    mesh.isPickable = false;
    return mesh;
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
    tessellation = 14,
  ): Mesh {
    const mesh = MeshBuilder.CreateCylinder(name, { height, diameterTop, diameterBottom, tessellation }, this.scene);
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.isPickable = false;
    return mesh;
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
    const mesh = MeshBuilder.CreateTorus(name, { diameter, thickness, tessellation: 20 }, this.scene);
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.isPickable = false;
    return mesh;
  }

  node(name: string, parent: TransformNode, x = 0, y = 0, z = 0): TransformNode {
    const node = new TransformNode(name, this.scene);
    node.parent = parent;
    node.position.set(x, y, z);
    return node;
  }
}

interface GunMats {
  steel: PBRMaterial;
  dark: PBRMaterial;
  black: PBRMaterial;
  wood: PBRMaterial;
  suit: PBRMaterial;
  glove: PBRMaterial;
  strap: PBRMaterial;
  glow: PBRMaterial;
  accent: PBRMaterial;
  flash: PBRMaterial;
}

function createMats(scene: Scene, prefix: string, glowColor: string): GunMats {
  const mat = (name: string, color: string, options: ColorMaterialOptions): PBRMaterial => {
    const merged = options.selfLit !== undefined ? { ...options, selfLit: options.selfLit * 0.25 } : { ...options };
    return createColorMaterial(scene, `${prefix}_${name}`, color, { ...merged, weapon: true });
  };
  return {
    steel: mat("steel", "#303a42", { role: "metal", metallic: 0.82, roughness: 0.34, selfLit: 0.22 }),
    dark: mat("dark", "#151a1f", { role: "metalDark", metallic: 0.72, roughness: 0.42, selfLit: 0.18 }),
    black: mat("black", "#0c0f12", { role: "dark", metallic: 0.58, roughness: 0.5, selfLit: 0.14 }),
    wood: mat("wood", "#4f2a18", { role: "wood", metallic: 0.08, roughness: 0.52, selfLit: 0.22 }),
    suit: mat("suit", "#223a2f", { role: "cloth", metallic: 0.42, roughness: 0.52, selfLit: 0.2 }),
    glove: mat("glove", "#131a17", { role: "cloth", metallic: 0.2, roughness: 0.72, selfLit: 0.15 }),
    strap: mat("strap", "#b45f1c", { role: "accent", metallic: 0.35, roughness: 0.5, selfLit: 0.24 }),
    glow: mat("glow", glowColor, { role: "glow", emissive: glowColor, emissiveIntensity: 2.8, metallic: 0.2, roughness: 0.25 }),
    accent: mat("accent", "#c97624", { role: "accent", metallic: 0.55, roughness: 0.45, selfLit: 0.24 }),
    flash: createColorMaterial(scene, `${prefix}_flash`, "#ffd27a", { role: "glow", emissive: "#ffb24a", emissiveIntensity: 4.2, metallic: 0, roughness: 0.5, recolor: false }),
  };
}

function addArms(kit: GunKit, root: TransformNode, m: GunMats, gripZ: number, foreZ: number, rightX = 0, leftX = 0): void {
  // Right hand on the grip, armored forearm receding toward the camera.
  kit.box("rightGlove", root, m.glove, rightX + 0.012, -0.135, gripZ, 0.12, 0.14, 0.17, 0.28);
  kit.box("rightForearm", root, m.suit, rightX + 0.085, -0.25, gripZ - 0.27, 0.16, 0.16, 0.48, 0.24, 0, -0.16);
  kit.box("rightStrap", root, m.strap, rightX + 0.045, -0.175, gripZ - 0.12, 0.165, 0.05, 0.09, 0.24, 0, -0.05);

  // Left hand supports the fore-end / pump.
  kit.box("leftGlove", root, m.glove, leftX - 0.015, -0.105, foreZ, 0.14, 0.12, 0.18, -0.1, 0, 0.1);
  kit.box("leftForearm", root, m.suit, leftX - 0.15, -0.23, foreZ - 0.26, 0.15, 0.15, 0.48, 0.3, 0.12, 0.32);
  kit.box("leftStrap", root, m.strap, leftX - 0.075, -0.16, foreZ - 0.12, 0.16, 0.05, 0.09, 0.3, 0.12, 0.22);
}

function addFlash(kit: GunKit, root: TransformNode, m: GunMats, muzzleY: number, muzzleZ: number, size: number): { muzzle: TransformNode; flash: TransformNode } {
  const muzzle = kit.node("Muzzle", root, 0, muzzleY, muzzleZ);
  const flash = kit.node("MuzzleFlash", root, 0, muzzleY, muzzleZ + 0.02);
  kit.sphere("FlashCore", flash, m.flash, 0, 0, 0.06, 0.2 * size, 0.2 * size, 0.3 * size);
  kit.cyl("FlashCone", flash, m.flash, 0, 0, 0.2 * size + 0.02, 0.42 * size, 0.001, 0.17 * size, PI / 2, 0, 0, 8);
  kit.box("FlashStarA", flash, m.flash, 0, 0, 0.06, 0.46 * size, 0.035 * size, 0.035 * size, 0, 0, PI / 4);
  kit.box("FlashStarB", flash, m.flash, 0, 0, 0.06, 0.46 * size, 0.035 * size, 0.035 * size, 0, 0, -PI / 4);
  flash.setEnabled(false);
  return { muzzle, flash };
}

// ---------------------------------------------------------------------------
// Weapon builders. Root origin is around the grip / receiver; +Z is downrange.
// ---------------------------------------------------------------------------

function buildShotgun(kit: GunKit, m: GunMats): WeaponModel {
  const root = new TransformNode("vm_shotgun", kit.scene);
  kit.box("receiver", root, m.steel, 0, 0, 0.02, 0.1, 0.13, 0.36);
  kit.box("receiverTop", root, m.dark, 0, 0.068, 0.03, 0.075, 0.025, 0.3);
  kit.box("ejectionPort", root, m.black, 0.052, 0.012, -0.01, 0.012, 0.05, 0.11);
  kit.box("sidePlate", root, m.accent, -0.052, 0.0, -0.04, 0.008, 0.055, 0.14);
  kit.cyl("barrel", root, m.steel, 0, 0.05, 0.5, 0.52, 0.048, 0.05, PI / 2);
  kit.cyl("magTube", root, m.dark, 0, 0.002, 0.46, 0.44, 0.052, 0.052, PI / 2);
  kit.cyl("muzzleRing", root, m.black, 0, 0.05, 0.765, 0.04, 0.062, 0.062, PI / 2);
  kit.box("pump", root, m.wood, 0, -0.005, 0.37, 0.098, 0.085, 0.22);
  for (const z of [0.3, 0.37, 0.44]) {
    kit.box("pumpRib", root, m.dark, 0, 0.04, z, 0.102, 0.012, 0.018);
  }
  kit.box("stock", root, m.wood, 0, -0.055, -0.3, 0.082, 0.15, 0.34, 0.12);
  kit.box("buttPad", root, m.dark, 0, -0.078, -0.48, 0.09, 0.17, 0.055, 0.12);
  kit.box("grip", root, m.dark, 0, -0.105, -0.12, 0.075, 0.17, 0.1, 0.32);
  kit.box("sight", root, m.glow, 0, 0.112, 0.6, 0.028, 0.04, 0.045);
  addArms(kit, root, m, -0.12, 0.37);
  const { muzzle, flash } = addFlash(kit, root, m, 0.05, 0.8, 1);
  return { root, muzzle, flash, rest: { x: 0.29, y: -0.3, z: 0.54 }, scale: 0.94 };
}

function buildCannon(kit: GunKit, m: GunMats): WeaponModel {
  const root = new TransformNode("vm_cannon", kit.scene);
  kit.box("receiver", root, m.steel, 0, 0, 0, 0.11, 0.14, 0.34);
  kit.box("handguard", root, m.dark, 0, 0.02, 0.29, 0.086, 0.1, 0.27);
  kit.box("receiverTop", root, m.dark, 0, 0.085, 0.02, 0.075, 0.035, 0.4);
  kit.cyl("barrel", root, m.steel, 0, 0.038, 0.54, 0.5, 0.05, 0.056, PI / 2);
  kit.box("muzzleBrake", root, m.black, 0, 0.038, 0.785, 0.075, 0.075, 0.11);
  kit.box("muzzlePortL", root, m.dark, -0.04, 0.038, 0.79, 0.01, 0.03, 0.06);
  kit.box("muzzlePortR", root, m.dark, 0.04, 0.038, 0.79, 0.01, 0.03, 0.06);
  kit.box("magazine", root, m.dark, 0, -0.14, 0.03, 0.07, 0.22, 0.115, -0.12);
  kit.box("magGlow", root, m.glow, 0, -0.205, 0.045, 0.074, 0.05, 0.09, -0.12);
  kit.box("stock", root, m.steel, 0, -0.04, -0.29, 0.09, 0.16, 0.3, 0.04);
  kit.box("cheekRest", root, m.dark, 0, 0.052, -0.24, 0.08, 0.055, 0.2);
  kit.box("buttPad", root, m.black, 0, -0.05, -0.45, 0.1, 0.18, 0.05);
  kit.box("rearSight", root, m.dark, 0, 0.13, -0.03, 0.055, 0.07, 0.05);
  kit.box("frontSight", root, m.accent, 0, 0.108, 0.68, 0.026, 0.06, 0.03);
  kit.box("sideGlowL", root, m.glow, -0.059, 0.03, 0.04, 0.014, 0.032, 0.22);
  kit.box("sideGlowR", root, m.glow, 0.059, 0.03, 0.04, 0.014, 0.032, 0.22);
  kit.box("chargingHandle", root, m.steel, 0.07, 0.045, 0.1, 0.04, 0.035, 0.07);
  kit.box("grip", root, m.dark, 0, -0.11, -0.1, 0.07, 0.17, 0.1, 0.3);
  addArms(kit, root, m, -0.1, 0.3);
  const { muzzle, flash } = addFlash(kit, root, m, 0.038, 0.85, 0.95);
  return { root, muzzle, flash, rest: { x: 0.3, y: -0.31, z: 0.53 }, scale: 0.93 };
}

function buildPlasma(kit: GunKit, m: GunMats): WeaponModel {
  const root = new TransformNode("vm_plasma", kit.scene);
  kit.box("body", root, m.steel, 0, 0, 0.02, 0.12, 0.15, 0.4);
  kit.box("topHousing", root, m.dark, 0, 0.095, 0.01, 0.09, 0.05, 0.28);
  kit.cyl("emitterBarrel", root, m.glow, 0, 0.02, 0.48, 0.46, 0.07, 0.07, PI / 2);
  for (const x of [-0.072, 0.072]) {
    kit.box("barrelRail", root, m.dark, x, 0.02, 0.48, 0.025, 0.035, 0.46);
  }
  kit.box("topRail", root, m.dark, 0, 0.078, 0.48, 0.045, 0.032, 0.46);
  kit.box("bottomRail", root, m.dark, 0, -0.04, 0.46, 0.032, 0.032, 0.42);
  [0.28, 0.4, 0.52, 0.64].forEach((z, index) => {
    kit.torus("coil", root, index % 2 === 0 ? m.accent : m.steel, 0, 0.02, z, 0.17, 0.032, PI / 2);
  });
  kit.sphere("plasmaChamber", root, m.glow, 0, 0.02, -0.04, 0.17, 0.17, 0.17);
  for (const x of [-0.062, 0.062]) {
    kit.box("ventGlow", root, m.glow, x, 0.03, 0.08, 0.014, 0.06, 0.18);
    kit.box("ventFrame", root, m.black, x * 1.03, 0.03, 0.08, 0.018, 0.095, 0.24);
  }
  kit.box("stock", root, m.steel, 0, -0.02, -0.28, 0.085, 0.15, 0.26);
  kit.box("buttPad", root, m.black, 0, -0.025, -0.42, 0.095, 0.17, 0.045);
  kit.box("scope", root, m.dark, 0, 0.142, -0.04, 0.055, 0.048, 0.15);
  kit.box("scopeLens", root, m.glow, 0, 0.142, 0.038, 0.038, 0.03, 0.012);
  kit.box("grip", root, m.dark, 0, -0.11, -0.12, 0.07, 0.16, 0.1, 0.3);
  kit.box("foregrip", root, m.black, 0, -0.14, 0.28, 0.05, 0.14, 0.06, -0.2);
  addArms(kit, root, m, -0.12, 0.29);
  const { muzzle, flash } = addFlash(kit, root, m, 0.02, 0.74, 0.9);
  return { root, muzzle, flash, rest: { x: 0.3, y: -0.31, z: 0.54 }, scale: 0.93 };
}

function buildSuperShotgun(kit: GunKit, m: GunMats): WeaponModel {
  const root = new TransformNode("vm_superShotgun", kit.scene);
  kit.box("receiver", root, m.steel, 0, 0, 0.02, 0.175, 0.15, 0.3);
  kit.box("receiverTop", root, m.dark, 0, 0.078, 0.04, 0.06, 0.025, 0.26);
  for (const x of [-0.048, 0.048]) {
    kit.cyl("barrel", root, m.steel, x, 0.045, 0.5, 0.56, 0.06, 0.062, PI / 2);
    kit.cyl("bore", root, m.black, x, 0.045, 0.785, 0.036, 0.072, 0.072, PI / 2);
  }
  kit.box("topRib", root, m.dark, 0, 0.083, 0.5, 0.028, 0.022, 0.57);
  kit.box("forend", root, m.wood, 0, -0.035, 0.33, 0.205, 0.085, 0.25);
  for (const z of [0.25, 0.33, 0.41]) {
    kit.box("forendRib", root, m.dark, 0, 0.01, z, 0.208, 0.01, 0.018);
  }
  kit.box("stock", root, m.wood, 0, -0.05, -0.32, 0.13, 0.16, 0.38, 0.1);
  kit.box("cheekPad", root, m.dark, 0, 0.042, -0.28, 0.115, 0.04, 0.22, 0.1);
  kit.box("buttPad", root, m.black, 0, -0.075, -0.53, 0.14, 0.18, 0.06, 0.1);
  kit.box("grip", root, m.wood, 0, -0.11, -0.13, 0.085, 0.17, 0.11, 0.3);
  kit.box("sight", root, m.glow, 0, 0.113, 0.7, 0.034, 0.04, 0.042);
  kit.box("sideAccent", root, m.accent, -0.089, 0.0, -0.02, 0.008, 0.06, 0.16);
  kit.box("sideAccentR", root, m.accent, 0.089, 0.0, -0.02, 0.008, 0.06, 0.16);
  for (const z of [-0.08, 0.02, 0.12]) {
    kit.cyl("spareShell", root, m.glow, -0.105, -0.05, z, 0.12, 0.035, 0.035, 0, 0, 0, 10);
  }
  addArms(kit, root, m, -0.13, 0.33, 0.025);
  const { muzzle, flash } = addFlash(kit, root, m, 0.045, 0.86, 1.5);
  return { root, muzzle, flash, rest: { x: 0.28, y: -0.29, z: 0.53 }, scale: 0.9 };
}

function buildRocket(kit: GunKit, m: GunMats): WeaponModel {
  const root = new TransformNode("vm_rocket", kit.scene);
  const tube = createColorMaterial(kit.scene, "vm_rocket_olive", "#4b5442", {
    role: "metalDark",
    metallic: 0.62,
    roughness: 0.48,
    selfLit: 0.2,
    weapon: true,
  });
  kit.cyl("launchTube", root, tube, 0, 0.03, 0.3, 0.98, 0.2, 0.2, PI / 2, 0, 0, 18);
  for (const z of [-0.1, 0.72]) {
    kit.torus("hazardBand", root, m.accent, 0, 0.03, z, 0.212, 0.045, PI / 2);
  }
  kit.torus("frontRim", root, m.dark, 0, 0.03, 0.8, 0.22, 0.055, PI / 2);
  kit.cyl("frontBore", root, m.black, 0, 0.03, 0.805, 0.03, 0.155, 0.155, PI / 2);
  kit.cyl("rearNozzle", root, m.dark, 0, 0.03, -0.24, 0.16, 0.24, 0.27, PI / 2, 0, 0, 16);
  kit.box("topRail", root, m.dark, 0, 0.152, 0.12, 0.085, 0.045, 0.52);
  kit.box("sightBase", root, m.black, 0, 0.195, 0.16, 0.055, 0.06, 0.15);
  kit.box("sightLens", root, m.glow, 0, 0.225, 0.2, 0.038, 0.022, 0.055);
  kit.box("frontGrip", root, m.black, 0, -0.15, -0.01, 0.08, 0.17, 0.11, 0.26);
  kit.box("carryGrip", root, m.black, 0, -0.145, 0.3, 0.075, 0.18, 0.085, -0.16);
  kit.box("triggerGuard", root, m.dark, 0, -0.1, 0.075, 0.03, 0.035, 0.14);
  kit.box("targetBox", root, m.dark, 0.12, 0.05, 0.24, 0.1, 0.095, 0.2);
  kit.box("targetLens", root, m.glow, 0.171, 0.05, 0.24, 0.012, 0.06, 0.13);
  kit.box("sidePanelL", root, m.dark, -0.101, 0.03, 0.22, 0.014, 0.1, 0.3);
  kit.box("sidePanelR", root, m.dark, 0.101, 0.03, 0.22, 0.014, 0.1, 0.3);
  addArms(kit, root, m, -0.01, 0.3);
  const { muzzle, flash } = addFlash(kit, root, m, 0.03, 0.84, 1.7);
  return { root, muzzle, flash, rest: { x: 0.33, y: -0.34, z: 0.54 }, scale: 0.94 };
}

// ---------------------------------------------------------------------------
// Theme geometry accents. Each skin's `weaponStyle` adds a signature silhouette
// on top of the shared base body; the decorations reuse the per-weapon GunMats,
// which the active skin's `weapon` palette recolors as usual.
// ---------------------------------------------------------------------------

interface WeaponAnchor {
  /** Barrel center height. */
  barrelY: number;
  /** Barrel span along +Z (downrange). */
  barrelFrom: number;
  barrelTo: number;
  /** Barrel radius (decorations hug the tube surface). */
  radius: number;
  /** Receiver/body half-width (side-mounted accents). */
  bodyWidth: number;
}

function anchorFor(kind: WeaponViewModel): WeaponAnchor {
  switch (kind) {
    case "shotgun": return { barrelY: 0.05, barrelFrom: 0.24, barrelTo: 0.76, radius: 0.025, bodyWidth: 0.05 };
    case "cannon": return { barrelY: 0.038, barrelFrom: 0.29, barrelTo: 0.79, radius: 0.028, bodyWidth: 0.055 };
    case "plasma": return { barrelY: 0.02, barrelFrom: 0.25, barrelTo: 0.71, radius: 0.035, bodyWidth: 0.06 };
    case "superShotgun": return { barrelY: 0.045, barrelFrom: 0.22, barrelTo: 0.78, radius: 0.031, bodyWidth: 0.09 };
    case "rocket": return { barrelY: 0.03, barrelFrom: -0.19, barrelTo: 0.79, radius: 0.1, bodyWidth: 0.1 };
  }
}

function applyCryo(kit: GunKit, root: TransformNode, m: GunMats, a: WeaponAnchor): void {
  const span = a.barrelTo - a.barrelFrom;
  for (let i = 0; i < 3; i++) {
    const z = a.barrelFrom + span * (0.22 + 0.28 * i);
    kit.box("iceShard", root, m.glow, 0, a.barrelY + a.radius + 0.05, z, 0.016, 0.08, 0.2, -0.5, 0, 0);
    kit.box("iceRidge", root, m.steel, 0, a.barrelY + a.radius + 0.028, z - 0.015, 0.026, 0.05, 0.18, -0.5, 0, 0);
  }
  for (let i = 0; i < 4; i++) {
    const z = -0.02 + i * 0.03;
    const r = (i - 1.5) * 0.42;
    kit.box("iceCrystal", root, m.glow, 0, -0.16, z, 0.014, 0.06, 0.1, 0, 0, r);
  }
  kit.box("frostRailL", root, m.dark, -a.bodyWidth - 0.005, a.barrelY - 0.015, a.barrelFrom + span * 0.45, 0.007, 0.018, span * 0.62);
  kit.box("frostRailR", root, m.dark, a.bodyWidth + 0.005, a.barrelY - 0.015, a.barrelFrom + span * 0.45, 0.007, 0.018, span * 0.62);
}

function applyReforged(kit: GunKit, root: TransformNode, m: GunMats, a: WeaponAnchor): void {
  const span = a.barrelTo - a.barrelFrom;
  const bladeZ = a.barrelFrom + span * 0.48;
  kit.box("bladeL", root, m.dark, -a.bodyWidth - 0.012, a.barrelY - 0.02, bladeZ, 0.014, 0.13, span * 0.72, 0, 0, -0.16);
  kit.box("bladeR", root, m.dark, a.bodyWidth + 0.012, a.barrelY - 0.02, bladeZ, 0.014, 0.13, span * 0.72, 0, 0, 0.16);
  for (const z of [a.barrelFrom + span * 0.28, a.barrelFrom + span * 0.5, a.barrelFrom + span * 0.72]) {
    kit.torus("rune", root, m.glow, 0, a.barrelY, z, a.radius * 2 + 0.07, 0.032, PI / 2);
  }
  kit.box("pommelSpike", root, m.accent, 0, -0.19, -0.1, 0.032, 0.06, 0.032);
}

function applyUac(kit: GunKit, root: TransformNode, m: GunMats, kind: WeaponViewModel, a: WeaponAnchor): void {
  const span = a.barrelTo - a.barrelFrom;
  kit.box("holoTop", root, m.glow, 0, a.barrelY + a.radius + 0.008, (a.barrelFrom + a.barrelTo) / 2 - 0.08, 0.012, 0.02, 0.4);
  kit.torus("holoRing", root, m.glow, 0, a.barrelY, a.barrelTo - 0.015, a.radius * 2 + 0.075, 0.02, PI / 2);
  if (kind !== "rocket") {
    kit.box("amberA", root, m.accent, 0.022, -0.06, -0.28, 0.022, 0.03, 0.03);
    kit.box("amberB", root, m.accent, -0.022, -0.06, -0.28, 0.022, 0.03, 0.03);
  }
}

function applyWeaponStyle(
  kit: GunKit,
  root: TransformNode,
  m: GunMats,
  kind: WeaponViewModel,
  style: WeaponStyle,
): void {
  if (style === "classic") return;
  const a = anchorFor(kind);
  if (style === "cryo") applyCryo(kit, root, m, a);
  else if (style === "reforged") applyReforged(kit, root, m, a);
  else applyUac(kit, root, m, kind, a);
}

export function createWeaponModel(scene: Scene, kind: WeaponViewModel, style: WeaponStyle = "classic"): WeaponModel {
  const kit = new GunKit(scene);
  let model: WeaponModel;
  let mats: GunMats;
  switch (kind) {
    case "shotgun":
      mats = createMats(scene, "vm_shotgun", "#ff9d2e");
      model = buildShotgun(kit, mats);
      break;
    case "cannon":
      mats = createMats(scene, "vm_cannon", "#5ac8ff");
      model = buildCannon(kit, mats);
      break;
    case "plasma":
      mats = createMats(scene, "vm_plasma", "#56d7ff");
      model = buildPlasma(kit, mats);
      break;
    case "superShotgun":
      mats = createMats(scene, "vm_superShotgun", "#ff9d2e");
      model = buildSuperShotgun(kit, mats);
      break;
    case "rocket":
      mats = createMats(scene, "vm_rocket", "#5ac8ff");
      model = buildRocket(kit, mats);
      break;
    default:
      throw new Error(`WeaponModels: unknown viewmodel "${kind}"`);
  }
  applyWeaponStyle(kit, model.root, mats, kind, style);
  return model;
}
