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
import { surfaceVelocity } from './planetaryFlightDynamics.js';
import { toPlanetLocal, toPlanetWorld } from './planetaryReferenceFrame.js';

const DEFAULTS = {
  maxAltitude: 150,
  maxSpeed: 15,
  maxSlopeDegrees: 20,
  clearance: 0.3,
  searchRadius: 40,
  descentSpeed: 5,
  approachSpeed: 10,
  rotationSpeed: 1,
  takeoffHeight: 30,
  takeoffSpeed: 8,
  maxFootprintSampleSpacing: 4,
};

/** Evaluates the sampled terrain beneath the ship's complete landing footprint. */
export function evaluateLanding(
  body,
  transform,
  collision,
  velocity,
  options = {},
) {
  const config = { ...DEFAULTS, ...options };
  if (!body || !collision || !body.heightSampler) {
    return { reason: 'NO SOLID TERRAIN AVAILABLE' };
  }
  const relative = toPlanetLocal(
    transform.position.clone().sub(body.position),
    body,
  );
  const distance = relative.length();
  if (distance === 0) return { reason: 'NO SURFACE BELOW SHIP' };
  const up = relative.normalize();
  const radius = body.descriptor.radiusMetres;
  const centerHeight = body.heightSampler(up.toArray());
  if (!Number.isFinite(centerHeight))
    return { reason: 'TERRAIN DATA UNAVAILABLE' };
  if (distance - radius - centerHeight > config.maxAltitude) {
    return { reason: 'TOO HIGH TO LAND' };
  }
  if (velocity.length() > config.maxSpeed)
    return { reason: 'TOO FAST TO LAND' };

  const forward = new THREE.Vector3(0, 0, -1)
    .applyQuaternion(transform.rotation)
    .applyQuaternion((body.rotation ?? new THREE.Quaternion()).clone().invert())
    .projectOnPlane(up);
  if (forward.lengthSq() < 1e-8) {
    forward.set(1, 0, 0).projectOnPlane(up);
    if (forward.lengthSq() < 1e-8) forward.set(0, 0, 1).projectOnPlane(up);
  }
  forward.normalize();
  const right = forward.clone().cross(up).normalize();
  const rotation = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(right, up, forward.clone().negate()),
  );
  let highest = radius + centerHeight;
  const largerShip = collision.halfExtents.x > 6 ||
    collision.halfExtents.y > 2.5 || collision.halfExtents.z > 10;
  const offsets = (extent) => {
    if (!largerShip) return [-extent, 0, extent];
    const intervals = Math.max(2, 2 * Math.ceil(extent / config.maxFootprintSampleSpacing));
    return Array.from({ length: intervals + 1 }, (_, index) =>
      -extent + index * 2 * extent / intervals);
  };
  // Keep legacy sampling unchanged, but do not stretch its gaps for larger ships.
  for (const x of offsets(collision.halfExtents.x)) {
    for (const z of offsets(collision.halfExtents.z)) {
      if (x === 0 && z === 0) continue;
      const direction = up
        .clone()
        .multiplyScalar(radius + centerHeight)
        .addScaledVector(right, x)
        .addScaledVector(forward, z)
        .normalize();
      const height = body.heightSampler(direction.toArray());
      if (!Number.isFinite(height))
        return { reason: 'TERRAIN DATA UNAVAILABLE' };
      const sample = direction.multiplyScalar(radius + height);
      const vertical = sample.dot(up);
      const horizontal = sample.clone().addScaledVector(up, -vertical).length();
      if (
        Math.atan2(Math.abs(vertical - radius - centerHeight), horizontal) >
        THREE.MathUtils.degToRad(config.maxSlopeDegrees)
      ) {
        return { reason: 'TERRAIN TOO STEEP' };
      }
      highest = Math.max(highest, vertical);
    }
  }
  return {
    up,
    rotation,
    localPosition: up
      .clone()
      .multiplyScalar(highest + collision.halfExtents.y + config.clearance),
  };
}

