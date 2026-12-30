import * as THREE from 'three';
import {
  PersistentEntityComponent,
  TransformComponent,
} from '../engine/ecs/components.js';
import { AstronomicalPositionComponent } from '../engine/coordinates/astronomicalCoordinates.js';
import {
  ControlTargetComponent,
  PilotSeatComponent,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
} from '../engine/controllers/flightSystem.js';
import {
  toPlanetLocal,
  toPlanetWorld,
} from '../game/planets/planetaryReferenceFrame.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../game/travel/propulsionState.js';

/** Captures the existing pilot and landed ship in planet-local coordinates. */
export function capturePlanetarySurface(demo) {
  const { world } = demo.engine;
  const { player, entity: ship, camera } = demo.travel.flight;
  const body = demo.getDynamicsBody();
  const state = world.getComponent(ship, SpaceshipStateComponent);
  if (
    !body ||
    !demo.planetEntity ||
    !demo.landing.anchor ||
    demo.landing.anchor.bodyId !== body.id ||
    state?.state !== SpaceshipStateComponent.LANDED ||
    demo.surface.pending ||
    demo.travel.mapOpen
  ) {
    throw new Error('Save only when landed and outside the sector map.');
  }
  const inverse = body.rotation.clone().invert();
  const pose = (entity) => {
    const transform = world.getComponent(entity, TransformComponent);
    return {
      position: toPlanetLocal(
        transform.position.clone().sub(body.position),
        body,
      ).toArray(),
      rotation: inverse
        .clone()
        .multiply(transform.rotation)
        .normalize()
        .toArray(),
    };
  };
  return {
    version: 1,
    bodyId: body.id,
    shipId: world.getComponent(ship, PersistentEntityComponent).id,
    playerId: world.getComponent(player, PersistentEntityComponent).id,
    ship: pose(ship),
    player: pose(player),
    onFoot: demo.surface.onFoot,
    pitch: demo.surface.character.pitch,
    crouched: demo.surface.character.crouched,
    camera: camera.mode,
  };
}

/** Validates the application-owned data before changing runtime entities. */
export function validatePlanetarySurface(data) {
  const validPose = (pose) =>
    Array.isArray(pose?.position) &&
    pose.position.length === 3 &&
    pose.position.every(Number.isFinite) &&
    new THREE.Vector3(...pose.position).lengthSq() > 0 &&
    Array.isArray(pose.rotation) &&
    pose.rotation.length === 4 &&
    pose.rotation.every(Number.isFinite) &&
    new THREE.Quaternion(...pose.rotation).lengthSq() > 0.99 &&
    new THREE.Quaternion(...pose.rotation).lengthSq() < 1.01;
  if (
    !data ||
    data.version !== 1 ||
    ![data.bodyId, data.shipId, data.playerId].every(
      (id) => typeof id === 'string' && id.length > 0,
    ) ||
    !validPose(data.ship) ||
    !validPose(data.player) ||
    typeof data.onFoot !== 'boolean' ||
    typeof data.crouched !== 'boolean' ||
    !Number.isFinite(data.pitch) ||
    !['chase', 'cockpit'].includes(data.camera)
  ) {
    throw new TypeError('Invalid planetary surface save.');
  }
  return data;
}

