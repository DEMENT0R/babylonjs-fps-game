import type { ThemeName } from "../game/types";

export type MusicMode = "off" | "menu" | "game" | "boss";
export type AmbientTheme = ThemeName | null;

interface SfxOptions {
  volume?: number;
  rate?: number;
  delay?: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

// Original D-phrygian industrial riff. Not derived from any existing soundtrack.
const BASS_RIFF = [0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 1, 0, 0, 3, 1, 0, 0, 0, 0, 0, 0, 0, 5, 0, 0, 0, 3, 0, 6, 6, 8, 6];
const KICK_PATTERN = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 1];
const SNARE_PATTERN = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1];
const CHORD_ROOTS = [0, 0, 3, 1];
const LEAD_PATTERN = [24, 27, 25, 24, 29, 27, 24, 25, 24, 27, 31, 29, 27, 25, 24, 22];
const D2 = 73.42;

const semitone = (base: number, steps: number): number => base * Math.pow(2, steps / 12);

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.02 * white) / 1.02;
    data[i] = white * 0.7 + last * 2.4;
  }
  return buffer;
}

function createDistortionCurve(amount: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

/**
 * Fully procedural WebAudio soundscape: weapon/enemy/UI SFX, looping ambience and an
 * adaptive original industrial-metal sequencer driven by combat intensity.
 */
export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private ambientBus!: GainNode;
  private distIn!: GainNode;
  private noiseBuffer: AudioBuffer | null = null;
  private unlocked = false;

  private masterVolume = 0.8;
  private musicVolume = 0.65;
  private sfxVolume = 0.85;
  private volumeDuck = 1;
  private pauseDuck = 1;

  private mode: MusicMode = "off";
  private intensity = 0;
  private paused = false;
  private step = 0;
  private nextStepTime = 0;
  private schedulerTimer: number | null = null;

  private ambientTheme: AmbientTheme = null;
  private ambientLayer: GainNode | null = null;
  private ambientSources: AudioScheduledSourceNode[] = [];

  // -------------------------------------------------------------------------
  // Lifecycle and mixing
  // -------------------------------------------------------------------------

  unlock(): void {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const Ctor = window.AudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.buildGraph(this.ctx);
      this.noiseBuffer = createNoiseBuffer(this.ctx);
      this.applyVolumes(true);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
    if (!this.unlocked) {
      this.unlocked = true;
      this.nextStepTime = 0;
      this.schedulerTimer = window.setInterval(() => this.scheduleMusic(), 28);
      if (this.ambientTheme) this.startAmbient(this.ambientTheme);
    }
  }

  setSettings(master: number, music: number, sfx: number): void {
    this.masterVolume = clamp(master, 0, 1);
    this.musicVolume = clamp(music, 0, 1);
    this.sfxVolume = clamp(sfx, 0, 1);
    this.applyVolumes();
  }

  setMusicMode(mode: MusicMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.step = 0;
    this.nextStepTime = 0;
  }

  setIntensity(value: number): void {
    this.intensity = clamp(value, 0, 1);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.pauseDuck = paused ? 0.22 : 1;
    if (this.ctx) this.nextStepTime = 0;
    this.applyVolumes();
  }

  /** Extra ducking for overlays such as the weapon wheel. */
  setDuck(duck: number): void {
    this.volumeDuck = clamp(duck, 0.2, 1);
    this.applyVolumes();
  }

  setAmbientTheme(theme: AmbientTheme): void {
    if (this.ambientTheme === theme && (theme === null || this.ambientSources.length > 0 || !this.unlocked)) {
      this.ambientTheme = theme;
      return;
    }
    this.ambientTheme = theme;
    this.stopAmbient();
    if (this.unlocked && theme && this.ctx) this.startAmbient(theme);
  }

  dispose(): void {
    if (this.schedulerTimer !== null) window.clearInterval(this.schedulerTimer);
    this.schedulerTimer = null;
    this.stopAmbient();
    if (this.ctx) void this.ctx.close().catch(() => undefined);
    this.ctx = null;
    this.unlocked = false;
  }

  private buildGraph(ctx: AudioContext): void {
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 18;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.24;
    compressor.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.connect(compressor);

    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.ambientBus = ctx.createGain();
    this.ambientBus.connect(this.master);

    // Guitar/bass distortion chain: input -> waveshaper -> lowpass -> music bus.
    this.distIn = ctx.createGain();
    this.distIn.gain.value = 0.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = createDistortionCurve(5.5);
    shaper.oversample = "2x";
    const cabinet = ctx.createBiquadFilter();
    cabinet.type = "lowpass";
    cabinet.frequency.value = 2300;
    cabinet.Q.value = 0.7;
    const cabGain = ctx.createGain();
    cabGain.gain.value = 0.62;
    this.distIn.connect(shaper);
    shaper.connect(cabinet);
    cabinet.connect(cabGain);
    cabGain.connect(this.musicBus);
  }

  private applyVolumes(immediate = false): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const set = (param: AudioParam, value: number): void => {
      if (immediate) {
        param.cancelScheduledValues(now);
        param.setValueAtTime(value, now);
      } else {
        param.setTargetAtTime(value, now, 0.035);
      }
    };
    const duck = this.volumeDuck * this.pauseDuck;
    set(this.master.gain, this.masterVolume);
    set(this.musicBus.gain, this.musicVolume * 0.9 * duck);
    set(this.sfxBus.gain, this.sfxVolume);
    set(this.ambientBus.gain, this.sfxVolume * 0.62 * duck);
  }

  // -------------------------------------------------------------------------
  // Low-level synthesis primitives
  // -------------------------------------------------------------------------

  private tone(
    when: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    duration: number,
    gain: number,
    bus: GainNode,
    lowpass?: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || gain <= 0) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, f0), when);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), when + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(gain, when + Math.min(0.01, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    if (lowpass) {
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = lowpass;
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }
    env.connect(bus);
    osc.start(when);
    osc.stop(when + duration + 0.04);
  }

  private noiseBurst(
    when: number,
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    f0: number,
    f1: number,
    q: number,
    bus: GainNode,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || gain <= 0) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(20, f0), when);
    if (f1 !== f0) filter.frequency.exponentialRampToValueAtTime(Math.max(20, f1), when + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, when);
    env.gain.linearRampToValueAtTime(gain, when + Math.min(0.008, duration * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    src.connect(filter);
    filter.connect(env);
    env.connect(bus);
    src.start(when, Math.random() * 1.5);
    src.stop(when + duration + 0.04);
  }

  private sfxTone(type: OscillatorType, f0: number, f1: number, duration: number, gain: number, at: number): void {
    this.tone(at, type, f0, f1, duration, gain, this.sfxBus);
  }

  private sfxNoise(
    at: number,
    duration: number,
    gain: number,
    filterType: BiquadFilterType,
    f0: number,
    f1: number,
    q = 1,
  ): void {
    this.noiseBurst(at, duration, gain, filterType, f0, f1, q, this.sfxBus);
  }

  private arpeggio(at: number, freqs: number[], spacing: number, gain: number, type: OscillatorType = "sine"): void {
    freqs.forEach((freq, index) => {
      this.sfxTone(type, freq, freq, spacing * 2.2, gain, at + index * spacing);
    });
  }

  // -------------------------------------------------------------------------
  // SFX bank
  // -------------------------------------------------------------------------

  playSfx(name: string, options: SfxOptions = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.unlocked || this.sfxVolume <= 0.001) return;
    const vol = (options.volume ?? 1) * 0.9;
    const rate = clamp(options.rate ?? 1, 0.5, 2);
    const t = ctx.currentTime + (options.delay ?? 0) + 0.005;
    const p = (value: number): number => value * vol;

    switch (name) {
      case "shotgun":
        this.sfxNoise(t, 0.34, p(0.95), "lowpass", 3600 * rate, 700, 0.7);
        this.sfxNoise(t, 0.12, p(0.45), "bandpass", 1400 * rate, 500, 0.8);
        this.sfxTone("sine", 150 * rate, 42, 0.3, p(0.95), t);
        this.sfxTone("square", 95, 38, 0.12, p(0.3), t);
        break;
      case "superShotgun":
        for (const offset of [0, 0.045]) {
          this.sfxNoise(t + offset, 0.5, p(0.9), "lowpass", 2800 * rate, 450, 0.7);
          this.sfxTone("sine", 125 * rate, 34, 0.46, p(1), t + offset);
        }
        this.sfxNoise(t, 0.16, p(0.5), "highpass", 2200, 1200, 0.6);
        this.sfxNoise(t + 0.28, 0.1, p(0.15), "bandpass", 1800, 900, 2);
        break;
      case "heavyCannon":
        this.sfxNoise(t, 0.1, p(0.62), "bandpass", 1900 * rate, 900, 0.7);
        this.sfxNoise(t, 0.05, p(0.35), "highpass", 3600, 2400, 0.8);
        this.sfxTone("square", 190 * rate, 62, 0.09, p(0.38), t);
        this.sfxTone("sine", 98 * rate, 46, 0.14, p(0.72), t);
        break;
      case "plasma":
        this.sfxTone("sawtooth", 1250 * rate + Math.random() * 250, 260, 0.14, p(0.24), t);
        this.sfxTone("square", 620 * rate, 210, 0.1, p(0.1), t);
        this.sfxNoise(t, 0.09, p(0.16), "highpass", 2600, 4200, 0.7);
        break;
      case "rocket":
        this.sfxNoise(t, 0.22, p(0.55), "bandpass", 420, 1300, 0.7);
        this.sfxNoise(t, 0.62, p(0.36), "bandpass", 800, 2300, 0.5);
        this.sfxTone("sine", 118 * rate, 44, 0.36, p(0.68), t);
        this.sfxTone("sawtooth", 260, 90, 0.2, p(0.22), t);
        break;
      case "salvo":
        this.playSfx("rocket", { volume: vol, rate, delay: (options.delay ?? 0) + 0.0 });
        this.playSfx("rocket", { volume: vol * 0.9, rate: rate * 0.94, delay: (options.delay ?? 0) + 0.07 });
        this.playSfx("rocket", { volume: vol * 0.9, rate: rate * 1.06, delay: (options.delay ?? 0) + 0.14 });
        break;
      case "altGrenade":
        this.sfxTone("sine", 220, 75, 0.14, p(0.55), t);
        this.sfxNoise(t, 0.12, p(0.35), "bandpass", 1200, 700, 1.5);
        break;
      case "precision":
        this.sfxNoise(t, 0.09, p(0.75), "highpass", 3200, 1800, 0.7);
        this.sfxTone("sawtooth", 1100 * rate, 105, 0.26, p(0.42), t);
        this.sfxTone("sine", 170 * rate, 40, 0.34, p(0.9), t);
        break;
      case "heatblast":
        this.sfxNoise(t, 0.65, p(0.9), "lowpass", 5200, 320, 0.9);
        this.sfxTone("sawtooth", 190, 48, 0.56, p(0.6), t);
        this.sfxTone("sine", 90, 32, 0.72, p(0.8), t);
        break;
      case "meathook":
        this.sfxTone("sawtooth", 280, 1500, 0.2, p(0.32), t);
        this.sfxNoise(t, 0.28, p(0.5), "bandpass", 1800, 3600, 2.2);
        this.sfxTone("square", 140, 320, 0.16, p(0.2), t + 0.04);
        break;
      case "explosion":
        this.sfxNoise(t, 0.95, p(1), "lowpass", 1800 * rate, 110, 0.7);
        this.sfxNoise(t + 0.01, 0.14, p(0.5), "highpass", 2400, 1200, 0.6);
        this.sfxTone("sine", 86 * rate, 27, 0.85, p(1), t);
        this.sfxTone("sawtooth", 160, 44, 0.35, p(0.3), t);
        break;
      case "hit":
        this.sfxTone("square", 1150 * rate, 900, 0.045, p(0.2), t);
        break;
      case "hitWeak":
        this.sfxTone("triangle", 1500 * rate, 1250, 0.055, p(0.28), t);
        this.sfxTone("square", 2100 * rate, 1700, 0.035, p(0.16), t + 0.025);
        break;
      case "kill":
        this.sfxTone("sine", 190, 70, 0.16, p(0.5), t);
        this.sfxNoise(t, 0.16, p(0.32), "lowpass", 1300, 400, 1);
        this.sfxTone("triangle", 880, 1320, 0.12, p(0.16), t + 0.03);
        break;
      case "glory":
        this.sfxNoise(t, 0.55, p(0.95), "lowpass", 1100, 180, 1.2);
        this.sfxNoise(t + 0.06, 0.2, p(0.55), "bandpass", 380, 140, 2.5);
        this.sfxTone("sawtooth", 180, 36, 0.5, p(0.65), t);
        this.sfxTone("sine", 72, 26, 0.7, p(0.9), t + 0.03);
        this.sfxNoise(t + 0.2, 0.25, p(0.28), "highpass", 2600, 900, 0.8);
        break;
      case "chainsaw":
        this.sfxTone("sawtooth", 82, 170, 0.12, p(0.55), t);
        this.sfxTone("sawtooth", 170, 104, 0.45, p(0.5), t + 0.12);
        this.sfxTone("square", 46, 72, 0.6, p(0.36), t);
        this.sfxNoise(t, 0.64, p(0.5), "bandpass", 900, 1900, 1.8);
        this.sfxNoise(t + 0.3, 0.3, p(0.45), "lowpass", 800, 220, 1.2);
        this.sfxTone("sine", 95, 34, 0.4, p(0.7), t + 0.3);
        break;
      case "flame":
        this.sfxNoise(t, 0.8, p(0.75), "bandpass", 360, 980, 0.55);
        this.sfxNoise(t, 0.5, p(0.32), "lowpass", 240, 520, 0.8);
        this.sfxTone("sawtooth", 70, 48, 0.55, p(0.25), t);
        break;
      case "fireball":
        this.sfxNoise(t, 0.4, p(0.55), "bandpass", 760, 200, 0.8);
        this.sfxTone("sawtooth", 330 * rate, 85, 0.36, p(0.36), t);
        break;
      case "charge":
        this.sfxNoise(t, 0.56, p(0.7), "bandpass", 230, 980, 0.7);
        this.sfxTone("sawtooth", 95 * rate, 55, 0.52, p(0.55), t);
        this.sfxTone("square", 140, 72, 0.44, p(0.25), t + 0.06);
        break;
      case "demonGrowl":
        this.sfxTone("sawtooth", 105 * rate, 52 * rate, 0.38, p(0.4), t);
        this.sfxTone("square", 64 * rate, 38 * rate, 0.32, p(0.24), t + 0.03);
        this.sfxNoise(t, 0.3, p(0.25), "lowpass", 420, 180, 1.4);
        break;
      case "bossRoar":
        this.sfxTone("sawtooth", 72 * rate, 30, 1.9, p(0.85), t);
        this.sfxTone("square", 102 * rate, 42, 1.6, p(0.5), t + 0.05);
        this.sfxTone("sine", 48, 22, 2.1, p(0.95), t);
        this.sfxNoise(t, 1.8, p(0.7), "lowpass", 720, 140, 1.2);
        this.sfxNoise(t + 0.15, 1.2, p(0.3), "bandpass", 300, 110, 2);
        break;
      case "slam":
        this.sfxNoise(t, 0.72, p(0.95), "lowpass", 900, 100, 0.8);
        this.sfxTone("sine", 92, 24, 0.8, p(1), t);
        this.sfxTone("sawtooth", 120, 36, 0.36, p(0.35), t);
        break;
      case "spawnPortal":
        this.sfxTone("sine", 70, 310, 0.5, p(0.35), t);
        this.sfxTone("sawtooth", 140, 480, 0.42, p(0.14), t + 0.05);
        this.sfxNoise(t, 0.56, p(0.36), "bandpass", 260, 1500, 1.6);
        break;
      case "goreNestHit":
        this.sfxNoise(t, 0.14, p(0.5), "lowpass", 760, 280, 2.2);
        this.sfxTone("sine", 105, 62, 0.14, p(0.42), t);
        this.sfxTone("triangle", 520, 320, 0.06, p(0.16), t);
        break;
      case "goreNestBreak":
        this.sfxNoise(t, 0.95, p(0.95), "lowpass", 1400, 150, 1.1);
        this.sfxNoise(t + 0.05, 0.5, p(0.5), "bandpass", 480, 120, 2.4);
        this.sfxTone("sine", 74, 24, 0.9, p(0.95), t);
        this.sfxTone("sawtooth", 160, 40, 0.5, p(0.4), t + 0.03);
        break;
      case "jump":
        this.sfxTone("sine", 210 * rate, 430 * rate, 0.14, p(0.16), t);
        this.sfxNoise(t, 0.08, p(0.12), "bandpass", 700, 1300, 1.2);
        break;
      case "doubleJump":
        this.sfxTone("sine", 330 * rate, 660 * rate, 0.16, p(0.18), t);
        this.sfxNoise(t, 0.16, p(0.22), "bandpass", 900, 2400, 1.2);
        break;
      case "dash":
        this.sfxNoise(t, 0.24, p(0.6), "bandpass", 260, 2300, 0.9);
        this.sfxTone("sawtooth", 180 * rate, 420 * rate, 0.2, p(0.26), t);
        this.sfxTone("sine", 90, 46, 0.22, p(0.4), t);
        break;
      case "land":
        this.sfxTone("sine", 130, 55, 0.12, p(0.4), t);
        this.sfxNoise(t, 0.1, p(0.25), "lowpass", 500, 180, 1);
        break;
      case "hurt":
        this.sfxTone("sawtooth", 230 * rate, 68, 0.28, p(0.55), t);
        this.sfxNoise(t, 0.2, p(0.42), "lowpass", 660, 190, 1.2);
        this.sfxTone("sine", 70, 34, 0.24, p(0.6), t);
        break;
      case "armorHit":
        this.sfxTone("triangle", 980 * rate, 380, 0.12, p(0.3), t);
        this.sfxNoise(t, 0.08, p(0.22), "highpass", 2600, 4200, 0.7);
        break;
      case "death":
        this.sfxTone("sawtooth", 170 * rate, 28, 1.25, p(0.7), t);
        this.sfxTone("sine", 64, 22, 1.4, p(0.9), t + 0.05);
        this.sfxNoise(t, 1.2, p(0.5), "lowpass", 900, 120, 1);
        break;
      case "pickupHealth":
        this.arpeggio(t, [520, 700, 880], 0.055, p(0.28), "sine");
        break;
      case "pickupArmor":
        this.arpeggio(t, [620, 820, 1180], 0.05, p(0.26), "triangle");
        break;
      case "pickupAmmo":
        this.arpeggio(t, [260, 380, 520], 0.045, p(0.24), "square");
        this.sfxNoise(t, 0.08, p(0.2), "bandpass", 1500, 900, 1.5);
        break;
      case "pickupFuel":
        this.sfxTone("sawtooth", 150, 560, 0.22, p(0.32), t);
        this.arpeggio(t + 0.12, [440, 660], 0.06, p(0.22), "sine");
        break;
      case "pickupToken":
        this.arpeggio(t, [660, 880, 1320, 1760], 0.06, p(0.3), "triangle");
        this.sfxTone("sine", 1320, 1980, 0.35, p(0.22), t + 0.24);
        break;
      case "uiClick":
        this.sfxTone("square", 520 * rate, 300, 0.055, p(0.16), t);
        this.sfxNoise(t, 0.04, p(0.1), "highpass", 2800, 2200, 0.8);
        break;
      case "uiHover":
        this.sfxTone("sine", 720 * rate, 760 * rate, 0.035, p(0.07), t);
        break;
      case "deny":
        this.sfxTone("square", 170, 110, 0.18, p(0.22), t);
        this.sfxTone("square", 130, 90, 0.18, p(0.16), t + 0.1);
        break;
      case "weaponSwitch":
        this.sfxNoise(t, 0.09, p(0.38), "bandpass", 1700, 900, 1.8);
        this.sfxTone("square", 220, 160, 0.06, p(0.14), t + 0.02);
        break;
      case "empty":
        this.sfxTone("square", 150, 132, 0.035, p(0.16), t);
        this.sfxTone("square", 190, 170, 0.03, p(0.1), t + 0.05);
        break;
      case "arenaClear":
        this.sfxTone("sine", 72, 38, 0.9, p(0.85), t);
        this.sfxNoise(t, 0.8, p(0.35), "lowpass", 2400, 300, 0.8);
        this.arpeggio(t + 0.12, [220, 277.18, 329.63, 440, 554.37], 0.11, p(0.26), "triangle");
        break;
      case "missionStart":
        this.sfxTone("sine", 64, 32, 1.1, p(0.9), t);
        this.sfxNoise(t, 0.8, p(0.3), "lowpass", 620, 160, 0.9);
        this.arpeggio(t + 0.3, [146.83, 174.61, 220, 293.66], 0.16, p(0.24), "sawtooth");
        break;
      case "bossDie":
        this.sfxTone("sawtooth", 96, 20, 2.4, p(0.95), t);
        this.sfxNoise(t, 2.2, p(0.95), "lowpass", 1600, 80, 1);
        this.sfxTone("sine", 56, 18, 2.5, p(1), t + 0.06);
        this.arpeggio(t + 0.9, [146.83, 220, 293.66, 440, 587.33], 0.2, p(0.34), "triangle");
        break;
      case "npcBeep":
        this.arpeggio(t, [880, 1320, 990, 1480], 0.055, p(0.18), "sine");
        break;
      default:
        this.sfxTone("sine", 440, 300, 0.08, p(0.18), t);
    }
  }

  // -------------------------------------------------------------------------
  // Ambient bed
  // -------------------------------------------------------------------------

  private stopAmbient(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const layer = this.ambientLayer;
    const sources = this.ambientSources;
    this.ambientLayer = null;
    this.ambientSources = [];
    if (layer) {
      const now = ctx.currentTime;
      layer.gain.cancelScheduledValues(now);
      layer.gain.setTargetAtTime(0.0001, now, 0.12);
    }
    window.setTimeout(() => {
      for (const source of sources) {
        try {
          source.stop();
        } catch {
          // Source may already be stopped.
        }
        source.disconnect();
      }
      layer?.disconnect();
    }, 450);
  }

  private startAmbient(theme: ThemeName): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const layer = ctx.createGain();
    layer.gain.value = 0.0001;
    layer.connect(this.ambientBus);
    layer.gain.setTargetAtTime(1, ctx.currentTime, 0.4);
    this.ambientLayer = layer;
    const sources: AudioScheduledSourceNode[] = [];
    const now = ctx.currentTime;

    const loopNoise = (
      filterType: BiquadFilterType,
      freq: number,
      gain: number,
      lfoRate: number,
      lfoDepth: number,
    ): void => {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer!;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = freq;
      filter.Q.value = 0.8;
      const env = ctx.createGain();
      env.gain.value = gain;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = lfoRate;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = lfoDepth;
      lfo.connect(lfoGain);
      lfoGain.connect(env.gain);
      src.connect(filter);
      filter.connect(env);
      env.connect(layer);
      src.start(now);
      lfo.start(now);
      sources.push(src, lfo);
    };

    const drone = (type: OscillatorType, freq: number, gain: number, detune = 0): void => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const env = ctx.createGain();
      env.gain.value = gain;
      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 180;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.06 + Math.random() * 0.05;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = gain * 0.35;
      lfo.connect(lfoGain);
      lfoGain.connect(env.gain);
      osc.connect(filter);
      filter.connect(env);
      env.connect(layer);
      osc.start(now);
      lfo.start(now);
      sources.push(osc, lfo);
    };

    if (theme === "foundry") {
      drone("sawtooth", 55, 0.07);
      drone("sine", 82.5, 0.055, 8);
      loopNoise("lowpass", 190, 0.16, 0.11, 0.07);
      loopNoise("bandpass", 760, 0.028, 0.19, 0.018);
    } else if (theme === "hell") {
      drone("sawtooth", 43.65, 0.08);
      drone("sine", 65.4, 0.06, -10);
      drone("triangle", 87.3, 0.025, 14);
      loopNoise("lowpass", 240, 0.18, 0.08, 0.09);
      loopNoise("bandpass", 520, 0.04, 0.27, 0.03);
    } else {
      drone("sawtooth", 36.7, 0.085);
      drone("sine", 55, 0.06, 6);
      drone("triangle", 73.4, 0.03, -12);
      loopNoise("lowpass", 160, 0.17, 0.07, 0.08);
      loopNoise("bandpass", 1150, 0.025, 0.15, 0.02);
    }
    this.ambientSources = sources;
  }

  // -------------------------------------------------------------------------
  // Adaptive music sequencer
  // -------------------------------------------------------------------------

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.unlocked || this.mode === "off" || this.paused) {
      this.nextStepTime = ctx.currentTime + 0.08;
      return;
    }
    const now = ctx.currentTime;
    if (this.nextStepTime === 0 || this.nextStepTime < now - 0.5) {
      this.nextStepTime = now + 0.08;
    }
    const stepDur = this.mode === "menu" ? 0.16 : this.mode === "boss" ? 0.094 : 0.1;
    let guard = 0;
    while (this.nextStepTime < now + 0.2 && guard < 12) {
      this.scheduleStep(this.step, this.nextStepTime, stepDur);
      this.step = (this.step + 1) % 32;
      this.nextStepTime += stepDur;
      guard++;
    }
  }

  private scheduleStep(step: number, t: number, stepDur: number): void {
    if (!this.ctx) return;
    if (this.mode === "menu") {
      this.scheduleMenuStep(step, t, stepDur);
      return;
    }
    const boss = this.mode === "boss";
    const intensity = boss ? Math.max(0.88, this.intensity) : this.intensity;
    const music = this.musicBus;

    // Drums
    if (intensity > 0.1) {
      const kickGain = 0.78 * (0.5 + 0.5 * intensity);
      if (KICK_PATTERN[step] || (boss && (step === 27 || step === 15))) this.kick(t, kickGain);
      if (step === 0 && intensity > 0.5) this.sfxNoise(t, 0.26, 0.36 * intensity, "highpass", 5200, 3800, 0.6);
    }
    if (intensity > 0.42 && SNARE_PATTERN[step]) this.snare(t, 0.48 * intensity + (boss ? 0.08 : 0));
    if (intensity > 0.3 && step % 2 === 1) this.hat(t, 0.14 * (0.4 + 0.6 * intensity));

    // Bass chug
    const bassSemi = BASS_RIFF[step];
    const bassGain = (boss ? 0.2 : 0.17) * (0.55 + 0.45 * intensity);
    if (bassSemi >= 0) {
      this.guitar(t, semitone(D2, bassSemi), stepDur * 0.82, bassGain, "sawtooth");
      this.tone(t, "square", semitone(D2 * 0.5, bassSemi), semitone(D2 * 0.5, bassSemi), stepDur * 0.7, bassGain * 0.6, this.distIn);
    }

    // Power chords on bar accents
    if (step % 8 === 0) {
      const root = semitone(146.83, CHORD_ROOTS[(step / 8) % CHORD_ROOTS.length]);
      const chordGain = (boss ? 0.105 : 0.085) * (0.32 + 0.68 * intensity);
      this.guitar(t, root, stepDur * 6.2, chordGain, "sawtooth");
      this.guitar(t, root * Math.pow(2, 7 / 12), stepDur * 6.2, chordGain * 0.8, "sawtooth");
      this.guitar(t, root * 2, stepDur * 6.2, chordGain * 0.55, "square");
    }

    // Lead arpeggio fades in during heavy combat.
    if (intensity > 0.46 && step % 2 === 0) {
      const leadIndex = (step / 2) % LEAD_PATTERN.length;
      const freq = semitone(D2, LEAD_PATTERN[leadIndex]);
      const leadGain = (boss ? 0.085 : 0.06) * Math.min(1, (intensity - 0.3) / 0.6);
      this.lead(t, freq, stepDur * 1.6, leadGain, "square");
      this.lead(t + stepDur * 1.5, freq, stepDur * 1.4, leadGain * 0.32, "square");
    }

    // Boss extra low choir hits reinforce phase weight.
    if (boss && step % 16 === 0) {
      this.tone(t, "sawtooth", 73.42, 73.3, stepDur * 12, 0.1, music, 420);
      this.tone(t, "sine", 36.71, 36.7, stepDur * 14, 0.2, music);
    }
  }

  private scheduleMenuStep(step: number, t: number, stepDur: number): void {
    const music = this.musicBus;
    if (step % 16 === 0) {
      const chords = [
        [146.83, 174.61, 220.0],
        [116.54, 146.83, 174.61],
      ];
      const chord = chords[(step / 16) % chords.length];
      const dur = stepDur * 16;
      const padGain = 0.0001;
      const gain = this.ctx!.createGain();
      gain.gain.setValueAtTime(padGain, t);
      gain.gain.linearRampToValueAtTime(0.05, t + 0.7);
      gain.gain.setValueAtTime(0.05, t + dur - 0.7);
      gain.gain.linearRampToValueAtTime(0.0001, t + dur + 0.5);
      const filter = this.ctx!.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 620;
      filter.Q.value = 1.4;
      for (const freq of chord) {
        for (const detune of [-7, 7]) {
          const osc = this.ctx!.createOscillator();
          osc.type = "sawtooth";
          osc.frequency.value = freq;
          osc.detune.value = detune;
          osc.connect(filter);
          osc.start(t);
          osc.stop(t + dur + 0.6);
        }
      }
      filter.connect(gain);
      gain.connect(music);
      this.tone(t, "sine", chord[0] / 2, chord[0] / 2, dur, 0.12, music);
    }
    if (step % 4 === 0) {
      const notes = [293.66, 349.23, 440, 523.25, 440, 349.23, 311.13, 293.66];
      const freq = notes[(step / 4) % notes.length];
      this.tone(t, "triangle", freq, freq * 0.995, 0.9, 0.045, music, 1800);
      this.tone(t + stepDur * 1.5, "triangle", freq, freq * 0.995, 0.7, 0.016, music, 1500);
    }
    if (step === 0) {
      this.tone(t, "sine", 55, 36, stepDur * 30, 0.12, music);
    }
  }

  private kick(t: number, gain: number): void {
    this.tone(t, "sine", 138, 41, 0.2, gain, this.musicBus);
    this.noiseBurst(t, 0.025, gain * 0.24, "highpass", 3000, 2000, 0.7, this.musicBus);
  }

  private snare(t: number, gain: number): void {
    this.noiseBurst(t, 0.16, gain, "bandpass", 1900, 1200, 0.8, this.musicBus);
    this.tone(t, "triangle", 205, 115, 0.11, gain * 0.55, this.musicBus);
  }

  private hat(t: number, gain: number): void {
    this.noiseBurst(t, 0.045, gain, "highpass", 7200, 6800, 0.8, this.musicBus);
  }

  private guitar(t: number, freq: number, duration: number, gain: number, type: OscillatorType): void {
    this.tone(t, type, freq, freq, duration, gain, this.distIn);
  }

  private lead(t: number, freq: number, duration: number, gain: number, type: OscillatorType): void {
    this.tone(t, type, freq, freq, duration, gain, this.musicBus, 2600);
  }
}
