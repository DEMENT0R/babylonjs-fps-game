import {
  Axis,
  Color3,
  Color4,
  LinesMesh,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  Quaternion,
  Scene,
  Space,
  StandardMaterial,
  Vector3,
} from "@babylonjs/core";
import {
  getBloodDecalTexture,
  getImpactDecalTexture,
  getParticleTexture,
  type ImpactDecalKind,
  type ParticleTextureKind,
} from "./world/Textures";

const MAX_GIBS = 64;
const MAX_BLOOD_DECALS = 86;
const MAX_BULLET_DECALS = 110;
const MAX_SCORCH_DECALS = 24;
const MAX_CASINGS = 40;
const TAU = Math.PI * 2;
const Z_AXIS = new Vector3(0, 0, 1);
const UP_AXIS = new Vector3(0, 1, 0);

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function mixHex(base: string, target: string, amount: number): string {
  const a = Color3.FromHexString(base);
  const b = Color3.FromHexString(target);
  const t = clampNumber(amount, 0, 1);
  const toHex = (v: number): string => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0");
  return `#${toHex(a.r + (b.r - a.r) * t)}${toHex(a.g + (b.g - a.g) * t)}${toHex(a.b + (b.b - a.b) * t)}`;
}

function shadeHex(base: string, factor: number): string {
  const c = Color3.FromHexString(base);
  const f = clampNumber(factor, 0, 1);
  const toHex = (v: number): string => Math.max(0, Math.min(255, Math.round(v * f * 255))).toString(16).padStart(2, "0");
  return `#${toHex(c.r)}${toHex(c.g)}${toHex(c.b)}`;
}

type GibKind = "meat" | "bone" | "armor" | "head" | "limb" | "leg" | "jaw";
export type GoreLimbPart = "head" | "jaw" | "armL" | "armR" | "legL" | "legR";

export interface GibBurstOptions {
  count?: number;
  bones?: number;
  armor?: number;
  scale?: number;
  power?: number;
  direction?: Vector3;
  bias?: number;
}

interface ActiveGib {
  mesh: Mesh;
  vel: Vector3;
  spin: Vector3;
  ttl: number;
  floorY: number;
  baseScale: Vector3;
}

interface TransientMesh {
  mesh: Mesh;
  material: StandardMaterial;
  ttl: number;
  maxTtl: number;
  scaleFrom: number;
  scaleTo: number;
  baseAlpha: number;
}

interface ActiveParticles {
  system: ParticleSystem;
  ttl: number;
}

interface ActiveTracer {
  mesh: LinesMesh;
  ttl: number;
  maxTtl: number;
}

interface ActiveCasing {
  mesh: Mesh;
  vel: Vector3;
  spin: Vector3;
  ttl: number;
}

interface BurstOptions {
  texture: ParticleTextureKind;
  count: number;
  color1: string;
  color2?: string;
  colorDead?: string;
  sizeMin: number;
  sizeMax: number;
  lifeMin: number;
  lifeMax: number;
  speedMin: number;
  speedMax: number;
  gravityY?: number;
  radius?: number;
  directed?: Vector3;
  spread?: number;
  additive?: boolean;
}

function toColor4(hex: string, alpha: number): Color4 {
  const color = Color3.FromHexString(hex);
  return new Color4(color.r, color.g, color.b, alpha);
}

function flashMaterial(scene: Scene, name: string, color: string, alpha: number, additive: boolean): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.disableLighting = true;
  material.emissiveColor = Color3.FromHexString(color);
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.alpha = alpha;
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  return material;
}

/**
 * Pool-free but lifecycle-managed visual effects: tracers, muzzle flashes, particle bursts,
 * explosions, ground rings, spawn portals and camera shake.
 */
export class EffectsSystem {
  private readonly scene: Scene;
  private readonly transients: TransientMesh[] = [];
  private readonly particleBursts: ActiveParticles[] = [];
  private readonly tracers: ActiveTracer[] = [];
  private readonly gibs: ActiveGib[] = [];
  private readonly casings: ActiveCasing[] = [];
  private readonly bloodDecals: Mesh[] = [];
  private readonly bulletDecals: Mesh[] = [];
  private readonly scorchDecals: Mesh[] = [];
  private readonly gibMaterials = new Map<string, StandardMaterial>();
  private readonly decalMaterials = new Map<string, StandardMaterial>();
  private readonly impactMaterials = new Map<string, StandardMaterial>();
  private readonly casingMaterials = new Map<string, StandardMaterial>();
  private shake = 0;
  private time = 0;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  // -------------------------------------------------------------------------
  // Public spawners
  // -------------------------------------------------------------------------

  addShake(amount: number): void {
    this.shake = Math.min(1.6, this.shake + Math.max(0, amount));
  }

