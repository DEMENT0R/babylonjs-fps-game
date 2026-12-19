import { Scene, Texture } from "@babylonjs/core";
import type { SkinTextureGrade, ThemeName } from "../types";

export type SurfaceName = "floor" | "wall" | "rock" | "metal" | "trim" | "lava" | "flesh" | "bone";
export type ParticleTextureKind = "glow" | "spark" | "smoke" | "blood";
export type ImpactDecalKind = "bullet" | "scorch";

export interface SurfaceTextures {
  albedo: Texture;
  bump?: Texture;
  emissive?: Texture;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

const TEXTURE_PALETTES: Record<
  ThemeName,
  {
    dark: string;
    mid: string;
    light: string;
    accent: string;
    metal: string;
    metalDark: string;
    metalLight: string;
    bone: string;
    hazardA: string;
    hazardB: string;
    sky: { top: string; mid: string; horizon: string; bottom: string; glow: string; body: string };
  }
> = {
  foundry: {
    dark: "#15191c",
    mid: "#2f363c",
    light: "#6f7c85",
    accent: "#ff8a2a",
    metal: "#343c42",
    metalDark: "#121619",
    metalLight: "#8794a0",
    bone: "#a08f78",
    hazardA: "#f2a51f",
    hazardB: "#151515",
    sky: { top: "#060a10", mid: "#1b1c20", horizon: "#a8491c", bottom: "#0d0b0a", glow: "#ff8a3c", body: "#ffd9a0" },
  },
  hell: {
    dark: "#180706",
    mid: "#4a1711",
    light: "#b44a2c",
    accent: "#ff5a1f",
    metal: "#2c2321",
    metalDark: "#120d0c",
    metalLight: "#7a5c48",
    bone: "#b9a58a",
    hazardA: "#c2321a",
    hazardB: "#170909",
    sky: { top: "#0a0204", mid: "#3a0709", horizon: "#e0431c", bottom: "#120504", glow: "#ff5a1f", body: "#ff9d55" },
  },
  throne: {
    dark: "#0e0c12",
    mid: "#221f2a",
    light: "#5a5263",
    accent: "#ff3b4f",
    metal: "#2b2b33",
    metalDark: "#111116",
    metalLight: "#c79a4b",
    bone: "#cdbfa4",
    hazardA: "#c79a4b",
    hazardB: "#141017",
    sky: { top: "#07030e", mid: "#23102f", horizon: "#6c1b3a", bottom: "#0b0610", glow: "#ff3b5f", body: "#ffb26b" },
  },
  tech: {
    dark: "#0d1216",
    mid: "#1f2a32",
    light: "#9fb6c4",
    accent: "#3fe0d0",
    metal: "#9fb0bb",
    metalDark: "#0b0f13",
    metalLight: "#e6f0f5",
    bone: "#c8d4da",
    hazardA: "#f5a623",
    hazardB: "#11161a",
    sky: { top: "#050b14", mid: "#12303c", horizon: "#2e6b6e", bottom: "#07090c", glow: "#3fe0d0", body: "#ffd9a0" },
  },
};

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace("#", "");
  const value = parseInt(clean.length === 3 ? clean.replace(/(.)/g, "$1$1") : clean, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(1, Math.max(0, t));
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

function gradeKey(grade: SkinTextureGrade | undefined): string {
  if (!grade) return "";
  return `${grade.hue ?? 0}|${grade.saturation ?? 1}|${grade.brightness ?? 1}|${grade.tint ?? ""}`;
}

/** Applies a fast HSV-style color grade to a procedural canvas (cached per skin). */
function applyGrade(canvas: HTMLCanvasElement, grade: SkinTextureGrade | undefined): HTMLCanvasElement {
  if (!grade) return canvas;
  const hue = grade.hue ?? 0;
  const saturation = grade.saturation ?? 1;
  const brightness = grade.brightness ?? 1;
  const tint = grade.tint ? hexToRgb(grade.tint) : null;
  if (hue === 0 && saturation === 1 && brightness === 1 && !tint) return canvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  const rad = (hue * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const m00 = 0.213 + cos * 0.787 - sin * 0.213;
  const m01 = 0.715 - cos * 0.715 - sin * 0.715;
  const m02 = 0.072 - cos * 0.072 + sin * 0.928;
  const m10 = 0.213 - cos * 0.213 + sin * 0.143;
  const m11 = 0.715 + cos * 0.285 + sin * 0.14;
  const m12 = 0.072 - cos * 0.072 - sin * 0.283;
  const m20 = 0.213 - cos * 0.213 - sin * 0.787;
  const m21 = 0.715 - cos * 0.715 + sin * 0.715;
  const m22 = 0.072 + cos * 0.928 + sin * 0.072;
  const tr = tint ? tint.r / 255 : 1;
  const tg = tint ? tint.g / 255 : 1;
  const tb = tint ? tint.b / 255 : 1;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    let nr = m00 * r + m01 * g + m02 * b;
    let ng = m10 * r + m11 * g + m12 * b;
    let nb = m20 * r + m21 * g + m22 * b;
    const lum = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
    nr = (lum + (nr - lum) * saturation) * brightness * tr;
    ng = (lum + (ng - lum) * saturation) * brightness * tg;
    nb = (lum + (nb - lum) * saturation) * brightness * tb;
    data[i] = nr < 0 ? 0 : nr > 255 ? 255 : nr;
    data[i + 1] = ng < 0 ? 0 : ng > 255 ? 255 : ng;
    data[i + 2] = nb < 0 ? 0 : nb > 255 ? 255 : nb;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function rgba(color: Rgb, alpha = 1): string {
  return `rgba(${Math.round(color.r)},${Math.round(color.g)},${Math.round(color.b)},${alpha})`;
}

function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 144665);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Tileable value noise with integer period. */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const fx = x * period;
  const fy = y * period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const wrap = (v: number): number => ((v % period) + period) % period;
  const a = hash2(wrap(x0), wrap(y0), seed);
  const b = hash2(wrap(x0 + 1), wrap(y0), seed);
  const c = hash2(wrap(x0), wrap(y0 + 1), seed);
  const d = hash2(wrap(x0 + 1), wrap(y0 + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(x: number, y: number, period: number, octaves: number, seed: number): number {
  let amplitude = 0.5;
  let frequency = period;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += tileNoise(x, y, frequency, seed + i * 37) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}

function makeCanvas(width: number, height = width): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function toTexture(scene: Scene, key: string, canvas: HTMLCanvasElement, gammaSpace = true): Texture {
  const texture = new Texture(canvas.toDataURL("image/png"), scene, false, false, Texture.TRILINEAR_SAMPLINGMODE);
  texture.name = key;
  texture.wrapU = Texture.WRAP_ADDRESSMODE;
  texture.wrapV = Texture.WRAP_ADDRESSMODE;
  texture.anisotropicFilteringLevel = 4;
  texture.gammaSpace = gammaSpace;
  return texture;
}

function addGrain(ctx: CanvasRenderingContext2D, size: number, strength: number, seed: number): void {
  const image = ctx.getImageData(0, 0, size, size);
  const data = image.data;
  const rand = mulberry32(seed);
  for (let i = 0; i < data.length; i += 4) {
    const delta = (rand() - 0.5) * 255 * strength;
    data[i] = Math.max(0, Math.min(255, data[i] + delta));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + delta));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + delta));
  }
  ctx.putImageData(image, 0, 0);
}

function fillNoise(
  ctx: CanvasRenderingContext2D,
  size: number,
  colorFn: (nx: number, ny: number, value: number, secondary: number) => Rgb,
  seed: number,
): void {
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const value = fbm(nx, ny, 4, 5, seed);
      const secondary = fbm(nx, ny, 7, 3, seed + 131);
      const color = colorFn(nx, ny, value, secondary);
      const index = (y * size + x) * 4;
      data[index] = color.r;
      data[index + 1] = color.g;
      data[index + 2] = color.b;
      data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

// ---------------------------------------------------------------------------
// Canvas drawing primitives
// ---------------------------------------------------------------------------

function panelGrid(
  ctx: CanvasRenderingContext2D,
  size: number,
  cols: number,
  rows: number,
  base: Rgb,
  dark: Rgb,
  light: Rgb,
  seed: number,
  withRivets = true,
): void {
  const rand = mulberry32(seed);
  const w = size / cols;
  const h = size / rows;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const shade = (rand() - 0.5) * 0.22;
      const x = col * w;
      const y = row * h;
      const tone = shade > 0 ? mixRgb(base, light, shade * 0.9) : mixRgb(base, dark, -shade);
      ctx.fillStyle = rgba(tone);
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = rgba(light, 0.16);
      ctx.fillRect(x + 4, y + 4, w - 8, 3);
      ctx.fillRect(x + 4, y + 4, 3, h - 8);
      ctx.fillStyle = rgba(dark, 0.55);
      ctx.fillRect(x + 2, y + h - 6, w - 4, 5);
      ctx.fillRect(x + w - 6, y + 2, 5, h - 4);
      if (withRivets) {
        for (const [rx, ry] of [
          [x + 12, y + 14],
          [x + w - 12, y + 14],
          [x + 12, y + h - 14],
          [x + w - 12, y + h - 14],
        ]) {
          ctx.fillStyle = rgba(dark, 0.9);
          ctx.beginPath();
          ctx.arc(rx, ry, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = rgba(light, 0.85);
          ctx.beginPath();
          ctx.arc(rx - 1, ry - 1, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  ctx.strokeStyle = rgba(dark, 0.95);
  ctx.lineWidth = Math.max(4, size * 0.012);
  for (let c = 0; c <= cols; c++) {
    ctx.beginPath();
    ctx.moveTo(c * w, 0);
    ctx.lineTo(c * w, size);
    ctx.stroke();
  }
  for (let r = 0; r <= rows; r++) {
    ctx.beginPath();
    ctx.moveTo(0, r * h);
    ctx.lineTo(size, r * h);
    ctx.stroke();
  }
}

function hazardBand(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  colorA: string,
  colorB: string,
  stripe = 22,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.fillStyle = colorA;
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = colorB;
  const step = stripe * 2;
  for (let offset = -height - step; offset < width + height; offset += step) {
    ctx.beginPath();
    ctx.moveTo(x + offset, y + height);
    ctx.lineTo(x + offset + stripe, y + height);
    ctx.lineTo(x + offset + stripe + height, y);
    ctx.lineTo(x + offset + height, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function scratches(ctx: CanvasRenderingContext2D, size: number, count: number, color: string, seed: number): void {
  const rand = mulberry32(seed);
  ctx.strokeStyle = color;
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const length = 12 + rand() * 80;
    const angle = rand() * Math.PI * 2;
    ctx.globalAlpha = 0.08 + rand() * 0.22;
    ctx.lineWidth = 0.6 + rand() * 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function stains(ctx: CanvasRenderingContext2D, size: number, count: number, color: string, seed: number): void {
  const rand = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const radius = 28 + rand() * 90;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
}

function jaggedCracks(ctx: CanvasRenderingContext2D, size: number, count: number, color: string, width: number, seed: number): void {
  const rand = mulberry32(seed);
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 0; i < count; i++) {
    let x = rand() * size;
    let y = rand() * size;
    let angle = rand() * Math.PI * 2;
    ctx.lineWidth = width * (0.6 + rand() * 0.9);
    ctx.beginPath();
    ctx.moveTo(x, y);
    const segments = 4 + Math.floor(rand() * 6);
    for (let s = 0; s < segments; s++) {
      angle += (rand() - 0.5) * 1.3;
      const length = 10 + rand() * 34;
      x += Math.cos(angle) * length;
      y += Math.sin(angle) * length;
      ctx.lineTo(x, y);
      if (rand() < 0.35) {
        const bx = x + Math.cos(angle + 0.9) * length * 0.5;
        const by = y + Math.sin(angle + 0.9) * length * 0.5;
        ctx.moveTo(x, y);
        ctx.lineTo(bx, by);
        ctx.moveTo(x, y);
      }
    }
    ctx.stroke();
  }
}

function drawVent(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = "rgba(5,7,8,0.92)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "rgba(120,140,150,0.35)";
  const slats = 7;
  for (let i = 0; i < slats; i++) {
    ctx.fillRect(x + 5, y + 7 + (i * (h - 14)) / slats, w - 10, 3);
  }
  ctx.strokeStyle = "rgba(150,170,180,0.45)";
  ctx.lineWidth = 3;
  ctx.strokeRect(x, y, w, h);
}

// ---------------------------------------------------------------------------
// Surface albedo painters
// ---------------------------------------------------------------------------

function paintFoundry(ctx: CanvasRenderingContext2D, size: number, surface: SurfaceName, seed: number): void {
  const p = TEXTURE_PALETTES.foundry;
  const dark = hexToRgb(p.dark);
  const base = hexToRgb(p.metal);
  const light = hexToRgb(p.metalLight);
  if (surface === "floor") {
    ctx.fillStyle = p.metalDark;
    ctx.fillRect(0, 0, size, size);
    panelGrid(ctx, size, 4, 4, base, dark, light, seed);
    hazardBand(ctx, 0, size * 0.47, size, size * 0.06, p.hazardA, p.hazardB, 20);
    addGrain(ctx, size, 0.1, seed + 3);
    stains(ctx, size, 7, "rgba(8,10,12,0.55)", seed + 5);
    scratches(ctx, size, 50, "#ffffff", seed + 9);
    return;
  }
  if (surface === "wall") {
    ctx.fillStyle = p.dark;
    ctx.fillRect(0, 0, size, size);
    panelGrid(ctx, size, 2, 3, base, dark, light, seed + 21);
    drawVent(ctx, size * 0.54, size * 0.08, size * 0.36, size * 0.2);
    hazardBand(ctx, 0, size * 0.86, size, size * 0.07, p.hazardA, p.hazardB, 24);
    ctx.fillStyle = "rgba(10,12,14,0.85)";
    ctx.fillRect(0, size * 0.33, size, 10);
    ctx.fillStyle = "rgba(150,170,185,0.2)";
    ctx.fillRect(0, size * 0.33, size, 3);
    addGrain(ctx, size, 0.09, seed + 8);
    scratches(ctx, size, 36, "#ffffff", seed + 2);
    stains(ctx, size, 5, "rgba(120,55,20,0.35)", seed + 6);
    return;
  }
  if (surface === "metal" || surface === "trim") {
    if (surface === "trim") {
      hazardBand(ctx, 0, 0, size, size, p.hazardA, p.hazardB, 44);
      addGrain(ctx, size, 0.14, seed + 2);
      stains(ctx, size, 4, "rgba(20,15,10,0.5)", seed);
      scratches(ctx, size, 30, "#000000", seed + 7);
      return;
    }
    panelGrid(ctx, size, 2, 2, base, dark, light, seed + 12);
    hazardBand(ctx, 0, size * 0.44, size, size * 0.1, p.hazardA, p.hazardB, 26);
    addGrain(ctx, size, 0.1, seed + 4);
    scratches(ctx, size, 34, "#ffffff", seed + 11);
    return;
  }
  if (surface === "rock") {
    fillNoise(
      ctx,
      size,
      (nx, ny, value, secondary) => {
        const tone = mixRgb(dark, base, value * 1.25);
        return mixRgb(tone, light, Math.max(0, secondary - 0.6) * 0.7);
      },
      seed,
    );
    jaggedCracks(ctx, size, 16, "rgba(5,7,9,0.75)", 3, seed + 1);
    addGrain(ctx, size, 0.1, seed + 6);
    return;
  }
  if (surface === "bone") {
    const bone = hexToRgb(p.bone);
    fillNoise(ctx, size, (_nx, _ny, value, secondary) => mixRgb(mixRgb(dark, bone, value * 1.15), base, secondary * 0.25), seed);
    jaggedCracks(ctx, size, 12, "rgba(25,22,18,0.5)", 2, seed + 4);
    return;
  }
  if (surface === "flesh") {
    paintFlesh(ctx, size, seed, "#6d241d", "#b9543d");
  }
}

function paintHell(ctx: CanvasRenderingContext2D, size: number, surface: SurfaceName, seed: number): void {
  const p = TEXTURE_PALETTES.hell;
  const dark = hexToRgb(p.dark);
  const mid = hexToRgb(p.mid);
  const light = hexToRgb(p.light);
  const bone = hexToRgb(p.bone);
  const iron = hexToRgb(p.metal);
  const ironLight = hexToRgb(p.metalLight);
  if (surface === "floor" || surface === "rock" || surface === "wall") {
    fillNoise(
      ctx,
      size,
      (nx, ny, value, secondary) => {
        const ridge = 1 - Math.abs(fbm(nx, ny, 5, 3, seed + 77) * 2 - 1);
        let color = mixRgb(dark, mid, value * 1.35);
        color = mixRgb(color, light, Math.max(0, value - 0.58) * 1.25);
        if (ridge < 0.16) color = mixRgb(color, { r: 12, g: 4, b: 3 }, (0.16 - ridge) * 5.5);
        if (secondary > 0.68) color = mixRgb(color, light, 0.18);
        return color;
      },
      seed + (surface === "wall" ? 31 : surface === "floor" ? 11 : 5),
    );
    if (surface === "floor") {
      ctx.strokeStyle = "rgba(10,3,2,0.7)";
      ctx.lineWidth = 8;
      for (let i = 0; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo((i * size) / 2, 0);
        ctx.lineTo((i * size) / 2, size);
        ctx.moveTo(0, (i * size) / 2);
        ctx.lineTo(size, (i * size) / 2);
        ctx.stroke();
      }
    }
    if (surface === "wall") {
      // Carved gothic ribs and ember sigils.
      const rand = mulberry32(seed + 3);
      ctx.strokeStyle = rgba(bone, 0.55);
      ctx.lineWidth = size * 0.022;
      for (const offset of [0.08, 0.5]) {
        const cx = (offset + 0.21) * size;
        ctx.beginPath();
        ctx.arc(cx, size * 0.36, size * 0.17, Math.PI, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.17, size * 0.36);
        ctx.lineTo(cx - size * 0.17, size * 0.95);
        ctx.moveTo(cx + size * 0.17, size * 0.36);
        ctx.lineTo(cx + size * 0.17, size * 0.95);
        ctx.stroke();
      }
      for (let i = 0; i < 6; i++) {
        const x = rand() * size;
        const y = rand() * size;
        ctx.strokeStyle = rgba(hexToRgb(p.accent), 0.5);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x - 18, y);
        ctx.lineTo(x + 18, y);
        ctx.moveTo(x, y - 24);
        ctx.lineTo(x, y + 24);
        ctx.stroke();
      }
    }
    jaggedCracks(ctx, size, surface === "wall" ? 12 : 18, "rgba(8,2,2,0.8)", 3.2, seed + 15);
    addGrain(ctx, size, 0.11, seed + 8);
    return;
  }
  if (surface === "metal") {
    panelGrid(ctx, size, 2, 2, iron, dark, ironLight, seed + 9);
    hazardBand(ctx, 0, size * 0.43, size, size * 0.1, p.hazardA, p.hazardB, 28);
    addGrain(ctx, size, 0.12, seed + 2);
    stains(ctx, size, 7, "rgba(90,25,8,0.45)", seed + 14);
    scratches(ctx, size, 36, "#ffd0a0", seed + 1);
    return;
  }
  if (surface === "trim") {
    ctx.fillStyle = p.metalDark;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = rgba(hexToRgb(p.accent), 0.9);
    ctx.lineWidth = 8;
    for (let i = 0; i < 4; i++) {
      const cx = (i + 0.5) * (size / 4);
      ctx.beginPath();
      ctx.moveTo(cx, 12);
      ctx.lineTo(cx + size * 0.09, size * 0.45);
      ctx.lineTo(cx, size - 12);
      ctx.lineTo(cx - size * 0.09, size * 0.45);
      ctx.closePath();
      ctx.stroke();
    }
    addGrain(ctx, size, 0.1, seed + 4);
    return;
  }
  if (surface === "bone") {
    fillNoise(ctx, size, (_nx, _ny, value, secondary) => mixRgb(mixRgb(dark, bone, value * 1.15), mid, secondary * 0.3), seed);
    jaggedCracks(ctx, size, 13, "rgba(30,15,10,0.6)", 2.4, seed + 3);
    return;
  }
  if (surface === "flesh") paintFlesh(ctx, size, seed, "#5c1414", "#b23c2f");
}

function paintThrone(ctx: CanvasRenderingContext2D, size: number, surface: SurfaceName, seed: number): void {
  const p = TEXTURE_PALETTES.throne;
  const dark = hexToRgb(p.dark);
  const base = hexToRgb(p.mid);
  const light = hexToRgb(p.light);
  const gold = hexToRgb(p.metalLight);
  const goldDark = hexToRgb("#6f5124");
  if (surface === "floor" || surface === "wall") {
    ctx.fillStyle = p.dark;
    ctx.fillRect(0, 0, size, size);
    panelGrid(ctx, size, surface === "floor" ? 4 : 2, surface === "floor" ? 4 : 2, base, dark, light, seed + 4, false);
    const step = size / (surface === "floor" ? 4 : 2);
    ctx.strokeStyle = rgba(gold, 0.9);
    ctx.lineWidth = surface === "floor" ? 3 : 5;
    for (let i = 0; i <= 2; i++) {
      const offset = (i * size) / 2;
      ctx.beginPath();
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset, size);
      ctx.moveTo(0, offset);
      ctx.lineTo(size, offset);
      ctx.stroke();
    }
    if (surface === "wall") {
      // Tall gothic arch niches with ember inlays.
      for (const cx of [size * 0.25, size * 0.75]) {
        ctx.fillStyle = "rgba(5,4,8,0.85)";
        ctx.beginPath();
        ctx.moveTo(cx - size * 0.12, size * 0.82);
        ctx.lineTo(cx - size * 0.12, size * 0.34);
        ctx.quadraticCurveTo(cx, size * 0.1, cx + size * 0.12, size * 0.34);
        ctx.lineTo(cx + size * 0.12, size * 0.82);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = rgba(gold, 0.85);
        ctx.lineWidth = 6;
        ctx.stroke();
        ctx.strokeStyle = rgba(hexToRgb(p.accent), 0.75);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(cx, size * 0.32);
        ctx.lineTo(cx + size * 0.04, size * 0.52);
        ctx.lineTo(cx, size * 0.72);
        ctx.lineTo(cx - size * 0.04, size * 0.52);
        ctx.closePath();
        ctx.stroke();
      }
    }
    // Crimson marble veins.
    jaggedCracks(ctx, size, surface === "floor" ? 10 : 6, rgba(hexToRgb(p.accent), 0.28), 1.4, seed + 8);
    addGrain(ctx, size, 0.06, seed + 2);
    ctx.fillStyle = rgba(gold, 0.18);
    ctx.fillRect(0, 0, size * 0.5, 6);
    return;
  }
  if (surface === "metal") {
    panelGrid(ctx, size, 2, 2, base, dark, light, seed + 7);
    const step = size / 2;
    ctx.strokeStyle = rgba(gold, 0.85);
    ctx.lineWidth = 6;
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        const cx = (i + 0.5) * step;
        const cy = (j + 0.5) * step;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 34);
        ctx.lineTo(cx + 34, cy);
        ctx.lineTo(cx, cy + 34);
        ctx.lineTo(cx - 34, cy);
        ctx.closePath();
        ctx.stroke();
      }
    }
    addGrain(ctx, size, 0.09, seed + 3);
    return;
  }
  if (surface === "trim") {
    ctx.fillStyle = p.metalDark;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = rgba(gold, 0.95);
    ctx.lineWidth = 10;
    for (let i = 0; i < 4; i++) {
      const cx = (i + 0.5) * (size / 4);
      ctx.beginPath();
      ctx.moveTo(cx, size * 0.18);
      ctx.lineTo(cx + size * 0.07, size * 0.5);
      ctx.lineTo(cx, size * 0.82);
      ctx.lineTo(cx - size * 0.07, size * 0.5);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(goldDark, 0.8);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.1);
    ctx.lineTo(size, size * 0.1);
    ctx.moveTo(0, size * 0.9);
    ctx.lineTo(size, size * 0.9);
    ctx.stroke();
    addGrain(ctx, size, 0.08, seed + 5);
    return;
  }
  if (surface === "rock") {
    fillNoise(ctx, size, (_nx, _ny, value, secondary) => mixRgb(mixRgb(dark, base, value * 1.25), light, Math.max(0, secondary - 0.62)), seed);
    jaggedCracks(ctx, size, 15, rgba(gold, 0.28), 2, seed + 2);
    addGrain(ctx, size, 0.08, seed + 6);
    return;
  }
  if (surface === "bone") {
    const bone = hexToRgb(p.bone);
    fillNoise(ctx, size, (_nx, _ny, value, secondary) => mixRgb(mixRgb(dark, bone, value * 1.15), goldDark, secondary * 0.25), seed);
    jaggedCracks(ctx, size, 11, "rgba(40,30,20,0.5)", 2, seed + 4);
    return;
  }
  if (surface === "flesh") paintFlesh(ctx, size, seed, "#4a1530", "#a64862");
}

function paintTech(ctx: CanvasRenderingContext2D, size: number, surface: SurfaceName, seed: number): void {
  const p = TEXTURE_PALETTES.tech;
  const dark = hexToRgb(p.dark);
  const base = hexToRgb(p.metal);
  const light = hexToRgb(p.metalLight);
  const accent = hexToRgb(p.accent);

  // Circuit-board traces shared by the technical surfaces.
  const traces = (count: number, alpha: number, color: string): void => {
    const rand = mulberry32(seed + 23);
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    for (let i = 0; i < count; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.beginPath();
      ctx.moveTo(x, y);
      let px = x;
      let py = y;
      const segments = 3 + Math.floor(rand() * 3);
      for (let s = 0; s < segments; s++) {
        px += (rand() - 0.5) * size * 0.3;
        py += (rand() - 0.5) * size * 0.3;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  };

  if (surface === "floor") {
    ctx.fillStyle = p.metalDark;
    ctx.fillRect(0, 0, size, size);
    panelGrid(ctx, size, 4, 4, base, dark, light, seed);
    // Holographic teal guide lanes instead of hazard bands.
    ctx.fillStyle = rgba(accent, 0.16);
    ctx.fillRect(0, size * 0.47, size, size * 0.055);
    ctx.fillStyle = rgba(accent, 0.85);
    ctx.fillRect(0, size * 0.494, size, 3);
    traces(9, 0.3, rgba(accent, 0.25));
    addGrain(ctx, size, 0.06, seed + 3);
    scratches(ctx, size, 46, "#ffffff", seed + 9);
    stains(ctx, size, 4, "rgba(20,26,32,0.5)", seed + 5);
    return;
  }
  if (surface === "wall") {
    ctx.fillStyle = p.dark;
    ctx.fillRect(0, 0, size, size);
    panelGrid(ctx, size, 2, 3, base, dark, light, seed + 21);
    // Recessed horizontal conduit and a glowing service strip.
    ctx.fillStyle = "rgba(6,10,14,0.9)";
    ctx.fillRect(0, size * 0.33, size, 12);
    ctx.fillStyle = rgba(accent, 0.5);
    ctx.fillRect(0, size * 0.354, size, 4);
    ctx.fillStyle = rgba(accent, 0.12);
    ctx.fillRect(size * 0.06, size * 0.72, size * 0.2, 10);
    traces(10, 0.35, rgba(accent, 0.3));
    addGrain(ctx, size, 0.05, seed + 8);
    scratches(ctx, size, 30, "#ffffff", seed + 2);
    return;
  }
  if (surface === "metal") {
    panelGrid(ctx, size, 2, 2, base, dark, light, seed + 12);
    ctx.strokeStyle = rgba(accent, 0.55);
    ctx.lineWidth = 4;
    ctx.strokeRect(size * 0.18, size * 0.18, size * 0.64, size * 0.64);
    traces(8, 0.3, rgba(accent, 0.25));
    addGrain(ctx, size, 0.06, seed + 4);
    scratches(ctx, size, 30, "#ffffff", seed + 11);
    return;
  }
  if (surface === "trim") {
    ctx.fillStyle = p.metalDark;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = rgba(accent, 0.9);
    for (let i = 0; i < 8; i++) {
      const x = (i + 0.5) * (size / 8);
      ctx.fillRect(x - size * 0.02, size * 0.2, size * 0.04, size * 0.6);
    }
    ctx.fillStyle = rgba(light, 0.9);
    ctx.fillRect(0, size * 0.08, size, 4);
    ctx.fillRect(0, size * 0.9, size, 4);
    addGrain(ctx, size, 0.07, seed + 2);
    return;
  }
  if (surface === "rock") {
    fillNoise(
      ctx,
      size,
      (nx, ny, value, secondary) => {
        const tone = mixRgb(dark, base, value * 1.1);
        return mixRgb(tone, light, Math.max(0, secondary - 0.6) * 0.6);
      },
      seed,
    );
    jaggedCracks(ctx, size, 12, "rgba(4,8,11,0.7)", 3, seed + 1);
    traces(6, 0.25, rgba(accent, 0.2));
    addGrain(ctx, size, 0.07, seed + 6);
    return;
  }
  if (surface === "bone") {
    const bone = hexToRgb(p.bone);
    fillNoise(ctx, size, (_nx, _ny, value, secondary) => mixRgb(mixRgb(dark, bone, value * 1.15), base, secondary * 0.25), seed);
    traces(5, 0.22, rgba(accent, 0.18));
    addGrain(ctx, size, 0.06, seed + 4);
    return;
  }
  if (surface === "flesh") paintFlesh(ctx, size, seed, "#22303a", "#7fa0ad");
}

function paintFlesh(ctx: CanvasRenderingContext2D, size: number, seed: number, darkHex: string, lightHex: string): void {
  const dark = hexToRgb(darkHex);
  const light = hexToRgb(lightHex);
  fillNoise(
    ctx,
    size,
    (nx, ny, value, secondary) => {
      const veins = 1 - Math.abs(fbm(nx, ny, 5, 3, seed + 41) * 2 - 1);
      let color = mixRgb(dark, light, value * 1.1);
      if (veins < 0.14) color = mixRgb(color, { r: 40, g: 5, b: 10 }, (0.14 - veins) * 6);
      if (secondary > 0.68) color = mixRgb(color, { r: 240, g: 150, b: 130 }, (secondary - 0.68) * 1.4);
      return color;
    },
    seed + 13,
  );
  const rand = mulberry32(seed + 5);
  for (let i = 0; i < 12; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 8 + rand() * 20;
    const gradient = ctx.createRadialGradient(x - r * 0.25, y - r * 0.25, 1, x, y, r);
    gradient.addColorStop(0, "rgba(255,200,180,0.55)");
    gradient.addColorStop(0.55, "rgba(150,40,50,0.4)");
    gradient.addColorStop(1, "rgba(30,5,10,0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  addGrain(ctx, size, 0.07, seed + 9);
}

function paintLava(ctx: CanvasRenderingContext2D, size: number, seed: number, emissive: boolean): void {
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const black = { r: 14, g: 5, b: 3 };
  const deep = { r: 110, g: 16, b: 4 };
  const orange = { r: 255, g: 98, b: 16 };
  const yellow = { r: 255, g: 224, b: 120 };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const ny = y / size;
      const warp = fbm(nx, ny, 3, 3, seed + 9) * 0.35;
      const heat = fbm(nx + warp * 0.2, ny - warp * 0.18, 5, 5, seed);
      let color: Rgb;
      if (heat < 0.4) color = black;
      else if (heat < 0.52) color = mixRgb(black, deep, (heat - 0.4) / 0.12);
      else if (heat < 0.66) color = mixRgb(deep, orange, (heat - 0.52) / 0.14);
      else if (heat < 0.78) color = mixRgb(orange, yellow, (heat - 0.66) / 0.12);
      else color = yellow;
      if (!emissive) {
        color = mixRgb({ r: 20, g: 10, b: 8 }, color, 0.35);
      }
      const index = (y * size + x) * 4;
      data[index] = color.r;
      data[index + 1] = color.g;
      data[index + 2] = color.b;
      data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

// ---------------------------------------------------------------------------
// Normal maps from tileable height fields
// ---------------------------------------------------------------------------

function surfaceHeight(surface: SurfaceName, nx: number, ny: number, theme: ThemeName, seed: number): number {
  const noise = fbm(nx, ny, 6, 4, seed);
  if (surface === "floor" || surface === "wall" || surface === "metal") {
    const cells = surface === "floor" ? 4 : 2;
    const fx = nx * cells;
    const fy = ny * cells;
    const dx = Math.min(fx - Math.floor(fx), 1 - (fx - Math.floor(fx)));
    const dy = Math.min(fy - Math.floor(fy), 1 - (fy - Math.floor(fy)));
    const edge = Math.min(dx, dy);
    const seam = edge < 0.035 ? 0.25 : 0.62;
    return seam + noise * 0.12 + (theme === "foundry" ? 0.03 : 0);
  }
  if (surface === "trim") {
    return 0.5 + Math.sin((nx + ny) * Math.PI * 10) * 0.2 + noise * 0.1;
  }
  if (surface === "lava") {
    return fbm(nx, ny, 5, 4, seed + 9) * 0.9 + noise * 0.2;
  }
  if (surface === "flesh") {
    const veins = 1 - Math.abs(fbm(nx, ny, 5, 3, seed + 41) * 2 - 1);
    return noise * 0.5 + Math.min(0.5, veins * 1.3);
  }
  if (surface === "bone") {
    return noise * 0.6 + Math.max(0, 1 - Math.abs(fbm(nx, ny, 7, 3, seed + 5) * 2 - 1) * 8) * 0.3;
  }
  return noise * 0.8 + fbm(nx, ny, 12, 2, seed + 77) * 0.25;
}

function makeNormalCanvas(surface: SurfaceName, theme: ThemeName, size: number, seed: number): HTMLCanvasElement {
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      height[y * size + x] = surfaceHeight(surface, x / size, y / size, theme, seed);
    }
  }
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const data = image.data;
  const strength = surface === "rock" || surface === "lava" ? 7.5 : surface === "floor" || surface === "wall" || surface === "metal" ? 6 : 5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const up = height[((y - 1 + size) % size) * size + x];
      const down = height[((y + 1) % size) * size + x];
      let nx = (left - right) * strength;
      let ny = (up - down) * strength;
      let nz = 1;
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
      const index = (y * size + x) * 4;
      data[index] = (nx * 0.5 + 0.5) * 255;
      data[index + 1] = (ny * 0.5 + 0.5) * 255;
      data[index + 2] = (nz * 0.5 + 0.5) * 255;
      data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// Public surface cache
// ---------------------------------------------------------------------------

function drawAlbedo(theme: ThemeName, surface: SurfaceName, size: number): HTMLCanvasElement {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const seed = 1000 + theme.length * 97 + surface.length * 31;
  if (theme === "foundry") paintFoundry(ctx, size, surface, seed);
  else if (theme === "hell") paintHell(ctx, size, surface, seed);
  else if (theme === "tech") paintTech(ctx, size, surface, seed);
  else paintThrone(ctx, size, surface, seed);
  if (surface === "lava") paintLava(ctx, size, seed + 5, false);
  return canvas;
}

function drawEmissive(theme: ThemeName, surface: SurfaceName, size: number): HTMLCanvasElement | null {
  if (surface !== "lava" && surface !== "wall" && surface !== "floor") return null;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const seed = 1000 + theme.length * 97 + surface.length * 31;
  if (surface === "lava") {
    paintLava(ctx, size, seed + 5, true);
    return canvas;
  }
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  if (theme === "foundry" && surface === "wall") {
    ctx.fillStyle = "#ff8a2a";
    ctx.fillRect(size * 0.04, size * 0.42, size * 0.92, 6);
    ctx.fillStyle = "#ffd08a";
    ctx.fillRect(size * 0.04, size * 0.42, size * 0.5, 2);
    ctx.fillStyle = "#1c6fa8";
    ctx.fillRect(size * 0.06, size * 0.7, size * 0.2, 10);
    return canvas;
  }
  if (theme === "throne" && surface === "wall") {
    ctx.strokeStyle = "#ff3b5f";
    ctx.lineWidth = 6;
    for (const cx of [size * 0.25, size * 0.75]) {
      ctx.beginPath();
      ctx.moveTo(cx, size * 0.32);
      ctx.lineTo(cx + size * 0.04, size * 0.52);
      ctx.lineTo(cx, size * 0.72);
      ctx.lineTo(cx - size * 0.04, size * 0.52);
      ctx.closePath();
      ctx.stroke();
    }
    return canvas;
  }
  if (theme === "tech" && surface === "wall") {
    ctx.strokeStyle = "#3fe0d0";
    ctx.lineWidth = 5;
    for (const cx of [size * 0.3, size * 0.7]) {
      ctx.beginPath();
      ctx.moveTo(cx, size * 0.2);
      ctx.lineTo(cx, size * 0.8);
      ctx.stroke();
    }
    ctx.fillStyle = "#9fe8e0";
    ctx.fillRect(size * 0.28, size * 0.46, size * 0.04, size * 0.08);
    ctx.fillRect(size * 0.68, size * 0.46, size * 0.04, size * 0.08);
    return canvas;
  }
  if (theme === "tech" && surface === "floor") {
    ctx.fillStyle = "#3fe0d0";
    ctx.fillRect(size * 0.04, size * 0.48, size * 0.92, 3);
    ctx.fillStyle = "rgba(63,224,208,0.35)";
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(size * (0.1 + i * 0.18), size * 0.48, size * 0.04, size * 0.03);
    }
    return canvas;
  }
  if (theme === "hell" && surface === "floor") {
    // Sparse glowing ember cracks under the rock.
    const rand = mulberry32(seed + 17);
    for (let i = 0; i < 14; i++) {
      const x = rand() * size;
      const y = rand() * size;
      ctx.fillStyle = rand() < 0.5 ? "#ff5a1f" : "#c2321a";
      ctx.beginPath();
      ctx.ellipse(x, y, 3 + rand() * 12, 1.5 + rand() * 3, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    return canvas;
  }
  return null;
}

const SURFACE_CACHE = new WeakMap<Scene, Map<string, SurfaceTextures>>();
const MISC_CACHE = new WeakMap<Scene, Map<string, Texture>>();

export function getSurfaceTextures(
  scene: Scene,
  theme: ThemeName,
  surface: SurfaceName,
  grade?: SkinTextureGrade,
): SurfaceTextures {
  let cache = SURFACE_CACHE.get(scene);
  if (!cache) {
    cache = new Map();
    SURFACE_CACHE.set(scene, cache);
  }
  const gradeSuffix = grade ? `:${gradeKey(grade)}` : "";
  const key = `${theme}:${surface}${gradeSuffix}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const size = 512;
  const albedo = toTexture(scene, key + ":albedo", applyGrade(drawAlbedo(theme, surface, size), grade), true);
  const normalCanvas = makeNormalCanvas(surface, theme, 256, 1000 + theme.length * 97 + surface.length * 31);
  const bump = toTexture(scene, key + ":normal", normalCanvas, false);
  const emissiveCanvas = drawEmissive(theme, surface, 512);
  const emissive = emissiveCanvas ? toTexture(scene, key + ":emissive", applyGrade(emissiveCanvas, grade), true) : undefined;
  const result: SurfaceTextures = { albedo, bump, emissive };
  cache.set(key, result);
  return result;
}

// ---------------------------------------------------------------------------
// Sky, particles and textures public API
// ---------------------------------------------------------------------------

function drawSky(theme: ThemeName): HTMLCanvasElement {
  const width = 1024;
  const height = 512;
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d")!;
  const sky = TEXTURE_PALETTES[theme].sky;
  const rand = mulberry32(theme === "foundry" ? 931 : theme === "hell" ? 417 : theme === "tech" ? 511 : 733);

  const background = ctx.createLinearGradient(0, 0, 0, height);
  background.addColorStop(0, sky.top);
  background.addColorStop(0.42, sky.mid);
  background.addColorStop(0.68, sky.horizon);
  background.addColorStop(0.84, sky.bottom);
  background.addColorStop(1, "#050303");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);

  // Stars in the upper atmosphere.
  const starCount = theme === "hell" ? 60 : theme === "throne" ? 150 : theme === "tech" ? 220 : 35;
  for (let i = 0; i < starCount; i++) {
    const x = rand() * width;
    const y = rand() * height * 0.42;
    const alpha = 0.25 + rand() * 0.65;
    ctx.fillStyle = `rgba(255,235,220,${alpha})`;
    ctx.fillRect(x, y, rand() < 0.15 ? 2 : 1, rand() < 0.15 ? 2 : 1);
  }

  // Turbulent cloud/nebula bands.
  for (let i = 0; i < 64; i++) {
    const x = rand() * width;
    const y = 40 + rand() * height * 0.5;
    const rx = 80 + rand() * 190;
    const ry = 18 + rand() * 50;
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, rx);
    const alpha = 0.035 + rand() * 0.085;
    gradient.addColorStop(0, theme === "throne" ? `rgba(150,60,180,${alpha})` : theme === "hell" ? `rgba(160,35,15,${alpha})` : theme === "tech" ? `rgba(63,224,208,${alpha})` : `rgba(70,75,90,${alpha})`);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.translate(-x, -y);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Horizon glow.
  const glow = ctx.createRadialGradient(width * 0.68, height * 0.68, 10, width * 0.68, height * 0.68, width * 0.55);
  glow.addColorStop(0, sky.glow);
  glow.addColorStop(0.25, "rgba(255,110,40,0.32)");
  glow.addColorStop(0.6, "rgba(120,30,10,0.12)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Celestial body: sun, hellgate or eclipse.
  const cx = width * 0.68;
  const cy = height * 0.52;
  if (theme === "foundry") {
    const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 190);
    halo.addColorStop(0, "rgba(255,190,120,0.9)");
    halo.addColorStop(0.35, "rgba(255,120,50,0.35)");
    halo.addColorStop(1, "rgba(255,90,30,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(cx - 200, cy - 200, 400, 400);
    ctx.fillStyle = sky.body;
    ctx.beginPath();
    ctx.arc(cx, cy, 46, 0, Math.PI * 2);
    ctx.fill();
  } else if (theme === "hell") {
    const halo = ctx.createRadialGradient(cx, cy, 10, cx, cy, 230);
    halo.addColorStop(0, "rgba(255,140,60,0.95)");
    halo.addColorStop(0.3, "rgba(255,70,20,0.45)");
    halo.addColorStop(1, "rgba(120,10,0,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(cx - 240, cy - 240, 480, 480);
    const disc = ctx.createRadialGradient(cx - 18, cy - 18, 4, cx, cy, 80);
    disc.addColorStop(0, "#ffe0a0");
    disc.addColorStop(0.55, "#ff6a1f");
    disc.addColorStop(1, "#7a1308");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, 82, 0, Math.PI * 2);
    ctx.fill();
    // Rift cracks through the sun.
    ctx.strokeStyle = "rgba(30,5,4,0.85)";
    ctx.lineWidth = 5;
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(cx - 72 + i * 28, cy - 70);
      ctx.lineTo(cx - 50 + i * 24 + rand() * 22, cy);
      ctx.lineTo(cx - 66 + i * 29, cy + 72);
      ctx.stroke();
    }
  } else if (theme === "tech") {
    // Pale Martian sun framed by a holographic data-ring.
    const halo = ctx.createRadialGradient(cx, cy, 12, cx, cy, 210);
    halo.addColorStop(0, "rgba(63,224,208,0.55)");
    halo.addColorStop(0.35, "rgba(63,224,208,0.18)");
    halo.addColorStop(1, "rgba(63,224,208,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(cx - 220, cy - 220, 440, 440);
    ctx.fillStyle = "#eaf6ff";
    ctx.beginPath();
    ctx.arc(cx, cy, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(63,224,208,0.85)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 74, -0.5, 1.4);
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const angle = -0.6 + i * 0.6;
      ctx.fillStyle = "rgba(159,232,224,0.8)";
      ctx.beginPath();
      ctx.arc(cx + Math.cos(angle) * 74, cy + Math.sin(angle) * 74, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    const halo = ctx.createRadialGradient(cx, cy, 20, cx, cy, 240);
    halo.addColorStop(0, "rgba(255,90,130,0.8)");
    halo.addColorStop(0.35, "rgba(150,50,200,0.35)");
    halo.addColorStop(1, "rgba(40,10,90,0)");
    ctx.fillStyle = halo;
    ctx.fillRect(cx - 250, cy - 250, 500, 500);
    ctx.fillStyle = "#ff8a5a";
    ctx.beginPath();
    ctx.arc(cx, cy, 82, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#0a0610";
    ctx.beginPath();
    ctx.arc(cx, cy, 72, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,150,90,0.9)";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, 86, -0.8, 1.2);
    ctx.stroke();
    // Lightning arcs.
    ctx.strokeStyle = "rgba(200,150,255,0.65)";
    ctx.lineWidth = 3;
    for (let i = 0; i < 3; i++) {
      let x = cx - 180 + i * 170;
      let y = cy - 110 - rand() * 40;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 8; s++) {
        x += 12 + rand() * 20;
        y += rand() * 24 - 6;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // Distant silhouettes along the horizon.
  const horizon = height * 0.74;
  const silhouette = ctx.createLinearGradient(0, horizon - 70, 0, height);
  silhouette.addColorStop(0, theme === "hell" ? "#1a0605" : theme === "throne" ? "#0b0612" : theme === "tech" ? "#071014" : "#0b0e12");
  silhouette.addColorStop(1, "#030202");
  ctx.fillStyle = silhouette;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, horizon);
  for (let x = 0; x <= width; x += 28) {
    const jag = Math.sin(x * 0.013 + rand() * 0.25) * 16;
    ctx.lineTo(x, horizon - 12 - rand() * 26 - jag);
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  for (let i = 0; i < 18; i++) {
    const x = rand() * width;
    const w = 8 + rand() * 22;
    const h = 40 + rand() * (theme === "foundry" || theme === "tech" ? 95 : 150);
    ctx.fillStyle = theme === "foundry" ? "#080b0e" : theme === "hell" ? "#160505" : theme === "tech" ? "#071016" : "#090510";
    if (theme === "foundry" || theme === "tech") {
      ctx.fillRect(x, horizon - h, w, h + 60);
      if (i % 3 === 0) {
        ctx.fillStyle = theme === "tech" ? "rgba(63,224,208,0.75)" : "rgba(255,130,50,0.8)";
        ctx.fillRect(x + w * 0.3, horizon - h - 12, w * 0.4, 10);
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(x - w, horizon + 60);
      ctx.lineTo(x, horizon - h);
      ctx.lineTo(x + w, horizon + 60);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (theme === "tech") {
    // Drifting holographic data motes.
    for (let i = 0; i < 110; i++) {
      const x = rand() * width;
      const y = rand() * height * 0.8;
      const alpha = 0.2 + rand() * 0.6;
      ctx.fillStyle = `rgba(63,224,208,${alpha})`;
      ctx.fillRect(x, y, 2, 2);
    }
  } else if (theme !== "foundry") {
    // Floating embers in the sky.
    for (let i = 0; i < 90; i++) {
      const x = rand() * width;
      const y = rand() * height * 0.8;
      const green = 120 + Math.floor(rand() * 80);
      const alpha = 0.25 + rand() * 0.65;
      ctx.fillStyle = `rgba(255,${green},60,${alpha})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  return canvas;
}

export function getSkyTexture(scene: Scene, theme: ThemeName, grade?: SkinTextureGrade): Texture {
  let cache = MISC_CACHE.get(scene);
  if (!cache) {
    cache = new Map();
    MISC_CACHE.set(scene, cache);
  }
  const key = `sky:${theme}:${gradeKey(grade)}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const texture = toTexture(scene, key, applyGrade(drawSky(theme), grade), true);
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  cache.set(key, texture);
  return texture;
}

function drawParticle(kind: ParticleTextureKind): HTMLCanvasElement {
  const size = 64;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (kind === "glow" || kind === "spark") {
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.25, "rgba(255,255,255,0.95)");
    g.addColorStop(0.55, "rgba(255,255,255,0.35)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    if (kind === "spark") {
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(8, 32);
      ctx.lineTo(56, 32);
      ctx.moveTo(32, 8);
      ctx.lineTo(32, 56);
      ctx.stroke();
    }
    return canvas;
  }
  if (kind === "smoke") {
    g.addColorStop(0, "rgba(255,255,255,0.6)");
    g.addColorStop(0.5, "rgba(255,255,255,0.25)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return canvas;
  }
  // Blood splat: irregular blobs.
  const rand = mulberry32(55);
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  for (let i = 0; i < 9; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = rand() * 15;
    ctx.beginPath();
    ctx.arc(32 + Math.cos(angle) * dist, 32 + Math.sin(angle) * dist, 5 + rand() * 10, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

export function getParticleTexture(scene: Scene, kind: ParticleTextureKind): Texture {
  let cache = MISC_CACHE.get(scene);
  if (!cache) {
    cache = new Map();
    MISC_CACHE.set(scene, cache);
  }
  const key = `particle:${kind}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const texture = toTexture(scene, key, drawParticle(kind), true);
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  cache.set(key, texture);
  return texture;
}

function drawBloodDecal(variant: number): HTMLCanvasElement {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(0xb100d + variant * 9176);
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "rgba(255,255,255,0.96)";

  // Central irregular pool.
  const lobes = 9 + variant;
  for (let i = 0; i < lobes; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = rand() * 20;
    const radius = 7 + rand() * 17;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(angle) * dist, 64 + Math.sin(angle) * dist, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  // Directional cast-off streaks and droplets.
  const streaks = 3 + (variant % 2);
  for (let i = 0; i < streaks; i++) {
    const angle = (i / streaks) * Math.PI * 2 + rand() * 0.9;
    const start = 14 + rand() * 12;
    const length = 20 + rand() * 26;
    ctx.save();
    ctx.translate(64, 64);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.ellipse(start + length * 0.5, 0, length * 0.55, 3.5 + rand() * 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const tipX = 64 + Math.cos(angle) * (start + length + 6 + rand() * 10);
    const tipY = 64 + Math.sin(angle) * (start + length + 6 + rand() * 10);
    ctx.beginPath();
    ctx.arc(tipX, tipY, 2 + rand() * 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine satellite spatter near the rim.
  for (let i = 0; i < 18; i++) {
    const angle = rand() * Math.PI * 2;
    const dist = 34 + rand() * 25;
    ctx.globalAlpha = 0.55 + rand() * 0.4;
    ctx.beginPath();
    ctx.arc(64 + Math.cos(angle) * dist, 64 + Math.sin(angle) * dist, 1.4 + rand() * 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  return canvas;
}

/** Procedural alpha-masked splatter used for persistent floor and wall blood decals. */
export function getBloodDecalTexture(scene: Scene, variant = 0): Texture {
  let cache = MISC_CACHE.get(scene);
  if (!cache) {
    cache = new Map();
    MISC_CACHE.set(scene, cache);
  }
  const index = ((variant % 4) + 4) % 4;
  const key = `bloodDecal:${index}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const texture = toTexture(scene, key, drawBloodDecal(index), true);
  texture.hasAlpha = true;
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  cache.set(key, texture);
  return texture;
}

function drawBulletDecal(variant: number): HTMLCanvasElement {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(0xb011e7 + variant * 7919);
  const cx = 64;
  const cy = 64;
  ctx.clearRect(0, 0, size, size);

  // Soft scorch halo around the crater.
  const halo = ctx.createRadialGradient(cx, cy, 14, cx, cy, 63);
  halo.addColorStop(0, "rgba(14,11,9,0.5)");
  halo.addColorStop(0.5, "rgba(18,14,11,0.28)");
  halo.addColorStop(1, "rgba(20,16,13,0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, 63, 0, Math.PI * 2);
  ctx.fill();

  const blob = (radiusMin: number, radiusMax: number, points: number): [number, number][] => {
    const out: [number, number][] = [];
    const phase = rand() * Math.PI * 2;
    for (let i = 0; i < points; i++) {
      const angle = phase + (i / points) * Math.PI * 2;
      const r = radiusMin + rand() * (radiusMax - radiusMin);
      out.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
    }
    return out;
  };
  const tracePolygon = (points: [number, number][]): void => {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
  };

  // Chipped metal rim (kept mid-dark so the unlit decal does not bloom).
  const rim = blob(38, 52, 11);
  tracePolygon(rim);
  ctx.fillStyle = "rgba(92,84,74,0.9)";
  ctx.fill();
  ctx.strokeStyle = "rgba(16,13,11,0.78)";
  ctx.lineWidth = 3;
  ctx.stroke();

  // Radial cracks through the rim.
  const cracks = 5 + (variant % 3);
  ctx.strokeStyle = "rgba(8,7,6,0.82)";
  ctx.lineCap = "round";
  for (let i = 0; i < cracks; i++) {
    const angle = rand() * Math.PI * 2;
    const inner = 16 + rand() * 10;
    const outer = 54 + rand() * 9;
    ctx.lineWidth = 1.4 + rand() * 2.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    const mid = (inner + outer) * 0.5;
    const bend = (rand() - 0.5) * 0.35;
    ctx.lineTo(cx + Math.cos(angle + bend) * mid, cy + Math.sin(angle + bend) * mid);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }

  // Deep entry hole.
  const hole = blob(20, 30, 9);
  tracePolygon(hole);
  ctx.fillStyle = "rgba(2,2,3,0.98)";
  ctx.fill();

  // Chipped flecks on the upper-left rim.
  ctx.fillStyle = "rgba(132,122,106,0.6)";
  for (let i = 0; i < 6; i++) {
    const angle = Math.PI * (0.7 + rand() * 0.95);
    const radius = 38 + rand() * 12;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, 1.5 + rand() * 2.8, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

function drawScorchDecal(variant: number): HTMLCanvasElement {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(0x5c07c4 + variant * 6151);
  const cx = 64;
  const cy = 64;
  ctx.clearRect(0, 0, size, size);

  // White alpha mask: flat blobs for an irregular burn, feathered by a radial falloff.
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  const lobes = 11 + variant;
  for (let i = 0; i < lobes; i++) {
    const angle = (i / lobes) * Math.PI * 2 + rand() * 0.7;
    const dist = rand() * 18;
    const radius = 10 + rand() * 18;
    ctx.globalAlpha = 0.32 + rand() * 0.42;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Soot streaks around the rim.
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  for (let i = 0; i < 9; i++) {
    const angle = rand() * Math.PI * 2;
    const inner = 24 + rand() * 12;
    const outer = 42 + rand() * 20;
    ctx.lineWidth = 1.5 + rand() * 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
    ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
    ctx.stroke();
  }

  // Fade edges so the decal never shows a hard square border.
  const fade = ctx.createRadialGradient(cx, cy, 28, cx, cy, 63);
  fade.addColorStop(0, "rgba(0,0,0,0)");
  fade.addColorStop(1, "rgba(0,0,0,1)");
  ctx.globalCompositeOperation = "destination-out";
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

/** Procedural alpha-masked decals for bullet impacts and explosion/plasma scorch marks. */
export function getImpactDecalTexture(scene: Scene, kind: ImpactDecalKind, variant = 0): Texture {
  let cache = MISC_CACHE.get(scene);
  if (!cache) {
    cache = new Map();
    MISC_CACHE.set(scene, cache);
  }
  const count = kind === "bullet" ? 4 : 3;
  const index = ((Math.floor(variant) % count) + count) % count;
  const key = `impactDecal:${kind}:${index}`;
  const existing = cache.get(key);
  if (existing) return existing;
  const canvas = kind === "bullet" ? drawBulletDecal(index) : drawScorchDecal(index);
  const texture = toTexture(scene, key, canvas, true);
  texture.hasAlpha = true;
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  cache.set(key, texture);
  return texture;
}
