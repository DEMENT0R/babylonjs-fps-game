import {
  Color3,
  Color4,
  DirectionalLight,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  ParticleSystem,
  PBRMaterial,
  PointLight,
  Scene,
  ShadowGenerator,
  Texture,
  TransformNode,
  Vector3,
} from "@babylonjs/core";
import type { QualityLevel } from "../../core/Settings";
import type { ArenaDef, ObstacleDef, SkinDef, ThemeName } from "../types";
import { createColorMaterial, MaterialLibrary, paletteFor } from "./Materials";
import { createObstacleAsset } from "./ModelAssets";
import { getActiveSkin, resolveSkinBiome } from "./Skins";
import { getParticleTexture, getSkyTexture } from "./Textures";

const PI = Math.PI;
const WALL_HEIGHT = 8.5;
const WALL_THICKNESS = 1.2;

export interface ObstacleRuntime {
  def: ObstacleDef;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
}

export interface HazardRuntime {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  dps: number;
}

export interface RayHit {
  distance: number;
  x: number;
  y: number;
  z: number;
  /** Outward surface normal at the hit point. */
  nx: number;
  ny: number;
  nz: number;
}

export interface CircleResolution {
  x: number;
  z: number;
  hit: boolean;
  nx: number;
  nz: number;
  box: ObstacleRuntime | null;
  top: number;
}

interface Floater {
  node: TransformNode;
  baseY: number;
  phase: number;
  amplitude: number;
}

/**
 * Visual arena plus its authoritative 2D/3D collision queries. All gameplay physics
 * (player, demons, projectiles, line of sight) run through this lightweight model
 * instead of mesh-level collision.
 */
export class ArenaRuntime {
  readonly obstacles: ObstacleRuntime[] = [];
  readonly hazards: HazardRuntime[] = [];
  readonly boundX: number;
  readonly boundZ: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly theme: ThemeName;
  shadow: ShadowGenerator | null = null;

  private readonly particles: ParticleSystem[] = [];
  private readonly lavaMaterials: PBRMaterial[] = [];
  private readonly floaters: Floater[] = [];
  private readonly lights: { dispose(): void }[] = [];
  private readonly ownedMaterials: PBRMaterial[] = [];
  private readonly importedRoots: TransformNode[] = [];
  private readonly library: MaterialLibrary;
  private readonly accentLight: PointLight;
  private readonly baseAccentIntensity: number;
  private hemiLight: HemisphericLight | null = null;
  private keyLight: DirectionalLight | null = null;
  private fillLight: DirectionalLight | null = null;
  private skyMaterial: PBRMaterial | null = null;
  private time = 0;

  constructor(
    readonly scene: Scene,
    readonly arena: ArenaDef,
    readonly root: TransformNode,
    library: MaterialLibrary,
    quality: QualityLevel,
  ) {
    this.theme = arena.theme;
    this.library = library;
    this.halfW = arena.width / 2;
    this.halfD = arena.depth / 2;
    this.boundX = this.halfW - WALL_THICKNESS;
    this.boundZ = this.halfD - WALL_THICKNESS;

    const lighting = this.buildLighting(quality);
    this.accentLight = lighting.accentLight;
    this.baseAccentIntensity = lighting.accentLight.intensity;
    this.buildArchitecture(quality);
    this.buildThemeDressing(quality);
    this.buildAtmosphere(quality);
  }

  // -------------------------------------------------------------------------
  // Collision & queries
  // -------------------------------------------------------------------------