/** Owns assisted descent and liftoff in a planet's local frame. */
export class PlanetaryLandingSystem {
  constructor({ entity, physics, getBody, hasCoverage, dynamics, ...options }) {
    this.entity = entity;
    this.physics = physics;
    this.getBody = getBody;
    this.hasCoverage = hasCoverage;
    this.dynamics = dynamics;
    this.config = { ...DEFAULTS, ...options };
    if (
      Object.values(this.config).some(
        (value) => !Number.isFinite(value) || value <= 0,
      ) ||
      this.config.maxSlopeDegrees >= 90
    ) {
      throw new RangeError('Invalid planetary landing assist settings.');
    }
    this.anchor = null;
    this.message = null;
    this.messageTime = 0;
    this.velocity = new THREE.Vector3();
  }

  initialize(world) {
    this.world = world;
    this.stateComponent = world.getComponent(
      this.entity,
      SpaceshipStateComponent,
    );
  }

  notify(message) {
    this.message = message;
    this.messageTime = 3;
  }

  interrupt(state, flight, transform, body, message) {
    this.notify(message);
    if (
      state.state === SpaceshipStateComponent.TAKING_OFF &&
      transform.position.distanceTo(
        toPlanetWorld(this.anchor.localPosition, body),
      ) < 0.001
    ) {
      state.state = SpaceshipStateComponent.LANDED;
      return;
    }
    state.state = SpaceshipStateComponent.IN_FLIGHT;
    flight.motionLocked = false;
    this.anchor = null;
  }

  findSite(body, transform, collision, velocity) {
    const initial = evaluateLanding(
      body,
      transform,
      collision,
      velocity,
      this.config,
    );
    if (initial.reason && initial.reason !== 'TERRAIN TOO STEEP')
      return initial;
    const local = toPlanetLocal(
      transform.position.clone().sub(body.position),
      body,
    );
    const up = local.clone().normalize();
    const right = new THREE.Vector3(1, 0, 0).projectOnPlane(up);
    if (right.lengthSq() < 1e-8) right.set(0, 0, 1).projectOnPlane(up);
    right.normalize();
    const forward = right.clone().cross(up).normalize();
    const candidates = [new THREE.Vector3()];
    for (const radius of [
      this.config.searchRadius / 2,
      this.config.searchRadius,
    ]) {
      for (let index = 0; index < 8; index++) {
        const angle = (index * Math.PI) / 4;
        candidates.push(
          right
            .clone()
            .multiplyScalar(Math.cos(angle) * radius)
            .addScaledVector(forward, Math.sin(angle) * radius),
        );
      }
    }
    let reason = 'TERRAIN TOO STEEP';
    const margin = collision.halfExtents.length();
    if (!this.hasCoverage(local, margin)) {
      return { reason: 'TERRAIN COLLISION COVER NOT READY' };
    }
    for (const offset of candidates) {
      const direction = local.clone().add(offset).normalize();
      const candidate = {
        position: toPlanetWorld(
          direction.clone().multiplyScalar(local.length()),
          body,
        ),
        rotation: transform.rotation,
      };
      const result = evaluateLanding(
        body,
        candidate,
        collision,
        velocity,
        this.config,
      );
      if (result.reason) {
        if (result.reason === 'TERRAIN DATA UNAVAILABLE')
          reason = result.reason;
        continue;
      }
      if (!this.hasCoverage(result.localPosition, margin)) {
        reason = 'TERRAIN COLLISION COVER NOT READY';
        continue;
      }
      if (
        !this.physics.boxClear(
          this.entity,
          toPlanetWorld(result.localPosition, body),
          (body.rotation ?? new THREE.Quaternion())
            .clone()
            .multiply(result.rotation),
          collision.halfExtents,
        )
      ) {
        reason = 'LANDING SITE OBSTRUCTED';
        continue;
      }
      return {
        ...result,
        approachRadius: Math.max(
          local.length(),
          result.localPosition.length() + 1,
        ),
      };
    }
    return { reason };
  }

