import type { Game } from "../core/Game";
import type { GameSettings } from "../core/Settings";
import { RATING_ORDER } from "../core/SaveData";
import { CONTENT } from "../game/content";
import { nextUpgradeCost, upgradeLevel } from "../game/loadout";
import type { ArenaDef, ArenaRating, EnemyId, MissionDef, QuestDef, UpgradeId, WeaponDef, WeaponId } from "../game/types";
import { CHANGELOG_RELEASES, CREDITS, type ChangeKind } from "./about";
import { shouldUseTouchControls, TouchControls } from "./TouchControls";

type OverlayName = "none" | "menu" | "paused" | "dead" | "cleared" | "victory";
type PanelName = "settings" | "arsenal" | "codex" | "skins" | "controls" | "changelog" | "credits" | "confirm" | "master";
type SettingsTab = "game" | "video" | "audio" | "controls" | "touch";
type CodexTab = "enemies" | "weapons" | "world";
type UiDirection = "up" | "down" | "left" | "right";

interface UiGamepadState {
  a: boolean;
  b: boolean;
  start: boolean;
  lb: boolean;
  rb: boolean;
  dir: UiDirection | null;
}

const EMPTY_UI_GAMEPAD: UiGamepadState = {
  a: false,
  b: false,
  start: false,
  lb: false,
  rb: false,
  dir: null,
};

interface SubtitleEntry {
  speaker: string;
  text: string;
  remaining: number;
}

const PANEL_TITLES: Record<Exclude<PanelName, "confirm">, string> = {
  settings: "НАСТРОЙКИ",
  arsenal: "ПРЕТОРСКИЙ АРСЕНАЛ",
  codex: "КОДЕКС",
  skins: "ТЕМЫ И СКИНЫ",
  controls: "УПРАВЛЕНИЕ",
  changelog: "ЧЕНДЖЛОГ",
  credits: "СОЗДАТЕЛИ",
  master: "МАСТЕР-УРОВНИ",
};

const CHANGE_LABELS: Record<ChangeKind, string> = {
  feat: "НОВОЕ",
  fix: "ИСПРАВЛЕНО",
  content: "КОНТЕНТ",
  docs: "ДОКУМЕНТЫ",
};

const RATING_COLORS: Record<ArenaRating, string> = {
  S: "#ffcf4d",
  A: "#6ee76e",
  B: "#5ea8ff",
  C: "#9aa5ac",
};

const CODEX_TABS: { id: CodexTab; label: string }[] = [
  { id: "enemies", label: "ДЕМОНЫ" },
  { id: "weapons", label: "ОРУЖИЕ" },
  { id: "world", label: "МИР И МЕХАНИКИ" },
];

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: "game", label: "ИГРА" },
  { id: "video", label: "ВИДЕО" },
  { id: "audio", label: "ЗВУК" },
  { id: "controls", label: "УПРАВЛЕНИЕ" },
  { id: "touch", label: "ТАЧ" },
];

const WORLD_CODEX: { title: string; text: string }[] = [
  {
    title: "Палач и Преторский костюм",
    text: "Вы — последний рубеж Земли. Костюм поглощает часть урона бронёй, а улучшения в Преторском арсенале увеличивают здоровье, броню, боезапас, урон и перезарядку способностей.",
  },
  {
    title: "Glory Kill / контекстное действие",
    text: "Доведите демона до низкого здоровья, чтобы он оглушился и подсветился синим. Подойдите вплотную и нажмите E (R3 на геймпаде, GLORY на тачскрине): мгновенное добивание даёт неуязвимость на время добивания, аптечки и ползаряда Кровавого удара. E также открывает терминал ВЕГА и добивает демона слабым ударом, если цели для Glory Kill нет.",
  },
  {
    title: "Кровавый удар",
    text: "Каждые два Glory Kill дают один заряд (индикатор из двух делений). Когда заряды готовы, нажмите E / R3 / УДАР вне цели добивания: круговая ударная волна 360° взрывается вокруг вас. Внутренний круг тяжело ранит, убивает, разрушает слабые точки и роняет аптечки; внешний круг наносит меньший урон, добивает лёгких демонов и сбивает атаку, но аптечки не роняет. Заряд расходуется только при попадании по демону или Горнилу; в пустоту E / R3 / УДАР делает слабый удар рукой и не тратит заряд. Бензопила Кровавый удар не заряжает.",
  },
  {
    title: "Бензопила",
    text: "Мгновенно убивает демона перед вами и выбрасывает боеприпасы. Имп и зомби стоят 1 топливо, тяжёлые демоны (Какодемон, Рыцарь Ада, Манкубус) — 3. Боссов бензопилой не убить. Если топливо полностью опустело, первая единица автоматически восстанавливается примерно за 20 секунд; канистры пополняют запас быстрее.",
  },
  {
    title: "Огнемёт",
    text: "Поджигает демонов в конусе перед вами. Горящие враги роняют осколки брони при каждом тике горения и при гибели. Идеально сочетается с дробовиком и плазмой.",
  },
  {
    title: "Слабые точки и разрушаемые части",
    text: "Голова, глаз Какодемона и орудия Манкубуса подсвечиваются при попадании. Точный выстрел Тяжёлой пушки (ПКМ / LT) или Кровавый удар разрушают орудия Манкубуса — после этого он лишается стрельбы. Мясной крюк Супердробовика только подтягивает вас к цели и не наносит урона.",
  },
  {
    title: "Мобильность",
    text: "Два заряда рывка (Shift / B) без кадров неуязвимости, двойной прыжок и автоматический мантл на низкие уступы. Рывок в сторону помогает уклониться от тарана Рыцаря Ада и Тирана.",
  },
  {
    title: "Колесо оружия",
    text: "Удерживайте Q / RB или кнопку КОЛЕСО: время замедляется, ведите мышь, стик или палец в сторону нужного ствола и отпустите для выбора. Короткое нажатие Q / RB без выбора переключает на предыдущее оружие. Цифры 1–5 и колесо мыши переключают оружие сразу.",
  },
];

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}`;
}

function makeBloodOverlayImage(): string {
  let seed = 0x51a7c3;
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const width = 1600;
  const height = 900;
  const parts: string[] = [];
  for (let i = 0; i < 20; i++) {
    const side = i % 4;
    const depth = Math.pow(rand(), 2) * 185;
    let x = 0;
    let y = 0;
    if (side === 0) {
      x = depth - 24;
      y = rand() * height;
    } else if (side === 1) {
      x = width - depth + 24;
      y = rand() * height;
    } else if (side === 2) {
      x = rand() * width;
      y = depth - 24;
    } else {
      x = rand() * width;
      y = height - depth + 24;
    }
    const radius = 7 + rand() * 27;
    const red = Math.round(108 + rand() * 44);
    const green = Math.round(3 + rand() * 10);
    const blue = Math.round(3 + rand() * 8);
    const fill = `rgb(${red},${green},${blue})`;
    // Irregular splat: a handful of overlapping small lobes plus tiny satellites.
    const lobes = 4 + Math.floor(rand() * 4);
    for (let l = 0; l < lobes; l++) {
      const ang = rand() * Math.PI * 2;
      const dist = rand() * radius * 1.25;
      const rx = radius * (0.45 + rand() * 0.7);
      const ry = rx * (0.55 + rand() * 0.65);
      parts.push(
        `<ellipse cx="${(x + Math.cos(ang) * dist).toFixed(0)}" cy="${(y + Math.sin(ang) * dist).toFixed(0)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${fill}" opacity="${(0.52 + rand() * 0.34).toFixed(2)}"/>`,
      );
    }
    const drips = 2 + Math.floor(rand() * 3);
    for (let d = 0; d < drips; d++) {
      const dx = x + (rand() - 0.5) * radius * 3.1;
      const dy = y + (rand() - 0.5) * radius * 2.7;
      const dr = 1.4 + rand() * 4.2;
      parts.push(
        `<ellipse cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" rx="${dr.toFixed(1)}" ry="${(dr * (1.2 + rand() * 1.8)).toFixed(1)}" fill="${fill}" opacity="${(0.4 + rand() * 0.32).toFixed(2)}"/>`,
      );
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none">${parts.join("")}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

function formatSetting(key: keyof GameSettings, value: number): string {
  if (key === "sensitivity") return `${value.toFixed(2)}×`;
  if (key === "fov") return `${Math.round(value)}°`;
  if (key === "renderScale") return `${Math.round(value * 100)}%`;
  if (key === "crosshairSize") return `${value.toFixed(2)}×`;
  return `${Math.round(value * 100)}%`;
}

function rangeRow(
  key: keyof GameSettings,
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  hint = "",
): string {
  return `
    <label class="setting-row">
      <span class="setting-row__text"><span>${esc(label)}</span>${hint ? `<small>${esc(hint)}</small>` : ""}</span>
      <input type="range" data-setting="${key}" min="${min}" max="${max}" step="${step}" value="${value}" />
      <output data-output="${key}">${formatSetting(key, value)}</output>
    </label>`;
}

function toggleRow(key: keyof GameSettings, label: string, hint: string, value: boolean): string {
  return `
    <label class="setting-row setting-row--toggle">
      <span class="setting-row__text"><span>${esc(label)}</span><small>${esc(hint)}</small></span>
      <input type="checkbox" data-setting="${key}" ${value ? "checked" : ""} />
      <span class="toggle-pill" aria-hidden="true"></span>
    </label>`;
}

function selectRow(
  key: keyof GameSettings,
  label: string,
  hint: string,
  value: string,
  options: { value: string; label: string }[],
): string {
  return `
    <label class="setting-row setting-row--select">
      <span class="setting-row__text"><span>${esc(label)}</span><small>${esc(hint)}</small></span>
      <select data-setting="${key}">
        ${options.map((opt) => `<option value="${opt.value}" ${opt.value === value ? "selected" : ""}>${esc(opt.label)}</option>`).join("")}
      </select>
    </label>`;
}

/**
 * All DOM UI outside the WebGL canvas: HUD, main menu, pause/death/complete/victory
 * overlays, settings/arsenal/codex/controls panels, weapon wheel and touch controls.
 */
export class UI {
  private readonly root: HTMLDivElement;
  private readonly touch: TouchControls;

  private lastOverlay: OverlayName = "none";
  private panel: PanelName | null = null;
  private settingsTab: SettingsTab = "game";
  private codexTab: CodexTab = "enemies";
  private codexSelected: Record<CodexTab, string> = {
    enemies: "imp",
    weapons: "shotgun",
    world: "",
  };
  private hudVisible = false;
  private touchActive = false;
  private touchPaused = false;

  // Gamepad-driven DOM navigation for menus, settings and panels.
  private gpPrev: UiGamepadState = { ...EMPTY_UI_GAMEPAD };
  private gpDirActive: UiDirection | null = null;
  private gpNextRepeat = 0;
  private gpFocus: HTMLElement | null = null;
  private gpRaf = 0;

  private currentMission: MissionDef | null = null;
  private currentArena: ArenaDef | null = null;
  private currentQuest: QuestDef | null = null;

  private briefingUntil = 0;
  private subtitleQueue: SubtitleEntry[] = [];
  private subtitleCurrent: SubtitleEntry | null = null;

  private hitmarkerTimer: number | null = null;
  private bloodTimer: number | null = null;
  private readonly cachedText = new WeakMap<HTMLElement, string>();
  private lastDashKey = "";
  private lastSawKey = "";
  private lastFlameKey = "";
  private lastPunchKey = "";
  private lastPrompt = "";
  private lastComboKey = "";
  private lastBossKey = "";
  private lastWeaponHud = "";
  private weaponChipEls = new Map<WeaponId, HTMLButtonElement>();
  private wheelSignature = "";
  private wheelItemEls = new Map<WeaponId, HTMLElement>();
  private wheelVisible = false;
  private wheelSelected: WeaponId = "shotgun";
  private wheelHeader: HTMLElement | null = null;
  private wheelCenterName: HTMLElement | null = null;
  private wheelCenterDesc: HTMLElement | null = null;
  private wheelCenterAlt: HTMLElement | null = null;
  private lastFpsText = "";
  private lastTokens = "";

  // Cached HUD nodes.
  private readonly hud: HTMLElement;
  private readonly hudMission: HTMLElement;
  private readonly hudArena: HTMLElement;
  private readonly hudObjectiveTitle: HTMLElement;
  private readonly hudObjectiveDetail: HTMLElement;
  private readonly hudHealth: HTMLElement;
  private readonly hudArmor: HTMLElement;
  private readonly hudHealthFill: HTMLElement;
  private readonly hudArmorFill: HTMLElement;
  private readonly hudLowHealth: HTMLElement;
  private readonly hudDamage: HTMLElement;
  private readonly hudBlood: HTMLElement;
  private readonly hudTokens: HTMLElement;
  private readonly hudFps: HTMLElement;
  private readonly hudScore: HTMLElement;
  private readonly hudWeaponName: HTMLElement;
  private readonly hudAmmo: HTMLElement;
  private readonly hudAmmoMax: HTMLElement;
  private readonly hudAmmoType: HTMLElement;
  private readonly hudAlt: HTMLElement;
  private readonly hudAltName: HTMLElement;
  private readonly hudAltCd: HTMLElement;
  private readonly hudWeaponChips: HTMLElement;
  private readonly hudDashPips: HTMLElement;
  private readonly hudSawPips: HTMLElement;
  private readonly hudFlameFill: HTMLElement;
  private readonly hudPrompt: HTMLElement;
  private readonly hudCombo: HTMLElement;
  private readonly hudComboCount: HTMLElement;
  private readonly hudComboTimer: HTMLElement;
  private readonly hudSubtitle: HTMLElement;
  private readonly hudSubtitleSpeaker: HTMLElement;
  private readonly hudSubtitleText: HTMLElement;
  private readonly hudFeed: HTMLElement;
  private readonly hudToasts: HTMLElement;
  private readonly hudBriefing: HTMLElement;
  private readonly hudBoss: HTMLElement;
  private readonly bossName: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly damageDirs: HTMLElement;
  private readonly hudHitmarker: HTMLElement;
  private readonly hudPointerHint: HTMLElement;
  private readonly hudCrosshair: HTMLElement;
  private readonly wheelRoot: HTMLElement;
  private readonly wheelRing: HTMLElement;
  private readonly overlays: HTMLElement[];
  private readonly screenMenu: HTMLElement;
  private readonly screenPause: HTMLElement;
  private readonly screenDeath: HTMLElement;
  private readonly screenCleared: HTMLElement;
  private readonly screenVictory: HTMLElement;
  private readonly panelLayer: HTMLElement;
  private readonly panelShell: HTMLElement;
  private readonly menuContinue: HTMLButtonElement;
  private readonly menuProgress: HTMLElement;
  private readonly menuSkin: HTMLElement;

