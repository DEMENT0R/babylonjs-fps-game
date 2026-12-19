import { Vector3, type Scene } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import { CONTENT } from "./content";
import {
  Enemy,
  type DeathReason,
  type DetachedLimb,
  type EnemyCallbacks,
  type EnemyUpdateContext,
  type WeakPointRuntime,
} from "./Enemy";
import type { EffectsSystem, GoreLimbPart } from "./Effects";
import { GoreNest } from "./GoreNest";
import { BASE_BURN_DPS } from "./loadout";
import type { LootSystem } from "./Loot";
import { NpcRuntime } from "./Npc";
import type { Player } from "./Player";
import type { ProjectileSystem } from "./Projectiles";
import type {
  ArenaDef,
  ArenaRating,
  EnemyDef,
  EnemyId,
  FeedTone,
  GameEventMap,
  ItemId,
  MissionDef,
  QuestDef,
} from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";
import type { WeaponSystem } from "./Weapons";

export type EncounterState = "idle" | "active" | "cleared";

export interface ArenaCompletion {
  arenaId: string;
  kills: number;
  gloryKills: number;
  chainsawKills: number;
  elapsed: number;
  score: number;
  bestCombo: number;
  tokens: number;
  unlockWeapon: string | null;
  rating: ArenaRating;
  bonusTokens: number;
  deaths: number;
}

interface PendingSpawn {
  enemyId: EnemyId;
  x: number;
  z: number;
  delay: number;
  hoverHeight?: number;
}

const COMBO_WINDOW = 3.2;

/**
 * Arena director: waves, boss phases, gore nest objective, VEGA NPC, loot drops,
 * scoring/combo and completion. Enemy AI and projectiles live in their own systems.
 */
export class EncounterSystem {
  readonly enemies: Enemy[] = [];
  nest: GoreNest | null = null;
  npc: NpcRuntime | null = null;
  boss: Enemy | null = null;
  state: EncounterState = "idle";
  completion: ArenaCompletion | null = null;

  combo = 0;
  comboTimer = 0;
  score = 0;
  elapsed = 0;
  kills = 0;
  gloryKills = 0;
  chainsawKills = 0;
  bestCombo = 0;
  /** Deaths during the current arena (fed by Game on each player death). */
  deaths = 0;

  private scene!: Scene;
  private arena!: ArenaDef;
  private quest!: QuestDef;
  private mission!: MissionDef;
  private arenaIndex = 0;
  private world!: ArenaRuntime;
  private time = 0;
  private waveIndex = 0;
  private allWavesSpawned = false;
  private nextWaveTimer = 0;
  private nextWaveThreshold = 2;
  private pending: PendingSpawn[] = [];
  private objectiveText = "";
  private objectiveTitle = "";
  private objectiveCooldown = 0;
  private bossBarKey = "";
  private targetScore = 0;
  private master = false;

