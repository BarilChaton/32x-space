import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createAlienFloraGeometry } from './planetaryAlienFloraGeometry.js';
import { EXPANDED_FLORA_FORMS } from './planetaryFloraForms.js';
import { createPartGeometry } from '../editor/partGeometry.js';
import {
  floraCollisionBox,
  mergeFloraCollisionParts,
} from './planetaryFloraCollisionGeometry.js';

function colored(geometry, color) {
  const rgb = new THREE.Color(color);
  const colors = new Float32Array(geometry.getAttribute('position').count * 3);
  for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function makeGeometry(parts) {
  const result = mergeGeometries(parts);
  if (!result) throw new Error('Unable to merge flora geometry.');
  mergeFloraCollisionParts(result, parts);
  for (const part of parts) part.dispose();
  return result;
}

function stem(from, to, bottomRadius, topRadius) {
  const start = new THREE.Vector3(...from);
  const end = new THREE.Vector3(...to);
  const direction = end.clone().sub(start);
  const geometry = new THREE.CylinderGeometry(
    topRadius,
    bottomRadius,
    direction.length(),
    5,
  );
  floraCollisionBox(
    geometry,
    start.clone().add(end).multiplyScalar(0.5),
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.clone().normalize(),
    ),
    new THREE.Vector3(
      (bottomRadius + topRadius) * 0.4,
      direction.length() / 2,
      (bottomRadius + topRadius) * 0.4,
    ),
  );
  geometry.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.normalize(),
    ),
  );
  geometry.translate(...start.add(end).multiplyScalar(0.5).toArray());
  return colored(geometry, 0xb9b9b9);
}

/** Builds one shared, bounded visual-only mesh from a validated editor design. */
export function createCatalogueFloraGeometry(asset) {
  const geometries = [];
  const collisionParts = [];
  let merged;
  try {
    for (const part of asset.document.parts) {
      let geometry = createPartGeometry(part);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox;
      if (
        part.mesh &&
        box.getSize(new THREE.Vector3()).toArray().some((size) => size < 1e-6)
      ) {
        geometry.dispose();
        throw new RangeError(
          `Flora part ${part.id} must have non-zero thickness for its collision box.`,
        );
      }
      const rotation = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
      );
      const partScale = new THREE.Vector3(...part.scale);
      collisionParts.push({
        centre: box
          .getCenter(new THREE.Vector3())
          .multiply(partScale)
          .applyQuaternion(rotation)
          .add(new THREE.Vector3(...part.position)),
        rotation,
        halfExtents: box
          .getSize(new THREE.Vector3())
          .multiply(partScale)
          .multiply(
            asset.compatibility?.usage === 'visual-flora-v2'
              ? new THREE.Vector3(0.5, 0.5, 0.5)
              : new THREE.Vector3(0.325, 0.5, 0.325),
          ),
      });
      if (geometry.index) {
        const nonIndexed = geometry.toNonIndexed();
        geometry.dispose();
        geometry = nonIndexed;
      }
      geometries.push(geometry);
      const matrix = new THREE.Matrix4().compose(
        new THREE.Vector3(...part.position),
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(...part.rotation.map(THREE.MathUtils.degToRad)),
        ),
        new THREE.Vector3(...part.scale),
      );
      geometry.applyMatrix4(matrix);
      colored(geometry, part.color);
    }
    merged = mergeGeometries(geometries);
    if (!merged) throw new Error(`Unable to merge flora asset ${asset.id}.`);
    merged.userData.floraCollisionParts = collisionParts;
    if (asset.compatibility?.usage === 'visual-flora-v2')
      merged.userData.floraCollisionMaxParts = 8;
    merged.computeBoundingBox();
    if (asset.compatibility?.usage === 'visual-flora-v2') {
      const base = merged.boundingBox.min.y;
      if (base < -0.15 || base > 0.15) {
        throw new RangeError(
          `Flora asset ${asset.id} must have a base near the ground plane.`,
        );
      }
      merged.translate(0, -base, 0);
      for (const part of collisionParts) part.centre.y -= base;
      merged.computeBoundingBox();
    }
    const { min, max } = merged.boundingBox;
    if (
      min.x < -3 ||
      min.z < -3 ||
      max.x > 3 ||
      max.z > 3 ||
      min.y < -0.15 ||
      max.y > 4
    ) {
      throw new RangeError(
        `Flora asset ${asset.id} exceeds the supported ground-relative visual bounds.`,
      );
    }
    merged.computeBoundingSphere();
    return merged;
  } catch (error) {
    merged?.dispose();
    throw error;
  } finally {
    for (const geometry of geometries) geometry.dispose();
  }
}

