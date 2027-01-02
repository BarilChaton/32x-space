import {
  debugCommand,
  debugDestinations,
  debugTeleport,
  findFloraWorlds,
  nearestActiveFloraCollider,
  startingFloraDestination,
} from './debugControls.js';
import { debugAsteroidFields } from './debugAsteroidFields.js';
import { METRES_PER_UNIT } from '../../engine/coordinates/astronomicalCoordinates.js';

const CONTEXT = 'debug.overlay';

export class DebugMenu {
  constructor(demo) {
    this.demo = demo;
    this.input = demo.engine.input;

    this.open = false;
    this.disposed = false;
    this.savedContext = null;

    this.input.registerContext(CONTEXT, {});

    this.root = document.createElement('section');

    this.root.setAttribute('aria-label', 'Debug menu');

    this.root.hidden = true;

    this.root.innerHTML = `
      <style>
        .debug-overlay {
          position: fixed;
          inset: 0;
          z-index: 1000;
          box-sizing: border-box;
          overflow: auto;
          padding: 24px;
          background: rgba(3, 12, 21, 0.94);
          color: #d7f4f4;
          font: 14px monospace;
        }

        .debug-overlay button,
        .debug-overlay select,
        .debug-overlay input {
          background: #102b35;
          color: #d7f4f4;
          border: 1px solid #527a85;
          font: inherit;
          padding: 10px;
        }

        .debug-overlay button:hover,
        .debug-overlay button:focus-visible {
          outline: 2px solid #8ef4de;
          background: #245c64;
        }

        .debug-overlay label {
          display: block;
          margin: 16px 0 6px;
        }

        .debug-overlay .debug-row {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          align-items: center;
        }

        .debug-overlay .debug-log {
          white-space: pre-wrap;
          overflow-wrap: anywhere;
          max-height: 220px;
          overflow: auto;
          border: 1px solid #527a85;
          padding: 12px;
        }

        .debug-overlay .debug-diagnostics
        #planetary-terrain-panel {
          position: static;
          width: auto;
          max-width: none;
          max-height: none;
          margin: 12px 0;
        }

        .debug-overlay .debug-diagnostics #fps-counter {
          position: static;
          display: block;
        }
      </style>

      <h1>DEBUG MENU</h1>

      <p>
        Press the key below Esc to close.
        Fast-forward resets to 1x when closed.
      </p>

      <label for="debug-destination">
        CURRENT SYSTEM DESTINATIONS
      </label>

      <div class="debug-row">
        <select id="debug-destination"></select>

        <button type="button" data-action="teleport">
          TELEPORT NEAR
        </button>
      </div>

      <label for="debug-asteroid-field">CURRENT SYSTEM ASTEROID FIELDS</label>
      <div class="debug-row">
        <select id="debug-asteroid-field"></select>
        <button type="button" data-action="teleport-asteroids">
          TELEPORT TO FIELD
        </button>
        <span data-asteroid-status aria-live="polite"></span>
      </div>

      <label>
        VERIFIED STARTING FLORA PATCH
      </label>

      <div class="debug-row">
        <button type="button" data-action="teleport-patch" disabled>
          VISIT PATCH
        </button>

        <span data-patch-status></span>
      </div>

      <label for="debug-flora">
        FLORA-ELIGIBLE WORLDS (ALL SYSTEMS)
      </label>

      <div class="debug-row">
        <button type="button" data-action="find-flora">SEARCH</button>

        <select id="debug-flora" disabled></select>

        <button type="button" data-action="teleport-flora" disabled>
          TELEPORT NEAR
        </button>
      </div>

      <p data-flora-status aria-live="polite"></p>

      <button type="button" data-action="find-flora-collider">
        FIND NEAREST FLORA COLLIDER
      </button>
      <p data-flora-collider-status aria-live="polite"></p>

      <p>
        Teleport works in the current system only; jump to other systems
        normally. Eligibility is planet-wide: there may be no plants at the
        arrival point. Descend and look for temperate, moist, gentle ground.
      </p>

      <label for="debug-speed">
        SIMULATION SPEED
      </label>

      <div class="debug-row">
        <select id="debug-speed">
          <option value="1">1x NORMAL</option>
          <option value="2">2x</option>
          <option value="5">5x</option>
          <option value="10">10x</option>
          <option value="50">50x</option>
          <option value="100">100x</option>
        </select>
      </div>

      <label for="debug-command">
        COMMAND CONSOLE
      </label>

      <form class="debug-row">
        <input
          id="debug-command"
          autocomplete="off"
          spellcheck="false"
          placeholder="help"
        />

        <button type="submit">RUN</button>
      </form>

      <pre class="debug-log" aria-live="polite">Type help to see commands.</pre>

      <h2>DIAGNOSTICS</h2>

      <label>
        <input type="checkbox" data-action="collider-view" />
        SHOW COLLIDERS INSTEAD OF TERRAIN
      </label>

      <button type="button" data-action="slow-frame-report">
        SHOW RECENT SLOW FRAMES
      </button>
      <pre class="debug-log" data-slow-frame-report aria-live="polite"></pre>

      <div class="debug-diagnostics"></div>
    `;

    this.root.className = 'debug-overlay';

    document.body.append(this.root);

    this.destination = this.root.querySelector('#debug-destination');
    this.asteroidSelect = this.root.querySelector('#debug-asteroid-field');
    this.asteroidTeleport = this.root.querySelector(
      '[data-action="teleport-asteroids"]',
    );
    this.asteroidStatus = this.root.querySelector('[data-asteroid-status]');

    this.speed = this.root.querySelector('#debug-speed');

    this.floraSelect = this.root.querySelector('#debug-flora');
    this.floraStatus = this.root.querySelector('[data-flora-status]');
    this.floraTeleport = this.root.querySelector(
      '[data-action="teleport-flora"]',
    );
    this.floraWorlds = [];
    this.floraColliderStatus = this.root.querySelector(
      '[data-flora-collider-status]',
    );

    this.patchStatus = this.root.querySelector('[data-patch-status]');
    this.patchTeleport = this.root.querySelector(
      '[data-action="teleport-patch"]',
    );

    this.command = this.root.querySelector('#debug-command');

    this.log = this.root.querySelector('.debug-log');

    this.diagnostics = this.root.querySelector('.debug-diagnostics');
    this.slowFrameReport = this.root.querySelector('[data-slow-frame-report]');

    // Move existing diagnostic controls into this menu.
    // Markers let dispose() return them to their original places.
    this.relocated = [];

    const diagnosticElements = [
      document.querySelector('#fps-counter'),

      demo.travel.hud.root.querySelector('.navigation-hud__diagnostics'),

      document.querySelector('#planetary-terrain-panel'),
    ];

    for (const element of diagnosticElements) {
      if (!element?.parentNode) continue;

      const marker = document.createComment(
        'debug diagnostics original position',
      );

      element.parentNode.insertBefore(marker, element);

      this.relocated.push({
        element,
        marker,
      });

      this.diagnostics.append(element);
    }

    this.onKeyDown = (event) => {
      if (event.code !== 'Backquote' || event.isComposing) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();

      if (event.repeat) return;

      this.setOpen(!this.open);
    };

    window.addEventListener('keydown', this.onKeyDown, true);

    this.root
      .querySelector('[data-action="collider-view"]')
      .addEventListener('change', (event) => {
        this.demo.setColliderView(event.target.checked);
      });

    this.root
      .querySelector('[data-action="slow-frame-report"]')
      .addEventListener('click', () => {
        this.slowFrameReport.textContent =
          this.demo.terrain?.performanceOverlay?.getSlowFrameReport() ??
          'SLOW-FRAME DIAGNOSTICS UNAVAILABLE.';
      });

    this.root
      .querySelector('[data-action="teleport"]')
      .addEventListener('click', () => {
        try {
          const targets = debugDestinations(this.demo);

          const target = targets[Number(this.destination.value)];

          this.write(debugTeleport(this.demo, target));
        } catch (error) {
          this.write(`ERROR: ${error.message}`);
        }
      });

    this.asteroidTeleport.addEventListener('click', () => {
      try {
        this.write(
          debugTeleport(this.demo, {
            kind: 'asteroid-field',
            id: this.asteroidSelect.value,
            systemId: this.asteroidSystemId,
          }),
        );
        this.updateAsteroidTeleport();
      } catch (error) {
        this.write(`ERROR: ${error.message}`);
      }
    });
    this.asteroidSelect.addEventListener('change', () =>
      this.updateAsteroidSelection(),
    );

    this.root
      .querySelector('[data-action="find-flora"]')
      .addEventListener('click', () => {
        try {
          this.showFloraWorlds(findFloraWorlds(this.demo));
        } catch (error) {
          this.write(`ERROR: ${error.message}`);
        }
      });

    this.floraSelect.addEventListener('change', () => {
      this.updateFloraTeleport();
    });

    this.root
      .querySelector('[data-action="find-flora-collider"]')
      .addEventListener('click', () => {
        const shape = nearestActiveFloraCollider(this.demo);
        this.floraColliderStatus.textContent = shape
          ? `${shape.form.toUpperCase()}: ${Math.round(shape.distance)} M AWAY, ` +
            `${Math.abs(Math.round(shape.forward))} M ${shape.forward >= 0 ? 'AHEAD' : 'BEHIND'}, ` +
            `${Math.abs(Math.round(shape.right))} M ${shape.right >= 0 ? 'RIGHT' : 'LEFT'}.`
          : 'NO ACTIVE FLORA COLLIDER NEARBY. GO ON FOOT AND WAIT FOR FLORA TO STREAM.';
      });

    this.floraTeleport.addEventListener('click', () => {
      try {
        this.write(
          debugTeleport(
            this.demo,
            this.floraWorlds[Number(this.floraSelect.value)],
          ),
        );
      } catch (error) {
        this.write(`ERROR: ${error.message}`);
      }
    });

    this.patchTeleport.addEventListener('click', () => {
      try {
        this.write(
          debugTeleport(this.demo, startingFloraDestination(this.demo)),
        );
      } catch (error) {
        this.write(`ERROR: ${error.message}`);
      }
    });

    this.speed.addEventListener('change', () => {
      this.run(`time ${this.speed.value}`);
    });

    this.root.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();

      const text = this.command.value;

      this.command.value = '';

      this.run(text);
    });
  }

  showFloraWorlds(worlds) {
    this.floraWorlds = worlds;
    this.floraSelect.replaceChildren();

    worlds.forEach((item, index) => {
      const option = document.createElement('option');

      option.value = String(index);
      option.textContent =
        `${item.label} (${item.bodyType}) - ` +
        (item.inCurrentSystem
          ? 'CURRENT SYSTEM'
          : `other system: ${item.systemName}`);

      this.floraSelect.append(option);
    });

    this.floraSelect.disabled = worlds.length === 0;

    const local = worlds.filter((item) => item.inCurrentSystem).length;

    this.floraStatus.textContent = `${worlds.length} eligible worlds, ${local} in the current system.`;

    this.updateFloraTeleport();
  }

  showStartingPatch() {
    const patch = startingFloraDestination(this.demo);

    this.patchTeleport.disabled = !patch?.inCurrentSystem;
    this.patchStatus.textContent = !patch
      ? 'None: this universe was saved before patches were verified.'
      : patch.inCurrentSystem
        ? `${patch.label} (current system)`
        : `${patch.label} - jump to ${patch.systemName} first.`;
  }

  updateAsteroidTeleport() {
    const selected = this.asteroidSelect.value;
    this.asteroidSystemId = this.demo.travel.navigation.currentSystemId;
    this.asteroidOptions = debugAsteroidFields(this.demo);
    this.asteroidSelect.replaceChildren();
    for (const entry of this.asteroidOptions) {
      const option = document.createElement('option');
      option.value = entry.field.id;
      const distance =
        entry.distance < 1_000_000
          ? `${Math.round(entry.distance).toLocaleString()} m`
          : entry.distance < METRES_PER_UNIT.au * 0.01
            ? `${Math.round(entry.distance / 1_000).toLocaleString()} km`
            : `${(entry.distance / METRES_PER_UNIT.au).toFixed(4)} AU`;
      option.textContent = `${entry.label} / ${distance}`;
      this.asteroidSelect.append(option);
    }
    if (this.asteroidOptions.some((entry) => entry.field.id === selected)) {
      this.asteroidSelect.value = selected;
    }
    this.asteroidSelect.disabled = this.asteroidOptions.length === 0;
    this.updateAsteroidSelection();
  }

  updateAsteroidSelection() {
    const selected = this.asteroidOptions.find(
      (entry) => entry.field.id === this.asteroidSelect.value,
    );
    this.asteroidTeleport.disabled =
      !selected || selected.field.kind === 'ring';
    this.asteroidStatus.textContent = !selected
      ? 'No asteroid fields in the current system.'
      : selected.field.kind === 'ring'
        ? 'Planetary-ring teleport unavailable until moving-frame support is implemented.'
        : 'Stellar belt. Nearby asteroids are solid.';
  }

  updateFloraTeleport() {
    this.floraTeleport.disabled =
      !this.floraWorlds[Number(this.floraSelect.value)]?.inCurrentSystem;
  }

  write(message) {
    if (!message) return;

    this.log.textContent += `\n${message}`;
    this.log.scrollTop = this.log.scrollHeight;
  }

  run(line) {
    try {
      this.write(`> ${line}`);

      this.write(debugCommand(this.demo, line));

      this.speed.value = String(this.demo.engine.debugTimeScale ?? 1);
    } catch (error) {
      this.write(`ERROR: ${error.message}`);
    }
  }

  setOpen(open) {
    if (this.disposed || this.open === open) return;

    this.open = open;

    if (open) {
      this.savedContext = this.input.activeContext;

      this.input.activateContext(CONTEXT);

      if (document.pointerLockElement === this.input.canvas) {
        document.exitPointerLock?.();
      }

      this.destination.replaceChildren();

      // The current system may have changed since the last search.
      this.showFloraWorlds([]);
      this.floraStatus.textContent = 'Press SEARCH to scan.';
      this.showStartingPatch();
      this.updateAsteroidTeleport();

      debugDestinations(this.demo).forEach((item, index) => {
        const option = document.createElement('option');

        option.value = String(index);
        option.textContent = `${item.label} (${item.kind})`;

        this.destination.append(option);
      });

      this.root.hidden = false;
      this.command.focus();
    } else {
      this.root.hidden = true;

      this.demo.engine.debugTimeScale = 1;
      this.speed.value = '1';

      this.command.blur();
      this.input.handleBlur();

      if (this.savedContext && this.input.contexts.has(this.savedContext)) {
        this.input.activateContext(this.savedContext);
      } else {
        this.input.deactivateContext();
      }

      this.savedContext = null;
    }
  }

  dispose() {
    if (this.open) {
      this.setOpen(false);
    }

    this.disposed = true;

    window.removeEventListener('keydown', this.onKeyDown, true);

    this.input.unregisterContext(CONTEXT);

    for (const { element, marker } of this.relocated) {
      marker.parentNode?.insertBefore(element, marker);

      marker.remove();
    }

    this.root.remove();
  }
}
