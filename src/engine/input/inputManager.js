import { GamepadManager } from './gamepadManager.js';

/** Returns whether a DOM event originated from an interactive UI control. */
export function isUiControl(target) {
  return Boolean(
    target?.closest?.(
      'button, input, textarea, select, summary, a[href], [tabindex]:not([tabindex="-1"]), [contenteditable]:not([contenteditable="false"])',
    ),
  );
}

/** Tracks raw input and configurable actions for fixed-step simulation. */
export class InputManager {
  constructor(
    canvas,
    { bindings = {}, gamepad = {}, mouseSensitivity = 1 } = {},
  ) {
    this.canvas = canvas;
    this.bindings = bindings;
    this.contexts = new Map();
    this.activeContext = null;
    this.gamepads = new GamepadManager(gamepad);
    this.mouseSensitivity = mouseSensitivity;
    this.activeDevice = 'keyboard/mouse';
    this.actions = new Map();
    this.keysReleased = new Set();
    this.keysDown = new Set();
    this.keysPressed = new Set();
    this.mouseButtonsDown = new Set();
    this.mouseButtonsPressed = new Set();
    this.mouseButtonsReleased = new Set();
    this.lockedMouseButtonsDown = new Set();
    this.lockedMouseButtonsPressed = new Set();
    this.mousePosition = { x: 0, y: 0 };
    this.mouseDelta = { x: 0, y: 0 };
    this.wheelDelta = 0;
    this.hasMousePosition = false;

    this.handleKeyDown = (event) => {
      if (isUiControl(event.target)) return;
      if (!this.keysDown.has(event.code)) {
        this.keysPressed.add(event.code);
        this.activeDevice = 'keyboard/mouse';
      }
      this.keysDown.add(event.code);
    };
    this.handleKeyUp = (event) => {
      if (this.keysDown.has(event.code)) this.keysReleased.add(event.code);
      this.keysDown.delete(event.code);
    };
    this.handleBlur = () => {
      this.keysDown.clear();
      this.keysPressed.clear();
      this.keysReleased.clear();
      this.mouseButtonsDown.clear();
      this.mouseButtonsPressed.clear();
      this.mouseButtonsReleased.clear();
      this.lockedMouseButtonsDown.clear();
      this.lockedMouseButtonsPressed.clear();
      this.mouseDelta.x = 0;
      this.mouseDelta.y = 0;
      this.wheelDelta = 0;
      this.hasMousePosition = false;
    };
    this.handlePointerMove = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;

      const locked = document.pointerLockElement === this.canvas;
      if (locked || this.hasMousePosition) {
        const dx = locked ? event.movementX : x - this.mousePosition.x;
        const dy = locked ? event.movementY : y - this.mousePosition.y;
        this.mouseDelta.x += dx * this.mouseSensitivity;
        this.mouseDelta.y += dy * this.mouseSensitivity;
        if (dx || dy) this.activeDevice = 'keyboard/mouse';
      }

      this.mousePosition.x = x;
      this.mousePosition.y = y;
      this.hasMousePosition = true;
    };
    this.handlePointerDown = (event) => {
      if (!this.mouseButtonsDown.has(event.button)) {
        this.mouseButtonsPressed.add(event.button);
        if (document.pointerLockElement === this.canvas) {
          this.lockedMouseButtonsDown.add(event.button);
          this.lockedMouseButtonsPressed.add(event.button);
        }
      }
      this.mouseButtonsDown.add(event.button);
      this.activeDevice = 'keyboard/mouse';
    };
    this.handlePointerUp = (event) => {
      if (this.mouseButtonsDown.has(event.button))
        this.mouseButtonsReleased.add(event.button);
      this.mouseButtonsDown.delete(event.button);
      this.lockedMouseButtonsDown.delete(event.button);
    };
    this.handleWheel = (event) => {
      this.wheelDelta += event.deltaY;
    };
    this.handleFocusIn = (event) => {
      if (isUiControl(event.target)) this.handleBlur();
    };
    this.handlePointerLeave = () => {
      if (document.pointerLockElement !== this.canvas)
        this.hasMousePosition = false;
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('focusin', this.handleFocusIn);
    window.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerleave', this.handlePointerLeave);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('wheel', this.handleWheel, { passive: true });
  }

  /** Replaces action bindings. Each action has an array of key, mouse, axis or button bindings. */
  setBindings(bindings) {
    this.activeContext = null;
    this.bindings = bindings;
    for (const name of this.actions.keys()) {
      if (!Object.hasOwn(bindings, name)) this.actions.delete(name);
    }
  }

  /** Registers a named action map without activating it. */
  registerContext(name, bindings) {
    if (typeof name !== 'string' || !name || this.contexts.has(name)) {
      throw new Error(`Invalid or duplicate input context: ${name}`);
    }
    this.contexts.set(name, bindings);
  }

  /** Removes a context, deactivating it first if necessary. */
  unregisterContext(name) {
    if (!this.contexts.has(name))
      throw new Error(`Unknown input context: ${name}`);
    if (this.activeContext === name) this.deactivateContext();
    this.contexts.delete(name);
  }

