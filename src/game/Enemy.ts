import { Color3, Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EffectsSystem, GoreLimbPart } from "./Effects";
import type { Player } from "./Player";
import type { ProjectileSystem } from "./Projectiles";
import type { EnemyAttackDef, EnemyDef, EnemyId, HitInfo, WeakPointDef } from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";
import { createEnemyModel, type EnemyModel } from "./world/Models";

export type EnemyState = "spawning" | "chase" | "windup" | "charging" | "recover" | "stagger" | "dead";
export type DeathReason = "damage" | "glory" | "chainsaw" | "burn";

export interface EnemyFx {
  effects: EffectsSystem;
  audio: AudioSystem;
}

export interface EnemyCallbacks {
  burnDps: () => number;
  onBurnTick: (enemy: Enemy) => void;
  onDeath: (enemy: Enemy, reason: DeathReason) => void;
  onBossSummon: (enemy: Enemy, enemyId: EnemyId, count: number) => void;
  onWeakPointBroken: (enemy: Enemy, wp: WeakPointRuntime, cannonsDisabled: boolean) => void;
}

export interface EnemyUpdateContext extends EnemyFx {
  dt: number;
  time: number;
  world: ArenaRuntime;
  player: Player;
  enemies: Enemy[];
  projectiles: ProjectileSystem;
}

export interface WeakPointRuntime {
  def: WeakPointDef;
  destroyed: boolean;
  hp: number;
  maxHp: number;
}

export interface DetachedLimb {
  part: GoreLimbPart;
  position: Vector3;
  size: number;
}

