import {
  Color4,
  DefaultRenderingPipeline,
  Engine,
  FreeCamera,
  GlowLayer,
  Scene,
  Vector3,
} from "@babylonjs/core";
import { AbilitySystem } from "../game/Abilities";
import { CONTENT } from "../game/content";
import { EffectsSystem } from "../game/Effects";
import type { Enemy } from "../game/Enemy";
import { EncounterSystem } from "../game/Encounter";
import { computeStats, nextUpgradeCost, upgradeLevel } from "../game/loadout";
import { LootSystem } from "../game/Loot";
import { Player } from "../game/Player";
import { ProjectileSystem } from "../game/Projectiles";
import type { GameEventMap, UpgradeId, WeaponId } from "../game/types";
import { buildArena, type ArenaRuntime } from "../game/world/ArenaBuilder";
import { createHeroShowcase, modelAssets, type HeroShowcase } from "../game/world/ModelAssets";
import { applySkinToScene, getActiveSkin, setActiveSkin } from "../game/world/Skins";
import { WeaponSystem } from "../game/Weapons";
import { UI } from "../ui/UI";
import { shouldUseTouchControls } from "../ui/TouchControls";
import { AudioSystem } from "./Audio";
import { EventBus } from "./EventBus";
import { InputManager, type InputFrame } from "./Input";
import { SaveManager, RATING_RANK } from "./SaveData";
import { SettingsManager } from "./Settings";

const AIM_ASSIST_CONE = (6.5 * Math.PI) / 180;
const AIM_ASSIST_SPEED = 1.15;

function nextFrame(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  requestAnimationFrame(() => resolve());
  return promise;
}

export type GameState = "boot" | "menu" | "playing" | "paused" | "dead" | "cleared" | "victory";

declare global {
  interface Window {
    __eternal?: { game: Game; content: typeof CONTENT };
  }
}

/**
 * Top-level orchestrator: owns Babylon.js rendering, all gameplay systems and the UI.
 * Screens are DOM overlays; the 3D scene stays live behind menus/pause.
 */
export class Game {
  readonly canvas: HTMLCanvasElement;
  readonly settings: SettingsManager;
  readonly save: SaveManager;
  readonly input: InputManager;
  readonly audio: AudioSystem;
  readonly bus: EventBus<GameEventMap>;

  engine!: Engine;
  scene!: Scene;
  camera!: FreeCamera;
  pipeline!: DefaultRenderingPipeline;
  glow!: GlowLayer;

  effects!: EffectsSystem;
  projectiles!: ProjectileSystem;
  player!: Player;
  weapons!: WeaponSystem;
  loot!: LootSystem;
  encounter!: EncounterSystem;
  abilities!: AbilitySystem;
  ui!: UI;

  /** Active arena (or menu showcase) collision/visual runtime. */
  world: ArenaRuntime | null = null;
  state: GameState = "boot";
  fps = 60;
  wheelOpen = false;

  private arenaIndex = 0;
  private masterLevel = false;
  private lastTime = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private menuTime = 0;
  private expectPointerLock = true;
  private desiredSkinId = "";
  private skinToken = 0;
  private skinPromise: Promise<void> = Promise.resolve();
  private menuHero: HeroShowcase | null = null;

  private wheelSelectedId: WeaponId = "shotgun";
  private wheelAccumX = 0;
  private wheelAccumY = 0;
  private wheelMoved = false;
  private wheelOpenedAt = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.settings = new SettingsManager();
    this.save = new SaveManager();
    this.bus = new EventBus<GameEventMap>();
    this.audio = new AudioSystem();
    this.input = new InputManager(canvas);
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------