/** Captures conventional flight or a stable dock without runtime resources. */
export function capturePlanetaryFlight(demo) {
  const { world } = demo.engine;
  const { player, entity: ship, camera, ownership } = demo.travel.flight;
  const state = world.getComponent(ship, SpaceshipStateComponent);
  const flight = world.getComponent(ship, SpaceshipFlightComponent);
  const propulsion = world.getComponent(ship, PropulsionStateComponent);
  const controller = world.getComponent(player, PlayerControllerComponent);
  const seat = world.getComponent(ship, PilotSeatComponent);
  const shipTarget = world.getComponent(ship, ControlTargetComponent);
  const playerTarget = world.getComponent(player, ControlTargetComponent);
  const shipTransform = world.getComponent(ship, TransformComponent);
  const body = demo.getDynamicsBody();
  const attached = demo.shipFrame.parent !== null;
  const input = demo.engine.input;
  const docked = demo.stationDocking?.mode === 'docked';
  const onFoot = docked && demo.surface.stationOnFoot;
  const validOwnership = onFoot
    ? controller?.seat === null &&
      controller.target === player &&
      seat?.occupant === null &&
      shipTarget?.owner === null &&
      playerTarget?.owner === player
    : controller?.seat === ship &&
      controller.target === ship &&
      seat?.occupant === player &&
      shipTarget?.owner === player &&
      playerTarget?.owner === null;
  if (
    state?.state !== SpaceshipStateComponent.IN_FLIGHT ||
    propulsion?.state !== PROPULSION_STATES.CONVENTIONAL ||
    !flight ||
    flight.externalMovement ||
    (docked ? !flight.motionLocked : flight.motionLocked) ||
    (demo.stationDocking?.busy && !docked) ||
    demo.surface.pending ||
    demo.travel.mapOpen ||
    input.activeContext !==
      (onFoot ? controller?.characterContext : 'demo.flight') ||
    !validOwnership ||
    ownership.character !== player ||
    (attached && (!body || demo.planetFrameBodyId !== body.id))
  ) {
    throw new Error(
      'Save only during conventional piloted flight or while fully docked, outside the sector map.',
    );
  }
  const position = attached
    ? {
        planetLocal: toPlanetLocal(
          shipTransform.position.clone().sub(body.position),
          body,
        ).toArray(),
      }
    : {
        astronomical: world
          .getComponent(ship, AstronomicalPositionComponent)
          .position.toJSON(),
      };
  const rotation = attached
    ? body.rotation
        .clone()
        .invert()
        .multiply(shipTransform.rotation)
        .normalize()
        .toArray()
    : shipTransform.rotation.toArray();
  const vector = (value) =>
    (attached
      ? value.clone().applyQuaternion(body.rotation.clone().invert())
      : value
    ).toArray();
  const persistentId = (entity) =>
    world.getComponent(entity, PersistentEntityComponent)?.id;
  const snapshot = {
    version: 2,
    mode: 'flight',
    systemId: demo.travel.navigation.currentSystemId,
    bodyId: attached ? body.id : null,
    selectedBodyId: demo.terrain.selectedBody?.id ?? null,
    shipId: persistentId(ship),
    playerId: persistentId(player),
    referenceFrame: attached
      ? { type: 'planet', bodyId: body.id }
      : { type: 'system' },
    position,
    rotation,
    velocity: {
      speed: flight.speed,
      strafe: flight.strafeVelocity.toArray(),
      gravity: vector(demo.dynamics.gravityVelocity),
      drift: vector(demo.dynamics.frameDrift),
      frame: demo.frameVelocity?.toArray() ?? [0, 0, 0],
      orbital: demo.orbitalVelocity?.toArray() ?? [0, 0, 0],
    },
    pilot: {
      context: input.activeContext,
      device: input.activeDevice,
    },
    camera: {
      mode: camera.mode,
      look: { yaw: camera.look.yaw, pitch: camera.look.pitch },
    },
    inputSettings: { ...demo.travel.flight.settings },
  };
  if (docked) {
    const station = demo.stationDocking.reservedStation;
    const centre = station && demo.getBodyPosition(station.bodyId)?.clone();
    const offset = station?.getOffsetAt(demo.travel.currentPresentation.elapsed);
    if (
      !centre ||
      !offset ||
      station.systemId !== snapshot.systemId
    ) {
      throw new Error('The docked station reference frame is unavailable.');
    }
    centre.add(offset);
    const stationLocal = Boolean(station.interior);
    const inverse = station.group.quaternion.clone().invert();
    const pose = (entity) => {
      const transform = world.getComponent(entity, TransformComponent);
      const position = transform.position.clone().sub(centre);
      const rotation = transform.rotation.clone();
      if (stationLocal) {
        position.applyQuaternion(inverse);
        rotation.premultiply(inverse);
      }
      return {
        position: position.toArray(),
        rotation: rotation.toArray(),
      };
    };
    snapshot.docking = {
      version: stationLocal ? 2 : 1,
      ...(stationLocal ? { interiorVersion: station.interior.version } : {}),
      stationId: station.id,
      bodyId: station.bodyId,
      portId: demo.stationDocking.reservedPortId,
      ship: pose(ship),
      player: pose(player),
      onFoot,
      pitch: demo.surface.character.pitch,
      crouched: demo.surface.character.crouched,
    };
  }
  return snapshot;
}

