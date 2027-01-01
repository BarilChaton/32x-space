import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import { FlightCamera } from '../engine/cameras/flightCamera.js';
import { FirstPersonCamera } from '../engine/cameras/firstPersonCamera.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import { ReferenceFrameSystem } from '../engine/coordinates/referenceFrameSystem.js';
import {
  FlightSystem,
  clearFlightControls,
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import { SeededRandom } from '../engine/procedural/index.js';
import {
  createGameShipMesh,
  generateGameShipDesign,
  resolveShipExterior,
} from '../game/ships/gameShip.js';
import { validateShipExterior } from '../game/ships/shipExterior.js';
import { CharacterComponent } from '../engine/controllers/characterSystem.js';
import {
  pilotViewpointPose,
  validateCockpitDesign,
} from '../game/ships/cockpitDesign.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
  isJumpControlLocked,
} from '../game/travel/propulsionState.js';

const key = (code) => ({ type: 'key', code });
const button = (index) => ({ type: 'button', index });
const axis = (index, scale = 1) => ({ type: 'axis', index, scale });

/** Default standard-gamepad and keyboard bindings; replace through InputManager.setBindings. */
export const FLIGHT_BINDINGS = {
  thrust: [key('KeyW'), button(7)],
  brake: [key('KeyS'), button(6)],
  rollLeft: [key('KeyQ'), button(4)],
  rollRight: [key('KeyE'), button(5)],
  strafeLeft: [key('KeyA')],
  strafeRight: [key('KeyD')],
  strafeUp: [key('Space')],
  strafeDown: [key('ControlLeft'), key('ControlRight')],
  boost: [key('ShiftLeft'), button(1)],
  pitch: [axis(1, -1)],
  yaw: [axis(0, -1)],
  lookX: [axis(2)],
  lookY: [axis(3)],
  freeLook: [key('AltLeft'), key('AltRight')],
  camera: [key('KeyV')],
  releaseMouse: [key('AltLeft')],
  cruiseDrive: [key('KeyC'), button(8)],
  jumpDrive: [key('KeyJ'), button(9)],
  cancelDrive: [key('KeyK'), button(10)],
  cruise: [],
  landing: [key('KeyL'), button(13)],
  takeoff: [key('KeyT'), button(12)],
  interact: [key('KeyE'), button(2)],
  fire: [],
  scan: [],
  confirmTarget: [key('Enter'), button(0)],
  selectTarget: [{ type: 'mouse', button: 0, pointerLocked: true }],
  clearTarget: [key('Backspace'), key('KeyX'), button(11)],
  sectorMap: [key('KeyM'), button(3)],
  debugNextSystem: [key('F6')],
};

export const MOUSE_STEERING_DEADZONE = 0.1;

/** Maps a circular virtual stick through a smooth radial deadzone. */
export function shapeMouseSteering(x, y, deadzone = MOUSE_STEERING_DEADZONE) {
  const distance = Math.hypot(x, y);
  if (distance <= deadzone) return { x: 0, y: 0 };
  const t = Math.min(1, (distance - deadzone) / (1 - deadzone));
  const strength = t * t * (3 - 2 * t);
  return { x: (x / distance) * strength, y: (y / distance) * strength };
}

export const FLIGHT_DEMO_SHIP_DIMENSIONS_METRES = Object.freeze({
  length: 20,
  width: 12,
  height: 5,
});

