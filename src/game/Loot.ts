import { Scene, TransformNode, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import { CONTENT } from "./content";
import type { EffectsSystem } from "./Effects";
import type { Player } from "./Player";
import type { ItemDef, ItemId, WeaponId } from "./types";
import type { ArenaRuntime } from "./world/ArenaBuilder";
import { createItemModel } from "./world/Models";
import type { GameEventMap } from "./types";
import type { WeaponSystem } from "./Weapons";

interface ActiveDrop {
  def: ItemDef;
  root: TransformNode;
  pos: Vector3;
  vel: Vector3;
  age: number;
  ttl: number;
  scatter: boolean;
  phase: number;
  settled: boolean;
  baseY: number;
}

const FIXED_BASE_Y = 0.62;
const FIXED_SCALE = 0.6;
const DROP_SCALE = 0.55;
const FLOOR_BASE_Y = 0.4;
const MAGNET_RADIUS = 4.3;
const PICKUP_RADIUS = 1.05;
const DROP_TTL = 38;

/**
 * World pickups and enemy loot. Handles fixed arena placements, physical drops,
 * magnet pull, gating on missing resources and pickup effects.
 */
export class LootSystem {
  /** Game wires this to add arsenal tokens to the save. */
  onToken: ((amount: number) => void) | null = null;

  private readonly drops: ActiveDrop[] = [];
  private readonly scene: Scene;
  private readonly effects: EffectsSystem;
  private readonly audio: AudioSystem;
  private readonly bus: EventBus<GameEventMap>;
  private readonly player: Player;
  private readonly weapons: WeaponSystem;

  constructor(
    scene: Scene,
    effects: EffectsSystem,
    audio: AudioSystem,
    bus: EventBus<GameEventMap>,
    player: Player,
    weapons: WeaponSystem,
  ) {
    this.scene = scene;
    this.effects = effects;
    this.audio = audio;
    this.bus = bus;
    this.player = player;
    this.weapons = weapons;
  }

  get count(): number {
    return this.drops.length;
  }

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------

  spawnFixed(itemId: ItemId, x: number, z: number): void {
    const def = CONTENT.items.get(itemId);
    const root = createItemModel(this.scene, def);
    root.position.set(x, FIXED_BASE_Y, z);
    root.scaling.setAll(FIXED_SCALE);
    const drop: ActiveDrop = {
      def,
      root,
      pos: new Vector3(x, FIXED_BASE_Y, z),
      vel: new Vector3(0, 0, 0),
      age: Math.random() * 2,
      ttl: Number.POSITIVE_INFINITY,
      scatter: false,
      phase: Math.random() * Math.PI * 2,
      settled: true,
      baseY: FIXED_BASE_Y,
    };
    this.drops.push(drop);
  }

  /** Spawns a dropped item that pops out of a slain demon and magnetizes to the player. */
  spawnDrop(itemId: ItemId, x: number, y: number, z: number, ttl = DROP_TTL): void {
    const def = CONTENT.items.get(itemId);
    const root = createItemModel(this.scene, def);
    root.scaling.setAll(DROP_SCALE);
    const angle = Math.random() * Math.PI * 2;
    const speed = 2.2 + Math.random() * 2.6;
    const vel = new Vector3(Math.cos(angle) * speed, 3.4 + Math.random() * 2.4, Math.sin(angle) * speed);
    const pos = new Vector3(x, Math.max(0.55, y), z);
    root.position.copyFrom(pos);
    const drop: ActiveDrop = {
      def,
      root,
      pos,
      vel,
      age: 0,
      ttl,
      scatter: true,
      phase: Math.random() * Math.PI * 2,
      settled: false,
      baseY: FLOOR_BASE_Y,
    };
    this.drops.push(drop);
  }

  clear(): void {
    for (const drop of this.drops) drop.root.dispose(false, true);
    this.drops.length = 0;
  }

  dispose(): void {
    this.clear();
  }

  // -------------------------------------------------------------------------
  // Pickup eligibility
  // -------------------------------------------------------------------------

  private canCollect(def: ItemDef): boolean {
    switch (def.kind) {
      case "health":
        return this.player.needsHealth();
      case "armor":
        return this.player.needsArmor();
      case "ammo":
        return this.weapons.needsAmmo(def.ammo ?? {});
      case "fuel":
        return this.player.needsFuel();
      case "token":
        return true;
    }
  }

  private collect(drop: ActiveDrop): boolean {
    if (!this.canCollect(drop.def)) return false;
    const def = drop.def;
    switch (def.kind) {
      case "health":
        this.player.heal(def.amount ?? 0);
        break;
      case "armor":
        this.player.addArmor(def.amount ?? 0);
        break;
      case "ammo":
        this.weapons.addAmmo(def.ammo ?? {});
        break;
      case "fuel":
        this.player.addChainsawFuel(def.amount ?? 0);
        break;
      case "token": {
        const amount = def.amount ?? 1;
        this.onToken?.(amount);
        this.bus.emit("feed", { text: `+${amount} очко арсенала`, tone: "good" });
        break;
      }
    }
    this.audio.playSfx(def.sfx, { volume: 0.68 });
    this.effects.pulseFlash(new Vector3(drop.pos.x, Math.max(0.6, drop.pos.y), drop.pos.z), def.color, 0.9, 0.25);
    this.effects.sparks(drop.pos, def.color, 6, 0.55);
    drop.root.dispose(false, true);
    return true;
  }

  // -------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------

  update(dt: number, world: ArenaRuntime): void {
    const playerChest = this.player.chestPosition();
    const playerFeet = this.player.pos;
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const drop = this.drops[i];
      drop.age += dt;
      if (drop.scatter) {
        drop.ttl -= dt;
        if (drop.ttl <= 0) {
          drop.root.dispose(false, true);
          this.drops.splice(i, 1);
          continue;
        }
      }

      // Physical scatter and bounce for freshly dropped loot.
      if (!drop.settled) {
        drop.vel.y -= 15 * dt;
        drop.pos.x += drop.vel.x * dt;
        drop.pos.y += drop.vel.y * dt;
        drop.pos.z += drop.vel.z * dt;
        const floorY = drop.baseY;
        if (drop.pos.y <= floorY) {
          drop.pos.y = floorY;
          if (Math.abs(drop.vel.y) > 1.4) {
            drop.vel.y = Math.abs(drop.vel.y) * 0.32;
            drop.vel.x *= 0.6;
            drop.vel.z *= 0.6;
          } else {
            drop.vel.set(0, 0, 0);
            drop.settled = true;
          }
        }
        const resolved = world.resolveCircle(drop.pos.x, drop.pos.z, 0.3, 0, 0);
        if (resolved.hit) {
          drop.pos.x = resolved.x;
          drop.pos.z = resolved.z;
          drop.vel.x *= -0.35;
          drop.vel.z *= -0.35;
        }
      }

      // Magnet pull after a short delay; only if the resource is actually missing.
      const canTake = this.canCollect(drop.def);
      const dx = playerChest.x - drop.pos.x;
      const dy = playerChest.y - drop.pos.y;
      const dz = playerChest.z - drop.pos.z;
      const planar = Math.hypot(playerFeet.x - drop.pos.x, playerFeet.z - drop.pos.z);
      const fullDist = Math.hypot(dx, dy, dz);
      const verticalReach = Math.abs(playerFeet.y + 0.75 - drop.pos.y);
      if (canTake && drop.age > 0.32 && planar <= PICKUP_RADIUS && verticalReach <= 1.7) {
        if (this.collect(drop)) {
          this.drops.splice(i, 1);
          continue;
        }
      }
      if (canTake && drop.age > 0.35 && planar <= MAGNET_RADIUS && dy < 3.2) {
        drop.settled = true;
        const pull = 15 + (MAGNET_RADIUS - Math.min(planar, MAGNET_RADIUS)) * 3.2;
        const len = Math.max(0.001, fullDist);
        drop.pos.x += (dx / len) * pull * dt;
        drop.pos.y += (dy / len) * pull * dt;
        drop.pos.z += (dz / len) * pull * dt;
      }

      const bob = drop.settled && !canTake ? Math.sin(drop.age * 2.4 + drop.phase) * 0.06 : 0;
      drop.root.position.set(drop.pos.x, drop.pos.y + bob, drop.pos.z);
      drop.root.rotation.y += dt * 1.7;
      const pulse = 1 + Math.sin(drop.age * 3.1 + drop.phase) * 0.045;
      drop.root.scaling.setAll((drop.scatter ? DROP_SCALE : FIXED_SCALE) * pulse);
    }
  }
}
