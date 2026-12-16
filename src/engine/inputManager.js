/** Tracks keyboard and mouse state for fixed-step simulation. */
export class InputManager {
  constructor(canvas) {
    this.canvas = canvas;
    this.keysDown = new Set();
    this.keysPressed = new Set();
    this.mouseButtonsDown = new Set();
    this.mousePosition = { x: 0, y: 0 };
    this.mouseDelta = { x: 0, y: 0 };
    this.wheelDelta = 0;
    this.hasMousePosition = false;

    this.handleKeyDown = (event) => {
      if (!this.keysDown.has(event.code)) {
        this.keysPressed.add(event.code);
      }
      this.keysDown.add(event.code);
    };
    this.handleKeyUp = (event) => {
      this.keysDown.delete(event.code);
    };
    this.handleBlur = () => {
      this.keysDown.clear();
      this.keysPressed.clear();
      this.mouseButtonsDown.clear();
      this.hasMousePosition = false;
    };
    this.handlePointerMove = (event) => {
      const bounds = this.canvas.getBoundingClientRect();
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;

      if (this.hasMousePosition) {
        this.mouseDelta.x += x - this.mousePosition.x;
        this.mouseDelta.y += y - this.mousePosition.y;
      }

      this.mousePosition.x = x;
      this.mousePosition.y = y;
      this.hasMousePosition = true;
    };
    this.handlePointerDown = (event) => {
      this.mouseButtonsDown.add(event.button);
    };
    this.handlePointerUp = (event) => {
      this.mouseButtonsDown.delete(event.button);
    };
    this.handleWheel = (event) => {
      this.wheelDelta += event.deltaY;
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pointerup', this.handlePointerUp);
    canvas.addEventListener('pointermove', this.handlePointerMove);
    canvas.addEventListener('pointerdown', this.handlePointerDown);
    canvas.addEventListener('wheel', this.handleWheel, { passive: true });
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
    this.mouseDelta.x = 0;
    this.mouseDelta.y = 0;
    this.wheelDelta = 0;
  }

  /** Removes registered DOM listeners. */
  dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.handleBlur();
  }
}
