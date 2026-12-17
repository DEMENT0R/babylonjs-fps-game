export type ActionName =
  | "fire"
  | "altFire"
  | "jump"
  | "dash"
  | "glory"
  | "interact"
  | "chainsaw"
  | "flame"
  | "wheel"
  | "next"
  | "prev";

export type HeldAction = Exclude<ActionName, "next" | "prev">;

/** One aggregated input snapshot consumed by the game loop. */
export interface InputFrame {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  fire: boolean;
  altFire: boolean;
  jump: boolean;
  dash: boolean;
  glory: boolean;
  interact: boolean;
  chainsaw: boolean;
  flame: boolean;
  wheel: boolean;
  firePressed: boolean;
  altFirePressed: boolean;
  jumpPressed: boolean;
  dashPressed: boolean;
  gloryPressed: boolean;
  interactPressed: boolean;
  chainsawPressed: boolean;
  flamePressed: boolean;
  wheelPressed: boolean;
  wheelReleased: boolean;
  nextPressed: boolean;
  prevPressed: boolean;
  weaponSlot: number | null;
  pausePressed: boolean;
  /** Touch drag accumulated while the wheel button is held. */
  wheelDragX: number;
  wheelDragY: number;
  usingGamepad: boolean;
  /** True while touch input was active this frame (for touch aim assist). */
  usingTouch: boolean;
}

const EMPTY_FRAME: InputFrame = {
  moveX: 0,
  moveY: 0,
  lookX: 0,
  lookY: 0,
  fire: false,
  altFire: false,
  jump: false,
  dash: false,
  glory: false,
  interact: false,
  chainsaw: false,
  flame: false,
  wheel: false,
  firePressed: false,
  altFirePressed: false,
  jumpPressed: false,
  dashPressed: false,
  gloryPressed: false,
  interactPressed: false,
  chainsawPressed: false,
  flamePressed: false,
  wheelPressed: false,
  wheelReleased: false,
  nextPressed: false,
  prevPressed: false,
  weaponSlot: null,
  pausePressed: false,
  wheelDragX: 0,
  wheelDragY: 0,
  usingGamepad: false,
  usingTouch: false,
};

const HELD_ACTIONS: HeldAction[] = [
  "fire",
  "altFire",
  "jump",
  "dash",
  "glory",
  "interact",
  "chainsaw",
  "flame",
  "wheel",
];

// Doom Eternal-like PC defaults: E is the single Glory Kill / interact / Blood Punch context
// key, C chainsaw, R Flame Belch, Q (or Tab) weapon wheel. F/G are not bound to these actions.
const KEYBOARD_ACTIONS: Record<string, HeldAction[]> = {
  Space: ["jump"],
  ShiftLeft: ["dash"],
  ShiftRight: ["dash"],
  KeyE: ["glory", "interact"],
  KeyC: ["chainsaw"],
  KeyR: ["flame"],
  KeyQ: ["wheel"],
  Tab: ["wheel"],
};

