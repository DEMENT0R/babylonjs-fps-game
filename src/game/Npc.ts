import { Scene, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import type { EffectsSystem } from "./Effects";
import type { NpcDef } from "./types";
import type { GameEventMap } from "./types";
import { createVegaModel, type VegaModel } from "./world/Models";

/** Friendly VEGA terminal: animated hologram, proximity interaction and rotating intel lines. */
export class NpcRuntime {
  readonly model: VegaModel;
  readonly pos = new Vector3();
  private time = 0;
  private lineIndex = 0;
  private pulse = 0;

  constructor(
    scene: Scene,
    readonly def: NpcDef,
    x: number,
    z: number,
  ) {
    this.model = createVegaModel(scene);
    this.pos.set(x, 0, z);
    this.model.root.position.copyFrom(this.pos);
    this.model.root.rotation.y = Math.atan2(-x, -z);
  }

  update(dt: number): void {
    this.time += dt;
    this.pulse = Math.max(0, this.pulse - dt * 2.4);
    this.model.ringOuter.rotation.y = this.time * 0.8;
    this.model.ringOuter.rotation.x = Math.sin(this.time * 0.7) * 0.35 + 0.25;
    this.model.ringInner.rotation.y = -this.time * 1.15;
    this.model.ringInner.rotation.z = Math.sin(this.time * 0.9) * 0.25;
    this.model.holo.position.y = 1.95 + Math.sin(this.time * 1.7) * 0.055;
    this.model.holo.rotation.y = this.time * 0.45;
    const s = 0.2 * (1 + this.pulse * 0.28);
    this.model.core.scaling.set(s, s, s);
    this.model.root.position.y = Math.sin(this.time * 0.8) * 0.012;
  }

  distanceTo(x: number, z: number): number {
    return Math.hypot(this.pos.x - x, this.pos.z - z);
  }

  interact(audio: AudioSystem, bus: EventBus<GameEventMap>, effects: EffectsSystem): void {
    const line = this.def.lines[this.lineIndex % this.def.lines.length];
    this.lineIndex += 1;
    this.pulse = 1;
    audio.playSfx("npcBeep", { volume: 0.55 });
    bus.emit("subtitle", { speaker: this.def.name, text: line, duration: 5.5 });
    effects.ringPulse(this.pos, 1.5, "#59d8ff", 0.45, 0.2);
    effects.pulseFlash(new Vector3(this.pos.x, 2.0, this.pos.z), "#59d8ff", 1.3, 0.3);
  }

  dispose(): void {
    this.model.root.dispose(false, true);
  }
}
