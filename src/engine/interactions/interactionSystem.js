import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
} from '../ecs/components.js';

/** Reusable camera-ray or proximity interaction target. */
export class InteractionComponent {
  constructor({
    prompt,
    distance = 3,
    mode = 'raycast',
    available = () => true,
    interact,
  }) {
    if (typeof prompt !== 'string' || !prompt)
      throw new TypeError('Interactions require a prompt.');
    if (!Number.isFinite(distance) || distance <= 0)
      throw new RangeError('Interaction distance must be positive.');
    if (!['raycast', 'proximity'].includes(mode))
      throw new TypeError(`Unknown interaction mode: ${mode}`);
    if (typeof available !== 'function' || typeof interact !== 'function')
      throw new TypeError(
        'Interactions require availability and behavior callbacks.',
      );
    this.prompt = prompt;
    this.distance = distance;
    this.mode = mode;
    this.available = available;
    this.interact = interact;
  }
}

/** Selects and activates entity interactions using the camera and active action map. */
export class InteractionSystem {
  constructor(
    world,
    camera,
    { getActor, onPrompt = () => { }, proximityFromActor = false },
  ) {
    if (typeof getActor !== 'function')
      throw new TypeError('InteractionSystem requires an actor resolver.');
    this.world = world;
    this.camera = camera;
    this.getActor = getActor;
    this.onPrompt = onPrompt;
    this.proximityFromActor = proximityFromActor;
    this.raycaster = new THREE.Raycaster();
    this.center = new THREE.Vector2(0, 0);
    this.currentTarget = null;
  }

  initialize(world) {
    this.world = world;
  }

  update(_delta, _input) {
    const actor = this.getActor();
    const nextTarget = actor ? this.findTarget(actor) : null;
    if (nextTarget !== this.currentTarget) {
      this.currentTarget = nextTarget;
      this.onPrompt(
        nextTarget === null
          ? ''
          : this.world.getComponent(nextTarget, InteractionComponent).prompt,
        nextTarget,
      );
    }
  }

  fixedUpdate(_delta, input) {
    const actor = this.getActor();
    if (input?.getAction('interact').pressed && this.currentTarget !== null) {
      const interaction = this.world.getComponent(
        this.currentTarget,
        InteractionComponent,
      );
      if (interaction?.available(this.world, this.currentTarget, actor)) {
        interaction.interact(this.world, this.currentTarget, actor);
      }
    }
  }

  findTarget(actor) {
    this.camera.updateMatrixWorld(true);
    const origin = this.camera.getWorldPosition(new THREE.Vector3());
    const candidates = this.world.query(
      TransformComponent,
      InteractionComponent,
    );
    this.raycaster.setFromCamera(this.center, this.camera);
    const raycastEntities = new Map();
    for (const entity of candidates) {
      const interaction = this.world.getComponent(entity, InteractionComponent);
      if (interaction.mode !== 'raycast') continue;
      const renderer = this.world.getComponent(entity, MeshRendererComponent);
      if (renderer) {
        renderer.object.updateMatrixWorld(true);
        raycastEntities.set(renderer.object, entity);
      }
    }

    const hits = this.raycaster.intersectObjects(
      [...raycastEntities.keys()],
      true,
    );
    for (const hit of hits) {
      let object = hit.object;
      while (object && !raycastEntities.has(object)) object = object.parent;
      const entity = object ? raycastEntities.get(object) : null;
      if (entity === null) continue;
      const interaction = this.world.getComponent(entity, InteractionComponent);
      if (
        hit.distance <= interaction.distance &&
        interaction.available(this.world, entity, actor)
      ) {
        return entity;
      }
    }

    const actorTransform = this.world.getComponent(actor, TransformComponent);

    const proximityOrigin =
      this.proximityFromActor && actorTransform
        ? actorTransform.position
        : origin;

    let closest = null;
    let closestDistance = Infinity;

    for (const entity of candidates) {
      const interaction = this.world.getComponent(entity, InteractionComponent);
      if (interaction.mode !== 'proximity') continue;
      const transform = this.world.getComponent(entity, TransformComponent);
      const distance = proximityOrigin.distanceTo(transform.position);
      if (
        distance <= interaction.distance &&
        distance < closestDistance &&
        interaction.available(this.world, entity, actor)
      ) {
        closest = entity;
        closestDistance = distance;
      }
    }
    return closest;
  }

  onEntityDestroyed(entity) {
    if (this.currentTarget !== entity) return;
    this.currentTarget = null;
    this.onPrompt('', null);
  }

  dispose() {
    if (this.currentTarget !== null) this.onPrompt('', null);
    this.currentTarget = null;
    this.world = null;
  }
}