  async init(onProgress?: (progress: number, text: string) => void): Promise<void> {
    onProgress?.(8, "Инициализация Babylon.js…");
    await nextFrame();

    this.engine = new Engine(
      this.canvas,
      true,
      {
        antialias: true,
        preserveDrawingBuffer: false,
        stencil: true,
        powerPreference: "high-performance",
        failIfMajorPerformanceCaveat: false,
      },
      false,
    );
    this.engine.setHardwareScalingLevel(1);

    this.scene = new Scene(this.engine);
    this.scene.skipPointerMovePicking = true;
    this.scene.collisionsEnabled = false;
    this.scene.clearColor = new Color4(0.02, 0.015, 0.012, 1);
    this.camera = new FreeCamera("playerCamera", new Vector3(0, 1.68, 0), this.scene);
    this.camera.minZ = 0.06;
    this.camera.maxZ = 420;
    this.camera.fov = 1.1;
    this.scene.activeCamera = this.camera;

    const initialSkin = CONTENT.skins.get(this.settings.value.skin);
    this.desiredSkinId = initialSkin.id;
    setActiveSkin(initialSkin);
    onProgress?.(18, "Загрузка 3D-моделей темы…");
    await modelAssets.preloadForSkin(this.scene, initialSkin);

    onProgress?.(28, "Сборка боевых систем…");
    await nextFrame();

    this.effects = new EffectsSystem(this.scene);
    this.projectiles = new ProjectileSystem(this.scene, this.effects, this.audio);
    this.player = new Player(this.camera, this.effects, this.audio, this.bus);
    this.weapons = new WeaponSystem(this.scene, this.camera, this.player, this.effects, this.audio, this.projectiles, this.bus);
    this.loot = new LootSystem(this.scene, this.effects, this.audio, this.bus, this.player, this.weapons);
    this.encounter = new EncounterSystem(this.player, this.effects, this.audio, this.bus, this.projectiles, this.weapons, this.loot);
    this.abilities = new AbilitySystem(this.effects, this.audio, this.bus);

    const rumble = (strong: number, weak: number, ms: number): void => {
      if (this.settings.value.vibration) this.input.rumble(strong, weak, ms);
    };
    this.weapons.rumble = rumble;
    this.abilities.rumble = rumble;
    this.loot.onToken = (amount) => {
      this.save.update((save) => {
        save.tokens += amount;
      });
    };

    this.setupPipeline();

    onProgress?.(56, "Подключение интерфейса…");
    this.ui = new UI(this);
    this.bindEvents();

    onProgress?.(74, "Генерация арены…");
    await nextFrame();
    this.buildMenuWorld();
    this.state = "menu";
    this.applySettings();

    this.audio.setSettings(this.settings.value.masterVolume, this.settings.value.musicVolume, this.settings.value.sfxVolume);
    this.audio.setMusicMode("menu");
    this.audio.setAmbientTheme("foundry");
    this.audio.setIntensity(0);
    this.audio.setPaused(false);
    this.audio.setDuck(1);

    this.ui.showMainMenu();

    if (import.meta.env.DEV) {
      window.__eternal = { game: this, content: CONTENT };
    }

    onProgress?.(100, "Готово");
    this.lastTime = performance.now();
    this.engine.runRenderLoop(this.frame);
  }

  private setupPipeline(): void {
    const pipeline = new DefaultRenderingPipeline("eternalPipeline", true, this.scene, [this.camera]);
    pipeline.fxaaEnabled = true;
    pipeline.bloomEnabled = true;
    pipeline.bloomThreshold = 0.78;
    pipeline.bloomWeight = 0.42;
    pipeline.bloomKernel = 64;
    pipeline.bloomScale = 0.5;
    // Keep Babylon's direct sRGB output: ACES tone mapping + vignette crushed the dark
    // industrial palette and made the unlit sky and textures look washed out.
    pipeline.imageProcessingEnabled = false;
    pipeline.grainEnabled = true;
    pipeline.grain.intensity = 5.5;
    pipeline.grain.animated = true;
    this.pipeline = pipeline;

    this.glow = new GlowLayer("glow", this.scene, { mainTextureSamples: 1, blurKernelSize: 32 });
    this.glow.intensity = 0.65;
    this.applyPipelineSettings();
  }

  private applyPipelineSettings(): void {
    if (!this.pipeline) return;
    const s = this.settings.value;
    const low = s.quality === "low";
    this.pipeline.bloomEnabled = s.bloom && !low;
    this.pipeline.grainEnabled = !low;
    this.pipeline.fxaaEnabled = true;
    this.glow.intensity = low ? 0.34 : s.quality === "medium" ? 0.52 : 0.66;
    this.pipeline.bloomKernel = s.quality === "high" ? 64 : 40;
  }

  // -------------------------------------------------------------------------
  // Global events / settings
  // -------------------------------------------------------------------------

