import { Color3, Scene, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EffectsSystem } from "./Effects";
import { createGoreNestModel, type GoreNestModel } from "./world/Models";

export interface NestFeedback {
  effects: EffectsSystem;
  audio: AudioSystem;
}

/** Destructible gore nest objective that keeps spawning waves until destroyed. */
export class GoreNest {
  readonly model: GoreNestModel;
  readonly pos = new Vector3();
  readonly radius = 1.25;
  readonly maxHp: number;
  hp: number;
  alive = true;

  private pulseTime = 0;
  private hitFlash = 0;
  private hitSoundCooldown = 0;
  private deathTimer = 0;
  private readonly baseCore = new Color3(1, 0.42, 0.16);
  private readonly baseVein = new Color3(1, 0.3, 0.37);

  constructor(scene: Scene, x: number, z: number, hp: number) {
    this.model = createGoreNestModel(scene);
    this.pos.set(x, 0, z);
    this.model.root.position.copyFrom(this.pos);
    this.hp = hp;
    this.maxHp = hp;
  }

  center(): Vector3 {
    return new Vector3(this.pos.x, 1.4, this.pos.z);
  }

  takeDamage(amount: number, point: Vector3, ctx: NestFeedback): void {
    if (!this.alive || amount <= 0) return;
    this.hp = Math.max(0, this.hp - amount);
    this.hitFlash = 1;
    if (this.hitSoundCooldown <= 0) {
      ctx.audio.playSfx("goreNestHit", { volume: 0.75, rate: 0.9 + Math.random() * 0.25 });
      this.hitSoundCooldown = 0.09;
    }
    ctx.effects.blood(point, "#ff4a44", 10, 0.9);
    if (this.hp <= 0) {
      this.alive = false;
      this.deathTimer = 1.15;
      ctx.audio.playSfx("goreNestBreak", { volume: 1 });
      ctx.effects.explosion(this.center(), 3.8, "#ff5a44", "fire");
      ctx.effects.blood(this.center(), "#c81e2e", 34, 1.5);
      ctx.effects.addShake(0.75);
    }
  }

  update(dt: number, effects: EffectsSystem): void {
    this.pulseTime += dt;
    this.hitFlash = Math.max(0, this.hitFlash - dt * 5.5);
    this.hitSoundCooldown = Math.max(0, this.hitSoundCooldown - dt);
    const root = this.model.root;
    if (!this.alive) {
      this.deathTimer -= dt;
      const k = Math.max(0, this.deathTimer / 1.15);
      const ease = k * k;
      root.scaling.set(ease * 1.08, ease * 0.92, ease * 1.08);
      root.rotation.z = (1 - k) * 0.25;
      if (this.deathTimer <= 0) root.setEnabled(false);
      return;
    }

    const pulse = 1 + Math.sin(this.pulseTime * 3.4) * 0.035 + this.hitFlash * 7 * 0.01;
    root.scaling.set(pulse, 1 + Math.sin(this.pulseTime * 2.1) * 4 * 0.01, pulse);
    root.rotation.y = Math.sin(this.pulseTime * 0.35) * 0.04;
    this.model.core.scaling.set(0.82 * (1 + Math.sin(this.pulseTime * 5.2) * 0.08), 0.82 * (1 + Math.sin(this.pulseTime * 5.2) * 0.08), 0.6);
    this.model.tendrils.forEach((tendril, index) => {
      const baseZ = tendril.rotation.z;
      const targetZ = baseZ + Math.sin(this.pulseTime * 1.8 + index * 1.3) * 0.08;
      tendril.rotation.z += (targetZ - tendril.rotation.z) * Math.min(1, dt * 4);
    });
    this.model.sacs.forEach((sac, index) => {
      const scale = 1 + Math.sin(this.pulseTime * 2.8 + index * 2.1) * 0.055;
      sac.scaling.setAll(scale);
    });
    const flash = this.hitFlash * 0.8;
    this.model.pulseMaterials.forEach((material, index) => {
      const base = index === 0 ? this.baseCore : this.baseVein;
      material.emissiveColor.set(base.r + flash, base.g + flash * 0.85, base.b + flash * 0.75);
    });
    if (Math.random() < dt * 1.2) {
      effects.pulseFlash(this.center().add(new Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.8, 0.8)), "#ff4a44", 0.5, 0.35);
    }
  }

  dispose(): void {
    this.model.root.dispose(false, true);
  }
}
