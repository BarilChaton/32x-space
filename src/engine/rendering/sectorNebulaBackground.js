import * as THREE from 'three';
import {
  createNebulaCloudTextureData,
  NEBULA_TEXTURE_SIZE,
} from '../procedural/nebulaCloud.js';

const PATCH_SEGMENTS = 12;

/**
 * Projects fixed sector-space cloud patches onto a camera-centered sky shell.
 * Observer coordinates are light-years; shell coordinates are render metres.
 */
export class SectorNebulaBackground {
  static async create(scene, descriptors) {
    const background = new SectorNebulaBackground(scene);
    try {
      for (const descriptor of descriptors) {
        const data = await createNebulaCloudTextureData(descriptor);
        background.addCloud(descriptor, data);
      }
      return background;
    } catch (error) {
      background.dispose();
      throw error;
    }
  }

  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'Sector nebula background';
    this.group.visible = false;
    this.clouds = [];
    this.sectorClouds = [];
    this.observer = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.sectorRotation = new THREE.Quaternion();
    this.radius = 0;
    scene.add(this.group);
  }

  addCloud(descriptor, data) {
    const texture = new THREE.DataTexture(
      data,
      NEBULA_TEXTURE_SIZE,
      NEBULA_TEXTURE_SIZE,
    );
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    const geometry = new THREE.PlaneGeometry(
      1,
      1,
      PATCH_SEGMENTS,
      PATCH_SEGMENTS,
    );
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = descriptor.id;
    mesh.renderOrder = -100;
    mesh.frustumCulled = false;
    mesh.userData.selectable = false;
    this.group.add(mesh);

    const center = new THREE.Vector3(...descriptor.positionLy);
    const normal = center.clone().normalize();
    const up =
      Math.abs(normal.y) < 0.9
        ? new THREE.Vector3(0, 1, 0)
        : new THREE.Vector3(1, 0, 0);
    const right = up.cross(normal).normalize();
    const vertical = normal.clone().cross(right);
    const orientation = new THREE.Quaternion().setFromAxisAngle(
      normal,
      descriptor.roll,
    );
    right.applyQuaternion(orientation);
    vertical.applyQuaternion(orientation);
    const uv = geometry.getAttribute('uv');
    const sectorVertices = [];
    for (let index = 0; index < uv.count; index += 1) {
      sectorVertices.push(
        center
          .clone()
          .addScaledVector(right, (uv.getX(index) - 0.5) * descriptor.widthLy)
          .addScaledVector(
            vertical,
            (uv.getY(index) - 0.5) * descriptor.heightLy,
          ),
      );
    }
    this.clouds.push({ mesh, texture, sectorVertices });
    const lastRow = PATCH_SEGMENTS * (PATCH_SEGMENTS + 1);
    this.sectorClouds.push({
      id: descriptor.id,
      pixels: data,
      size: NEBULA_TEXTURE_SIZE,
      cornersLy: [
        sectorVertices[lastRow].toArray(),
        sectorVertices[lastRow + PATCH_SEGMENTS].toArray(),
        sectorVertices[0].toArray(),
      ],
    });
  }

  /** Local flight/rebases move only the shell; system travel changes projection. */
  update(cameraPosition, observerPositionLy, sectorRotation, radius) {
    this.group.position.copy(cameraPosition);
    if (
      this.radius === radius &&
      this.observer.equals(observerPositionLy) &&
      this.sectorRotation.equals(sectorRotation)
    )
      return;
    this.radius = radius;
    this.observer.copy(observerPositionLy);
    this.sectorRotation.copy(sectorRotation);
    const direction = new THREE.Vector3();
    for (const { mesh, sectorVertices } of this.clouds) {
      const positions = mesh.geometry.getAttribute('position');
      sectorVertices.forEach((vertex, index) => {
        direction
          .copy(vertex)
          .sub(observerPositionLy)
          .normalize()
          .applyQuaternion(sectorRotation)
          .multiplyScalar(radius);
        positions.setXYZ(index, direction.x, direction.y, direction.z);
      });
      positions.needsUpdate = true;
    }
    this.group.visible = true;
  }

  dispose() {
    this.scene.remove(this.group);
    for (const { mesh, texture } of this.clouds) {
      mesh.geometry.dispose();
      mesh.material.dispose();
      texture.dispose();
    }
    this.clouds.length = 0;
    this.sectorClouds.length = 0;
  }
}