  private bindEvents(): void {
    this.bus.on("arenaCleared", () => {
      if (this.state === "playing") this.handleArenaCleared();
    });
    this.settings.subscribe(() => {
      this.applySettings();
      this.syncSkinFromSettings();
    });
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  private applySettings(): void {
    if (!this.engine || !this.player || !this.camera) return;
    const s = this.settings.value;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.engine.setHardwareScalingLevel(1 / Math.max(0.5, dpr * s.renderScale));
    this.engine.resize();
    const width = window.innerWidth || this.canvas.clientWidth || 1280;
    const height = window.innerHeight || this.canvas.clientHeight || 720;
    this.player.setSettings(s, width / Math.max(1, height));
    this.audio.setSettings(s.masterVolume, s.musicVolume, s.sfxVolume);
    this.applyPipelineSettings();

    const touch = shouldUseTouchControls(s);
    this.expectPointerLock = !touch;
    this.input.setAutoPointerLock(this.expectPointerLock);
    if (!this.expectPointerLock && this.input.pointerLocked) this.input.exitPointerLock();
    this.ui?.refreshTouchVisibility();
  }

  private syncSkinFromSettings(): void {
    const desired = this.settings.value.skin;
    if (desired === this.desiredSkinId) return;
    this.desiredSkinId = desired;
    this.skinPromise = this.applySkinSelection(desired);
  }

  /** Selects and persists a visual theme/skin. Preloads glTF assets before rebuilding visuals. */
  async setSkin(id: string): Promise<void> {
    if (!CONTENT.skins.has(id)) return;
    if (this.settings.value.skin === id) {
      await this.skinPromise;
      return;
    }
    this.settings.set("skin", id);
    await this.skinPromise;
  }

  private async applySkinSelection(id: string): Promise<void> {
    const skin = CONTENT.skins.find(id);
    if (!skin || !this.scene) return;
    const token = ++this.skinToken;
    setActiveSkin(skin);
    await modelAssets.preloadForSkin(this.scene, skin);
    if (token !== this.skinToken) return;
    applySkinToScene(this.scene, skin);
    this.weapons.applySkin();
    if (this.state === "menu") {
      this.buildMenuWorld();
      return;
    }
    if (this.world) {
      this.world.applySkin(skin);
      if (this.state !== "playing") {
        this.bus.emit("toast", {
          text: `Тема «${skin.name}»: палитра и освещение обновлены. GLB-модели демонов и окружения появятся на следующей арене.`,
          tone: "info",
        });
      }
    }
  }

  private readonly onResize = (): void => {
    if (!this.engine) return;
    this.engine.resize();
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.player?.setSettings(this.settings.value, aspect);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat || event.code !== "Escape") return;
    if (this.state === "playing") {
      // Pause immediately on Escape. With pointer lock the browser may also exit the lock
      // itself (or swallow the key and only fire pointerlockchange); both paths converge on pause().
      this.pause();
      return;
    }
    if (this.state === "paused" || this.state === "menu" || this.state === "cleared" || this.state === "victory" || this.state === "dead") {
      this.ui?.handleEscape();
    }
  };

  private readonly onPointerLockChange = (): void => {
    if (document.pointerLockElement === this.canvas) return;
    if (this.state === "playing" && this.expectPointerLock) {
      if (this.wheelOpen) this.closeWeaponWheel(false);
      this.pause();
    }
  };

  private readonly onVisibilityChange = (): void => {
    if (document.hidden && this.state === "playing") this.pause();
  };

  // -------------------------------------------------------------------------
  // Menu world & camera
  // -------------------------------------------------------------------------

  private buildMenuWorld(): void {
    this.teardownArena();
    this.weapons.setViewmodelVisible(false);
    const arena = CONTENT.arenas.get("arena_foundry_yard");
    const activeSkin = getActiveSkin();
    // The close hero showcase orbit needs a clear centre; keep distant pillars/crates as backdrop.
    const showcaseArena = activeSkin.models?.hero
      ? { ...arena, obstacles: arena.obstacles.filter((obstacle) => Math.hypot(obstacle.x, obstacle.z) > 8.2) }
      : arena;
    this.world = buildArena(this.scene, showcaseArena, { quality: this.settings.value.quality });
    this.menuHero = createHeroShowcase(this.scene, this.world.root, activeSkin);
    this.player.setWorld(null);
    this.menuTime = 0;
    this.audio.setAmbientTheme(arena.theme);
  }

