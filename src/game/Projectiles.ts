import { Color3, Mesh, MeshBuilder, Scene, StandardMaterial, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EffectsSystem } from "./Effects";
import type { Enemy } from "./Enemy";
import type { GoreNest } from "./GoreNest";
import type { Player } from "./Player";
import type { HitInfo } from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";

export type ProjectileOwner = "player" | "enemy";
export type ProjectileStyle = "fire" | "plasma" | "cannon" | "rocket" | "grenade";

export interface ProjectileSpawn {
  origin: Vector3;
  direction: Vector3;
  speed: number;
  damage: number;
  radius: number;
  owner: ProjectileOwner;
  style: ProjectileStyle;
  color: string;
  splashDamage?: number;
  splashRadius?: number;
  life?: number;
  gravity?: number;
}

export interface ProjectileFeedback {
  weak: boolean;
  weakPointLabel?: string;
  kill: boolean;
}

export interface ProjectileUpdateContext {
  world: ArenaRuntime;
  player: Player;
  enemies: Enemy[];
  nest: GoreNest | null;
  onPlayerHitFeedback?: (feedback: ProjectileFeedback) => void;
}

interface ActiveProjectile extends ProjectileSpawn {
  pos: Vector3;
  vel: Vector3;
  mesh: Mesh;
  ttl: number;
}

const ROCKET_STYLES: ProjectileStyle[] = ["rocket", "grenade"];
const MAX_PROJECTILES = 160;

function segmentSphereHit(
  from: Vector3,
  to: Vector3,
  center: Vector3,
  radius: number,
): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const fx = from.x - center.x;
  const fy = from.y - center.y;
  const fz = from.z - center.z;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < 1e-9) return null;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrt = Math.sqrt(disc);
  let t = (-b - sqrt) / (2 * a);
  if (t < 0) t = (-b + sqrt) / (2 * a);
  if (t < 0 || t > 1) return null;
  return t;
}

/** Simulates player and demon projectiles, blast damage and impact effects. */
export class ProjectileSystem {
  private readonly active: ActiveProjectile[] = [];
  private readonly materials = new Map<string, StandardMaterial>();

  constructor(
    private readonly scene: Scene,
    private readonly effects: EffectsSystem,
    private readonly audio: AudioSystem,
  ) {}

  get count(): number {
    return this.active.length;
  }