  fixedUpdate(delta, input) {
    this.velocity.set(0, 0, 0);
    this.messageTime = Math.max(0, this.messageTime - delta);
    if (this.messageTime === 0) this.message = null;
    const transform = this.world.getComponent(this.entity, TransformComponent);
    const flight = this.world.getComponent(
      this.entity,
      SpaceshipFlightComponent,
    );
    let state = this.world.getComponent(this.entity, SpaceshipStateComponent);
    if (state !== this.stateComponent) {
      if (!state) {
        state = this.world.addComponent(
          this.entity,
          new SpaceshipStateComponent({
            state: SpaceshipStateComponent.IN_FLIGHT,
          }),
        );
      }
      if (this.anchor || state.state !== SpaceshipStateComponent.IN_FLIGHT) {
        state.state = SpaceshipStateComponent.IN_FLIGHT;
        flight.motionLocked = false;
        this.anchor = null;
        this.dynamics.gravityVelocity.set(0, 0, 0);
        this.notify('LANDING FRAME NOT RESTORED');
      }
      this.stateComponent = state;
    }
    const collision = this.world.getComponent(
      this.entity,
      VehicleCollisionComponent,
    );
    const propulsion = this.world.getComponent(
      this.entity,
      PropulsionStateComponent,
    );
    const body = this.getBody();

    if (
      state.state !== SpaceshipStateComponent.IN_FLIGHT &&
      (!this.anchor || body?.id !== this.anchor.bodyId)
    ) {
      state.state = SpaceshipStateComponent.IN_FLIGHT;
      flight.motionLocked = false;
      this.anchor = null;
      this.notify('LANDING FRAME UNAVAILABLE');
    }
    if (
      input?.getAction('landing').pressed &&
      state.state === SpaceshipStateComponent.IN_FLIGHT
    ) {
      if (
        flight.motionLocked ||
        flight.externalMovement ||
        propulsion?.state !== PROPULSION_STATES.CONVENTIONAL
      ) {
        this.notify('RETURN TO CONVENTIONAL FLIGHT');
      } else {
        const velocity = surfaceVelocity(
          transform,
          flight,
          this.dynamics.gravityVelocity,
          this.dynamics.frameDrift,
        );
        const result = this.findSite(body, transform, collision, velocity);
        if (result.reason) this.notify(result.reason);
        else {
          this.anchor = { ...result, bodyId: body.id, approaching: true };
          state.state = SpaceshipStateComponent.LANDING;
          flight.motionLocked = true;
          flight.speed = 0;
          flight.strafeVelocity.set(0, 0);
          flight.steering.set(0, 0, 0);
          flight.bank = 0;
          this.dynamics.gravityVelocity.set(0, 0, 0);
          this.dynamics.frameDrift?.set(0, 0, 0);
          this.notify('LANDING ASSIST ENGAGED');
        }
      }
    }
    if (
      input?.getAction('takeoff').pressed &&
      state.state === SpaceshipStateComponent.LANDED
    ) {
      if (
        this.hasCoverage(
          toPlanetLocal(transform.position.clone().sub(body.position), body),
          collision.halfExtents.length(),
        )
      ) {
        state.state = SpaceshipStateComponent.TAKING_OFF;
        this.notify('TAKEOFF ASSIST ENGAGED');
      } else {
        this.notify('TERRAIN COLLISION COVER NOT READY');
      }
    }
    if (!this.anchor) return;

    if (
      state.state !== SpaceshipStateComponent.LANDED &&
      (!this.hasCoverage(
        toPlanetLocal(transform.position.clone().sub(body.position), body),
        collision.halfExtents.length(),
      ) ||
        !this.hasCoverage(
          this.anchor.localPosition,
          collision.halfExtents.length(),
        ))
    ) {
      this.interrupt(
        state,
        flight,
        transform,
        body,
        'TERRAIN COLLISION COVER LOST',
      );
      return;
    }

    const target = toPlanetWorld(this.anchor.localPosition, body);
    const start = transform.position.clone();
    const targetRotation = (body.rotation ?? new THREE.Quaternion())
      .clone()
      .multiply(this.anchor.rotation);
    const up = this.anchor.up
      .clone()
      .applyQuaternion(body.rotation ?? new THREE.Quaternion());
    if (state.state === SpaceshipStateComponent.LANDED) {
      transform.position.copy(target);
      transform.rotation.copy(targetRotation);
    } else {
      const rotation = transform.rotation
        .clone()
        .rotateTowards(targetRotation, this.config.rotationSpeed * delta);
      let destination = transform.position.clone();
      if (state.state === SpaceshipStateComponent.LANDING) {
        if (rotation.angleTo(targetRotation) < 0.001) {
          if (this.anchor.approaching) {
            destination = body.position
              .clone()
              .addScaledVector(up, this.anchor.approachRadius);
            if (transform.position.distanceTo(destination) < 0.001) {
              this.anchor.approaching = false;
              destination = target;
            }
          } else {
            destination = target;
          }
        }
      } else {
        destination = target.addScaledVector(up, this.config.takeoffHeight);
      }
      if (
        !this.physics.boxClear(
          this.entity,
          transform.position,
          rotation,
          collision.halfExtents,
        )
      ) {
        this.interrupt(
          state,
          flight,
          transform,
          body,
          'ASSIST BLOCKED - CLEAR THE FLIGHT PATH',
        );
      } else {
        transform.rotation.copy(rotation);
        const offset = destination.clone().sub(transform.position);
        const step =
          (state.state === SpaceshipStateComponent.LANDING
            ? this.anchor.approaching
              ? this.config.approachSpeed
              : this.config.descentSpeed
            : this.config.takeoffSpeed) * delta;
        if (offset.length() > step) offset.setLength(step);
        const proposed = transform.position.clone().add(offset);
        if (
          state.state === SpaceshipStateComponent.LANDING &&
          offset.lengthSq() > 0
        ) {
          const local = proposed.clone().sub(body.position);
          const distance = local.length();
          const up = local.normalize();
          const height = body.heightSampler(toPlanetLocal(up, body).toArray());
          const extent = ['x', 'y', 'z'].reduce((sum, axis) => {
            const direction = new THREE.Vector3(
              axis === 'x' ? 1 : 0,
              axis === 'y' ? 1 : 0,
              axis === 'z' ? 1 : 0,
            ).applyQuaternion(rotation);
            return (
              sum + Math.abs(direction.dot(up)) * collision.halfExtents[axis]
            );
          }, 0);
          if (
            !Number.isFinite(height) ||
            distance <
            body.descriptor.radiusMetres +
            height +
            extent +
            this.config.clearance -
            0.01
          ) {
            this.interrupt(
              state,
              flight,
              transform,
              body,
              'APPROACH BLOCKED - CLIMB OR CHOOSE ANOTHER SITE',
            );
            this.physics.setPose(
              this.entity,
              transform.position,
              transform.rotation,
            );
            return;
          }
        }
        const result = this.physics.resolveBoxMovement(
          this.entity,
          transform.position,
          proposed,
          rotation,
          collision.halfExtents,
          collision.maxSweepStep,
        );
        transform.position.copy(result.position);
        if (result.collided) {
          this.interrupt(
            state,
            flight,
            transform,
            body,
            'ASSIST BLOCKED - CLEAR THE FLIGHT PATH',
          );
        } else if (
          transform.position.distanceTo(destination) < 0.001 &&
          rotation.angleTo(targetRotation) < 0.001
        ) {
          if (
            state.state === SpaceshipStateComponent.LANDING &&
            this.anchor.approaching
          ) {
            this.anchor.approaching = false;
          } else if (state.state === SpaceshipStateComponent.LANDING) {
            state.state = SpaceshipStateComponent.LANDED;
            this.notify('LANDED');
          } else {
            state.state = SpaceshipStateComponent.IN_FLIGHT;
            flight.motionLocked = false;
            this.anchor = null;
            this.notify('CONVENTIONAL FLIGHT');
          }
        }
      }
    }
    this.velocity.copy(transform.position).sub(start).divideScalar(delta);
    this.physics.setPose(this.entity, transform.position, transform.rotation);
  }

  dispose() {
    const flight = this.world?.entities.has(this.entity)
      ? this.world.getComponent(this.entity, SpaceshipFlightComponent)
      : null;
    if (flight) flight.motionLocked = false;
    this.world = null;
  }
}
