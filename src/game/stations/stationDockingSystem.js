import * as THREE from 'three';

import {
  TransformComponent,
} from '../../engine/ecs/components.js';

import {
  SpaceshipFlightComponent,
  SpaceshipStateComponent,
  VehicleCollisionComponent,
} from '../../engine/controllers/flightSystem.js';

import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../travel/propulsionState.js';

import {
  surfaceVelocity,
} from '../planets/planetaryFlightDynamics.js';
import { stationDockingClearanceIssue, stationShipMovementIsClear } from './stationShipClearance.js';

/**
 * Automatic docking at station ports.
 *
 * Reserves a bay and holds the ship in its station-relative pose.
 */
export class StationDockingSystem {
  constructor(demo) {
    this.demo = demo;

    this.mode = 'idle';
    this.mustClear = false;

    // Ship position relative to the station centre.
    this.relative = new THREE.Vector3();
    this.brakingVelocity = new THREE.Vector3();
  }

  get busy() {
    return this.mode !== 'idle';
  }

  /** Rebuilds the runtime port reservation for a saved, fully docked ship. */
  restoreDocked(relative, station = this.demo.starterStation, portId = station.primaryPortId) {
    const d = this.demo;
    const ship = d.travel.flight.entity;
    const collider = d.engine.world.getComponent(
      ship,
      VehicleCollisionComponent,
    );
    const shipId = String(ship);
    const port = this.getPort(station, portId);
    const issue = collider && port
      ? stationDockingClearanceIssue(station, port, collider.halfExtents)
      : 'SAVED DOCKING PORT UNAVAILABLE';
    if (issue) throw new Error(`The saved docking port is unsafe: ${issue}.`);
    if (
      this.busy ||
      !collider ||
      !station.portReservations.reserve(
        portId,
        shipId,
        collider.halfExtents.toArray().map((value) => value * 2),
      )
    ) {
      throw new Error('The saved docking port is unavailable.');
    }
    this.reservedStation = station;
    this.reservedShipId = shipId;
    this.reservedPortId = portId;
    this.relative.copy(relative);
    this.brakingVelocity.set(0, 0, 0);
    this.mustClear = false;
    this.mode = 'docked';
    const flight = d.engine.world.getComponent(ship, SpaceshipFlightComponent);
    flight.motionLocked = true;
    flight.speed = 0;
    flight.strafeVelocity.set(0, 0);
    flight.steering.set(0, 0, 0);
    flight.bank = 0;
    d.travel.flight.throttle = 0;
    d.dynamics.gravityVelocity.set(0, 0, 0);
    d.dynamics.frameDrift.set(0, 0, 0);
  }

  get message() {
    if (
      this.mode === 'braking' ||
      this.mode === 'approach' ||
      this.mode === 'align'
    ) {
      return 'DOCKING ASSIST ENGAGED / K CANCEL';
    }

    if (this.mode === 'docked') {
      return this.demo.surface?.stationOnFoot
        ? 'DOCKED / RETURN TO SHIP TO UNDOCK'
        : 'DOCKED / E EXIT / T UNDOCK';
    }

    if (this.mode === 'departure') {
      return 'UNDOCKING / K CANCEL';
    }

    return null;
  }