  private updateMenuCamera(dt: number, victory: boolean): void {
    this.menuTime += dt;
    if (!this.camera) return;
    if (!victory) {
      if (this.menuHero) {
        // Close orbit around the hero pedestal. Aim left of the hero along the camera-right
        // vector so the hero always sits in the open right-hand side beside the menu panel.
        const angle = this.menuTime * 0.065 + 0.35;
        const radius = 7.1;
        const heroX = 0;
        const heroZ = 0.6;
        const rightX = Math.cos(angle);
        const rightZ = -Math.sin(angle);
        const offset = 1.35;
        this.camera.position.set(
          heroX + Math.sin(angle) * radius,
          4.05 + Math.sin(this.menuTime * 0.35) * 0.35,
          heroZ + Math.cos(angle) * radius,
        );
        this.camera.setTarget(new Vector3(heroX + rightX * offset, 2.45, heroZ + rightZ * offset));
        return;
      }
      const angle = this.menuTime * 0.085 + 0.6;
      const radius = 14.2;
      this.camera.position.set(
        Math.sin(angle) * radius,
        5.7 + Math.sin(this.menuTime * 0.3) * 0.8,
        Math.cos(angle) * radius - 1.2,
      );
      this.camera.setTarget(new Vector3(0, 2.2, 0.6));
    } else {
      const angle = this.menuTime * 0.11 + 2.1;
      const radius = 22;
      this.camera.position.set(Math.sin(angle) * radius, 9.5 + Math.sin(this.menuTime * 0.24) * 1.1, Math.cos(angle) * radius);
      this.camera.setTarget(new Vector3(0, 4.2, 1.5));
    }
  }

  // -------------------------------------------------------------------------
  // Arena lifecycle
  // -------------------------------------------------------------------------

  private teardownArena(): void {
    this.closeWeaponWheel(false);
    this.encounter?.dispose();
    this.effects?.clear();
    this.projectiles?.clear();
    this.loot?.clear();
    this.menuHero?.dispose();
    this.menuHero = null;
    this.world?.dispose();
    this.world = null;
    this.player?.setWorld(null);
  }

  private loadArena(index: number, options: { newCampaign?: boolean } = {}): void {
    const arena = CONTENT.arenaOrder[index];
    if (!arena) return;
    const mission = CONTENT.missionOf(arena.id);
    const quest = CONTENT.questOf(arena.id);

    this.teardownArena();
    this.arenaIndex = index;
    this.wheelOpen = false;
    this.input.reset();

    this.world = buildArena(this.scene, arena, { quality: this.settings.value.quality });
    this.player.setWorld(this.world);

    this.player.applyLoadout(computeStats(this.save.value.upgrades));
    this.weapons.onArenaStart(this.save.value.unlockedWeapons);
    this.player.spawnAt(arena.playerStart.x, arena.playerStart.z, arena.playerStart.yaw, true);

    this.state = "playing";
    this.ui.beginArena(mission, arena, quest);
    this.encounter.startArena(arena, quest, mission, index, this.world, { master: this.masterLevel });

    this.audio.setPaused(false);
    this.audio.setDuck(1);
    this.audio.setMusicMode(quest.type === "boss" ? "boss" : "game");
    this.audio.setAmbientTheme(arena.theme);
    this.audio.setIntensity(quest.type === "boss" ? 0.85 : 0.25);
    this.audio.playSfx("missionStart", { volume: 0.5, delay: 0.08 });

    this.bus.emit("subtitle", { speaker: "ВЕГА", text: quest.description, duration: 5.4 });

    this.input.setCapture(true);
    this.input.setAutoPointerLock(this.expectPointerLock);
    this.ui.setWeaponWheel(false, [], this.weapons.currentId, this.weapons.currentId);
    if (this.expectPointerLock) this.input.requestPointerLock();

    if (options.newCampaign) {
      window.setTimeout(() => {
        if (this.state !== "playing") return;
        const text = shouldUseTouchControls(this.settings.value)
          ? "Стик — движение · свайп справа — обзор · ОГОНЬ / ALT — стрельба · GLORY добивает оглушённых · II — пауза"
          : "WASD — движение · ЛКМ/ПКМ — огонь · Shift — рывок · Space — двойной прыжок · E — Glory Kill · C — бензопила · R — огнемёт · Q — колесо";
        this.bus.emit("toast", { text, tone: "info", duration: 7200 });
      }, 5200);
    }
  }

  startNew(): void {
    this.audio.unlock();
    this.masterLevel = false;
    this.save.resetCampaign();
    this.player.applyLoadout(computeStats(this.save.value.upgrades));
    this.player.resetForNewCampaign();
    this.weapons.setUnlocked(this.save.value.unlockedWeapons, true);
    this.loadArena(0, { newCampaign: true });
  }