  constructor(private readonly game: Game) {
    const host = document.querySelector<HTMLElement>("#app") ?? document.body;
    this.root = document.createElement("div");
    this.root.id = "ui-layer";
    host.appendChild(this.root);
    this.root.innerHTML = this.buildShell();
    this.hud = this.el("hud");
    this.hudMission = this.el("hud-mission");
    this.hudArena = this.el("hud-arena");
    this.hudObjectiveTitle = this.el("hud-objective-title");
    this.hudObjectiveDetail = this.el("hud-objective-detail");
    this.hudHealth = this.el("hud-health");
    this.hudArmor = this.el("hud-armor");
    this.hudHealthFill = this.el("hud-health-fill");
    this.hudArmorFill = this.el("hud-armor-fill");
    this.hudLowHealth = this.el("hud-low-health");
    this.hudDamage = this.el("hud-damage");
    this.hudBlood = this.el("hud-blood");
    this.hudBlood.style.backgroundImage = makeBloodOverlayImage();
    this.hudTokens = this.el("hud-tokens");
    this.hudFps = this.el("hud-fps");
    this.hudScore = this.el("hud-score");
    this.hudWeaponName = this.el("hud-weapon-name");
    this.hudAmmo = this.el("hud-ammo");
    this.hudAmmoMax = this.el("hud-ammo-max");
    this.hudAmmoType = this.el("hud-ammo-type");
    this.hudAlt = this.el("hud-alt");
    this.hudAltName = this.el("hud-alt-name");
    this.hudAltCd = this.el("hud-alt-cd");
    this.hudWeaponChips = this.el("hud-weapon-chips");
    this.hudDashPips = this.el("hud-dash-pips");
    this.hudSawPips = this.el("hud-saw-pips");
    this.hudFlameFill = this.el("hud-flame-fill");
    this.hudPrompt = this.el("hud-prompt");
    this.hudCombo = this.el("hud-combo");
    this.hudComboCount = this.el("hud-combo-count");
    this.hudComboTimer = this.el("hud-combo-timer");
    this.hudSubtitle = this.el("hud-subtitle");
    this.hudSubtitleSpeaker = this.el("hud-subtitle-speaker");
    this.hudSubtitleText = this.el("hud-subtitle-text");
    this.hudFeed = this.el("hud-feed");
    this.hudToasts = this.el("hud-toasts");
    this.hudBriefing = this.el("hud-briefing");
    this.hudBoss = this.el("hud-boss");
    this.bossName = this.el("boss-name");
    this.bossFill = this.el("boss-fill");
    this.damageDirs = this.el("damage-dirs");
    this.hudHitmarker = this.el("hud-hitmarker");
    this.hudPointerHint = this.el("hud-pointer-hint");
    this.hudCrosshair = this.el("hud-crosshair");
    this.wheelRoot = this.el("weapon-wheel");
    this.wheelRing = this.el("wheel-ring");
    this.overlays = [...this.root.querySelectorAll<HTMLElement>(".overlay")];
    this.screenMenu = this.el("screen-menu");
    this.screenPause = this.el("screen-pause");
    this.screenDeath = this.el("screen-death");
    this.screenCleared = this.el("screen-cleared");
    this.screenVictory = this.el("screen-victory");
    this.panelLayer = this.el("panel-layer");
    this.panelShell = this.el("panel-shell");
    this.menuContinue = this.el<HTMLButtonElement>("menu-continue");
    this.menuProgress = this.el("menu-progress");
    this.menuSkin = this.el("menu-skin");

    this.buildWeaponChips();
    this.buildPips();
    this.bindStaticEvents();
    this.bindPanelDelegates();
    this.subscribeEvents();

    const touchHost = this.el("touch-host");
    this.touch = new TouchControls(touchHost, this.game.input, () => this.game.pause());
    this.touchActive = shouldUseTouchControls(this.game.settings.value);
    this.applyVisualSettings();
    this.syncSettingsPanel();
    this.gpRaf = window.requestAnimationFrame(this.pollGamepadUi);
  }

  // -------------------------------------------------------------------------
  // DOM shell
  // -------------------------------------------------------------------------

  private buildShell(): string {
    return `
      <div id="hud" class="hud" aria-live="off">
        <div class="hud__objective">
          <div class="hud__mission" id="hud-mission">МИССИЯ 1 · ЗЕМЛЯ ПОД УДАРОМ</div>
          <div class="hud__arena" id="hud-arena">АРЕНА · ЛИТЕЙНЫЙ ДВОР</div>
          <div class="hud__objective-title" id="hud-objective-title">ЦЕЛЬ</div>
          <div class="hud__objective-detail" id="hud-objective-detail">—</div>
        </div>

        <div class="hud__meta">
          <div class="hud__tokens"><span>ОЧКИ АРСЕНАЛА</span><b id="hud-tokens">0</b></div>
          <div class="hud__fps" id="hud-fps"></div>
        </div>

        <div class="hud__vitals">
          <div class="vital vital--armor">
            <div class="vital__head"><span class="vital__label">БРОНЯ</span><b id="hud-armor">0</b></div>
            <div class="vital__bar"><i id="hud-armor-fill"></i></div>
          </div>
          <div class="vital vital--health">
            <div class="vital__head"><span class="vital__label">ЗДОРОВЬЕ</span><b id="hud-health">100</b></div>
            <div class="vital__bar"><i id="hud-health-fill"></i></div>
          </div>
        </div>

        <div class="hud__abilities">
          <div class="ability ability--dash">
            <span class="ability__key">SHIFT</span>
            <span class="ability__name">РЫВОК</span>
            <div class="pips" id="hud-dash-pips"></div>
          </div>
          <div class="ability ability--saw">
            <span class="ability__key">C</span>
            <span class="ability__name">БЕНЗОПИЛА</span>
            <div class="pips" id="hud-saw-pips"></div>
          </div>
          <div class="ability ability--flame">
            <span class="ability__key">R</span>
            <span class="ability__name">ОГНЕМЁТ</span>
            <div class="ability__bar"><i id="hud-flame-fill"></i></div>
          </div>
          <div class="ability ability--punch" id="ability-punch">
            <span class="ability__key">E</span>
            <span class="ability__name">УДАР</span>
            <div class="pips"><span class="pip"><i id="hud-punch-fill-0" style="width: 0%"></i></span><span class="pip"><i id="hud-punch-fill-1" style="width: 0%"></i></span></div>
          </div>
        </div>

        <div class="hud__prompt" id="hud-prompt"></div>

        <div class="hud__weapon">
          <div class="hud__weapon-name" id="hud-weapon-name">БОЕВОЙ ДРОБОВИК</div>
          <div class="hud__ammo-row">
            <b class="hud__ammo" id="hud-ammo">24</b>
            <span class="hud__ammo-meta"><em id="hud-ammo-max">/ 24</em><small id="hud-ammo-type">ДРОБЬ</small></span>
          </div>
          <div class="hud__alt" id="hud-alt">
            <span class="hud__alt-tag">ALT-FIRE</span>
            <span class="hud__alt-name" id="hud-alt-name">ЛИПКАЯ БОМБА</span>
            <i class="hud__alt-cd" id="hud-alt-cd"></i>
          </div>
          <div class="weapon-chips" id="hud-weapon-chips"></div>
        </div>

        <div class="hud__combo" id="hud-combo">
          <div class="hud__combo-main"><span>СЕРИЯ</span><b id="hud-combo-count">×2</b></div>
          <div class="hud__combo-score">СЧЁТ <b id="hud-score">0</b></div>
          <div class="hud__combo-track"><i id="hud-combo-timer"></i></div>
        </div>

        <div class="hud__boss" id="hud-boss">
          <div class="hud__boss-head"><span class="hud__boss-kicker">ВЛАДЫКА АРЕНЫ</span><span class="hud__boss-name" id="boss-name">ТИРАН РАЗРУШЕНИЯ</span></div>
          <div class="hud__boss-track"><i id="boss-fill"></i></div>
        </div>

        <div class="hud__crosshair" id="hud-crosshair">
          <span class="crosshair-line crosshair-line--t"></span>
          <span class="crosshair-line crosshair-line--b"></span>
          <span class="crosshair-line crosshair-line--l"></span>
          <span class="crosshair-line crosshair-line--r"></span>
          <span class="crosshair-dot"></span>
          <span class="hitmarker" id="hud-hitmarker"><i></i><i></i><i></i><i></i></span>
        </div>

        <div class="hud__damage" id="hud-damage"></div>
        <div class="hud__low-health" id="hud-low-health"></div>
        <div class="hud__blood" id="hud-blood"></div>
        <div class="damage-dirs" id="damage-dirs"></div>

        <div class="hud__feed" id="hud-feed"></div>
        <div class="hud__toasts" id="hud-toasts"></div>
        <div class="subtitle" id="hud-subtitle" role="status" aria-live="polite" aria-atomic="true"><span class="subtitle__speaker" id="hud-subtitle-speaker"></span><span class="subtitle__text" id="hud-subtitle-text"></span></div>
        <div class="pointer-hint" id="hud-pointer-hint">Кликните по полю, чтобы захватить мышь</div>

        <div class="briefing" id="hud-briefing">
          <div class="briefing__kicker" id="briefing-kicker"></div>
          <div class="briefing__title" id="briefing-title"></div>
          <div class="briefing__sub" id="briefing-sub"></div>
          <div class="briefing__rule"></div>
          <div class="briefing__arena" id="briefing-arena"></div>
          <div class="briefing__quest" id="briefing-quest"></div>
        </div>

        <div class="weapon-wheel" id="weapon-wheel">
          <div class="weapon-wheel__halo"></div>
          <div class="weapon-wheel__header" id="wheel-header">АРСЕНАЛ</div>
          <div class="weapon-wheel__ring" id="wheel-ring"></div>
          <div class="weapon-wheel__center">
            <div class="weapon-wheel__name" id="wheel-center-name">ДРОБОВИК</div>
            <div class="weapon-wheel__alt" id="wheel-center-alt">ALT-FIRE</div>
            <div class="weapon-wheel__desc" id="wheel-center-desc"></div>
            <div class="weapon-wheel__hint" id="wheel-hint">Ведите мышь или стик к стволу · отпустите для выбора</div>
          </div>
        </div>
      </div>

      <div class="overlays" id="overlays">
        <section class="overlay overlay--menu" id="screen-menu">
          <div class="menu-panel">
            <div class="logo">
              <span class="logo__kicker">DOOM ETERNAL–INSPIRED ARENA FPS</span>
              <h1 class="logo__title">ETERNAL<br /><span>FRONTIER</span></h1>
              <div class="logo__rule"></div>
              <p class="logo__tagline">Ад прорвался на Землю. Один Палач. Пять стволов. Ноль пощады.</p>
            </div>
            <nav class="menu-nav">
              <button type="button" class="btn btn--primary" id="menu-continue">ПРОДОЛЖИТЬ ВТОРЖЕНИЕ</button>
              <button type="button" class="btn btn--hero" id="menu-new">НОВОЕ ВТОРЖЕНИЕ</button>
              <button type="button" class="btn btn--skins" data-panel="skins">ТЕМЫ И СКИНЫ</button>
              <div class="menu-nav__row">
                <button type="button" class="btn" data-panel="arsenal">АРСЕНАЛ</button>
                <button type="button" class="btn" data-panel="codex">КОДЕКС</button>
                <button type="button" class="btn" data-panel="master">МАСТЕР-УРОВНИ</button>
                <button type="button" class="btn" data-panel="controls">УПРАВЛЕНИЕ</button>
                <button type="button" class="btn" data-panel="settings">НАСТРОЙКИ</button>
                <button type="button" class="btn" data-panel="changelog">ЧЕНДЖЛОГ</button>
                <button type="button" class="btn" data-panel="credits">СОЗДАТЕЛИ</button>
              </div>
            </nav>
            <div class="menu-meta">
              <span>BABYLON.JS · WEBGL</span>
              <span>ПРОЦЕДУРНАЯ ГРАФИКА И ЗВУК</span>
              <span id="menu-skin">ТЕМА · КУЗНЕЧНЫЙ ЗАКАЛ</span>
              <span id="menu-progress">ПРОГРЕСС 0 / 6 АРЕН</span>
            </div>
          </div>
          <div class="menu-scan" aria-hidden="true"></div>
        </section>

        <section class="overlay overlay--pause" id="screen-pause">
          <div class="modal">
            <span class="kicker">ОПЕРАЦИЯ ПРИОСТАНОВЛЕНА</span>
            <h2 class="modal__title">ПАУЗА</h2>
            <p class="modal__sub" id="pause-sub"></p>
            <div class="modal__stats" id="pause-stats"></div>
            <div class="modal__actions">
              <button type="button" class="btn btn--primary" id="pause-resume">ПРОДОЛЖИТЬ</button>
              <button type="button" class="btn btn--skins" data-panel="skins">ТЕМЫ И СКИНЫ</button>
              <button type="button" class="btn" data-panel="settings">НАСТРОЙКИ</button>
              <button type="button" class="btn" data-panel="arsenal">АРСЕНАЛ</button>
              <button type="button" class="btn" data-panel="master">МАСТЕР-УРОВНИ</button>
              <button type="button" class="btn" data-panel="controls">УПРАВЛЕНИЕ</button>
              <div class="modal__pair">
                <button type="button" class="btn" data-panel="changelog">ЧЕНДЖЛОГ</button>
                <button type="button" class="btn" data-panel="credits">СОЗДАТЕЛИ</button>
              </div>
              <button type="button" class="btn" id="pause-restart">НАЧАТЬ АРЕНУ ЗАНОВО</button>
              <button type="button" class="btn btn--ghost" id="pause-menu">В ГЛАВНОЕ МЕНЮ</button>
            </div>
          </div>
        </section>

        <section class="overlay overlay--death" id="screen-death">
          <div class="modal modal--death">
            <span class="kicker kicker--red">ПАЛАЧ ПОВЕРЖЕН</span>
            <h2 class="modal__title modal__title--death">ВЫ ПОГИБЛИ</h2>
            <p class="modal__sub">Смерть — ещё не конец для того, кто носит Преторский костюм.</p>
            <div class="modal__stats" id="death-stats"></div>
            <div class="modal__actions">
              <button type="button" class="btn btn--primary" id="death-retry">ВОЗРОДИТЬСЯ</button>
              <button type="button" class="btn btn--ghost" id="death-menu">В ГЛАВНОЕ МЕНЮ</button>
            </div>
          </div>
        </section>

        <section class="overlay overlay--cleared" id="screen-cleared">
          <div class="modal modal--wide">
            <span class="kicker kicker--gold">ОБЛАСТЬ ЗАЧИЩЕНА</span>
            <h2 class="modal__title">АРЕНА ОЧИЩЕНА</h2>
            <p class="modal__sub" id="cleared-sub"></p>
            <div class="result-grid" id="cleared-stats"></div>
            <div class="reward-row" id="cleared-rewards"></div>
            <div class="modal__actions modal__actions--row">
              <button type="button" class="btn" id="cleared-arsenal">УЛУЧШЕНИЯ</button>
              <button type="button" class="btn btn--primary" id="cleared-continue">ПРОДОЛЖИТЬ</button>
            </div>
          </div>
        </section>

        <section class="overlay overlay--victory" id="screen-victory">
          <div class="modal modal--wide">
            <span class="kicker kicker--gold">ТРОН РАЗРУШЕНИЯ ПАЛ</span>
            <h2 class="modal__title modal__title--victory">ВТОРЖЕНИЕ ЗАВЕРШЕНО</h2>
            <p class="modal__sub">Тиран Разрушения мёртв. Врата Преисподней захлебнулись. Земля получила ещё один рассвет.</p>
            <div class="result-grid" id="victory-stats"></div>
            <div class="modal__actions modal__actions--row">
              <button type="button" class="btn btn--primary" id="victory-new">НОВОЕ ВТОРЖЕНИЕ</button>
              <button type="button" class="btn" id="victory-menu">В ГЛАВНОЕ МЕНЮ</button>
            </div>
          </div>
        </section>
      </div>

      <div class="panel-layer" id="panel-layer" aria-hidden="true"><div class="panel-shell" id="panel-shell"></div></div>
      <div id="touch-host"></div>
    `;
  }