const STAGGER_DURATION = 5.2;
const SPAWN_DURATION = 0.42;
const CHASE_TURN_RATE = 7.5;
const FLYING_HOVER_DEFAULT = 2.1;
const PI = Math.PI;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function moveToward(value: number, target: number, maxDelta: number): number {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

/**
 * Data-driven demon runtime: state machine, attacks, weak points, stagger/glory state,
 * burning, boss phases and procedural model animation.
 */
export class Enemy {
  readonly def: EnemyDef;
  readonly model: EnemyModel;
  readonly pos = new Vector3();
  readonly radius: number;
  readonly bodyRadius: number;
  maxHp: number;
  readonly weakPoints: WeakPointRuntime[];
  readonly bloodColor: string;
  /** Weak point, source and raw damage of the lethal hit, used for headshots, overkill gore and health drops. */
  deathWeakPoint: string | null = null;
  deathSource: HitInfo["source"] | null = null;
  deathDamage = 0;

  hp: number;
  yaw = 0;
  state: EnemyState = "spawning";
  alive = true;
  staggered = false;
  burningTimer = 0;
  cannonsDisabled = false;
  phaseIndex = 0;

  private readonly callbacks: EnemyCallbacks;
  private readonly baseHover: number;
  private readonly phase: number;
  private readonly baseArmLX: number;
  private readonly baseArmRX: number;
  private readonly speedScale: number;

  private spawnTimer = SPAWN_DURATION;
  private stateTimer = 0;
  private attackCooldown = 0.5;
  private activeAttack: EnemyAttackDef | null = null;
  private chargeAttack: EnemyAttackDef | null = null;
  private chargeDirX = 0;
  private chargeDirZ = 1;
  private chargeTimer = 0;
  private chargeHit = false;
  private hasStaggered = false;
  private enraged = false;
  private hitFlash = 0;
  private burnTick = 0;
  private walkPhase = 0;
  private walkBlend = 0;
  private walkMoving = 0;
  private growlTimer = 2 + Math.random() * 5;
  private deathReason: DeathReason = "damage";
  private deathTimer = 0;
  private corpseTtl = 0;
  private deathSpin = 0;
  private deathRollSign = 1;

  constructor(
    scene: Scene,
    def: EnemyDef,
    spawn: { x: number; z: number; hoverHeight?: number },
    callbacks: EnemyCallbacks,
    scaling: { health?: number; speed?: number } = {},
  ) {
    this.def = def;
    this.callbacks = callbacks;
    const healthScale = scaling.health ?? 1;
    this.speedScale = scaling.speed ?? 1;
    this.maxHp = Math.max(1, Math.round(def.health * healthScale));
    this.hp = this.maxHp;
    this.radius = def.radius;
    this.bodyRadius = Math.max(0.5, def.radius * 1.15);
    this.bloodColor = def.bloodColor ?? "#a8201a";
    this.model = createEnemyModel(scene, def);
    this.pos.set(spawn.x, def.flying ? spawn.hoverHeight ?? FLYING_HOVER_DEFAULT : 0, spawn.z);
    this.baseHover = this.pos.y;
    this.phase = Math.random() * PI * 2;
    this.baseArmLX = this.model.armL?.rotation.x ?? 0;
    this.baseArmRX = this.model.armR?.rotation.x ?? 0;
    this.weakPoints = def.weakPoints.map((wp) => ({
      def: wp,
      destroyed: false,
      hp: wp.hp ?? 0,
      maxHp: wp.hp ?? 0,
    }));
    this.deathSpin = (Math.random() - 0.5) * 0.7;
    this.model.root.scaling.setAll(0.12);
    this.syncRoot();
  }

  // -------------------------------------------------------------------------
  // Geometry helpers
  // -------------------------------------------------------------------------

  center(): Vector3 {
    return new Vector3(this.pos.x, this.pos.y + this.def.aimHeight, this.pos.z);
  }

  worldWeakPoint(wp: WeakPointRuntime): Vector3 {
    const [ox, oy, oz] = wp.def.offset;
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return new Vector3(this.pos.x + ox * c + oz * s, this.pos.y + oy, this.pos.z - ox * s + oz * c);
  }

  get expired(): boolean {
    return this.state === "dead" && this.corpseTtl <= 0;
  }

  get isStaggered(): boolean {
    return this.state === "stagger" && this.staggered;
  }

  // -------------------------------------------------------------------------
  // Damage, status effects, death
  // -------------------------------------------------------------------------

  ignite(seconds: number): void {
    if (!this.alive || this.state === "dead") return;
    if (this.burningTimer <= 0) this.burnTick = Math.min(this.burnTick, 0.2);
    this.burningTimer = Math.max(this.burningTimer, seconds);
  }

  takeDamage(amount: number, info: HitInfo, fx: EnemyFx): void {
    if (!this.alive || amount <= 0) return;
    let damage = amount;

    if (info.weakPointId) {
      const wp = this.weakPoints.find((entry) => entry.def.id === info.weakPointId);
      if (wp && !wp.destroyed) {
        damage *= wp.def.multiplier;
        if (wp.maxHp > 0) {
          wp.hp -= damage;
          if (wp.hp <= 0) this.destroyWeakPoint(wp, fx);
        }
      }
    }

    // Blood Punch crushes every breakable weak point (e.g. both Mancubus cannons) like a Precision Bolt.
    if (info.source === "bloodPunch") {
      for (const wp of [...this.weakPoints]) {
        if (wp.destroyed || wp.maxHp <= 0) continue;
        wp.hp -= damage;
        if (wp.hp <= 0) this.destroyWeakPoint(wp, fx);
      }
    }

    this.hp = Math.max(0, this.hp - damage);
    this.hitFlash = Math.max(this.hitFlash, info.source === "burn" ? 0.35 : 1);

    if (this.hp <= 0) {
      const reason: DeathReason = info.source === "burn" ? "burn" : "damage";
      this.deathWeakPoint = info.weakPointId ?? null;
      this.deathSource = info.source;
      this.deathDamage = damage;
      this.die(reason);
      return;
    }

    this.checkBossPhase(fx);

    if (
      !this.hasStaggered &&
      this.def.gloryKillable &&
      this.def.staggerThreshold > 0 &&
      this.state !== "spawning" &&
      this.state !== "stagger" &&
      this.hp <= this.maxHp * this.def.staggerThreshold
    ) {
      this.enterStagger(fx);
    }
  }

  /** Instantly kills a staggered/any enemy (used by Glory Kill and Chainsaw). */
  kill(reason: DeathReason, _fx: EnemyFx): void {
    if (!this.alive) return;
    this.deathWeakPoint = null;
    this.deathSource = null;
    this.deathDamage = 0;
    this.die(reason);
  }

  /** Brief interruption from shockwaves (Blood Punch outer circle); does not stagger into a Glory Kill. */
  falter(seconds = 0.75): void {
    if (!this.alive || this.state === "dead" || this.state === "stagger" || this.state === "spawning") return;
    this.state = "recover";
    this.stateTimer = Math.max(this.stateTimer, seconds);
    this.activeAttack = null;
    this.chargeAttack = null;
    this.chargeTimer = 0;
    this.walkMoving = 0;
  }

  /** Hides a body part on the model and returns its world position for a flying gib. */
  detachLimb(part: GoreLimbPart): DetachedLimb | null {
    let node: TransformNode | null = null;
    switch (part) {
      case "head":
        node = this.model.head;
        break;
      case "jaw":
        node = this.model.jaw;
        break;
      case "armL":
        node = this.model.armL;
        break;
      case "armR":
        node = this.model.armR;
        break;
      case "legL":
        node = this.model.legL;
        break;
      case "legR":
        node = this.model.legR;
        break;
    }
    if (!node || !node.isEnabled()) return null;
    const root = this.model.root;
    root.computeWorldMatrix(true);
    node.computeWorldMatrix(true);
    const position = node.getAbsolutePosition().clone();
    const unit = Math.max(0.8, this.def.height / 2);
    const factor = part === "head" ? 0.43 : part === "jaw" ? 0.34 : part.startsWith("leg") ? 0.52 : 0.4;
    node.setEnabled(false);
    return { part, position, size: factor * unit };
  }

  private destroyWeakPoint(wp: WeakPointRuntime, fx: EnemyFx): void {
    wp.destroyed = true;
    wp.hp = 0;
    const meshes = this.model.weakMeshes[wp.def.id];
    if (meshes) for (const mesh of meshes) mesh.setEnabled(false);
    const point = this.worldWeakPoint(wp);
    const unit = Math.max(0.8, this.def.height / 2);
    fx.effects.sparks(point, "#ffb24a", 20, 1.4);
    fx.effects.explosion(point, 1.5, "#ff8a2a", "fire");
    fx.effects.blood(point, this.bloodColor, wp.def.breaksCannon ? 22 : 12, Math.max(0.8, unit * 0.9));
    fx.effects.gibBurst(point, this.bloodColor, {
      count: wp.def.breaksCannon ? 5 : 2,
      bones: 2,
      armor: wp.def.breaksCannon ? 3 : 0,
      scale: unit * 0.72,
      power: 0.95,
      direction: new Vector3(point.x - this.pos.x, 0.25, point.z - this.pos.z),
    });
    fx.effects.bloodDecal(
      new Vector3(this.pos.x + (Math.random() - 0.5) * unit, 0.012, this.pos.z + (Math.random() - 0.5) * unit),
      this.bloodColor,
      0.7 + unit * 0.55,
    );
    fx.audio.playSfx("hitWeak", { volume: 0.9, rate: 0.7 });
    if (wp.def.breaksCannon) {
      const breakable = this.weakPoints.filter((entry) => entry.def.breaksCannon);
      if (breakable.every((entry) => entry.destroyed)) {
        this.cannonsDisabled = true;
        fx.audio.playSfx("deny", { volume: 0.85, rate: 0.65 });
      }
    }
    this.callbacks.onWeakPointBroken(this, wp, this.cannonsDisabled);
  }

  private enterStagger(fx: EnemyFx): void {
    this.hasStaggered = true;
    this.staggered = true;
    this.state = "stagger";
    this.stateTimer = STAGGER_DURATION;
    this.activeAttack = null;
    this.chargeAttack = null;
    this.chargeTimer = 0;
    this.attackCooldown = 0;
    this.walkMoving = 0;
    fx.effects.ringPulse(this.pos, this.radius * 2.4, "#6fd8ff", 0.5, 0.15);
    fx.audio.playSfx("demonGrowl", { volume: 0.6, rate: 1.25 });
  }

  private checkBossPhase(fx: EnemyFx): void {
    const thresholds = this.def.summonAt;
    if (!this.def.boss || !thresholds || this.phaseIndex >= thresholds.length || !this.alive) return;
    const threshold = thresholds[this.phaseIndex];
    if (this.hp / this.maxHp > threshold) return;
    const index = this.phaseIndex;
    this.phaseIndex += 1;
    const group = this.def.summons?.[index];
    if (group) this.callbacks.onBossSummon(this, group.enemy, group.count);
    fx.effects.ringPulse(this.pos, 8, this.def.color, 0.75, 0.1);
    fx.effects.addShake(0.55);
    fx.effects.explosion(this.center(), 3.5, this.def.color, "fire");
    fx.audio.playSfx("bossRoar", { volume: 0.92, rate: 0.94 + index * 0.08 });
  }

  private die(reason: DeathReason): void {
    if (!this.alive) return;
    this.alive = false;
    this.staggered = false;
    this.deathReason = reason;
    this.state = "dead";
    this.activeAttack = null;
    this.chargeAttack = null;
    this.chargeTimer = 0;
    this.burningTimer = 0;
    this.deathTimer = 0;
    this.corpseTtl = this.def.boss ? 5.2 : 2.9;
    this.deathRollSign = Math.random() < 0.5 ? -1 : 1;
    this.hitFlash = 0;
    this.model.animator?.stop();
    for (const entry of this.model.tint) {
      entry.material.emissiveColor.copyFrom(entry.baseEmissive);
    }
    this.callbacks.onDeath(this, reason);
  }

  // -------------------------------------------------------------------------
  // Per-frame simulation
  // -------------------------------------------------------------------------

  update(ctx: EnemyUpdateContext): void {
    const dt = ctx.dt;
    if (!this.alive || this.state === "dead") {
      this.updateDead(dt);
      return;
    }

    if (this.state === "spawning") {
      this.spawnTimer -= dt;
      const t = clamp(1 - this.spawnTimer / SPAWN_DURATION, 0, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      this.model.root.scaling.setAll(Math.max(0.08, eased));
      this.syncRoot();
      if (this.spawnTimer <= 0) {
        this.model.root.scaling.setAll(1);
        this.state = "chase";
        this.attackCooldown = 0.45 + Math.random() * 0.7;
        const dist = Vector3.Distance(this.pos, ctx.player.pos);
        if (this.def.boss) {
          ctx.audio.playSfx("bossRoar", { volume: 1, rate: 0.85 });
          ctx.effects.addShake(0.5);
        } else {
          ctx.audio.playSfx("demonGrowl", { volume: clamp(1 - dist / 44, 0.18, 0.55), rate: this.growlPitch() });
        }
      }
      return;
    }

    // Burning damage-over-time ticks; armor shards are emitted via callback.
    if (this.burningTimer > 0) {
      this.burningTimer = Math.max(0, this.burningTimer - dt);
      this.burnTick -= dt;
      while (this.burnTick <= 0 && this.alive) {
        this.burnTick += 0.5;
        this.callbacks.onBurnTick(this);
        const center = this.center();
        const info: HitInfo = {
          point: { x: center.x, y: center.y + 0.3, z: center.z },
          direction: { x: 0, y: 1, z: 0 },
          source: "burn",
        };
        this.takeDamage(this.callbacks.burnDps() * 0.5, info, ctx);
      }
      if (!this.alive) return;
      if (this.burningTimer <= 0) this.burnTick = 0;
    }

    this.hitFlash = Math.max(0, this.hitFlash - dt * 5.5);
    this.growlTimer -= dt;
    if (this.growlTimer <= 0) {
      this.growlTimer = 4 + Math.random() * 6;
      const dist = Vector3.Distance(this.pos, ctx.player.pos);
      ctx.audio.playSfx("demonGrowl", {
        volume: clamp(0.28 - dist / 140, 0.05, 0.28),
        rate: this.growlPitch(),
      });
    }

    const player = ctx.player;
    const dx = player.pos.x - this.pos.x;
    const dz = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    const losFrom = this.center();
    const hasLOS = !ctx.world.rayBlocked(losFrom, player.chestPosition());

    switch (this.state) {
      case "stagger":
        this.updateStagger(ctx, dt);
        break;
      case "windup":
        this.updateWindup(ctx, dt, dx, dz);
        break;
      case "charging":
        this.updateCharge(ctx, dt);
        break;
      case "recover":
        this.stateTimer -= dt;
        this.walkMoving = 0;
        if (this.stateTimer <= 0) this.state = "chase";
        break;
      case "chase":
      default: {
        this.attackCooldown = Math.max(0, this.attackCooldown - dt);
        this.faceDirection(dx, dz, dt, CHASE_TURN_RATE);
        if (this.attackCooldown <= 0) {
          const attack = this.chooseAttack(dist, hasLOS);
          if (attack) {
            this.beginWindup(ctx, attack, dist);
            break;
          }
        }
        this.moveDuringChase(ctx, dt, dx, dz, dist, hasLOS);
        break;
      }
    }

    if (!this.alive) return;
    this.checkBossPhase(ctx);
    this.walkPhase += dt * (this.def.flying ? 2.4 : 6.2 + this.walkMoving * 3.2);
    this.animate(ctx, dt);
    this.syncRoot();
    this.updateTint(ctx);
  }

  private growlPitch(): number {
    switch (this.def.id) {
      case "zombie":
        return 1.35;
      case "imp":
        return 1.1;
      case "cacodemon":
        return 0.8;
      case "hellKnight":
        return 0.72;
      case "mancubus":
        return 0.62;
      case "tyrant":
        return 0.5;
      default:
        return 1;
    }
  }

  private faceDirection(dx: number, dz: number, dt: number, rate: number): void {
    if (dx * dx + dz * dz < 1e-5) return;
    const target = Math.atan2(dx, dz);
    let delta = target - this.yaw;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    const maxTurn = rate * dt;
    this.yaw += clamp(delta, -maxTurn, maxTurn);
  }

  private updateStagger(ctx: EnemyUpdateContext, dt: number): void {
    this.stateTimer -= dt;
    this.walkMoving = 0;
    if (this.def.flying) {
      this.pos.y = moveToward(this.pos.y, 0.25, dt * 4.2);
    }
    if (this.stateTimer <= 0) {
      this.staggered = false;
      this.enraged = true;
      this.state = "chase";
      this.attackCooldown = 0.55;
      ctx.audio.playSfx("demonGrowl", { volume: 0.45, rate: this.growlPitch() * 0.9 });
    }
  }

  private beginWindup(ctx: EnemyUpdateContext, attack: EnemyAttackDef, dist: number): void {
    this.state = "windup";
    this.activeAttack = attack;
    this.stateTimer = Math.max(0.12, attack.windup);
    this.walkMoving = 0;
    const volume = clamp(1 - dist / 42, 0.22, 0.75);
    if (attack.kind === "charge") {
      ctx.audio.playSfx("charge", { volume: 0.55 + volume * 0.35, rate: this.def.boss ? 0.68 : 1 });
    } else if (attack.kind === "melee") {
      ctx.audio.playSfx("demonGrowl", { volume: volume * 0.9, rate: this.growlPitch() * 1.15 });
    } else if (attack.kind === "slam") {
      ctx.audio.playSfx("demonGrowl", { volume: volume, rate: this.growlPitch() * 0.85 });
    }
  }

  private updateWindup(ctx: EnemyUpdateContext, dt: number, dx: number, dz: number): void {
    this.walkMoving = 0;
    this.faceDirection(dx, dz, dt, CHASE_TURN_RATE * 0.8);
    this.stateTimer -= dt;
    if (this.stateTimer > 0) return;
    const attack = this.activeAttack;
    this.activeAttack = null;
    if (!attack) {
      this.state = "recover";
      this.stateTimer = 0.25;
      return;
    }
    this.executeAttack(ctx, attack);
    this.attackCooldown = attack.cooldown * (this.enraged ? 0.82 : 1);
    if (this.alive && this.state !== "charging") {
      this.state = "recover";
      this.stateTimer = 0.3;
    }
  }

  private updateCharge(ctx: EnemyUpdateContext, dt: number): void {
    const attack = this.chargeAttack;
    this.chargeTimer -= dt;
    const speed = attack?.projectileSpeed ?? 18;
    const nextX = this.pos.x + this.chargeDirX * speed * dt;
    const nextZ = this.pos.z + this.chargeDirZ * speed * dt;
    const resolved = ctx.world.resolveCircle(nextX, nextZ, this.radius, 0, 0);
    this.pos.x = resolved.x;
    this.pos.z = resolved.z;
    this.walkPhase += dt * 22;
    this.walkMoving = 1;

    const player = ctx.player;
    const ddx = player.pos.x - this.pos.x;
    const ddz = player.pos.z - this.pos.z;
    const distance = Math.hypot(ddx, ddz);
    if (!this.chargeHit && distance <= this.radius + 0.95 && Math.abs(player.pos.y - this.pos.y) < 2.6) {
      this.chargeHit = true;
      player.takeDamage(attack?.damage ?? 20, this.pos.x, this.pos.z, "hit");
      ctx.effects.sparks(player.chestPosition(), this.def.color, 16, 1.2);
      ctx.effects.addShake(0.5);
    }

    if (resolved.hit && resolved.box && resolved.box.top > 0.6) {
      this.chargeTimer = Math.min(this.chargeTimer, 0);
      ctx.effects.addShake(0.28);
      ctx.audio.playSfx("slam", { volume: 0.5, rate: 1.25 });
      ctx.effects.ringPulse(this.pos, 2, this.def.color, 0.28, 0.2);
    }

    if (this.chargeTimer <= 0) {
      this.state = "recover";
      this.stateTimer = 0.42;
      this.attackCooldown = (attack?.cooldown ?? 4) * (this.enraged ? 0.82 : 1);
      this.activeAttack = null;
      this.chargeAttack = null;
      this.walkMoving = 0;
    }
  }

  private chooseAttack(dist: number, hasLOS: boolean): EnemyAttackDef | null {
    const options: { attack: EnemyAttackDef; weight: number }[] = [];
    let total = 0;
    for (const attack of this.def.attacks) {
      let weight = 0;
      const minRange = attack.minRange ?? 0;
      const cannon = attack.kind === "cannon" || attack.kind === "volley";
      if (cannon && this.cannonsDisabled) continue;
      switch (attack.kind) {
        case "melee":
          if (dist <= attack.range && this.canReachVertically()) weight = 5;
          break;
        case "slam":
          if (dist <= attack.range && this.canReachVertically()) weight = 2.6;
          break;
        case "charge":
          if (hasLOS && dist >= minRange && dist <= attack.range) weight = dist > this.def.meleeRange * 1.15 ? 3.2 : 0.3;
          break;
        default:
          if (hasLOS && dist >= minRange && dist <= attack.range) {
            weight = dist > this.def.meleeRange * 1.1 ? 3.6 : 0.3;
            if (this.def.flying) weight *= 1.25;
          }
          break;
      }
      if (weight > 0) {
        options.push({ attack, weight });
        total += weight;
      }
    }
    if (options.length === 0) return null;
    let roll = Math.random() * total;
    for (const option of options) {
      roll -= option.weight;
      if (roll <= 0) return option.attack;
    }
    return options[options.length - 1].attack;
  }

  private canReachVertically(): boolean {
    return this.def.flying ? this.pos.y < 3.4 : true;
  }

  private executeAttack(ctx: EnemyUpdateContext, attack: EnemyAttackDef): void {
    const player = ctx.player;
    const dx = player.pos.x - this.pos.x;
    const dz = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const volume = clamp(1 - dist / 46, 0.28, 0.88);

    switch (attack.kind) {
      case "melee": {
        if (dist <= attack.range + 0.65 && Math.abs(player.pos.y - this.pos.y) < 3.4) {
          player.takeDamage(attack.damage, this.pos.x, this.pos.z, "hit");
          ctx.effects.sparks(player.chestPosition(), this.def.color, 10, 1);
          ctx.effects.addShake(0.24);
        }
        break;
      }
      case "slam": {
        const radius = attack.radius ?? attack.range;
        ctx.effects.ringPulse(this.pos, radius, this.def.color, 0.5, 0.1);
        ctx.effects.explosion(new Vector3(this.pos.x, 0.4, this.pos.z), Math.min(3.5, radius * 0.55), this.def.color, "rocket");
        ctx.audio.playSfx("slam", { volume: 0.92, rate: this.def.boss ? 0.75 : 1 });
        ctx.effects.addShake(clamp(1 - dist / 32, 0.28, 0.72));
        if (dist <= radius && Math.abs(player.pos.y - this.pos.y) < 2.4) {
          player.takeDamage(attack.damage, this.pos.x, this.pos.z, "hit");
        }
        break;
      }
      case "charge": {
        const nx = dist > 0.01 ? dx / dist : fwdX;
        const nz = dist > 0.01 ? dz / dist : fwdZ;
        this.chargeDirX = nx;
        this.chargeDirZ = nz;
        this.chargeHit = false;
        this.chargeAttack = attack;
        this.chargeTimer = this.def.boss ? 0.95 : 0.72;
        this.state = "charging";
        this.walkPhase = 0;
        ctx.audio.playSfx("charge", { volume: 0.9, rate: this.def.boss ? 0.66 : 1.05 });
        ctx.effects.ringPulse(this.pos, this.radius * 1.7, "#ff6a1f", 0.3, 0.15);
        break;
      }
      case "fireball":
      case "plasma":
      case "cannon":
      case "volley":
      default: {
        const count = Math.max(1, attack.count ?? 1);
        const spread = attack.spread ?? 0;
        const origin = new Vector3(
          this.pos.x + fwdX * this.def.radius * 0.85,
          this.pos.y + this.def.aimHeight + 0.08,
          this.pos.z + fwdZ * this.def.radius * 0.85,
        );
        const target = player.chestPosition();
        const baseDir = target.subtract(origin);
        if (baseDir.lengthSquared() < 1e-5) baseDir.set(fwdX, 0, fwdZ);
        baseDir.normalize();
        for (let i = 0; i < count; i++) {
          const offset = (i - (count - 1) / 2) * spread;
          const cs = Math.cos(offset);
          const sn = Math.sin(offset);
          const dir = new Vector3(baseDir.x * cs - baseDir.z * sn, baseDir.y, baseDir.x * sn + baseDir.z * cs);
          const speed = attack.projectileSpeed ?? 16;
          ctx.projectiles.spawn({
            origin: origin.add(dir.scale(0.25)),
            direction: dir,
            speed,
            damage: attack.damage,
            radius: attack.projectileRadius ?? 0.3,
            owner: "enemy",
            style: attack.kind === "plasma" ? "plasma" : attack.kind === "cannon" || attack.kind === "volley" ? "cannon" : "fire",
            color: attack.color ?? this.def.color,
            splashDamage: attack.splashDamage,
            splashRadius: attack.splashRadius,
            life: Math.max(2, (attack.range + 7) / speed),
            gravity: 0,
          });
        }
        ctx.audio.playSfx("fireball", {
          volume,
          rate: attack.kind === "plasma" ? 1.35 : this.def.boss ? 0.66 : this.def.id === "mancubus" ? 0.8 : 1,
        });
        ctx.effects.pulseFlash(origin, attack.color ?? this.def.color, 0.9, 0.18);
        break;
      }
    }
  }

  private moveDuringChase(
    ctx: EnemyUpdateContext,
    dt: number,
    dx: number,
    dz: number,
    dist: number,
    hasLOS: boolean,
  ): void {
    const def = this.def;
    const nx = dist > 0.001 ? dx / dist : Math.sin(this.yaw);
    const nz = dist > 0.001 ? dz / dist : Math.cos(this.yaw);
    let approach = 0;
    if (!def.ranged || !hasLOS || dist > def.preferredRange + 2.5) approach = 1;
    else if (dist < def.preferredRange - 2.5) approach = -1;

    const strafe = Math.sin(ctx.time * 0.85 + this.phase + this.pos.x * 0.2) * (def.ranged ? 0.6 : 0.22);
    let dirX = nx * approach - nz * strafe;
    let dirZ = nz * approach + nx * strafe;

    // Separation from other living demons so packs do not stack into one mesh.
    for (const other of ctx.enemies) {
      if (other === this || !other.alive) continue;
      const ox = this.pos.x - other.pos.x;
      const oz = this.pos.z - other.pos.z;
      const minDist = this.radius + other.radius + 0.45;
      const d = Math.hypot(ox, oz);
      if (d > 0.0001 && d < minDist) {
        const push = ((minDist - d) / minDist) * 2.1;
        dirX += (ox / d) * push;
        dirZ += (oz / d) * push;
      }
    }

    const magnitude = Math.hypot(dirX, dirZ);
    if (magnitude > 1.65) {
      dirX /= magnitude / 1.65;
      dirZ /= magnitude / 1.65;
    }
    this.walkMoving = clamp(magnitude, 0, 1.4);
    const speed = def.speed * (this.enraged ? 1.12 : 1) * this.speedScale;

    if (!def.flying) {
      let nextX = this.pos.x + dirX * speed * dt;
      let nextZ = this.pos.z + dirZ * speed * dt;
      if (ctx.world.isHazard(nextX, nextZ, this.radius * 0.7)) {
        const tangentX = -dirZ;
        const tangentZ = dirX;
        const side = Math.sin(ctx.time * 1.1 + this.phase) >= 0 ? 1 : -1;
        nextX = this.pos.x + tangentX * side * speed * dt;
        nextZ = this.pos.z + tangentZ * side * speed * dt;
        if (ctx.world.isHazard(nextX, nextZ, this.radius * 0.7)) {
          nextX = this.pos.x;
          nextZ = this.pos.z;
        }
      }
      const resolved = ctx.world.resolveCircle(nextX, nextZ, this.radius, 0, 0);
      this.pos.x = resolved.x;
      this.pos.z = resolved.z;
      this.pos.y = 0;
    } else {
      const limitX = ctx.world.boundX - 1.1;
      const limitZ = ctx.world.boundZ - 1.1;
      this.pos.x = clamp(this.pos.x + dirX * speed * dt, -limitX, limitX);
      this.pos.z = clamp(this.pos.z + dirZ * speed * dt, -limitZ, limitZ);
      const targetY = this.baseHover + Math.sin(ctx.time * 1.6 + this.phase) * 0.3;
      this.pos.y += (targetY - this.pos.y) * Math.min(1, dt * 2.4);
    }
  }

  // -------------------------------------------------------------------------
  // Animation, tint, death cleanup
  // -------------------------------------------------------------------------

  private animate(_ctx: EnemyUpdateContext, dt: number): void {
    const model = this.model;
    const body = model.body;
    const flying = this.def.flying;

    if (model.animator) {
      const clip =
        this.state === "stagger"
          ? "stagger"
          : this.state === "windup" || this.state === "charging"
            ? "attack"
            : this.state === "chase" && this.walkMoving > 0.06
              ? "walk"
              : "idle";
      model.animator.play(clip);
      return;
    }

    const targetMove = this.state === "chase" || this.state === "charging" ? clamp(this.walkMoving, 0, 1) : 0;
    this.walkBlend += (targetMove - this.walkBlend) * Math.min(1, dt * 9);

    body.position.y = flying ? Math.sin(this.walkPhase * 1.25 + this.phase) * 0.08 : Math.abs(Math.sin(this.walkPhase)) * 0.04 * this.walkBlend;
    body.rotation.x = 0;
    body.rotation.z = 0;
    body.rotation.y = 0;
    model.root.rotation.z = 0;

    const swing = Math.sin(this.walkPhase) * this.walkBlend;
    if (model.legL) model.legL.rotation.x = swing * 0.72;
    if (model.legR) model.legR.rotation.x = -swing * 0.72;
    if (model.armL) model.armL.rotation.x = this.baseArmLX - swing * 0.42;
    if (model.armR) model.armR.rotation.x = this.baseArmRX + swing * 0.42;
    if (model.head) model.head.rotation.set(0, Math.sin(this.walkPhase * 0.5) * 0.08 * this.walkBlend, 0);
    if (model.jaw) model.jaw.rotation.x = 0.12 + Math.abs(Math.sin(this.walkPhase * 1.4)) * 0.16;

    if (this.state === "windup" && this.activeAttack) {
      const progress = clamp(1 - this.stateTimer / Math.max(0.12, this.activeAttack.windup), 0, 1);
      const kind = this.activeAttack.kind;
      if (kind === "melee" || kind === "charge") {
        if (model.armR) model.armR.rotation.x = this.baseArmRX - 1.45 * progress;
        body.rotation.x = kind === "charge" ? 0.26 * progress : -0.14 * progress;
      } else if (kind === "slam") {
        if (model.armL) model.armL.rotation.x = this.baseArmLX - 1.65 * progress;
        if (model.armR) model.armR.rotation.x = this.baseArmRX - 1.65 * progress;
        body.rotation.x = -0.2 * progress;
      } else {
        if (model.armR) model.armR.rotation.x = this.baseArmRX - 0.75 * progress;
        body.rotation.x = -0.1 * progress;
      }
      body.position.y += Math.sin(progress * PI) * 0.05;
    } else if (this.state === "charging") {
      if (model.armL) model.armL.rotation.x = this.baseArmLX - 1.4;
      if (model.armR) model.armR.rotation.x = this.baseArmRX - 1.4;
      body.rotation.x = 0.3;
      if (model.legL) model.legL.rotation.x = Math.sin(this.walkPhase) * 0.85;
      if (model.legR) model.legR.rotation.x = -Math.sin(this.walkPhase) * 0.85;
    } else if (this.state === "stagger") {
      body.rotation.x = -0.26 + Math.sin(this.walkPhase * 7 + this.phase) * 0.04;
      body.rotation.z = Math.sin(this.walkPhase * 5 + this.phase) * 0.06;
      if (model.armL) model.armL.rotation.x = this.baseArmLX - 0.15;
      if (model.armR) model.armR.rotation.x = this.baseArmRX - 0.1;
      if (model.legL) model.legL.rotation.x = 0.22;
      if (model.legR) model.legR.rotation.x = -0.22;
      if (model.jaw) model.jaw.rotation.x = 0.32;
      if (flying) body.position.y += Math.sin(this.walkPhase * 8) * 0.04;
    }
  }

  private updateTint(ctx: EnemyUpdateContext): void {
    let addR = this.hitFlash * 0.55;
    let addG = this.hitFlash * 0.42;
    let addB = this.hitFlash * 0.3;

    if (this.state === "stagger") {
      const pulse = 0.35 + 0.2 * Math.sin(ctx.time * 11 + this.phase);
      addR += 0.015 * pulse;
      addG += 0.09 * pulse;
      addB += 0.36 * pulse;
    }
    if (this.burningTimer > 0) {
      const flicker = 0.3 + 0.14 * Math.sin(ctx.time * 23 + this.phase);
      addR += flicker * 0.5;
      addG += flicker * 0.16;
    }
    for (const entry of this.model.tint) {
      const base = entry.baseEmissive;
      entry.material.emissiveColor.set(base.r + addR, base.g + addG, base.b + addB);
    }
  }

  private syncRoot(): void {
    const root = this.model.root;
    root.position.set(this.pos.x, this.pos.y, this.pos.z);
    if (this.state !== "dead") root.rotation.set(0, this.yaw, 0);
  }

  private updateDead(dt: number): void {
    const root = this.model.root;
    this.deathTimer += dt;
    this.corpseTtl -= dt;
    const fall = Math.min(1, this.deathTimer / 0.46);
    const eased = 1 - Math.pow(1 - fall, 2.2);
    if (this.def.flying) {
      this.pos.y = Math.max(0.2, this.pos.y - dt * 6.5);
    } else {
      this.pos.y = 0;
    }
    root.position.set(this.pos.x, this.pos.y, this.pos.z);
    root.rotation.set(-this.deathRollSign * 1.38 * eased, this.yaw, this.deathSpin * eased);

    const sinkStart = this.def.boss ? 2.6 : 1.25;
    if (this.deathTimer > sinkStart) {
      const sink = Math.min(1, (this.deathTimer - sinkStart) / 0.95);
      root.position.y -= sink * 1.5;
      const shrink = 1 - Math.pow(sink, 2.2) * 0.78;
      root.scaling.setAll(Math.max(0.06, shrink));
    } else {
      root.scaling.setAll(1);
    }
  }

  dispose(): void {
    this.model.animator?.dispose();
    this.model.root.dispose(false, true);
  }
}
