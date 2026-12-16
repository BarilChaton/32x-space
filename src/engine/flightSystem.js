import * as THREE from 'three';
import { TransformComponent } from './components.js';

/** Arcade flight parameters and device-independent pilot commands, in ship-local axes. */
export class SpaceshipFlightComponent {
  constructor(options = {}) {
    this.config = {
      maxSpeed: 45,
      boostSpeed: 90,
      acceleration: 18,
      deceleration: 5,
      braking: 35,
      maneuverability: 1.5,
      steeringSmoothing: 6,
      steeringLimit: 1,
      steeringCurve: 1,
      autoBank: 0.35,
      ...options,
    };
    this.speed = 0;
    this.controls = {
      pitch: 0,
      yaw: 0,
      roll: 0,
      thrust: 0,
      brake: 0,
      boost: false,
    };
    this.steering = new THREE.Vector3();
    this.bank = 0;
  }
}

/** Integrates arcade flight at the world's fixed timestep; forward is local -Z. */
export class FlightSystem {
  initialize(world) {
    this.world = world;
  }

  fixedUpdate(delta) {
    for (const id of this.world.query(
      TransformComponent,
      SpaceshipFlightComponent,
    )) {
      const transform = this.world.getComponent(id, TransformComponent);
      const flight = this.world.getComponent(id, SpaceshipFlightComponent);
      const { config, controls } = flight;
      const clamp = THREE.MathUtils.clamp;
      const thrust = clamp(controls.thrust, 0, 1);
      const brake = clamp(controls.brake, 0, 1);
      const target =
        thrust * (controls.boost ? config.boostSpeed : config.maxSpeed);
      const rate =
        brake > 0
          ? config.braking * brake
          : target > flight.speed
            ? config.acceleration
            : config.deceleration;
      flight.speed = THREE.MathUtils.lerp(
        flight.speed,
        brake > 0 ? 0 : target,
        1 - Math.exp((-rate * delta) / Math.max(1, config.maxSpeed)),
      );
      const shape = (value) => {
        const limited = clamp(
          value,
          -config.steeringLimit,
          config.steeringLimit,
        );
        return Math.sign(limited) * Math.abs(limited) ** config.steeringCurve;
      };
      const desired = new THREE.Vector3(
        shape(controls.pitch),
        shape(controls.yaw),
        shape(controls.roll),
      );
      const smoothing = 1 - Math.exp(-config.steeringSmoothing * delta);
      flight.steering.lerp(desired, smoothing);
      const rollAxis = new THREE.Vector3(0, 0, 1);
      transform.rotation.multiply(
        new THREE.Quaternion().setFromAxisAngle(rollAxis, -flight.bank),
      );
      flight.bank = THREE.MathUtils.lerp(
        flight.bank,
        -shape(controls.yaw) * config.autoBank,
        smoothing,
      );
      const angular = flight.steering
        .clone()
        .multiplyScalar(config.maneuverability * delta);
      const angle = angular.length();
      if (angle > 0)
        transform.rotation
          .multiply(
            new THREE.Quaternion().setFromAxisAngle(angular.normalize(), angle),
          )
          .normalize();
      transform.rotation
        .multiply(
          new THREE.Quaternion().setFromAxisAngle(rollAxis, flight.bank),
        )
        .normalize();
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
        transform.rotation,
      );
      transform.position.addScaledVector(forward, flight.speed * delta);
    }
  }

  dispose() {
    this.world = null;
  }
}