  continueGame(): void {
    const save = this.save.value;
    if (!save.hasProgress || save.completed) return;
    this.audio.unlock();
    this.masterLevel = false;
    const index = Math.max(0, Math.min(CONTENT.arenaOrder.length - 1, save.arenaIndex));
    this.player.applyLoadout(computeStats(save.upgrades));
    this.player.resetForNewCampaign();
    this.player.armor = Math.min(this.player.maxArmor, Math.max(25, this.player.armor));
    this.weapons.setUnlocked(save.unlockedWeapons, true);
    this.loadArena(index);
  }

  /** Replays a cleared arena as a Master Level: tougher demons, rating chase, token farm. */
  startMasterLevel(arenaId: string): void {
    const arena = CONTENT.arenas.find(arenaId);
    if (!arena || !this.save.value.bestRatings[arenaId]) return;
    this.audio.unlock();
    this.masterLevel = true;
    const index = CONTENT.arenaIndex(arenaId);
    this.player.applyLoadout(computeStats(this.save.value.upgrades));
    this.player.resetForNewCampaign();
    this.player.armor = Math.min(this.player.maxArmor, Math.max(25, this.player.armor));
    this.weapons.setUnlocked(this.save.value.unlockedWeapons, true);
    this.loadArena(index);
  }

  get isMasterLevel(): boolean {
    return this.masterLevel;
  }

  restartArena(): void {
    const arena = CONTENT.arenaOrder[this.arenaIndex];
    if (!arena || !this.world) return;
    const mission = CONTENT.missionOf(arena.id);
    const quest = CONTENT.questOf(arena.id);

    this.closeWeaponWheel(false);
    this.encounter.dispose();
    this.effects.clear();
    this.projectiles.clear();
    this.input.reset();
    this.wheelOpen = false;

    this.player.dead = false;
    this.player.applyLoadout(computeStats(this.save.value.upgrades));
    this.player.reviveFull();
    this.weapons.onArenaStart(this.save.value.unlockedWeapons);
    this.player.spawnAt(arena.playerStart.x, arena.playerStart.z, arena.playerStart.yaw, true);

    this.state = "playing";
    this.ui.beginArena(mission, arena, quest);
    this.encounter.startArena(arena, quest, mission, this.arenaIndex, this.world, { master: this.masterLevel });

    this.audio.setPaused(false);
    this.audio.setDuck(1);
    this.audio.setMusicMode(quest.type === "boss" ? "boss" : "game");
    this.audio.setAmbientTheme(arena.theme);
    this.audio.setIntensity(quest.type === "boss" ? 0.85 : 0.25);
    this.audio.playSfx("missionStart", { volume: 0.45, delay: 0.08 });
    this.bus.emit("subtitle", { speaker: "ВЕГА", text: quest.description, duration: 4.6 });

    this.input.setCapture(true);
    this.input.setAutoPointerLock(this.expectPointerLock);
    if (this.expectPointerLock) this.input.requestPointerLock();
  }

  retryArena(): void {
    this.restartArena();
  }

  // -------------------------------------------------------------------------
  // Pause / resume / death / clear / victory / menu
  // -------------------------------------------------------------------------

  pause(): void {
    if (this.state !== "playing") return;
    if (this.wheelOpen) this.closeWeaponWheel(false);
    this.state = "paused";
    this.input.setCapture(false);
    this.input.exitPointerLock();
    this.audio.setDuck(1);
    this.audio.setPaused(true);
    this.ui.showPause();
  }

  resume(): void {
    if (this.state !== "paused") return;
    this.audio.setPaused(false);
    this.audio.setDuck(1);
    this.state = "playing";
    this.input.setCapture(true);
    this.input.setAutoPointerLock(this.expectPointerLock);
    this.ui.hideOverlaysForResume();
    if (this.expectPointerLock) this.input.requestPointerLock();
  }

  private handlePlayerDeath(): void {
    if (this.state !== "playing") return;
    this.state = "dead";
    if (this.wheelOpen) this.closeWeaponWheel(false);
    this.input.setCapture(false);
    this.input.exitPointerLock();
    this.save.update((save) => {
      save.totalDeaths += 1;
    });
    this.encounter.deaths += 1;
    this.audio.setDuck(0.55);
    this.audio.setIntensity(0.08);
    this.ui.showDeath();
  }

