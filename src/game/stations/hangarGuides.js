import * as THREE from 'three';

const AVAILABLE = new THREE.Color(0x55aaff);
const RESERVED = new THREE.Color(0xff3d3d);
const GUIDE_HEIGHT = 72;
const BEAM_WIDTH = 1.6;
const HALO_WIDTH = 4;

/** Station-local, non-interactive guides for operational hangar openings. */
export class HangarGuides {
  constructor(group, bays) {
    this.bays = bays;
    this.occupied = Array.from({ length: bays.length });
    this.geometry = new THREE.BoxGeometry(1, 1, 1);
    this.materials = [
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    ];
    // The chamfered frame encloses the 64-metre square shaft rather than
    // cutting across its corners.
    const outline = [
      [-45, -35],
      [-35, -45],
      [35, -45],
      [45, -35],
      [45, 35],
      [35, 45],
      [-35, 45],
      [-45, 35],
    ];
    const segments = [];
    for (const bay of bays) {
      const [x, y, z] = bay.position;
      const base = y + (bay.gateHeight ?? 75) + 3;
      const point = ([dx, dz], height) =>
        new THREE.Vector3(x + dx, base + height, z + dz);
      for (let index = 0; index < outline.length; index++) {
        const next = (index + 1) % outline.length;
        for (const height of [0, GUIDE_HEIGHT]) {
          segments.push([
            point(outline[index], height),
            point(outline[next], height),
          ]);
        }
        if (index % 2 === 0) {
          segments.push([
            point(outline[index], 0),
            point(outline[index], GUIDE_HEIGHT),
          ]);
        }
      }
    }
    this.segmentsPerBay = segments.length / bays.length;
    this.meshes = this.materials.map((material, layer) => {
      const mesh = new THREE.InstancedMesh(
        this.geometry,
        material,
        segments.length,
      );
      mesh.name = layer === 0 ? 'hangar-guide-beams' : 'hangar-guide-glow';
      mesh.raycast = () => {};
      const transform = new THREE.Object3D();
      const direction = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0);
      for (const [index, [start, end]] of segments.entries()) {
        direction.subVectors(end, start);
        transform.position.copy(start).add(end).multiplyScalar(0.5);
        transform.quaternion.setFromUnitVectors(
          up,
          direction.clone().normalize(),
        );
        const width = layer === 0 ? BEAM_WIDTH : HALO_WIDTH;
        transform.scale.set(width, direction.length(), width);
        transform.updateMatrix();
        mesh.setMatrixAt(index, transform.matrix);
      }
      mesh.computeBoundingSphere();
      group.add(mesh);
      return mesh;
    });
    this.group = group;
  }

  update(reservations) {
    let changed = false;
    for (const [bayIndex, bay] of this.bays.entries()) {
      const occupied = reservations.owner(bay.id) !== null;
      if (this.occupied[bayIndex] === occupied) continue;
      this.occupied[bayIndex] = occupied;
      const color = occupied ? RESERVED : AVAILABLE;
      for (const mesh of this.meshes) {
        for (let index = 0; index < this.segmentsPerBay; index++) {
          mesh.setColorAt(bayIndex * this.segmentsPerBay + index, color);
        }
      }
      changed = true;
    }
    if (changed) {
      for (const mesh of this.meshes) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    for (const mesh of this.meshes) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