  private el<T extends HTMLElement = HTMLElement>(id: string): T {
    const node = this.root.querySelector<T>(`#${id}`);
    if (!node) throw new Error(`UI: missing element #${id}`);
    return node;
  }

  private setText(node: HTMLElement, text: string): void {
    if (this.cachedText.get(node) === text) return;
    this.cachedText.set(node, text);
    node.textContent = text;
  }

  // -------------------------------------------------------------------------
  // Static bindings and event bus
  // -------------------------------------------------------------------------

  private click(): void {
    this.game.audio.unlock();
    this.game.audio.playSfx("uiClick", { volume: 0.45 });
  }

  private hover(): void {
    this.game.audio.playSfx("uiHover", { volume: 0.22 });
  }

  private bindButton(id: string, handler: () => void, withSound = true): void {
    const button = this.root.querySelector<HTMLButtonElement>(`#${id}`);
    if (!button) return;
    button.addEventListener("click", () => {
      if (withSound) this.click();
      handler();
    });
    button.addEventListener("pointerenter", () => this.hover());
  }

  private bindStaticEvents(): void {
    this.root.querySelectorAll<HTMLElement>("[data-panel]").forEach((button) => {
      button.addEventListener("click", () => {
        this.click();
        const panel = button.dataset.panel as PanelName;
        this.openPanel(panel);
      });
      button.addEventListener("pointerenter", () => this.hover());
    });

    this.bindButton("menu-new", () => {
      if (this.game.save.value.hasProgress && !this.game.save.value.completed) {
        this.openConfirmNew();
      } else {
        this.game.startNew();
      }
    });
    this.bindButton("menu-continue", () => this.game.continueGame());

    this.bindButton("pause-resume", () => this.game.resume());
    this.bindButton("pause-restart", () => this.game.restartArena());
    this.bindButton("pause-menu", () => this.game.goToMenu());

    this.bindButton("death-retry", () => this.game.retryArena());
    this.bindButton("death-menu", () => this.game.goToMenu());

    this.bindButton("cleared-arsenal", () => this.openPanel("arsenal"));
    this.bindButton("cleared-continue", () => this.game.proceedAfterClear());

    this.bindButton("victory-new", () => this.game.startNew());
    this.bindButton("victory-menu", () => this.game.goToMenu());

    // Release hover highlight when the overlay closes mid-interaction.
    this.overlays.forEach((overlay) => overlay.addEventListener("pointerleave", () => undefined));
  }

  private subscribeEvents(): void {
    const bus = this.game.bus;
    bus.on("toast", ({ text, tone, duration }) => this.pushToast(text, tone ?? "info", duration));
    bus.on("feed", ({ text, tone, points }) => this.pushFeed(text, tone ?? "info", points));
    bus.on("subtitle", ({ speaker, text, duration }) => this.pushSubtitle(speaker, text, duration ?? 5.2));
    bus.on("hitmarker", ({ weak, kill }) => this.flashHitmarker(weak, kill));
    bus.on("damageTaken", ({ angle, amount }) => this.onDamageTaken(angle, amount));
    bus.on("goreSplash", ({ strength }) => this.flashScreenBlood(strength));
    bus.on("bossChanged", (info) => this.setBoss(info));
    bus.on("objectiveChanged", ({ title, detail }) => this.setObjective(title, detail));
    bus.on("weaponChanged", () => {
      this.lastWeaponHud = "";
    });
    this.game.settings.subscribe(() => {
      this.applyVisualSettings();
      this.syncSettingsPanel();
      this.refreshMainMenu();
      if (this.panel === "skins") this.renderSkinsPanel();
    });
    this.game.save.subscribe(() => {
      this.refreshMainMenu();
      if (this.panel === "arsenal") this.renderPanel();
    });
  }

  // -------------------------------------------------------------------------
  // Overlays: menu / pause / death / complete / victory
  // -------------------------------------------------------------------------

  private setOverlay(name: OverlayName): void {
    this.clearGpFocus();
    this.lastOverlay = name;
    this.screenMenu.classList.toggle("overlay--show", name === "menu");
    this.screenPause.classList.toggle("overlay--show", name === "paused");
    this.screenDeath.classList.toggle("overlay--show", name === "dead");
    this.screenCleared.classList.toggle("overlay--show", name === "cleared");
    this.screenVictory.classList.toggle("overlay--show", name === "victory");
    this.syncTouchVisibility();
  }

  private closePanel(): void {
    this.clearGpFocus();
    this.panel = null;
    this.panelLayer.classList.remove("panel-layer--show");
    this.panelLayer.setAttribute("aria-hidden", "true");
    this.panelShell.innerHTML = "";
    this.syncTouchVisibility();
  }

