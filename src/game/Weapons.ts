import { FreeCamera, Scene, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import type { InputFrame } from "../core/Input";
import { AMMO_DEFS, CONTENT } from "./content";
import type { Enemy } from "./Enemy";
import type { EffectsSystem } from "./Effects";
import type { GoreNest } from "./GoreNest";
import { ammoCapacity } from "./loadout";
import type { Player } from "./Player";
import type { ProjectileStyle, ProjectileSystem } from "./Projectiles";
import type {
  AltFireDef,
  AmmoType,
  HitInfo,
  WeaponDef,
  WeaponId,
} from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";
import { createWeaponModel, type WeaponModel } from "./world/WeaponModels";
import { getActiveSkin } from "./world/Skins";
import type { GameEventMap } from "./types";

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);
const MUZZLE_FLASH_TIME = 0.06;
const SWITCH_DURATION = 0.28;
const HOOK_CONE_COS = Math.cos(24 * DEG);
const AUTO_WEAPON_IDS: WeaponId[] = ["shotgun", "heavyCannon", "plasma", "superShotgun", "rocket"];

export interface WeaponUpdateContext {
  world: ArenaRuntime | null;
  enemies: Enemy[];
  nest: GoreNest | null;
}

interface WeaponRuntime {
  def: WeaponDef;
  model: WeaponModel;
  recoil: number;
  flashTimer: number;
  flashSpin: number;
}

interface HitscanHit {
  type: "world" | "enemy" | "nest";
  distance: number;
  point: Vector3;
  normal?: Vector3;
  enemy?: Enemy;
  nest?: GoreNest;
  weakPointId?: string;
  weakPointLabel?: string;
}

interface HitscanOptions {
  damage: number;
  pellets: number;
  spread: number;
  maxRange: number;
  falloff: number;
  color: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function raySphere(origin: Vector3, direction: Vector3, center: Vector3, radius: number): number | null {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const b = ox * direction.x + oy * direction.y + oz * direction.z;
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t < 0) t = -b + root;
  return t >= 0 ? t : null;
}

function spreadDirection(base: Vector3, degrees: number): Vector3 {
  if (degrees <= 0.001) return base.clone();
  const angle = Math.random() * Math.PI * 2;
  const radius = Math.sqrt(Math.random()) * Math.tan(degrees * DEG * 0.5);
  const helper = Math.abs(base.y) > 0.95 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
  const right = Vector3.Cross(helper, base).normalize();
  const up = Vector3.Cross(base, right).normalize();
  return base
    .add(right.scale(Math.cos(angle) * radius))
    .add(up.scale(Math.sin(angle) * radius))
    .normalize();
}

function rotateAroundY(dir: Vector3, radians: number): Vector3 {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return new Vector3(dir.x * c - dir.z * s, dir.y, dir.x * s + dir.z * c).normalize();
}

/**
 * Arsenal runtime: viewmodels, primary/alt fire, hitscan/projectile dispatch, ammo,
 * weapon switching and wheel-facing state.
 */
export class WeaponSystem {
  currentId: WeaponId = "shotgun";
  /** Optional haptics bridge (set by Game to respect the vibration setting). */
  rumble: ((strong: number, weak: number, ms: number) => void) | null = null;