/** Reject unrenderable official flora before creating or replacing a world. */
export function validateCatalogueFloraAssets(catalogue) {
  for (const asset of catalogue) {
    if (asset.procedural && asset.category === 'flora') {
      const geometry = createCatalogueFloraGeometry(asset);
      geometry.dispose();
    }
  }
}

/** Projects tile-local coordinates onto the current, possibly stitched mesh. */
export function projectFloraOnTerrain(
  u,
  v,
  positions,
  indices,
  resolution,
  point,
) {
  const stride = resolution + 1;
  const px = u * resolution;
  const py = v * resolution;
  for (
    let y = Math.max(0, Math.floor(py) - 1);
    y <= Math.min(resolution - 1, Math.floor(py) + 1);
    y += 1
  ) {
    for (
      let x = Math.max(0, Math.floor(px) - 1);
      x <= Math.min(resolution - 1, Math.floor(px) + 1);
      x += 1
    ) {
      const offset = (y * resolution + x) * 6;
      for (let triangle = 0; triangle < 2; triangle += 1) {
        const ids = Array.from(
          indices.subarray(offset + triangle * 3, offset + triangle * 3 + 3),
        );
        const [[ax, ay], [bx, by], [cx, cy]] = ids.map((id) => [
          id % stride,
          Math.floor(id / stride),
        ]);
        const denominator = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (!denominator) continue;
        const a = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denominator;
        const b = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denominator;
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
        return true;
      }
    }
  }
  return false;
}