/** Validates a flight or docked save before applying it to runtime state. */
export function validatePlanetaryFlight(data) {
  const validVector = (value) =>
    Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  const serializedPosition = data?.position?.astronomical;
  const validAstronomicalPosition =
    serializedPosition &&
    Number.isFinite(serializedPosition.segmentSize) &&
    serializedPosition.segmentSize > 0 &&
    Array.isArray(serializedPosition.cells) &&
    serializedPosition.cells.length === 3 &&
    serializedPosition.cells.every(Number.isSafeInteger) &&
    Array.isArray(serializedPosition.offset) &&
    serializedPosition.offset.length === 3 &&
    serializedPosition.offset.every(Number.isFinite);
  const validRotation =
    Array.isArray(data?.rotation) &&
    data.rotation.length === 4 &&
    data.rotation.every(Number.isFinite) &&
    new THREE.Quaternion(...data.rotation).lengthSq() > 0.99 &&
    new THREE.Quaternion(...data.rotation).lengthSq() < 1.01;
  const settings = data?.inputSettings;
  if (data?.docking !== undefined) validateStationDocking(data.docking);
  if (
    !data ||
    data.version !== 2 ||
    data.mode !== 'flight' ||
    typeof data.systemId !== 'string' ||
    !data.systemId ||
    (data.selectedBodyId !== null &&
      (typeof data.selectedBodyId !== 'string' || !data.selectedBodyId)) ||
    ![data.shipId, data.playerId].every(
      (id) => typeof id === 'string' && id.length > 0,
    ) ||
    !['system', 'planet'].includes(data.referenceFrame?.type) ||
    (data.referenceFrame.type === 'planet' &&
      (typeof data.referenceFrame.bodyId !== 'string' ||
        data.referenceFrame.bodyId !== data.bodyId)) ||
    (data.referenceFrame.type === 'system' && !validAstronomicalPosition) ||
    (data.referenceFrame.type === 'planet' &&
      (!validVector(data.position?.planetLocal) ||
        new THREE.Vector3(...(data.position?.planetLocal ?? [])).lengthSq() ===
          0)) ||
    !validRotation ||
    !Number.isFinite(data.velocity?.speed) ||
    data.velocity.speed < 0 ||
    (data.velocity.strafe !== undefined &&
      (!Array.isArray(data.velocity.strafe) ||
        data.velocity.strafe.length !== 2 ||
        !data.velocity.strafe.every(Number.isFinite))) ||
    !validVector(data.velocity?.gravity) ||
    !validVector(data.velocity?.drift) ||
    !validVector(data.velocity?.frame) ||
    !validVector(data.velocity?.orbital) ||
    data.pilot?.context !==
      (data.docking?.onFoot ? 'demo.planetary-walk' : 'demo.flight') ||
    !['keyboard/mouse', 'gamepad'].includes(data.pilot?.device) ||
    !['chase', 'cockpit'].includes(data.camera?.mode) ||
    !Number.isFinite(data.camera?.look?.yaw) ||
    !Number.isFinite(data.camera?.look?.pitch) ||
    !settings ||
    !['virtual', 'direct'].includes(settings.mouseMode) ||
    !Number.isFinite(settings.mouseSteeringSensitivity) ||
    settings.mouseSteeringSensitivity <= 0 ||
    !Number.isFinite(settings.mouseLookSensitivity) ||
    settings.mouseLookSensitivity <= 0 ||
    typeof settings.invertMouseY !== 'boolean'
  ) {
    throw new TypeError('Invalid planetary flight save.');
  }
  if (data.referenceFrame.type === 'planet' && !data.bodyId) {
    throw new TypeError('Invalid planetary flight save.');
  }
  return data;
}

