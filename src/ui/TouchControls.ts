import type { InputManager, ActionName } from "../core/Input";
import type { GameSettings } from "../core/Settings";

const TOUCH_LOOK_SCALE = 2.0;

/** Decides whether the touch overlay should be visible for the current settings/device. */
export function shouldUseTouchControls(settings: GameSettings): boolean {
  if (settings.touchMode === "on") return true;
  if (settings.touchMode === "off") return false;
  if (typeof window === "undefined") return false;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const fine = window.matchMedia?.("(pointer: fine)").matches ?? false;
  const touchPoints = navigator.maxTouchPoints ?? 0;
  return coarse || (!fine && touchPoints > 0);
}

type PointerKind = "look" | "stick" | "button" | "wheel";

interface ActivePointer {
  kind: PointerKind;
  actions: ActionName[];
  lastX: number;
  lastY: number;
  element?: HTMLElement;
}

/**
 * DOM overlay for touchscreens: virtual stick, look zone, action cluster and drag-to-select
 * wheel button. Feeds the same InputManager actions as keyboard/gamepad.
 */
export class TouchControls {
  readonly root: HTMLDivElement;
  private readonly input: InputManager;
  private readonly onPause: () => void;
  private readonly pointers = new Map<number, ActivePointer>();
  private stickPointer: number | null = null;
  private stickCenterX = 0;
  private stickCenterY = 0;
  private stickRadius = 44;
  private lookPointer: number | null = null;
  private wheelPointer: number | null = null;
  private visible = false;
  private readonly stick: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly gloryButton: HTMLButtonElement | null;
  private contextMode: "glory" | "punch" | "interact" = "glory";

  constructor(host: HTMLElement, input: InputManager, onPause: () => void) {
    this.input = input;
    this.onPause = onPause;
    const root = document.createElement("div");
    root.className = "touch";
    root.id = "touch-root";
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = `
      <div class="touch__look" data-touch="look" aria-hidden="true"></div>
      <div class="touch__stick" id="touch-stick">
        <div class="touch__stick-ring"></div>
        <div class="touch__knob" id="touch-knob"></div>
        <span class="touch__stick-label">ДВИЖЕНИЕ</span>
      </div>
      <div class="touch__actions">
        <button type="button" class="tbtn tbtn--wheel" data-action="wheel">КОЛЕСО</button>
        <button type="button" class="tbtn tbtn--next" data-action="next">СМЕНА</button>
        <button type="button" class="tbtn tbtn--flame" data-action="flame">ОГНЁМ</button>
        <button type="button" class="tbtn tbtn--glory" data-action="glory">GLORY</button>
        <button type="button" class="tbtn tbtn--saw" data-action="chainsaw">ПИЛА</button>
        <button type="button" class="tbtn tbtn--dash" data-action="dash">РЫВОК</button>
        <button type="button" class="tbtn tbtn--alt" data-action="altFire">ALT</button>
        <button type="button" class="tbtn tbtn--jump" data-action="jump">ПРЫЖОК</button>
        <button type="button" class="tbtn tbtn--fire" data-action="fire">ОГОНЬ</button>
      </div>
      <button type="button" class="tbtn tbtn--pause" data-action="pause" aria-label="Пауза">II</button>
    `;
    host.appendChild(root);
    this.root = root;
    this.stick = root.querySelector<HTMLElement>("#touch-stick")!;
    this.knob = root.querySelector<HTMLElement>("#touch-knob")!;
    this.gloryButton = root.querySelector<HTMLButtonElement>(".tbtn--glory");

    const look = root.querySelector<HTMLElement>(".touch__look")!;
    look.addEventListener("pointerdown", this.onLookDown);
    this.stick.addEventListener("pointerdown", this.onStickDown);
    root.querySelectorAll<HTMLElement>(".tbtn").forEach((button) => {
      button.addEventListener("pointerdown", this.onButtonDown);
    });
    root.addEventListener("pointermove", this.onPointerMove);
    root.addEventListener("pointerup", this.onPointerUp);
    root.addEventListener("pointercancel", this.onPointerUp);
    root.addEventListener("lostpointercapture", this.onPointerUp);
    root.addEventListener("contextmenu", (event) => event.preventDefault());
    window.addEventListener("blur", this.releaseAll);
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.root.classList.toggle("touch--visible", visible);
    this.root.setAttribute("aria-hidden", visible ? "false" : "true");
    if (!visible) this.releaseAll();
  }

  /** GLORY button is the touch context action: Glory Kill, VEGA interact, Blood Punch or basic melee. */
  setContextMode(mode: "glory" | "punch" | "interact"): void {
    if (mode === this.contextMode) return;
    this.contextMode = mode;
    const button = this.gloryButton;
    if (!button) return;
    button.textContent = mode === "punch" ? "УДАР" : mode === "interact" ? "ВЕГА" : "GLORY";
    button.classList.toggle("is-punch", mode === "punch");
    button.classList.toggle("is-interact", mode === "interact");
  }