  private handleArenaCleared(): void {
    if (this.state !== "playing") return;
    const result = this.encounter.completion;
    if (!result) return;
    this.state = "cleared";
    if (this.wheelOpen) this.closeWeaponWheel(false);
    this.input.setCapture(false);
    this.input.exitPointerLock();
    this.audio.setDuck(1);
    this.audio.setIntensity(0.18);

    const total = CONTENT.arenaOrder.length;
    const nextIndex = Math.min(total, this.arenaIndex + 1);
    const finalArena = nextIndex >= total;
    const unlocked = [...this.save.value.unlockedWeapons];
    if (result.unlockWeapon) {
      const id = result.unlockWeapon as WeaponId;
      if (!unlocked.includes(id)) unlocked.push(id);
    }
    const arenaId = result.arenaId;
    const currentBest = this.save.value.bestRatings[arenaId];
    const improve = !currentBest || RATING_RANK[result.rating] > RATING_RANK[currentBest];
    this.save.update((save) => {
      save.tokens += result.tokens;
      save.totalKills += result.kills;
      save.totalGloryKills += result.gloryKills;
      save.totalChainsawKills += result.chainsawKills;
      save.totalTimeSec += result.elapsed;
      save.totalScore += result.score;
      if (improve) save.bestRatings[arenaId] = result.rating;
      if (!this.masterLevel) {
        save.hasProgress = true;
        save.unlockedWeapons = unlocked;
        save.arenaIndex = nextIndex;
        save.completed = finalArena;
      }
    });
    this.ui.showArenaComplete();
  }

  proceedAfterClear(): void {
    if (this.state !== "cleared") return;
    this.audio.unlock();
    if (this.masterLevel) {
      this.masterLevel = false;
      this.goToMenu();
      return;
    }
    const next = this.save.value.arenaIndex;
    if (next >= CONTENT.arenaOrder.length) {
      this.enterVictory();
      return;
    }
    this.loadArena(next);
  }

  private enterVictory(): void {
    if (this.state !== "cleared") return;
    this.state = "victory";
    if (this.wheelOpen) this.closeWeaponWheel(false);
    this.input.setCapture(false);
    this.input.exitPointerLock();
    this.projectiles.clear();
    this.effects.clear();
    this.weapons.setViewmodelVisible(false);
    this.menuTime = 0;
    this.audio.setPaused(false);
    this.audio.setDuck(1);
    this.audio.setMusicMode("menu");
    this.audio.setAmbientTheme("throne");
    this.audio.setIntensity(0);
    this.ui.showVictory();
  }

  goToMenu(): void {
    if (this.state === "menu") return;
    this.wheelOpen = false;
    this.masterLevel = false;
    this.state = "menu";
    this.input.setCapture(false);
    this.input.exitPointerLock();
    this.input.reset();
    this.audio.setPaused(false);
    this.audio.setDuck(1);
    this.audio.setMusicMode("menu");
    this.audio.setIntensity(0);
    this.buildMenuWorld();
    this.audio.setAmbientTheme("foundry");
    this.ui.showMainMenu();
  }

  buyUpgrade(id: UpgradeId): void {
    const def = CONTENT.upgrades.get(id);
    const level = upgradeLevel(this.save.value.upgrades, id);
    if (level >= def.maxLevel) return;
    const cost = nextUpgradeCost(def, level);
    if (cost === null || this.save.value.tokens < cost) {
      this.audio.playSfx("deny", { volume: 0.6 });
      this.bus.emit("toast", { text: "Недостаточно очков арсенала", tone: "warn" });
      return;
    }
    this.save.update((save) => {
      save.tokens -= cost;
      save.upgrades[id] = level + 1;
    });
    this.player.applyLoadout(computeStats(this.save.value.upgrades));
    this.weapons.refreshCapacities();
    this.audio.playSfx("pickupToken", { volume: 0.5 });
    this.bus.emit("toast", { text: `Улучшение установлено: ${def.name}`, tone: "good" });
  }

  // -------------------------------------------------------------------------
  // Weapon wheel
  // -------------------------------------------------------------------------

  private openWeaponWheel(): void {
    if (this.wheelOpen) return;
    this.wheelOpen = true;
    this.wheelSelectedId = this.weapons.currentId;
    this.wheelAccumX = 0;
    this.wheelAccumY = 0;
    this.wheelMoved = false;
    this.wheelOpenedAt = performance.now();
    this.audio.setDuck(0.68);
    this.audio.playSfx("uiHover", { volume: 0.3 });
  }