/** Owns shared flora assets and per-terrain-chunk instance buffers. */
export class PlanetaryFloraRenderer {
  constructor(assetCatalogue = []) {
    this.catalogueForms = new Map(
      assetCatalogue
        .filter(
          (asset) =>
            asset.category === 'flora' &&
            asset.procedural &&
            ['visual-flora-v1', 'visual-flora-v2'].includes(
              asset.compatibility.usage,
            ),
        )
        .map((asset) => [`catalogue:${asset.id}@${asset.version}`, asset]),
    );
    const ground = [
      [0, 0, 0.32, 0.7],
      [-0.38, 0.15, 0.25, 0.5],
      [0.35, -0.2, 0.28, 0.55],
    ].map(([x, z, radius, height]) => {
      const blade = new THREE.ConeGeometry(radius, height, 5);
      blade.translate(x, height / 2, z);
      return colored(blade, 0xffffff);
    });
    const shrub = new THREE.IcosahedronGeometry(0.9, 0);
    shrub.scale(1, 0.7, 0.85);
    shrub.translate(0, 0.55, 0);
    const trunk = stem([0, 0, 0], [0, 1.8, 0], 0.22, 0.12);
    const crown = new THREE.ConeGeometry(1.05, 2.4, 6);
    crown.translate(0, 2.5, 0);
    const bulb = new THREE.SphereGeometry(0.65, 7, 5);
    bulb.scale(1, 1.15, 0.85);
    bulb.translate(0, 1.55, 0);
    const fan = [-0.65, 0, 0.65].map((angle) => {
      const blade = new THREE.ConeGeometry(0.45, 1.8, 4);
      blade.scale(1, 1, 0.35);
      blade.translate(0, 0.9, 0);
      blade.rotateZ(angle);
      blade.translate(0, 0.3, 0);
      return colored(blade, 0xffffff);
    });
    const cap = new THREE.ConeGeometry(1.15, 0.85, 8);
    cap.translate(0, 2.05, 0);
    this.geometries = {
      ground: makeGeometry(ground),
      shrub: mergeFloraCollisionParts(colored(shrub, 0xffffff), [shrub]),
      tree: makeGeometry([trunk, colored(crown, 0xffffff)]),
      spire: makeGeometry([
        stem([0, 0, 0], [0, 2.6, 0], 0.26, 0.05),
        stem([0, 0.9, 0], [0.8, 2.15, 0], 0.17, 0.03),
        stem([0, 1.25, 0], [-0.7, 2.3, 0.15], 0.16, 0.03),
      ]),
      bulb: makeGeometry([
        stem([0, 0, 0], [0, 1.55, 0], 0.25, 0.16),
        colored(bulb, 0xffffff),
      ]),
      fan: makeGeometry([stem([0, 0, 0], [0, 0.7, 0], 0.24, 0.17), ...fan]),
      column: makeGeometry([
        stem([0, 0, 0], [0, 0.95, 0], 0.42, 0.36),
        stem([0, 0.8, 0], [0, 1.75, 0], 0.39, 0.3),
        stem([0, 1.6, 0], [0, 2.45, 0], 0.32, 0.12),
      ]),
      umbrella: makeGeometry([
        stem([0, 0, 0], [0, 1.85, 0], 0.24, 0.14),
        colored(cap, 0xffffff),
      ]),
    };
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 1,
    });
  }

  createChunk(parent, plants, positions, indices, resolution) {
    const chunk = this.createProjectedChunk(parent, plants, (plant, point) =>
      projectFloraOnTerrain(
        plant.u,
        plant.v,
        positions,
        indices,
        resolution,
        point,
      ),
    );
    chunk.resolution = resolution;
    return chunk;
  }

  createProjectedChunk(parent, plants, project) {
    const batches = [];
    const chunk = { batches };
    try {
      const groups = new Map();
      for (const plant of plants) {
        if (
          !Object.hasOwn(this.geometries, plant.form) &&
          !EXPANDED_FLORA_FORMS.includes(plant.form) &&
          !this.catalogueForms.has(plant.form)
        ) {
          throw new Error(`Unknown flora form: ${plant.form}`);
        }
        if (!groups.has(plant.form)) groups.set(plant.form, []);
        groups.get(plant.form).push(plant);
      }
      for (const [form, items] of groups) {
        if (!Object.hasOwn(this.geometries, form)) {
          this.geometries[form] = this.catalogueForms.has(form)
            ? createCatalogueFloraGeometry(this.catalogueForms.get(form))
            : createAlienFloraGeometry(form);
        }
        const mesh = new THREE.InstancedMesh(
          this.geometries[form],
          this.material,
          items.length,
        );
        mesh.raycast = () => {};
        batches.push({ mesh, items });
        for (let i = 0; i < items.length; i += 1) {
          const color =
            this.catalogueForms.get(form)?.compatibility.preserveAuthoredColors === true
              ? [1, 1, 1]
              : items[i].color ?? Array(3).fill(items[i].tint);
          mesh.setColorAt(i, new THREE.Color().setRGB(...color));
        }
        parent.add(mesh);
      }
      this.updateProjectedChunk(chunk, project);
    } catch (error) {
      this.disposeChunk(chunk);
      throw error;
    }
    return chunk;
  }

  /** Reprojects bases onto the actual stitched terrain triangles. */
  updateChunk(chunk, positions, indices) {
    this.updateProjectedChunk(chunk, (plant, point) =>
      projectFloraOnTerrain(
        plant.u,
        plant.v,
        positions,
        indices,
        chunk.resolution,
        point,
      ),
    );
  }

  updateProjectedChunk(chunk, project) {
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
        if (!project(plant, point))
          throw new Error('Unable to project flora onto terrain.');
        up.fromArray(plant.direction);
        point.addScaledVector(up, -0.15);
        rotation.setFromUnitVectors(axis, up);
        spin.setFromAxisAngle(axis, plant.yaw);
        rotation.multiply(spin);
        let size = plant.size;
        if (plant.giant) {
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          const box = mesh.geometry.boundingBox;
          const height = Math.max(0.01, box.max.y - box.min.y);
          size = Math.max(size, 18 / height);
        }
        scale.set(size * plant.width, size, size / plant.width);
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