  constructor(
    private readonly player: Player,
    private readonly effects: EffectsSystem,
    private readonly audio: AudioSystem,
    private readonly bus: EventBus<GameEventMap>,
    private readonly projectiles: ProjectileSystem,
    private readonly weapons: WeaponSystem,
    private readonly loot: LootSystem,
  ) {}

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Clears the previous arena's actors/loot and starts a fresh encounter on the given world. */
  startArena(
    arena: ArenaDef,
    quest: QuestDef,
    mission: MissionDef,
    arenaIndex: number,
    world: ArenaRuntime,
    options: { master?: boolean } = {},
  ): void {
    this.cleanupActors();
    this.scene = world.scene;
    this.arena = arena;
    this.quest = quest;
    this.mission = mission;
    this.arenaIndex = arenaIndex;
    this.world = world;

    this.state = "active";
    this.completion = null;
    this.time = 0;
    this.elapsed = 0;
    this.waveIndex = 0;
    this.allWavesSpawned = arena.waves.length === 0;
    this.nextWaveTimer = arena.initialDelay ?? 2.6;
    this.nextWaveThreshold = arena.nextWaveThreshold ?? 2;
    this.pending = [];
    this.boss = null;
    this.combo = 0;
    this.comboTimer = 0;
    this.score = 0;
    this.kills = 0;
    this.gloryKills = 0;
    this.chainsawKills = 0;
    this.bestCombo = 0;
    this.deaths = 0;
    this.master = options?.master ?? false;
    this.targetScore = 0;
    for (const wave of arena.waves) {
      for (const group of wave.spawns) {
        this.targetScore += CONTENT.enemies.get(group.enemy).score * group.count;
      }
    }
    this.objectiveText = "";
    this.objectiveTitle = "";
    this.objectiveCooldown = 0;

    if (arena.nest) {
      this.nest = new GoreNest(world.scene, arena.nest.x, arena.nest.z, arena.nest.hp);
    }
    if (arena.npc) {
      const npcDef = CONTENT.npcs.get(arena.npc.npc);
      this.npc = new NpcRuntime(world.scene, npcDef, arena.npc.x, arena.npc.z);
    }
    for (const item of arena.items) {
      this.loot.spawnFixed(item.item, item.x, item.z);
    }
    this.emitObjective(true);
  }

  private cleanupActors(): void {
    for (const enemy of this.enemies) enemy.dispose();
    this.enemies.length = 0;
    this.projectiles.clear();
    this.loot.clear();
    if (this.nest) {
      this.nest.dispose();
      this.nest = null;
    }
    if (this.npc) {
      this.npc.dispose();
      this.npc = null;
    }
    this.pending = [];
    this.boss = null;
    this.state = "idle";
  }

  /** Full teardown when leaving the gameplay scene (menu / new arena build). */
  dispose(): void {
    this.cleanupActors();
  }

  // -------------------------------------------------------------------------
  // Public read helpers
  // -------------------------------------------------------------------------

  aliveCount(): number {
    let count = 0;
    for (const enemy of this.enemies) if (enemy.alive) count += 1;
    return count;
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  remainingThreats(): number {
    return this.aliveCount() + this.pending.length + (this.nest && this.nest.alive ? 1 : 0);
  }

  get currentArena(): ArenaDef {
    return this.arena;
  }

  get currentMission(): MissionDef {
    return this.mission;
  }

  get currentIndex(): number {
    return this.arenaIndex;
  }

  get currentWorld(): ArenaRuntime {
    return this.world;
  }

  get waveDisplay(): string {
    return `${Math.min(Math.max(this.waveIndex, 1), Math.max(1, this.arena.waves.length))}/${this.arena.waves.length}`;
  }

  // -------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    if (this.state === "idle") return;
    this.time += dt;

    if (this.state === "active") {
      this.elapsed += dt;
      this.updateWaveDirector(dt);
    }

    this.flushPendingSpawns(dt);

    const enemyCtx: EnemyUpdateContext = {
      dt,
      time: this.time,
      world: this.world,
      player: this.player,
      enemies: this.enemies,
      projectiles: this.projectiles,
      effects: this.effects,
      audio: this.audio,
    };
    for (const enemy of this.enemies) enemy.update(enemyCtx);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (enemy.expired) {
        enemy.dispose();
        this.enemies.splice(i, 1);
      }
    }