/** Temporary flight scene and input adapter; flight physics itself has no device dependencies. */
export class FlightDemo {
  constructor(
    engine,
    hud,
    {
      mouseMode = 'virtual',
      mouseSteeringSensitivity = 0.003,
      mouseLookSensitivity = 0.003,
      invertMouseY = false,
      includeTemporaryStarfield = true,
      flightConfig = {},
      player = null,
      shipSeed = 'ship-1',
      shipFamily = 'articulated-striker',
      shipDesign = null,
      assetCatalogue = [],
    } = {},
  ) {
    if (!['virtual', 'direct'].includes(mouseMode))
      throw new Error('Unknown mouse steering mode.');
    const design = structuredClone(
      shipDesign ??
        generateGameShipDesign(shipSeed, {
          family: shipFamily,
          assetCatalogue,
        }),
    );
    const exterior = resolveShipExterior(design, assetCatalogue);
    const exteriorReport = exterior
      ? validateShipExterior(exterior.document)
      : null;
    this.engine = engine;
    this.world = engine.world;
    this.hud = hud;
    this.settings = {
      mouseMode,
      mouseSteeringSensitivity,
      mouseLookSensitivity,
      invertMouseY,
    };
    this.joystick = { x: 0, y: 0 };
    this.throttle = 0;
    this.camera = new FlightCamera(engine.camera);
    this.characterCamera = new FirstPersonCamera(engine.camera);
    this.enabled = true;
    engine.input.registerContext('demo.character', {});
    engine.input.registerContext('demo.flight', FLIGHT_BINDINGS);
    this.frames = new ReferenceFrameSystem(this.world);
    this.ownership = this.world.addSystem(
      new ControllerOwnership(this.world, engine.input, this.frames),
    );
    if (player === null) {
      this.player = this.world.createEntity('Player character');
      this.world.addComponent(this.player, new TransformComponent());
      this.world.addComponent(
        this.player,
        new PlayerControllerComponent('demo.character'),
      );
      this.world.addComponent(this.player, new ControlTargetComponent());
    } else {
      this.player = player;
      const controller = this.world.getComponent(
        player,
        PlayerControllerComponent,
      );
      if (
        !controller ||
        !this.world.getComponent(player, ControlTargetComponent)
      ) {
        throw new Error('The existing player requires controller components.');
      }
      controller.characterContext = 'demo.character';
    }
    this.entity = this.world.createEntity('Flight demo ship');
    this.world.addComponent(this.entity, new TransformComponent());
    this.world.addComponent(
      this.entity,
      new SpaceshipFlightComponent(flightConfig),
    );
    this.world.addComponent(this.entity, new ControlTargetComponent());
    this.world.addComponent(
      this.entity,
      new PilotSeatComponent({
        context: 'demo.flight',
        position: new THREE.Vector3(0, 1.8, -7),
      }),
    );
    this.world.addComponent(
      this.entity,
      new VehicleCollisionComponent({
        halfExtents: new THREE.Vector3(
          FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.width / 2,
          FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.height / 2,
          FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.length / 2,
        ),
      }),
    );

    // Keep the data-only design so it can be saved.
    this.shipDesign = design;

    const model = createGameShipMesh(this.shipDesign, assetCatalogue);

    // Keep the ship entity at the centre of its collision box.
    const ship = new THREE.Group();
    ship.add(model);

    ship.updateMatrixWorld(true);

    const modelBounds = new THREE.Box3().setFromObject(
      model,
      Boolean(design.exterior),
    );

    if (modelBounds.isEmpty()) {
      throw new Error('Generated ship has no measurable geometry.');
    }

    // Centre the visible model vertically around the ship origin.
    model.position.y = -(modelBounds.min.y + modelBounds.max.y) / 2;

    ship.updateMatrixWorld(true);

    const shipBounds = new THREE.Box3().setFromObject(
      ship,
      Boolean(design.exterior),
    );

    // The existing physics box is centred on the ship origin.
    // Use the furthest extent in either direction on each axis.
    const collision = this.world.getComponent(
      this.entity,
      VehicleCollisionComponent,
    );

    collision.halfExtents.set(
      Math.max(Math.abs(shipBounds.min.x), Math.abs(shipBounds.max.x)) + 0.15,
      Math.max(Math.abs(shipBounds.min.y), Math.abs(shipBounds.max.y)) + 0.15,
      Math.max(Math.abs(shipBounds.min.z), Math.abs(shipBounds.max.z)) + 0.15,
    );

    const seat = this.world.getComponent(this.entity, PilotSeatComponent);

    const canopy = ship.getObjectByName('ship-cockpit-canopy');

    if (!canopy) {
      throw new Error('Generated ship has no cockpit canopy.');
    }

    if (exteriorReport) {
      seat.position.copy(exteriorReport.seatPosition);
    } else {
      seat.position.copy(
        ship.worldToLocal(canopy.getWorldPosition(new THREE.Vector3())),
      );
      seat.position.y += 0.2;
    }

    this.ship = ship;
    this.world.addComponent(this.entity, new MeshRendererComponent(ship));

    // Enter only after the generated cockpit position is known.
    this.ownership.claimCharacter(this.player);
    this.ownership.enterVehicle(this.player, this.entity);

    this.environment = new THREE.Group();
    if (includeTemporaryStarfield) {
      const random = new SeededRandom('flight-demo-stars');
      const positions = [];
      for (let i = 0; i < 1800; i++) {
        positions.push(
          random.float(-400, 400),
          random.float(-400, 400),
          random.float(-400, 400),
        );
      }
      const stars = new THREE.BufferGeometry();
      stars.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(positions, 3),
      );
      this.environment.add(
        new THREE.Points(
          stars,
          new THREE.PointsMaterial({
            color: 0xb9e8ff,
            size: 1.1,
            sizeAttenuation: false,
          }),
        ),
      );
      const markerGeometry = new THREE.OctahedronGeometry(2);
      const markerMaterial = new THREE.MeshStandardMaterial({
        color: 0xefbd65,
        flatShading: true,
      });
      for (let x = -2; x <= 2; x++) {
        for (let z = 1; z <= 6; z++) {
          const marker = new THREE.Mesh(markerGeometry, markerMaterial);
          marker.position.set(x * 35, -8, -z * 50);
          this.environment.add(marker);
        }
      }
    }
    this.environment.add(new THREE.HemisphereLight(0xc9f5ff, 0x172036, 1));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(-3, 5, 6);
    this.environment.add(light);
    engine.scene.add(this.environment);
    this.controlSystem = {
      fixedUpdate: (delta, input) => this.fixedUpdate(delta, input),
      update: (delta, input, alpha) => this.update(delta, input, alpha),
    };
    this.world.addSystem(this.controlSystem);
    this.flightSystem = this.world.addSystem(new FlightSystem());
    this.world.addSystem(this.frames);
  }

  fixedUpdate(delta, input) {
    const action = (name) => input.getAction(name);
    if (
      action('releaseMouse').pressed &&
      document.pointerLockElement === input.canvas
    )
      document.exitPointerLock();
    const target = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    ).target;
    const flight =
      target === null
        ? null
        : this.world.getComponent(target, SpaceshipFlightComponent);
    if (flight !== this.controlledFlight) {
      if (this.controlledFlight)
        clearFlightControls(this.controlledFlight.controls);
      this.controlledFlight = flight;
      this.joystick.x = 0;
      this.joystick.y = 0;
      this.camera.initialized = false;
    }
    if (!flight) return;
    const controls = flight.controls;
    if (input.activeContext === 'demo.sector-map') {
      clearFlightControls(controls);
      this.joystick.x = this.joystick.y = 0;
      return;
    }
    if (!this.enabled) {
      clearFlightControls(controls);
      controls.brake = 1;
      this.joystick.x = this.joystick.y = 0;
      return;
    }
    if (action('camera').pressed) this.camera.toggle();
    if (document.pointerLockElement !== input.canvas) {
      this.joystick.x = 0;
      this.joystick.y = 0;
    }
    const mouse =
      document.pointerLockElement === input.canvas
        ? input.getMouseDelta()
        : { x: 0, y: 0 };
    const steeringScale = this.getMouseSteeringScale?.(target) ?? 1;
    const look = action('freeLook').held;
    const usePad = input.activeDevice === 'gamepad';
    const propulsion = this.world.getComponent(
      target,
      PropulsionStateComponent,
    );
    const jumpLocked = isJumpControlLocked(propulsion?.state);
    const ySign = this.settings.invertMouseY ? -1 : 1;
    if (look || usePad || jumpLocked) {
      this.joystick.x = this.joystick.y = 0;
    }
    if (look) {
      this.camera.look.yaw -= mouse.x * this.settings.mouseLookSensitivity;
      this.camera.look.pitch -=
        mouse.y * this.settings.mouseLookSensitivity * ySign;
    } else if (!usePad && !jumpLocked) {
      const factor = this.settings.mouseSteeringSensitivity * steeringScale;
      if (this.settings.mouseMode === 'virtual') {
        this.joystick.x = THREE.MathUtils.clamp(
          this.joystick.x + mouse.x * factor,
          -1,
          1,
        );
        this.joystick.y = THREE.MathUtils.clamp(
          this.joystick.y + mouse.y * factor * ySign,
          -1,
          1,
        );
      } else {
        this.joystick.x = THREE.MathUtils.clamp(mouse.x * factor, -1, 1);
        this.joystick.y = THREE.MathUtils.clamp(
          mouse.y * factor * ySign,
          -1,
          1,
        );
      }
      const length = Math.hypot(this.joystick.x, this.joystick.y);
      if (length > 1) {
        this.joystick.x /= length;
        this.joystick.y /= length;
      }
    }
    this.camera.look.yaw -= action('lookX').value * delta * 2;
    this.camera.look.pitch -= action('lookY').value * delta * 2;
    if (!look && !action('lookX').held && !action('lookY').held) {
      const damping = Math.exp(-3 * delta);
      this.camera.look.yaw *= damping;
      this.camera.look.pitch *= damping;
    }
    this.camera.look.yaw = THREE.MathUtils.clamp(
      this.camera.look.yaw,
      -2.4,
      2.4,
    );
    this.camera.look.pitch = THREE.MathUtils.clamp(
      this.camera.look.pitch,
      -1.3,
      1.3,
    );
    if (jumpLocked) {
      clearFlightControls(controls);
      flight.strafeLocked = true;
      return;
    }
    const steering = shapeMouseSteering(this.joystick.x, this.joystick.y);
    controls.yaw = usePad
      ? action('yaw').value
      : look
        ? 0
        : -steering.x * steeringScale;
    controls.pitch = usePad
      ? action('pitch').value
      : look
        ? 0
        : -steering.y * steeringScale;
    controls.roll = action('rollLeft').value - action('rollRight').value;
    controls.strafeX = action('strafeRight').value - action('strafeLeft').value;
    controls.strafeY = action('strafeUp').value - action('strafeDown').value;
    flight.strafeLocked = Boolean(
      propulsion?.state &&
      ![PROPULSION_STATES.CONVENTIONAL, PROPULSION_STATES.COOLDOWN].includes(
        propulsion.state,
      ),
    );
    const increaseThrottle = action('thrust').value;
    const decreaseThrottle = action('brake').value;

    if (flight.motionLocked || flight.externalMovement) {
      // Assisted landing, takeoff and travel retain their existing inputs.
      this.throttle = 0;
      controls.thrust = increaseThrottle;
      controls.brake = decreaseThrottle;
    } else {
      // A full keyboard press takes four seconds to go from 0% to 100%.
      const throttleRate = 0.25;

      this.throttle = THREE.MathUtils.clamp(
        this.throttle +
          (increaseThrottle - decreaseThrottle) * throttleRate * delta,
        0,
        1,
      );

      controls.thrust = this.throttle;

      // Continue braking after the selected throttle reaches zero.
      controls.brake = this.throttle === 0 ? decreaseThrottle : 0;
    }

    controls.boost = action('boost').held;
  }

  /** Presentation pose only: boarding, ownership and saved pilot seats stay unchanged. */
  setCockpitDesign(document) {
    validateCockpitDesign(document);
    const seat = this.world.getComponent(this.entity, PilotSeatComponent);
    this.cockpitAnchor = seat.position.clone();
    this.cockpitPose = pilotViewpointPose(document, this.cockpitAnchor);
    this.camera.initialized = false;
  }

  update(delta, input, alpha = 1) {
    const controller = this.world.getComponent(
      this.player,
      PlayerControllerComponent,
    );
    const piloting = controller.seat !== null;
    const target = piloting ? controller.target : this.player;
    const transform = this.engine.renderSystem.getInterpolatedTransform(
      target,
      alpha,
    );
    const flight = piloting
      ? this.world.getComponent(target, SpaceshipFlightComponent)
      : null;
    if (flight)
      this.camera.update(
        delta,
        transform,
        target === this.entity && this.cockpitPose
          ? this.cockpitPose
          : this.world.getComponent(controller.seat, PilotSeatComponent),
        flight.motionLocked ||
          this.engine.simulationPaused ||
          this.world.getComponent(target, SpaceshipStateComponent)?.state ===
            SpaceshipStateComponent.LANDED
          ? null
          : flight.steering,
        this.world.getComponent(target, VehicleCollisionComponent)?.halfExtents,
      );
    else
      this.characterCamera.update(
        transform,
        delta,
        this.world.getComponent(this.player, CharacterComponent) ?? null,
      );
    this.ship.visible = !(
      controller.target === this.entity &&
      piloting &&
      this.camera.mode === 'cockpit'
    );
    const speedStatus = flight ? this.getSpeedStatus?.() : null;
    this.hud.speed.textContent = speedStatus
      ? `${Math.round(speedStatus.velocity)} M/S / ${speedStatus.velocityReference}`
      : Math.round(
          flight ? Math.hypot(flight.speed, flight.strafeVelocity.length()) : 0,
        );
    this.hud.thrust.textContent = `${Math.round((flight?.controls.thrust ?? 0) * 100)}%`;
    this.hud.boost.textContent = flight?.controls.boost ? 'ON' : 'OFF';
    this.hud.device.textContent = input.activeDevice.toUpperCase();
  }

  /** Removes the demo and leaves GPU cleanup to the engine's render system. */
  dispose({ preservePlayer = false } = {}) {
    this.world.removeSystem(this.flightSystem);
    this.world.removeSystem(this.controlSystem);
    if (preservePlayer) {
      this.ownership.releaseCharacter(
        this.player,
        this.world.getComponent(this.player, PlayerControllerComponent),
      );
    } else {
      this.world.destroyEntity(this.player);
    }
    this.world.destroyEntity(this.entity);
    this.world.removeSystem(this.ownership);
    this.world.removeSystem(this.frames);
    this.engine.input.unregisterContext('demo.flight');
    this.engine.input.unregisterContext('demo.character');
    this.engine.scene.remove(this.environment);
    const geometries = new Set();
    const materials = new Set();
    this.environment.traverse((object) => {
      if (object.geometry) geometries.add(object.geometry);
      if (object.material) materials.add(object.material);
    });
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
  }
}