  fixedUpdate(delta, input) {
    const d = this.demo;
    const record = d.travel.currentPresentation;

    const ship = d.travel.flight.entity;
    const world = d.engine.world;

    const transform = world.getComponent(
      ship,
      TransformComponent,
    );

    const flight = world.getComponent(
      ship,
      SpaceshipFlightComponent,
    );

    const state = world.getComponent(
      ship,
      SpaceshipStateComponent,
    );

    const collider = world.getComponent(
      ship,
      VehicleCollisionComponent,
    );

    const propulsion = world.getComponent(
      ship,
      PropulsionStateComponent,
    );

    const candidates = [
      d.starterStation,
      ...(d.stationVisuals?.visuals ?? []),
    ].filter((candidate) =>
      candidate?.systemId === d.travel.navigation.currentSystemId,
    );
    let station = this.busy ? this.reservedStation : null;
    let port = this.busy
      ? this.getPort(station, this.reservedPortId)
      : null;
    if (!station && transform) {
      let nearestDistance = Infinity;
      for (const candidate of candidates) {
        if (
          candidate === d.starterStation &&
          d.activeBodyId !== candidate.bodyId
        ) continue;
        const position = d.getBodyPosition(candidate.bodyId);
        const offset = candidate.getOffsetAt(record?.elapsed ?? 0);
        if (!position || !offset) continue;
        const rotation = candidate.group?.quaternion ?? new THREE.Quaternion();
        const centre = position.clone().add(offset);
        for (const candidatePort of this.getPorts(candidate)) {
          if (!candidatePort.operational) continue;
          const entry = new THREE.Vector3(...candidatePort.position)
            .add(new THREE.Vector3(0, candidatePort.gateHeight + 80, 0))
            .applyQuaternion(rotation);
          const distance = transform.position.distanceTo(centre.clone().add(entry));
          if (distance < nearestDistance) {
            station = candidate;
            port = candidatePort;
            nearestDistance = distance;
          }
        }
      }
    }
    const body = station
      ? d.getBodyPosition(station.bodyId)
      : null;

    if (
      !station ||
      !port ||
      !record ||
      !body ||
      !transform ||
      !flight ||
      !collider ||
      !Number.isFinite(delta) ||
      delta <= 0 ||
      d.travel.navigation.currentSystemId !== station.systemId ||
      (station === d.starterStation && d.activeBodyId !== station.bodyId)
    ) {
      if (this.busy) {
        if (flight) {
          this.release(flight, null);
        } else {
          this.releasePort();
          this.mode = 'idle';
        }
      }

      return;
    }

    const time = record.elapsed ?? 0;

    const offset = station.getOffsetAt(time);

    const previousOffset = station.getOffsetAt(
      time - delta * d.travel.simulationRate,
    );

    const previousBody =
      station === d.starterStation
        ? null
        : record.presentation.destination(
            station.bodyId,
            time - delta * d.travel.simulationRate,
          );
    const currentBody =
      station === d.starterStation
        ? null
        : record.presentation.destination(station.bodyId, time);
    if (
      !offset ||
      !previousOffset ||
      (station === d.starterStation
        ? !d.orbitalVelocity
        : !currentBody || !previousBody)
    ) {
      if (this.busy) {
        this.release(flight, null);
      }

      return;
    }

    const centre = body.clone().add(offset);

    const stationVelocity = offset.clone().sub(previousOffset);
    if (station === d.starterStation) {
      stationVelocity.divideScalar(delta).add(d.orbitalVelocity);
    } else {
      stationVelocity
        .add(currentBody.position.relativeTo(previousBody.position))
        .divideScalar(delta);
    }

    const dockingRotation =
      station.group?.quaternion?.clone() ?? new THREE.Quaternion();
    const inverseRotation = dockingRotation.clone().invert();

    const frameVelocity =
      d.shipFrame.parent !== null && d.frameVelocity
        ? d.frameVelocity
        : new THREE.Vector3();

    // Hold the ship above the guide, with clearance for its collider.
    const pad = new THREE.Vector3(...port.position);
    const dock = pad
      .clone()
      .add(
        new THREE.Vector3(
          0,
          collider.halfExtents.y + 2,
          0,
        ),
      )
      .applyQuaternion(dockingRotation);

    // Align 80 metres above the gate before descending through it.
    // Keep this independent of the ship's height above the pad.
    const entry = pad
      .clone()
      .add(
        new THREE.Vector3(
          0,
          port.gateHeight + 80,
          0,
        ),
      )
      .applyQuaternion(dockingRotation);

    const entryPoint = centre.clone().add(entry);

    const distance = transform.position.distanceTo(entryPoint);

    const shipLocal = transform.position
      .clone()
      .sub(centre)
      .applyQuaternion(inverseRotation);
    const gateY = pad.y + port.gateHeight;

    const radius = collider.halfExtents.length();

    // After undocking or cancelling, leave the area before capture can
    // engage again.
    if (this.mustClear && distance > 150) {
      this.mustClear = false;
    }

    if (!this.busy) {
      // Check the station's generated solid parts directly. A physics
      // collider may be absent if the ship is already inside that part.
      const shipInStationSpace = shipLocal;

      const overlapsStation = station.solidParts.some((part) => {
        const relative = shipInStationSpace
          .clone()
          .sub(part.position);

        // A bounding sphere gives conservative clearance for any ship
        // orientation during the capture and alignment stages.
        return (
          Math.abs(relative.x) <= part.halfExtents.x + radius &&
          Math.abs(relative.y) <= part.halfExtents.y + radius &&
          Math.abs(relative.z) <= part.halfExtents.z + radius
        );
      });

      if (overlapsStation) {
        return;
      }

      if (
        this.mustClear ||
        distance > 120 ||
        radius >= 55 ||
        shipLocal.y < gateY + radius + 5 ||
        flight.motionLocked ||
        flight.externalMovement ||
        state?.state !== SpaceshipStateComponent.IN_FLIGHT ||
        propulsion?.state !== PROPULSION_STATES.CONVENTIONAL ||
        d.travel.flight.controlledFlight !== flight ||
        d.travel.jump.pending
      ) {
        return;
      }

      const relativeVelocity = surfaceVelocity(
        transform,
        flight,
        d.dynamics.gravityVelocity,
        d.dynamics.frameDrift,
      )
        .add(frameVelocity)
        .sub(stationVelocity);

      // Approach slowly relative to the station.
      if (relativeVelocity.length() > 40) {
        return;
      }

      // Reserve the working hangar before taking control of the ship.
      // The ECS entity ID is sufficient for this in-memory prototype.
      const shipId = String(ship);

      const shipSize = collider.halfExtents
        .toArray()
        .map((value) => value * 2);

      const issue = stationDockingClearanceIssue(station, port, collider.halfExtents);
      if (issue) {
        d.landing.notify(issue);
        return;
      }

      if (
        !station.portReservations.reserve(
          port.id,
          shipId,
          shipSize,
        )
      ) {
        return;
      }

      this.reservedStation = station;
      this.reservedShipId = shipId;
      this.reservedPortId = port.id;

      this.relative.copy(transform.position).sub(centre);

      // Store the ship's current movement relative to the station.
      // The docking system will reduce it gradually.
      this.brakingVelocity.copy(relativeVelocity);
      this.mode = 'braking';

      flight.motionLocked = true;
      flight.speed = 0;
      flight.strafeVelocity.set(0, 0);
      flight.steering.set(0, 0, 0);

      d.travel.flight.throttle = 0;

      d.dynamics.gravityVelocity.set(0, 0, 0);
      d.dynamics.frameDrift.set(0, 0, 0);

      // Flight has already advanced this simulation tick.
      // Begin braking on the next tick.
      return;
    }

    if (station !== d.starterStation) {
      // The selected planet frame may not be the station's host frame.
      const carry = stationVelocity
        .clone()
        .sub(frameVelocity)
        .multiplyScalar(delta);
      const carriedPosition = transform.position.clone().add(carry);
      if (
        !this.stationMovementIsClear(station, centre, carriedPosition, carriedPosition,
          transform.rotation, collider.halfExtents) ||
        !d.physics.boxClear(
          ship,
          carriedPosition,
          transform.rotation,
          collider.halfExtents,
        )
      ) {
        this.release(flight, stationVelocity);
        d.landing.notify('DOCKING PATH BLOCKED');
        return;
      }
      transform.position.copy(carriedPosition);
      d.physics.setPose(ship, transform.position, transform.rotation);
    }

    if (
      (
        this.mode === 'braking' ||
        this.mode === 'align' ||
        this.mode === 'approach' ||
        this.mode === 'departure'
      ) &&
      input?.getAction('cancelDrive').pressed
    ) {
      const remainingVelocity =
        this.mode === 'braking'
          ? this.brakingVelocity.clone()
          : null;

      this.release(
        flight,
        stationVelocity,
        remainingVelocity,
      );

      return;
    }

    if (
      this.mode === 'docked' &&
      !d.surface?.stationOnFoot &&
      input?.getAction('takeoff').pressed
    ) {
      this.mode = 'departure';
    }

    if (this.mode === 'braking') {
      const speed = this.brakingVelocity.length();

      // Metres per second squared.
      const brakingAcceleration = 30;

      const nextSpeed = Math.max(
        0,
        speed - brakingAcceleration * delta,
      );

      if (speed > 0) {
        // Use the average speed over this tick for smooth movement.
        this.relative.addScaledVector(
          this.brakingVelocity,
          ((speed + nextSpeed) * 0.5 * delta) / speed,
        );

        this.brakingVelocity.multiplyScalar(
          nextSpeed / speed,
        );
      }

      const desired = centre.clone().add(this.relative);

      if (transform.position.distanceTo(desired) > 250) {
        this.release(flight, stationVelocity);
        d.landing.notify('DOCKING INTERRUPTED');
        return;
      }

      if (!this.stationMovementIsClear(station, centre, transform.position, desired,
        transform.rotation, collider.halfExtents)) {
        this.release(flight, stationVelocity);
        d.landing.notify('DOCKING PATH BLOCKED');
        return;
      }
      const result = d.physics.resolveBoxMovement(
        ship,
        transform.position,
        desired,
        transform.rotation,
        collider.halfExtents,
        2,
      );

      transform.position.copy(result.position);

      d.physics.setPose(
        ship,
        transform.position,
        transform.rotation,
      );

      if (result.collided) {
        this.release(flight, stationVelocity);
        d.landing.notify('DOCKING PATH BLOCKED');
        return;
      }

      if (nextSpeed === 0) {
        this.mode = 'align';
      }

      return;
    }

    // Keep the ship's top facing away from the station-local pad.
    if (this.mode === 'align') {
      const nextRotation = transform.rotation.clone();

      // Rotate smoothly instead of snapping to the docking orientation.
      const rotationSpeed = Math.PI / 3; // 60 degrees per second

      nextRotation.rotateTowards(
        dockingRotation,
        rotationSpeed * delta,
      );

      // Check that rotating the ship at its current position is clear.
      if (
        !this.stationMovementIsClear(station, centre, transform.position, transform.position,
          nextRotation, new THREE.Vector3(radius, radius, radius)) ||
        !d.physics.boxClear(
          ship,
          transform.position,
          nextRotation,
          collider.halfExtents,
        )
      ) {
        this.release(flight, stationVelocity);
        d.landing.notify('DOCKING ROTATION BLOCKED');
        return;
      }

      transform.rotation.copy(nextRotation);
    } else if (
      this.mode === 'approach' ||
      this.mode === 'docked' ||
      this.mode === 'departure'
    ) {
      transform.rotation.copy(dockingRotation);
    }

    const goal =
      this.mode === 'align' || this.mode === 'departure'
        ? entry.clone()
        : dock.clone();

    if (this.mode !== 'docked') {
      const step = goal.clone().sub(this.relative);
      const length = step.length();

      if (length > 0) {
        const dockingSpeed = 10;

        this.relative.addScaledVector(
          step,
          Math.min(1, dockingSpeed * delta / length),
        );
      }
    }

    const desired = centre.clone().add(this.relative);

    // Avoid an unbounded collision sweep if the reference frame changes
    // unexpectedly.
    if (transform.position.distanceTo(desired) > 250) {
      this.release(flight, stationVelocity);
      d.landing.notify('DOCKING INTERRUPTED');
      return;
    }

    if (!this.stationMovementIsClear(station, centre, transform.position, desired,
      transform.rotation, collider.halfExtents)) {
      this.release(flight, stationVelocity);
      d.landing.notify('DOCKING PATH BLOCKED');
      return;
    }
    const result = d.physics.resolveBoxMovement(
      ship,
      transform.position,
      desired,
      transform.rotation,
      collider.halfExtents,
      2,
    );

    transform.position.copy(result.position);

    d.physics.setPose(
      ship,
      transform.position,
      transform.rotation,
    );

    if (result.collided) {
      this.release(flight, stationVelocity);
      d.landing.notify('DOCKING PATH BLOCKED');
      return;
    }

    if (
      this.mode === 'approach' ||
      this.mode === 'docked' ||
      this.mode === 'departure'
    ) {
      d.shipFrame.commit();
      d.travel.flight.frames.sync();
    }

    if (this.relative.distanceTo(goal) < 0.001) {
      if (
        this.mode === 'align' &&
        transform.rotation.angleTo(dockingRotation) < 0.001
      ) {
        this.mode = 'approach';
      } else if (this.mode === 'approach') {
        this.mode = 'docked';
      } else if (this.mode === 'departure') {
        this.release(flight, stationVelocity);
      }
    }
  }

