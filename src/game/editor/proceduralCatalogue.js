import * as THREE from 'three';
import { hashSeed } from '../../engine/procedural/index.js';
import { SHIP_FAMILIES, generateShipDesign, createShipMesh } from '../ships/shipGenerator.js';
import { createRockGeometry } from '../planets/planetaryRockGeometry.js';
import { EXPANDED_FLORA_FORMS } from '../planets/planetaryFloraForms.js';
import { createAlienFloraGeometry } from '../planets/planetaryAlienFloraGeometry.js';
import { newDesign, newPart, MESH_DESIGN_VERSION, validateDocument } from './design.js';
import { editableGeometryMesh } from './partGeometry.js';

const ROCK_FAMILIES = ['Boulder', 'Upright', 'Flat', 'Slender', 'Rounded'];

/** Built-in forms are separate from published records and never acquire their IDs. */
export const PROCEDURAL_CATALOGUE_ENTRIES = [
  ...SHIP_FAMILIES.map((family) => ({
    id: `procedural-ship-${family}`, name: `Procedural ship / ${family}`,
    category: 'ships', kind: 'procedural', generator: 'ship', family, seeded: true,
  })),
  ...ROCK_FAMILIES.map((name, family) => ({
    id: `procedural-rock-${family}`, name: `Procedural rock / ${name}`,
    category: 'rocks', kind: 'procedural', generator: 'rock', family, seeded: true,
  })),
  ...EXPANDED_FLORA_FORMS.map((form) => ({
    id: `procedural-flora-${form}`, name: `Procedural flora / ${form}`,
    category: 'flora', kind: 'procedural', generator: 'flora', form, seeded: false,
  })),
];

/** Owns exactly one generated preview; only faithful editor conversions are offered. */
export function createProceduralCatalogueVariation(entry, seed) {
  if (!PROCEDURAL_CATALOGUE_ENTRIES.includes(entry))
    throw new TypeError('Unknown procedural catalogue entry.');
  if (entry.seeded && (typeof seed !== 'string' || !seed.trim() || seed.length > 64))
    throw new TypeError('Enter a seed of 1-64 characters.');
  if (entry.generator === 'ship') return {
    object: createShipMesh(generateShipDesign(seed, { family: entry.family })),
    document: null,
    reason: 'Preview only: the editor cannot retain this ship\'s emissive canopy/engine materials and per-part roughness. No substitute design is created.',
    detail: `Seed ${seed}. This is one built-in ship variation, not a published record.`,
  };
  if (entry.generator === 'flora') return {
    object: new THREE.Mesh(createAlienFloraGeometry(entry.form), new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 1,
    })),
    document: null,
    reason: 'Preview only: per-vertex shading and per-instance climate tint/scale are not editable part fields. No substitute design is created.',
    detail: 'This built-in form has fixed geometry; it has no shape seed. Neutral local preview, without world-specific tint or scale.',
  };
  const index = entry.family * 10 + hashSeed(seed) % 10;
  const geometry = createRockGeometry(index);
  try {
    const document = newDesign('rocks');
    document.version = MESH_DESIGN_VERSION;
    document.name = `${entry.name} / shape ${index}`;
    const part = newPart('rock');
    part.color = '#857f73';
    part.mesh = editableGeometryMesh(geometry);
    document.parts.push(part);
    validateDocument(document);
    return {
      object: new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color: part.color, flatShading: true, roughness: 1,
      })),
      document,
      settings: { usage: 'surface-rock-v2', updateExisting: false, preserveAuthoredColors: true },
      reason: 'Editable as a new independent design. Editing or publishing it does not change the built-in rock family. Normal publishing validation and gameplay normalization still apply.',
      detail: `Seed ${seed} selects built-in shape ${index} of 50. Exact local triangles in a neutral rock color; resource tint and world-instance scaling are not captured.`,
    };
  } catch (error) {
    geometry.dispose();
    throw error;
  }
}
