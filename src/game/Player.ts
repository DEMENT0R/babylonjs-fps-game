import { FreeCamera, Vector3 } from "@babylonjs/core";
import type { AudioSystem } from "../core/Audio";
import type { EventBus } from "../core/EventBus";
import type { InputFrame } from "../core/Input";
import type { GameSettings } from "../core/Settings";
import { EffectsSystem } from "./Effects";
import { BASE_FLAME_COOLDOWN, computeStats, type LoadoutStats } from "./loadout";
import type { ArenaRuntime } from "./world/ArenaBuilder";
import type { GameEventMap } from "./types";

const RADIUS = 0.38;
const EYE_HEIGHT = 1.68;
const BASE_SPEED = 9.6;
const GROUND_ACCEL = 68;
const FRICTION = 58;
const AIR_ACCEL = 32;
const AIR_DRAG = 2.2;
const GRAVITY = 30;
const JUMP_VELOCITY = 9.8;
const DOUBLE_JUMP_VELOCITY = 9.2;
const DASH_SPEED = 27;
const DASH_DURATION = 0.17;
const DASH_CHARGES = 2;
const MANTLE_DURATION = 0.24;
const TERMINAL_FALL = -38;
const LOOK_RADIANS_PER_PIXEL = 0.0022;
const DEG = Math.PI / 180;
/** Two Glory Kills charge one Blood Punch in Doom Eternal. */
export const BLOOD_PUNCH_MAX = 2;
/** First chainsaw fuel pip refills over time after the saw is fully depleted. */
export const CHAINSAW_REFUEL_TIME = 20;

