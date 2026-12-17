import * as THREE from 'three';
import {
  MeshRendererComponent,
  TransformComponent,
  VelocityComponent,
} from '../engine/ecs/components.js';
import { MovementSystem } from '../engine/ecs/movementSystem.js';

export class CubeDemo {
  constructor(world, scene) {
    this.world = world;
    this.scene = scene;
    this.geometry = new THREE.BoxGeometry(1.3, 1.3, 1.3);
    this.material = new THREE.MeshStandardMaterial({
      color: 0x37cde7,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    });
    this.entities = [];
    this.rotationAxes = [
      new THREE.Vector3(1, 0.6, 0.2).normalize(),
      new THREE.Vector3(0.2, 1, 0.5).normalize(),
      new THREE.Vector3(0.5, 0.2, 1).normalize(),
      new THREE.Vector3(1, 0.3, 0.7).normalize(),
      new THREE.Vector3(0.4, 1, 0.2).normalize(),
    ];
    this.movementSystem = this.world.addSystem(new MovementSystem());
    for (let index = 0; index < this.rotationAxes.length; index += 1) {
      const mesh = new THREE.Mesh(this.geometry, this.material);
      const entityId = this.world.createEntity(`Demo Cube ${index + 1}`);
      this.world.addComponent(
        entityId,
        new TransformComponent({
          position: new THREE.Vector3((index - 2) * 1.7, 0, 0),
        }),
      );
      this.world.addComponent(entityId, new MeshRendererComponent(mesh));
      this.world.addComponent(
        entityId,
        new VelocityComponent(new THREE.Vector3((index - 2) * 0.08, 0, 0)),
      );
      this.entities.push(entityId);
    }

    this.ambientLight = new THREE.HemisphereLight(0xc9f5ff, 0x172036, 0.5);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2);
    this.keyLight.position.set(-3, 5, 6);
    this.scene.add(this.ambientLight, this.keyLight);
  }

  update(delta) {
    for (const entityId of this.world.query(
      TransformComponent,
      MeshRendererComponent,
    )) {
      const transform = this.world.getComponent(entityId, TransformComponent);
      const axis = this.rotationAxes[this.entities.indexOf(entityId)];
      if (axis) {
        transform.rotation.multiply(
          new THREE.Quaternion().setFromAxisAngle(axis, delta * 0.8),
        );
      }
    }
  }

  dispose() {
    for (const entityId of this.entities) {
      this.world.destroyEntity(entityId);
    }
    this.scene.remove(this.ambientLight, this.keyLight);
    this.world.removeSystem(this.movementSystem);
  }
}