function validateStationDocking(data) {
  const validPose = (pose) =>
    Array.isArray(pose?.position) &&
    pose.position.length === 3 &&
    pose.position.every(Number.isFinite) &&
    Array.isArray(pose.rotation) &&
    pose.rotation.length === 4 &&
    pose.rotation.every(Number.isFinite) &&
    Math.abs(new THREE.Quaternion(...pose.rotation).lengthSq() - 1) < 0.01;
  if (
    !data ||
    ![1, 2].includes(data.version) ||
    (data.version === 2 && ![1, 2].includes(data.interiorVersion)) ||
    ![data.stationId, data.bodyId, data.portId].every(
      (id) => typeof id === 'string' && id.length > 0,
    ) ||
    !validPose(data.ship) ||
    !validPose(data.player) ||
    typeof data.onFoot !== 'boolean' ||
    typeof data.crouched !== 'boolean' ||
    !Number.isFinite(data.pitch)
  ) {
    throw new TypeError('Invalid station docking save.');
  }
}

/** Accepts both the original surface format and the conventional-flight format. */
export function validatePlanetaryExplorationSave(data) {
  if (data?.version === 1) return validatePlanetarySurface(data);
  if (data?.version === 2 && data?.mode === 'flight')
    return validatePlanetaryFlight(data);
  throw new TypeError('Invalid planetary exploration save.');
}

/** Restores poses and ownership after the destination planet frame exists. */
export function restorePlanetarySurface(demo, data) {
  validatePlanetarySurface(data);
  const { world } = demo.engine;
  const {
    player,
    entity: ship,
    frames,
    ownership,
    camera,
  } = demo.travel.flight;
  const body = demo.getDynamicsBody();
  if (
    !body ||
    body.id !== data.bodyId ||
    !demo.planetEntity ||
    world.getComponent(ship, PersistentEntityComponent)?.id !== data.shipId ||
    world.getComponent(player, PersistentEntityComponent)?.id !== data.playerId
  ) {
    throw new Error(
      'Saved pilot, ship, or planet does not match this universe.',
    );
  }
  const toWorldPose = (pose) => ({
    position: toPlanetWorld(new THREE.Vector3(...pose.position), body),
    rotation: body.rotation
      .clone()
      .multiply(new THREE.Quaternion(...pose.rotation))
      .normalize(),
  });
  if (demo.surface.onFoot) demo.surface.enter();
  frames.teleport(ship, toWorldPose(data.ship));
  const state = world.getComponent(ship, SpaceshipStateComponent);
  const flight = world.getComponent(ship, SpaceshipFlightComponent);
  state.state = SpaceshipStateComponent.LANDED;
  flight.motionLocked = true;
  flight.speed = 0;
  flight.strafeVelocity.set(0, 0);
  flight.steering.set(0, 0, 0);
  flight.bank = 0;
  demo.dynamics.gravityVelocity.set(0, 0, 0);
  demo.dynamics.frameDrift.set(0, 0, 0);
  const localPosition = new THREE.Vector3(...data.ship.position);
  demo.landing.anchor = {
    bodyId: body.id,
    localPosition,
    rotation: new THREE.Quaternion(...data.ship.rotation).normalize(),
    up: localPosition.clone().normalize(),
  };
  demo.landing.stateComponent = state;
  const playerPose = toWorldPose(data.player);
  if (data.onFoot) {
    ownership.exitVehicle(player, {
      position: playerPose.position,
      frame: demo.planetEntity,
      isSafePosition: () => true,
    });
  }
  frames.teleport(player, playerPose);
  demo.surface.character.pitch = data.pitch;
  demo.surface.character.crouched = data.crouched;
  demo.surface.character.velocity.set(0, 0, 0);
  camera.mode = data.camera;
  camera.initialized = false;
  demo.physics.setPose(
    ship,
    world.getComponent(ship, TransformComponent).position,
    world.getComponent(ship, TransformComponent).rotation,
  );
  demo.engine.renderSystem.resetInterpolation(ship);
  demo.engine.renderSystem.resetInterpolation(player);
}
