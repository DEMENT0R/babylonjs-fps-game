import { Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import type { InputFrame } from "../core/Input";
import type { Enemy } from "./Enemy";
import type { EffectsSystem } from "./Effects";
import type { GoreNest } from "./GoreNest";
import { BASE_BURN_DURATION } from "./loadout";
import type { NpcRuntime } from "./Npc";
import type { Player } from "./Player";
import type { GameEventMap, HitInfo } from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";

export interface AbilityContext {
  world: ArenaRuntime;
  enemies: Enemy[];
  nest: GoreNest | null;
  npc: NpcRuntime | null;
}

export interface AbilityPrompts {
  glory: boolean;
  bloodPunch: boolean;
  interactLabel: string | null;
}

const DEG = Math.PI / 180;
const FLAME_RANGE = 8.8;
const FLAME_CONE_COS = Math.cos(33 * DEG);

/**
 * Non-weapon Slayer abilities: Glory Kills (which charge Blood Punch), the charged
 * Blood Punch blast, Chainsaw, Flame Belch and friendly interactions.
 * All target queries are shared with the HUD so prompts always match what a press will do.
 */
export class AbilitySystem {
  rumble: ((strong: number, weak: number, ms: number) => void) | null = null;

  private gloryCooldown = 0;
  private chainsawCooldown = 0;
  private interactCooldown = 0;
  private punchCooldown = 0;

  constructor(
    private readonly effects: EffectsSystem,
    private readonly audio: AudioSystem,
    private readonly bus: EventBus<GameEventMap>,
  ) {}

  update(dt: number, frame: InputFrame, player: Player, ctx: AbilityContext): void {
    this.gloryCooldown = Math.max(0, this.gloryCooldown - dt);
    this.chainsawCooldown = Math.max(0, this.chainsawCooldown - dt);
    this.interactCooldown = Math.max(0, this.interactCooldown - dt);
    this.punchCooldown = Math.max(0, this.punchCooldown - dt);
    if (player.dead) return;

    if (frame.gloryPressed) this.tryGlory(player, ctx);
    if (frame.chainsawPressed) this.tryChainsaw(player, ctx);
    if (frame.flamePressed) this.tryFlame(player, ctx);
    if (frame.interactPressed) this.tryInteract(player, ctx);
  }

  prompts(player: Player, ctx: AbilityContext): AbilityPrompts {
    const interactLabel =
      ctx.npc && ctx.npc.distanceTo(player.pos.x, player.pos.z) <= 3.5 ? ctx.npc.def.interactionLabel : null;
    const glory = this.findGloryTarget(player, ctx) !== null;
    return {
      glory,
      bloodPunch: !glory && player.bloodPunch > 0,
      interactLabel,
    };
  }

  // -------------------------------------------------------------------------
  // Glory Kill
  // -------------------------------------------------------------------------

  private findGloryTarget(player: Player, ctx: AbilityContext): Enemy | null {
    let best: Enemy | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    const eye = player.eyePosition();
    const forward = player.forwardXZ();
    for (const enemy of ctx.enemies) {
      if (!enemy.alive || !enemy.isStaggered || !enemy.def.gloryKillable || enemy.def.boss) continue;
      const dx = enemy.pos.x - player.pos.x;
      const dz = enemy.pos.z - player.pos.z;
      const dist2d = Math.hypot(dx, dz);
      const reach = 3.5 + enemy.radius * 0.3;
      if (dist2d > reach) continue;
      const dy = enemy.center().y - (player.pos.y + 1.1);
      if (Math.abs(dy) > 2.9) continue;
      const facing = dist2d > 0.01 ? (dx * forward.x + dz * forward.z) / dist2d : 1;
      if (facing < 0.2) continue;
      if (ctx.world.rayBlocked(eye, enemy.center())) continue;
      const score = dist2d * (1.5 - facing);
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  private tryGlory(player: Player, ctx: AbilityContext): void {
    if (this.gloryCooldown > 0) return;
    const target = this.findGloryTarget(player, ctx);
    if (!target) {
      if (player.bloodPunch > 0) this.tryBloodPunch(player, ctx);
      return;
    }
    this.gloryCooldown = 0.65;
    const center = target.center();
    const before = target.alive;
    const fx = { effects: this.effects, audio: this.audio };

    player.grantInvulnerability(0.95);
    player.heal(15);
    player.kickFov(0.055);
    this.effects.ringPulse(player.pos, 2.3, "#ffb02e", 0.42, 0.15);
    this.effects.pulseFlash(center, "#ffcf6a", 1.9, 0.28);
    this.effects.sparks(center, "#ffb02e", 20, 1.35);
    this.effects.addShake(0.48);
    this.audio.playSfx("glory", { volume: 0.96 });
    this.audio.playSfx("hitWeak", { volume: 0.5, rate: 0.82, delay: 0.13 });
    this.rumble?.(0.8, 0.65, 190);

    target.kill("glory", fx);
    player.bloodPunch = 1;
    this.bus.emit("hitmarker", { weak: false, kill: before && !target.alive });
  }

  // -------------------------------------------------------------------------
  // Blood Punch
  // -------------------------------------------------------------------------

  /** Short-range explosive punch fueled by Glory Kills and Chainsaw kills. */
  private tryBloodPunch(player: Player, ctx: AbilityContext): void {
    if (player.bloodPunch <= 0 || this.punchCooldown > 0) return;
    player.bloodPunch = 0;
    this.punchCooldown = 0.65;
    this.gloryCooldown = Math.max(this.gloryCooldown, 0.28);

    const fx = { effects: this.effects, audio: this.audio };
    const forward = player.forwardXZ();
    const eyes = player.eyePosition();
    const center = new Vector3(player.pos.x + forward.x * 2.0, player.pos.y + 1.12, player.pos.z + forward.z * 2.0);
    player.grantInvulnerability(0.44);
    player.kickFov(0.12);
    this.effects.addShake(0.72);
    this.audio.playSfx("glory", { volume: 0.98, rate: 0.68 });
    this.audio.playSfx("hitWeak", { volume: 0.62, rate: 0.55, delay: 0.03 });
    this.rumble?.(0.9, 0.75, 180);
    this.effects.ringPulse(player.pos, 3.4, "#ff4a2a", 0.34, 0.1);
    this.effects.ringPulse(center, 2.2, "#ffd27a", 0.26, 0.16);
    this.effects.explosion(center, 1.9, "#ff3a1f", "fire");
    this.effects.blood(center, "#c8201a", 25, 1.45);
    this.effects.pulseFlash(center, "#ff5a3a", 1.35, 0.18);

    const reach = 5.5;
    const damage = 260 * player.loadout.damageMultiplier;
    let hitAny = false;
    let killAny = false;
    for (const enemy of ctx.enemies) {
      if (!enemy.alive) continue;
      const dx = enemy.pos.x - player.pos.x;
      const dz = enemy.pos.z - player.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > reach + enemy.radius) continue;
      if (Math.abs(enemy.center().y - (player.pos.y + 1.15)) > 3.2) continue;
      const facing = dist > 0.01 ? (dx * forward.x + dz * forward.z) / dist : 1;
      if (facing < -0.05) continue;
      if (ctx.world.rayBlocked(eyes, enemy.center())) continue;
      const before = enemy.alive;
      enemy.takeDamage(damage, {
        point: { x: center.x, y: center.y, z: center.z },
        direction: { x: forward.x, y: 0, z: forward.z },
        source: "blast",
      }, fx);
      hitAny = true;
      if (before && !enemy.alive) killAny = true;
    }

    const nest = ctx.nest;
    if (nest && nest.alive) {
      const dx = nest.pos.x - player.pos.x;
      const dz = nest.pos.z - player.pos.z;
      const dist = Math.hypot(dx, dz);
      const facing = dist > 0.01 ? (dx * forward.x + dz * forward.z) / dist : 1;
      if (dist <= reach + nest.radius && facing > -0.05) {
        const before = nest.alive;
        nest.takeDamage(damage * 1.4, nest.center(), fx);
        hitAny = true;
        if (before && !nest.alive) killAny = true;
      }
    }

    if (hitAny) this.bus.emit("hitmarker", { weak: false, kill: killAny });
  }

  // -------------------------------------------------------------------------
  // Chainsaw
  // -------------------------------------------------------------------------

  private findChainsawTarget(player: Player, ctx: AbilityContext): Enemy | null {
    let best: Enemy | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    const eye = player.eyePosition();
    const forward = player.forwardXZ();
    for (const enemy of ctx.enemies) {
      if (!enemy.alive || enemy.def.boss) continue;
      const dx = enemy.pos.x - player.pos.x;
      const dz = enemy.pos.z - player.pos.z;
      const dist = Math.hypot(dx, dz);
      const reach = 3.15 + enemy.radius * 0.35;
      if (dist > reach) continue;
      if (Math.abs(enemy.center().y - (player.pos.y + 1.15)) > 2.9) continue;
      const facing = dist > 0.01 ? (dx * forward.x + dz * forward.z) / dist : 1;
      if (facing < 0.25) continue;
      if (ctx.world.rayBlocked(eye, enemy.center())) continue;
      const score = dist * (1.6 - facing);
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  private tryChainsaw(player: Player, ctx: AbilityContext): void {
    if (this.chainsawCooldown > 0) return;
    const target = this.findChainsawTarget(player, ctx);
    if (!target) {
      this.chainsawCooldown = 0.42;
      this.audio.playSfx("chainsaw", { volume: 0.36, rate: 1.28 });
      return;
    }
    const cost = target.def.chainsawCost;
    if (player.chainsawFuel < cost) {
      this.chainsawCooldown = 0.32;
      this.audio.playSfx("deny", { volume: 0.72 });
      this.bus.emit("toast", {
        text: `Бензопила: нужно топлива ${cost}, в запасе ${Math.floor(player.chainsawFuel)}`,
        tone: "warn",
      });
      return;
    }

    player.chainsawFuel -= cost;
    this.chainsawCooldown = 0.72;
    player.grantInvulnerability(0.68);
    player.kickFov(0.045);
    const center = target.center();
    const before = target.alive;

    this.effects.blood(center, target.bloodColor, 34, 1.5);
    this.effects.sparks(center, "#c7ff5a", 20, 1.3);
    this.effects.ringPulse(player.pos, 1.9, "#c7ff5a", 0.32, 0.2);
    this.effects.pulseFlash(center, "#e6ff9a", 1.3, 0.22);
    this.effects.addShake(0.52);
    this.audio.playSfx("chainsaw", { volume: 0.96 });
    this.rumble?.(0.72, 0.62, 190);

    target.kill("chainsaw", { effects: this.effects, audio: this.audio });
    player.bloodPunch = 1;
    this.bus.emit("hitmarker", { weak: false, kill: before && !target.alive });
  }

  // -------------------------------------------------------------------------
  // Flame Belch
  // -------------------------------------------------------------------------

  private tryFlame(player: Player, ctx: AbilityContext): void {
    if (player.flameCooldown > 0 || player.dead) return;
    player.flameCooldown = player.flameCooldownMax;
    const eye = player.eyePosition();
    const aim = player.aimDirection();
    const fx = { effects: this.effects, audio: this.audio };
    const damage = 8 * player.loadout.burnMultiplier;

    this.audio.playSfx("flame", { volume: 0.88 });
    this.effects.flameBurst(eye.add(aim.scale(0.35)).add(new Vector3(0, -0.14, 0)), aim, "#ff8a2a");
    this.effects.addShake(0.16);
    player.kickFov(0.024);
    this.rumble?.(0.5, 0.4, 150);

    let hitAny = false;
    let killedAny = false;
    for (const enemy of ctx.enemies) {
      if (!enemy.alive) continue;
      const center = enemy.center();
      const to = center.subtract(eye);
      const dist = to.length();
      if (dist > FLAME_RANGE + enemy.radius) continue;
      if (dist > 2.2) {
        const dot = to.scale(1 / Math.max(dist, 0.001)).dot(aim);
        if (dot < FLAME_CONE_COS) continue;
      }
      if (ctx.world.rayBlocked(eye, center)) continue;
      enemy.ignite(BASE_BURN_DURATION);
      const before = enemy.alive;
      const info: HitInfo = {
        point: { x: center.x, y: center.y, z: center.z },
        direction: { x: aim.x, y: aim.y, z: aim.z },
        source: "burn",
      };
      enemy.takeDamage(damage, info, fx);
      hitAny = true;
      if (before && !enemy.alive) killedAny = true;
    }
    const nest = ctx.nest;
    if (nest && nest.alive) {
      const to = nest.center().subtract(eye);
      const dist = to.length();
      if (dist <= FLAME_RANGE + nest.radius && to.scale(1 / Math.max(dist, 0.001)).dot(aim) >= FLAME_CONE_COS) {
        nest.takeDamage(damage * 2, nest.center(), fx);
        hitAny = true;
        if (!nest.alive) killedAny = true;
      }
    }
    if (hitAny) {
      this.bus.emit("hitmarker", { weak: false, kill: killedAny });
    }
  }

  // -------------------------------------------------------------------------
  // Interaction (VEGA / objectives)
  // -------------------------------------------------------------------------

  private tryInteract(player: Player, ctx: AbilityContext): void {
    if (this.interactCooldown > 0) return;
    const npc = ctx.npc;
    if (!npc || npc.distanceTo(player.pos.x, player.pos.z) > 3.5) return;
    this.interactCooldown = 0.35;
    npc.interact(this.audio, this.bus, this.effects);
  }
}
