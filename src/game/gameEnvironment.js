import { PlanetaryExplorationEnvironment } from './planets/planetaryExplorationEnvironment.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from './travel/propulsionState.js';
import { PlayerControllerComponent } from '../engine/controllers/controllerOwnership.js';
import { SpaceshipFlightComponent } from '../engine/controllers/flightSystem.js';
import { MOUSE_STEERING_DEADZONE } from '../demos/flightDemo.js';
import { TransformComponent } from '../engine/ecs/components.js';
import { AuthoredCockpit, Cockpit } from './ships/cockpit.js';
import { selectShipCockpit } from './assets/assetCatalogue.js';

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
        initialSpeed: 300_000,
        proximityMinimumSpeed: 300_000,
        proximityAccelerationFactor: 0.5,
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
      this.travel.hud.root.querySelector('.navigation-hud__diagnostics') ??
      this.debugMenu?.diagnostics.querySelector('.navigation-hud__diagnostics');

    if (!diagnostics) {
      throw new Error('Navigation diagnostics are unavailable');
    }
    diagnostics.append(this.travel.hud.scaleReadout);
    this.travel.hud.root.querySelector('.navigation-hud__hint').textContent =
      'W/S THRUST/BRAKE / A/D + SPACE/CTRL STRAFE / Q/E ROLL / MOUSE STEER\n' +
      'SHIFT BOOST / V CAMERA / C CRUISE / ENTER TARGET / J JUMP / K CANCEL / M MAP\n' +
      'X OR R3 CLEAR TARGET / LEFT ALT RELEASE MOUSE / RIGHT ALT FREE LOOK\n' +
      'L LAND / E EXIT OR BOARD / T TAKE OFF / WASD WALK / SPACE JUMP / ESC RELEASE';
    this.steeringIndicator = document.createElementNS(
      'http://www.w3.org/2000/svg',
      'svg',
    );
    this.steeringIndicator.setAttribute('class', 'mouse-steering-indicator');
    this.steeringIndicator.setAttribute('viewBox', '-120 -120 240 240');
    this.steeringIndicator.setAttribute('aria-hidden', 'true');
    this.steeringIndicator.innerHTML =
      '<circle class="mouse-steering-indicator__deadzone"/><line x1="0" y1="0" x2="0" y2="0"/><circle class="mouse-steering-indicator__cursor" r="5"/>';
    this.steeringIndicator
      .querySelector('.mouse-steering-indicator__deadzone')
      .setAttribute('r', MOUSE_STEERING_DEADZONE * 100);
    this.steeringIndicator.style.display = 'none';
    this.travel.hud.root.append(this.steeringIndicator);
    this.transitionIndicator = document.createElement('output');
    this.transitionIndicator.className = 'game-transition';
    this.transitionIndicator.setAttribute('aria-live', 'polite');
    this.transitionIndicator.hidden = true;
    this.travel.hud.root.append(this.transitionIndicator);
    this.cockpitWarning = document.createElement('output');
    this.cockpitWarning.className = 'navigation-hud__cockpit-warning';
    this.cockpitWarning.setAttribute('aria-live', 'polite');
    this.cockpitWarning.hidden = true;
    this.travel.hud.root
      .querySelector('.navigation-hud__rail')
      .prepend(this.cockpitWarning);
    this.initializeCockpit();
  }

  initializeCockpit() {
    const flight = this.travel.flight;
    const cockpitAsset = selectShipCockpit(
      this.travel.universe.assetCatalogue,
      flight.shipDesign,
    );
    if (cockpitAsset) flight.setCockpitDesign(cockpitAsset.document);
    const CockpitPresentation = cockpitAsset ? AuthoredCockpit : Cockpit;
    this.cockpit = this.engine.world.addSystem(
      new CockpitPresentation({
        renderer: this.engine.renderer,
        camera: this.engine.camera,
        world: this.engine.world,
        flight,
        document: cockpitAsset?.document,
        preserveAuthoredColors:
          cockpitAsset?.compatibility.preserveAuthoredColors ?? true,
        getStatus: () => this.travel.hud.getTravelStatus(),
        setVisible: (visible) => this.setCockpitHudVisible(visible),
        getAltitude: () => {
          const body = this.getDynamicsBody();
          const transform = this.engine.world.getComponent(
            flight.entity,
            TransformComponent,
          );
          return body && transform
            ? transform.position.distanceTo(body.position) -
                body.descriptor.radiusMetres
            : null;
        },
      }),
    );
  }

  updateExploration() {
    super.updateExploration();
    const flight = this.travel.flight;
    const controller = this.engine.world.getComponent(
      flight.player,
      PlayerControllerComponent,
    );
    this.travel.hud.root.classList.toggle(
      'navigation-hud--third-person',
      controller?.seat === flight.entity && flight.camera.mode === 'chase',
    );
    if (!this.transitionIndicator) return;
    this.updateSteeringIndicator();
    const status = this.travel.hud.getTravelStatus();
    const cruiseStatus = status.state?.startsWith('Cruise')
      ? status.state.toUpperCase()
      : null;
    this.cockpitWarning.hidden = !status.warning && !cruiseStatus;
    this.cockpitWarning.textContent = status.warning
      ? `WARNING ${status.warning}`
      : (cruiseStatus ?? '');
    const transit = status.state === PROPULSION_STATES.JUMP_TRANSIT;
    this.transitionIndicator.hidden = !transit && !this.restoringSurface;
    this.transitionIndicator.textContent = this.restoringSurface
      ? 'PREPARING SURFACE COLLISION COVER...'
      : `JUMP TO ${status.destinationName ?? 'DESTINATION'} / ${
          this.travel.jump.pending?.ready
            ? 'IN TRANSIT'
            : 'PREPARING DESTINATION'
        }`;
  }

  setCockpitHudVisible(visible) {
    const root = this.travel.hud.root;
    root.classList.toggle('navigation-hud--cockpit', visible);
    root.parentElement.classList.toggle('is-cockpit-view', visible);
  }

  updateSteeringIndicator() {
    const input = this.engine.input;
    const flight = this.travel.flight;
    const controller = this.engine.world.getComponent(
      flight.player,
      PlayerControllerComponent,
    );
    const shipFlight = this.engine.world.getComponent(
      flight.entity,
      SpaceshipFlightComponent,
    );
    const visible =
      flight.enabled &&
      shipFlight &&
      controller?.seat === flight.entity &&
      input.activeContext === 'demo.flight' &&
      input.activeDevice === 'keyboard/mouse' &&
      document.pointerLockElement === input.canvas &&
      !this.engine.simulationPaused &&
      !this.travel.mapOpen &&
      !this.debugMenu?.open &&
      !this.surface?.inventoryVisible &&
      !this.surface?.stationStorageOpen &&
      !input.getAction('freeLook').held &&
      !shipFlight?.motionLocked &&
      !this.engine.world
        .getComponent(flight.entity, PropulsionStateComponent)
        ?.state?.startsWith('Jump');
    this.steeringIndicator.style.display = visible ? '' : 'none';
    if (visible) {
      const x = flight.joystick.x * 100;
      const y = flight.joystick.y * 100;
      const line = this.steeringIndicator.querySelector('line');
      const cursor = this.steeringIndicator.querySelector(
        '.mouse-steering-indicator__cursor',
      );
      line.setAttribute('x2', x);
      line.setAttribute('y2', y);
      line.style.opacity = String(
        0.25 +
          0.75 *
            Math.min(
              1,
              Math.hypot(shipFlight.controls.yaw, shipFlight.controls.pitch),
            ),
      );
      cursor.setAttribute('cx', x);
      cursor.setAttribute('cy', y);
    } else {
      flight.joystick.x = 0;
      flight.joystick.y = 0;
    }
  }

  dispose() {
    if (this.cockpit) {
      this.engine.world.removeSystem(this.cockpit);
      this.cockpit = null;
    }
    super.dispose();
  }
}
