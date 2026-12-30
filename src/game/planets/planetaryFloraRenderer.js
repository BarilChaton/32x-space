import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function colored(geometry, color) {
  const rgb = new THREE.Color(color);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function makeGeometry(parts) {
  const result = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return result;
}

/** Owns shared flora assets and per-terrain-chunk instance buffers. */
export class PlanetaryFloraRenderer {
  constructor() {
    const ground = [
      [0, 0, 0.32, 0.7],
      [-0.38, 0.15, 0.25, 0.5],
      [0.35, -0.2, 0.28, 0.55],
    ].map(([x, z, radius, height]) => {
      const blade = new THREE.ConeGeometry(radius, height, 5);
      blade.translate(x, height / 2, z);
      return colored(blade, 0x7dba54);
    });
    const shrub = new THREE.IcosahedronGeometry(0.9, 0);
    shrub.scale(1, 0.7, 0.85);
    shrub.translate(0, 0.55, 0);
    const trunk = new THREE.CylinderGeometry(0.12, 0.22, 1.8, 5);
    trunk.translate(0, 0.9, 0);
    const crown = new THREE.ConeGeometry(1.05, 2.4, 6);
    crown.translate(0, 2.5, 0);
    this.geometries = {
      ground: makeGeometry(ground),
      shrub: colored(shrub, 0x50883b),
      tree: makeGeometry([colored(trunk, 0x76513a), colored(crown, 0x438054)]),
    };
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1,
    });
  }

  createChunk(parent, plants, positions, indices, resolution) {
    const batches = [];
    const chunk = { batches, resolution };
    try {
      for (const form of ['ground', 'shrub', 'tree']) {
        const items = plants.filter((plant) => plant.form === form);
        if (!items.length) continue;
        const mesh = new THREE.InstancedMesh(
          this.geometries[form],
          this.material,
          items.length,
        );
        mesh.raycast = () => {};
        batches.push({ mesh, items });
        for (let i = 0; i < items.length; i += 1) {
          mesh.setColorAt(
            i,
            new THREE.Color().setRGB(
              items[i].tint,
              items[i].tint,
              items[i].tint,
            ),
          );
        }
        parent.add(mesh);
      }
      this.updateChunk(chunk, positions, indices);
    } catch (error) {
      this.disposeChunk(chunk);
      throw error;
    }
    return chunk;
  }

  /** Reprojects bases onto the actual stitched terrain triangles. */
  updateChunk(chunk, positions, indices) {
    const { resolution } = chunk;
    const stride = resolution + 1;
    const point = new THREE.Vector3();
    const up = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const spin = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    const axis = new THREE.Vector3(0, 1, 0);
    for (const { mesh, items } of chunk.batches) {
      for (let i = 0; i < items.length; i += 1) {
        const plant = items[i];
        const px = plant.u * resolution;
        const py = plant.v * resolution;
        let found = false;
        for (
          let y = Math.max(0, Math.floor(py) - 1);
          y <= Math.min(resolution - 1, Math.floor(py) + 1) && !found;
          y += 1
        ) {
          for (
            let x = Math.max(0, Math.floor(px) - 1);
            x <= Math.min(resolution - 1, Math.floor(px) + 1) && !found;
            x += 1
          ) {
            const offset = (y * resolution + x) * 6;
            for (let triangle = 0; triangle < 2 && !found; triangle += 1) {
              const ids = Array.from(
                indices.subarray(
                  offset + triangle * 3,
                  offset + triangle * 3 + 3,
                ),
              );
              const coords = ids.map((id) => [
                id % stride,
                Math.floor(id / stride),
              ]);
              const [[ax, ay], [bx, by], [cx, cy]] = coords;
              const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
              if (!denominator) continue;
              const a =
                ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denominator;
              const b =
                ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denominator;
              const c = 1 - a - b;
              if (Math.min(a, b, c) < -1e-8) continue;
              point.set(
                ...[0, 1, 2].map(
                  (component) =>
                    positions[ids[0] * 3 + component] * a +
                    positions[ids[1] * 3 + component] * b +
                    positions[ids[2] * 3 + component] * c,
                ),
              );
              found = true;
            }
          }
        }
        if (!found) throw new Error('Unable to project flora onto terrain.');
        up.fromArray(plant.direction);
        point.addScaledVector(up, -0.15);
        rotation.setFromUnitVectors(axis, up);
        spin.setFromAxisAngle(axis, plant.yaw);
        rotation.multiply(spin);
        scale.set(
          plant.size * plant.width,
          plant.size,
          plant.size / plant.width,
        );
        matrix.compose(point, rotation, scale);
        mesh.setMatrixAt(i, matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  disposeChunk(chunk) {
    for (const { mesh } of chunk.batches) {
      mesh.removeFromParent();
      mesh.dispose();
    }
  }

  dispose() {
    for (const geometry of Object.values(this.geometries)) geometry.dispose();
    this.material.dispose();
  }
}
