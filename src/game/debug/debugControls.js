import * as THREE from 'three';

import { TransformComponent } from '../../engine/ecs/components.js';

import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../../engine/controllers/flightSystem.js';

import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../travel/propulsionState.js';

import { isKnownGood } from '../resources/goodsCatalogue.js';

import {
  supportsSolidTerrain,
  createPlanetaryHeightSampler,
  createPlanetTerrainDescriptor,
  terrainReliefBound,
} from '../planets/planetaryTerrain.js';
import { planetaryRotation } from '../planets/planetaryReferenceFrame.js';
import { isFloraEligibleBody } from '../planets/planetaryFlora.js';
import { getStationDestination } from '../stations/stationPositions.js';
import {
  PlayerControllerComponent,
  PilotSeatComponent,
} from '../../engine/controllers/controllerOwnership.js';
import {
  debugAsteroidFields,
  debugAsteroidArrival,
} from './debugAsteroidFields.js';

/**
 * Available destinations in the currently active star system.
 */
export function debugDestinations(demo) {
  const record = demo.travel.currentPresentation;

  if (!record) return [];

  const bodies = record.solarSystem.planets
    .concat(record.solarSystem.moons)
    .map((body) => ({
      kind: 'body',
      id: body.id,
      label: body.name ?? body.id,
    }));

  for (const station of demo.travel.universe.stations ?? []) {
    if (station.systemId !== demo.travel.navigation.currentSystemId) continue;
    bodies.push({
      kind: 'station',
      id: station.id,
      label: station.name,
    });
  }

  for (const star of record.solarSystem.stars) {
    bodies.push({
      kind: 'star',
      id: star.id,
      label: star.name ?? star.id,
    });
  }

  return bodies;
}

/**
 * Flora-eligible solid planets and moons in every star system, current system
 * first. Uses generated body data only; no terrain is built.
 */
export function findFloraWorlds(demo) {
  const { travel } = demo;
  const currentSystemId = travel.navigation.currentSystemId;
  const worlds = [];

  for (const system of travel.universe.systems) {
    const { planets, moons } = travel.generator.generateSolarSystem(
      travel.universe,
      system,
    );

    for (const body of planets.concat(moons)) {
      if (!isFloraEligibleBody(body)) continue;
      worlds.push({
        kind: 'body',
        id: body.id,
        label: body.name ?? body.id,
        bodyType: body.parentPlanetId ? 'moon' : 'planet',
        systemName: system.name ?? system.id,
        inCurrentSystem: system.id === currentSystemId,
      });
    }
  }

  return worlds.sort(
    (a, b) => Number(b.inCurrentSystem) - Number(a.inCurrentSystem),
  );
}

/** Reports the closest active flora shape relative to the on-foot player's facing. */
export function nearestActiveFloraCollider(demo) {
  if (!demo.surface?.onFoot || !demo.floraColliders) return null;
  const world = demo.engine.world;
  const player = world.getComponent(
    demo.travel.flight.player,
    TransformComponent,
  );
  let nearest = null;
  for (const entry of demo.floraColliders.active.values()) {
    const transform = world.getComponent(entry.entity, TransformComponent);
    const offset = transform.position.clone().sub(player.position);
    const distance = offset.length();
    if (nearest && distance >= nearest.distance) continue;
    offset.applyQuaternion(player.rotation.clone().invert());
    nearest = {
      form: entry.form,
      distance,
      right: offset.x,
      forward: -offset.z,
    };
  }
  return nearest;
}

// Close to the ground, within landing-assist range and above flight clearance.
const PATCH_ARRIVAL_ALTITUDE_METRES = 35;

/**
 * The flora patch verified for this universe's starting system, as a teleport
 * target. Null when the save's starting rule did not verify one.
 */