  tracer(from: Vector3, to: Vector3, color: string): void {
    const line = MeshBuilder.CreateLines("tracer", { points: [from, to] }, this.scene);
    line.color = Color3.FromHexString(color);
    line.alpha = 0.85;
    line.isPickable = false;
    line.alwaysSelectAsActiveMesh = true;
    const ttl = 0.075;
    this.tracers.push({ mesh: line, ttl, maxTtl: ttl });
  }

  muzzleFlash(position: Vector3, direction: Vector3, color: string, size = 1, color2?: string): void {
    const point = position.add(direction.scale(0.18));
    this.flashSphere(point, color, 0.28 * size, 0.55 * size, 0.06, 0.9);
    this.flashSphere(point.add(direction.scale(0.15)), color2 ?? "#ffe7b0", 0.16 * size, 0.24 * size, 0.045, 0.95);
    this.burst({
      texture: "spark",
      count: Math.round(6 * size),
      color1: color2 ?? "#ffe7b0",
      color2: color,
      sizeMin: 0.04,
      sizeMax: 0.12,
      lifeMin: 0.06,
      lifeMax: 0.16,
      speedMin: 3,
      speedMax: 8,
      directed: direction,
      spread: 0.45,
      gravityY: -2,
      additive: true,
    }, point);
  }

  sparks(point: Vector3, color: string, count = 9, power = 1): void {
    this.burst({
      texture: "spark",
      count,
      color1: "#fff3cf",
      color2: color,
      sizeMin: 0.045,
      sizeMax: 0.12,
      lifeMin: 0.14,
      lifeMax: 0.42,
      speedMin: 2.5 * power,
      speedMax: 8.5 * power,
      gravityY: -9,
      additive: true,
    }, point);
    this.flashSphere(point, color, 0.16 * power, 0.42 * power, 0.07, 0.6);
  }

  blood(point: Vector3, color = "#b51c1c", count = 16, scale = 1): void {
    this.burst({
      texture: "blood",
      count: Math.max(4, Math.round(count * 1.15)),
      color1: mixHex(color, "#fff0e4", 0.26),
      color2: color,
      colorDead: shadeHex(color, 0.24),
      sizeMin: 0.045 * scale,
      sizeMax: 0.16 * scale,
      lifeMin: 0.26,
      lifeMax: 0.72,
      speedMin: 1.7 * scale,
      speedMax: 7.4 * scale,
      gravityY: -16,
      additive: false,
    }, point);
    this.flashSphere(point, color, 0.14 * scale, 0.3 * scale, 0.055, 0.24);
  }

  /** Persistent alpha-blended blood splatter on a floor or wall. */
  bloodDecal(point: Vector3, color = "#8f1a16", size = 1, normal: Vector3 = UP_AXIS): void {
    const variant = Math.floor(Math.random() * 4);
    this.placeDecal(
      this.bloodDecals,
      MAX_BLOOD_DECALS,
      "bloodDecal",
      this.decalMaterial(color, variant),
      point,
      normal,
      size,
      0.018,
      0.78,
      0.5,
      0.8,
      0.45,
    );
  }

  /** Persistent bullet hole with chipped rim and scorch halo on a floor, wall or obstacle. */
  bulletMark(point: Vector3, normal: Vector3, sizeScale = 1): void {
    const variant = Math.floor(Math.random() * 4);
    const size = (0.22 + Math.random() * 0.12) * sizeScale;
    this.placeDecal(
      this.bulletDecals,
      MAX_BULLET_DECALS,
      "bulletMark",
      this.impactMaterial("bullet", variant, "#ffffff", false),
      point,
      normal,
      size,
      0.012,
      0.86,
      0.28,
      0.86,
      0.28,
    );
  }

  /** Burn or scorch mark left by plasma residue or explosions on a surface. */
  scorchMark(point: Vector3, normal: Vector3, radius: number, color = "#15100c", glow = false): void {
    const variant = Math.floor(Math.random() * 3);
    this.placeDecal(
      this.scorchDecals,
      MAX_SCORCH_DECALS,
      "scorchMark",
      this.impactMaterial("scorch", variant, color, glow),
      point,
      normal,
      radius,
      0.016,
      0.82,
      0.36,
      0.82,
      0.36,
    );
  }