function moveToward(value: number, target: number, maxDelta: number): number {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * First-person Slayer controller: fast ground/air movement, double jump, charged dash,
 * automatic ledge mantle, camera feel, health/armor and ability resource state.
 */
export class Player {
  static readonly RADIUS = RADIUS;
  static readonly EYE_HEIGHT = EYE_HEIGHT;
  static readonly BASE_SPEED = BASE_SPEED;
  static readonly DASH_MAX = DASH_CHARGES;

  readonly camera: FreeCamera;
  readonly pos = new Vector3(0, 0, 0);
  readonly velocity = { x: 0, z: 0 };
  readonly radius = RADIUS;
  readonly eyeHeight = EYE_HEIGHT;
  readonly maxChainsawFuel = 3;

  yaw = 0;
  pitch = 0;
  vy = 0;
  onGround = true;
  jumpsUsed = 0;
  health = 100;
  armor = 25;
  maxHealth = 100;
  maxArmor = 100;
  dead = false;

  loadout: LoadoutStats = computeStats({});
  dashCharges = DASH_CHARGES;
  dashProgress = 0;
  dashRecharge = this.loadout.dashRecharge;
  dashing = false;
  invulnerable = 0;
  chainsawFuel = 1;
  /** Progress 0..1 toward the automatic first chainsaw fuel pip (only when fuel is 0). */
  chainsawRefuel = 0;
  flameCooldown = 0;
  flameCooldownMax = BASE_FLAME_COOLDOWN;
  /** Blood Punch charge (0..BLOOD_PUNCH_MAX); each Glory Kill adds one half-charge. */
  bloodPunch = 0;

  recoilPitch = 0;
  recoilYaw = 0;
  fovKick = 0;

  private world: ArenaRuntime | null = null;
  private dashTimer = 0;
  private dashDirX = 0;
  private dashDirZ = 1;
  private pullTime = 0;
  private pullDirX = 0;
  private pullDirZ = 1;
  private mantleTimer = 0;
  private readonly mantleFrom = new Vector3();
  private readonly mantleTo = new Vector3();
  private bobPhase = 0;
  private bobStrength = 0;
  private strafeRoll = 0;
  private landDip = 0;
  private hazardTick = 0;
  private deathTilt = 0;

  private sensitivity = 1;
  private invertY = false;
  private horizontalFov = 95;
  private aspect = 16 / 9;
  private baseFov = (65 * Math.PI) / 180;
  private screenShakeEnabled = true;
  private damageTakenMultiplier = 1;

  constructor(
    camera: FreeCamera,
    private readonly effects: EffectsSystem,
    private readonly audio: AudioSystem,
    private readonly bus: EventBus<GameEventMap>,
  ) {
    this.camera = camera;
    this.camera.minZ = 0.06;
    this.camera.maxZ = 420;
    this.camera.rotation.set(0, 0, 0);
  }

  setWorld(world: ArenaRuntime | null): void {
    this.world = world;
  }

  setSettings(settings: GameSettings, aspect: number): void {
    this.sensitivity = settings.sensitivity;
    this.invertY = settings.invertY;
    this.horizontalFov = settings.fov;
    this.screenShakeEnabled = settings.screenShake;
    this.damageTakenMultiplier = settings.difficulty === "easy" ? 0.65 : settings.difficulty === "hard" ? 1.3 : 1;
    this.aspect = Math.max(0.5, aspect);
    const vFov = 2 * Math.atan(Math.tan((this.horizontalFov * DEG) / 2) / this.aspect);
    // Allow the full 70–120° horizontal settings range on 16:9 (120° ≈ 94.5° vertical).
    this.baseFov = clamp(vFov, 56 * DEG, 96 * DEG);
    this.camera.fov = this.baseFov * (1 + this.fovKick);
  }

  applyLoadout(stats: LoadoutStats): void {
    const previousMax = this.maxHealth;
    const previousArmorMax = this.maxArmor;
    this.loadout = stats;
    this.maxHealth = stats.maxHealth;
    this.maxArmor = stats.maxArmor;
    this.dashRecharge = stats.dashRecharge;
    this.flameCooldownMax = stats.flameCooldown;
    const healthGain = Math.max(0, this.maxHealth - previousMax);
    const armorGain = Math.max(0, this.maxArmor - previousArmorMax);
    this.health = Math.min(this.maxHealth, this.health + healthGain);
    this.armor = Math.min(this.maxArmor, this.armor + armorGain);
    this.flameCooldown = Math.min(this.flameCooldown, this.flameCooldownMax);
  }

  // -------------------------------------------------------------------------
  // Lifecycle helpers used by the Game / Encounter
  // -------------------------------------------------------------------------

  spawnAt(x: number, z: number, yaw: number, refill = true): void {
    this.pos.set(x, 0, z);
    this.velocity.x = 0;
    this.velocity.z = 0;
    this.vy = 0;
    this.yaw = yaw;
    this.pitch = 0;
    this.onGround = true;
    this.jumpsUsed = 0;
    this.dead = false;
    this.dashing = false;
    this.pullTime = 0;
    this.mantleTimer = 0;
    this.dashCharges = DASH_CHARGES;
    this.dashProgress = 0;
    this.invulnerable = 0.8;
    this.hazardTick = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.fovKick = 0;
    this.deathTilt = 0;
    this.landDip = 0;
    this.flameCooldown = 0;
    this.chainsawRefuel = 0;
    this.bloodPunch = 0;
    this.bobPhase = 0;
    this.bobStrength = 0;
    this.strafeRoll = 0;
    if (refill) {
      this.health = this.maxHealth;
      this.chainsawFuel = Math.max(1, Math.min(this.maxChainsawFuel, this.chainsawFuel));
    }
    this.updateCamera(0, 0);
  }

  /** Full reset used when retrying an arena after death. */
  reviveFull(): void {
    this.health = this.maxHealth;
    this.armor = this.maxArmor;
    this.chainsawFuel = this.maxChainsawFuel;
    this.chainsawRefuel = 0;
    this.bloodPunch = 0;
    this.dead = false;
    this.deathTilt = 0;
  }

  resetForNewCampaign(): void {
    this.armor = 25;
    this.chainsawFuel = 1;
    this.chainsawRefuel = 0;
    this.health = this.maxHealth;
    this.bloodPunch = 0;
    this.dead = false;
  }

  heal(amount: number): number {
    if (amount <= 0 || this.dead) return 0;
    const applied = Math.min(amount, this.maxHealth - this.health);
    this.health += applied;
    return applied;
  }

  addArmor(amount: number): number {
    if (amount <= 0 || this.dead) return 0;
    const applied = Math.min(amount, this.maxArmor - this.armor);
    this.armor += applied;
    return applied;
  }

  addChainsawFuel(amount: number): number {
    const applied = Math.min(amount, this.maxChainsawFuel - this.chainsawFuel);
    this.chainsawFuel += applied;
    if (applied > 0) this.chainsawRefuel = 0;
    return applied;
  }

  needsHealth(): boolean {
    return this.health < this.maxHealth;
  }

  needsArmor(): boolean {
    return this.armor < this.maxArmor;
  }

  needsFuel(): boolean {
    return this.chainsawFuel < this.maxChainsawFuel;
  }

  grantInvulnerability(seconds: number): void {
    this.invulnerable = Math.max(this.invulnerable, seconds);
  }

  addRecoil(pitchKick: number, yawKick: number): void {
    this.recoilPitch = clamp(this.recoilPitch + pitchKick, -0.28, 0.28);
    this.recoilYaw = clamp(this.recoilYaw + yawKick, -0.16, 0.16);
  }

  kickFov(amount: number): void {
    this.fovKick = clamp(this.fovKick + amount, 0, 0.12);
  }

  /** Meat-hook pull toward a demon; overrides horizontal velocity briefly. */
  startPull(dirX: number, dirZ: number, distance: number): void {
    if (distance <= 0.08) return;
    const length = Math.hypot(dirX, dirZ) || 1;
    this.pullDirX = dirX / length;
    this.pullDirZ = dirZ / length;
    this.pullTime = clamp(distance / 25, 0.04, 0.5);
    this.dashing = false;
    this.onGround = false;
    this.vy = Math.max(this.vy, 3.1);
    this.grantInvulnerability(this.pullTime + 0.16);
  }

  /** Horizontal forward vector derived from yaw. */
  forwardXZ(): { x: number; z: number } {
    return { x: Math.sin(this.yaw), z: Math.cos(this.yaw) };
  }

  aimOrigin(): Vector3 {
    return this.camera.position.clone();
  }

  /** Current camera aim direction including recoil (not screen shake). */
  aimDirection(): Vector3 {
    const yaw = this.yaw + this.recoilYaw;
    const pitch = clamp(this.pitch + this.recoilPitch, -1.5, 1.5);
    const cp = Math.cos(pitch);
    return new Vector3(Math.sin(yaw) * cp, -Math.sin(pitch), Math.cos(yaw) * cp);
  }

  eyePosition(): Vector3 {
    return new Vector3(this.pos.x, this.pos.y + EYE_HEIGHT, this.pos.z);
  }

  chestPosition(): Vector3 {
    return new Vector3(this.pos.x, this.pos.y + 1.05, this.pos.z);
  }

  // -------------------------------------------------------------------------
  // Damage / death
  // -------------------------------------------------------------------------

  takeDamage(amount: number, sourceX?: number, sourceZ?: number, kind: "hit" | "hazard" | "fall" = "hit"): void {
    if (this.dead || amount <= 0) return;
    if (kind !== "hazard" && this.invulnerable > 0) return;

    const scaled = amount * this.damageTakenMultiplier;
    const absorbed = Math.min(this.armor, scaled * 0.6);
    this.armor -= absorbed;
    const toHealth = scaled - absorbed;
    this.health = Math.max(0, this.health - toHealth);

    const vol = kind === "hazard" ? 0.32 : clamp(0.55 + amount * 0.012, 0.55, 1);
    if (absorbed > toHealth) this.audio.playSfx("armorHit", { volume: vol });
    else this.audio.playSfx("hurt", { volume: vol });
    if (kind !== "hazard" && this.screenShakeEnabled) {
      this.effects.addShake(clamp(0.12 + amount * 0.022, 0.12, 0.95));
    }

    if (sourceX !== undefined && sourceZ !== undefined) {
      const dx = sourceX - this.pos.x;
      const dz = sourceZ - this.pos.z;
      let angle = Math.atan2(dx, dz) - this.yaw;
      while (angle > Math.PI) angle -= Math.PI * 2;
      while (angle < -Math.PI) angle += Math.PI * 2;
      this.bus.emit("damageTaken", { angle, amount });
    }

    if (this.health <= 0) this.die();
  }

  private die(): void {
    if (this.dead) return;
    this.dead = true;
    this.health = 0;
    this.dashing = false;
    this.audio.playSfx("death", { volume: 0.9 });
    this.velocity.x = 0;
    this.velocity.z = 0;
  }

  // -------------------------------------------------------------------------
  // Per-frame simulation
  // -------------------------------------------------------------------------

  update(dt: number, frame: InputFrame, canControl = true): void {
    if (this.dead) {
      this.deathTilt = Math.min(1, this.deathTilt + dt * 2.2);
      this.updateCamera(dt, 0, 0);
      return;
    }

    this.invulnerable = Math.max(0, this.invulnerable - dt);
    this.flameCooldown = Math.max(0, this.flameCooldown - dt);
    const recoilDecay = Math.exp(-dt * 8);
    this.recoilPitch *= recoilDecay;
    this.recoilYaw *= recoilDecay;
    this.fovKick *= Math.exp(-dt * 7.5);
    this.landDip = moveToward(this.landDip, 0, dt * 1.6);

    // Doom Eternal: the first chainsaw pip slowly regenerates after full depletion.
    if (this.chainsawFuel <= 0) {
      this.chainsawRefuel = Math.min(1, this.chainsawRefuel + dt / CHAINSAW_REFUEL_TIME);
      if (this.chainsawRefuel >= 1) {
        this.chainsawFuel = 1;
        this.chainsawRefuel = 0;
      }
    } else {
      this.chainsawRefuel = 0;
    }

    if (this.dashCharges < DASH_CHARGES) {
      this.dashProgress += dt;
      while (this.dashProgress >= this.dashRecharge && this.dashCharges < DASH_CHARGES) {
        this.dashProgress -= this.dashRecharge;
        this.dashCharges += 1;
      }
      if (this.dashCharges >= DASH_CHARGES) this.dashProgress = 0;
    }

    const world = this.world;
    if (!world) {
      this.updateCamera(dt, 0);
      return;
    }

    if (this.mantleTimer > 0) {
      this.mantleTimer = Math.max(0, this.mantleTimer - dt);
      const t = 1 - this.mantleTimer / MANTLE_DURATION;
      const eased = t * t * (3 - 2 * t);
      this.pos.x = lerp(this.mantleFrom.x, this.mantleTo.x, eased);
      this.pos.z = lerp(this.mantleFrom.z, this.mantleTo.z, eased);
      this.pos.y = lerp(this.mantleFrom.y, this.mantleTo.y, eased) + Math.sin(eased * Math.PI) * 0.16;
      if (this.mantleTimer <= 0) {
        this.pos.copyFrom(this.mantleTo);
        this.vy = 0;
        this.onGround = true;
        this.jumpsUsed = 0;
        this.audio.playSfx("land", { volume: 0.35 });
      }
      this.velocity.x = 0;
      this.velocity.z = 0;
      this.updateCamera(dt, 0, canControl ? frame.moveX : 0);
      return;
    }

    // Look.
    if (canControl) {
      const sens = LOOK_RADIANS_PER_PIXEL * this.sensitivity;
      this.yaw += frame.lookX * sens;
      this.pitch = clamp(this.pitch + frame.lookY * sens * (this.invertY ? -1 : 1), -1.43, 1.43);
    }

    const moveX = canControl ? frame.moveX : 0;
    const moveY = canControl ? frame.moveY : 0;
    const fwd = this.forwardXZ();
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    let wishX = fwd.x * moveY + rightX * moveX;
    let wishZ = fwd.z * moveY + rightZ * moveX;
    let wishLen = Math.hypot(wishX, wishZ);
    if (wishLen > 1) {
      wishX /= wishLen;
      wishZ /= wishLen;
      wishLen = 1;
    }

    if (canControl && this.pullTime <= 0 && frame.dashPressed && !this.dashing && this.dashCharges > 0) {
      const dx = wishLen > 0.1 ? wishX / wishLen : fwd.x;
      const dz = wishLen > 0.1 ? wishZ / wishLen : fwd.z;
      this.dashDirX = dx;
      this.dashDirZ = dz;
      this.dashing = true;
      this.dashTimer = DASH_DURATION;
      this.dashCharges -= 1;
      if (this.dashCharges === DASH_CHARGES - 1) this.dashProgress = 0;
      this.audio.playSfx("dash", { volume: 0.72 });
      this.effects.dashBurst(new Vector3(this.pos.x, this.pos.y, this.pos.z), "#a8ecff");
      this.effects.addShake(this.screenShakeEnabled ? 0.16 : 0);
      this.kickFov(0.065);
    }

    if (canControl && this.pullTime <= 0 && frame.jumpPressed && !this.dashing) {
      if (this.onGround) {
        this.vy = JUMP_VELOCITY;
        this.onGround = false;
        this.jumpsUsed = 1;
        this.audio.playSfx("jump", { volume: 0.5 });
      } else if (this.jumpsUsed < 2) {
        this.jumpsUsed += 1;
        this.vy = DOUBLE_JUMP_VELOCITY;
        this.audio.playSfx("doubleJump", { volume: 0.6 });
        this.effects.jumpBurst(new Vector3(this.pos.x, this.pos.y + 0.35, this.pos.z), "#ffd48a");
        this.kickFov(0.02);
      }
    }

    // Horizontal velocity.
    if (this.pullTime > 0) {
      this.pullTime -= dt;
      this.velocity.x = this.pullDirX * 25;
      this.velocity.z = this.pullDirZ * 25;
      if (this.pullTime <= 0) {
        // Stop at the hooked demon instead of carrying dash momentum past it.
        this.velocity.x = 0;
        this.velocity.z = 0;
      }
    } else if (this.dashing) {
      this.dashTimer -= dt;
      this.velocity.x = this.dashDirX * DASH_SPEED;
      this.velocity.z = this.dashDirZ * DASH_SPEED;
      if (this.dashTimer <= 0) {
        this.dashing = false;
        this.velocity.x *= 0.45;
        this.velocity.z *= 0.45;
      }
    } else {
      const targetX = wishX * BASE_SPEED;
      const targetZ = wishZ * BASE_SPEED;
      const hasInput = wishLen > 0.01;
      if (this.onGround) {
        const accel = hasInput ? GROUND_ACCEL : FRICTION;
        this.velocity.x = moveToward(this.velocity.x, targetX, accel * dt);
        this.velocity.z = moveToward(this.velocity.z, targetZ, accel * dt);
      } else {
        const accel = hasInput ? AIR_ACCEL : AIR_DRAG;
        this.velocity.x = moveToward(this.velocity.x, hasInput ? targetX : this.velocity.x, accel * dt);
        this.velocity.z = moveToward(this.velocity.z, hasInput ? targetZ : this.velocity.z, accel * dt);
      }
    }

    // Horizontal collision against walls and obstacles.
    const nextX = this.pos.x + this.velocity.x * dt;
    const nextZ = this.pos.z + this.velocity.z * dt;
    const resolved = world.resolveCircle(nextX, nextZ, RADIUS, this.pos.y, 0.45);
    if (resolved.hit) {
      const dot = this.velocity.x * resolved.nx + this.velocity.z * resolved.nz;
      if (dot < 0) {
        this.velocity.x -= resolved.nx * dot;
        this.velocity.z -= resolved.nz * dot;
      }
    }
    this.pos.x = resolved.x;
    this.pos.z = resolved.z;

    // Automatic ledge mantle while airborne and pushing into a reachable obstacle.
    if (
      resolved.hit &&
      resolved.box &&
      !this.onGround &&
      !this.dashing &&
      this.pullTime <= 0 &&
      wishLen > 0.25 &&
      this.vy < 5.5
    ) {
      const top = resolved.box.top;
      if (top > this.pos.y + 0.55 && top <= this.pos.y + 2.25) {
        const dirX = wishX / wishLen;
        const dirZ = wishZ / wishLen;
        const targetX = clamp(this.pos.x + dirX * (RADIUS + 0.38), resolved.box.minX + 0.2, resolved.box.maxX - 0.2);
        const targetZ = clamp(this.pos.z + dirZ * (RADIUS + 0.38), resolved.box.minZ + 0.2, resolved.box.maxZ - 0.2);
        this.mantleFrom.copyFrom(this.pos);
        this.mantleTo.set(targetX, top, targetZ);
        this.mantleTimer = MANTLE_DURATION;
        this.vy = 0;
        this.velocity.x *= 0.25;
        this.velocity.z *= 0.25;
        this.audio.playSfx("jump", { volume: 0.35 });
        this.updateCamera(dt, 0, moveX);
        return;
      }
    }

    // Ground support and step-up while grounded.
    if (this.onGround) {
      const support = world.groundHeight(this.pos.x, this.pos.z, RADIUS, this.pos.y);
      if (support >= this.pos.y - 0.06) {
        this.pos.y = Math.max(this.pos.y, support);
        this.vy = 0;
        this.jumpsUsed = 0;
      } else {
        this.onGround = false;
      }
    }

    // Vertical integration and landing.
    if (!this.onGround) {
      const prevY = this.pos.y;
      this.vy -= (this.dashing || this.pullTime > 0 ? 11 : GRAVITY) * dt;
      this.vy = Math.max(TERMINAL_FALL, this.vy);
      this.pos.y += this.vy * dt;
      if (this.vy <= 0) {
        const support = world.groundHeight(this.pos.x, this.pos.z, RADIUS, prevY);
        if (this.pos.y <= support) {
          const impact = -this.vy;
          this.pos.y = support;
          this.vy = 0;
          this.onGround = true;
          this.jumpsUsed = 0;
          if (impact > 5) {
            this.audio.playSfx("land", { volume: clamp(impact / 32, 0.22, 0.72) });
            this.landDip = Math.min(0.24, impact * 0.012);
            if (this.screenShakeEnabled) this.effects.addShake(clamp(impact / 95, 0, 0.22));
          }
        }
      }
    }

    // Lava / hazard damage ticks.
    const hazardDps = world.hazardDps(this.pos.x, this.pos.z);
    if (hazardDps > 0 && this.pos.y < 0.8) {
      this.hazardTick += dt;
      while (this.hazardTick >= 0.2) {
        this.hazardTick -= 0.2;
        this.takeDamage(hazardDps * 0.2, undefined, undefined, "hazard");
        if (this.dead) break;
      }
    } else {
      this.hazardTick = 0;
    }

    this.updateCamera(dt, Math.hypot(this.velocity.x, this.velocity.z), canControl ? moveX : 0);
  }

  private updateCamera(dt: number, speed: number, strafe = 0): void {
    const moving = this.onGround && !this.dead && speed > 0.8;
    const factor = moving ? clamp(speed / BASE_SPEED, 0, 1.25) : 0;
    this.bobStrength += (factor - this.bobStrength) * Math.min(1, dt * 10);
    if (moving) this.bobPhase += dt * (8.2 + speed * 0.5);
    const bobY = Math.sin(this.bobPhase * 2) * 0.032 * this.bobStrength;
    const bobX = Math.cos(this.bobPhase) * 0.022 * this.bobStrength;
    this.strafeRoll += (-strafe * 0.012 - this.strafeRoll) * Math.min(1, dt * 8);

    const shake = this.screenShakeEnabled ? this.effects.getShakeOffset() : { x: 0, y: 0, roll: 0 };
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const tilt = this.deathTilt;
    this.camera.position.set(
      this.pos.x + rightX * bobX,
      this.pos.y + EYE_HEIGHT + bobY - this.landDip - tilt,
      this.pos.z + rightZ * bobX,
    );
    this.camera.rotation.set(
      this.pitch + this.recoilPitch + shake.x + tilt * 0.32,
      this.yaw + this.recoilYaw + shake.y,
      this.strafeRoll + shake.roll + tilt * 0.55,
    );
    this.camera.fov = this.baseFov * (1 + this.fovKick);
  }
}