  private closeWeaponWheel(confirm: boolean): void {
    if (!this.wheelOpen) return;
    this.wheelOpen = false;
    this.wheelAccumX = 0;
    this.wheelAccumY = 0;
    const selected = this.wheelSelectedId;
    // Doom Eternal wheel behavior: quick tap (under ~230 ms, no selection change) swaps
    // to the previous weapon; holding lets the player aim/scroll and pick normally.
    const quickTap = !this.wheelMoved && performance.now() - this.wheelOpenedAt < 230;
    this.wheelMoved = false;
    this.audio.setDuck(1);
    if (confirm) {
      if (quickTap) this.weapons.switchToPrevious();
      else this.weapons.setCurrent(selected);
      this.audio.playSfx("uiClick", { volume: 0.35 });
    }
    this.ui?.setWeaponWheel(false, [], this.weapons.currentId, this.weapons.currentId);
  }

  private updateWeaponWheel(frame: InputFrame): void {
    if (!this.wheelOpen) {
      if (frame.wheelPressed) this.openWeaponWheel();
      return;
    }
    this.wheelAccumX += frame.lookX + frame.wheelDragX;
    this.wheelAccumY += frame.lookY + frame.wheelDragY;

    const defs = this.weapons.getUnlockedDefs();
    if (frame.weaponSlot !== null) {
      const picked = defs.find((def) => def.slot === frame.weaponSlot);
      if (picked) {
        if (picked.id !== this.wheelSelectedId) this.wheelMoved = true;
        this.wheelSelectedId = picked.id;
        this.wheelAccumX = 0;
        this.wheelAccumY = 0;
        this.audio.playSfx("uiHover", { volume: 0.28 });
      }
    } else if (frame.nextPressed) {
      this.cycleWheelSelection(1);
    } else if (frame.prevPressed) {
      this.cycleWheelSelection(-1);
    } else {
      const magnitude = Math.hypot(this.wheelAccumX, this.wheelAccumY);
      if (magnitude >= 24) this.selectWheelByAngle(Math.atan2(this.wheelAccumY, this.wheelAccumX));
    }

    if (!frame.wheel) {
      this.closeWeaponWheel(true);
      return;
    }
    if (this.wheelSelectedId !== this.weapons.currentId && defs.some((def) => def.id === this.wheelSelectedId)) {
      this.ui.setWeaponWheel(true, defs, this.wheelSelectedId, this.weapons.currentId);
    } else {
      this.ui.setWeaponWheel(true, defs, this.wheelSelectedId, this.weapons.currentId);
    }
  }

  private selectWheelByAngle(angle: number): void {
    const defs = this.weapons.getUnlockedDefs();
    if (defs.length === 0) return;
    let bestId = this.wheelSelectedId;
    let bestDiff = Number.POSITIVE_INFINITY;
    for (let i = 0; i < defs.length; i++) {
      const slotAngle = -Math.PI / 2 + (i / defs.length) * Math.PI * 2;
      const diff = Math.abs(Math.atan2(Math.sin(angle - slotAngle), Math.cos(angle - slotAngle)));
      if (diff < bestDiff) {
        bestDiff = diff;
        bestId = defs[i].id;
      }
    }
    if (bestId !== this.wheelSelectedId) {
      this.wheelSelectedId = bestId;
      this.wheelMoved = true;
      this.audio.playSfx("uiHover", { volume: 0.28 });
    }
  }

  private cycleWheelSelection(direction: number): void {
    const defs = this.weapons.getUnlockedDefs();
    if (defs.length === 0) return;
    const index = defs.findIndex((def) => def.id === this.wheelSelectedId);
    const next = defs[(Math.max(0, index) + direction + defs.length) % defs.length];
    if (next && next.id !== this.wheelSelectedId) {
      this.wheelSelectedId = next.id;
      this.wheelMoved = true;
      this.audio.playSfx("uiHover", { volume: 0.28 });
    }
  }

  // -------------------------------------------------------------------------
  // Main frame
  // -------------------------------------------------------------------------