  resolveCircle(x: number, z: number, radius: number, feetY: number, stepHeight = 0.42): CircleResolution {
    let px = x;
    let pz = z;
    let hit = false;
    let nx = 0;
    let nz = 0;
    let box: ObstacleRuntime | null = null;
    let top = 0;

    const limitX = this.boundX - radius;
    const limitZ = this.boundZ - radius;
    if (px < -limitX) {
      px = -limitX;
      hit = true;
      nx = 1;
      nz = 0;
    } else if (px > limitX) {
      px = limitX;
      hit = true;
      nx = -1;
      nz = 0;
    }
    if (pz < -limitZ) {
      pz = -limitZ;
      hit = true;
      nx = 0;
      nz = 1;
    } else if (pz > limitZ) {
      pz = limitZ;
      hit = true;
      nx = 0;
      nz = -1;
    }

    for (let pass = 0; pass < 2; pass++) {
      for (const obstacle of this.obstacles) {
        if (obstacle.top <= feetY + stepHeight + 0.001) continue;
        const nearestX = Math.max(obstacle.minX, Math.min(px, obstacle.maxX));
        const nearestZ = Math.max(obstacle.minZ, Math.min(pz, obstacle.maxZ));
        let dx = px - nearestX;
        let dz = pz - nearestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq >= radius * radius) continue;
        let push = 0;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          nx = dx / dist;
          nz = dz / dist;
          push = radius - dist;
        } else {
          // Center is inside the box: escape through the nearest face.
          const left = px - obstacle.minX;
          const right = obstacle.maxX - px;
          const back = pz - obstacle.minZ;
          const front = obstacle.maxZ - pz;
          const min = Math.min(left, right, back, front);
          if (min === left) {
            nx = -1;
            nz = 0;
            push = left + radius;
          } else if (min === right) {
            nx = 1;
            nz = 0;
            push = right + radius;
          } else if (min === back) {
            nx = 0;
            nz = -1;
            push = back + radius;
          } else {
            nx = 0;
            nz = 1;
            push = front + radius;
          }
        }
        px += nx * push;
        pz += nz * push;
        hit = true;
        box = obstacle;
        top = obstacle.top;
      }
    }

    // Re-clamp in case a push escaped the arena bounds.
    const clampX = Math.max(-limitX, Math.min(limitX, px));
    const clampZ = Math.max(-limitZ, Math.min(limitZ, pz));
    if (clampX !== px || clampZ !== pz) {
      px = clampX;
      pz = clampZ;
      hit = true;
    }
    return { x: px, z: pz, hit, nx, nz, box, top };
  }

  /** Highest surface the player can stand on at (x, z) without exceeding prevY + step. */
  groundHeight(x: number, z: number, radius: number, prevY: number): number {
    let support = 0;
    const margin = radius * 0.5;
    const reachable = prevY + 0.45;
    for (const obstacle of this.obstacles) {
      if (obstacle.top > reachable) continue;
      if (x >= obstacle.minX - margin && x <= obstacle.maxX + margin && z >= obstacle.minZ - margin && z <= obstacle.maxZ + margin) {
        if (obstacle.top > support) support = obstacle.top;
      }
    }
    return support;
  }

  raycast(origin: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, maxDist: number): RayHit | null {
    let best: RayHit | null = null;
    const consider = (t: number, x: number, y: number, z: number, nx: number, ny: number, nz: number): void => {
      if (t <= 0.0005 || t > maxDist) return;
      if (!best || t < best.distance) best = { distance: t, x, y, z, nx, ny, nz };
    };

    if (dir.y < -1e-6) {
      const t = -origin.y / dir.y;
      if (t > 0 && t <= maxDist) {
        consider(t, origin.x + dir.x * t, 0, origin.z + dir.z * t, 0, 1, 0);
      }
    }

    if (Math.abs(dir.x) > 1e-6) {
      for (const sx of [-this.boundX, this.boundX]) {
        const t = (sx - origin.x) / dir.x;
        if (t <= 0 || t > maxDist) continue;
        const y = origin.y + dir.y * t;
        const z = origin.z + dir.z * t;
        if (y >= -0.05 && y <= WALL_HEIGHT + 3 && Math.abs(z) <= this.boundZ + 0.6) {
          consider(t, sx, y, z, sx < 0 ? 1 : -1, 0, 0);
        }
      }
    }
    if (Math.abs(dir.z) > 1e-6) {
      for (const sz of [-this.boundZ, this.boundZ]) {
        const t = (sz - origin.z) / dir.z;
        if (t <= 0 || t > maxDist) continue;
        const y = origin.y + dir.y * t;
        const x = origin.x + dir.x * t;
        if (y >= -0.05 && y <= WALL_HEIGHT + 3 && Math.abs(x) <= this.boundX + 0.6) {
          consider(t, x, y, sz, 0, 0, sz < 0 ? 1 : -1);
        }
      }
    }

    for (const obstacle of this.obstacles) {
      const hit = rayAabb(origin, dir, obstacle.minX, 0, obstacle.minZ, obstacle.maxX, obstacle.top, obstacle.maxZ, maxDist);
      if (hit !== null) {
        consider(
          hit.t,
          origin.x + dir.x * hit.t,
          origin.y + dir.y * hit.t,
          origin.z + dir.z * hit.t,
          hit.nx,
          hit.ny,
          hit.nz,
        );
      }
    }
    return best;
  }

  rayBlocked(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): boolean {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.001) return false;
    const hit = this.raycast(from, { x: dx / length, y: dy / length, z: dz / length }, length);
    return hit !== null && hit.distance < length - 0.15;
  }

  hazardDps(x: number, z: number): number {
    let dps = 0;
    for (const hazard of this.hazards) {
      if (x >= hazard.minX && x <= hazard.maxX && z >= hazard.minZ && z <= hazard.maxZ) dps += hazard.dps;
    }
    return dps;
  }

  isHazard(x: number, z: number, margin = 0): boolean {
    for (const hazard of this.hazards) {
      if (x >= hazard.minX - margin && x <= hazard.maxX + margin && z >= hazard.minZ - margin && z <= hazard.maxZ + margin) {
        return true;
      }
    }
    return false;
  }

  addShadowCaster(mesh: Mesh): void {
    if (this.shadow) this.shadow.addShadowCaster(mesh, false);
  }

  // -------------------------------------------------------------------------
  // Per-frame ambience
  // -------------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    for (const material of this.lavaMaterials) {
      const albedo = material.albedoTexture instanceof Texture ? material.albedoTexture : null;
      const emissive = material.emissiveTexture instanceof Texture ? material.emissiveTexture : null;
      if (albedo) {
        albedo.uOffset = (albedo.uOffset + dt * 0.013) % 1;
        albedo.vOffset = (albedo.vOffset + dt * 0.007) % 1;
      }
      if (emissive) {
        emissive.uOffset = (emissive.uOffset + dt * 0.016) % 1;
        emissive.vOffset = (emissive.vOffset - dt * 0.009) % 1;
      }
    }
    for (const floater of this.floaters) {
      floater.node.position.y = floater.baseY + Math.sin(this.time * 0.55 + floater.phase) * floater.amplitude;
      floater.node.rotation.y += dt * 0.06;
    }
    this.accentLight.intensity = this.baseAccentIntensity * (0.86 + Math.sin(this.time * 5.3) * 0.08 + Math.sin(this.time * 11.7) * 0.06);
  }

  /** Live theme switch: updates lighting, fog, sky, surface textures and bound object palette. */
  applySkin(skin: SkinDef): void {
    const palette = paletteFor(this.theme, skin);
    this.scene.clearColor.set(palette.clearColor.r, palette.clearColor.g, palette.clearColor.b, 1);
    this.scene.fogColor = palette.fogColor.clone();
    this.scene.fogDensity = palette.fogDensity;
    if (this.hemiLight) {
      this.hemiLight.intensity = palette.hemiIntensity;
      this.hemiLight.diffuse = palette.hemiSky.clone();
      this.hemiLight.groundColor = palette.hemiGround.clone();
    }
    if (this.keyLight) {
      this.keyLight.intensity = palette.keyIntensity;
      this.keyLight.diffuse = palette.keyColor.clone();
    }
    if (this.fillLight) {
      this.fillLight.intensity = palette.fillIntensity;
      this.fillLight.diffuse = palette.fillColor.clone();
    }
    this.accentLight.diffuse = palette.accentColor.clone();
    this.accentLight.specular = palette.accentColor.clone();
    this.library.applySkin();
    const biome = resolveSkinBiome(skin, this.theme);
    if (this.skyMaterial) this.skyMaterial.albedoTexture = getSkyTexture(this.scene, biome.skyTheme, biome.grade);
  }

  dispose(): void {
    for (const particle of this.particles) particle.dispose();
    this.particles.length = 0;
    for (const light of this.lights) light.dispose();
    this.lights.length = 0;
    this.shadow?.dispose();
    this.shadow = null;
    for (const imported of this.importedRoots) imported.dispose(false, true);
    this.importedRoots.length = 0;
    this.root.dispose(false, false);
    for (const material of this.ownedMaterials) material.dispose(false, false);
    this.ownedMaterials.length = 0;
    this.library.dispose();
  }

  // -------------------------------------------------------------------------
  // Visual construction helpers (run in constructor)
  // -------------------------------------------------------------------------

  private buildLighting(quality: QualityLevel): { accentLight: PointLight } {
    const palette = paletteFor(this.theme);
    this.scene.clearColor = new Color4(palette.clearColor.r, palette.clearColor.g, palette.clearColor.b, 1);
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogColor = palette.fogColor.clone();
    this.scene.fogDensity = palette.fogDensity;
    this.scene.ambientColor = new Color3(0.08, 0.08, 0.08);

    const hemi = new HemisphericLight("arenaHemi", new Vector3(0, 1, 0), this.scene);
    hemi.intensity = palette.hemiIntensity;
    hemi.diffuse = palette.hemiSky.clone();
    hemi.groundColor = palette.hemiGround.clone();
    hemi.specular = new Color3(0.25, 0.25, 0.25);

    const keyDir = new Vector3(0.36, -1, 0.28).normalize();
    const key = new DirectionalLight("arenaKey", keyDir, this.scene);
    key.position = keyDir.scale(-70);
    key.intensity = palette.keyIntensity;
    key.diffuse = palette.keyColor.clone();
    key.specular = new Color3(1, 0.88, 0.74);
    key.autoUpdateExtends = false;
    const frustum = Math.max(this.arena.width, this.arena.depth) * 0.82;
    key.orthoLeft = -frustum;
    key.orthoRight = frustum;
    key.orthoTop = frustum;
    key.orthoBottom = -frustum;
    key.shadowMinZ = 1;
    key.shadowMaxZ = 160;

    const fill = new DirectionalLight("arenaFill", new Vector3(-0.45, -0.55, -0.4).normalize(), this.scene);
    fill.position = new Vector3(30, 40, 30);
    fill.intensity = palette.fillIntensity;
    fill.diffuse = palette.fillColor.clone();
    fill.specular = Color3.Black();

    const accentLight = new PointLight("arenaAccent", new Vector3(0, 6.5, 2), this.scene);
    accentLight.diffuse = palette.accentColor.clone();
    accentLight.specular = palette.accentColor.clone();
    accentLight.intensity = 1.35;
    accentLight.range = Math.max(this.arena.width, this.arena.depth) * 1.25;

    this.lights.push(hemi, key, fill, accentLight);
    this.hemiLight = hemi;
    this.keyLight = key;
    this.fillLight = fill;

    if (quality !== "low") {
      const generator = new ShadowGenerator(quality === "high" ? 1024 : 512, key);
      generator.useBlurExponentialShadowMap = true;
      generator.blurKernel = quality === "high" ? 14 : 8;
      generator.setDarkness(0.35);
      generator.bias = 0.0025;
      generator.normalBias = 0.025;
      this.shadow = generator;
    }
    return { accentLight };
  }

  private buildArchitecture(quality: QualityLevel): void {
    const { scene, arena, root, halfW, halfD } = this;
    const mats = this.library;
    const wallMatX = mats.get("wall", { uScale: arena.depth / 5.5, vScale: WALL_HEIGHT / 5.10 });
    const wallMatZ = mats.get("wall", { uScale: arena.width / 5.6, vScale: WALL_HEIGHT / 5.1 });
    const trimMatX = mats.get("trim", { uScale: arena.depth / 2.6, vScale: 0.4 });
    const trimMatZ = mats.get("trim", { uScale: arena.width / 2.6, vScale: 0.4 });
    const floorMat = mats.get("floor", { uScale: arena.width / 4.2, vScale: arena.depth / 4.2 });

    // Sky dome: unlit PBR samples the procedural equirectangular sky as pure albedo.
    const biome = resolveSkinBiome(getActiveSkin(), this.theme);
    const skyMat = new PBRMaterial(`skyMat_${this.theme}`, scene);
    skyMat.unlit = true;
    skyMat.albedoTexture = getSkyTexture(scene, biome.skyTheme, biome.grade);
    skyMat.albedoColor = Color3.White();
    skyMat.backFaceCulling = false;
    skyMat.fogEnabled = false;
    skyMat.disableDepthWrite = true;
    this.skyMaterial = skyMat;
    this.ownedMaterials.push(skyMat);
    const sky = MeshBuilder.CreateSphere("skyDome", { diameter: 280, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
    sky.material = skyMat;
    sky.infiniteDistance = true;
    sky.isPickable = false;
    sky.position.y = 6;
    sky.parent = root;

    // Floor.
    const floor = MeshBuilder.CreateBox("arenaFloor", { width: arena.width, height: 0.6, depth: arena.depth }, scene);
    floor.position.y = -0.3;
    floor.material = floorMat;
    floor.receiveShadows = true;
    floor.isPickable = false;
    floor.parent = root;

    // Four boundary walls and a metallic cap trim.
    const walls: [string, number, number, number, number, number, number, PBRMaterial, PBRMaterial][] = [
      ["wallWest", -(halfW - WALL_THICKNESS / 2), WALL_HEIGHT / 2, 0, WALL_THICKNESS, WALL_HEIGHT, arena.depth, wallMatX, trimMatX],
      ["wallEast", halfW - WALL_THICKNESS / 2, WALL_HEIGHT / 2, 0, WALL_THICKNESS, WALL_HEIGHT, arena.depth, wallMatX, trimMatX],
      ["wallSouth", 0, WALL_HEIGHT / 2, -(halfD - WALL_THICKNESS / 2), arena.width, WALL_HEIGHT, WALL_THICKNESS, wallMatZ, trimMatZ],
      ["wallNorth", 0, WALL_HEIGHT / 2, halfD - WALL_THICKNESS / 2, arena.width, WALL_HEIGHT, WALL_THICKNESS, wallMatZ, trimMatZ],
    ];
    for (const [name, x, y, z, w, h, d, material, trim] of walls) {
      const wall = this.addBox(name, material, x, y, z, w, h, d, true);
      wall.receiveShadows = true;
      const horizontal = w > d;
      const cap = this.addBox(
        `${name}_cap`,
        trim,
        x,
        WALL_HEIGHT + 0.16,
        z,
        horizontal ? w + 0.3 : w + 0.28,
        0.34,
        horizontal ? d + 0.28 : d + 0.3,
        true,
      );
      cap.receiveShadows = true;
    }

    // Corner pylons / buttresses.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (halfW - 0.1);
        const pz = sz * (halfD - 0.1);
        if (this.theme === "throne") {
          this.addBox("cornerColumn", mats.get("metal", { uScale: 0.8, vScale: 4 }), px, 6.2, pz, 2.3, 12.4, 2.3, true);
          this.addBox("cornerBelt", mats.get("trim", { uScale: 0.8, vScale: 0.8 }), px, 4.2, pz, 2.6, 0.5, 2.6, true);
          this.addBox("cornerBeltTop", mats.get("trim", { uScale: 0.8, vScale: 0.8 }), px, 10.4, pz, 2.6, 0.5, 2.6, true);
          this.addBox("cornerCrown", mats.get("trim", { uScale: 1, vScale: 1 }), px, 12.7, pz, 2.8, 0.6, 2.8, true);
        } else if (this.theme === "hell") {
          const pylon = this.addIco("cornerCrag", mats.get("rock", { uScale: 0.7, vScale: 1.2 }), px, 5.4, pz, 1.7, 6.8, 1.6, true);
          pylon.rotation.y = sx * sz * 0.4;
          this.addCone("cornerHorn", mats.get("bone", { uScale: 0.6, vScale: 1.2 }), px, 11.2, pz, 4.2, 1.1, -0.25, sx * sz * 0.4, sx * -0.25, true);
        } else if (this.theme === "tech") {
          const holo = this.owned(createColorMaterial(this.scene, "cornerHolo", "#3fe0d0", { emissive: "#3fe0d0", emissiveIntensity: 2.4, metallic: 0.1, roughness: 0.3 }));
          this.addBox("techPylon", mats.get("metal", { uScale: 0.8, vScale: 3 }), px, 5.6, pz, 2.2, 11.2, 2.2, true);
          this.addBox("techPylonGlow", holo, px, 3.2, pz, 2.32, 0.14, 0.14, false);
          this.addBox("techPylonCap", mats.get("trim", { uScale: 0.8, vScale: 0.8 }), px, 11.4, pz, 2.5, 0.5, 2.5, true);
          this.addSphere("techPylonOrb", holo, px, 12.6, pz, 0.7, 0.7, 0.7, false);
        } else {
          this.addBox("cornerPylon", mats.get("metal", { uScale: 0.8, vScale: 3.2 }), px, 5.8, pz, 2.4, 11.6, 2.4, true);
          this.addBox("cornerVent", mats.get("trim", { uScale: 1, vScale: 0.6 }), px, 9.4, pz, 2.6, 0.55, 2.6, true);
          this.addCyl("cornerStack", mats.get("metal", { uScale: 0.7, vScale: 3 }), px, 13.2, pz, 3.2, 1.1, 1.5, true);
        }
      }
    }

    // Lava hazards.
    for (const hazard of arena.hazards) {
      const hx = hazard.x;
      const hz = hazard.z;
      const { w, d } = hazard;
      const lavaMat = mats.get("lava", {
        uScale: Math.max(1, w / 3.6),
        vScale: Math.max(1, d / 3.6),
        emissiveIntensity: 3.0,
      });
      if (!this.lavaMaterials.some((entry) => entry === lavaMat)) this.lavaMaterials.push(lavaMat);
      this.addBox("lavaPool", lavaMat, hx, 0.035, hz, w, 0.07, d, false);
      const rock = mats.get("rock", { uScale: 0.8, vScale: 0.6 });
      this.addBox("lavaRimN", rock, hx, 0.12, hz + d / 2 + 0.18, w + 0.7, 0.24, 0.42, false);
      this.addBox("lavaRimS", rock, hx, 0.12, hz - d / 2 - 0.18, w + 0.7, 0.24, 0.42, false);
      this.addBox("lavaRimW", rock, hx - w / 2 - 0.18, 0.12, hz, 0.42, 0.24, d + 0.7, false);
      this.addBox("lavaRimE", rock, hx + w / 2 + 0.18, 0.12, hz, 0.42, 0.24, d + 0.7, false);
    }

    // Obstacles: collision entries plus themed visuals.
    const accentHex = this.theme === "throne" ? "#ff3b5f" : this.theme === "hell" ? "#ff5a1f" : this.theme === "tech" ? "#3fe0d0" : "#ff8a2a";
    const accentMat = this.owned(createColorMaterial(scene, "obstacleAccent", accentHex, { emissive: accentHex, emissiveIntensity: 2.3, metallic: 0.2, roughness: 0.35 }));
    for (const def of arena.obstacles) {
      this.obstacles.push({
        def,
        minX: def.x - def.w / 2,
        maxX: def.x + def.w / 2,
        minZ: def.z - def.d / 2,
        maxZ: def.z + def.d / 2,
        top: def.h,
      });
      this.buildObstacleVisual(def, accentMat);
    }
    void quality;
  }

  private buildObstacleVisual(def: ObstacleDef, accentMat: PBRMaterial): void {
    const mats = this.library;
    const { x, z, w, d, h } = def;
    const skinAsset = getActiveSkin().models?.obstacles?.[def.kind];
    if (skinAsset) {
      const imported = createObstacleAsset(this.scene, this.root, skinAsset, { x, z, w, d, h });
      if (imported) {
        this.importedRoots.push(imported);
        return;
      }
    }
    const prefix = `obstacle_${def.id ?? def.kind}_${Math.round(x)}_${Math.round(z)}`;
    switch (def.kind) {
      case "crate": {
        this.addBox(`${prefix}_body`, mats.get("metal", { uScale: Math.max(0.5, w / 2), vScale: Math.max(0.5, h / 1.6) }), x, h / 2, z, w, h, d, true);
        this.addBox(`${prefix}_top`, mats.get("trim", { uScale: Math.max(0.6, w / 1.2), vScale: 0.35 }), x, h - 0.09, z, w + 0.06, 0.14, d + 0.06, true);
        this.addBox(`${prefix}_strapA`, mats.get("trim", { uScale: 0.8, vScale: 0.3 }), x, h * 0.38, z, w + 0.05, 0.12, d + 0.05, true);
        this.addBox(`${prefix}_lamp`, accentMat, x, h - 0.08, z + d / 2 + 0.035, w * 0.24, 0.1, 0.035, false);
        break;
      }
      case "cover": {
        this.addBox(`${prefix}_body`, mats.get("metal", { uScale: w / 2.4, vScale: h / 1.8 }), x, h / 2, z, w, h, d, true);
        this.addBox(`${prefix}_cap`, mats.get("trim", { uScale: w / 1.8, vScale: 0.35 }), x, h - 0.11, z, w + 0.08, 0.22, d + 0.08, true);
        this.addBox(`${prefix}_base`, mats.get("metal", { uScale: w / 2, vScale: 0.3, roughness: 0.6 }), x, 0.12, z, w + 0.14, 0.24, d + 0.14, true);
        this.addBox(`${prefix}_panelF`, mats.get("trim", { uScale: w / 1.6, vScale: 0.28 }), x, h * 0.62, z + d / 2 + 0.045, w * 0.68, 0.2, 0.06, false);
        this.addBox(`${prefix}_panelB`, mats.get("trim", { uScale: w / 1.6, vScale: 0.28 }), x, h * 0.62, z - d / 2 - 0.045, w * 0.68, 0.2, 0.06, false);
        this.addBox(`${prefix}_glow`, accentMat, x, h - 0.11, z + d / 2 + 0.03, w * 0.22, 0.09, 0.04, false);
        break;
      }
      case "pillar": {
        const stone = mats.get("wall", { uScale: Math.max(0.6, w / 2.4), vScale: (h - 1.4) / 5 });
        this.addBox(`${prefix}_base`, mats.get("trim", { uScale: 1, vScale: 0.5 }), x, 0.42, z, w + 0.55, 0.84, d + 0.55, true);
        this.addBox(`${prefix}_shaft`, stone, x, 0.84 + (h - 1.5) / 2, z, w, h - 1.5, d, true);
        this.addBox(`${prefix}_capital`, mats.get("trim", { uScale: 1, vScale: 0.5 }), x, h - 0.36, z, w + 0.6, 0.72, d + 0.6, true);
        this.addBox(`${prefix}_runeF`, accentMat, x, h * 0.56, z + d / 2 + 0.03, 0.16, h * 0.34, 0.05, false);
        this.addBox(`${prefix}_runeB`, accentMat, x, h * 0.56, z - d / 2 - 0.03, 0.16, h * 0.34, 0.05, false);
        this.addBox(`${prefix}_runeL`, accentMat, x - w / 2 - 0.03, h * 0.56, z, 0.05, h * 0.4, 0.16, false);
        this.addBox(`${prefix}_runeR`, accentMat, x + w / 2 + 0.03, h * 0.56, z, 0.05, h * 0.4, 0.16, false);
        break;
      }
      case "barrier": {
        this.addBox(`${prefix}_body`, mats.get("metal", { uScale: w / 2.2, vScale: h / 1.5 }), x, h / 2, z, w, h, d, true);
        this.addBox(`${prefix}_stripe`, mats.get("trim", { uScale: w / 1.8, vScale: 0.3 }), x, h * 0.55, z + d / 2 + 0.04, w * 0.86, 0.24, 0.07, false);
        this.addBox(`${prefix}_stripeB`, mats.get("trim", { uScale: w / 1.8, vScale: 0.3 }), x, h * 0.55, z - d / 2 - 0.04, w * 0.86, 0.24, 0.07, false);
        this.addBox(`${prefix}_footL`, mats.get("metal", { uScale: 0.7, vScale: 0.5 }), x - w * 0.36, 0.18, z, w * 0.16, 0.36, d + 0.42, true);
        this.addBox(`${prefix}_footR`, mats.get("metal", { uScale: 0.7, vScale: 0.5 }), x + w * 0.36, 0.18, z, w * 0.16, 0.36, d + 0.42, true);
        this.addBox(`${prefix}_lamp`, accentMat, x, h + 0.01 - 0.07, z + d / 2 + 0.03, w * 0.28, 0.08, 0.045, false);
        break;
      }
      case "rock": {
        const rock = mats.get("rock", { uScale: 1.1, vScale: 1.1 });
        const main = this.addIco(`${prefix}_main`, rock, x, h * 0.5, z, w * 0.56, h * 0.52, d * 0.56, true);
        main.rotation.y = (x * 0.37 + z * 0.21) % PI;
        const sideA = this.addIco(`${prefix}_sideA`, rock, x - w * 0.22, h * 0.26, z + d * 0.18, w * 0.3, h * 0.34, d * 0.28, true);
        sideA.rotation.y = x * 0.17;
        const sideB = this.addIco(`${prefix}_sideB`, rock, x + w * 0.25, h * 0.22, z - d * 0.16, w * 0.26, h * 0.3, d * 0.3, true);
        sideB.rotation.y = z * 0.23;
        break;
      }
      case "altar": {
        this.addBox(`${prefix}_base`, mats.get("trim", { uScale: 1.2, vScale: 0.4 }), x, h * 0.22, z, w + 0.3, h * 0.44, d + 0.3, true);
        this.addBox(`${prefix}_mid`, mats.get("wall", { uScale: 1, vScale: 0.8 }), x, h * 0.64, z, w, h * 0.42, d, true);
        this.addBox(`${prefix}_top`, mats.get("trim", { uScale: 1.2, vScale: 0.4 }), x, h * 0.93, z, w + 0.18, h * 0.14, d + 0.18, true);
        this.addBox(`${prefix}_runeF`, accentMat, x, h * 0.64, z + d / 2 + 0.04, w * 0.34, h * 0.22, 0.06, false);
        this.addBox(`${prefix}_runeTop`, accentMat, x, h + 0.015, z, w * 0.5, 0.03, 0.18, false);
        for (const sx of [-1, 1]) {
          this.addBox(`${prefix}_candle`, accentMat, x + sx * w * 0.36, h * 0.93 + 0.11, z + d / 2 - 0.2, 0.14, 0.22, 0.14, false);
        }
        break;
      }
      case "block": {
        this.addBox(`${prefix}_body`, mats.get("wall", { uScale: w / 3, vScale: h / 2.4 }), x, h / 2, z, w, h, d, true);
        this.addBox(`${prefix}_cap`, mats.get("trim", { uScale: w / 1.8, vScale: 0.35 }), x, h - 0.12, z, w + 0.12, 0.24, d + 0.12, true);
        this.addBox(`${prefix}_stripF`, accentMat, x, h * 0.5, z + d / 2 + 0.04, 0.18, h * 0.6, 0.06, false);
        this.addBox(`${prefix}_stripB`, accentMat, x, h * 0.5, z - d / 2 - 0.04, 0.18, h * 0.6, 0.06, false);
        this.addBox(`${prefix}_stripL`, accentMat, x - w / 2 - 0.04, h * 0.5, z, 0.06, h * 0.6, 0.18, false);
        this.addBox(`${prefix}_stripR`, accentMat, x + w / 2 + 0.04, h * 0.5, z, 0.06, h * 0.6, 0.18, false);
        break;
      }
    }
  }

  private buildThemeDressing(quality: QualityLevel): void {
    void quality;
    if (this.theme === "foundry") this.dressFoundry();
    else if (this.theme === "hell") this.dressHell();
    else if (this.theme === "tech") this.dressTech();
    else this.dressThrone();
    this.dressWallSconces();
  }

  private dressFoundry(): void {
    const mats = this.library;
    const { halfW, halfD, boundX, boundZ } = this;
    const metal = mats.get("metal", { uScale: 3, vScale: 1.2 });
    const darkMetal = mats.get("metal", { uScale: 2, vScale: 1.5, roughness: 0.55 });
    const glow = this.owned(createColorMaterial(this.scene, "forgeGlow", "#ff7a2a", { emissive: "#ff7a2a", emissiveIntensity: 2.6, metallic: 0.2, roughness: 0.35 }));
    const hotCore = this.owned(createColorMaterial(this.scene, "forgeCore", "#ffd08a", { emissive: "#ffc070", emissiveIntensity: 3.2, metallic: 0.1, roughness: 0.3 }));

    // Molten metal falls on the far wall, framed in dark steel.
    for (const cx of [-halfW * 0.44, halfW * 0.44]) {
      const zFace = boundZ - 0.02;
      this.addBox("forgeFallFrame", darkMetal, cx, 4.7, zFace, 2.1, 5.8, 0.12, false);
      this.addBox("forgeFall", glow, cx, 4.6, zFace - 0.075, 1.25, 5.2, 0.06, false);
      this.addBox("forgeFallCore", hotCore, cx, 4.2, zFace - 0.1, 0.4, 3.8, 0.04, false);
      this.addBox("forgeLip", metal, cx, 7.72, zFace - 0.2, 2.6, 0.36, 0.5, false);
    }
    // Wall buttresses.
    for (const side of [-1, 1]) {
      for (const z of [-halfD * 0.4, halfD * 0.4]) {
        this.addBox("foundryButtress", darkMetal, side * (boundX + 0.02), 4.25, z, 0.55, 8.5, 1.1, true);
        this.addBox("foundryButtressGlow", glow, side * (boundX - 0.27), 5.1, z, 0.06, 2.4, 0.32, false);
      }
    }
    // Overhead gantry pipes above the far wall.
    for (const y of [9.5, 10.1]) {
      this.addCyl("gantryPipeX", metal, 0, y, halfD + 1.1, halfW * 1.8, 0.42, 0.42, true, 0, 0, PI / 2);
    }
    for (const sx of [-1, 1]) {
      this.addCyl("gantryPost", darkMetal, sx * halfW * 0.78, 10, halfD + 1.1, 4.6, 0.5, 0.5, true);
    }
    // Smokestacks outside the corners.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addCyl("smokestack", metal, sx * (halfW + 2.6), 9.5, sz * (halfD + 1.8), 15, 1.5, 2.3, true);
        this.addCyl("smokestackRim", glow, sx * (halfW + 2.6), 16.9, sz * (halfD + 1.8), 0.35, 1.65, 1.65, false);
      }
    }
  }

  private dressTech(): void {
    const mats = this.library;
    const { halfW, halfD, boundX, boundZ, scene } = this;
    const metal = mats.get("metal", { uScale: 2.4, vScale: 1.2 });
    const trim = mats.get("trim", { uScale: 1.6, vScale: 0.8 });
    const holo = this.owned(createColorMaterial(scene, "techHolo", "#3fe0d0", { emissive: "#3fe0d0", emissiveIntensity: 2.5, metallic: 0.1, roughness: 0.3 }));
    const holoHot = this.owned(createColorMaterial(scene, "techHoloHot", "#9fe8e0", { emissive: "#8ff0e6", emissiveIntensity: 3.0, metallic: 0.1, roughness: 0.3 }));

    // Tall holo-projector ring rising above the far wall (reactor aperture).
    const gateY = 10.6;
    const gateZ = halfD + 1.0;
    this.addTorus("techApertureRing", trim, 0, gateY, gateZ, 13.2, 0.7, PI / 2, true);
    this.addTorus("techApertureInner", holo, 0, gateY, gateZ + 0.3, 9.4, 0.18, PI / 2, false);
    const aperture = this.addIco("techApertureCore", holo, 0, gateY, gateZ + 0.6, 4.4, 4.4, 0.3, false);
    aperture.rotation.z = 0.25;
    this.addIco("techApertureHeart", holoHot, 0, gateY, gateZ + 0.35, 1.6, 1.6, 0.12, false);

    // Angular service towers and light pylons outside the walls.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addCyl("techTower", metal, sx * (halfW + 2.2), 9.0, sz * (halfD + 1.6), 18, 1.6, 2.2, true);
        this.addCyl("techTowerBand", holo, sx * (halfW + 2.2), 8.2, sz * (halfD + 1.6), 0.6, 2.35, 2.35, false);
        this.addCyl("techTowerCap", trim, sx * (halfW + 2.2), 18.2, sz * (halfD + 1.6), 0.5, 2.6, 2.6, true);
      }
    }
    // Wall service conduits with running light strips.
    for (const side of [-1, 1]) {
      for (const z of [-halfD * 0.42, halfD * 0.08, halfD * 0.42]) {
        this.addBox("techConduit", metal, side * (boundX + 0.02), 3.6, z, 0.5, 7.2, 0.7, true);
        this.addBox("techConduitStrip", holo, side * (boundX - 0.22), 3.6, z, 0.05, 2.8, 0.12, false);
      }
    }
    // Suspended data-pods drifting along the skyline.
    const pods: [number, number, number, number][] = [
      [-halfW * 0.62, 11.5, halfD * 0.5, 1.6],
      [halfW * 0.66, 13.0, halfD * 0.08, 1.9],
      [-halfW * 0.2, 14.2, halfD * 0.68, 1.3],
      [halfW * 0.3, 10.8, -halfD * 0.5, 1.7],
    ];
    pods.forEach(([x, y, z, size], index) => {
      const holder = this.node(`techPod_${index}`, x, y, z);
      const pod = this.addIco("techPod", metal, 0, 0, 0, size, size * 0.6, size, false, holder);
      pod.rotation.set(0.2 * index, index * 0.5, 0.15);
      this.addIco("techPodGlow", holo, 0, -size * 0.42, 0, size * 0.34, size * 0.34, size * 0.34, false, holder);
      this.floaters.push({ node: holder, baseY: y, phase: index * 1.5, amplitude: 0.55 + (index % 2) * 0.35 });
    });
    void boundZ;
  }

  private dressHell(): void {
    const mats = this.library;
    const { halfW, halfD, boundX, boundZ, scene, root } = this;
    const rock = mats.get("rock", { uScale: 1.2, vScale: 1.6 });
    const bone = mats.get("bone", { uScale: 0.8, vScale: 1.4 });
    const trim = mats.get("trim", { uScale: 1, vScale: 1 });
    const portalMat = this.owned(createColorMaterial(scene, "hellPortalGlow", "#ff5a1f", { emissive: "#e03c14", emissiveIntensity: 1.9, metallic: 0.1, roughness: 0.4 }));
    const portalHot = this.owned(createColorMaterial(scene, "hellPortalHot", "#ffd08a", { emissive: "#ffb45a", emissiveIntensity: 2.7, metallic: 0.1, roughness: 0.3 }));

    // Demon gate halo rising above the far wall.
    const gateY = 10.8;
    const gateZ = halfD + 0.9;
    const halo = this.addTorus("hellGateRing", trim, 0, gateY, gateZ, 13.6, 1.45, PI / 2, true);
    halo.rotation.z = 0.08;
    const portal = this.addIco("hellGateCore", portalMat, 0, gateY, gateZ + 0.45, 5.7, 5.7, 0.32, false);
    portal.rotation.z = 0.3;
    this.addIco("hellGateHeart", portalHot, 0, gateY, gateZ + 0.15, 2.1, 2.1, 0.14, false);
    for (let i = 0; i < 9; i++) {
      const angle = (i / 9) * PI * 2;
      this.addCone(
        "hellGateSpike",
        bone,
        Math.cos(angle) * 7.3,
        gateY + Math.sin(angle) * 7.3,
        gateZ + 0.1,
        2.2,
        0.68,
        0,
        0,
        angle - PI / 2,
        true,
      );
    }

    // Jagged crimson rock spires beyond the walls.
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * PI * 2 + 0.3;
      const radiusX = (halfW + 4 + (i % 4) * 1.6) * Math.cos(angle);
      const radiusZ = (halfD + 4 + (i % 3) * 1.5) * Math.sin(angle);
      const height = 8 + (i % 5) * 2.4;
      const spire = this.addIco("hellSpire", rock, radiusX, height * 0.55, radiusZ, 3.2 + (i % 3), height, 3.4 + ((i + 1) % 3), false);
      spire.rotation.set(0.12 * (i % 3 - 1), i * 0.8, 0.1 * ((i + 2) % 3 - 1));
      if (i % 3 === 0) {
        this.addCone("hellSpireHorn", bone, radiusX, height + 1.6, radiusZ, 4.2, 1.3, 0, 0, 0.2 * (i % 2 === 0 ? 1 : -1), false);
      }
    }

    // Giant rib-like tusks framing the arena.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addCone("hellTusk", bone, sx * (halfW - 0.6), 11.4, sz * (halfD - 0.6), 7.4, 1.9, sz * 0.32, sx * sz * 0.3, sx * -0.42, true);
      }
    }
    for (const sx of [-1, 1]) {
      for (const z of [-halfD * 0.28, halfD * 0.3]) {
        this.addCone("wallTusk", bone, sx * (boundX - 0.1), 8.3, z, 3.8, 1.15, -0.2, 0, sx * 0.52, true);
        this.addBox("wallSpine", trim, sx * (boundX - 0.04), 4.5, z, 0.22, 7.2, 0.5, false);
      }
    }

    // Floating basalt shards around the skyline.
    const shardPositions: [number, number, number, number][] = [
      [-halfW * 0.72, 12.5, halfD * 0.55, 3.6],
      [halfW * 0.7, 14.2, halfD * 0.1, 4.4],
      [-halfW * 0.25, 15.5, halfD * 0.75, 2.8],
      [halfW * 0.38, 11.8, -halfD * 0.55, 3.9],
      [-halfW * 0.8, 13.4, -halfD * 0.2, 3.2],
    ];
    shardPositions.forEach(([x, y, z, size], index) => {
      const holder = this.node(`hellFloatingRock_${index}`, x, y, z);
      const shard = this.addIco("hellFloatingShard", rock, 0, 0, 0, size, size * 1.7, size, false, holder);
      shard.rotation.set(0.25 * index, index * 0.7, 0.2);
      this.floaters.push({ node: holder, baseY: y, phase: index * 1.7, amplitude: 0.7 + (index % 2) * 0.4 });
    });
    void root;
    void boundZ;
  }

  private dressThrone(): void {
    const mats = this.library;
    const { halfW, halfD, boundX, boundZ, scene } = this;
    const metal = mats.get("metal", { uScale: 1.2, vScale: 3 });
    const trim = mats.get("trim", { uScale: 1.2, vScale: 1.2 });
    const cloth = this.owned(createColorMaterial(scene, "throneBannerCloth", "#5d111d", { roughness: 0.86, metallic: 0.02, selfLit: 0.13 }));
    const gold = mats.get("trim", { uScale: 0.7, vScale: 0.7 });
    const portalMat = this.owned(createColorMaterial(scene, "thronePortal", "#8a1a44", { emissive: "#7a1640", emissiveIntensity: 1.5, metallic: 0.1, roughness: 0.45 }));
    const portalHot = this.owned(createColorMaterial(scene, "thronePortalHot", "#ff5a7a", { emissive: "#ff3b5f", emissiveIntensity: 2.5, metallic: 0.1, roughness: 0.3 }));

    // Colossal eclipse portal and throne dais behind the far wall.
    const gateZ = halfD + 1.6;
    this.addTorus("thronePortalRing", gold, 0, 11.6, gateZ, 15.2, 0.95, PI / 2, false);
    const portal = this.addIco("thronePortalDisc", portalMat, 0, 11.6, gateZ + 0.55, 6.8, 6.8, 0.32, false);
    portal.rotation.z = 0.2;
    this.addIco("thronePortalHeart", portalHot, 0, 11.6, gateZ + 0.25, 2.2, 2.2, 0.16, false);
    this.addTorus("thronePortalInnerRing", trim, 0, 11.6, gateZ - 0.1, 8.2, 0.42, PI / 2, false);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * PI * 2;
      this.addBox("thronePortalRay", gold, Math.cos(angle) * 7.9, 11.6 + Math.sin(angle) * 7.9, gateZ - 0.25, 0.36, 1.8, 0.3, false, false, angle + PI / 2, 0);
    }
    // Tiered dais and throne silhouette.
    for (let i = 0; i < 4; i++) {
      this.addBox("throneStep", metal, 0, 0.7 + i * 1.1, halfD + 2.0 + (3 - i) * 1.1, 22 - i * 3.6, 1.3, 2.4, true);
    }
    this.addBox("throneSeat", metal, 0, 7.6, halfD + 6.4, 7.4, 7.2, 2.8, true);
    this.addBox("throneBack", metal, 0, 12.8, halfD + 7.2, 8.6, 12.6, 1.6, true);
    this.addBox("throneBackCrown", gold, 0, 19.3, halfD + 7.1, 9.6, 0.7, 2.0, true);
    for (const sx of [-1, 1]) {
      this.addCone("throneHorn", gold, sx * 4.6, 18.4, halfD + 7.0, 4.3, 0.9, 0, 0, sx * -0.3, true);
      this.addBox("throneArm", metal, sx * 4.1, 8.8, halfD + 5.8, 1.4, 3.4, 3.6, true);
      this.addBox("throneArmTrim", gold, sx * 4.1, 10.6, halfD + 5.8, 1.7, 0.35, 3.9, true);
      this.addBox("throneDaisColumn", metal, sx * 8.8, 8.6, halfD + 1.6, 2.2, 17.2, 2.2, true);
      this.addBox("throneDaisCap", gold, sx * 8.8, 17.4, halfD + 1.6, 2.7, 0.6, 2.7, true);
    }
    this.addBox("throneSeatSigil", portalHot, 0, 9.2, halfD + 4.95, 2.4, 2.4, 0.12, false);
    this.addBox("throneSeatSigilV", portalHot, 0, 9.2, halfD + 4.9, 0.5, 3.2, 0.12, false);

    // Banners on the side walls and inside far corners.
    for (const sx of [-1, 1]) {
      for (const z of [-halfD * 0.46, -halfD * 0.08, halfD * 0.3]) {
        this.addBox("throneBanner", cloth, sx * (boundX - 0.035), 5.25, z, 0.07, 5.6, 2.1, false);
        this.addBox("throneBannerTop", gold, sx * (boundX - 0.075), 8.02, z, 0.09, 0.28, 2.34, false);
        this.addBox("throneBannerStripe", gold, sx * (boundX - 0.075), 5.25, z, 0.05, 4.6, 0.16, false);
        this.addBox("throneBannerSigil", gold, sx * (boundX - 0.078), 6.1, z, 0.05, 0.72, 0.72, false, false, PI / 4, 0);
        this.addBox("throneBannerTail", cloth, sx * (boundX - 0.035), 2.2, z, 0.07, 0.5, 1.0, false, false, 0, PI / 4);
      }
    }
    // Tall obsidian columns around the perimeter skyline.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addCyl("throneSkyColumn", metal, sx * (halfW + 1.4), 10.5, sz * (halfD + 1.4), 21, 1.7, 2.3, true);
        this.addCyl("throneSkyColumnCap", gold, sx * (halfW + 1.4), 21.2, sz * (halfD + 1.4), 0.6, 2.6, 2.6, true);
        this.addCone("throneSkyColumnSpire", gold, sx * (halfW + 1.4), 23.8, sz * (halfD + 1.4), 4.4, 1.2, 0, 0, 0, true);
      }
    }
    // Tall braziers at the far corners, above the wall line.
    for (const sx of [-1, 1]) {
      this.addBox("throneBrazierPillar", metal, sx * (boundX - 0.5), 4.25, halfD - 2.2, 0.8, 8.5, 0.8, true);
      this.addTorus("throneBrazierBowl", gold, sx * (boundX - 0.5), 8.9, halfD - 2.2, 1.1, 0.18, 0, false);
      this.addSphere("throneBrazierFlame", portalHot, sx * (boundX - 0.5), 9.35, halfD - 2.2, 0.62, 0.95, 0.62, false);
      this.addFireEmitter(sx * (boundX - 0.5), 9.45, halfD - 2.2, 0.75, "glow");
    }
    void boundZ;
  }

  private dressWallSconces(): void {
    const { boundX, halfD, scene } = this;
    const mats = this.library;
    const metal = mats.get("metal", { uScale: 0.6, vScale: 0.6 });
    const emberHex = this.theme === "throne" ? "#ffb45a" : this.theme === "hell" ? "#ff6a2a" : this.theme === "tech" ? "#8ff0e6" : "#ffb24a";
    const flame = this.owned(createColorMaterial(scene, "sconceFlame", emberHex, { emissive: emberHex, emissiveIntensity: 3.2, metallic: 0.1, roughness: 0.3 }));
    const zs = [-halfD * 0.42, halfD * 0.08, halfD * 0.42];
    for (const sx of [-1, 1]) {
      for (const z of zs) {
        const x = sx * (boundX - 0.45);
        this.addBox("sconceArm", metal, sx * (boundX - 0.18), 5.5, z, 0.55, 0.14, 0.16, false);
        this.addCyl("sconceBowl", metal, x, 5.62, z, 0.28, 0.46, 0.26, false);
        this.addSphere("sconceFlame", flame, x, 5.95, z, 0.32, 0.5, 0.32, false);
        this.addFireEmitter(x, 6.02, z, 0.55, "glow");
      }
    }
  }

  private buildAtmosphere(quality: QualityLevel): void {
    const palette = paletteFor(this.theme);
    const { scene, root, halfW, halfD } = this;
    const emberTex = getParticleTexture(scene, "spark");
    const emberCount = quality === "low" ? 0 : quality === "medium" ? 90 : 170;
    if (emberCount > 0) {
      const embers = new ParticleSystem("arenaEmbers", emberCount, scene);
      embers.particleTexture = emberTex;
      embers.emitter = new Vector3(0, 3.2, 0);
      embers.minEmitBox = new Vector3(-halfW * 0.92, 0, -halfD * 0.92);
      embers.maxEmitBox = new Vector3(halfW * 0.92, 5.2, halfD * 0.92);
      embers.color1 = new Color4(palette.emberColor.r, palette.emberColor.g, palette.emberColor.b, 0.85);
      embers.color2 = new Color4(1, 0.72, 0.36, 0.6);
      embers.colorDead = new Color4(0.7, 0.18, 0.05, 0);
      embers.minSize = 0.045;
      embers.maxSize = 0.13;
      embers.minLifeTime = 3;
      embers.maxLifeTime = 7;
      embers.emitRate = quality === "high" ? 24 : 14;
      embers.blendMode = ParticleSystem.BLENDMODE_ADD;
      embers.direction1 = new Vector3(-0.4, 0.25, -0.3);
      embers.direction2 = new Vector3(0.5, 0.9, 0.4);
      embers.minEmitPower = 0.25;
      embers.maxEmitPower = 1.1;
      embers.gravity = new Vector3(0.05, 0.12, 0);
      embers.updateSpeed = 0.016;
      embers.preWarmCycles = 70;
      embers.preWarmStepOffset = 2;
      embers.start();
      this.particles.push(embers);
    }

    // Subtle drifting ash/dust for depth.
    const dustCount = quality === "high" ? 70 : quality === "medium" ? 40 : 0;
    if (dustCount > 0) {
      const dust = new ParticleSystem("arenaDust", dustCount, scene);
      dust.particleTexture = getParticleTexture(scene, "smoke");
      dust.emitter = new Vector3(0, 4.5, 0);
      dust.minEmitBox = new Vector3(-halfW, -1, -halfD);
      dust.maxEmitBox = new Vector3(halfW, 5, halfD);
      dust.color1 = new Color4(0.8, 0.72, 0.62, 0.16);
      dust.color2 = new Color4(0.6, 0.5, 0.42, 0.1);
      dust.colorDead = new Color4(0.4, 0.3, 0.25, 0);
      dust.minSize = 0.6;
      dust.maxSize = 1.8;
      dust.minLifeTime = 6;
      dust.maxLifeTime = 11;
      dust.emitRate = 5;
      dust.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      dust.direction1 = new Vector3(-0.15, 0.03, -0.1);
      dust.direction2 = new Vector3(0.2, 0.12, 0.12);
      dust.minEmitPower = 0.1;
      dust.maxEmitPower = 0.4;
      dust.gravity = new Vector3(0, 0.02, 0);
      dust.preWarmCycles = 40;
      dust.preWarmStepOffset = 4;
      dust.start();
      this.particles.push(dust);
    }
    void root;
  }

  // -------------------------------------------------------------------------
  // Small mesh helpers
  // -------------------------------------------------------------------------

  private owned(material: PBRMaterial): PBRMaterial {
    this.ownedMaterials.push(material);
    return material;
  }

  private node(name: string, x: number, y: number, z: number, parent: TransformNode = this.root): TransformNode {
    const node = new TransformNode(name, this.scene);
    node.parent = parent;
    node.position.set(x, y, z);
    return node;
  }

  private registerMesh(mesh: Mesh, parent: TransformNode, material: PBRMaterial, x: number, y: number, z: number, caster: boolean): Mesh {
    mesh.parent = parent;
    mesh.material = material;
    mesh.position.set(x, y, z);
    mesh.isPickable = false;
    mesh.receiveShadows = true;
    if (caster) this.addShadowCaster(mesh);
    return mesh;
  }

  private addBox(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    caster = false,
    _caster2 = false,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    const mesh = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, this.scene);
    mesh.rotation.set(rx, ry, rz);
    return this.registerMesh(mesh, this.root, material, x, y, z, caster);
  }

  private addIco(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    caster: boolean,
    parent: TransformNode = this.root,
  ): Mesh {
    const mesh = MeshBuilder.CreateIcoSphere(name, { radius: 1, subdivisions: 2, flat: true }, this.scene);
    mesh.scaling.set(sx, sy, sz);
    return this.registerMesh(mesh, parent, material, x, y, z, caster);
  }

  private addCyl(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    height: number,
    dTop: number,
    dBottom: number,
    caster: boolean,
    rx = 0,
    ry = 0,
    rz = 0,
  ): Mesh {
    const mesh = MeshBuilder.CreateCylinder(name, { height, diameterTop: dTop, diameterBottom: dBottom, tessellation: 14 }, this.scene);
    mesh.rotation.set(rx, ry, rz);
    return this.registerMesh(mesh, this.root, material, x, y, z, caster);
  }

  private addCone(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    height: number,
    diameter: number,
    rx = 0,
    ry = 0,
    rz = 0,
    caster = false,
  ): Mesh {
    const mesh = MeshBuilder.CreateCylinder(name, { height, diameterTop: 0.001, diameterBottom: diameter, tessellation: 12 }, this.scene);
    mesh.rotation.set(rx, ry, rz);
    return this.registerMesh(mesh, this.root, material, x, y, z, caster);
  }

  private addSphere(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    caster = false,
  ): Mesh {
    const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 16 }, this.scene);
    mesh.scaling.set(dx, dy, dz);
    return this.registerMesh(mesh, this.root, material, x, y, z, caster);
  }

  private addTorus(
    name: string,
    material: PBRMaterial,
    x: number,
    y: number,
    z: number,
    diameter: number,
    thickness: number,
    rx = 0,
    caster = false,
  ): Mesh {
    const mesh = MeshBuilder.CreateTorus(name, { diameter, thickness, tessellation: 32 }, this.scene);
    mesh.rotation.x = rx;
    return this.registerMesh(mesh, this.root, material, x, y, z, caster);
  }

  private addFireEmitter(x: number, y: number, z: number, scale: number, textureKind: "glow" | "spark"): void {
    const palette = paletteFor(this.theme);
    const fire = new ParticleSystem("sconceFire", 80, this.scene);
    fire.particleTexture = getParticleTexture(this.scene, textureKind);
    fire.emitter = new Vector3(x, y, z);
    fire.minEmitBox = new Vector3(-0.1 * scale, 0, -0.1 * scale);
    fire.maxEmitBox = new Vector3(0.1 * scale, 0.12 * scale, 0.1 * scale);
    fire.color1 = new Color4(1, 0.82, 0.45, 0.95);
    fire.color2 = new Color4(palette.accentColor.r, palette.accentColor.g, palette.accentColor.b, 0.8);
    fire.colorDead = new Color4(0.5, 0.08, 0.02, 0);
    fire.minSize = 0.16 * scale;
    fire.maxSize = 0.48 * scale;
    fire.minLifeTime = 0.3;
    fire.maxLifeTime = 0.65;
    fire.emitRate = 34;
    fire.blendMode = ParticleSystem.BLENDMODE_ADD;
    fire.direction1 = new Vector3(-0.14, 0.8, -0.14);
    fire.direction2 = new Vector3(0.14, 1.5, 0.14);
    fire.minEmitPower = 0.4;
    fire.maxEmitPower = 1.1;
    fire.gravity = new Vector3(0, 0.7, 0);
    fire.updateSpeed = 0.016;
    fire.start();
    this.particles.push(fire);
  }
}

