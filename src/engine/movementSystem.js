import { TransformComponent, VelocityComponent } from './components.js';

/** Integrates linear velocity into entity transforms at the fixed timestep. */
export class MovementSystem {
  initialize(world) {
    this.world = world;
  }

  fixedUpdate(delta) {
    for (const entityId of this.world.query(
      TransformComponent,
      VelocityComponent,
    )) {
      const transform = this.world.getComponent(entityId, TransformComponent);
      const velocity = this.world.getComponent(entityId, VelocityComponent);
      transform.position.addScaledVector(velocity.velocity, delta);
    }
  }

  dispose() {
    this.world = null;
  }
}