export function startingFloraDestination(demo) {
  const patch = demo.startingFloraPatch;
  if (!patch) return null;
  const { travel } = demo;
  const system = travel.universe.systems.find(
    (item) => item.id === patch.systemId,
  );
  const body = travel.generator
    .generateSolarSystem(travel.universe, system)
    .planets.find((item) => item.id === patch.bodyId);
  return {
    kind: 'surface',
    id: patch.bodyId,
    label: body.name ?? body.id,
    systemName: system.name ?? system.id,
    inCurrentSystem: patch.systemId === travel.navigation.currentSystemId,
    direction: patch.direction,
    landingDirection: patch.landingDirection,
  };
}

/** Level ship pose above a surface target's landing site, facing its patch. */
function surfaceArrival(demo, generatedBody, body, time, target) {
  const descriptor = createPlanetTerrainDescriptor(generatedBody, {
    isMoon: Boolean(generatedBody.parentPlanetId),
    version: demo.travel.universe?.generatorVersions?.planetaryTerrain,
  });
  const landing = new THREE.Vector3().fromArray(target.landingDirection);
  const offset = new THREE.Vector3().fromArray(target.direction).sub(landing);
  const patchDistance = offset.length() * descriptor.radiusMetres;
  offset.projectOnPlane(landing);
  if (offset.lengthSq() === 0) {
    offset.set(1, 0, 0).projectOnPlane(landing);
    if (offset.lengthSq() === 0) offset.set(0, 0, 1).projectOnPlane(landing);
  }
  const distance =
    descriptor.radiusMetres +
    createPlanetaryHeightSampler(descriptor)(target.landingDirection) +
    PATCH_ARRIVAL_ALTITUDE_METRES;
  const { rotation: planet } = planetaryRotation(generatedBody, time);
  const up = landing.applyQuaternion(planet);
  const forward = offset.applyQuaternion(planet).normalize();
  return {
    position: body.position
      .clone()
      .addMeters(up.clone().multiplyScalar(distance)),
    rotation: new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        forward.clone().cross(up),
        up,
        forward.clone().negate(),
      ),
    ),
    patchDistance,
  };
}

/**
 * Teleport the ship near a destination in the current system.
 */
