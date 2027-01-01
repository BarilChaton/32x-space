export class GamePauseMenu {
  constructor({ engine, controls, isGameMode, getGame, isBusy, onBack }) {
    this.engine = engine;
    this.input = engine.input;
    this.controls = controls;
    this.isGameMode = isGameMode;
    this.getGame = getGame;
    this.isBusy = isBusy;
    this.onBack = onBack;

    this.open = false;
    this.active = false;
    this.usingGamepad = false;

    this.x = null;
    this.y = null;
    this.pointed = null;

    this.previousStart = false;
    this.previousA = false;
    this.previousB = false;
    this.lastTime = null;

    this.marker = document.createComment(
      'game controls original location',
    );

    controls.parentNode.insertBefore(
      this.marker,
      controls,
    );

    this.root = document.createElement('section');
    this.root.className = 'game-pause-overlay';

    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Game menu');
    this.root.setAttribute('aria-modal', 'true');

    this.root.hidden = true;

    this.root.innerHTML = `
      <style>
        .game-pause-overlay {
          position: fixed;
          inset: 0;
          z-index: 500;
          box-sizing: border-box;
          overflow: auto;
          padding: clamp(24px, 5vw, 72px);
          background: rgba(3, 12, 21, 0.90);
          color: #d7f4f4;
          font: 16px monospace;
        }

        .game-pause-overlay .hud-controls {
          display: flex;
          justify-content: flex-start;
          max-width: none;
          gap: 12px;
          pointer-events: auto;
        }

        .game-pause-overlay button,
        .game-pause-overlay summary,
        .game-pause-overlay select {
          font: inherit;
          padding: 12px;
          cursor: pointer;
        }

        .game-pause-overlay .pause-pointed {
          outline: 2px solid #8ef4de !important;
          border-color: #8ef4de !important;
          background: #245c64 !important;
        }

        .game-pause-overlay.controller,
        .game-pause-overlay.controller * {
          cursor: none !important;
        }
      </style>

      <h1>GAME MENU</h1>

      <p>ESC / START: RESUME · A: SELECT · B: BACK</p>

      <p>
        Controller: use the left stick as a pointer.
        A cycles save slots.
      </p>

      <button type="button" class="pause-resume">
        RESUME
      </button>

      <div
        class="pause-controls"
        style="margin-top: 24px"
      ></div>

      <div
        class="pause-cursor"
        aria-hidden="true"
        style="
          position: fixed;
          width: 18px;
          height: 18px;
          border: 2px solid #8ef4de;
          transform: translate(-50%, -50%);
          pointer-events: none;
          z-index: 1001;
          box-sizing: border-box;
        "
        hidden
      ></div>
    `;

    document.body.append(this.root);

    this.slot = this.root.querySelector('.pause-controls');
    this.cursor = this.root.querySelector('.pause-cursor');
    this.resumeButton = this.root.querySelector('.pause-resume');

    this.resumeButton.addEventListener('click', () => {
      this.close();
    });

    this.onPointerMove = () => {
      if (this.open) {
        this.setPointerMode(false);
      }
    };

    this.root.addEventListener(
      'pointermove',
      this.onPointerMove,
    );

    this.onKeyDown = (event) => {
      if (
        event.code === 'AltLeft' &&
        this.active &&
        this.isGameMode() &&
        !this.open &&
        document.pointerLockElement === this.input.canvas
      ) {
        event.preventDefault();

        // This release was intentional: don't open the menu.
        this.ignoreNextPointerUnlock = true;
        document.exitPointerLock?.();
        return;
      }

      // If the pointer-lock event already opened the menu,
      // ignore a delayed Escape keydown from the same press.
      if (
        event.code === 'Escape' &&
        performance.now() < this.ignoreEscapeUntil
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      // Let the debug key open the debug menu after closing this one.
      if (event.code === 'Backquote' && this.open) {
        if (this.isBusy()) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }

        this.close();
        return;
      }

      if (
        event.code !== 'Escape' ||
        !this.active ||
        !this.isGameMode() ||
        this.getGame()?.debugMenu?.open
      ) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      if (!event.repeat) {
        if (this.onBack?.()) return;
        if (this.open) {
          this.close();

          const game = this.getGame();

          // Capture the mouse again only when returning
          // to gameplay, not to another open interface.
          if (
            !this.open &&
            !game?.surface?.stationStorageOpen &&
            !game?.surface?.inventoryVisible &&
            !game?.travel?.mapOpen &&
            !game?.debugMenu?.open
          ) {
            try {
              const request =
                this.input.canvas.requestPointerLock();

              request?.catch?.(() => {
                // Chromium may require a click on the game.
              });
            } catch {
              // Chromium may require a click on the game.
            }
          }
        } else {
          this.show(false);
        }
      }
    };

    this.pointerWasLocked =
      document.pointerLockElement === this.input.canvas;

    this.ignoreNextPointerUnlock = false;
    this.ignoreEscapeUntil = 0;

    this.onPointerLockChange = () => {
      const wasLocked = this.pointerWasLocked;

      this.pointerWasLocked =
        document.pointerLockElement === this.input.canvas;

      if (!wasLocked || this.pointerWasLocked) return;

      if (this.ignoreNextPointerUnlock) {
        this.ignoreNextPointerUnlock = false;
        return;
      }

      const game = this.getGame();

      if (
        !this.active ||
        !this.isGameMode() ||
        this.open ||
        this.isBusy() ||
        !document.hasFocus() ||
        game?.debugMenu?.open ||
        game?.surface?.stationStorageOpen ||
        game?.surface?.inventoryVisible ||
        game?.travel?.mapOpen
      ) {
        return;
      }

      // Chromium may consume Escape before sending keydown.
      // Open the menu when it releases mouse capture.
      this.ignoreEscapeUntil = performance.now() + 250;
      this.show(false);
    };

    document.addEventListener(
      'pointerlockchange',
      this.onPointerLockChange,
    );

    window.addEventListener(
      'keydown',
      this.onKeyDown,
      true,
    );

    this.frame = this.frame.bind(this);
    this.frameRequest = requestAnimationFrame(this.frame);
  }

  setGameMode(active) {
    if (active === this.active) return;

    if (active) {
      this.slot.append(this.controls);
      this.active = true;
    } else {
      this.close(true);

      this.marker.parentNode?.insertBefore(
        this.controls,
        this.marker,
      );

      this.active = false;
    }
  }

  show(gamepad) {
    if (
      this.open ||
      !this.active ||
      !this.isGameMode() ||
      this.isBusy() ||
      this.engine.simulationPaused ||
      this.getGame()?.debugMenu?.open
    ) {
      return;
    }

    this.open = true;
    this.engine.pauseSimulation();

    if (document.pointerLockElement === this.input.canvas) {
      document.exitPointerLock?.();
    }

    this.root.hidden = false;
    this.setPointerMode(gamepad);
    this.resumeButton.focus();
  }

  close(force = false) {
    if (
      !this.open ||
      (!force && this.isBusy())
    ) {
      return;
    }

    this.open = false;
    this.root.hidden = true;
    this.setPointerMode(false);

    for (const details of this.controls.querySelectorAll('details')) {
      details.open = false;
    }

    if (this.root.contains(document.activeElement)) {
      document.activeElement?.blur();
    }

    // Snapshot held controller buttons so the button used to
    // resume doesn't trigger a fresh jump or interaction.
    const context = this.input.activeContext;

    this.input.handleBlur();
    this.input.gamepads.poll();

    if (
      context &&
      this.input.contexts.has(context)
    ) {
      this.input.deactivateContext();
      this.input.activateContext(context);
    }

    this.engine.resumeSimulation();
  }

  setPointerMode(gamepad) {
    this.usingGamepad = gamepad;

    this.root.classList.toggle(
      'controller',
      gamepad,
    );

    this.cursor.hidden = !gamepad;

    if (!gamepad) {
      this.pointed?.classList.remove('pause-pointed');
      this.pointed = null;
    }
  }

  pointAndActivate() {
    const target = this.pointed;

    if (!target || target.disabled) return;

    if (target.tagName === 'SELECT') {
      if (!target.options.length) return;

      target.selectedIndex =
        (target.selectedIndex + 1) %
        target.options.length;

      target.dispatchEvent(
        new Event('change', {
          bubbles: true,
        }),
      );
    } else if (target.tagName === 'INPUT') {
      target.focus();
    } else {
      target.click();
    }
  }

  frame(now) {
    const delta =
      this.lastTime === null
        ? 0
        : Math.min(
          Math.max((now - this.lastTime) / 1000, 0),
          0.05,
        );

    this.lastTime = now;

    const pads = Array.from(
      navigator.getGamepads?.() ?? [],
    ).filter(
      (pad) =>
        pad?.connected &&
        pad.mapping === 'standard',
    );

    const down = (index) =>
      pads.some(
        (pad) => (pad.buttons[index]?.value ?? 0) > 0.5,
      );

    const start = down(9);
    const a = down(0);
    const b = down(1);

    if (
      start &&
      !this.previousStart &&
      this.active &&
      this.isGameMode()
    ) {
      if (this.onBack?.()) {
        // The active dialog consumes Start.
      } else if (this.open) {
        this.close();
      } else {
        this.show(true);
      }
    }

    if (this.open && pads.length) {
      const strongest = (index) =>
        pads.reduce(
          (value, pad) =>
            Math.abs(pad.axes[index] ?? 0) > Math.abs(value)
              ? pad.axes[index]
              : value,
          0,
        );

      const deadzone = (value) =>
        Math.abs(value) > 0.2 ? value : 0;

      const dx = deadzone(strongest(0));
      const dy = deadzone(strongest(1));

      if (
        dx ||
        dy ||
        (a && !this.previousA) ||
        (b && !this.previousB)
      ) {
        this.setPointerMode(true);
      }

      if (this.usingGamepad) {
        this.x ??= window.innerWidth / 2;
        this.y ??= window.innerHeight / 2;

        this.x = Math.max(
          0,
          Math.min(
            window.innerWidth - 1,
            this.x + dx * 750 * delta,
          ),
        );

        this.y = Math.max(
          0,
          Math.min(
            window.innerHeight - 1,
            this.y + dy * 750 * delta,
          ),
        );

        if (
          (this.y < 40 && dy < 0) ||
          (this.y > window.innerHeight - 40 && dy > 0)
        ) {
          this.root.scrollTop += dy * 500 * delta;
        }

        this.cursor.style.left = `${this.x}px`;
        this.cursor.style.top = `${this.y}px`;

        const target = document
          .elementFromPoint(this.x, this.y)
          ?.closest?.('button, summary, select, input');

        const next =
          target && this.root.contains(target)
            ? target
            : null;

        if (next !== this.pointed) {
          this.pointed?.classList.remove('pause-pointed');

          this.pointed = next;

          next?.classList.add('pause-pointed');
        }

        if (a && !this.previousA) {
          this.pointAndActivate();
        }
      }

      if (b && !this.previousB) {
        if (!this.onBack?.()) this.close();
      }
    } else if (
      this.open &&
      !pads.length &&
      this.usingGamepad
    ) {
      this.setPointerMode(false);
    }

    this.previousStart = start;
    this.previousA = a;
    this.previousB = b;

    this.frameRequest = requestAnimationFrame(this.frame);
  }

  dispose() {
    this.setGameMode(false);

    cancelAnimationFrame(this.frameRequest);

    window.removeEventListener(
      'keydown',
      this.onKeyDown,
      true,
    );

    this.root.removeEventListener(
      'pointermove',
      this.onPointerMove,
    );

    document.removeEventListener(
      'pointerlockchange',
      this.onPointerLockChange,
    );
    this.marker.remove();
    this.root.remove();
  }
}