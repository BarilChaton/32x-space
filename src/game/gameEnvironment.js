import { PlanetaryExplorationEnvironment } from './planets/planetaryExplorationEnvironment.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from './travel/propulsionState.js';

/**
 * Main playable composition. Reuses the connected exploration runtime directly,
 * without opening or switching development demonstrations.
 */
export class GameEnvironment extends PlanetaryExplorationEnvironment {
  constructor(engine, elements, options = {}) {
    const cruiseMouseSteeringScale = options.cruiseMouseSteeringScale ?? 0.35;
    if (
      !Number.isFinite(cruiseMouseSteeringScale) ||
      cruiseMouseSteeringScale < 0 ||
      cruiseMouseSteeringScale > 1
    ) {
      throw new RangeError(
        'Cruise mouse steering scale must be between 0 and 1.',
      );
    }
    super(engine, elements, {
      startAtSystemArrival: true,
      ...options,
      cruiseMouseSteeringScale,
      cruiseConfig: {
        proximityEnabled: true,
        autoSteer: false,
        maximumSpeed: 500_000_000_000,
        acceleration: 50_000_000_000,
        deceleration: 500_000_000_000,
        proximityMinimumSpeed: 150_000,
        proximityDistanceMetres: 200_000_000_000,
        proximityExponent: 1,
        aimAssistDegreesPerSecond: 2,
        aimAssistResponse: 3,
        aimAssistReleaseDegrees: 6,
        ...options.cruiseConfig,
      },
    });
  }

  async initialize() {
    await super.initialize();
    this.travel.flight.getMouseSteeringScale = (entity) => {
      const state = this.engine.world.getComponent(
        entity,
        PropulsionStateComponent,
      )?.state;
      return state?.startsWith('Cruise')
        ? this.options.cruiseMouseSteeringScale
        : 1;
    };
    this.travel.hud.root.classList.add('navigation-hud--game');
    const diagnostics =
      this.travel.hud.root.querySelector(
        '.navigation-hud__diagnostics',
      ) ??
      this.debugMenu?.diagnostics.querySelector(
        '.navigation-hud__diagnostics',
      );

    if (!diagnostics) {
      throw new Error('Navigation diagnostics are unavailable');
    }
    diagnostics.append(this.travel.hud.scaleReadout);
    this.travel.hud.root.querySelector('.navigation-hud__hint').textContent =
      'W/S THRUST/BRAKE / MOUSE STEER / SHIFT BOOST / V CAMERA\n' +
      'AIM AT PLANET + C CRUISE / AIM AT STAR + ENTER, J JUMP / Q CANCEL / M MAP\n' +
      'X OR R3 CLEAR TARGET / ALT RELEASE MOUSE FOR HUD\n' +
      'L LAND / E EXIT OR BOARD / T TAKE OFF / WASD WALK / SPACE JUMP / ESC RELEASE';
    this.transitionIndicator = document.createElement('output');
    this.transitionIndicator.className = 'game-transition';
    this.transitionIndicator.setAttribute('aria-live', 'polite');
    this.transitionIndicator.hidden = true;
    this.travel.hud.root.append(this.transitionIndicator);
  }

  updateExploration() {
    super.updateExploration();
    if (!this.transitionIndicator) return;
    const status = this.travel.getTravelStatus();
    const transit = status.state === PROPULSION_STATES.JUMP_TRANSIT;
    this.transitionIndicator.hidden = !transit && !this.restoringSurface;
    this.transitionIndicator.textContent = this.restoringSurface
      ? 'PREPARING SURFACE COLLISION COVER...'
      : `JUMP TO ${status.destinationName ?? 'DESTINATION'} / ${this.travel.jump.pending?.ready
        ? 'IN TRANSIT'
        : 'PREPARING DESTINATION'
      }`;
  }
}