export function debugTeleport(demo, target) {
  const { travel } = demo;
  const record = travel.currentPresentation;
  const world = demo.engine.world;
  const ship = travel.flight.entity;

  const transform = world.getComponent(ship, TransformComponent);

  const flight = world.getComponent(ship, SpaceshipFlightComponent);

  const state = world.getComponent(ship, SpaceshipStateComponent);

  const propulsion = world.getComponent(ship, PropulsionStateComponent);

  const collision = world.getComponent(ship, VehicleCollisionComponent);

  if (
    demo.surface?.onFoot ||
    state?.state !== SpaceshipStateComponent.IN_FLIGHT ||
    demo.stationDocking?.busy ||
    travel.jump.pending ||
    flight?.externalMovement ||
    flight?.motionLocked ||
    propulsion?.state !== PROPULSION_STATES.CONVENTIONAL
  ) {
    throw new Error(
      'Board and undock the ship, and finish any drive manoeuvre first.',
    );
  }

  if (!record || !transform || !flight || !collision || !target) {
    throw new Error('Teleport destination unavailable.');
  }

  if (target.kind === 'asteroid-field') {
    const pilot = world.getComponent(
      travel.flight.player,
      PlayerControllerComponent,
    );
    const seat = world.getComponent(ship, PilotSeatComponent);
    if (
      pilot?.seat !== ship ||
      pilot.target !== ship ||
      seat?.occupant !== travel.flight.player
    ) {
      throw new Error('Board the ship before teleporting.');
    }
    if (
      target.systemId &&
      target.systemId !== travel.navigation.currentSystemId
    ) {
      throw new Error('The selected field belongs to a different system.');
    }
    const fields = debugAsteroidFields(demo);
    if (!fields.length) throw new Error('No asteroid fields in this system.');
    const selected = target.id
      ? fields.find((entry) => entry.field.id === target.id)
      : fields[0];
    if (!selected) throw new Error('The selected field is not in this system.');
    if (selected.field.kind === 'ring') {
      throw new Error(
        'The selected field is a planetary ring. Ring teleport is unavailable until its moving reference frame is supported.',
      );
    }
    const arrival = debugAsteroidArrival(
      demo,
      selected,
      collision.halfExtents.length(),
    );
    applyDebugArrival(demo, {
      ...arrival,
      velocity: new THREE.Vector3(),
      time: record.elapsed,
      bodyId: null,
      body: null,
    });
    return 'Teleported near a stellar asteroid belt. Nearby asteroids are solid.';
  }

  const station =
    target.kind === 'station'
      ? (travel.universe.stations ?? []).find((item) => item.id === target.id)
      : null;
  if (
    target.kind === 'station' &&
    (!station || station.systemId !== travel.navigation.currentSystemId)
  ) {
    throw new Error('Station is not in this system.');
  }

  if (!['body', 'star', 'surface'].includes(target.kind) && !station) {
    throw new Error('Unknown destination.');
  }

  const bodyId = station ? station.bodyId : target.id;

  const generatedBodies = station
    ? record.solarSystem.planets.concat(
        record.solarSystem.moons,
        record.solarSystem.stars,
      )
    : target.kind === 'star'
      ? record.solarSystem.stars
      : record.solarSystem.planets.concat(record.solarSystem.moons);
  const generatedBody = generatedBodies.find((body) => body.id === bodyId);

  if (!generatedBody) {
    throw new Error('Body is not in this system.');
  }

  const time = record.elapsed;

  const body = record.presentation.destination(bodyId, time);

  const previous = record.presentation.destination(
    bodyId,
    time - travel.simulationRate / 60,
  );

  if (!body || !previous || !Number.isFinite(body.radiusMetres)) {
    throw new Error('Body position unavailable.');
  }

  // Match the body's orbital velocity at the destination.
  const velocity = body.position
    .relativeTo(previous.position)
    .multiplyScalar(60);

  let position;
  let direction;
  let arrival;

  if (target.kind === 'surface') {
    arrival = surfaceArrival(demo, generatedBody, body, time, target);
    position = arrival.position;
  } else if (station) {
    const destination = getStationDestination(record, station, time);
    const previousDestination = getStationDestination(
      record,
      station,
      time - travel.simulationRate / 60,
    );
    if (!destination || !previousDestination) {
      throw new Error('Station position unavailable.');
    }
    velocity
      .copy(destination.position.relativeTo(previousDestination.position))
      .multiplyScalar(60);
    const radius = collision.halfExtents.length() + 10;
    const safety = record.presentation.safetyBodies(time, time);
    const isClear = (candidate) =>
      safety.every(
        (other) =>
          candidate.distanceTo(other.position) > other.radiusMetres + radius,
      );
    const starter =
      demo.starterStation?.id === station.id ? demo.starterStation : null;
    if (starter) {
      for (const height of [500, 1000, 2000, 4000]) {
        const local = starter.dockingOffset
          .clone()
          .add(new THREE.Vector3(0, starter.dockingGateHeight + height, 0));
        const blocked = starter.solidParts.some((part) => {
          const relative = local.clone().sub(part.position);
          return (
            Math.abs(relative.x) <= part.halfExtents.x + radius &&
            Math.abs(relative.y) <= part.halfExtents.y + radius &&
            Math.abs(relative.z) <= part.halfExtents.z + radius
          );
        });
        if (!blocked) {
          const candidate = destination.position.clone().addMeters(local);
          if (!isClear(candidate)) continue;
          position = candidate;
          direction = new THREE.Vector3(0, -1, 0);
          break;
        }
      }
    } else {
      const visual = demo.stationVisuals.visuals.find(
        (item) => item.group.userData.stationId === station.id,
      );
      if (!visual) throw new Error('Station visual unavailable.');
      const bounds = new THREE.Box3().setFromObject(visual.group);
      if (bounds.isEmpty()) throw new Error('Station bounds unavailable.');
      const clearance =
        bounds.getSize(new THREE.Vector3()).length() / 2 + radius + 500;
      const outward = destination.position
        .relativeTo(body.position)
        .normalize();
      const candidate = destination.position
        .clone()
        .addMeters(outward.clone().multiplyScalar(clearance));
      if (isClear(candidate)) {
        position = candidate;
        direction = outward.negate();
      }
    }
  } else {
    const relief = supportsSolidTerrain(generatedBody)
      ? terrainReliefBound(
          createPlanetTerrainDescriptor(generatedBody, {
            isMoon: Boolean(generatedBody.parentPlanetId),

            version: travel.universe?.generatorVersions?.planetaryTerrain,
          }),
        )
      : 0;

    const distance =
      target.kind === 'star'
        ? Math.max(
            body.radiusMetres * 2.5,
            body.radiusMetres + collision.halfExtents.length() + 1_000,
          )
        : Math.max(
            body.radiusMetres * 1.5,
            body.radiusMetres + relief + 200_000,
          );

    const safety = record.presentation.safetyBodies(time, time);
    const terrainRelief = new Map();
    if (target.kind === 'star') {
      for (const nearbyStation of travel.universe.stations ?? []) {
        if (nearbyStation.systemId !== travel.navigation.currentSystemId) {
          continue;
        }
        const visual =
          demo.starterStation?.id === nearbyStation.id
            ? demo.starterStation
            : demo.stationVisuals.visuals.find(
                (item) => item.group.userData.stationId === nearbyStation.id,
              );
        if (!visual) throw new Error('Station visual unavailable.');
        const destination = getStationDestination(record, nearbyStation, time);
        if (!destination) throw new Error('Station position unavailable.');
        const radiusMetres = visual.solidParts.reduce(
          (radius, part) =>
            Math.max(
              radius,
              part.position.length() + part.halfExtents.length(),
            ),
          0,
        );
        safety.push({
          id: nearbyStation.id,
          position: destination.position,
          radiusMetres,
        });
      }
      for (const other of record.solarSystem.planets.concat(
        record.solarSystem.moons,
      )) {
        if (!supportsSolidTerrain(other)) continue;
        terrainRelief.set(
          other.id,
          terrainReliefBound(
            createPlanetTerrainDescriptor(other, {
              isMoon: Boolean(other.parentPlanetId),
              version: travel.universe?.generatorVersions?.planetaryTerrain,
            }),
          ),
        );
      }
    }

    const directions = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, -1, 0),
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0, -1),
    ];

    for (const candidateDirection of directions) {
      const candidate = body.position
        .clone()
        .addMeters(candidateDirection.clone().multiplyScalar(distance));

      const clear = safety.every(
        (other) =>
          other.id === bodyId ||
          candidate.distanceTo(other.position) >
            other.radiusMetres +
              100_000 +
              (target.kind === 'star'
                ? collision.halfExtents.length() +
                  (terrainRelief.get(other.id) ?? 0)
                : 0),
      );

      if (clear) {
        position = candidate;
        direction = candidateDirection.clone().negate();
        break;
      }
    }
  }

  if (!position || (!direction && !arrival)) {
    throw new Error('No safe arrival position found.');
  }

  if (!station && supportsSolidTerrain(generatedBody)) {
    const angularVelocity = planetaryRotation(
      generatedBody,
      time,
    ).angularVelocity.multiplyScalar(travel.simulationRate);
    velocity.add(angularVelocity.cross(position.relativeTo(body.position)));
  }

  const rotation =
    arrival?.rotation ??
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      direction,
    );

  applyDebugArrival(demo, { position, rotation, velocity, time, bodyId, body });

  if (arrival) {
    return (
      `Teleported above the verified landing site on ${target.label}. ` +
      'Press L to land, then leave the ship. The flora patch is about ' +
      `${Math.round(arrival.patchDistance)} m ahead of the ship's nose.`
    );
  }

  return `Teleported near ${target.label}.`;
}

