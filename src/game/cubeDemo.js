import * as THREE from 'three';

export class CubeDemo {
  constructor(scene) {
    this.scene = scene;
    this.geometry = new THREE.BoxGeometry(2, 2, 2);
    this.material = new THREE.MeshStandardMaterial({
      color: 0x37cde7,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    });
    this.cube = new THREE.Mesh(this.geometry, this.material);
    this.scene.add(this.cube);

    this.ambientLight = new THREE.HemisphereLight(0xc9f5ff, 0x172036, 0.5);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 2);
    this.keyLight.position.set(-3, 5, 6);
    this.scene.add(this.ambientLight, this.keyLight);
  }

  update(delta) {
    this.cube.rotation.x += delta * 0.55;
    this.cube.rotation.y += delta * 0.8;
  }

  dispose() {
    this.scene.remove(this.cube, this.ambientLight, this.keyLight);
    this.geometry.dispose();
    this.material.dispose();
  }
}