  spawn(params: ProjectileSpawn): void {
    if (this.active.length >= MAX_PROJECTILES) return;
    const dir = params.direction.clone();
    if (dir.lengthSquared() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    const mesh = this.createMesh(params);
    const pos = params.origin.clone();
    mesh.position.copyFrom(pos);
    const speed = params.speed;
    this.active.push({
      ...params,
      direction: dir,
      color: params.color,
      gravity: params.gravity ?? 0,
      life: params.life ?? 3.5,
      pos,
      vel: dir.scale(speed),
      mesh,
      ttl: params.life ?? 3.5,
    });
  }

  clear(): void {
    for (const projectile of this.active) projectile.mesh.dispose(false, false);
    this.active.length = 0;
  }

  dispose(): void {
    this.clear();
    for (const material of this.materials.values()) material.dispose(false, false);
    this.materials.clear();
  }

  update(dt: number, ctx: ProjectileUpdateContext): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.ttl -= dt;
      if (p.ttl <= 0) {
        if (p.owner === "player" && (p.splashRadius ?? 0) > 0) {
          this.explodePlayerProjectile(p, p.pos.clone(), ctx);
        } else {
          this.removeAt(i);
        }
        continue;
      }

      const prev = p.pos.clone();
      if (p.gravity && p.gravity !== 0) p.vel.y -= p.gravity * dt;
      const stepVec = p.vel.scale(dt);
      const stepLength = stepVec.length();
      if (stepLength < 1e-5) continue;
      const dir = stepVec.scale(1 / stepLength);
      const next = prev.add(stepVec);

      const worldHit = ctx.world.raycast(prev, dir, stepLength);
      let bestT = worldHit ? worldHit.distance / stepLength : Number.POSITIVE_INFINITY;
      let hitKind: "world" | "enemy" | "nest" | "player" | null = worldHit ? "world" : null;
      let enemyHit: Enemy | null = null;
      let weakPointId: string | undefined;
      let weakPointLabel: string | undefined;
      let nestHit: GoreNest | null = null;
      const hitPoint = worldHit ? new Vector3(worldHit.x, worldHit.y, worldHit.z) : prev.clone();
      const hitNormal = worldHit ? new Vector3(worldHit.nx, worldHit.ny, worldHit.nz) : undefined;

      if (p.owner === "player") {
        for (const enemy of ctx.enemies) {
          if (!enemy.alive) continue;
          let enemyT = segmentSphereHit(prev, next, enemy.center(), enemy.bodyRadius + p.radius);
          let candidateWeakId: string | undefined;
          for (const wp of enemy.weakPoints) {
            if (wp.destroyed) continue;
            const tWp = segmentSphereHit(prev, next, enemy.worldWeakPoint(wp), wp.def.radius + p.radius);
            if (tWp !== null && (enemyT === null || tWp < enemyT)) {
              enemyT = tWp;
              candidateWeakId = wp.def.id;
            }
          }
          if (enemyT !== null && enemyT < bestT) {
            bestT = enemyT;
            hitKind = "enemy";
            enemyHit = enemy;
            weakPointId = candidateWeakId;
            weakPointLabel = candidateWeakId ? enemy.weakPoints.find((wp) => wp.def.id === candidateWeakId)?.def.label : undefined;
            hitPoint.copyFrom(prev.add(stepVec.scale(enemyT)));
          }
        }
        const nest = ctx.nest;
        if (nest && nest.alive) {
          const tNest = segmentSphereHit(prev, next, nest.center(), nest.radius + p.radius);
          if (tNest !== null && tNest < bestT) {
            bestT = tNest;
            hitKind = "nest";
            nestHit = nest;
            enemyHit = null;
            weakPointId = undefined;
            weakPointLabel = undefined;
            hitPoint.copyFrom(prev.add(stepVec.scale(tNest)));
          }
        }
      } else {
        const tPlayer = segmentSphereHit(prev, next, ctx.player.chestPosition(), 0.68 + p.radius);
        if (tPlayer !== null && tPlayer < bestT) {
          bestT = tPlayer;
          hitKind = "player";
          hitPoint.copyFrom(prev.add(stepVec.scale(tPlayer)));
        }
      }

      if (hitKind === null) {
        p.pos.copyFrom(next);
        p.mesh.position.copyFrom(p.pos);
        continue;
      }

      if (p.owner === "player") {
        if (hitKind !== "player") {
          this.handlePlayerProjectileHit(p, hitKind, hitPoint, dir, ctx, enemyHit, nestHit, weakPointId, weakPointLabel, hitNormal);
        }
      } else {
        this.handleEnemyProjectileHit(p, hitKind, hitPoint, ctx, hitNormal);
      }
      this.removeAt(i);
    }
  }

  // -------------------------------------------------------------------------
  // Collision resolution
  // -------------------------------------------------------------------------

  private handlePlayerProjectileHit(
    p: ActiveProjectile,
    hitKind: "world" | "enemy" | "nest",
    point: Vector3,
    dir: Vector3,
    ctx: ProjectileUpdateContext,
    enemyHit: Enemy | null,
    nestHit: GoreNest | null,
    weakPointId: string | undefined,
    weakPointLabel: string | undefined,
    normal: Vector3 | undefined,
  ): void {
    let directHit = false;
    let weakHit = false;
    let killed = false;

    if (hitKind === "enemy" && enemyHit) {
      directHit = true;
      weakHit = Boolean(weakPointId);
      const info: HitInfo = {
        weakPointId,
        weakPointLabel,
        point: { x: point.x, y: point.y, z: point.z },
        direction: { x: dir.x, y: dir.y, z: dir.z },
        source: "projectile",
      };
      enemyHit.takeDamage(p.damage, info, { effects: this.effects, audio: this.audio });
      killed = !enemyHit.alive;
    } else if (hitKind === "nest" && nestHit) {
      directHit = true;
      nestHit.takeDamage(p.damage, point, { effects: this.effects, audio: this.audio });
      this.effects.impact(point, "#ff6a3a", "flesh");
    }

    const hasSplash = (p.splashRadius ?? 0) > 0 && (p.splashDamage ?? 0) > 0;
    if (hasSplash) {
      const splash = this.applySplash(point, p, ctx);
      killed = killed || splash.killedAny;
      if (hitKind === "enemy" && enemyHit) this.effects.impact(point, enemyHit.bloodColor, "flesh");
      this.effects.explosion(
        point,
        p.splashRadius ?? 3,
        p.color,
        ROCKET_STYLES.includes(p.style) ? "rocket" : "fire",
        hitKind === "world" ? normal : undefined,
      );
      this.playExplosionSound(point, p.style, ctx.player);
      if (splash.hitAny || directHit) {
        ctx.onPlayerHitFeedback?.({ weak: weakHit, weakPointLabel, kill: killed });
      }
      return;
    }

    if (directHit) {
      if (hitKind === "enemy" && enemyHit) {
        this.effects.impact(point, enemyHit.bloodColor, "flesh");
        this.audio.playSfx("hit", { volume: 0.4, rate: p.style === "plasma" ? 1.3 : 1 });
      }
      ctx.onPlayerHitFeedback?.({ weak: weakHit, weakPointLabel, kill: killed });
    } else {
      this.effects.impact(point, p.color, p.style === "plasma" ? "energy" : "metal", hitKind === "world" ? normal : undefined);
      this.audio.playSfx("hit", { volume: 0.22, rate: p.style === "plasma" ? 1.35 : 1.1 });
    }
  }

  private explodePlayerProjectile(p: ActiveProjectile, point: Vector3, ctx: ProjectileUpdateContext): void {
    const hasSplash = (p.splashRadius ?? 0) > 0 && (p.splashDamage ?? 0) > 0;
    if (!hasSplash) {
      this.effects.impact(point, p.color, "metal");
      return;
    }
    const result = this.applySplash(point, p, ctx);
    this.effects.explosion(point, p.splashRadius ?? 3, p.color, ROCKET_STYLES.includes(p.style) ? "rocket" : "fire");
    this.playExplosionSound(point, p.style, ctx.player);
    if (result.hitAny) {
      ctx.onPlayerHitFeedback?.({ weak: false, kill: result.killedAny });
    }
  }

  private applySplash(point: Vector3, p: ActiveProjectile, ctx: ProjectileUpdateContext): { hitAny: boolean; killedAny: boolean } {
    const radius = p.splashRadius ?? 0;
    const damage = p.splashDamage ?? 0;
    if (radius <= 0 || damage <= 0) return { hitAny: false, killedAny: false };
    let hitAny = false;
    let killedAny = false;
    for (const enemy of ctx.enemies) {
      if (!enemy.alive) continue;
      const center = enemy.center();
      const dist = Vector3.Distance(point, center);
      const reach = radius + enemy.def.radius * 0.5;
      if (dist > reach) continue;
      const falloff = Math.max(0.22, 1 - dist / reach);
      const info: HitInfo = {
        point: { x: point.x, y: point.y, z: point.z },
        direction: { x: 0, y: 0, z: 1 },
        source: "blast",
      };
      enemy.takeDamage(damage * falloff, info, { effects: this.effects, audio: this.audio });
      hitAny = true;
      if (!enemy.alive) killedAny = true;
    }
    const nest = ctx.nest;
    if (nest && nest.alive) {
      const dist = Vector3.Distance(point, nest.center());
      if (dist <= radius + nest.radius) {
        nest.takeDamage(damage * Math.max(0.3, 1 - dist / (radius + nest.radius)), point, { effects: this.effects, audio: this.audio });
        hitAny = true;
      }
    }
    return { hitAny, killedAny };
  }

  private handleEnemyProjectileHit(
    p: ActiveProjectile,
    hitKind: "world" | "player" | "enemy" | "nest",
    point: Vector3,
    ctx: ProjectileUpdateContext,
    normal: Vector3 | undefined,
  ): void {
    const hasSplash = (p.splashRadius ?? 0) > 0 && (p.splashDamage ?? 0) > 0;
    if (hitKind === "player") {
      ctx.player.takeDamage(p.damage, p.pos.x, p.pos.z, "hit");
      if (p.style === "plasma") this.effects.sparks(point, p.color, 10, 1);
      else this.effects.sparks(point, p.color, 9, 0.9);
      return;
    }
    if (p.style === "plasma") {
      this.effects.impact(point, p.color, "energy", hitKind === "world" ? normal : undefined);
      this.audio.playSfx("hit", { volume: 0.2, rate: 1.35 });
    } else {
      this.effects.explosion(
        point,
        Math.min(2.2, p.splashRadius ?? 1.5),
        p.color,
        "fire",
        hitKind === "world" ? normal : undefined,
      );
      this.playExplosionSound(point, "fire", ctx.player);
    }
    if (hasSplash) {
      const playerPos = ctx.player.chestPosition();
      const dist = Vector3.Distance(point, playerPos);
      const radius = p.splashRadius ?? 0;
      if (dist <= radius) {
        const falloff = Math.max(0.35, 1 - dist / radius);
        ctx.player.takeDamage((p.splashDamage ?? 0) * falloff, point.x, point.z, "hit");
      }
    }
  }

  private playExplosionSound(point: Vector3, style: ProjectileStyle, player: Player): void {
    const dist = Vector3.Distance(point, player.eyePosition());
    const volume = Math.max(0.22, Math.min(0.95, 1 - dist / 55));
    this.audio.playSfx("explosion", {
      volume,
      rate: style === "grenade" ? 1.3 : style === "plasma" ? 1.15 : 1,
    });
    if (dist < 28) this.effects.addShake(Math.min(0.6, (1 - dist / 28) * 0.55));
  }

  private removeAt(index: number): void {
    const projectile = this.active[index];
    projectile.mesh.dispose(false, false);
    this.active.splice(index, 1);
  }

  // -------------------------------------------------------------------------
  // Visuals
  // -------------------------------------------------------------------------

  private createMesh(params: ProjectileSpawn): Mesh {
    const key = `${params.style}|${params.color}`;
    let material = this.materials.get(key);
    if (!material) {
      material = new StandardMaterial(`projectile_${key}`, this.scene);
      material.disableLighting = true;
      material.emissiveColor = Color3.FromHexString(params.color);
      material.specularColor = Color3.Black();
      material.diffuseColor = Color3.Black();
      this.materials.set(key, material);
    }
    const sphere = MeshBuilder.CreateSphere("projectile", { diameter: 1, segments: 8 }, this.scene);
    sphere.material = material;
    sphere.isPickable = false;
    sphere.alwaysSelectAsActiveMesh = true;
    switch (params.style) {
      case "rocket":
        sphere.scaling.set(0.22, 0.22, 0.68);
        sphere.lookAt(params.origin.add(params.direction));
        break;
      case "grenade":
        sphere.scaling.set(0.22, 0.22, 0.22);
        break;
      case "cannon":
        sphere.scaling.set(0.42, 0.42, 0.42);
        break;
      case "fire":
        sphere.scaling.set(0.48, 0.48, 0.48);
        break;
      case "plasma":
      default:
        sphere.scaling.set(0.26, 0.26, 0.5);
        sphere.lookAt(params.origin.add(params.direction));
        break;
    }
    return sphere;
  }
}