function applyDebugArrival(
  demo,
  { position, rotation, velocity, time, bodyId, body },
) {
  const { travel } = demo;
  const world = demo.engine.world;
  const ship = travel.flight.entity;
  const transform = world.getComponent(ship, TransformComponent);
  const flight = world.getComponent(ship, SpaceshipFlightComponent);
  demo.releasePlanetFrame();

  demo.dynamics.gravityVelocity.set(0, 0, 0);
  demo.dynamics.frameDrift.copy(velocity);
  demo.resetStationVelocityAssist();

  travel.flight.throttle = 0;
  flight.speed = 0;
  flight.strafeVelocity.set(0, 0);
  flight.steering.set(0, 0, 0);
  flight.landingRequested = false;

  Object.assign(flight.controls, {
    pitch: 0,
    yaw: 0,
    roll: 0,
    strafeX: 0,
    strafeY: 0,
    thrust: 0,
    brake: 0,
    boost: false,
  });

  demo.frameBodyId = bodyId;
  demo.frameBodyPosition = body?.position.clone() ?? null;
  demo.frameBodyElapsed = time;
  demo.initialFrameCapture = false;

  if (
    bodyId &&
    demo.terrain.bodyById?.has(bodyId) &&
    demo.terrain.selectedBody?.id !== bodyId
  ) {
    demo.terrain.selectBody(bodyId);
    demo.activeBodyId = bodyId;
  }

  travel.applyArrival(ship, {
    position: position.toVector3(),
    astronomicalPosition: position,
    rotation,
  });

  travel.floatingOrigin.rebaseObserver(
    world.getComponent(ship, TransformComponent).position,
  );

  demo.physics.setPose(ship, transform.position, transform.rotation);
}