    if (this.nest) this.nest.update(dt, this.effects);
    if (this.npc) this.npc.update(dt);

    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.bus.emit("combo", { count: 0, score: this.score });
      }
    }

    if (this.state === "active") {
      this.checkBossBar();
      this.objectiveCooldown -= dt;
      if (this.objectiveCooldown <= 0) {
        this.objectiveCooldown = 0.12;
        this.emitObjective(false);
      }
      this.checkCompletion();
    }
  }

  private updateWaveDirector(dt: number): void {
    if (this.waveIndex >= this.arena.waves.length) return;
    this.nextWaveTimer -= dt;
    if (this.nextWaveTimer > 0) return;
    if (this.waveIndex > 0 && this.aliveCount() > this.nextWaveThreshold) return;
    const wave = this.arena.waves[this.waveIndex];
    this.waveIndex += 1;
    this.spawnWave(wave);
    const nextWave = this.arena.waves[this.waveIndex];
    this.nextWaveTimer = nextWave?.delay ?? 2.2;
    if (this.waveIndex >= this.arena.waves.length) this.allWavesSpawned = true;
  }

  private spawnWave(wave: { spawns: { enemy: EnemyId; count: number }[] }): void {
    let order = 0;
    for (const group of wave.spawns) {
      const def = CONTENT.enemies.get(group.enemy);
      for (let i = 0; i < group.count; i++) {
        if (def.boss) {
          const bossPos = this.bossSpawnPoint(def);
          this.pending.push({
            enemyId: group.enemy,
            x: bossPos.x,
            z: bossPos.z,
            delay: 0.05 + order * 0.2,
          });
        } else {
          const point = this.pickSpawnPoint(def);
          this.pending.push({
            enemyId: group.enemy,
            x: point.x,
            z: point.z,
            delay: 0.05 + order * 0.18,
          });
        }
        order += 1;
      }
    }
  }

  private bossSpawnPoint(def: EnemyDef): { x: number; z: number } {
    const z = Math.min(this.arena.depth / 2 - 11.5, 12.5);
    const resolved = this.world.resolveCircle(0, z, def.radius, 0, 0);
    return { x: resolved.x, z: resolved.z };
  }

  private pickSpawnPoint(def: EnemyDef): { x: number; z: number } {
    const points = this.arena.spawnPoints;
    const far = points.filter((p) => {
      const dx = p.x - this.player.pos.x;
      const dz = p.z - this.player.pos.z;
      return Math.hypot(dx, dz) >= 7.2 && !this.world.isHazard(p.x, p.z, def.radius + 0.8);
    });
    const base = far.length > 0 ? far : points;
    const free = base.filter((p) => {
      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        if (Math.hypot(enemy.pos.x - p.x, enemy.pos.z - p.z) < 1.9) return false;
      }
      for (const spawn of this.pending) {
        if (Math.hypot(spawn.x - p.x, spawn.z - p.z) < 1.7) return false;
      }
      return !this.world.isHazard(p.x, p.z, def.radius + 0.6);
    });
    const pool = free.length > 0 ? free : base;
    return pool[Math.floor(Math.random() * pool.length)] ?? { x: 0, z: 0 };
  }

  private flushPendingSpawns(dt: number): void {
    if (this.pending.length === 0) return;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const pending = this.pending[i];
      pending.delay -= dt;
      if (pending.delay > 0) continue;
      this.pending.splice(i, 1);
      if (this.state !== "active") continue;
      this.spawnEnemyAt(pending.enemyId, pending.x, pending.z);
    }
  }

  // -------------------------------------------------------------------------
  // Enemy spawning, callbacks, boss summons
  // -------------------------------------------------------------------------

  private createCallbacks(): EnemyCallbacks {
    return {
      burnDps: () => BASE_BURN_DPS * this.player.loadout.burnMultiplier,
      onBurnTick: (enemy) => this.handleBurnTick(enemy),
      onDeath: (enemy, reason) => this.handleEnemyDeath(enemy, reason),
      onBossSummon: (boss, enemyId, count) => this.summonMinions(boss, enemyId, count),
      onWeakPointBroken: (enemy, wp, cannonsDisabled) => this.handleWeakPointBroken(enemy, wp, cannonsDisabled),
    };
  }

  private spawnEnemyAt(enemyId: EnemyId, x: number, z: number): Enemy {
    const def = CONTENT.enemies.get(enemyId);
    let spawnX = x;
    let spawnZ = z;
    if (!def.flying) {
      const resolved = this.world.resolveCircle(x, z, def.radius, 0, 0);
      spawnX = resolved.x;
      spawnZ = resolved.z;
    } else {
      const limitX = this.world.boundX - 1.1;
      const limitZ = this.world.boundZ - 1.1;
      spawnX = Math.max(-limitX, Math.min(limitX, x));
      spawnZ = Math.max(-limitZ, Math.min(limitZ, z));
    }
    const hoverHeight = def.flying ? 2.05 + Math.random() * 0.45 : undefined;
    const enemy = new Enemy(
      this.scene,
      def,
      { x: spawnX, z: spawnZ, hoverHeight },
      this.createCallbacks(),
      this.master ? { health: 1.3, speed: 1.12 } : {},
    );
    enemy.yaw = Math.atan2(this.player.pos.x - spawnX, this.player.pos.z - spawnZ);
    this.enemies.push(enemy);

    const dist = Math.hypot(this.player.pos.x - spawnX, this.player.pos.z - spawnZ);
    this.effects.spawnPortal(new Vector3(spawnX, 0.05, spawnZ), def.color);
    this.audio.playSfx("spawnPortal", {
      volume: Math.max(0.22, Math.min(0.75, 1 - dist / 46)),
      rate: def.boss ? 0.68 : def.flying ? 1.15 : 1,
    });
    if (def.boss) {
      this.boss = enemy;
      this.bus.emit("bossChanged", { name: def.name, hp: enemy.hp, max: enemy.maxHp });
    }
    return enemy;
  }

  private summonMinions(boss: Enemy, enemyId: EnemyId, count: number): void {
    const def = CONTENT.enemies.get(enemyId);
    for (let i = 0; i < count; i++) {
      let x = 0;
      let z = 0;
      let found = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = boss.radius + 2.6 + Math.random() * 2.2;
        x = Math.max(-this.world.boundX + 1.4, Math.min(this.world.boundX - 1.4, boss.pos.x + Math.cos(angle) * radius));
        z = Math.max(-this.world.boundZ + 1.4, Math.min(this.world.boundZ - 1.4, boss.pos.z + Math.sin(angle) * radius));
        if (this.world.isHazard(x, z, def.radius + 0.8)) continue;
        if (!def.flying) {
          const resolved = this.world.resolveCircle(x, z, def.radius, 0, 0);
          if (Math.hypot(resolved.x - x, resolved.z - z) > 0.4) continue;
        }
        found = true;
        break;
      }
      if (!found) {
        const point = this.pickSpawnPoint(def);
        x = point.x;
        z = point.z;
      }
      this.pending.push({ enemyId, x, z, delay: 0.15 + i * 0.22 });
    }
  }

  private handleBurnTick(enemy: Enemy): void {
    if (this.loot.count > 78) return;
    if (Math.random() > 0.46) return;
    const center = enemy.center();
    this.loot.spawnDrop(
      "armorShard",
      center.x + (Math.random() - 0.5) * 1.1,
      center.y + Math.random() * 0.4,
      center.z + (Math.random() - 0.5) * 1.1,
      24,
    );
  }

  private handleWeakPointBroken(enemy: Enemy, wp: WeakPointRuntime, cannonsDisabled: boolean): void {
    this.bus.emit("feed", {
      text: `${enemy.def.name}: ${wp.def.label.toLowerCase()} разрушена`,
      tone: "warn",
    });
    if (cannonsDisabled) {
      this.bus.emit("feed", { text: `${enemy.def.name} обезоружен`, tone: "good" });
    }
  }

  private handleEnemyDeath(enemy: Enemy, reason: DeathReason): void {
    const bloodPunchDeath = enemy.deathSource === "bloodPunch" || enemy.deathSource === "bloodPunchWave";
    this.kills += 1;
    if (reason === "glory") this.gloryKills += 1;
    if (reason === "chainsaw") this.chainsawKills += 1;

    if (this.comboTimer > 0) this.combo += 1;
    else this.combo = 1;
    this.comboTimer = COMBO_WINDOW;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const comboMult = 1 + Math.max(0, this.combo - 1) * 0.15;
    const gained = Math.round(enemy.def.score * comboMult);
    this.score += gained;
    this.bus.emit("combo", { count: this.combo, score: this.score });

    const center = enemy.center();
    const heavy = enemy.def.chainsawCost >= 2;
    const dropCountScale = heavy ? 1.4 : 1;

    if (enemy.def.boss) {
      this.effects.explosion(center, 7, "#ff5a1f", "fire");
      this.effects.ringPulse(enemy.pos, 8, "#ff5a1f", 0.8, 0.08);
      this.effects.addShake(0.9);
      this.audio.playSfx("bossDie", { volume: 1 });
      this.bus.emit("bossChanged", null);
    } else {
      this.effects.sparks(center, enemy.def.color, 8, 1);
      this.audio.playSfx("kill", { volume: heavy ? 0.55 : 0.36, rate: heavy ? 0.72 : 1.08 });
    }
    this.handleGore(enemy, reason, center, heavy);

    let tone: FeedTone = "info";
    let label = `${enemy.def.name} уничтожен`;
    if (reason === "glory") {
      tone = "glory";
      label = `GLORY KILL · ${enemy.def.name}`;
    } else if (reason === "chainsaw") {
      tone = "saw";
      label = `БЕНЗОПИЛА · ${enemy.def.name}`;
    } else if (bloodPunchDeath) {
      tone = "glory";
      label = `КРОВАВЫЙ УДАР · ${enemy.def.name}`;
    } else if (reason === "burn") {
      tone = "good";
      label = `СОЖЖЁН · ${enemy.def.name}`;
    }
    this.bus.emit("feed", { text: label, tone, points: gained });

    if (this.loot.count < 95) {
      if (reason === "glory") {
        this.spawnDropAt(heavy ? "healthLarge" : "healthSmall", center.x, center.y, center.z, 1);
        this.spawnDropAt("healthSmall", center.x, center.y, center.z, 1);
        if (Math.random() < 0.35) this.spawnDropAt("armorShard", center.x, center.y, center.z, 1);
      } else if (reason === "chainsaw") {
        this.spawnDropAt("ammoCache", center.x, center.y, center.z, Math.max(1, enemy.def.chainsawCost));
      } else if (enemy.deathSource === "bloodPunch") {
        // Inner-circle Blood Punch kills drop health like Glory Kills; outer shockwave kills do not.
        this.spawnDropAt(heavy ? "healthLarge" : "healthSmall", center.x, center.y, center.z, 1);
        if (heavy) this.spawnDropAt("healthSmall", center.x, center.y, center.z, 1);
      } else if (reason === "burn") {
        this.spawnDropAt("armorShard", center.x, center.y, center.z, Math.max(2, Math.round(enemy.def.chainsawCost * 1.6)));
      }
      // Standard loot table (bosses guarantee their entries via chance = 1).
      for (const entry of enemy.def.drops) {
        if (Math.random() > entry.chance) continue;
        const min = entry.min ?? 1;
        const max = entry.max ?? min;
        const count = min + Math.floor(Math.random() * (max - min + 1));
        this.spawnDropAt(entry.item, center.x, center.y, center.z, count);
      }
    }
  }

  /** Doom Eternal-style gore: blood color, gibs, dismemberment, pools and screen splatter. */
  private handleGore(enemy: Enemy, reason: DeathReason, center: Vector3, heavy: boolean): void {
    const effects = this.effects;
    const blood = enemy.bloodColor;
    const bloodPunchDeath = enemy.deathSource === "bloodPunch" || enemy.deathSource === "bloodPunchWave";
    const unit = Math.max(0.8, enemy.def.height / 2);
    const direction = new Vector3(enemy.pos.x - this.player.pos.x, 0.14, enemy.pos.z - this.player.pos.z);
    if (direction.lengthSquared() < 1e-4) direction.set(0, 0.14, 1);
    direction.normalize();
    const detached: DetachedLimb[] = [];
    const sever = (part: GoreLimbPart): boolean => {
      const limb = enemy.detachLimb(part);
      if (!limb) return false;
      detached.push(limb);
      return true;
    };
    const boss = Boolean(enemy.def.boss);
    let pools = 1;
    let splats = 2;

    if (boss) {
      effects.blood(center, blood, 70, 2.2);
      effects.gibBurst(center, blood, {
        count: 20,
        bones: 7,
        armor: 10,
        scale: unit * 0.72,
        power: 1.25,
        direction,
      });
      pools = 2;
      splats = 6;
    } else if (reason === "glory") {
      const jawOnly = enemy.def.id === "cacodemon";
      sever(jawOnly ? "jaw" : "head");
      const firstArm: GoreLimbPart = Math.random() < 0.5 ? "armL" : "armR";
      sever(firstArm);
      if (Math.random() < 0.55 || heavy) sever(firstArm === "armL" ? "armR" : "armL");
      if (!jawOnly && heavy && Math.random() < 0.35) sever(Math.random() < 0.5 ? "legL" : "legR");
      effects.blood(center, blood, 34 + Math.round(unit * 10), 1.35 + unit * 0.28);
      effects.gibBurst(center, blood, {
        count: 9 + Math.round(unit * 3),
        bones: 3,
        armor: heavy ? 4 : 2,
        scale: unit * 0.92,
        power: 1.18,
        direction,
      });
      pools = 2;
      splats = 4;
    } else if (reason === "chainsaw") {
      // Waist-level bisection: legs come off ground demons; flyers lose their jaw and tentacles.
      let cut = sever("legL");
      if (cut) sever("legR");
      if (!cut) {
        if (sever("armL")) cut = true;
        sever("armR");
        if (sever("jaw")) cut = true;
      }
      if (heavy) sever(Math.random() < 0.5 ? "armL" : "armR");
      effects.blood(center, blood, 46 + Math.round(unit * 12), 1.5 + unit * 0.24);
      effects.gibBurst(center, blood, {
        count: 12 + Math.round(unit * 4),
        bones: 4,
        armor: heavy ? 4 : 2,
        scale: unit * 1.06,
        power: 1.15,
        direction,
      });
      pools = 2;
      splats = 5;
    } else if (bloodPunchDeath) {
      sever("head");
      sever(Math.random() < 0.5 ? "armL" : "armR");
      if (heavy) sever(Math.random() < 0.5 ? "armL" : "armR");
      effects.blood(center, blood, 38 + Math.round(unit * 12), 1.85 + unit * 0.3);
      effects.gibBurst(center, blood, {
        count: 14 + Math.round(unit * 4),
        bones: 5,
        armor: heavy ? 5 : 2,
        scale: unit * 1.02,
        power: 1.42,
        direction,
      });
      pools = 2;
      splats = 5;
    } else if (reason === "burn") {
      effects.blood(center, blood, 10, 0.9 * unit);
      effects.gibBurst(center, blood, {
        count: 3,
        bones: 1,
        armor: 0,
        scale: unit * 0.8,
        power: 0.65,
        direction,
      });
      splats = 1;
    } else {
      let detachedWeak = false;
      if (enemy.deathWeakPoint === "head") detachedWeak = sever("head");
      else if (enemy.deathWeakPoint === "eye") detachedWeak = sever("jaw");
      else if (enemy.deathWeakPoint === "cannonL") detachedWeak = sever("armL");
      else if (enemy.deathWeakPoint === "cannonR") detachedWeak = sever("armR");
      if (!detachedWeak && enemy.deathDamage >= enemy.maxHp * 0.72) {
        if (enemy.model.head) detachedWeak = sever("head");
        else if (enemy.model.jaw && Math.random() < 0.7) detachedWeak = sever("jaw");
        if (!detachedWeak && heavy) detachedWeak = sever(Math.random() < 0.5 ? "armL" : "armR");
      } else if (!detachedWeak && Math.random() < 0.18 && enemy.model.head) {
        detachedWeak = sever("head");
      }
      if (detachedWeak && heavy && Math.random() < 0.6) sever(Math.random() < 0.5 ? "armL" : "armR");
      effects.blood(center, blood, 18 + Math.round(unit * 8) + (detachedWeak ? 10 : 0), 1.12 + unit * 0.22);
      effects.gibBurst(center, blood, {
        count: 5 + Math.round(unit * 2) + (detachedWeak ? 3 : 0),
        bones: detachedWeak ? 3 : 1,
        armor: heavy ? 4 : 0,
        scale: unit * 0.86,
        power: detachedWeak ? 1.05 : 0.88,
        direction,
      });
      splats = detachedWeak ? 3 : 2;
    }

    for (const limb of detached) effects.gibLimb(limb.position, limb.part, blood, limb.size, direction);

    // Back-spatter on whatever wall or obstacle sits behind the victim.
    const sprayDir = direction.clone();
    sprayDir.y = 0.1;
    sprayDir.normalize();
    const wallHit = this.world?.raycast(center, sprayDir, 10.5);
    if (wallHit) {
      const normal = new Vector3(wallHit.nx, wallHit.ny, wallHit.nz);
      if (normal.lengthSquared() < 0.05) normal.set(0, 1, 0);
      normal.normalize();
      effects.bloodDecal(
        new Vector3(wallHit.x, Math.max(0.08, wallHit.y), wallHit.z),
        blood,
        Math.min(2.4, 0.9 + enemy.radius * 1.35 + Math.random() * 0.35),
        normal,
      );
      if (Math.random() < 0.7) {
        const side = new Vector3(-sprayDir.z, 0, sprayDir.x).scale((Math.random() - 0.5) * 1.4);
        effects.bloodDecal(
          new Vector3(wallHit.x + side.x, Math.max(0.08, wallHit.y + (Math.random() - 0.5) * 0.7), wallHit.z + side.z),
          blood,
          0.55 + Math.random() * 0.55,
          normal,
        );
      }
    }

    const baseY = 0.012;
    for (let i = 0; i < pools; i++) {
      const ox = (Math.random() - 0.5) * enemy.radius * (i === 0 ? 0.3 : 1.1);
      const oz = (Math.random() - 0.5) * enemy.radius * (i === 0 ? 0.3 : 1.1);
      effects.bloodDecal(
        new Vector3(enemy.pos.x + ox, baseY, enemy.pos.z + oz),
        blood,
        (i === 0 ? 1.45 : 0.95) + enemy.radius * (i === 0 ? 1.1 : 0.6),
      );
    }
    for (let i = 0; i < splats; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = (0.5 + Math.random() * 1.5) * Math.max(0.8, enemy.radius * 1.6 + 0.7);
      effects.bloodDecal(
        new Vector3(enemy.pos.x + Math.cos(angle) * dist, baseY + 0.002, enemy.pos.z + Math.sin(angle) * dist),
        blood,
        0.42 + Math.random() * 0.65,
      );
    }

    const distToPlayer = Math.hypot(enemy.pos.x - this.player.pos.x, enemy.pos.z - this.player.pos.z);
    const strength =
      reason === "glory"
        ? 0.62
        : reason === "chainsaw"
          ? 0.7
          : bloodPunchDeath
            ? 0.58
            : boss
            ? 0.48
            : distToPlayer < 4.2 + enemy.radius
              ? 0.32
              : 0;
    if (strength > 0) this.bus.emit("goreSplash", { strength });
  }

  private spawnDropAt(item: ItemId, x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      if (this.loot.count >= 100) return;
      const spread = 0.75;
      this.loot.spawnDrop(
        item,
        x + (Math.random() - 0.5) * spread,
        Math.max(0.6, y + Math.random() * 0.4),
        z + (Math.random() - 0.5) * spread,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Boss bar, objective, completion
  // -------------------------------------------------------------------------

  private checkBossBar(): void {
    const boss = this.boss;
    const key = boss && boss.alive ? `${Math.ceil(boss.hp)}` : "none";
    if (key === this.bossBarKey) return;
    this.bossBarKey = key;
    if (boss && boss.alive) {
      this.bus.emit("bossChanged", { name: boss.def.name, hp: Math.max(0, boss.hp), max: boss.maxHp });
    } else {
      this.bus.emit("bossChanged", null);
    }
  }

  private emitObjective(force: boolean): void {
    if (!this.quest) return;
    const alive = this.aliveCount() + this.pending.length;
    let detail = "";
    if (this.quest.type === "goreNest") {
      if (this.nest && this.nest.alive) {
        detail = `Гнездо: ${Math.ceil(this.nest.hp)} / ${this.nest.maxHp} прочности · Демонов: ${alive}`;
      } else {
        detail = `Гнездо разрушено · Добейте демонов: ${alive}`;
      }
    } else if (this.quest.type === "boss") {
      if (this.boss && this.boss.alive) {
        detail = `Тиран Разрушения · Фаза ${Math.min(3, this.boss.phaseIndex + 1)}/3 · Свита: ${Math.max(0, alive - 1)}`;
      } else {
        detail = `Титан пал · Добейте свиту: ${alive}`;
      }
    } else {
      if (this.waveIndex === 0 && alive === 0 && !this.allWavesSpawned) {
        detail = "Приготовьтесь к атаке…";
      } else if (this.allWavesSpawned) {
        detail = `Все волны в бою · Осталось демонов: ${alive}`;
      } else {
        detail = `Волна ${Math.min(this.waveIndex, this.arena.waves.length)}/${this.arena.waves.length} · Демонов: ${alive}`;
      }
    }
    if (this.state === "cleared") detail = "Арена очищена";
    if (!force && detail === this.objectiveText && this.objectiveTitle === this.quest.title) return;
    this.objectiveText = detail;
    this.objectiveTitle = this.quest.title;
    this.bus.emit("objectiveChanged", { title: this.quest.title, detail });
  }

  private checkCompletion(): void {
    if (this.state !== "active") return;
    if (!this.allWavesSpawned || this.pending.length > 0) return;
    if (this.aliveCount() > 0) return;
    if (this.nest && this.nest.alive) return;
    this.state = "cleared";
    this.objectiveText = "Арена очищена";
    this.bus.emit("objectiveChanged", { title: this.quest.title, detail: "Арена очищена" });

    // Slayer rating: score vs. the arena's par score, minus a per-death penalty.
    const ratio = this.targetScore > 0 ? this.score / this.targetScore : 0;
    const rank = ratio - this.deaths * 0.4;
    let rating: ArenaRating = "C";
    if (rank >= 1.2) rating = "S";
    else if (rank >= 0.9) rating = "A";
    else if (rank >= 0.55) rating = "B";
    const bonusTokens = rating === "S" ? 2 : rating === "A" ? 1 : 0;

    this.completion = {
      arenaId: this.arena.id,
      kills: this.kills,
      gloryKills: this.gloryKills,
      chainsawKills: this.chainsawKills,
      elapsed: this.elapsed,
      score: this.score,
      bestCombo: this.bestCombo,
      tokens: this.quest.rewardTokens + bonusTokens,
      unlockWeapon: this.arena.unlockWeapon ?? null,
      rating,
      bonusTokens,
      deaths: this.deaths,
    };
    this.bus.emit("bossChanged", null);
    this.audio.playSfx("arenaClear", { volume: 0.9 });
    this.bus.emit("arenaCleared", { arenaId: this.arena.id });
  }
}