  /** Subtle aim magnetism for gamepad/touch only; mouse aiming is never modified. */
  private applyAimAssist(dt: number, frame: InputFrame): void {
    if (!this.settings.value.aimAssist || this.wheelOpen || this.player.dead) return;
    if (!frame.usingGamepad && !frame.usingTouch) return;
    const world = this.world;
    if (!world) return;
    const origin = this.player.aimOrigin();
    const aim = this.player.aimDirection();
    const minDot = Math.cos(AIM_ASSIST_CONE);
    let best: Enemy | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const enemy of this.encounter.enemies) {
      if (!enemy.alive || enemy.state === "spawning") continue;
      const target = enemy.center();
      const dx = target.x - origin.x;
      const dy = target.y - origin.y;
      const dz = target.z - origin.z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance < 1.5 || distance > 34) continue;
      const dot = (dx * aim.x + dy * aim.y + dz * aim.z) / distance;
      if (dot < minDot) continue;
      if (world.rayBlocked(origin, target)) continue;
      const score = Math.acos(Math.min(1, dot)) * 8 + distance * 0.02;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    if (!best) return;
    const target = best.center();
    const dx = target.x - origin.x;
    const dy = target.y - origin.y;
    const dz = target.z - origin.z;
    let yawError = Math.atan2(dx, dz) - this.player.yaw;
    yawError = Math.atan2(Math.sin(yawError), Math.cos(yawError));
    const pitchError = Math.atan2(-dy, Math.hypot(dx, dz)) - this.player.pitch;
    const angularError = Math.hypot(yawError, pitchError);
    const falloff = 1 - Math.min(1, angularError / AIM_ASSIST_CONE);
    const maxStep = AIM_ASSIST_SPEED * dt * (0.35 + 0.65 * falloff);
    const yawStep = Math.max(-maxStep, Math.min(maxStep, yawError));
    const pitchStep = Math.max(-maxStep, Math.min(maxStep, pitchError));
    this.player.yaw += yawStep;
    this.player.pitch = Math.max(-1.43, Math.min(1.43, this.player.pitch + pitchStep));
  }

  private updatePlaying(dt: number): void {
    const world = this.world;
    if (!world) return;
    const frame = this.input.sample(dt);
    if (frame.pausePressed) {
      this.pause();
      return;
    }
    this.updateWeaponWheel(frame);

    const controlled = !this.wheelOpen;
    const simDt = dt * (this.wheelOpen ? 0.22 : 1);
    if (controlled) this.applyAimAssist(simDt, frame);

    this.player.update(simDt, frame, controlled);

    if (controlled) {
      this.abilities.update(simDt, frame, this.player, {
        world,
        enemies: this.encounter.enemies,
        nest: this.encounter.nest,
        npc: this.encounter.npc,
      });
    }

    this.weapons.update(simDt, frame, controlled, {
      world,
      enemies: this.encounter.enemies,
      nest: this.encounter.nest,
    });

    this.encounter.update(simDt);
    if (this.state !== "playing") {
      world.update(dt * 0.4);
      this.effects.update(dt);
      return;
    }

    this.projectiles.update(simDt, {
      world,
      player: this.player,
      enemies: this.encounter.enemies,
      nest: this.encounter.nest,
      onPlayerHitFeedback: (feedback) => this.bus.emit("hitmarker", feedback),
    });

    this.loot.update(simDt, world);
    world.update(simDt);
    this.effects.update(simDt);

    if (this.player.dead) {
      this.handlePlayerDeath();
      return;
    }

    if (this.wheelOpen) {
      this.ui.setWeaponWheel(true, this.weapons.getUnlockedDefs(), this.wheelSelectedId, this.weapons.currentId);
    }

    const threat =
      this.encounter.aliveCount() +
      this.encounter.pendingCount +
      (this.encounter.nest && this.encounter.nest.alive ? 1 : 0);
    const bossFight = this.encounter.boss !== null;
    if (bossFight) {
      this.audio.setIntensity(Math.max(0.85, Math.min(1, 0.82 + threat * 0.025)));
    } else {
      this.audio.setIntensity(Math.max(0.2, Math.min(0.95, 0.22 + threat * 0.085)));
    }

    this.ui.updateHUD(dt);
  }

  private readonly frame = (): void => {
    const now = performance.now();
    let dt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
    dt = Math.min(dt, 0.05);

    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.5) {
      this.fps = Math.max(1, Math.round(this.fpsFrames / this.fpsAccum));
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    switch (this.state) {
      case "menu":
        this.updateMenuCamera(dt, false);
        this.world?.update(dt);
        this.effects.update(dt);
        break;
      case "playing":
        this.updatePlaying(dt);
        break;
      case "paused": {
        const frame = this.input.sample(dt);
        if (frame.pausePressed) this.resume();
        break;
      }
      case "dead":
        this.effects.update(dt);
        this.world?.update(dt);
        this.player.update(dt, this.input.sample(dt), false);
        break;
      case "cleared":
        this.world?.update(dt);
        this.effects.update(dt);
        break;
      case "victory":
        this.updateMenuCamera(dt, true);
        this.world?.update(dt);
        break;
      default:
        break;
    }

    if (this.scene && this.camera) this.scene.render();
  };
}