interface AabbHit {
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

function rayAabb(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  maxDist: number,
): AabbHit | null {
  let tMin = 0;
  let tMax = maxDist;
  let enterAxis = -1;
  let enterSign = 0;
  let exitAxis = -1;
  let exitSign = 0;
  const axes: [number, number, number, number][] = [
    [origin.x, dir.x, minX, maxX],
    [origin.y, dir.y, minY, maxY],
    [origin.z, dir.z, minZ, maxZ],
  ];
  for (let axis = 0; axis < axes.length; axis++) {
    const [o, d, min, max] = axes[axis];
    if (Math.abs(d) < 1e-8) {
      if (o < min || o > max) return null;
      continue;
    }
    let t1 = (min - o) / d;
    let t2 = (max - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) {
      tMin = t1;
      enterAxis = axis;
      enterSign = d > 0 ? -1 : 1;
    }
    if (t2 < tMax) {
      tMax = t2;
      exitAxis = axis;
      exitSign = d > 0 ? 1 : -1;
    }
    if (tMin > tMax) return null;
  }
  const useExit = !(tMin > 0.0005);
  const t = useExit ? tMax : tMin;
  const axis = useExit ? exitAxis : enterAxis;
  const sign = useExit ? exitSign : enterSign;
  if (t <= 0.0005 || axis < 0) return null;
  return {
    t,
    nx: axis === 0 ? sign : 0,
    ny: axis === 1 ? sign : 0,
    nz: axis === 2 ? sign : 0,
  };
}

export interface BuildArenaOptions {
  quality?: QualityLevel;
}

/** Builds the playable arena and returns its visual + collision runtime. */
export function buildArena(scene: Scene, arena: ArenaDef, options: BuildArenaOptions = {}): ArenaRuntime {
  const quality = options.quality ?? "high";
  const root = new TransformNode(`arena_${arena.id}`, scene);
  const library = new MaterialLibrary(scene, arena.theme);
  const runtime = new ArenaRuntime(scene, arena, root, library, quality);

  // Hazards are pure data on the runtime; visuals were created in buildArchitecture.
  runtime.hazards.length = 0;
  for (const hazard of arena.hazards) {
    runtime.hazards.push({
      minX: hazard.x - hazard.w / 2,
      maxX: hazard.x + hazard.w / 2,
      minZ: hazard.z - hazard.d / 2,
      maxZ: hazard.z + hazard.d / 2,
      dps: hazard.dps,
    });
  }
  return runtime;
}