  private blurActive(): void {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  private focusSoon(id: string): void {
    window.setTimeout(() => {
      const target = this.root.querySelector<HTMLElement>(`#${id}`);
      if (target && !this.panel && this.lastOverlay !== "none") target.focus({ preventScroll: true });
    }, 40);
  }

  /** Closes an open sub-panel (settings/arsenal/codex/controls) if present. */
  closeActivePanel(): void {
    if (this.panel) this.closePanel();
  }

  /** Hides pause/overlay chrome and restores the in-game HUD after resume. */
  hideOverlaysForResume(): void {
    this.closePanel();
    this.setOverlay("none");
    this.setHudVisible(true);
    this.blurActive();
    this.syncTouchVisibility();
  }

  showMainMenu(): void {
    this.closePanel();
    this.setHudVisible(false);
    this.resetTransient();
    this.setBoss(null);
    this.setOverlay("menu");
    this.refreshMainMenu();
    this.focusSoon("menu-new");
    this.wheelVisible = true;
    this.setWeaponWheel(false, [], "shotgun", "shotgun");
  }

  refreshMainMenu(): void {
    const save = this.game.save.value;
    const total = CONTENT.arenaOrder.length;
    const completedCount = save.completed ? total : Math.min(total, save.arenaIndex);
    this.menuContinue.disabled = !save.hasProgress || save.completed;
    const label = save.completed
      ? "ВТОРЖЕНИЕ ЗАВЕРШЕНО"
      : save.hasProgress
        ? `ПРОДОЛЖИТЬ · АРЕНА ${Math.min(total, save.arenaIndex + 1)} / ${total}`
        : "ПРОДОЛЖИТЬ НЕДОСТУПНО";
    if (this.menuContinue.textContent !== label) this.menuContinue.textContent = label;
    this.menuProgress.textContent = `ПРОГРЕСС ${completedCount} / ${total} АРЕН`;
    const skinId = this.game.settings.value.skin;
    const activeSkin = CONTENT.skins.has(skinId) ? CONTENT.skins.get(skinId) : CONTENT.skins.list()[0];
    const skinLabel = `ТЕМА · ${activeSkin.name.toUpperCase()}`;
    if (this.menuSkin.textContent !== skinLabel) this.menuSkin.textContent = skinLabel;
  }

  /** Called by Game when a playable arena starts. */
  beginArena(mission: MissionDef, arena: ArenaDef, quest: QuestDef): void {
    this.currentMission = mission;
    this.currentArena = arena;
    this.currentQuest = quest;
    this.closePanel();
    this.resetTransient();
    this.setBoss(null);
    this.setHudVisible(true);
    this.setOverlay("none");
    const missionIndex = CONTENT.missions.list().findIndex((entry) => entry.id === mission.id) + 1;
    this.hudMission.textContent = `МИССИЯ ${missionIndex} · ${mission.title}`;
    this.hudArena.textContent = `АРЕНА · ${arena.name}`;
    this.setObjective(quest.title, quest.description);
    this.resetHudCache();
    this.showBriefing(mission, missionIndex, arena, quest);
    this.blurActive();
    this.syncTouchVisibility();
  }

  private showBriefing(mission: MissionDef, missionIndex: number, arena: ArenaDef, quest: QuestDef): void {
    const kicker = this.root.querySelector<HTMLElement>("#briefing-kicker");
    const title = this.root.querySelector<HTMLElement>("#briefing-title");
    const sub = this.root.querySelector<HTMLElement>("#briefing-sub");
    const arenaEl = this.root.querySelector<HTMLElement>("#briefing-arena");
    const questEl = this.root.querySelector<HTMLElement>("#briefing-quest");
    if (kicker) kicker.textContent = `МИССИЯ ${missionIndex} · ${mission.year}`;
    if (title) title.textContent = mission.title;
    if (sub) sub.textContent = mission.subtitle;
    if (arenaEl) arenaEl.textContent = `АРЕНА: ${arena.name}`;
    if (questEl) questEl.textContent = quest.title;
    this.briefingUntil = performance.now() + 4600;
    this.hudBriefing.classList.add("briefing--show");
  }

  showPause(): void {
    this.closePanel();
    this.fillPauseInfo();
    this.setOverlay("paused");
    this.focusSoon("pause-resume");
    this.syncTouchVisibility();
  }

  private fillPauseInfo(): void {
    const enc = this.game.encounter;
    const mission = this.currentMission;
    const arena = this.currentArena;
    const sub = this.root.querySelector<HTMLElement>("#pause-sub");
    if (sub) {
      sub.textContent = mission && arena ? `${mission.title} · ${arena.name}` : "";
    }
    const stats = this.root.querySelector<HTMLElement>("#pause-stats");
    if (stats) {
      stats.innerHTML = this.statCards([
        ["УБИТО", `${enc.kills}`],
        ["ВРЕМЯ", formatTime(enc.elapsed)],
        ["СЕРИЯ", `×${enc.bestCombo}`],
        ["СЧЁТ", `${enc.score}`],
      ]);
    }
  }

  showDeath(): void {
    this.closePanel();
    const enc = this.game.encounter;
    const stats = this.root.querySelector<HTMLElement>("#death-stats");
    if (stats) {
      stats.innerHTML = this.statCards([
        ["УБИТО", `${enc.kills}`],
        ["GLORY KILL", `${enc.gloryKills}`],
        ["БЕНЗОПИЛА", `${enc.chainsawKills}`],
        ["ВРЕМЯ", formatTime(enc.elapsed)],
      ]);
    }
    this.setHudVisible(false);
    this.resetTransient();
    this.setOverlay("dead");
    this.focusSoon("death-retry");
  }

  showArenaComplete(): void {
    const enc = this.game.encounter;
    const result = enc.completion;
    if (!result) return;
    const master = this.game.isMasterLevel;
    this.closePanel();
    this.setBoss(null);
    const mission = this.currentMission;
    const arena = this.currentArena;
    const save = this.game.save.value;
    const nextArena = master ? null : (CONTENT.arenaOrder[save.arenaIndex] ?? null);
    const sub = this.root.querySelector<HTMLElement>("#cleared-sub");
    if (sub) {
      if (master) {
        sub.textContent = `Мастер-уровень · ${mission?.title ?? ""} · ${arena?.name ?? ""}. Рейтинг ${result.rating}.`;
      } else {
        const nextText = result.unlockWeapon
          ? `Открыто оружие: ${CONTENT.weapons.get(result.unlockWeapon).name}. `
          : "";
        const nextArenaText = nextArena ? `Далее: ${nextArena.name}.` : "Кампания пройдена — Тиран Разрушения мёртв.";
        sub.textContent = `${mission?.title ?? ""} · ${arena?.name ?? ""}. ${nextText}${nextArenaText}`;
      }
    }
    const stats = this.root.querySelector<HTMLElement>("#cleared-stats");
    if (stats) {
      const ratingCard = `<div class="stat-card stat-card--rating" style="--rating-color:${RATING_COLORS[result.rating]}"><span>РЕЙТИНГ</span><b>${result.rating}</b></div>`;
      stats.innerHTML =
        ratingCard +
        this.statCards([
          ["УБИТО", `${result.kills}`],
          ["GLORY KILL", `${result.gloryKills}`],
          ["БЕНЗОПИЛА", `${result.chainsawKills}`],
          ["ВРЕМЯ", formatTime(result.elapsed)],
          ["ЛУЧШАЯ СЕРИЯ", `×${result.bestCombo}`],
          ["СЧЁТ", `${result.score}`],
        ]);
    }
    const rewards = this.root.querySelector<HTMLElement>("#cleared-rewards");
    if (rewards) {
      const parts = [
        `<span class="reward reward--token"><b>+${result.tokens}</b> ОЧКОВ АРСЕНАЛА</span>`,
      ];
      if (result.bonusTokens > 0) {
        parts.push(`<span class="reward reward--rating">РЕЙТИНГ ${result.rating}: <b>+${result.bonusTokens}</b> БОНУС</span>`);
      }
      if (!master && result.unlockWeapon) {
        const wdef = CONTENT.weapons.get(result.unlockWeapon);
        parts.push(`<span class="reward reward--weapon">РАЗБЛОКИРОВАНО: <b>${esc(wdef.name)}</b></span>`);
      }
      if (!master && !nextArena) {
        parts.push(`<span class="reward reward--final">ПОСЛЕДНЯЯ АРЕНА ОЧИЩЕНА</span>`);
      }
      if (master) {
        parts.push(`<span class="reward reward--final">МАСТЕР-УРОВЕНЬ ПРОЙДЕН</span>`);
      }
      rewards.innerHTML = parts.join("");
    }
    const cont = this.root.querySelector<HTMLButtonElement>("#cleared-continue");
    if (cont) cont.textContent = master ? "В МЕНЮ" : nextArena ? "ПРОДОЛЖИТЬ" : "К ФИНАЛУ";
    this.setOverlay("cleared");
    this.focusSoon("cleared-continue");
    this.syncTouchVisibility();
  }

  showVictory(): void {
    this.closePanel();
    this.setBoss(null);
    const save = this.game.save.value;
    const counts: Record<ArenaRating, number> = { S: 0, A: 0, B: 0, C: 0 };
    for (const rating of Object.values(save.bestRatings)) counts[rating] += 1;
    const stats = this.root.querySelector<HTMLElement>("#victory-stats");
    if (stats) {
      stats.innerHTML = this.statCards([
        ["ВСЕГО УБИТО", `${save.totalKills}`],
        ["GLORY KILL", `${save.totalGloryKills}`],
        ["БЕНЗОПИЛА", `${save.totalChainsawKills}`],
        ["ГИБЕЛИ", `${save.totalDeaths}`],
        ["ВРЕМЯ В БОЮ", formatTime(save.totalTimeSec)],
        ["СУММАРНЫЙ СЧЁТ", `${save.totalScore}`],
        ["АРЕН ОЧИЩЕНО", `${CONTENT.arenaOrder.length} / ${CONTENT.arenaOrder.length}`],
        ["РЕЙТИНГИ", `${counts.S}S · ${counts.A}A · ${counts.B}B · ${counts.C}C`],
      ]);
    }
    this.setHudVisible(false);
    this.resetTransient();
    this.setOverlay("victory");
    this.focusSoon("victory-new");
  }

  private statCards(entries: [string, string][]): string {
    return entries
      .map(([label, value]) => `<div class="stat-card"><span>${esc(label)}</span><b>${esc(value)}</b></div>`)
      .join("");
  }

  /** Closes panels or resumes from the pause overlay. Returns true when Escape was consumed. */
  handleEscape(): boolean {
    if (this.panel) {
      this.closePanel();
      this.game.audio.playSfx("uiClick", { volume: 0.4 });
      return true;
    }
    if (this.lastOverlay === "paused") {
      this.game.resume();
      return true;
    }
    return false;
  }

  private setHudVisible(visible: boolean): void {
    this.hudVisible = visible;
    this.hud.classList.toggle("hud--visible", visible);
    if (!visible) {
      this.touch.setVisible(false);
      this.wheelVisible = false;
      this.wheelRoot.classList.remove("weapon-wheel--show");
    }
  }

  private resetTransient(): void {
    this.hudFeed.innerHTML = "";
    this.hudToasts.innerHTML = "";
    this.damageDirs.innerHTML = "";
    this.hudBriefing.classList.remove("briefing--show");
    this.briefingUntil = 0;
    this.subtitleQueue = [];
    this.subtitleCurrent = null;
    this.hudSubtitle.classList.remove("subtitle--show");
    this.hudPrompt.classList.remove("prompt--show");
    this.lastPrompt = "";
    this.hudCombo.classList.remove("hud__combo--show");
    this.lastComboKey = "";
    this.hudDamage.classList.remove("is-active");
    this.hudBlood.classList.remove("is-active");
    if (this.bloodTimer !== null) {
      window.clearTimeout(this.bloodTimer);
      this.bloodTimer = null;
    }
    this.hudHitmarker.className = "hitmarker";
    this.hudPointerHint.classList.remove("pointer-hint--show");
    this.hudFps.textContent = "";
    this.lastFpsText = "";
    this.lastTokens = "";
    this.lastBossKey = "";
    this.lastWeaponHud = "";
    this.lastDashKey = "";
    this.lastSawKey = "";
    this.lastFlameKey = "";
    this.lastPunchKey = "";
    this.touch.setContextMode("glory");
  }

  private resetHudCache(): void {
    this.cachedText.delete(this.hudHealth);
    this.cachedText.delete(this.hudArmor);
    this.cachedText.delete(this.hudTokens);
    this.lastWeaponHud = "";
    this.lastPrompt = "";
    this.lastComboKey = "";
  }

  // -------------------------------------------------------------------------
  // Panels
  // -------------------------------------------------------------------------

  private openPanel(name: PanelName): void {
    if (name === "confirm") return;
    this.clearGpFocus();
    this.panel = name;
    this.panelLayer.classList.add("panel-layer--show");
    this.panelLayer.setAttribute("aria-hidden", "false");
    this.renderPanel();
    this.syncTouchVisibility();
    this.panelLayer.scrollTop = 0;
  }

  private renderPanel(): void {
    if (!this.panel) return;
    switch (this.panel) {
      case "settings":
        this.renderSettingsPanel();
        break;
      case "arsenal":
        this.renderArsenalPanel();
        break;
      case "codex":
        this.renderCodexPanel();
        break;
      case "skins":
        this.renderSkinsPanel();
        break;
      case "controls":
        this.renderControlsPanel();
        break;
      case "changelog":
        this.renderChangelogPanel();
        break;
      case "credits":
        this.renderCreditsPanel();
        break;
      case "master":
        this.renderMasterPanel();
        break;
      case "confirm":
        this.renderConfirmPanel();
        break;
    }
  }

  private panelHeader(kicker: string, title: string): string {
    return `
      <div class="panel__top">
        <div><span class="kicker">${esc(kicker)}</span><h2 class="panel__title">${esc(title)}</h2></div>
        <button type="button" class="btn btn--small" id="panel-back">НАЗАД <kbd>ESC</kbd></button>
      </div>`;
  }

  private renderConfirmPanel(): void {
    this.panelShell.innerHTML = `
      <div class="panel panel--confirm">
        ${this.panelHeader("ПОДТВЕРЖДЕНИЕ", "НОВОЕ ВТОРЖЕНИЕ?")}
        <p class="panel__lead">Начать кампанию заново? Текущий прогресс, открытые стволы, улучшения и очки арсенала будут сброшены. Настройки сохранятся.</p>
        <div class="modal__actions modal__actions--row">
          <button type="button" class="btn btn--primary" id="confirm-yes">НАЧАТЬ ЗАНОВО</button>
          <button type="button" class="btn" id="confirm-no">ОТМЕНА</button>
        </div>
      </div>`;
  }

  private openConfirmNew(): void {
    this.clearGpFocus();
    this.panel = "confirm";
    this.panelLayer.classList.add("panel-layer--show");
    this.panelLayer.setAttribute("aria-hidden", "false");
    this.renderConfirmPanel();
    this.syncTouchVisibility();
  }

  private bindPanelDelegates(): void {
    this.panelShell.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-skin],[data-ptab],[data-codex-tab],[data-codex-id],[data-upgrade],[data-master],#panel-back,#settings-reset,#confirm-yes,#confirm-no") : null;
      if (!target) return;
      if (target.id === "panel-back") {
        this.click();
        this.closePanel();
        return;
      }
      if (target.dataset.master) {
        this.click();
        this.game.startMasterLevel(target.dataset.master);
        return;
      }
      if (target.dataset.skin) {
        const id = target.dataset.skin;
        if (this.game.settings.value.skin === id) return;
        this.click();
        if (target instanceof HTMLButtonElement) target.disabled = true;
        void this.game.setSkin(id).then(() => {
          this.refreshMainMenu();
          if (this.panel === "skins") this.renderSkinsPanel();
        });
        return;
      }
      if (target.id === "confirm-yes") {
        this.click();
        this.closePanel();
        this.game.startNew();
        return;
      }
      if (target.id === "confirm-no") {
        this.click();
        this.closePanel();
        return;
      }
      if (target.id === "settings-reset") {
        this.click();
        this.game.settings.reset();
        this.syncSettingsPanel();
        return;
      }
      if (target.dataset.ptab) {
        this.click();
        this.settingsTab = target.dataset.ptab as SettingsTab;
        this.renderSettingsPanel();
        return;
      }
      if (target.dataset.codexTab) {
        this.click();
        const tab = target.dataset.codexTab as CodexTab;
        this.codexTab = tab;
        if (tab === "enemies" && !CONTENT.enemies.has(this.codexSelected.enemies)) this.codexSelected.enemies = "imp";
        if (tab === "weapons" && !CONTENT.weapons.has(this.codexSelected.weapons)) this.codexSelected.weapons = "shotgun";
        this.renderCodexPanel();
        return;
      }
      if (target.dataset.codexId) {
        this.click();
        this.codexSelected[this.codexTab] = target.dataset.codexId;
        this.renderCodexPanel();
        return;
      }
      if (target.dataset.upgrade) {
        const id = target.dataset.upgrade as UpgradeId;
        const button = target as HTMLButtonElement;
        if (button.disabled) return;
        this.game.buyUpgrade(id);
        if (this.panel === "arsenal") this.renderArsenalPanel();
        return;
      }
    });

    const handleSetting = (event: Event, live: boolean): void => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement)) return;
      const key = input.dataset.setting as keyof GameSettings | undefined;
      if (!key) return;
      if (live && input instanceof HTMLInputElement && input.type !== "range" && input.type !== "color") return;
      this.applySettingInput(key, input);
    };
    this.panelShell.addEventListener("input", (event) => handleSetting(event, true));
    this.panelShell.addEventListener("change", (event) => handleSetting(event, false));
  }

  private applySettingInput(key: keyof GameSettings, input: HTMLInputElement | HTMLSelectElement): void {
    const settings = this.game.settings;
    const raw = input.value;
    const num = Number(raw);
    switch (key) {
      case "sensitivity":
        settings.set("sensitivity", num);
        break;
      case "fov":
        settings.set("fov", num);
        break;
      case "masterVolume":
        settings.set("masterVolume", num);
        break;
      case "musicVolume":
        settings.set("musicVolume", num);
        break;
      case "sfxVolume":
        settings.set("sfxVolume", num);
        break;
      case "renderScale":
        settings.set("renderScale", num);
        break;
      case "crosshairSize":
        settings.set("crosshairSize", num);
        break;
      case "invertY":
        if (input instanceof HTMLInputElement) settings.set("invertY", input.checked);
        break;
      case "screenShake":
        if (input instanceof HTMLInputElement) settings.set("screenShake", input.checked);
        break;
      case "showFps":
        if (input instanceof HTMLInputElement) settings.set("showFps", input.checked);
        break;
      case "vibration":
        if (input instanceof HTMLInputElement) settings.set("vibration", input.checked);
        break;
      case "bloom":
        if (input instanceof HTMLInputElement) settings.set("bloom", input.checked);
        break;
      case "quality":
        if (raw === "low" || raw === "medium" || raw === "high") settings.set("quality", raw);
        break;
      case "touchMode":
        if (raw === "auto" || raw === "on" || raw === "off") settings.set("touchMode", raw);
        break;
      case "crosshairColor":
        if (/^#[0-9a-fA-F]{6}$/.test(raw)) settings.set("crosshairColor", raw);
        break;
      case "skin":
        if (CONTENT.skins.has(raw)) void this.game.setSkin(raw);
        break;
      case "difficulty":
        if (raw === "easy" || raw === "normal" || raw === "hard") settings.set("difficulty", raw);
        break;
      case "aimAssist":
        if (input instanceof HTMLInputElement) settings.set("aimAssist", input.checked);
        break;
    }
    this.updateSettingOutput(key);
  }

  private updateSettingOutput(key: keyof GameSettings): void {
    const output = this.panelShell.querySelector<HTMLOutputElement>(`output[data-output="${key}"]`);
    if (!output) return;
    const value = this.game.settings.value[key];
    if (typeof value === "number") output.textContent = formatSetting(key, value);
  }

  private syncSettingsPanel(): void {
    if (this.panel !== "settings") return;
    const values = this.game.settings.value;
    this.panelShell.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-setting]").forEach((input) => {
      const key = input.dataset.setting as keyof GameSettings | undefined;
      if (!key) return;
      const value = values[key];
      if (input instanceof HTMLInputElement) {
        if (input.type === "checkbox") input.checked = Boolean(value);
        else input.value = String(value);
      } else {
        input.value = String(value);
      }
      this.updateSettingOutput(key);
    });
  }

  private renderSettingsPanel(): void {
    const s = this.game.settings.value;
    const tab = this.settingsTab;
    let body = "";
    if (tab === "game") {
      body = `
        ${selectRow("difficulty", "Сложность", "Влияет на входящий урон. Можно менять в паузе без потери прогресса.", s.difficulty, [
          { value: "easy", label: "Щадящий — входящий урон −35%" },
          { value: "normal", label: "Стандарт — 100% урона" },
          { value: "hard", label: "Кошмар — входящий урон +30%" },
        ])}
        ${rangeRow("fov", "Угол обзора", 70, 120, 1, s.fov, "Горизонтальный FOV; вертикальный пересчитывается под экран.")}
        ${rangeRow("crosshairSize", "Размер прицела", 0.5, 2.5, 0.05, s.crosshairSize)}
        <label class="setting-row setting-row--color">
          <span class="setting-row__text"><span>Цвет прицела</span><small>Контрастный маркер в центре экрана.</small></span>
          <input type="color" data-setting="crosshairColor" value="${s.crosshairColor}" />
          <output>${s.crosshairColor.toUpperCase()}</output>
        </label>
        ${toggleRow("screenShake", "Тряска камеры", "Отдача, взрывы и тяжёлые приземления.", s.screenShake)}
        ${toggleRow("showFps", "Счётчик FPS", "Показывать частоту кадров в HUD.", s.showFps)}
      `;
    } else if (tab === "video") {
      body = `
        ${selectRow("skin", "Тема / скин", "Палитра, текстуры и 3D-модели. Полное описание — в разделе «Темы и скины».", s.skin, CONTENT.skins.list().map((skin) => ({ value: skin.id, label: skin.name })))}
        ${selectRow("quality", "Качество графики", "Тени, частицы и постобработка. Тени применяются при следующей загрузке арены.", s.quality, [
          { value: "low", label: "Низкое — максимум FPS" },
          { value: "medium", label: "Среднее — баланс" },
          { value: "high", label: "Высокое — полная картинка" },
        ])}
        ${rangeRow("renderScale", "Масштаб рендера", 0.55, 1, 0.05, s.renderScale, "Внутреннее разрешение кадра. 100% — нативное.")}
        ${toggleRow("bloom", "Bloom / свечение", "HDR-ореол плазмы, лавы и выстрелов.", s.bloom)}
        <p class="panel__note">Изменения применяются сразу. Полное качество теней и плотность частиц обновляются при переходе на следующую арену.</p>
      `;
    } else if (tab === "audio") {
      body = `
        ${rangeRow("masterVolume", "Общая громкость", 0, 1, 0.01, s.masterVolume)}
        ${rangeRow("musicVolume", "Музыка", 0, 1, 0.01, s.musicVolume, "Адаптивный индустриальный саундтрек, нарастающий в бою.")}
        ${rangeRow("sfxVolume", "Эффекты и окружение", 0, 1, 0.01, s.sfxVolume, "Оружие, демоны, эмбиент и интерфейс.")}
      `;
    } else if (tab === "controls") {
      body = `
        ${rangeRow("sensitivity", "Чувствительность обзора", 0.2, 3, 0.05, s.sensitivity, "Мышь, правый стик геймпада и свайпы на тачскрине.")}
        ${toggleRow("invertY", "Инвертировать вертикаль", "Движение мыши/стика вниз поднимает камеру.", s.invertY)}
        ${toggleRow("aimAssist", "Помощь прицеливанию", "Плавно доводит прицел к ближайшему демону на геймпаде и тачскрине. На мышь не влияет.", s.aimAssist)}
        ${toggleRow("vibration", "Вибрация геймпада", "Отдача оружия, взрывы, рывок и урон.", s.vibration)}
        <p class="panel__note">Полная раскладка — в разделе «Управление» главного меню или паузы. Меню и настройки также работают с геймпада: D-pad/стик, A, B, LB/RB.</p>
      `;
    } else {
      body = `
        ${selectRow("touchMode", "Сенсорное управление", "Авто — показывать на телефонах и планшетах; Вкл — принудительно; Выкл — скрыть.", s.touchMode, [
          { value: "auto", label: "Авто (по устройству)" },
          { value: "on", label: "Всегда включено" },
          { value: "off", label: "Выключено" },
        ])}
        <div class="touch-preview">
          <div class="touch-preview__item"><b>Левый стик</b><span>Движение</span></div>
          <div class="touch-preview__item"><b>Свайп справа</b><span>Обзор</span></div>
          <div class="touch-preview__item"><b>ОГОНЬ / ALT</b><span>Основной и альтернативный огонь</span></div>
          <div class="touch-preview__item"><b>ПРЫЖОК / РЫВОК</b><span>Двойной прыжок и заряды рывка</span></div>
          <div class="touch-preview__item"><b>ВЕГА / УДАР / ПИЛА / ОГНЁМ</b><span>Контекстное действие (Glory Kill, терминал, Кровавый удар), бензопила, огнемёт</span></div>
          <div class="touch-preview__item"><b>КОЛЕСО / СМЕНА / II</b><span>Колесо (удерживать и вести; короткое нажатие — прошлое оружие), следующее оружие, пауза</span></div>
        </div>
      `;
    }
    this.panelShell.innerHTML = `
      <div class="panel panel--settings">
        ${this.panelHeader("КОНФИГУРАЦИЯ", PANEL_TITLES.settings)}
        <div class="tabs" role="tablist">
          ${SETTINGS_TABS.map((t) => `<button type="button" role="tab" class="tab ${t.id === tab ? "tab--active" : ""}" data-ptab="${t.id}">${t.label}</button>`).join("")}
        </div>
        <div class="panel__body settings-list">${body}</div>
        <div class="panel__footer">
          <button type="button" class="btn btn--small btn--ghost" id="settings-reset">СБРОСИТЬ НАСТРОЙКИ</button>
          <span class="panel__hint">Настройки сохраняются автоматически.</span>
        </div>
      </div>`;
  }

  private renderArsenalPanel(): void {
    const save = this.game.save.value;
    const tokens = save.tokens;
    const upgradesHtml = CONTENT.upgrades
      .list()
      .map((def) => {
        const level = upgradeLevel(save.upgrades, def.id);
        const maxed = level >= def.maxLevel;
        const cost = nextUpgradeCost(def, level);
        const pips = Array.from({ length: def.maxLevel }, (_, i) => `<i class="${i < level ? "is-filled" : ""}"></i>`).join("");
        const disabled = maxed || cost === null || tokens < cost;
        const label = maxed ? "МАКСИМУМ" : `УЛУЧШИТЬ · ${cost}`;
        return `
          <div class="upgrade-card ${maxed ? "upgrade-card--maxed" : ""}">
            <div class="upgrade-card__icon" aria-hidden="true">${def.icon}</div>
            <div class="upgrade-card__body">
              <div class="upgrade-card__head"><h3>${esc(def.name)}</h3><div class="level-pips">${pips}</div></div>
              <p class="upgrade-card__desc">${esc(def.description)}</p>
              <div class="upgrade-card__foot">
                <span class="upgrade-card__stat">${esc(def.format(level))}${maxed ? "" : ` → <b>${esc(def.format(level + 1))}</b>`}</span>
                <button type="button" class="btn btn--small btn--primary" data-upgrade="${def.id}" ${disabled ? "disabled" : ""}>${label}</button>
              </div>
            </div>
          </div>`;
      })
      .join("");

    const weaponsHtml = CONTENT.weapons
      .list()
      .sort((a, b) => a.slot - b.slot)
      .map((def) => {
        const unlocked = save.unlockedWeapons.includes(def.id);
        const ammo = CONTENT.ammo[def.ammoType];
        return `
          <div class="arsenal-weapon ${unlocked ? "" : "arsenal-weapon--locked"}">
            <span class="arsenal-weapon__slot">${def.slot}</span>
            <div class="arsenal-weapon__body">
              <div class="arsenal-weapon__head"><h3>${esc(def.name)}</h3><span class="arsenal-weapon__ammo">${esc(ammo.short)}</span></div>
              <p>${esc(def.description)}</p>
              <div class="arsenal-weapon__alt"><b>ALT · ${esc(def.alt.name)}</b> ${esc(def.alt.description)}</div>
            </div>
            ${unlocked ? "" : `<span class="arsenal-weapon__lock">ЗАКРЫТО ДО ОЧИЩЕНИЯ АРЕНЫ</span>`}
          </div>`;
      })
      .join("");

    this.panelShell.innerHTML = `
      <div class="panel panel--arsenal">
        ${this.panelHeader("ПРЕТОРСКИЙ КОСТЮМ И ОРУЖИЕ", PANEL_TITLES.arsenal)}
        <div class="arsenal-head">
          <div class="arsenal-tokens"><span>ОЧКИ АРСЕНАЛА</span><b>${tokens}</b></div>
          <p>Очки выдаются за очистку арен. Улучшения действуют сразу; потраченные очки сохраняются в кампании.</p>
        </div>
        <div class="panel__body">
          <h3 class="panel__section-title">УЛУЧШЕНИЯ</h3>
          <div class="upgrade-grid">${upgradesHtml}</div>
          <h3 class="panel__section-title">АРСЕНАЛ</h3>
          <div class="arsenal-weapons">${weaponsHtml}</div>
        </div>
      </div>`;
  }

  private renderCodexPanel(): void {
    const tab = this.codexTab;
    const tabs = CODEX_TABS.map(
      (t) => `<button type="button" class="tab ${t.id === tab ? "tab--active" : ""}" data-codex-tab="${t.id}">${t.label}</button>`,
    ).join("");
    let body = "";
    if (tab === "enemies") {
      const list = CONTENT.enemies.list();
      if (!CONTENT.enemies.has(this.codexSelected.enemies)) this.codexSelected.enemies = list[0]?.id ?? "imp";
      const selected = CONTENT.enemies.get(this.codexSelected.enemies);
      const threat = Array.from({ length: 5 }, (_, i) => `<i class="${i < selected.threat ? "is-filled" : ""}"></i>`).join("");
      const weak = selected.weakPoints.length
        ? selected.weakPoints
            .map((wp) => `<li><b>${esc(wp.label)}</b> — урон ×${wp.multiplier}${wp.hp ? `, прочность ${wp.hp}` : ""}${wp.breaksCannon ? ", разрушаемая часть орудия" : ""}</li>`)
            .join("")
        : "<li>Слабые точки не выражены.</li>";
      const drops = selected.drops.map((d) => `${esc(CONTENT.items.get(d.item).name)} (${Math.round(d.chance * 100)}%)`).join(", ") || "—";
      body = `
        <div class="codex-layout">
          <div class="codex-list">
            ${list
              .map(
                (enemy) => `<button type="button" class="codex-entry ${enemy.id === selected.id ? "codex-entry--active" : ""}" data-codex-id="${enemy.id}">
                  <span class="codex-entry__name">${esc(enemy.name)}</span><span class="codex-entry__role">${esc(enemy.role)}</span></button>`,
              )
              .join("")}
          </div>
          <article class="codex-detail">
            <span class="kicker">${selected.boss ? "ВЛАДЫКА АРЕНЫ" : "ДЕМОН"}</span>
            <h3>${esc(selected.name)}</h3>
            <div class="codex-detail__sub">${esc(selected.role)} · Угроза <span class="threat">${threat}</span></div>
            <p>${esc(selected.lore)}</p>
            <div class="codex-callout"><b>Тактика:</b> ${esc(selected.tactic)}</div>
            <div class="codex-facts">
              <div><span>Здоровье</span><b>${selected.health}</b></div>
              <div><span>Скорость</span><b>${selected.speed.toFixed(1)}</b></div>
              <div><span>Топливо пилы</span><b>${selected.chainsawCost}</b></div>
              <div><span>Glory Kill</span><b>${selected.gloryKillable ? "да" : "нет"}</b></div>
            </div>
            <h4>Слабые точки</h4><ul class="codex-list-plain">${weak}</ul>
            <h4>Добыча</h4><p class="codex-small">${esc(drops)}</p>
          </article>
        </div>`;
    } else if (tab === "weapons") {
      const list = CONTENT.weapons.list().sort((a, b) => a.slot - b.slot);
      if (!CONTENT.weapons.has(this.codexSelected.weapons)) this.codexSelected.weapons = "shotgun";
      const selected = CONTENT.weapons.get(this.codexSelected.weapons);
      const ammo = CONTENT.ammo[selected.ammoType];
      const rate = selected.auto ? `${selected.fireRate.toFixed(1)} выстр./с` : `1 / ${(1 / selected.fireRate).toFixed(2)} с (темп ${selected.fireRate.toFixed(2)}/с)`;
      body = `
        <div class="codex-layout">
          <div class="codex-list">
            ${list
              .map(
                (weapon) => `<button type="button" class="codex-entry ${weapon.id === selected.id ? "codex-entry--active" : ""}" data-codex-id="${weapon.id}">
                  <span class="codex-entry__name">${weapon.slot} · ${esc(weapon.name)}</span><span class="codex-entry__role">${esc(weapon.ammoType.toUpperCase())}</span></button>`,
              )
              .join("")}
          </div>
          <article class="codex-detail">
            <span class="kicker">ОРУЖИЕ · СЛОТ ${selected.slot}</span>
            <h3>${esc(selected.name)}</h3>
            <p>${esc(selected.description)}</p>
            <div class="codex-callout"><b>Тактика:</b> ${esc(selected.tactic)}</div>
            <div class="codex-facts">
              <div><span>Урон</span><b>${selected.damage}${selected.pellets > 1 ? ` × ${selected.pellets}` : ""}</b></div>
              <div><span>Темп</span><b>${esc(rate)}</b></div>
              <div><span>Боеприпас</span><b>${esc(ammo.name)} (${selected.ammoCost} за выстрел)</b></div>
              <div><span>Дальность</span><b>${selected.maxRange} м</b></div>
            </div>
            <h4>Альтернативный режим · ${esc(selected.alt.name)}</h4>
            <p>${esc(selected.alt.description)}</p>
            <div class="codex-small">Перезарядка: ${selected.alt.cooldown.toFixed(1)} с · Расход: ${selected.alt.ammoCost}</div>
          </article>
        </div>`;
    } else {
      const vega = CONTENT.npcs.get("vega");
      body = `
        <div class="codex-world">
          <article class="codex-detail codex-detail--wide">
            <span class="kicker">СОЮЗНИК · NPC</span>
            <h3>${esc(vega.name)} — ${esc(vega.role)}</h3>
            <p>${esc(vega.lore)}</p>
          </article>
          <div class="codex-world-grid">
            ${WORLD_CODEX.map(
              (entry) => `<article class="codex-detail"><h3>${esc(entry.title)}</h3><p>${esc(entry.text)}</p></article>`,
            ).join("")}
          </div>
        </div>`;
    }
    this.panelShell.innerHTML = `
      <div class="panel panel--codex">
        ${this.panelHeader("БАЗА ЗНАНИЙ", PANEL_TITLES.codex)}
        <div class="tabs" role="tablist">${tabs}</div>
        <div class="panel__body">${body}</div>
      </div>`;
  }

  private renderSkinsPanel(): void {
    const focusedSkin = this.gpFocus instanceof HTMLElement ? this.gpFocus.dataset.skin : undefined;
    const activeId = this.game.settings.value.skin;
    const skins = CONTENT.skins.list();
    const active = CONTENT.skins.has(activeId) ? CONTENT.skins.get(activeId) : skins[0];
    const cards = skins
      .map((skin) => {
        const selected = skin.id === activeId;
        const tags = skin.tags.map((tag) => `<span>${esc(tag)}</span>`).join("");
        return `
          <button type="button" class="skin-card ${selected ? "skin-card--active" : ""}" data-skin="${esc(skin.id)}"
            style="--skin-accent:${skin.accent};--skin-from:${skin.preview[0]};--skin-to:${skin.preview[1]}">
            <span class="skin-card__swatch" aria-hidden="true"><i></i></span>
            <span class="skin-card__content">
              <span class="skin-card__head">
                <strong>${esc(skin.name)}</strong>
                <em>${selected ? "АКТИВНА" : "ПРИМЕНИТЬ"}</em>
              </span>
              <span class="skin-card__tagline">${esc(skin.tagline)}</span>
              <span class="skin-card__desc">${esc(skin.description)}</span>
              <span class="skin-card__tags">${tags}</span>
            </span>
          </button>`;
      })
      .join("");
    this.panelShell.innerHTML = `
      <div class="panel panel--skins">
        ${this.panelHeader("ВИЗУАЛЬНЫЕ НАБОРЫ", PANEL_TITLES.skins)}
        <p class="panel__lead">Тема применяет палитру к существующим процедурным 3D-объектам, меняет цветокоррекцию текстур и освещение арен, а также может подключать новые glTF-модели героя, демонов и окружения.</p>
        <div class="skins-active">
          <span class="skins-active__dot" style="background:${active.accent}"></span>
          <div><b>Активная тема: ${esc(active.name)}</b><span>${esc(active.tagline)}</span></div>
        </div>
        <div class="panel__body">
          <div class="skin-grid">${cards}</div>
          <p class="panel__note">Выбор сохраняется в настройках и применяется сразу. В главном меню сцена перестраивается с новыми моделями; в паузе палитра, освещение и текстуры обновляются мгновенно, а glTF-модели демонов и препятствий подключаются при следующей загрузке арены. Новые темы и GLB-ассеты добавляются через <code>SKINS</code> и <code>MODEL_ASSETS</code> в <code>content/skins.ts</code>; модели собираются скриптом <code>tools/blender/generate_models.py</code>.</p>
        </div>
      </div>`;
    if (focusedSkin) {
      const card = this.panelShell.querySelector<HTMLElement>(`.skin-card[data-skin="${focusedSkin}"]`);
      if (card) this.setGamepadFocus(card);
    }
  }

  private ratingBadge(rating: ArenaRating | undefined): string {
    if (!rating) return `<span class="rating-badge rating-badge--locked">—</span>`;
    return `<span class="rating-badge rating-badge--${rating.toLowerCase()}">${rating}</span>`;
  }

  private renderMasterPanel(): void {
    const save = this.game.save.value;
    const missions = CONTENT.missions.list();
    const groups = missions.map((mission) => {
      const rows = mission.arenas
        .map((arena) => {
          const rating = save.bestRatings[arena.id];
          const unlocked = Boolean(rating);
          const play = unlocked
            ? `<button type="button" class="btn btn--small" data-master="${esc(arena.id)}">ИГРАТЬ</button>`
            : `<span class="master-lock">НЕ ОТКРЫТО · пройдите в кампании</span>`;
          return `
            <div class="master-row ${unlocked ? "" : "master-row--locked"}">
              ${this.ratingBadge(rating)}
              <span class="master-row__name">${esc(arena.name)}</span>
              <span class="master-row__hint">${esc(arena.theme === "tech" ? "ОАК · tech" : arena.theme === "hell" ? "Пекло" : arena.theme === "throne" ? "Цитадель" : "Литейная")}</span>
              ${play}
            </div>`;
        })
        .join("");
      return `<div class="master-mission"><h3 class="master-mission__title">${esc(mission.title)}</h3>${rows}</div>`;
    }).join("");

    this.panelShell.innerHTML = `
      <div class="panel panel--master">
        ${this.panelHeader("ПОВТОР АРЕН", PANEL_TITLES.master)}
        <p class="panel__lead">Пройденные арены можно переигрывать как мастер-уровни: демоны получают +30% здоровья и +12% скорости, а рейтинг и очки арсенала переписываются на лучший результат. Прогресс кампании при этом не двигается.</p>
        <div class="master-strip" id="master-strip">
          <span>РЕЙТИНГ</span><span>S — образцово</span><span>A — отлично</span><span>B — норма</span><span>C — пройдено</span>
        </div>
        <div class="panel__body master-list">${groups}</div>
      </div>`;
  }

  private renderControlsPanel(): void {
    const rows: [string, string, string, string][] = [
      ["Движение", "W A S D", "Левый стик", "Левый стик"],
      ["Обзор", "Мышь", "Правый стик", "Свайп справа"],
      ["Огонь", "ЛКМ", "RT", "ОГОНЬ"],
      ["Alt-fire", "ПКМ", "LT", "ALT"],
      ["Прыжок / двойной", "Space", "A", "ПРЫЖОК"],
      ["Рывок (2 заряда)", "Shift", "B", "РЫВОК"],
      ["Glory Kill / действие", "E", "R3 (нажатие стика)", "GLORY / ВЕГА"],
      ["Кровавый удар (2 заряда)", "E без цели", "R3 без цели", "GLORY → УДАР"],
      ["Бензопила", "C", "X", "ПИЛА"],
      ["Огнемёт", "R", "Y", "ОГНЁМ"],
      ["Колесо оружия", "Q или Tab (удерживать)", "RB (удерживать)", "КОЛЕСО (удерживать + вести)"],
      ["Смена оружия", "1–5, колесо мыши; Q — прошлое", "RB (короткое нажатие)", "СМЕНА"],
      ["Пауза", "Esc", "Start", "II"],
      ["Меню и настройки", "Tab / Enter / Esc", "D-pad/стик · A · B · LB/RB", "Касание"],
    ];
    this.panelShell.innerHTML = `
      <div class="panel panel--controls">
        ${this.panelHeader("РАСКЛАДКА", PANEL_TITLES.controls)}
        <div class="panel__body">
          <div class="controls-table-wrap">
            <table class="controls-table">
              <thead><tr><th>Действие</th><th>Клавиатура и мышь</th><th>Геймпад</th><th>Тачскрин</th></tr></thead>
              <tbody>
                ${rows.map((row) => `<tr><td>${esc(row[0])}</td><td><kbd>${esc(row[1])}</kbd></td><td><kbd>${esc(row[2])}</kbd></td><td>${esc(row[3])}</td></tr>`).join("")}
              </tbody>
            </table>
          </div>
          <div class="controls-notes">
            <div><h4>Бой</h4><p>Дробовик добивает оглушённых, Тяжёлая пушка точным выстрелом ломает орудия Манкубуса, Супердробовик крюком подтягивает к цели без урона. Огнемёт роняет броню, бензопила — патроны. Glory Kill даёт аптечки и ползаряда Кровавого удара.</p></div>
            <div><h4>Кровавый удар</h4><p>Каждые два Glory Kill дают заряд. Когда заряды готовы, E / R3 / УДАР без цели добивания выпускает круговую волну 360°: внутренний круг убивает, ломает слабые точки и роняет аптечки, внешний — наносит меньший урон, добивает лёгких демонов и сбивает атаку, но аптечки не роняет. Заряд тратится только при попадании по демону или Горнилу; в пустоту E / R3 / УДАР делает слабый удар рукой. Бензопила его не заряжает.</p></div>
            <div><h4>Мобильность</h4><p>Рывок с двумя зарядами не даёт кадров неуязвимости; двойной прыжок и мантл помогают забираться на укрытия. Колесо оружия замедляет время. Короткое нажатие колеса переключает на предыдущий ствол.</p></div>
            <div><h4>Границы арсенала</h4><p>В игре пять основных стволов и один alt-режим на ствол. Equipment Launcher (гранаты/лёд), Ballista, Chaingun, BFG и Crucible в эту версию не входят; LB на геймпаде не используется.</p></div>
            <div><h4>Бензопила</h4><p>Имп и зомби — 1 топливо, Какодемон, Рыцарь Ада и Манкубус — 3. После полного опустошения первая единица восстанавливается примерно за 20 секунд.</p></div>
            <div><h4>Геймпад</h4><p>Подключите контроллер и нажмите любую кнопку. Поддерживаются вибрация и горячее подключение. Чувствительность и инверсия оси Y — в настройках.</p></div>
            <div><h4>Интерфейс с геймпада</h4><p>D-pad или левый стик — переход по пунктам, A — выбрать/переключить, B — назад, LB/RB — вкладки настроек и кодекса. В настройках D-pad влево/вправо меняет значение слайдера, списка или переключателя. Start — пауза и возобновление.</p></div>
          </div>
        </div>
      </div>`;
  }

  private renderChangelogPanel(): void {
    const releases = CHANGELOG_RELEASES.map((release, index) => {
      const changes = release.changes
        .map(
          (change) => `<li class="release-change release-change--${change.kind}">
            <span class="release-tag release-tag--${change.kind}">${CHANGE_LABELS[change.kind]}</span>
            <p>${esc(change.text)}</p>
          </li>`,
        )
        .join("");
      return `<article class="release-card ${index === 0 ? "release-card--latest" : ""}">
        <header class="release-card__head">
          <div>
            <span class="kicker">${index === 0 ? "ТЕКУЩАЯ ВЕРСИЯ" : "РЕЛИЗ"}</span>
            <h3>v${esc(release.version)} · ${esc(release.title)}</h3>
          </div>
          <time class="release-card__date" datetime="${esc(release.date)}">${esc(release.date)}</time>
        </header>
        <ul class="release-list">${changes}</ul>
      </article>`;
    }).join("");
    this.panelShell.innerHTML = `
      <div class="panel panel--changelog">
        ${this.panelHeader("ИСТОРИЯ ОБНОВЛЕНИЙ", PANEL_TITLES.changelog)}
        <p class="panel__lead">Ключевые изменения ETERNAL FRONTIER по версиям. Полная история проекта — в CHANGELOG.md.</p>
        <div class="panel__body release-stack">${releases}</div>
      </div>`;
  }

  private renderCreditsPanel(): void {
    const c = CREDITS;
    const links = c.creator.links
      .map(
        (link) =>
          `<a class="credits-link" href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${esc(link.label)} <span aria-hidden="true">↗</span></a>`,
      )
      .join("");
    const tech = c.technologies
      .map((item) => `<li><b>${esc(item.name)}</b><span>${esc(item.detail)}</span></li>`)
      .join("");
    const thanks = c.thanks.map((line) => `<li>${esc(line)}</li>`).join("");
    this.panelShell.innerHTML = `
      <div class="panel panel--credits">
        ${this.panelHeader("АВТОРЫ И ТЕХНОЛОГИИ", PANEL_TITLES.credits)}
        <div class="credits-hero">
          <div class="credits-monogram" aria-hidden="true">D0R</div>
          <div class="credits-hero__body">
            <span class="kicker">СОЗДАТЕЛЬ ПРОЕКТА</span>
            <h3>${esc(c.creator.name)} <em>${esc(c.creator.alias)}</em></h3>
            <div class="credits-role">${esc(c.creator.role)}</div>
            <p>${esc(c.creator.bio)}</p>
            <div class="credits-links">${links}</div>
          </div>
        </div>
        <div class="credits-grid">
          <section class="credits-card credits-card--wide">
            <h4>Технологии</h4>
            <ul class="credits-tech">${tech}</ul>
          </section>
          <section class="credits-card">
            <h4>Вдохновение</h4>
            <p><b>${esc(c.inspiration.title)}</b><br /><span class="credits-muted">${esc(c.inspiration.owner)}</span></p>
            <p class="credits-muted">${esc(c.inspiration.note)}</p>
          </section>
          <section class="credits-card">
            <h4>Ассеты и звук</h4>
            <p>${esc(c.assets)}</p>
          </section>
          <section class="credits-card credits-card--wide">
            <h4>Благодарности</h4>
            <ul class="credits-thanks">${thanks}</ul>
          </section>
        </div>
        <p class="credits-footer">Версия ${esc(CHANGELOG_RELEASES[0]?.version ?? "")} · ETERNAL FRONTIER — фанатский проект. Тексты также лежат в CREDITS.md и CHANGELOG.md репозитория.</p>
      </div>`;
  }

  // -------------------------------------------------------------------------
  // Transient HUD events
  // -------------------------------------------------------------------------

  private pushToast(text: string, tone: "info" | "warn" | "good", duration = 3200): void {
    const node = document.createElement("div");
    node.className = `toast toast--${tone}`;
    node.textContent = text;
    this.hudToasts.appendChild(node);
    while (this.hudToasts.children.length > 4) this.hudToasts.firstElementChild?.remove();
    window.setTimeout(() => node.remove(), duration);
  }

  private pushFeed(text: string, tone: string, points?: number): void {
    const node = document.createElement("div");
    node.className = `feed-item feed-item--${tone}`;
    const label = document.createElement("span");
    label.textContent = text;
    node.appendChild(label);
    if (points) {
      const pts = document.createElement("b");
      pts.textContent = `+${points}`;
      node.appendChild(pts);
    }
    this.hudFeed.appendChild(node);
    while (this.hudFeed.children.length > 6) this.hudFeed.firstElementChild?.remove();
    window.setTimeout(() => node.remove(), 4200);
  }

  private pushSubtitle(speaker: string, text: string, duration: number): void {
    this.subtitleQueue.push({ speaker, text, remaining: duration });
    if (!this.subtitleCurrent) this.advanceSubtitle();
  }

  private advanceSubtitle(): void {
    const next = this.subtitleQueue.shift() ?? null;
    this.subtitleCurrent = next;
    if (!next) {
      this.hudSubtitle.classList.remove("subtitle--show");
      return;
    }
    this.hudSubtitleSpeaker.textContent = next.speaker;
    this.hudSubtitleText.textContent = next.text;
    this.hudSubtitle.classList.add("subtitle--show");
  }

  private flashHitmarker(weak: boolean, kill: boolean): void {
    this.hudHitmarker.classList.remove("hitmarker--show", "hitmarker--weak", "hitmarker--kill");
    // Force style flush so rapid hits retrigger the CSS animation.
    void this.hudHitmarker.offsetWidth;
    this.hudHitmarker.classList.add("hitmarker--show");
    if (kill) this.hudHitmarker.classList.add("hitmarker--kill");
    else if (weak) this.hudHitmarker.classList.add("hitmarker--weak");
    if (this.hitmarkerTimer !== null) window.clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = window.setTimeout(() => {
      this.hudHitmarker.classList.remove("hitmarker--show", "hitmarker--weak", "hitmarker--kill");
      this.hitmarkerTimer = null;
    }, kill ? 260 : 150);
  }

  private flashScreenBlood(strength: number): void {
    const overlay = this.hudBlood;
    overlay.style.setProperty("--blood-strength", Math.max(0.18, Math.min(1, strength)).toFixed(2));
    overlay.classList.remove("is-active");
    void overlay.offsetWidth;
    overlay.classList.add("is-active");
    if (this.bloodTimer !== null) window.clearTimeout(this.bloodTimer);
    this.bloodTimer = window.setTimeout(() => {
      overlay.classList.remove("is-active");
      this.bloodTimer = null;
    }, 1400);
  }

  private onDamageTaken(angle: number, amount: number): void {
    const flash = this.hudDamage;
    flash.classList.remove("is-active");
    void flash.offsetWidth;
    flash.classList.add("is-active");
    this.flashScreenBlood(Math.min(0.45, 0.18 + amount / 130));
    const arrow = document.createElement("div");
    arrow.className = "damage-arrow";
    arrow.style.transform = `rotate(${angle}rad)`;
    arrow.innerHTML = `<i style="opacity:${Math.min(1, 0.45 + amount / 40)}"></i>`;
    this.damageDirs.appendChild(arrow);
    window.setTimeout(() => arrow.remove(), 950);

    if (this.game.settings.value.vibration && amount > 0.5) {
      this.game.input.rumble(Math.min(0.8, 0.3 + amount / 50), 0.25, 120);
    }
  }

  private setObjective(title: string, detail: string): void {
    this.setText(this.hudObjectiveTitle, title);
    this.setText(this.hudObjectiveDetail, detail);
  }

  private setBoss(info: { name: string; hp: number; max: number } | null): void {
    if (!info) {
      this.hudBoss.classList.remove("hud__boss--show");
      this.lastBossKey = "";
      return;
    }
    const pct = Math.max(0, Math.min(100, (info.hp / Math.max(1, info.max)) * 100));
    const key = `${info.name}|${Math.ceil(pct * 2)}`;
    if (key !== this.lastBossKey) {
      this.lastBossKey = key;
      this.bossName.textContent = info.name;
      this.bossFill.style.width = `${pct}%`;
      this.hudBoss.classList.toggle("hud__boss--critical", pct < 28);
    }
    this.hudBoss.classList.add("hud__boss--show");
  }

  // -------------------------------------------------------------------------
  // Weapon wheel
  // -------------------------------------------------------------------------

  setWeaponWheel(open: boolean, defs: WeaponDef[], selectedId: WeaponId, currentId: WeaponId): void {
    if (!open) {
      if (this.wheelVisible) {
        this.wheelVisible = false;
        this.wheelRoot.classList.remove("weapon-wheel--show");
        this.hud.classList.remove("hud--wheel-open");
      }
      return;
    }
    if (!this.wheelRoot.classList.contains("weapon-wheel--show")) {
      this.wheelVisible = true;
      this.wheelRoot.classList.add("weapon-wheel--show");
      this.hud.classList.add("hud--wheel-open");
    }
    const signature = defs.map((d) => d.id).join(",");
    if (signature !== this.wheelSignature || this.wheelItemEls.size !== defs.length) {
      this.wheelSignature = signature;
      this.wheelRing.innerHTML = "";
      this.wheelItemEls.clear();
      const radius = Math.max(118, Math.min(188, Math.min(window.innerWidth * 0.216, window.innerHeight * 0.285)));
      defs.forEach((def, index) => {
        const angle = -Math.PI / 2 + (index / Math.max(1, defs.length)) * Math.PI * 2;
        const item = document.createElement("div");
        item.className = "wheel-item";
        item.dataset.wheelId = def.id;
        item.style.left = `calc(50% + ${Math.cos(angle) * radius}px)`;
        item.style.top = `calc(50% + ${Math.sin(angle) * radius}px)`;
        item.innerHTML = `<span class="wheel-item__slot">${def.slot}</span><span class="wheel-item__name">${esc(def.shortName)}</span>`;
        this.wheelRing.appendChild(item);
        this.wheelItemEls.set(def.id, item);
      });
    }
    this.wheelItemEls.forEach((el, id) => {
      el.classList.toggle("wheel-item--selected", id === selectedId);
      el.classList.toggle("wheel-item--equipped", id === currentId);
    });
    const selected = defs.find((d) => d.id === selectedId) ?? defs[0];
    if (selected) {
      this.setText(this.el("wheel-center-name"), selected.name);
      this.setText(this.el("wheel-center-alt"), `ALT-FIRE · ${selected.alt.name}`);
      this.setText(this.el("wheel-center-desc"), selected.alt.description);
    }
    const hint = this.el("wheel-hint");
    this.setText(
      hint,
      this.touchActive
        ? "Ведите пальцем, удерживая КОЛЕСО · отпустите для выбора"
        : "Ведите мышь или стик к стволу · отпустите для выбора",
    );
  }

  // -------------------------------------------------------------------------
  // HUD build helpers
  // -------------------------------------------------------------------------

  private buildWeaponChips(): void {
    const defs = CONTENT.weapons.list().sort((a, b) => a.slot - b.slot);
    this.hudWeaponChips.innerHTML = "";
    this.weaponChipEls.clear();
    for (const def of defs) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.tabIndex = -1;
      chip.className = "weapon-chip";
      chip.dataset.weapon = def.id;
      chip.title = def.name;
      chip.innerHTML = `<span class="weapon-chip__slot">${def.slot}</span><span class="weapon-chip__name">${esc(def.shortName)}</span>`;
      this.hudWeaponChips.appendChild(chip);
      this.weaponChipEls.set(def.id, chip);
    }
  }

  private buildPips(): void {
    const dash = Array.from({ length: 2 }, () => `<span class="pip"><i></i></span>`).join("");
    this.hudDashPips.innerHTML = dash;
    this.hudSawPips.innerHTML = Array.from({ length: 3 }, () => `<span class="pip"><i></i></span>`).join("");
  }

  // -------------------------------------------------------------------------
  // Per-frame HUD update
  // -------------------------------------------------------------------------

  updateHUD(dt: number): void {
    this.syncTouchVisibility();
    this.updateTransients(dt);
    if (!this.hudVisible || this.lastOverlay !== "none") return;

    const game = this.game;
    const player = game.player;
    const weapons = game.weapons;
    const enc = game.encounter;
    const settings = game.settings.value;

    // Health / armor.
    const hp = Math.max(0, Math.ceil(player.health));
    this.setText(this.hudHealth, `${hp}`);
    const hpPct = Math.max(0, Math.min(100, (player.health / Math.max(1, player.maxHealth)) * 100));
    this.hudHealthFill.style.width = `${hpPct}%`;
    this.hudHealthFill.classList.toggle("is-low", hpPct <= 30);
    const armor = Math.max(0, Math.ceil(player.armor));
    this.setText(this.hudArmor, `${armor}`);
    const armorPct = Math.max(0, Math.min(100, (player.armor / Math.max(1, player.maxArmor)) * 100));
    this.hudArmorFill.style.width = `${armorPct}%`;
    const lowOpacity = hpPct < 38 ? (1 - hpPct / 38) * 0.85 : 0;
    this.hudLowHealth.style.opacity = lowOpacity.toFixed(2);

    // Tokens / FPS.
    const tokenText = `${game.save.value.tokens}`;
    if (tokenText !== this.lastTokens) {
      this.lastTokens = tokenText;
      this.hudTokens.textContent = tokenText;
    }
    const fpsText = settings.showFps ? `${game.fps} FPS` : "";
    if (fpsText !== this.lastFpsText) {
      this.lastFpsText = fpsText;
      this.hudFps.textContent = fpsText;
    }

    this.updateWeaponHud();
    this.updateAbilityHud();
    this.updatePromptAndCombo();
    this.updateWheelHintTouch();
    this.updatePointerHint();

    // Subtitle display is driven by the transient timer above; keep the boss bar synced for pause-safe HUD.
    const boss = enc.boss;
    if (!boss || !boss.alive) {
      if (this.hudBoss.classList.contains("hud__boss--show") && enc.state !== "active") this.setBoss(null);
    }
  }

  private updateWeaponHud(): void {
    const weapons = this.game.weapons;
    const def = weapons.currentDef;
    const ammoMax = weapons.getMaxAmmo(def.ammoType);
    const ammo = Math.floor(weapons.ammo[def.ammoType]);
    const unlocked = new Set(weapons.getUnlockedDefs().map((d) => d.id));
    const altCd = weapons.getAltCooldown(def.id);
    const key = `${def.id}|${ammo}|${ammoMax}|${unlocked.size}|${ammo < def.ammoCost ? 1 : 0}|${altCd > 0 ? Math.ceil(altCd * 20) : 0}`;
    if (key !== this.lastWeaponHud) {
      this.lastWeaponHud = key;
      this.hudWeaponName.textContent = def.name;
      this.hudAmmo.textContent = `${ammo}`;
      this.hudAmmoMax.textContent = `/ ${ammoMax}`;
      this.hudAmmoType.textContent = CONTENT.ammo[def.ammoType].short;
      this.hudAmmo.classList.toggle("is-low", ammo < def.ammoCost);
      this.hudAltName.textContent = def.alt.name;
      const cdPct = Math.max(0, Math.min(1, altCd / Math.max(0.1, def.alt.cooldown)));
      this.hudAlt.style.setProperty("--alt-cd", `${cdPct * 100}%`);
      this.hudAlt.classList.toggle("is-cooling", altCd > 0);
    }
    this.hudAltCd.style.width = `${Math.max(0, Math.min(1, altCd / Math.max(0.1, def.alt.cooldown))) * 100}%`;
    // Chips reflect unlocked and current state.
    for (const [id, chip] of this.weaponChipEls) {
      chip.classList.toggle("weapon-chip--unlocked", unlocked.has(id));
      chip.classList.toggle("weapon-chip--current", id === def.id);
    }
  }

  private updateAbilityHud(): void {
    const player = this.game.player;
    // Dash pip fill: ready charges full, next charging pip partially filled.
    const dashKey = `${player.dashCharges}|${Math.round((player.dashCharges < 2 ? player.dashProgress / Math.max(0.1, player.dashRecharge) : 0) * 20)}`;
    if (dashKey !== this.lastDashKey) {
      this.lastDashKey = dashKey;
      const pips = this.hudDashPips.querySelectorAll<HTMLElement>(".pip > i");
      pips.forEach((pip, index) => {
        let fill = index < player.dashCharges ? 1 : 0;
        if (index === player.dashCharges && player.dashCharges < 2) {
          fill = Math.max(0, Math.min(1, player.dashProgress / Math.max(0.1, player.dashRecharge)));
        }
        pip.style.width = `${fill * 100}%`;
      });
    }
    const fuel = Math.max(0, Math.min(player.maxChainsawFuel, player.chainsawFuel));
    const refuel = Math.max(0, Math.min(1, player.chainsawRefuel));
    const sawKey = `${fuel}|${Math.round(refuel * 50)}`;
    if (sawKey !== this.lastSawKey) {
      this.lastSawKey = sawKey;
      this.hudSawPips.querySelectorAll<HTMLElement>(".pip > i").forEach((pip, index) => {
        let pct = index < fuel ? 100 : 0;
        if (fuel <= 0 && index === 0) pct = refuel * 100;
        pip.style.width = `${pct}%`;
      });
    }
    const flameFrac = player.flameCooldownMax > 0 ? 1 - Math.max(0, Math.min(1, player.flameCooldown / player.flameCooldownMax)) : 1;
    const flameKey = `${Math.round(flameFrac * 40)}`;
    if (flameKey !== this.lastFlameKey) {
      this.lastFlameKey = flameKey;
      this.hudFlameFill.style.width = `${flameFrac * 100}%`;
      this.hudFlameFill.parentElement?.classList.toggle("is-ready", flameFrac >= 1);
    }
    const punchCharge = Math.max(0, Math.min(2, Math.round(player.bloodPunch)));
    const punchKey = `${punchCharge}`;
    if (punchKey !== this.lastPunchKey) {
      this.lastPunchKey = punchKey;
      const ability = this.el("ability-punch");
      ability.classList.toggle("is-charged", punchCharge >= 2);
      ability.classList.toggle("is-half", punchCharge === 1);
      for (let i = 0; i < 2; i++) {
        const fill = this.el(`hud-punch-fill-${i}`);
        fill.style.width = i < punchCharge ? "100%" : "0%";
      }
    }
  }

  private updatePromptAndCombo(): void {
    const game = this.game;
    const enc = game.encounter;
    let prompt = "";
    let contextMode: "glory" | "punch" | "interact" = "glory";
    if (game.world && enc.state === "active") {
      const prompts = game.abilities.prompts(game.player, {
        world: game.world,
        enemies: enc.enemies,
        nest: enc.nest,
        npc: enc.npc,
      });
      // Single context action, same priority as AbilitySystem: Glory Kill > VEGA terminal > Blood Punch.
      if (prompts.glory) {
        contextMode = "glory";
        prompt = this.touchActive ? "GLORY KILL" : "E · GLORY KILL";
      } else if (prompts.interactLabel) {
        contextMode = "interact";
        prompt = this.touchActive ? prompts.interactLabel : `E · ${prompts.interactLabel}`;
      } else if (prompts.bloodPunch) {
        contextMode = "punch";
        prompt = this.touchActive ? "УДАР" : "E · КРОВАВЫЙ УДАР";
      }
    }
    this.touch.setContextMode(contextMode);
    if (prompt !== this.lastPrompt) {
      this.lastPrompt = prompt;
      this.setText(this.hudPrompt, prompt);
      this.hudPrompt.classList.toggle("prompt--show", prompt.length > 0);
    }

    const showCombo = enc.combo >= 2 && enc.comboTimer > 0;
    const comboKey = showCombo ? `${enc.combo}|${enc.score}` : "";
    if (comboKey !== this.lastComboKey) {
      this.lastComboKey = comboKey;
      this.hudCombo.classList.toggle("hud__combo--show", showCombo);
      if (showCombo) {
        this.hudComboCount.textContent = `×${enc.combo}`;
        this.hudScore.textContent = `${enc.score}`;
      }
    }
    if (showCombo) {
      this.hudComboTimer.style.width = `${Math.max(0, Math.min(1, enc.comboTimer / 3.2)) * 100}%`;
    }
  }

  private updateWheelHintTouch(): void {
    if (!this.wheelVisible) return;
    const hint = this.el("wheel-hint");
    this.setText(
      hint,
      this.touchActive
        ? "Ведите пальцем, удерживая КОЛЕСО · отпустите для выбора"
        : "Ведите мышь или стик к стволу · отпустите для выбора",
    );
    this.setText(this.el("wheel-header"), "АРСЕНАЛ");
  }

  private updatePointerHint(): void {
    const game = this.game;
    const show =
      game.state === "playing" &&
      !this.touchActive &&
      !game.input.pointerLocked &&
      !game.wheelOpen;
    this.hudPointerHint.classList.toggle("pointer-hint--show", show);
  }

  private updateTransients(dt: number): void {
    if (this.briefingUntil > 0 && performance.now() >= this.briefingUntil) {
      this.briefingUntil = 0;
      this.hudBriefing.classList.remove("briefing--show");
    }
    const sub = this.subtitleCurrent;
    if (sub) {
      sub.remaining -= dt;
      if (sub.remaining <= 0) this.advanceSubtitle();
    } else if (this.subtitleQueue.length > 0) {
      this.advanceSubtitle();
    }
  }

  // -------------------------------------------------------------------------
  // Settings / visual sync
  // -------------------------------------------------------------------------

  private applyVisualSettings(): void {
    const s = this.game.settings.value;
    this.root.style.setProperty("--crosshair-color", s.crosshairColor);
    this.root.style.setProperty("--crosshair-size", `${s.crosshairSize}`);
    this.touchActive = shouldUseTouchControls(s);
    this.root.classList.toggle("touch-ui", this.touchActive);
    document.getElementById("app")?.classList.toggle("touch-ui", this.touchActive);
    this.syncTouchVisibility();
    if (this.panel === "settings") {
      // Ensure the color output text follows native picker changes.
      const output = this.panelShell.querySelector<HTMLOutputElement>('.setting-row--color output');
      if (output) output.textContent = s.crosshairColor.toUpperCase();
    }
  }

  private syncTouchVisibility(): void {
    const active = this.touchActive && this.game.state === "playing" && this.lastOverlay === "none" && !this.panel;
    this.touch.setVisible(active);
    this.root.classList.toggle("touch-ui", this.touchActive);
  }

  /** Called by Game after state transitions so the touch overlay follows gameplay state. */
  refreshTouchVisibility(): void {
    this.touchActive = shouldUseTouchControls(this.game.settings.value);
    this.applyVisualSettings();
  }

  // -------------------------------------------------------------------------
  // Gamepad UI navigation (menus, settings, arsenal, codex, overlays)
  // -------------------------------------------------------------------------

  private readUiGamepad(): UiGamepadState | null {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return null;
    let pad: Gamepad | null = null;
    for (const candidate of navigator.getGamepads()) {
      if (candidate && candidate.connected) {
        pad = candidate;
        break;
      }
    }
    if (!pad) return null;
    const pressed = (index: number): boolean => {
      const button = pad!.buttons[index];
      return Boolean(button && (button.pressed || button.value > 0.5));
    };
    const ax = pad.axes[0] ?? 0;
    const ay = pad.axes[1] ?? 0;
    let dir: UiDirection | null = null;
    if (pressed(12) || ay < -0.55) dir = "up";
    else if (pressed(13) || ay > 0.55) dir = "down";
    else if (pressed(14) || ax < -0.55) dir = "left";
    else if (pressed(15) || ax > 0.55) dir = "right";
    return {
      a: pressed(0),
      b: pressed(1),
      start: pressed(9),
      lb: pressed(4),
      rb: pressed(5),
      dir,
    };
  }

  private readonly pollGamepadUi = (): void => {
    this.gpRaf = window.requestAnimationFrame(this.pollGamepadUi);
    const gp = this.readUiGamepad();
    if (!gp || this.game.state === "playing") {
      this.gpPrev = gp ? { ...gp } : { ...EMPTY_UI_GAMEPAD };
      this.gpDirActive = null;
      this.gpNextRepeat = 0;
      if (!gp) this.clearGpFocus();
      return;
    }
    const prev = this.gpPrev;
    this.gpPrev = { ...gp };
    const now = performance.now();

    if (gp.lb && !prev.lb) this.cycleGamepadTab(-1);
    if (gp.rb && !prev.rb) this.cycleGamepadTab(1);

    if (gp.dir) {
      if (gp.dir !== this.gpDirActive) {
        this.gpDirActive = gp.dir;
        this.gpNextRepeat = now + 380;
        this.handleGamepadDirection(gp.dir, false);
      } else if (now >= this.gpNextRepeat) {
        this.gpNextRepeat =
          now + (this.gpFocus instanceof HTMLInputElement && this.gpFocus.type === "range" ? 85 : 135);
        this.handleGamepadDirection(gp.dir, true);
      }
    } else {
      this.gpDirActive = null;
      this.gpNextRepeat = 0;
    }

    if (gp.a && !prev.a) this.activateGamepadFocus();
    if (gp.b && !prev.b) this.gamepadBack();
    if (gp.start && !prev.start) this.gamepadStart();
  };

  private clearGpFocus(): void {
    this.gpFocus?.classList.remove("gp-focus");
    this.gpFocus = null;
  }

  private gamepadContainer(): HTMLElement | null {
    if (this.panel) return this.panelShell;
    switch (this.lastOverlay) {
      case "menu":
        return this.screenMenu;
      case "paused":
        return this.screenPause;
      case "dead":
        return this.screenDeath;
      case "cleared":
        return this.screenCleared;
      case "victory":
        return this.screenVictory;
      default:
        return null;
    }
  }

  private gamepadElementRect(el: HTMLElement): { cx: number; cy: number } | null {
    let target: Element = el;
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      target = el.closest(".setting-row")?.querySelector(".toggle-pill") ?? el;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  }

  private isGamepadFocusable(el: HTMLElement, container: HTMLElement): boolean {
    if (!container.contains(el)) return false;
    if ((el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el instanceof HTMLSelectElement) && el.disabled) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === "none") return false;
    if (el instanceof HTMLInputElement && el.type === "checkbox") {
      return Boolean(this.gamepadElementRect(el));
    }
    if (style.visibility === "hidden") return false;
    return Boolean(this.gamepadElementRect(el));
  }

  private gamepadFocusables(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>("button, input, select")).filter((el) =>
      this.isGamepadFocusable(el, container),
    );
  }

  private defaultGamepadFocus(container: HTMLElement): HTMLElement | null {
    const firstEnabled = (selector: string): HTMLElement | null => {
      const el = container.querySelector<HTMLElement>(selector);
      return el && this.isGamepadFocusable(el, container) ? el : null;
    };
    if (this.panel) {
      switch (this.panel) {
        case "settings":
          return (
            firstEnabled(".panel__body [data-setting]") ??
            firstEnabled(".tab--active") ??
            this.gamepadFocusables(container)[0] ??
            null
          );
        case "codex":
          return (
            firstEnabled(".tab--active") ??
            firstEnabled(".codex-entry--active") ??
            this.gamepadFocusables(container)[0] ??
            null
          );
        case "skins":
          return (
            firstEnabled(".skin-card--active") ??
            firstEnabled("[data-skin]") ??
            firstEnabled("#panel-back") ??
            null
          );
        case "arsenal":
          return (
            firstEnabled("[data-upgrade]:not([disabled])") ??
            this.gamepadFocusables(container)[0] ??
            null
          );
        case "confirm":
          return firstEnabled("#confirm-yes") ?? this.gamepadFocusables(container)[0] ?? null;
        case "master":
          return (
            firstEnabled("[data-master]") ??
            firstEnabled("#panel-back") ??
            this.gamepadFocusables(container)[0] ??
            null
          );
        case "controls":
        case "changelog":
        case "credits":
          return firstEnabled("#panel-back") ?? this.gamepadFocusables(container)[0] ?? null;
      }
    }
    switch (this.lastOverlay) {
      case "menu":
        return firstEnabled("#menu-continue:not([disabled])") ?? firstEnabled("#menu-new") ?? null;
      case "paused":
        return firstEnabled("#pause-resume") ?? null;
      case "dead":
        return firstEnabled("#death-retry") ?? null;
      case "cleared":
        return firstEnabled("#cleared-continue") ?? null;
      case "victory":
        return firstEnabled("#victory-new") ?? null;
      default:
        return null;
    }
  }

  private setGamepadFocus(el: HTMLElement): void {
    if (this.gpFocus !== el) this.gpFocus?.classList.remove("gp-focus");
    this.gpFocus = el;
    el.classList.add("gp-focus");
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  private ensureGamepadFocus(container: HTMLElement): HTMLElement | null {
    const current = this.gpFocus;
    if (current && this.isGamepadFocusable(current, container)) return current;
    const active = document.activeElement;
    const next =
      active instanceof HTMLElement && this.isGamepadFocusable(active, container)
        ? active
        : this.defaultGamepadFocus(container);
    if (!next) {
      this.clearGpFocus();
      return null;
    }
    this.setGamepadFocus(next);
    return next;
  }

  private adjustGamepadRange(input: HTMLInputElement, direction: number): void {
    const min = Number.isFinite(Number(input.min)) ? Number(input.min) : 0;
    const max = Number.isFinite(Number(input.max)) ? Number(input.max) : 100;
    const step = Number(input.step) > 0 ? Number(input.step) : 0.05;
    const current = Number(input.value);
    const next = Math.min(max, Math.max(min, current + direction * step));
    if (next === current) return;
    input.value = String(next);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  private adjustGamepadSelect(select: HTMLSelectElement, direction: number): void {
    const next = Math.min(select.options.length - 1, Math.max(0, select.selectedIndex + direction));
    if (next === select.selectedIndex) return;
    select.selectedIndex = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  private handleGamepadDirection(dir: UiDirection, repeat: boolean): void {
    const container = this.gamepadContainer();
    if (!container) return;
    const focused =
      this.gpFocus && this.isGamepadFocusable(this.gpFocus, container)
        ? this.gpFocus
        : document.activeElement instanceof HTMLElement &&
            this.isGamepadFocusable(document.activeElement, container)
          ? document.activeElement
          : null;
    if (!focused) {
      // First D-pad/stick press just establishes focus in a freshly opened panel.
      this.ensureGamepadFocus(container);
      return;
    }
    const current = this.ensureGamepadFocus(container);
    if (!current) return;
    const horizontal = dir === "left" || dir === "right";
    const sign = dir === "right" || dir === "down" ? 1 : -1;

    if (current instanceof HTMLInputElement && current.type === "range" && horizontal) {
      this.adjustGamepadRange(current, sign);
      return;
    }
    if (current instanceof HTMLSelectElement && horizontal) {
      this.adjustGamepadSelect(current, sign);
      return;
    }
    if (current instanceof HTMLInputElement && current.type === "checkbox" && horizontal) {
      if (!repeat) current.click();
      return;
    }

    const currentRect = this.gamepadElementRect(current);
    if (!currentRect) return;
    const dx = dir === "left" ? -1 : dir === "right" ? 1 : 0;
    const dy = dir === "up" ? -1 : dir === "down" ? 1 : 0;
    const currentIsTab = current.matches("[data-ptab],[data-codex-tab]");
    let best: HTMLElement | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const candidate of this.gamepadFocusables(container)) {
      if (candidate === current) continue;
      const candidateIsTab = candidate.matches("[data-ptab],[data-codex-tab]");
      if (currentIsTab) {
        if (horizontal && !candidateIsTab) continue;
        if (!horizontal && candidateIsTab) continue;
      } else if (candidateIsTab) {
        continue;
      }
      const rect = this.gamepadElementRect(candidate);
      if (!rect) continue;
      const ox = rect.cx - currentRect.cx;
      const oy = rect.cy - currentRect.cy;
      const along = ox * dx + oy * dy;
      if (along <= 4) continue;
      const perp = Math.abs(ox * dy - oy * dx);
      const score = along + perp * 3.5;
      if (score < bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    if (best) this.setGamepadFocus(best);
  }

  private activateGamepadFocus(): void {
    const container = this.gamepadContainer();
    if (!container) return;
    const current = this.gpFocus;
    const el = current && this.isGamepadFocusable(current, container) ? current : this.ensureGamepadFocus(container);
    if (!el) return;
    if (el instanceof HTMLButtonElement) {
      el.click();
      return;
    }
    if (el instanceof HTMLInputElement) {
      if (el.type === "checkbox" || el.type === "color") el.click();
      return;
    }
    if (el instanceof HTMLSelectElement) {
      this.adjustGamepadSelect(el, 1);
    }
  }

  private cycleGamepadTab(delta: number): void {
    const container = this.gamepadContainer();
    if (!container) return;
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>(".tab"));
    if (tabs.length === 0) return;
    const index = tabs.findIndex((tab) => tab.classList.contains("tab--active"));
    if (index < 0) return;
    tabs[(index + delta + tabs.length) % tabs.length].click();
    const fresh = this.gamepadContainer()?.querySelector<HTMLElement>(".tab--active");
    if (fresh) this.setGamepadFocus(fresh);
    else this.clearGpFocus();
  }

  private gamepadBack(): void {
    if (this.panel) {
      const back = this.panelShell.querySelector<HTMLButtonElement>("#panel-back");
      if (back) back.click();
      else this.closePanel();
      return;
    }
    if (this.game.state === "paused") {
      const resume = document.getElementById("pause-resume");
      if (resume instanceof HTMLButtonElement && !resume.disabled) resume.click();
    }
  }

  private gamepadStart(): void {
    if (this.panel || this.game.state === "paused") return;
    const clickById = (id: string): boolean => {
      const el = document.getElementById(id);
      if (el instanceof HTMLButtonElement && !el.disabled) {
        el.click();
        return true;
      }
      return false;
    };
    switch (this.game.state) {
      case "menu":
        if (!clickById("menu-continue")) clickById("menu-new");
        break;
      case "dead":
        clickById("death-retry");
        break;
      case "cleared":
        clickById("cleared-continue");
        break;
      default:
        break;
    }
  }

  dispose(): void {
    window.cancelAnimationFrame(this.gpRaf);
    this.clearGpFocus();
    this.touch.dispose();
    this.root.remove();
  }
}