  private unlocked: WeaponId[] = ["shotgun", "heavyCannon"];
  private readonly runtimes = new Map<WeaponId, WeaponRuntime>();
  private readonly ammoState: Record<AmmoType, number> = { shells: 24, bullets: 80, cells: 160, rockets: 16 };
  private readonly altCooldownState: Record<WeaponId, number> = {
    shotgun: 0,
    heavyCannon: 0,
    plasma: 0,
    superShotgun: 0,
    rocket: 0,
  };
  private cooldown = 0;
  private switching = false;
  private switchTimer = 0;
  private time = 0;
  private bobTime = 0;
  private swayX = 0;
  private swayY = 0;
  private emptyMessageCooldown = 0;
  private hookMessageCooldown = 0;
  private viewmodelVisible = true;
  private previousId: WeaponId | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly camera: FreeCamera,
    private readonly player: Player,
    private readonly effects: EffectsSystem,
    private readonly audio: AudioSystem,
    private readonly projectiles: ProjectileSystem,
    private readonly bus: EventBus<GameEventMap>,
  ) {
    for (const def of CONTENT.weapons.list()) {
      const model = createWeaponModel(scene, def.viewmodel, getActiveSkin().weaponStyle ?? "classic");
      model.root.parent = camera;
      model.root.position.set(model.rest.x, model.rest.y, model.rest.z);
      model.root.rotation.set(0, 0, 0);
      model.root.scaling.setAll(model.scale);
      model.root.setEnabled(def.id === this.currentId);
      this.runtimes.set(def.id, { def, model, recoil: 0, flashTimer: 0, flashSpin: 0 });
    }
    this.ammoState.shells = this.getMaxAmmo("shells");
    this.ammoState.bullets = this.getMaxAmmo("bullets");
    this.ammoState.cells = this.getMaxAmmo("cells");
    this.ammoState.rockets = this.getMaxAmmo("rockets");
  }

  // -------------------------------------------------------------------------
  // State / HUD accessors
  // -------------------------------------------------------------------------

  get currentDef(): WeaponDef {
    return CONTENT.weapons.get(this.currentId);
  }

  get isSwitching(): boolean {
    return this.switching;
  }

  get ammo(): Record<AmmoType, number> {
    return this.ammoState;
  }

  getMaxAmmo(type: AmmoType): number {
    return ammoCapacity(AMMO_DEFS[type].max, this.player.loadout);
  }

  getUnlockedDefs(): WeaponDef[] {
    return this.unlocked.map((id) => CONTENT.weapons.get(id)).sort((a, b) => a.slot - b.slot);
  }

  getAltCooldown(id: WeaponId): number {
    return Math.max(0, this.altCooldownState[id] ?? 0);
  }

  getReloadFraction(): number {
    const def = this.currentDef;
    return Math.max(0, this.cooldown * def.fireRate);
  }

  /** Clamp ammo after a capacity-changing upgrade. */
  refreshCapacities(): void {
    for (const type of Object.keys(AMMO_DEFS) as AmmoType[]) {
      this.ammoState[type] = Math.min(this.ammoState[type], this.getMaxAmmo(type));
    }
  }

  setUnlocked(ids: string[], selectIfMissing = true): void {
    const valid = new Set<string>(AUTO_WEAPON_IDS);
    const unique: WeaponId[] = [];
    for (const id of ids) {
      if (valid.has(id) && !unique.includes(id as WeaponId)) unique.push(id as WeaponId);
    }
    for (const id of AUTO_WEAPON_IDS) {
      if (id === "shotgun" || id === "heavyCannon" || unique.includes(id)) {
        if (!unique.includes(id)) unique.push(id);
      }
    }
    this.unlocked = unique.sort((a, b) => CONTENT.weapons.get(a).slot - CONTENT.weapons.get(b).slot);
    if (selectIfMissing && !this.unlocked.includes(this.currentId)) {
      this.currentId = this.unlocked[0] ?? "shotgun";
      this.previousId = null;
      this.switching = false;
    }
    if (this.previousId && !this.unlocked.includes(this.previousId)) this.previousId = null;
    this.syncModelVisibility();
    this.bus.emit("weaponChanged", { weapon: this.currentId });
  }

  /** Called at the start of each arena: full ammo, ready weapon, cleared cooldowns. */
  onArenaStart(ids?: string[]): void {
    if (ids) this.setUnlocked(ids, true);
    for (const type of Object.keys(AMMO_DEFS) as AmmoType[]) {
      this.ammoState[type] = this.getMaxAmmo(type);
    }
    for (const id of Object.keys(this.altCooldownState) as WeaponId[]) this.altCooldownState[id] = 0;
    this.cooldown = 0;
    this.switching = false;
    this.switchTimer = 0;
    this.emptyMessageCooldown = 0;
    this.hookMessageCooldown = 0;
    this.viewmodelVisible = true;
    this.previousId = null;
    const rt = this.runtimes.get(this.currentId);
    if (rt) {
      rt.recoil = 0;
      rt.flashTimer = 0;
      rt.model.flash.setEnabled(false);
    }
    this.syncModelVisibility();
    this.applyViewmodelPose(0, 0, 0, false);
    this.bus.emit("weaponChanged", { weapon: this.currentId });
  }

  /** Hides the first-person weapon (menus, victory orbit). */
  setViewmodelVisible(visible: boolean): void {
    this.viewmodelVisible = visible;
    this.syncModelVisibility();
  }

  needsAmmo(payload: Partial<Record<AmmoType, number>>): boolean {
    for (const type of Object.keys(payload) as AmmoType[]) {
      if ((payload[type] ?? 0) > 0 && this.ammoState[type] < this.getMaxAmmo(type)) return true;
    }
    return false;
  }

  addAmmo(payload: Partial<Record<AmmoType, number>>): number {
    let applied = 0;
    for (const type of Object.keys(payload) as AmmoType[]) {
      const max = this.getMaxAmmo(type);
      const next = Math.min(max, this.ammoState[type] + (payload[type] ?? 0));
      applied += next - this.ammoState[type];
      this.ammoState[type] = next;
    }
    return applied;
  }

  setCurrent(id: WeaponId): void {
    if (id === this.currentId || !this.unlocked.includes(id)) return;
    this.previousId = this.currentId;
    this.currentId = id;
    this.switching = true;
    this.switchTimer = 0;
    this.cooldown = Math.max(this.cooldown, 0.12);
    this.audio.playSfx("weaponSwitch", { volume: 0.55 });
    this.syncModelVisibility();
    this.bus.emit("weaponChanged", { weapon: id });
  }

  /** Quick-tap weapon wheel: return to the previously equipped weapon (or cycle back). */
  switchToPrevious(): void {
    if (this.previousId && this.previousId !== this.currentId && this.unlocked.includes(this.previousId)) {
      this.setCurrent(this.previousId);
      return;
    }
    this.cycle(-1);
  }

  private equipSlot(slot: number): void {
    const def = this.unlocked.map((id) => CONTENT.weapons.get(id)).find((entry) => entry.slot === slot);
    if (def) this.setCurrent(def.id);
  }

  private cycle(direction: number): void {
    const defs = this.getUnlockedDefs();
    if (defs.length <= 1) return;
    const index = defs.findIndex((entry) => entry.id === this.currentId);
    const next = defs[(index + direction + defs.length) % defs.length];
    this.setCurrent(next.id);
  }

  // -------------------------------------------------------------------------
  // Update loop
  // -------------------------------------------------------------------------

  update(dt: number, frame: InputFrame, allowInput: boolean, ctx: WeaponUpdateContext): void {
    this.time += dt;
    this.emptyMessageCooldown = Math.max(0, this.emptyMessageCooldown - dt);
    this.hookMessageCooldown = Math.max(0, this.hookMessageCooldown - dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    for (const id of Object.keys(this.altCooldownState) as WeaponId[]) {
      this.altCooldownState[id] = Math.max(0, this.altCooldownState[id] - dt);
    }
    for (const rt of this.runtimes.values()) {
      rt.recoil *= Math.exp(-dt * 12);
      if (rt.flashTimer > 0) rt.flashTimer = Math.max(0, rt.flashTimer - dt);
    }
    if (this.switching) {
      this.switchTimer += dt;
      if (this.switchTimer >= SWITCH_DURATION) {
        this.switching = false;
        this.switchTimer = 0;
      }
    }

    const rt = this.runtimes.get(this.currentId);
    if (rt) {
      rt.model.flash.setEnabled(rt.flashTimer > 0);
      if (rt.flashTimer > 0) {
        const k = rt.flashTimer / MUZZLE_FLASH_TIME;
        rt.model.flash.rotation.z = rt.flashSpin;
        rt.model.flash.scaling.setAll(0.75 + k * 0.55);
      }
    }

    if (allowInput && !this.switching) {
      let switched = false;
      if (frame.weaponSlot !== null) {
        this.equipSlot(frame.weaponSlot);
        switched = true;
      } else if (frame.nextPressed) {
        this.cycle(1);
        switched = true;
      } else if (frame.prevPressed) {
        this.cycle(-1);
        switched = true;
      }
      if (switched) {
        this.updateViewmodel(dt, frame, allowInput);
        return;
      }
    }

    if (allowInput && rt && ctx.world && !this.switching) {
      const def = rt.def;
      if (frame.altFirePressed) {
        this.tryAltFire(def, rt, ctx);
      }
      const wantsPrimary = def.auto ? frame.fire || frame.firePressed : frame.firePressed;
      if (wantsPrimary && this.cooldown <= 0) {
        this.firePrimary(def, rt, ctx);
      }
    }

    this.updateViewmodel(dt, frame, allowInput);
  }

  private updateViewmodel(dt: number, frame: InputFrame, allowInput: boolean): void {
    if (!this.viewmodelVisible) {
      for (const runtime of this.runtimes.values()) {
        if (runtime.model.root.isEnabled()) runtime.model.root.setEnabled(false);
      }
      return;
    }
    const speed = Math.hypot(this.player.velocity.x, this.player.velocity.z);
    const moving = this.player.onGround && !this.player.dead ? clamp(speed / 9.6, 0, 1.15) : 0;
    this.bobTime += dt * (6.4 + Math.min(speed, 12) * 0.5);
    const swayTargetX = allowInput ? clamp(-frame.lookX * 0.00038, -0.014, 0.014) : 0;
    const swayTargetY = allowInput ? clamp(-frame.lookY * 0.00034, -0.012, 0.012) : 0;
    this.swayX += (swayTargetX - this.swayX) * Math.min(1, dt * 9);
    this.swayY += (swayTargetY - this.swayY) * Math.min(1, dt * 9);

    // Hide non-current models and reset flash.
    for (const runtime of this.runtimes.values()) {
      if (runtime.def.id !== this.currentId) {
        if (runtime.model.root.isEnabled()) runtime.model.root.setEnabled(false);
      }
    }
    const rt = this.runtimes.get(this.currentId);
    if (!rt) return;
    rt.model.root.setEnabled(true);
    this.applyViewmodelPose(dt, moving, allowInput ? frame.moveX : 0, allowInput);
  }

  private applyViewmodelPose(dt: number, moving: number, _strafe: number, _allowInput: boolean): void {
    const rt = this.runtimes.get(this.currentId);
    if (!rt) return;
    const model = rt.model;
    const switchT = this.switching ? clamp(this.switchTimer / SWITCH_DURATION, 0, 1) : 1;
    const raise = this.switching ? -(1 - (1 - Math.pow(1 - switchT, 2))) * 0.42 : 0;
    const kick = Math.min(2.8, rt.recoil);
    const bobX = Math.cos(this.bobTime) * 0.009 * moving;
    const bobY = Math.abs(Math.sin(this.bobTime)) * 0.008 * moving;
    model.root.position.set(
      model.rest.x + this.swayX + bobX,
      model.rest.y + this.swayY - bobY + raise + kick * 0.012,
      model.rest.z - kick * 0.085,
    );
    model.root.rotation.set(
      -kick * 0.068 + this.swayY * 0.8 + Math.sin(this.bobTime * 2) * 0.006 * moving,
      this.swayX * 0.9,
      Math.sin(this.bobTime) * 0.018 * moving + this.swayX * 0.7,
    );
  }

  private syncModelVisibility(): void {
    for (const runtime of this.runtimes.values()) {
      runtime.model.root.setEnabled(this.viewmodelVisible && runtime.def.id === this.currentId);
      runtime.model.flash.setEnabled(false);
    }
  }

  // -------------------------------------------------------------------------
  // Primary fire
  // -------------------------------------------------------------------------

  private firePrimary(def: WeaponDef, rt: WeaponRuntime, ctx: WeaponUpdateContext): boolean {
    if (this.cooldown > 0 || !ctx.world) return false;
    const ammoType = def.ammoType;
    if (this.ammoState[ammoType] < def.ammoCost) {
      this.reportEmpty(def);
      return false;
    }
    this.ammoState[ammoType] -= def.ammoCost;
    this.cooldown = 1 / def.fireRate;
    this.applyKick(def, 1);
    this.audio.playSfx(def.sfx, { volume: 0.86 });
    this.showMuzzleFlash(rt, def.color, 1);

    if (def.kind === "hitscan") {
      this.fireHitscan(
        def,
        {
          damage: def.damage,
          pellets: def.pellets,
          spread: def.spread,
          maxRange: def.maxRange,
          falloff: def.falloff,
          color: def.color,
        },
        ctx,
      );
    } else {
      const origin = this.player.aimOrigin();
      const dir = this.player.aimDirection();
      this.spawnPlayerProjectile(def, origin.add(dir.scale(0.55)), dir, {
        speed: def.projectileSpeed ?? 40,
        damage: def.damage,
        radius: def.projectileRadius ?? 0.2,
        style: def.id === "plasma" ? "plasma" : "rocket",
        color: def.projectileColor ?? def.color,
        splashDamage: def.splashDamage,
        splashRadius: def.splashRadius,
        life: Math.max(1, def.maxRange / (def.projectileSpeed ?? 40)),
        gravity: 0,
      });
    }
    return true;
  }

  private fireHitscan(def: WeaponDef, options: HitscanOptions, ctx: WeaponUpdateContext): void {
    const world = ctx.world;
    if (!world) return;
    this.ejectCasing(def);
    const origin = this.player.aimOrigin();
    const base = this.player.aimDirection();
    const rt = this.runtimes.get(this.currentId);
    if (rt) {
      rt.model.root.computeWorldMatrix(true);
      rt.model.muzzle.computeWorldMatrix(true);
    }
    const muzzle = rt ? rt.model.muzzle.getAbsolutePosition().clone() : origin.clone();
    const tracerLimit = options.pellets > 4 ? 4 : options.pellets;
    const markScale = options.damage > 100 ? 1.55 : 1;
    let hitAny = false;
    let weakAny = false;
    let killAny = false;
    let nestKilled = false;
    let firstImpactPoint: Vector3 | null = null;
    let firstImpactKind: "metal" | "flesh" = "metal";
    let firstImpactNormal: Vector3 | undefined;
    let firstFleshColor: string | null = null;
    const fx = { effects: this.effects, audio: this.audio };

    for (let i = 0; i < options.pellets; i++) {
      const dir = spreadDirection(base, options.spread);
      const hit = this.findHitscan(origin, dir, options.maxRange, world, ctx.enemies, ctx.nest);
      const endPoint = hit ? hit.point : origin.add(dir.scale(options.maxRange));
      if (i < tracerLimit) this.effects.tracer(muzzle, endPoint, options.color);
      if (!hit) continue;

      if (hit.type === "enemy" && hit.enemy) {
        const falloff = options.falloff > 0 ? 1 - clamp(hit.distance / options.maxRange, 0, 1) * options.falloff : 1;
        const damage = options.damage * falloff * this.player.loadout.damageMultiplier;
        const info: HitInfo = {
          weakPointId: hit.weakPointId,
          weakPointLabel: hit.weakPointLabel,
          point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
          direction: { x: dir.x, y: dir.y, z: dir.z },
          source: "hitscan",
        };
        hit.enemy.takeDamage(damage, info, fx);
        hitAny = true;
        if (hit.weakPointId) weakAny = true;
        if (!hit.enemy.alive) killAny = true;
        if (!firstImpactPoint) {
          firstImpactPoint = hit.point;
          firstImpactKind = "flesh";
          firstFleshColor = hit.enemy.bloodColor;
        }
      } else if (hit.type === "nest" && hit.nest) {
        const damage = options.damage * this.player.loadout.damageMultiplier;
        const wasAlive = hit.nest.alive;
        hit.nest.takeDamage(damage, hit.point, fx);
        hitAny = true;
        nestKilled = wasAlive && !hit.nest.alive;
        if (!firstImpactPoint) {
          firstImpactPoint = hit.point;
          firstImpactKind = "flesh";
          firstFleshColor = "#ff4a44";
        }
      } else {
        const normal = hit.normal ?? UP;
        if (!firstImpactPoint) {
          firstImpactPoint = hit.point;
          firstImpactKind = "metal";
          firstImpactNormal = normal;
        } else {
          this.effects.bulletMark(hit.point, normal, markScale);
        }
      }
    }

    if (hitAny) {
      this.bus.emit("hitmarker", { weak: weakAny, kill: killAny || nestKilled });
    }
    if (firstImpactPoint) {
      if (firstImpactKind === "flesh") this.effects.impact(firstImpactPoint, firstFleshColor ?? "#b0241b", "flesh");
      else this.effects.impact(firstImpactPoint, options.color, "metal", firstImpactNormal, markScale);
    }
  }

  private ejectCasing(def: WeaponDef): void {
    const forward = this.player.aimDirection();
    const right = Vector3.Cross(UP, forward);
    if (right.lengthSquared() < 1e-4) right.set(1, 0, 0);
    else right.normalize();
    const origin = this.player
      .aimOrigin()
      .add(right.scale(0.24))
      .addInPlace(UP.scale(-0.16))
      .addInPlace(forward.scale(0.32));
    const velocity = right
      .scale(1.9 + Math.random() * 1.0)
      .addInPlace(UP.scale(1.0 + Math.random() * 0.7))
      .addInPlace(forward.scale(-0.2));
    velocity.x += this.player.velocity.x * 0.75;
    velocity.z += this.player.velocity.z * 0.75;
    const color = def.ammoType === "shells" ? "#b83a26" : "#d8a441";
    this.effects.ejectCasing(origin, velocity, color);
  }

  private findHitscan(
    origin: Vector3,
    dir: Vector3,
    maxRange: number,
    world: ArenaRuntime,
    enemies: Enemy[],
    nest: GoreNest | null,
  ): HitscanHit | null {
    let bestT = maxRange;
    let best: HitscanHit | null = null;
    const worldHit = world.raycast(origin, dir, maxRange);
    if (worldHit) {
      bestT = worldHit.distance;
      best = {
        type: "world",
        distance: worldHit.distance,
        point: new Vector3(worldHit.x, worldHit.y, worldHit.z),
        normal: new Vector3(worldHit.nx, worldHit.ny, worldHit.nz),
      };
    }

    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      const bodyT = raySphere(origin, dir, enemy.center(), enemy.bodyRadius);
      let weakT: number | null = null;
      let weakEntry: { id: string; label: string } | null = null;
      for (const wp of enemy.weakPoints) {
        if (wp.destroyed) continue;
        const t = raySphere(origin, dir, enemy.worldWeakPoint(wp), wp.def.radius);
        if (t !== null && t <= maxRange && (weakT === null || t < weakT)) {
          weakT = t;
          weakEntry = { id: wp.def.id, label: wp.def.label };
        }
      }
      const candidateT = weakT !== null ? weakT : bodyT;
      if (candidateT === null || candidateT >= bestT) continue;
      bestT = candidateT;
      best = {
        type: "enemy",
        distance: candidateT,
        point: origin.add(dir.scale(candidateT)),
        enemy,
        weakPointId: weakT !== null ? weakEntry?.id : undefined,
        weakPointLabel: weakT !== null ? weakEntry?.label : undefined,
      };
    }

    if (nest && nest.alive) {
      const t = raySphere(origin, dir, nest.center(), nest.radius);
      if (t !== null && t < bestT) {
        bestT = t;
        best = { type: "nest", distance: t, point: origin.add(dir.scale(t)), nest };
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Alt fire
  // -------------------------------------------------------------------------

  private tryAltFire(def: WeaponDef, rt: WeaponRuntime, ctx: WeaponUpdateContext): boolean {
    const alt = def.alt;
    if (!ctx.world) return false;
    if ((this.altCooldownState[def.id] ?? 0) > 0) return false;

    if (alt.kind === "meathook") {
      const target = this.findMeathookTarget(ctx.world, ctx.enemies, alt.range ?? 24);
      if (!target) {
        this.reportNoHookTarget();
        return false;
      }
      this.altCooldownState[def.id] = alt.cooldown;
      this.cooldown = Math.max(this.cooldown, 0.24);
      this.audio.playSfx("meathook", { volume: 0.88 });
      this.effects.tracer(this.player.eyePosition(), target.center(), alt.color ?? "#ffb02e");
      this.effects.pulseFlash(target.center(), alt.color ?? "#ffb02e", 1.1, 0.22);
      this.applyKick(def, 0.65);
      this.showMuzzleFlash(rt, alt.color ?? "#ffb02e", 0.8);

      // Doom Eternal base Meathook only pulls the Slayer; no damage, no ignite, no hitmarker.
      const dx = target.pos.x - this.player.pos.x;
      const dz = target.pos.z - this.player.pos.z;
      const distance = Math.hypot(dx, dz);
      this.player.startPull(dx, dz, Math.max(0, distance - target.radius - 1.35));
      this.player.kickFov(0.085);
      this.effects.ringPulse(this.player.pos, 1.5, alt.color ?? "#ffb02e", 0.3, 0.2);
      this.audio.playSfx("hitWeak", { volume: 0.6, rate: 0.8 });
      this.rumble?.(0.55, 0.45, 110);
      return true;
    }

    if (this.ammoState[def.ammoType] < alt.ammoCost) {
      this.reportEmpty(def);
      return false;
    }
    this.ammoState[def.ammoType] -= alt.ammoCost;
    this.altCooldownState[def.id] = alt.cooldown;
    this.cooldown = Math.max(this.cooldown, 0.24);

    const origin = this.player.aimOrigin();
    const aim = this.player.aimDirection();
    const color = alt.color ?? def.color;

    switch (alt.kind) {
      case "projectile": {
        this.applyKick(def, 0.9);
        this.audio.playSfx("altGrenade", { volume: 0.85 });
        this.showMuzzleFlash(rt, color, 1.15);
        this.spawnPlayerProjectile(def, origin.add(aim.scale(0.55)), aim, {
          speed: alt.projectileSpeed ?? 30,
          damage: alt.damage ?? 90,
          radius: 0.17,
          style: "grenade",
          color,
          splashDamage: alt.splashDamage ?? 90,
          splashRadius: alt.splashRadius ?? 4.5,
          life: 2.4,
          gravity: 7,
        });
        break;
      }
      case "precision": {
        this.applyKick(def, 1.55, 1.25);
        this.audio.playSfx("precision", { volume: 0.95 });
        this.showMuzzleFlash(rt, color, 1.45);
        this.fireHitscan(
          def,
          {
            damage: alt.damage ?? 360,
            pellets: 1,
            spread: 0,
            maxRange: alt.range ?? 90,
            falloff: 0,
            color,
          },
          ctx,
        );
        break;
      }
      case "blast": {
        this.applyBlastAlt(def, rt, alt, ctx, color);
        break;
      }
      case "salvo": {
        this.applyKick(def, 1.5, 1.3);
        this.audio.playSfx("salvo", { volume: 0.95 });
        this.showMuzzleFlash(rt, color, 1.25);
        for (const offset of [-0.16, 0, 0.16]) {
          const dir = rotateAroundY(aim, offset);
          this.spawnPlayerProjectile(def, origin.add(dir.scale(0.5)), dir, {
            speed: alt.projectileSpeed ?? 34,
            damage: alt.damage ?? 60,
            radius: 0.22,
            style: "rocket",
            color,
            splashDamage: alt.splashDamage ?? 100,
            splashRadius: alt.splashRadius ?? 4.8,
            life: 3,
            gravity: 0,
          });
        }
        break;
      }
      default:
        break;
    }
    return true;
  }

  private applyBlastAlt(
    def: WeaponDef,
    rt: WeaponRuntime,
    alt: AltFireDef,
    ctx: WeaponUpdateContext,
    color: string,
  ): void {
    const radius = alt.radius ?? 6.5;
    const forward = this.player.forwardXZ();
    const center = new Vector3(this.player.pos.x + forward.x * 3.4, this.player.pos.y + 0.95, this.player.pos.z + forward.z * 3.4);
    const damage = alt.damage ?? 190;
    let hitAny = false;
    let killedAny = false;
    for (const enemy of ctx.enemies) {
      if (!enemy.alive) continue;
      const dist = Vector3.Distance(center, enemy.center());
      const reach = radius + enemy.radius * 0.5;
      if (dist > reach) continue;
      const falloff = Math.max(0.55, 1 - dist / reach);
      const before = enemy.alive;
      enemy.takeDamage(
        damage * falloff * this.player.loadout.damageMultiplier,
        {
          point: { x: center.x, y: center.y, z: center.z },
          direction: { x: 0, y: 0, z: 1 },
          source: "blast",
        },
        { effects: this.effects, audio: this.audio },
      );
      hitAny = true;
      if (before && !enemy.alive) killedAny = true;
    }
    const nest = ctx.nest;
    if (nest && nest.alive && Vector3.Distance(center, nest.center()) <= radius + nest.radius) {
      nest.takeDamage(damage * 0.8 * this.player.loadout.damageMultiplier, nest.center(), { effects: this.effects, audio: this.audio });
      hitAny = true;
      if (!nest.alive) killedAny = true;
    }
    if (hitAny) this.bus.emit("hitmarker", { weak: false, kill: killedAny });

    this.applyKick(def, 1.1, 1.25);
    this.audio.playSfx("heatblast", { volume: 0.95 });
    this.showMuzzleFlash(rt, color, 1.5);
    this.effects.explosion(center, radius, color, "plasma");
    this.effects.ringPulse(this.player.pos, radius, color, 0.45, 0.15);
    this.effects.flameBurst(center, this.player.aimDirection(), color);
    this.rumble?.(0.75, 0.6, 150);
  }

  private spawnPlayerProjectile(
    _def: WeaponDef,
    origin: Vector3,
    dir: Vector3,
    options: {
      speed: number;
      damage: number;
      radius: number;
      style: ProjectileStyle;
      color: string;
      splashDamage?: number;
      splashRadius?: number;
      life: number;
      gravity: number;
    },
  ): void {
    this.projectiles.spawn({
      origin,
      direction: dir,
      speed: options.speed,
      damage: options.damage * this.player.loadout.damageMultiplier,
      radius: options.radius,
      owner: "player",
      style: options.style,
      color: options.color,
      splashDamage: options.splashDamage !== undefined ? options.splashDamage * this.player.loadout.damageMultiplier : undefined,
      splashRadius: options.splashRadius,
      life: options.life,
      gravity: options.gravity,
    });
  }

  private findMeathookTarget(world: ArenaRuntime, enemies: Enemy[], maxRange: number): Enemy | null {
    const origin = this.player.aimOrigin();
    const aim = this.player.aimDirection();
    let best: Enemy | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const enemy of enemies) {
      if (!enemy.alive) continue;
      const center = enemy.center();
      const to = center.subtract(origin);
      const distance = to.length();
      if (distance > maxRange || distance < 1.2) continue;
      const dot = to.scale(1 / distance).dot(aim);
      if (dot < HOOK_CONE_COS) continue;
      if (world.rayBlocked(origin, center)) continue;
      const score = distance * (1.6 - dot);
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // Feedback helpers
  // -------------------------------------------------------------------------

  private applyKick(def: WeaponDef, multiplier: number, shakeMultiplier = 1): void {
    const rt = this.runtimes.get(this.currentId);
    if (rt) rt.recoil = Math.min(2.8, rt.recoil + (0.45 + def.recoil * 0.55) * multiplier);
    this.player.addRecoil(-def.recoil * 0.0072 * multiplier, (Math.random() - 0.5) * def.recoil * 0.0048 * multiplier);
    this.player.kickFov(def.recoil * 0.011 * multiplier);
    this.effects.addShake(def.shake * 0.34 * shakeMultiplier);
    this.rumble?.(clamp(0.32 + def.recoil * 0.2, 0.25, 0.9), clamp(def.shake * 0.5, 0.1, 0.65), Math.round(52 + def.recoil * 26));
  }

  private showMuzzleFlash(rt: WeaponRuntime, _color: string, size: number): void {
    rt.flashTimer = MUZZLE_FLASH_TIME;
    rt.flashSpin = Math.random() * Math.PI * 2;
    rt.model.flash.setEnabled(true);
    rt.model.flash.rotation.z = rt.flashSpin;
    rt.model.flash.scaling.setAll((0.75 + Math.random() * 0.45) * size);
    rt.model.root.computeWorldMatrix(true);
    rt.model.muzzle.computeWorldMatrix(true);
    const muzzleWorld = rt.model.muzzle.getAbsolutePosition().clone();
    const dir = this.player.aimDirection();
    this.effects.muzzleFlash(muzzleWorld, dir, rt.def.color, size, rt.def.alt.color);
  }

  private reportEmpty(def: WeaponDef): void {
    this.cooldown = Math.max(this.cooldown, 0.28);
    this.audio.playSfx("empty", { volume: 0.55 });
    if (this.emptyMessageCooldown > 0) return;
    this.emptyMessageCooldown = 1.4;
    this.bus.emit("toast", { text: `Мало боеприпасов: ${AMMO_DEFS[def.ammoType].name}`, tone: "warn" });
  }

  private reportNoHookTarget(): void {
    this.cooldown = Math.max(this.cooldown, 0.2);
    this.audio.playSfx("empty", { volume: 0.5, rate: 1.4 });
    if (this.hookMessageCooldown > 0) return;
    this.hookMessageCooldown = 1.6;
    this.bus.emit("toast", { text: "Мясной крюк: нет цели в прицеле", tone: "warn" });
  }

  /** Let the UI query cooldown/fire state once per frame. */
  getCooldownFraction(): number {
    return this.getReloadFraction();
  }

  /** Rebuilds viewmodel geometry for the active skin (theme silhouette accents). */
  applySkin(): void {
    for (const rt of this.runtimes.values()) {
      rt.model.root.dispose(false, true);
      const model = createWeaponModel(this.scene, rt.def.viewmodel, getActiveSkin().weaponStyle ?? "classic");
      model.root.parent = this.camera;
      model.root.position.set(model.rest.x, model.rest.y, model.rest.z);
      model.root.rotation.set(0, 0, 0);
      model.root.scaling.setAll(model.scale);
      model.root.setEnabled(false);
      rt.model = model;
      rt.recoil = 0;
      rt.flashTimer = 0;
      rt.flashSpin = 0;
    }
    this.syncModelVisibility();
  }

  dispose(): void {
    for (const rt of this.runtimes.values()) rt.model.root.dispose(false, true);
    this.runtimes.clear();
  }
}
