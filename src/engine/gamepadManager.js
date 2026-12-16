/** Applies a scaled deadzone and response curve to a single analog axis. */
export function shapeAxis(value, deadzone = 0.15, sensitivity = 1, curve = 1) {
  const magnitude = Math.min(1, Math.abs(value));
  if (magnitude <= deadzone) return 0;
  return (
    Math.sign(value) *
    Math.min(
      1,
      ((magnitude - deadzone) / (1 - deadzone)) ** curve * sensitivity,
    )
  );
}

/** Polls standard-mapped Xbox/PlayStation controllers without owning a loop. */
export class GamepadManager {
  constructor({
    getGamepads = () => navigator.getGamepads(),
    deadzone = 0.15,
    sensitivity = 1,
    curve = 1,
    invertY = false,
  } = {}) {
    if (deadzone < 0 || deadzone >= 1 || sensitivity < 0 || curve <= 0) {
      throw new RangeError('Invalid gamepad response settings.');
    }
    this.getGamepads = getGamepads;
    this.settings = { deadzone, sensitivity, curve, invertY };
    this.pads = new Map();
    this.active = false;
  }

  /** Refreshes connected controllers and reports meaningful changes, not drift. */
  poll() {
    const previous = this.pads;
    this.pads = new Map();
    this.active = false;
    for (const pad of this.getGamepads() ?? []) {
      if (!pad || !pad.connected || pad.mapping !== 'standard') continue;
      const axes = pad.axes.map((value, index) => {
        const shaped = shapeAxis(
          value,
          this.settings.deadzone,
          this.settings.sensitivity,
          this.settings.curve,
        );
        return this.settings.invertY && (index === 1 || index === 3)
          ? -shaped
          : shaped;
      });
      const buttons = pad.buttons.map((button) =>
        Math.max(0, Math.min(1, button.value)),
      );
      const old = previous.get(pad.index);
      if (
        axes.some(
          (value, index) => Math.abs(value - (old?.axes[index] ?? 0)) > 0.05,
        ) ||
        buttons.some(
          (value, index) => Math.abs(value - (old?.buttons[index] ?? 0)) > 0.05,
        )
      ) {
        this.active = true;
      }
      this.pads.set(pad.index, { axes, buttons });
    }
  }

  /** Returns the strongest value across connected standard controllers. */
  value(type, index) {
    let result = 0;
    for (const pad of this.pads.values()) {
      const value = (type === 'axis' ? pad.axes : pad.buttons)[index] ?? 0;
      if (Math.abs(value) > Math.abs(result)) result = value;
    }
    return result;
  }
}