  /** Clears the active action map without affecting raw held inputs. */
  deactivateContext() {
    this.activeContext = null;
    this.setBindings({});
    this.actions.clear();
    this.endStep();
  }

  /** Activates a registered map, discarding old edges and pointer deltas. */
  activateContext(name) {
    if (!this.contexts.has(name))
      throw new Error(`Unknown input context: ${name}`);
    if (this.activeContext === name) return;
    this.setBindings(this.contexts.get(name));
    this.activeContext = name;
    this.actions.clear();
    for (const [action, bindings] of Object.entries(this.bindings)) {
      let value = 0;
      for (const binding of bindings) {
        if (
          !(binding.modifiers ?? []).every(
            (modifier) => this.bindingValue(modifier) > 0.5,
          )
        )
          continue;
        const candidate = this.bindingValue(binding);
        if (Math.abs(candidate) > Math.abs(value)) value = candidate;
      }
      this.actions.set(action, {
        value,
        held: Math.abs(value) > 0.001,
        pressed: false,
        released: false,
      });
    }
    this.endStep();
  }

  /** Polls controllers and computes action edges once before each simulation step. */
  beginStep() {
    this.gamepads.poll();
    if (this.gamepads.active) this.activeDevice = 'gamepad';
    if (this.activeDevice === 'gamepad' && this.gamepads.pads.size === 0)
      this.activeDevice = 'keyboard/mouse';
    for (const [name, bindings] of Object.entries(this.bindings)) {
      let value = 0;
      let tapped = false;
      let released = false;
      for (const binding of bindings) {
        const modifiers = binding.modifiers ?? [];
        if (!modifiers.every((modifier) => this.bindingValue(modifier) > 0.5))
          continue;
        const candidate = this.bindingValue(binding);
        if (Math.abs(candidate) > Math.abs(value)) value = candidate;
        if (binding.type === 'key' && this.keysPressed.has(binding.code))
          tapped = true;
        if (binding.type === 'key' && this.keysReleased.has(binding.code))
          released = true;
        if (
          binding.type === 'mouse' &&
          (binding.pointerLocked
            ? document.pointerLockElement === this.canvas &&
              this.lockedMouseButtonsPressed.has(binding.button)
            : this.mouseButtonsPressed.has(binding.button))
        )
          tapped = true;
        if (
          binding.type === 'mouse' &&
          this.mouseButtonsReleased.has(binding.button)
        )
          released = true;
      }
      const previous = this.actions.get(name)?.value ?? 0;
      this.actions.set(name, {
        value,
        held: Math.abs(value) > 0.001,
        pressed:
          Math.abs(previous) <= 0.001 && (Math.abs(value) > 0.001 || tapped),
        released:
          Math.abs(value) <= 0.001 && (Math.abs(previous) > 0.001 || released),
      });
    }
  }

  bindingValue(binding) {
    let value;
    switch (binding.type) {
      case 'key':
        value = this.keysDown.has(binding.code) ? 1 : 0;
        break;
      case 'mouse':
        value = (
          binding.pointerLocked
            ? document.pointerLockElement === this.canvas &&
              this.lockedMouseButtonsDown.has(binding.button)
            : this.mouseButtonsDown.has(binding.button)
        )
          ? 1
          : 0;
        break;
      case 'axis':
        value = this.gamepads.value('axis', binding.index);
        break;
      case 'button':
        value = this.gamepads.value('button', binding.index);
        break;
      default:
        throw new Error(`Unknown input binding type: ${binding.type}`);
    }
    if (binding.direction) value = Math.max(0, value * binding.direction);
    return value * (binding.scale ?? 1);
  }

  /** Returns an action's analog value and pressed/held/released state. */
  getAction(name) {
    return (
      this.actions.get(name) ?? {
        value: 0,
        held: false,
        pressed: false,
        released: false,
      }
    );
  }

  /** Returns whether the KeyboardEvent.code is currently held. */
  isKeyDown(code) {
    return this.keysDown.has(code);
  }

  /** Returns whether the key was pressed since the last simulation step. */
  wasKeyPressed(code) {
    return this.keysPressed.has(code);
  }

  /** Returns whether the mouse button is currently held. */
  isMouseButtonDown(button) {
    return this.mouseButtonsDown.has(button);
  }

  /** Returns the pointer position in canvas-relative CSS pixels. */
  getMousePosition() {
    return { ...this.mousePosition };
  }

  /** Returns pointer movement accumulated since the last simulation step. */
  getMouseDelta() {
    return { ...this.mouseDelta };
  }

  /** Returns wheel movement accumulated since the last simulation step. */
  getWheelDelta() {
    return this.wheelDelta;
  }

  /** Clears one-step input edges after the simulation has consumed them. */
  endStep() {
    this.keysPressed.clear();
    this.keysReleased.clear();
    this.mouseButtonsPressed.clear();
    this.mouseButtonsReleased.clear();
    this.lockedMouseButtonsPressed.clear();
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    this.wheelDelta = 0;
  }

  /** Removes registered DOM listeners. */
  dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('focusin', this.handleFocusIn);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.handleBlur();
  }
}
