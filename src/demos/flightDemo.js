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
  SpaceshipFlightComponent,
  VehicleCollisionComponent,
} from '../engine/controllers/flightSystem.js';
import { SeededRandom } from '../engine/procedural/index.js';
import { CharacterComponent } from '../engine/controllers/characterSystem.js';

const key = (code) => ({ type: 'key', code });
const button = (index) => ({ type: 'button', index });
const axis = (index, scale = 1) => ({ type: 'axis', index, scale });

/** Default standard-gamepad and keyboard bindings; replace through InputManager.setBindings. */
export const FLIGHT_BINDINGS = {
  thrust: [key('KeyW'), button(7)],
  brake: [key('KeyS'), button(6)],
  rollLeft: [key('KeyA'), button(4)],
  rollRight: [key('KeyD'), button(5)],
  boost: [key('ShiftLeft'), button(1)],
  pitch: [axis(1, -1)],
  yaw: [axis(0, -1)],
  lookX: [axis(2)],
  lookY: [axis(3)],
  freeLook: [key('AltLeft'), key('AltRight')],
  camera: [key('KeyV')],
  releaseMouse: [key('Escape')],
  cruiseDrive: [key('KeyC'), button(8)],
  jumpDrive: [key('KeyJ'), button(9)],
  cancelDrive: [key('KeyQ'), button(10)],
  cruise: [],
  landing: [key('KeyL'), button(13)],
  takeoff: [key('KeyT'), button(12)],
  interact: [key('KeyE'), button(2)],
  fire: [],
  scan: [],
  confirmTarget: [key('Enter'), button(0)],
  clearTarget: [key('Backspace'), key('KeyX')],
  sectorMap: [key('KeyM'), button(3)],
  debugNextSystem: [key('F6')],
};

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
    } = {},
  ) {
    if (!['virtual', 'direct'].includes(mouseMode))
      throw new Error('Unknown mouse steering mode.');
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
    this.ownership.claimCharacter(this.player);
    this.ownership.enterVehicle(this.player, this.entity);
    const ship = new THREE.Group();
    const hullMaterial = new THREE.MeshStandardMaterial({
      color: 0x7ab5c2,
      flatShading: true,
      roughness: 1,
    });
    const wingMaterial = new THREE.MeshStandardMaterial({
      color: 0x256279,
      flatShading: true,
      roughness: 1,
    });
    const hull = new THREE.Mesh(
      new THREE.ConeGeometry(
        FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.height / 2,
        FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.length,
        6,
      ),
      hullMaterial,
    );
    hull.rotation.x = -Math.PI / 2;
    ship.add(hull);
    const wings = new THREE.Mesh(
      new THREE.BoxGeometry(FLIGHT_DEMO_SHIP_DIMENSIONS_METRES.width, 0.35, 6),
      wingMaterial,
    );
    wings.position.z = 1.5;
    ship.add(wings);
    this.ship = ship;
    this.world.addComponent(this.entity, new MeshRendererComponent(ship));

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
        Object.assign(this.controlledFlight.controls, {
          pitch: 0,
          yaw: 0,
          roll: 0,
          thrust: 0,
          brake: 0,
          boost: false,
        });
      this.controlledFlight = flight;
      this.joystick.x = 0;
      this.joystick.y = 0;
      this.camera.initialized = false;
    }
    if (!flight) return;
    const controls = flight.controls;
    if (input.activeContext === 'demo.sector-map') {
      Object.assign(controls, {
        pitch: 0,
        yaw: 0,
        roll: 0,
        thrust: 0,
        brake: 0,
        boost: false,
      });
      return;
    }
    if (!this.enabled) {
      Object.assign(controls, {
        pitch: 0,
        yaw: 0,
        roll: 0,
        thrust: 0,
        brake: 1,
        boost: false,
      });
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
    const ySign = this.settings.invertMouseY ? -1 : 1;
    if (look) {
      this.camera.look.yaw -= mouse.x * this.settings.mouseLookSensitivity;
      this.camera.look.pitch -=
        mouse.y * this.settings.mouseLookSensitivity * ySign;
    } else {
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
    const usePad = input.activeDevice === 'gamepad';
    controls.yaw = usePad
      ? action('yaw').value
      : look
        ? 0
        : -this.joystick.x * steeringScale;
    controls.pitch = usePad
      ? action('pitch').value
      : look
        ? 0
        : -this.joystick.y * steeringScale;
    controls.roll = action('rollLeft').value - action('rollRight').value;
    controls.thrust = action('thrust').value;
    controls.brake = action('brake').value;
    controls.boost = action('boost').held;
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
        this.world.getComponent(controller.seat, PilotSeatComponent),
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
      : Math.round(flight?.speed ?? 0);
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
