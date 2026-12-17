import * as THREE from 'three';
import { TransformComponent } from '../engine/ecs/components.js';
import {
  ControlTargetComponent,
  ControllerOwnership,
  PlayerControllerComponent,
} from '../engine/controllers/controllerOwnership.js';
import {
  ReferenceFrameSystem,
  ReferenceFrameComponent,
} from '../engine/coordinates/referenceFrameSystem.js';
import {
  CHARACTER_BINDINGS,
  CharacterComponent,
  CharacterSystem,
} from '../engine/controllers/characterSystem.js';
import { FirstPersonCamera } from '../engine/cameras/firstPersonCamera.js';

/** Separate handcrafted collision course for the character controller. */
export class CharacterDemo {
  constructor(engine, hud, physics) {
    this.engine = engine;
    this.world = engine.world;
    this.physics = physics;
    this.hud = hud;
    this.elapsed = 0;
    this.entities = [];
    this.group = new THREE.Group();
    this.materials = [
      new THREE.MeshStandardMaterial({ color: 0x4d7180, flatShading: true }),
      new THREE.MeshStandardMaterial({ color: 0x9a7754, flatShading: true }),
      new THREE.MeshStandardMaterial({ color: 0x338c8b, flatShading: true }),
    ];
    this.group.add(new THREE.HemisphereLight(0xc9f5ff, 0x253040, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2);
    light.position.set(-5, 10, 5);
    this.group.add(light);
    engine.scene.add(this.group);
    engine.input.registerContext('character.demo', CHARACTER_BINDINGS);
    this.frames = new ReferenceFrameSystem(this.world);
    this.ownership = this.world.addSystem(
      new ControllerOwnership(this.world, engine.input, this.frames),
    );
    this.player = this.world.createEntity('Character');
    this.entities.push(this.player);
    this.world.addComponent(
      this.player,
      new TransformComponent({ position: new THREE.Vector3(0, 2, 5) }),
    );
    this.character = this.world.addComponent(
      this.player,
      new CharacterComponent(),
    );
    this.world.addComponent(
      this.player,
      new PlayerControllerComponent('character.demo'),
    );
    this.world.addComponent(this.player, new ControlTargetComponent());
    this.ownership.claimCharacter(this.player);
    this.previousFov = engine.camera.fov;
    this.camera = new FirstPersonCamera(engine.camera, {
      fieldOfView: 70,
      headBob: true,
    });

    this.box([0, -0.5, 0], [24, 1, 24], 0);
    this.box([0, 2, -12], [24, 4, 0.5], 0);
    this.box([-12, 2, 0], [0.5, 4, 24], 0);
    this.box([12, 2, 0], [0.5, 4, 24], 0);
    this.box([0, 2, 12], [24, 4, 0.5], 0);
    for (let i = 0; i < 5; i++)
      this.box(
        [-7, 0.125 + i * 0.125, 2 - i * 0.6],
        [2, 0.25 + i * 0.25, 0.6],
        1,
      );
    this.box([-7, 1.25, -2.2], [3, 0.5, 3], 1);
    this.box([5, 0.5, -4], [3, 0.3, 5], 2, Math.PI / 10);
    this.box([5, 1.3, -7.5], [3, 0.5, 2], 2);
    this.box([-1.2, 1.5, -5], [0.4, 3, 4], 0);
    this.box([1.2, 1.5, -5], [0.4, 3, 4], 0);
    this.box([0, 1.4, -5], [2.4, 0.3, 4], 1);
    const platform = this.box([5, 0.4, 5], [2, 0.4, 2], 2);
    this.platform = platform.entity;
    this.movingMesh = platform.mesh;
    this.motion = {
      fixedUpdate: (delta) => {
        this.elapsed += delta;
        const platform = this.world.getComponent(
          this.platform,
          TransformComponent,
        );
        platform.position.x = 5 + Math.sin(this.elapsed) * 2;
        this.movingMesh.position.copy(platform.position);
      },
    };
    this.world.addSystem(this.motion);
    this.world.addSystem(this.frames);
    this.world.addSystem(this.physics);
    this.characterSystem = this.world.addSystem(
      new CharacterSystem(this.physics),
    );
    this.viewSystem = this.world.addSystem({
      update: (delta) => {
        const transform = this.world.getComponent(
          this.player,
          TransformComponent,
        );
        this.camera.update(transform, delta, this.character);
        this.hud.speed.textContent = this.character.speed.toFixed(1);
        this.hud.grounded.textContent = this.character.grounded ? 'YES' : 'NO';
        const frame = this.world.getComponent(
          this.player,
          ReferenceFrameComponent,
        );
        this.hud.frame.textContent = frame
          ? this.world.getEntityName(frame.parent)
          : 'WORLD';
      },
    });
  }

  box(position, size, material, rotationX = 0) {
    const entity = this.world.createEntity('Course collider');
    this.entities.push(entity);
    const rotation = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      rotationX,
    );
    const transform = this.world.addComponent(
      entity,
      new TransformComponent({
        position: new THREE.Vector3(...position),
        rotation,
      }),
    );
    this.physics.createBox(
      entity,
      new THREE.Vector3(...size).multiplyScalar(0.5),
      transform,
    );
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...size),
      this.materials[material],
    );
    mesh.position.copy(transform.position);
    mesh.quaternion.copy(rotation);
    this.group.add(mesh);
    return { entity, mesh };
  }

  dispose() {
    this.engine.camera.fov = this.previousFov;
    this.engine.camera.updateProjectionMatrix();
    this.world.removeSystem(this.viewSystem);
    this.world.removeSystem(this.characterSystem);
    for (const entity of this.entities) this.world.destroyEntity(entity);
    this.world.removeSystem(this.ownership);
    this.world.removeSystem(this.motion);
    this.world.removeSystem(this.frames);
    this.world.removeSystem(this.physics);
    this.engine.input.unregisterContext('character.demo');
    this.engine.scene.remove(this.group);
    this.group.traverse((object) => object.geometry?.dispose());
    this.materials.forEach((material) => material.dispose());
  }
}