  /** Ejects a small physically tumbling shell casing from the weapon's ejection port. */
  ejectCasing(position: Vector3, velocity: Vector3, color = "#d8a441"): void {
    if (this.casings.length >= MAX_CASINGS) this.casings.shift()?.mesh.dispose(false, false);
    const mesh = MeshBuilder.CreateCylinder("shellCasing", { height: 0.08, diameter: 0.026, tessellation: 6 }, this.scene);
    mesh.material = this.casingMaterial(color);
    mesh.isPickable = false;
    mesh.position.copyFrom(position);
    mesh.rotation.set(Math.random() * TAU, Math.random() * TAU, Math.PI / 2);
    this.casings.push({
      mesh,
      vel: velocity.clone(),
      spin: new Vector3((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16, (Math.random() - 0.5) * 14),
      ttl: 2.4,
    });
  }

  /** Spawns a detached head/limb chunk plus loose meat and bone fragments. */
  gibLimb(
    position: Vector3,
    part: GoreLimbPart,
    color: string,
    size: number,
    direction?: Vector3,
  ): void {
    const dir = direction ? direction.clone() : new Vector3(0, 0, 1);
    dir.y = 0;
    if (dir.lengthSquared() < 1e-4) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    dir.normalize();
    const s = Math.max(0.12, size);
    const lateral = (Math.random() - 0.5) * 2.4;
    const velocity = new Vector3(
      dir.x * (2.4 + Math.random() * 2.8) - dir.z * lateral,
      2.5 + Math.random() * 2.8,
      dir.z * (2.4 + Math.random() * 2.8) + dir.x * lateral,
    );
    const kind: GibKind =
      part === "head" ? "head" : part === "jaw" ? "jaw" : part.startsWith("leg") ? "leg" : "limb";
    const mainSize = kind === "head" ? s * 1.05 : kind === "jaw" ? s * 1.0 : kind === "leg" ? s * 1.28 : s * 1.18;
    this.spawnGib(kind, color, position, velocity, mainSize, 6.8);
    const extra = kind === "head" ? 4 : 2;
    for (let i = 0; i < extra; i++) {
      const angle = Math.random() * TAU;
      const speed = 1.4 + Math.random() * 3.6;
      this.spawnGib(
        i === extra - 1 && kind !== "head" ? "bone" : "meat",
        i === extra - 1 && kind !== "head" ? "#cbb58f" : color,
        position.add(new Vector3((Math.random() - 0.5) * s * 0.6, (Math.random() - 0.5) * s * 0.5, (Math.random() - 0.5) * s * 0.6)),
        new Vector3(Math.cos(angle) * speed + velocity.x * 0.45, 1.6 + Math.random() * 3.2, Math.sin(angle) * speed + velocity.z * 0.45),
        s * (0.28 + Math.random() * 0.24),
        5.8,
      );
    }
    this.blood(position, color, Math.round(8 + s * 12), Math.max(0.7, s * 1.6));
  }

  /** Bursts meat, bone, and armor debris; direction biases the spray away from the player. */
  gibBurst(point: Vector3, color: string, options: GibBurstOptions = {}): void {
    const scale = Math.max(0.45, options.scale ?? 1);
    const power = Math.max(0.3, options.power ?? 1);
    const dir = options.direction ? options.direction.clone() : null;
    if (dir) {
      dir.y = Math.max(0, dir.y);
      if (dir.lengthSquared() < 1e-4) dir.set(0, 0, 1);
      dir.normalize();
    }
    const push = dir ? 2.6 * power * clampNumber(options.bias ?? 0.8, 0, 1.5) : 0;
    const meatCount = Math.max(2, options.count ?? Math.max(4, Math.round(7 * scale)));
    for (let i = 0; i < meatCount; i++) {
      const angle = Math.random() * TAU;
      const speed = (1.8 + Math.random() * 4.4) * power * (0.7 + scale * 0.25);
      const velocity = new Vector3(
        Math.cos(angle) * speed + (dir ? dir.x * push : 0),
        (1.7 + Math.random() * 4.4) * power,
        Math.sin(angle) * speed + (dir ? dir.z * push : 0),
      );
      this.spawnGib(
        "meat",
        color,
        point.add(new Vector3((Math.random() - 0.5) * 0.35 * scale, (Math.random() - 0.5) * 0.3 * scale, (Math.random() - 0.5) * 0.35 * scale)),
        velocity,
        scale * (0.09 + Math.random() * 0.11),
        5.6 + Math.random() * 1.4,
      );
    }
    const boneCount = options.bones ?? Math.round(meatCount * 0.35);
    for (let i = 0; i < boneCount; i++) {
      const angle = Math.random() * TAU;
      const speed = (2.0 + Math.random() * 4.0) * power;
      this.spawnGib(
        "bone",
        "#cbb58f",
        point.add(new Vector3((Math.random() - 0.5) * 0.3 * scale, (Math.random() - 0.3) * 0.35 * scale, (Math.random() - 0.5) * 0.3 * scale)),
        new Vector3(Math.cos(angle) * speed + (dir ? dir.x * push : 0), 2.0 + Math.random() * 3.8 * power, Math.sin(angle) * speed + (dir ? dir.z * push : 0)),
        scale * (0.085 + Math.random() * 0.075),
        6.4,
      );
    }
    const armorCount = options.armor ?? 0;
    for (let i = 0; i < armorCount; i++) {
      const angle = Math.random() * TAU;
      const speed = (2.0 + Math.random() * 4.2) * power;
      this.spawnGib(
        "armor",
        i % 3 === 0 ? shadeHex(color, 0.6) : "#414950",
        point.add(new Vector3((Math.random() - 0.5) * 0.4 * scale, (Math.random() - 0.25) * 0.4 * scale, (Math.random() - 0.5) * 0.4 * scale)),
        new Vector3(Math.cos(angle) * speed + (dir ? dir.x * push : 0), 2.2 + Math.random() * 4.0 * power, Math.sin(angle) * speed + (dir ? dir.z * push : 0)),
        scale * (0.11 + Math.random() * 0.1),
        6.8,
      );
    }
  }

  impact(point: Vector3, color: string, kind: "metal" | "flesh" | "energy", normal?: Vector3, markScale = 1): void {
    if (kind === "flesh") {
      this.blood(point, color, 10, 0.85);
      const spread = 0.34;
      this.bloodDecal(
        new Vector3(point.x + (Math.random() - 0.5) * spread, 0.012, point.z + (Math.random() - 0.5) * spread),
        color,
        0.42 + Math.random() * 0.38,
      );
      return;
    }
    if (kind === "energy") {
      this.sparks(point, color, 12, 0.85);
      if (normal && normal.lengthSquared() > 1e-6) {
        this.scorchMark(point, normal, 0.3 + Math.random() * 0.14, color, true);
      }
      return;
    }
    this.sparks(point, "#ffd28a", 7, 0.85);
    if (normal && normal.lengthSquared() > 1e-6) {
      this.bulletMark(point, normal, markScale);
      this.impactDust(point, normal);
    }
  }

  explosion(point: Vector3, radius: number, color: string, style: "fire" | "plasma" | "rocket" = "fire", normal?: Vector3): void {
    if (normal && normal.lengthSquared() > 1e-6) {
      const glow = style === "plasma";
      this.scorchMark(point, normal, Math.max(0.65, radius * 0.35), glow ? color : "#1c1612", glow);
    }
    const hot = style === "plasma" ? "#d9f8ff" : "#fff0b8";
    this.flashSphere(point, hot, radius * 0.45, radius * 1.15, 0.2, 0.85, true);
    this.flashSphere(point, color, radius * 0.3, radius * 0.85, 0.28, 0.55, true);
    this.ringPulse(point, radius * 0.95, color, 0.34, 0.25);
    this.burst({
      texture: "spark",
      count: style === "plasma" ? 30 : 26,
      color1: hot,
      color2: color,
      colorDead: "#5a1c08",
      sizeMin: 0.08,
      sizeMax: 0.26,
      lifeMin: 0.28,
      lifeMax: 0.8,
      speedMin: 5,
      speedMax: 18,
      gravityY: style === "plasma" ? -1 : -5,
      additive: true,
    }, point);
    this.burst({
      texture: "smoke",
      count: style === "plasma" ? 6 : 11,
      color1: "#3c2c24",
      color2: "#19120f",
      colorDead: "#0a0807",
      sizeMin: radius * 0.25,
      sizeMax: radius * 0.6,
      lifeMin: 0.7,
      lifeMax: 1.5,
      speedMin: 0.6,
      speedMax: 2.6,
      gravityY: 0.6,
      additive: false,
    }, point.add(new Vector3(0, 0.4, 0)));
  }

  ringPulse(point: Vector3, radius: number, color: string, duration = 0.45, startScale = 0.12, vertical = false): void {
    const torus = MeshBuilder.CreateTorus("ringPulse", { diameter: 2, thickness: 0.09, tessellation: 40 }, this.scene);
    const material = flashMaterial(this.scene, "ringPulseMat", color, 0.72, true);
    torus.material = material;
    torus.isPickable = false;
    const pos = new Vector3(point.x, Math.max(0.12, point.y + 0.08), point.z);
    torus.position.copyFrom(pos);
    if (vertical) torus.rotation.x = Math.PI / 2;
    torus.scaling.setAll(Math.max(0.05, radius * startScale));
    this.transients.push({ mesh: torus, material, ttl: duration, maxTtl: duration, scaleFrom: radius * startScale, scaleTo: radius, baseAlpha: 0.72 });
  }

  spawnPortal(point: Vector3, color: string): void {
    this.ringPulse(new Vector3(point.x, 0.05, point.z), 1.7, color, 0.7, 0.08);
    this.flashSphere(point.add(new Vector3(0, 1.1, 0)), color, 0.35, 1.5, 0.38, 0.48);
    this.burst({
      texture: "glow",
      count: 28,
      color1: color,
      color2: "#ffe0a0",
      colorDead: "#3a0a05",
      sizeMin: 0.1,
      sizeMax: 0.32,
      lifeMin: 0.45,
      lifeMax: 1.0,
      speedMin: 0.6,
      speedMax: 3.2,
      gravityY: 1.6,
      radius: 0.55,
      additive: true,
    }, point.add(new Vector3(0, 0.35, 0)));
  }

  flameBurst(origin: Vector3, direction: Vector3, color = "#ff8a2a"): void {
    const ps = this.burst({
      texture: "glow",
      count: 54,
      color1: "#fff1b8",
      color2: color,
      colorDead: "#7a1f08",
      sizeMin: 0.12,
      sizeMax: 0.38,
      lifeMin: 0.24,
      lifeMax: 0.56,
      speedMin: 5,
      speedMax: 11,
      gravityY: 1.5,
      radius: 0.18,
      directed: direction,
      spread: 0.34,
      additive: true,
    }, origin.add(direction.scale(0.6)));
    ps.minAngularSpeed = -1.5;
    ps.maxAngularSpeed = 1.5;
    this.flashSphere(origin.add(direction.scale(1.1)), color, 0.24, 1.35, 0.22, 0.16);
  }

  dashBurst(point: Vector3, color = "#9fe6ff"): void {
    this.ringPulse(new Vector3(point.x, 0.05, point.z), 0.9, color, 0.28, 0.2);
    this.burst({
      texture: "spark",
      count: 12,
      color1: "#e9fbff",
      color2: color,
      sizeMin: 0.04,
      sizeMax: 0.11,
      lifeMin: 0.15,
      lifeMax: 0.35,
      speedMin: 1.5,
      speedMax: 5,
      gravityY: -1.5,
      additive: true,
    }, point.add(new Vector3(0, 0.7, 0)));
  }

  jumpBurst(point: Vector3, color = "#ffd28a"): void {
    this.ringPulse(new Vector3(point.x, 0.08, point.z), 0.65, color, 0.3, 0.2);
  }

  /** Small expanding glow sphere used for pickups and ability feedback. */
  pulseFlash(point: Vector3, color: string, size = 0.6, ttl = 0.25): void {
    this.flashSphere(point, color, size * 0.3, size, ttl, 0.55);
  }

  // -------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * (2.6 + this.shake * 2.2));

    for (let i = this.gibs.length - 1; i >= 0; i--) {
      const gib = this.gibs[i];
      gib.ttl -= dt;
      if (gib.ttl <= 0) {
        gib.mesh.dispose(false, false);
        this.gibs.splice(i, 1);
        continue;
      }
      gib.vel.y -= 18 * dt;
      gib.mesh.position.x += gib.vel.x * dt;
      gib.mesh.position.y += gib.vel.y * dt;
      gib.mesh.position.z += gib.vel.z * dt;
      if (gib.mesh.position.y <= gib.floorY) {
        gib.mesh.position.y = gib.floorY;
        if (gib.vel.y < -0.65) {
          gib.vel.y = -gib.vel.y * 0.3;
          gib.vel.x *= 0.58;
          gib.vel.z *= 0.58;
          gib.spin.scaleInPlace(0.62);
        } else {
          gib.vel.y = 0;
          gib.vel.x *= 0.78;
          gib.vel.z *= 0.78;
        }
      }
      if (gib.vel.x * gib.vel.x + gib.vel.z * gib.vel.z < 0.05 && gib.mesh.position.y <= gib.floorY + 0.002) {
        gib.spin.scaleInPlace(Math.max(0, 1 - dt * 9));
      }
      gib.mesh.rotation.x += gib.spin.x * dt;
      gib.mesh.rotation.y += gib.spin.y * dt;
      gib.mesh.rotation.z += gib.spin.z * dt;
      if (gib.ttl < 0.9) {
        const fade = Math.max(0.02, gib.ttl / 0.9);
        gib.mesh.scaling.set(gib.baseScale.x * fade, gib.baseScale.y * fade, gib.baseScale.z * fade);
      }
    }

    for (let i = this.transients.length - 1; i >= 0; i--) {
      const item = this.transients[i];
      item.ttl -= dt;
      const k = 1 - Math.max(0, item.ttl / item.maxTtl);
      const scale = item.scaleFrom + (item.scaleTo - item.scaleFrom) * (1 - Math.pow(1 - k, 2.2));
      item.mesh.scaling.setAll(scale);
      item.material.alpha = item.baseAlpha * Math.pow(1 - k, 1.3);
      if (item.ttl <= 0) {
        item.mesh.dispose(false, false);
        item.material.dispose(false, false);
        this.transients.splice(i, 1);
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tracer = this.tracers[i];
      tracer.ttl -= dt;
      tracer.mesh.alpha = Math.max(0, tracer.ttl / tracer.maxTtl) * 0.85;
      if (tracer.ttl <= 0) {
        tracer.mesh.dispose(false, false);
        this.tracers.splice(i, 1);
      }
    }

    for (let i = this.casings.length - 1; i >= 0; i--) {
      const shell = this.casings[i];
      shell.ttl -= dt;
      if (shell.ttl <= 0) {
        shell.mesh.dispose(false, false);
        this.casings.splice(i, 1);
        continue;
      }
      shell.vel.y -= 19 * dt;
      shell.mesh.position.x += shell.vel.x * dt;
      shell.mesh.position.y += shell.vel.y * dt;
      shell.mesh.position.z += shell.vel.z * dt;
      if (shell.mesh.position.y <= 0.025) {
        shell.mesh.position.y = 0.025;
        if (shell.vel.y < -0.75) {
          shell.vel.y = -shell.vel.y * 0.36;
          shell.vel.x *= 0.6;
          shell.vel.z *= 0.6;
          shell.spin.scaleInPlace(0.55);
        } else {
          shell.vel.set(0, 0, 0);
          shell.spin.scaleInPlace(Math.max(0, 1 - dt * 12));
        }
      }
      shell.mesh.rotation.x += shell.spin.x * dt;
      shell.mesh.rotation.y += shell.spin.y * dt;
      shell.mesh.rotation.z += shell.spin.z * dt;
      if (shell.ttl < 0.3) shell.mesh.scaling.setAll(Math.max(0.01, shell.ttl / 0.3));
    }

    for (let i = this.particleBursts.length - 1; i >= 0; i--) {
      const burst = this.particleBursts[i];
      burst.ttl -= dt;
      if (burst.ttl <= 0) {
        burst.system.dispose(false);
        this.particleBursts.splice(i, 1);
      }
    }
  }

  getShakeOffset(): { x: number; y: number; roll: number } {
    if (this.shake <= 0.0001) return { x: 0, y: 0, roll: 0 };
    const s = this.shake;
    return {
      x: (Math.sin(this.time * 53.1) + Math.sin(this.time * 37.7) * 0.6) * 0.012 * s,
      y: (Math.sin(this.time * 47.3 + 1.7) + Math.sin(this.time * 29.1) * 0.5) * 0.014 * s,
      roll: Math.sin(this.time * 41.3 + 0.5) * 0.02 * s,
    };
  }

  clear(): void {
    for (const item of this.transients) {
      item.mesh.dispose(false, false);
      item.material.dispose(false, false);
    }
    this.transients.length = 0;
    for (const tracer of this.tracers) tracer.mesh.dispose(false, false);
    this.tracers.length = 0;
    for (const burst of this.particleBursts) burst.system.dispose(false);
    this.particleBursts.length = 0;
    for (const gib of this.gibs) gib.mesh.dispose(false, false);
    this.gibs.length = 0;
    for (const shell of this.casings) shell.mesh.dispose(false, false);
    this.casings.length = 0;
    for (const decal of this.bloodDecals) decal.dispose(false, false);
    this.bloodDecals.length = 0;
    for (const decal of this.bulletDecals) decal.dispose(false, false);
    this.bulletDecals.length = 0;
    for (const decal of this.scorchDecals) decal.dispose(false, false);
    this.scorchDecals.length = 0;
    this.shake = 0;
  }

  dispose(): void {
    this.clear();
    for (const material of this.gibMaterials.values()) material.dispose(false, false);
    this.gibMaterials.clear();
    for (const material of this.decalMaterials.values()) material.dispose(false, false);
    this.decalMaterials.clear();
    for (const material of this.impactMaterials.values()) material.dispose(false, false);
    this.impactMaterials.clear();
    for (const material of this.casingMaterials.values()) material.dispose(false, false);
    this.casingMaterials.clear();
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private decalMaterial(color: string, variant: number): StandardMaterial {
    const key = `${color}|${variant}`;
    let material = this.decalMaterials.get(key);
    if (!material) {
      material = new StandardMaterial(`bloodDecalMat_${variant}`, this.scene);
      material.disableLighting = true;
      material.diffuseTexture = getBloodDecalTexture(this.scene, variant);
      material.diffuseColor = Color3.FromHexString(color);
      material.emissiveColor = Color3.FromHexString(color).scale(0.06);
      material.specularColor = Color3.Black();
      material.useAlphaFromDiffuseTexture = true;
      material.alpha = 0.92;
      material.backFaceCulling = false;
      material.disableDepthWrite = true;
      this.decalMaterials.set(key, material);
    }
    return material;
  }

  private impactMaterial(kind: ImpactDecalKind, variant: number, tint: string, glow: boolean): StandardMaterial {
    const key = `${kind}|${variant}|${tint}|${glow ? 1 : 0}`;
    let material = this.impactMaterials.get(key);
    if (!material) {
      material = new StandardMaterial(`impactDecalMat_${kind}_${variant}`, this.scene);
      material.diffuseTexture = getImpactDecalTexture(this.scene, kind, variant);
      material.diffuseColor = Color3.White();
      // Bullet decals are lit so their dark crater and metal rim keep texture contrast;
      // scorch masks are white and unlit so the tint reads as soot or plasma glow.
      material.disableLighting = kind !== "bullet";
      material.emissiveColor =
        kind === "bullet" ? new Color3(0.12, 0.12, 0.12) : Color3.FromHexString(tint).scale(glow ? 1.25 : 1);
      material.specularColor = Color3.Black();
      material.maxSimultaneousLights = 4;
      material.useAlphaFromDiffuseTexture = true;
      material.alpha = 0.94;
      material.backFaceCulling = false;
      material.disableDepthWrite = true;
      this.impactMaterials.set(key, material);
    }
    return material;
  }

  private casingMaterial(color: string): StandardMaterial {
    let material = this.casingMaterials.get(color);
    if (!material) {
      material = new StandardMaterial(`casingMat_${color}`, this.scene);
      material.diffuseColor = Color3.FromHexString(color);
      material.emissiveColor = Color3.FromHexString(color).scale(0.16);
      material.specularColor = Color3.FromHexString(color).scale(0.7);
      material.specularPower = 64;
      material.maxSimultaneousLights = 4;
      this.casingMaterials.set(color, material);
    }
    return material;
  }

  private placeDecal(
    pool: Mesh[],
    max: number,
    name: string,
    material: StandardMaterial,
    point: Vector3,
    normal: Vector3,
    size: number,
    offset: number,
    stretchMinX: number,
    stretchRangeX: number,
    stretchMinY: number,
    stretchRangeY: number,
  ): void {
    const n = normal.lengthSquared() > 1e-6 ? normal.clone().normalize() : UP_AXIS.clone();
    const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, this.scene);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.receiveShadows = false;
    mesh.position.copyFrom(point).addInPlace(n.scale(offset));
    const rotation = new Quaternion();
    Quaternion.FromUnitVectorsToRef(Z_AXIS, n, rotation);
    mesh.rotationQuaternion = rotation;
    mesh.rotate(Axis.Z, Math.random() * TAU, Space.LOCAL);
    mesh.scaling.set(
      size * (stretchMinX + Math.random() * stretchRangeX),
      size * (stretchMinY + Math.random() * stretchRangeY),
      1,
    );
    pool.push(mesh);
    while (pool.length > max) pool.shift()?.dispose(false, false);
  }

  private impactDust(point: Vector3, normal: Vector3): void {
    const n = normal.clone().normalize();
    this.burst(
      {
        texture: "smoke",
        count: 3,
        color1: "#8a8177",
        color2: "#4a433c",
        colorDead: "#1c1916",
        sizeMin: 0.06,
        sizeMax: 0.16,
        lifeMin: 0.18,
        lifeMax: 0.4,
        speedMin: 0.8,
        speedMax: 2.4,
        gravityY: -2.5,
        directed: n,
        spread: 0.7,
        additive: false,
      },
      point.add(n.scale(0.05)),
    );
  }

  private gibMaterial(color: string, kind: "meat" | "bone" | "armor"): StandardMaterial {
    const key = `${kind}|${color}`;
    let material = this.gibMaterials.get(key);
    if (!material) {
      material = new StandardMaterial(`gibMat_${kind}`, this.scene);
      const base = Color3.FromHexString(kind === "meat" ? mixHex(color, "#1a0202", 0.24) : color);
      material.diffuseColor = base;
      material.emissiveColor = base.scale(kind === "meat" ? 0.12 : 0.07);
      material.specularColor = kind === "bone" ? new Color3(0.16, 0.14, 0.11) : new Color3(0.05, 0.045, 0.045);
      material.specularPower = 22;
      material.maxSimultaneousLights = 4;
      this.gibMaterials.set(key, material);
    }
    return material;
  }

  private spawnGib(
    kind: GibKind,
    color: string,
    position: Vector3,
    velocity: Vector3,
    size: number,
    ttl: number,
  ): void {
    if (this.gibs.length >= MAX_GIBS) {
      const oldest = this.gibs.shift();
      oldest?.mesh.dispose(false, false);
    }
    const scene = this.scene;
    let mesh: Mesh;
    let materialKind: "meat" | "bone" | "armor" = "meat";
    let materialColor = color;
    let scaleX = size;
    let scaleY = size;
    let scaleZ = size;
    if (kind === "bone") {
      mesh = MeshBuilder.CreateCylinder("gibBone", { height: 1, diameterTop: 0.08, diameterBottom: 0.24, tessellation: 4 }, scene);
      materialKind = "bone";
      materialColor = "#cbb58f";
      scaleX = size * 0.86;
      scaleY = size * 1.5;
      scaleZ = size * 0.86;
    } else if (kind === "armor") {
      mesh = MeshBuilder.CreateBox("gibArmor", { size: 1 }, scene);
      materialKind = "armor";
      scaleX = size * (0.42 + Math.random() * 0.32);
      scaleY = size * (0.26 + Math.random() * 0.24);
      scaleZ = size * (0.76 + Math.random() * 0.4);
    } else if (kind === "head") {
      mesh = MeshBuilder.CreateSphere("gibHead", { diameter: 1, segments: 4 }, scene);
      scaleX = size * 1.05;
      scaleY = size * 0.95;
      scaleZ = size * 1.05;
    } else if (kind === "jaw") {
      mesh = MeshBuilder.CreateSphere("gibJaw", { diameter: 1, segments: 3 }, scene);
      scaleX = size * 0.95;
      scaleY = size * 0.52;
      scaleZ = size * 1.1;
    } else if (kind === "limb") {
      mesh = MeshBuilder.CreateSphere("gibLimb", { diameter: 1, segments: 3 }, scene);
      scaleX = size * 0.62;
      scaleY = size * 1.5;
      scaleZ = size * 0.62;
    } else if (kind === "leg") {
      mesh = MeshBuilder.CreateSphere("gibLeg", { diameter: 1, segments: 3 }, scene);
      scaleX = size * 0.72;
      scaleY = size * 1.7;
      scaleZ = size * 0.72;
    } else {
      mesh = MeshBuilder.CreateSphere("gibMeat", { diameter: 1, segments: 2 }, scene);
      scaleX = size * (0.9 + Math.random() * 0.4);
      scaleY = size * (0.62 + Math.random() * 0.42);
      scaleZ = size * (0.84 + Math.random() * 0.36);
    }
    const material = this.gibMaterial(materialColor, materialKind);
    mesh.material = material;
    mesh.isPickable = false;
    mesh.position.copyFrom(position);
    mesh.scaling.set(scaleX, scaleY, scaleZ);
    mesh.rotation.set(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU);
    const baseScale = new Vector3(scaleX, scaleY, scaleZ);
    this.gibs.push({
      mesh,
      vel: velocity.clone(),
      spin: new Vector3((Math.random() - 0.5) * 11, (Math.random() - 0.5) * 11, (Math.random() - 0.5) * 11),
      ttl,
      floorY: 0.09 + Math.min(0.38, size * 0.36),
      baseScale,
    });
  }

  private flashSphere(point: Vector3, color: string, fromScale: number, toScale: number, ttl: number, alpha: number, additive = false): void {
    const sphere = MeshBuilder.CreateSphere("flash", { diameter: 1, segments: 8 }, this.scene);
    const material = flashMaterial(this.scene, "flashMat", color, alpha, additive);
    sphere.material = material;
    sphere.position.copyFrom(point);
    sphere.scaling.setAll(fromScale);
    sphere.isPickable = false;
    sphere.alwaysSelectAsActiveMesh = true;
    this.transients.push({ mesh: sphere, material, ttl, maxTtl: ttl, scaleFrom: fromScale, scaleTo: toScale, baseAlpha: alpha });
  }

  private burst(options: BurstOptions, point: Vector3): ParticleSystem {
    const system = new ParticleSystem("fx", Math.max(4, options.count * 2), this.scene);
    system.particleTexture = getParticleTexture(this.scene, options.texture);
    system.emitter = point.clone();
    const radius = options.radius ?? 0.08;
    system.minEmitBox = new Vector3(-radius, -radius, -radius);
    system.maxEmitBox = new Vector3(radius, radius, radius);
    system.color1 = toColor4(options.color1, 1);
    system.color2 = toColor4(options.color2 ?? options.color1, 1);
    system.colorDead = toColor4(options.colorDead ?? "#000000", 0);
    system.minSize = options.sizeMin;
    system.maxSize = options.sizeMax;
    system.minLifeTime = options.lifeMin;
    system.maxLifeTime = options.lifeMax;
    system.emitRate = 0;
    system.manualEmitCount = options.count;
    system.blendMode = options.additive === false ? ParticleSystem.BLENDMODE_STANDARD : ParticleSystem.BLENDMODE_ADD;
    if (options.directed) {
      const dir = options.directed.clone().normalize();
      const spread = options.spread ?? 0.3;
      const helper = Math.abs(dir.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
      const right = Vector3.Cross(dir, helper).normalize();
      const up = Vector3.Cross(right, dir).normalize();
      const minDir = dir.add(right.scale(-spread)).add(up.scale(-spread)).normalize();
      const maxDir = dir.add(right.scale(spread)).add(up.scale(spread)).normalize();
      system.direction1 = minDir;
      system.direction2 = maxDir;
    } else {
      system.direction1 = new Vector3(-1, -1, -1);
      system.direction2 = new Vector3(1, 1, 1);
    }
    system.minEmitPower = options.speedMin;
    system.maxEmitPower = options.speedMax;
    system.gravity = new Vector3(0, options.gravityY ?? 0, 0);
    system.updateSpeed = 0.016;
    system.start();
    this.particleBursts.push({ system, ttl: options.lifeMax + 0.4 });
    return system;
  }
}