const KEYBOARD_MOVE: Record<string, [number, number]> = {
  KeyW: [0, 1],
  ArrowUp: [0, 1],
  KeyS: [0, -1],
  ArrowDown: [0, -1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

const GAMEPAD_LOOK_SPEED_X = 1250;
const GAMEPAD_LOOK_SPEED_Y = 880;

function deadzone2(x: number, y: number, zone: number): [number, number] {
  const magnitude = Math.hypot(x, y);
  if (magnitude <= zone) return [0, 0];
  const scaled = Math.min(1, (magnitude - zone) / (1 - zone)) / magnitude;
  return [x * scaled, y * scaled];
}

/**
 * Unified input layer for keyboard + mouse (pointer lock), Gamepad API and touch.
 * TouchControls feeds virtual sticks/buttons through the same action contract.
 */
export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private captureEnabled = false;
  private autoPointerLock = false;
  private looksLocked = false;

  private readonly keys = new Set<string>();
  private readonly pressedKeys = new Set<string>();
  private readonly mouseButtons = new Set<number>();
  private readonly mousePressedButtons = new Set<number>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheelAccum = 0;

  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchLookDX = 0;
  private touchLookDY = 0;
  private readonly touchHeld = new Set<HeldAction>();
  private readonly touchPressed = new Set<ActionName>();
  private touchWheelDragX = 0;
  private touchWheelDragY = 0;

  private previousHeld: Record<HeldAction, boolean> = this.emptyHeld();
  private padPrevStart = false;
  private padPrevNext = false;
  private padPrevPrev = false;
  private padPauseEdge = false;
  private useCount = 0;
  private lastFrame: InputFrame = { ...EMPTY_FRAME };
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("wheel", this.onWheel, { passive: false });
    document.addEventListener("pointerlockchange", this.onPointerLockChange);
    canvas.addEventListener("mousedown", this.onMouseDown);
    canvas.addEventListener("contextmenu", this.onContextMenu);
  }

  setCapture(enabled: boolean): void {
    if (this.captureEnabled === enabled) return;
    this.captureEnabled = enabled;
    this.reset();
  }

  setAutoPointerLock(enabled: boolean): void {
    this.autoPointerLock = enabled;
  }

  /** Called by the game when it initiates pointer lock from a UI button click. */
  requestPointerLock(): void {
    if (document.pointerLockElement === this.canvas) return;
    if (typeof this.canvas.requestPointerLock !== "function") return;
    try {
      const result = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === "function") result.catch(() => undefined);
    } catch {
      // Pointer lock can be rejected by browser policy; gameplay continues with click-to-capture hint.
    }
  }

  exitPointerLock(): void {
    if (document.pointerLockElement === this.canvas && typeof document.exitPointerLock === "function") {
      document.exitPointerLock();
    }
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  get isCaptured(): boolean {
    return this.captureEnabled;
  }

  reset(): void {
    this.keys.clear();
    this.pressedKeys.clear();
    this.mouseButtons.clear();
    this.mousePressedButtons.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelAccum = 0;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookDX = 0;
    this.touchLookDY = 0;
    this.touchHeld.clear();
    this.touchPressed.clear();
    this.touchWheelDragX = 0;
    this.touchWheelDragY = 0;
    // Latch buttons already held across a state transition (menu A/Start -> gameplay)
    // so they do not fire a jump, dash, shot or pause edge on the first gameplay frame.
    this.padPrevStart = true;
    const pad = this.pollGamepad(0);
    this.previousHeld = { ...pad.buttons };
    this.padPrevNext = pad.next;
    this.padPrevPrev = pad.prev;
    this.padPauseEdge = false;
  }

  // -------------------------------------------------------------------------
  // Touch feed (called by TouchControls)
  // -------------------------------------------------------------------------

  setTouchMove(x: number, y: number): void {
    this.touchMoveX = x;
    this.touchMoveY = y;
  }

  addTouchLook(dx: number, dy: number): void {
    this.touchLookDX += dx;
    this.touchLookDY += dy;
  }

  setTouchAction(action: ActionName, down: boolean): void {
    if (action === "next" || action === "prev") {
      if (down) this.touchPressed.add(action);
      return;
    }
    if (down) {
      if (!this.touchHeld.has(action)) this.touchPressed.add(action);
      this.touchHeld.add(action);
    } else {
      this.touchHeld.delete(action);
    }
  }

  clearTouchActions(): void {
    this.touchHeld.clear();
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchLookDX = 0;
    this.touchLookDY = 0;
  }

  addWheelDrag(dx: number, dy: number): void {
    this.touchWheelDragX += dx;
    this.touchWheelDragY += dy;
  }

  /** Vibrates the active gamepad when the feature is enabled. */
  rumble(strong: number, weak: number, durationMs: number): void {
    const pad = this.activeGamepad();
    if (!pad) return;
    const actuator = pad.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== "function") return;
    try {
      const result = actuator.playEffect("dual-rumble", {
        startDelay: 0,
        duration: Math.max(20, Math.min(1500, durationMs)),
        strongMagnitude: Math.max(0, Math.min(1, strong)),
        weakMagnitude: Math.max(0, Math.min(1, weak)),
      });
      if (result && typeof result.catch === "function") result.catch(() => undefined);
    } catch {
      // Haptics are optional; ignore unsupported devices.
    }
  }

  get gamepadConnected(): boolean {
    return this.activeGamepad() !== null;
  }

  // -------------------------------------------------------------------------
  // Frame aggregation
  // -------------------------------------------------------------------------

  sample(dt: number): InputFrame {
    const frame = this.lastFrame;
    const pad = this.pollGamepad(dt);

    const kbX = (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);
    const kbY = (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) - (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);

    let moveX = kbX + this.touchMoveX + pad.moveX;
    let moveY = kbY + this.touchMoveY + pad.moveY;
    const moveLength = Math.hypot(moveX, moveY);
    if (moveLength > 1) {
      moveX /= moveLength;
      moveY /= moveLength;
    }

    const usingGamepad =
      pad.active &&
      (Math.abs(pad.moveX) > 0.05 ||
        Math.abs(pad.moveY) > 0.05 ||
        Math.abs(pad.lookX) > 0.001 ||
        Math.abs(pad.lookY) > 0.001 ||
        pad.anyButton);
    if (usingGamepad) this.useCount = this.timeNow();
    const recentlyUsedPad = this.timeNow() - this.useCount < 2500;
    const usingTouch =
      this.touchHeld.size > 0 ||
      this.touchPressed.size > 0 ||
      Math.abs(this.touchMoveX) > 0.01 ||
      Math.abs(this.touchMoveY) > 0.01 ||
      Math.abs(this.touchLookDX) > 0.01 ||
      Math.abs(this.touchLookDY) > 0.01;

    // Capture quick key taps even when keydown+keyup both landed between two frames.
    let keyboardPressed: Set<HeldAction> | null = null;
    let weaponSlot: number | null = null;
    for (const code of this.pressedKeys) {
      if (code.startsWith("Digit")) {
        const digit = Number(code.slice(5));
        if (digit >= 1 && digit <= 5) weaponSlot = digit;
      }
      const actions = KEYBOARD_ACTIONS[code];
      if (actions) {
        if (!keyboardPressed) keyboardPressed = new Set();
        for (const action of actions) keyboardPressed.add(action);
      }
    }
    this.pressedKeys.clear();

    const heldState = {} as Record<HeldAction, boolean>;
    const pressedState = {} as Record<HeldAction, boolean>;
    let wheelReleased = false;

    for (const action of HELD_ACTIONS) {
      const kb = this.isKeyboardHeld(action);
      const touch = this.touchHeld.has(action);
      const gamepad = pad.buttons[action];
      const held = kb || touch || gamepad;
      const wasHeld = this.previousHeld[action];
      const mousePressed =
        (action === "fire" && this.mousePressedButtons.has(0)) ||
        (action === "altFire" && this.mousePressedButtons.has(2));
      const pressed =
        (held && !wasHeld) ||
        mousePressed ||
        this.touchPressed.has(action) ||
        (keyboardPressed !== null && keyboardPressed.has(action));
      heldState[action] = held;
      pressedState[action] = pressed;
      if (action === "wheel" && (wasHeld || pressed) && !held) wheelReleased = true;
      this.previousHeld[action] = held;
    }

    // Inputs that are only edge-triggered. Wheel up = next (deltaY < 0), down = previous.
    const wheelNext = this.wheelAccum < 0;
    const wheelPrev = this.wheelAccum > 0;
    const padNext = pad.next && !this.padPrevNext;
    const padPrev = pad.prev && !this.padPrevPrev;
    this.padPrevNext = pad.next;
    this.padPrevPrev = pad.prev;
    const nextPressed = this.touchPressed.has("next") || padNext || wheelNext;
    const prevPressed = this.touchPressed.has("prev") || padPrev || wheelPrev;

    let lookX = this.mouseDX + this.touchLookDX + pad.lookX;
    let lookY = this.mouseDY + this.touchLookDY + pad.lookY;

    frame.moveX = moveX;
    frame.moveY = moveY;
    frame.lookX = lookX;
    frame.lookY = lookY;
    frame.fire = heldState.fire;
    frame.altFire = heldState.altFire;
    frame.jump = heldState.jump;
    frame.dash = heldState.dash;
    frame.glory = heldState.glory;
    frame.interact = heldState.interact;
    frame.chainsaw = heldState.chainsaw;
    frame.flame = heldState.flame;
    frame.wheel = heldState.wheel;
    frame.firePressed = pressedState.fire;
    frame.altFirePressed = pressedState.altFire;
    frame.jumpPressed = pressedState.jump;
    frame.dashPressed = pressedState.dash;
    frame.gloryPressed = pressedState.glory;
    frame.interactPressed = pressedState.interact;
    frame.chainsawPressed = pressedState.chainsaw;
    frame.flamePressed = pressedState.flame;
    frame.wheelPressed = pressedState.wheel;
    frame.wheelReleased = wheelReleased;
    frame.nextPressed = nextPressed;
    frame.prevPressed = prevPressed;
    frame.weaponSlot = weaponSlot;
    frame.pausePressed = this.padPauseEdge;
    frame.wheelDragX = this.touchWheelDragX;
    frame.wheelDragY = this.touchWheelDragY;
    frame.usingGamepad = recentlyUsedPad;
    frame.usingTouch = usingTouch;

    this.mouseDX = 0;
    this.mouseDY = 0;
    this.mousePressedButtons.clear();
    this.touchLookDX = 0;
    this.touchLookDY = 0;
    this.touchPressed.clear();
    this.touchWheelDragX = 0;
    this.touchWheelDragY = 0;
    this.wheelAccum = 0;
    this.padPauseEdge = false;

    return frame;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("wheel", this.onWheel);
    document.removeEventListener("pointerlockchange", this.onPointerLockChange);
    this.canvas.removeEventListener("mousedown", this.onMouseDown);
    this.canvas.removeEventListener("contextmenu", this.onContextMenu);
  }

  // -------------------------------------------------------------------------
  // Event handlers
  // -------------------------------------------------------------------------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.captureEnabled) return;
    const code = event.code;
    if (
      code === "Tab" ||
      code === "Space" ||
      code.startsWith("Arrow") ||
      code === "ShiftLeft" ||
      code === "ShiftRight"
    ) {
      event.preventDefault();
    }
    if (!event.repeat) this.pressedKeys.add(code);
    this.keys.add(code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onBlur = (): void => {
    this.mouseButtons.clear();
    this.mousePressedButtons.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheelAccum = 0;
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (!this.captureEnabled) return;
    if (event.button === 0 || event.button === 2) {
      event.preventDefault();
      if (this.autoPointerLock && !this.pointerLocked) {
        // The first click captures the mouse without firing a stray shot.
        this.requestPointerLock();
        return;
      }
      if (!this.mouseButtons.has(event.button)) this.mousePressedButtons.add(event.button);
      this.mouseButtons.add(event.button);
    }
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    this.mouseButtons.delete(event.button);
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.captureEnabled) return;
    if (!this.pointerLocked) return;
    this.mouseDX += event.movementX;
    this.mouseDY += event.movementY;
    // Mouse aim takes over immediately; do not keep gamepad aim assist active after switching devices.
    if (event.movementX !== 0 || event.movementY !== 0) this.useCount = this.timeNow() - 3000;
  };

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.captureEnabled) return;
    if (!this.pointerLocked) return;
    event.preventDefault();
    this.wheelAccum += Math.sign(event.deltaY); // positive = wheel down; flipped in sample()
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    if (this.captureEnabled || this.pointerLocked) event.preventDefault();
  };

  private readonly onPointerLockChange = (): void => {
    if (this.pointerLocked) return;
    this.mouseButtons.clear();
    this.mousePressedButtons.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  };

  // -------------------------------------------------------------------------
  // Internal helpers
  // -------------------------------------------------------------------------

  private emptyHeld(): Record<HeldAction, boolean> {
    return {
      fire: false,
      altFire: false,
      jump: false,
      dash: false,
      glory: false,
      interact: false,
      chainsaw: false,
      flame: false,
      wheel: false,
    };
  }

  private isKeyboardHeld(action: HeldAction): boolean {
    if (action === "fire") return this.mouseButtons.has(0);
    if (action === "altFire") return this.mouseButtons.has(2);
    for (const code of this.keys) {
      if (KEYBOARD_ACTIONS[code]?.includes(action)) return true;
    }
    return false;
  }

  private activeGamepad(): Gamepad | null {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return null;
    const pads = navigator.getGamepads();
    for (const pad of pads) {
      if (pad && pad.connected) return pad;
    }
    return null;
  }

  private padSnapshot = {
    moveX: 0,
    moveY: 0,
    lookX: 0,
    lookY: 0,
    buttons: {} as Record<HeldAction, boolean>,
    next: false,
    prev: false,
    anyButton: false,
    active: false,
  };

  private pollGamepad(dt: number): typeof this.padSnapshot {
    const pad = this.activeGamepad();
    const snapshot = this.padSnapshot;
    snapshot.moveX = 0;
    snapshot.moveY = 0;
    snapshot.lookX = 0;
    snapshot.lookY = 0;
    snapshot.buttons = {
      fire: false,
      altFire: false,
      jump: false,
      dash: false,
      glory: false,
      interact: false,
      chainsaw: false,
      flame: false,
      wheel: false,
    };
    snapshot.next = false;
    snapshot.prev = false;
    snapshot.anyButton = false;
    snapshot.active = false;
    if (!pad) return snapshot;

    const button = (index: number): number => {
      const entry = pad.buttons[index];
      return entry ? entry.value : 0;
    };
    const pressed = (index: number): boolean => button(index) > 0.5;
    const axes = pad.axes;
    const lx = typeof axes[0] === "number" ? axes[0] : 0;
    const ly = typeof axes[1] === "number" ? axes[1] : 0;
    const rx = typeof axes[2] === "number" ? axes[2] : 0;
    const ry = typeof axes[3] === "number" ? axes[3] : 0;
    const [mx, my] = deadzone2(lx, ly, 0.18);
    const [lookX, lookY] = deadzone2(rx, ry, 0.16);
    snapshot.moveX = mx;
    snapshot.moveY = -my;
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    snapshot.lookX = lookX * GAMEPAD_LOOK_SPEED_X * clampedDt;
    snapshot.lookY = lookY * GAMEPAD_LOOK_SPEED_Y * clampedDt;

    // Xbox-style Doom Eternal defaults: A jump, B dash, X chainsaw, Y Flame Belch,
    // RB weapon wheel (tap previous / hold choose), R3 Glory Kill + interact + Blood Punch,
    // RT fire, LT alt-fire. LB is Equipment Launcher in Doom Eternal, not implemented here.
    snapshot.buttons.fire = button(7) > 0.3;
    snapshot.buttons.altFire = button(6) > 0.3;
    snapshot.buttons.jump = pressed(0);
    snapshot.buttons.dash = pressed(1);
    snapshot.buttons.chainsaw = pressed(2);
    snapshot.buttons.flame = pressed(3);
    snapshot.buttons.wheel = pressed(5);
    snapshot.buttons.glory = pressed(11);
    snapshot.buttons.interact = pressed(11);
    snapshot.next = false;
    snapshot.prev = false;
    const start = pressed(9);
    if (start && !this.padPrevStart) this.padPauseEdge = true;
    this.padPrevStart = start;
    snapshot.anyButton =
      start ||
      snapshot.buttons.fire ||
      snapshot.buttons.altFire ||
      snapshot.buttons.jump ||
      snapshot.buttons.chainsaw ||
      snapshot.buttons.glory ||
      snapshot.buttons.wheel ||
      snapshot.buttons.flame ||
      snapshot.buttons.dash ||
      snapshot.next ||
      snapshot.prev;
    snapshot.active = true;
    return snapshot;
  }

  private timeNow(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }
}