/**
 * Explicit debug commands. This does not evaluate JavaScript.
 */
export function debugCommand(demo, line) {
  const parts = line.trim().split(/\s+/).filter(Boolean);

  const command = (parts.shift() ?? '').toLowerCase();

  const count = (expected) => {
    if (parts.length !== expected) {
      throw new Error('Wrong number of arguments. Type help.');
    }
  };

  if (command === 'help') {
    count(0);

    return (
      'Commands: help; list; goto <number>; ' +
      'time <1|2|5|10|50|100>; credits <amount>; ' +
      'give <good_id> <quantity>.'
    );
  }

  if (command === 'list') {
    count(0);

    return (
      debugDestinations(demo)
        .map((item, index) => `${index + 1}. ${item.label} (${item.kind})`)
        .join('\n') || 'No destinations in this system.'
    );
  }

  if (command === 'goto') {
    count(1);

    if (!/^\d+$/.test(parts[0])) {
      throw new Error('Use goto followed by a list number.');
    }

    const number = Number(parts[0]);

    return debugTeleport(demo, debugDestinations(demo)[number - 1]);
  }

  if (command === 'time') {
    count(1);

    if (!['1', '2', '5', '10', '50', '100'].includes(parts[0])) {
      throw new Error('Time speed must be 1, 2, 5, 10, 50 or 100.');
    }

    const speed = Number(parts[0]);
    demo.engine.debugTimeScale = speed;

    return (
      `Simulation speed: ${speed}x. ` +
      'Closing the debug menu resets it to 1x.'
    );
  }

  if (command === 'credits') {
    count(1);

    if (!/^\d+$/.test(parts[0]) || !Number.isSafeInteger(Number(parts[0]))) {
      throw new Error('Use a non-negative whole number.');
    }

    demo.stationMarket.playerCredits = Number(parts[0]);

    return `Credits set to ${parts[0]}.`;
  }

  if (command === 'give') {
    count(2);

    const [id, raw] = parts;
    const amount = Number(raw);

    if (
      !isKnownGood(id) ||
      !/^\d+$/.test(raw) ||
      !Number.isSafeInteger(amount) ||
      amount < 1
    ) {
      throw new Error('Use give <known_good_id> <positive_quantity>.');
    }

    if (demo.shipCargo.availableSpace(id) < amount) {
      throw new Error('Not enough ship cargo space.');
    }

    demo.shipCargo.add(id, amount);

    return `Added ${amount} ${id} to ship cargo.`;
  }

  if (!command) return '';

  throw new Error('Unknown command. Type help.');
}