  releasePort() {
    if (!this.reservedStation) {
      return;
    }

    this.reservedStation.portReservations.release(
      this.reservedPortId,
      this.reservedShipId,
    );

    this.reservedStation = null;
    this.reservedShipId = null;
    this.reservedPortId = null;
  }

  getPorts(station) {
    return station.bays ?? [{
      id: station.primaryPortId,
      operational: true,
      position: station.dockingOffset.toArray(),
      gateHeight: station.dockingGateHeight,
    }];
  }

  getPort(station, portId) {
    return this.getPorts(station).find((port) => port.id === portId);
  }

  stationMovementIsClear(station, centre, from, to, rotation, halfExtents) {
    const inverse = (station.group?.quaternion ?? new THREE.Quaternion()).clone().invert();
    return stationShipMovementIsClear(
      station,
      from.clone().sub(centre).applyQuaternion(inverse),
      to.clone().sub(centre).applyQuaternion(inverse),
      halfExtents,
      inverse.multiply(rotation),
    );
  }

  dispose() {
    this.releasePort();
  }

  release(flight, stationVelocity, relativeVelocity = null) {
    const d = this.demo;

    this.releasePort();

    flight.motionLocked = false;
    flight.speed = 0;
    flight.strafeVelocity.set(0, 0);

    d.travel.flight.throttle = 0;

    d.dynamics.gravityVelocity.set(0, 0, 0);

    if (stationVelocity) {
      const frameVelocity =
        d.shipFrame.parent !== null && d.frameVelocity
          ? d.frameVelocity
          : new THREE.Vector3();

      d.dynamics.frameDrift
        .copy(stationVelocity)
        .sub(frameVelocity);

      if (relativeVelocity) {
        d.dynamics.frameDrift.add(relativeVelocity);
      }
    } else {
      d.dynamics.frameDrift.set(0, 0, 0);
    }

    this.brakingVelocity.set(0, 0, 0);
    this.mode = 'idle';
    this.mustClear = true;
  }
}