  dispose(): void {
    this.releaseAll();
    window.removeEventListener("blur", this.releaseAll);
    this.root.remove();
  }

  // -------------------------------------------------------------------------
  // Pointer handling
  // -------------------------------------------------------------------------

  private readonly releaseAll = (): void => {
    for (const pointer of this.pointers.values()) {
      for (const action of pointer.actions) this.input.setTouchAction(action, false);
    }
    this.pointers.clear();
    this.stickPointer = null;
    this.lookPointer = null;
    this.wheelPointer = null;
    this.knob.style.transform = "translate(-50%, -50%)";
    this.stick.classList.remove("is-active");
    this.input.clearTouchActions();
  };

  private capture(target: EventTarget | null, pointerId: number): void {
    if (target instanceof Element && typeof target.setPointerCapture === "function") {
      try {
        target.setPointerCapture(pointerId);
      } catch {
        // Capture can fail for already-released pointers; move/up handlers still work on the zone.
      }
    }
  }

  private readonly onLookDown = (event: PointerEvent): void => {
    if (!this.visible || this.lookPointer !== null) return;
    event.preventDefault();
    this.lookPointer = event.pointerId;
    this.pointers.set(event.pointerId, { kind: "look", actions: [], lastX: event.clientX, lastY: event.clientY });
    this.capture(event.currentTarget, event.pointerId);
  };

  private readonly onStickDown = (event: PointerEvent): void => {
    if (!this.visible || this.stickPointer !== null) return;
    event.preventDefault();
    this.stickPointer = event.pointerId;
    const rect = this.stick.getBoundingClientRect();
    this.stickCenterX = rect.left + rect.width / 2;
    this.stickCenterY = rect.top + rect.height / 2;
    this.stickRadius = Math.max(30, rect.width * 0.34);
    this.pointers.set(event.pointerId, { kind: "stick", actions: [], lastX: event.clientX, lastY: event.clientY });
    this.stick.classList.add("is-active");
    this.capture(event.currentTarget, event.pointerId);
    this.updateStick(event.clientX, event.clientY);
  };

  private readonly onButtonDown = (event: PointerEvent): void => {
    if (!this.visible) return;
    const target = event.currentTarget as HTMLElement;
    const action = target.dataset.action;
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === "pause") {
      this.onPause();
      return;
    }
    if (this.pointers.has(event.pointerId)) return;

    if (action === "next") {
      this.input.setTouchAction("next", true);
      target.classList.add("is-down");
      this.pointers.set(event.pointerId, { kind: "button", actions: [], lastX: event.clientX, lastY: event.clientY, element: target });
      this.capture(target, event.pointerId);
      return;
    }

    const actions: ActionName[] = action === "glory" ? ["glory", "interact"] : [action as ActionName];
    for (const name of actions) this.input.setTouchAction(name, true);
    const kind: PointerKind = action === "wheel" ? "wheel" : "button";
    this.pointers.set(event.pointerId, { kind, actions, lastX: event.clientX, lastY: event.clientY, element: target });
    if (kind === "wheel") this.wheelPointer = event.pointerId;
    target.classList.add("is-down");
    this.capture(target, event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    if (pointer.kind === "look") {
      const dx = event.clientX - pointer.lastX;
      const dy = event.clientY - pointer.lastY;
      pointer.lastX = event.clientX;
      pointer.lastY = event.clientY;
      this.input.addTouchLook(dx * TOUCH_LOOK_SCALE, dy * TOUCH_LOOK_SCALE);
      return;
    }
    if (pointer.kind === "stick") {
      this.updateStick(event.clientX, event.clientY);
      return;
    }
    if (pointer.kind === "wheel") {
      const dx = event.clientX - pointer.lastX;
      const dy = event.clientY - pointer.lastY;
      pointer.lastX = event.clientX;
      pointer.lastY = event.clientY;
      this.input.addWheelDrag(dx, dy);
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    this.pointers.delete(event.pointerId);
    for (const action of pointer.actions) this.input.setTouchAction(action, false);
    if (pointer.kind === "look" && this.lookPointer === event.pointerId) this.lookPointer = null;
    if (pointer.kind === "stick" && this.stickPointer === event.pointerId) {
      this.stickPointer = null;
      this.stick.classList.remove("is-active");
      this.knob.style.transform = "translate(-50%, -50%)";
      this.input.setTouchMove(0, 0);
    }
    if (pointer.kind === "wheel" && this.wheelPointer === event.pointerId) this.wheelPointer = null;
    pointer.element?.classList.remove("is-down");
  };

  private updateStick(clientX: number, clientY: number): void {
    let dx = clientX - this.stickCenterX;
    let dy = clientY - this.stickCenterY;
    const length = Math.hypot(dx, dy);
    const max = this.stickRadius;
    if (length > max) {
      dx = (dx / length) * max;
      dy = (dy / length) * max;
    }
    this.knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    const nx = dx / max;
    const ny = -dy / max;
    this.input.setTouchMove(nx, ny);
  }
}
