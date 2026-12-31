import * as THREE from 'three';
import { SeededRandom } from '../../engine/procedural/index.js';

export const SHIP_FAMILIES = Object.freeze([
  'interceptor',
  'delta',
  'twin-hull',
  'hauler',
  'swept-fighter',
  'forked-interceptor',
  'articulated-striker',
]);

const HULL_COLORS = [
  0xb9c7c9,
  0x7d9ba4,
  0x9b806c,
  0x829079,
  0x9a8b99,
];

const ACCENT_COLORS = [
  0x245061,
  0x874737,
  0x766329,
  0x3c5960,
  0x584669,
];

/**
 * Generates a deterministic, data-only ship design.
 *
 * The current families remain within the temporary player ship's
 * approximate collision envelope.
 */
export function generateShipDesign(seed, options = {}) {
  const random = new SeededRandom(seed);

  // Always make the seeded choice, even when a family is forced,
  // so the remaining seeded choices stay consistent.
  const seededFamily = random.pick(SHIP_FAMILIES);
  const family = options.family ?? seededFamily;

  if (!SHIP_FAMILIES.includes(family)) {
    throw new RangeError(`Unknown ship family: ${family}`);
  }

  return {
    version: 1,
    seed,

    family,

    hullColor: random.pick(HULL_COLORS),
    accentColor: random.pick(ACCENT_COLORS),

    hullWidth: random.float(3.2, 4.5),
    hullHeight: random.float(1.3, 2.0),
    hullLength: random.float(10, 12),

    wingSpan: random.float(9, 11),
    wingDepth: random.float(2.5, 4.5),
    wingPositionZ: random.float(0.5, 2),

    noseLength: random.float(3, 4),

    engineCount: random.pick([1, 2]),
    engineSize: random.float(0.55, 0.8),

    wingStyle: random.pick(['forward', 'swept']),
    wingThickness: random.float(0.2, 0.45),
    wingPosture: random.pick(['open', 'folded']),
    hasFin: random.boolean(0.6),
  };
}

/**
 * Builds a low-poly visual ship model from generated design data.
 * Forward is local -Z.
 */
export function createShipMesh(design) {
  const ship = new THREE.Group();

  ship.name = `Generated ${design.family}`;

  const hullMaterial = new THREE.MeshStandardMaterial({
    color: design.hullColor,
    flatShading: true,
    roughness: 1,
  });

  const accentMaterial = new THREE.MeshStandardMaterial({
    color: design.accentColor,
    flatShading: true,
    roughness: 1,
  });

  const canopyMaterial = new THREE.MeshStandardMaterial({
    color: 0x24788a,
    emissive: 0x082b33,
    flatShading: true,
    roughness: 0.45,
  });

  const engineMaterial = new THREE.MeshStandardMaterial({
    color: 0x35505a,
    emissive: 0x083b4b,
    flatShading: true,
    roughness: 0.8,
  });

  function addBox(width, height, length, material, x, y, z) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(width, height, length),
      material,
    );

    mesh.position.set(x, y, z);
    ship.add(mesh);

    return mesh;
  }

  function addNose(width, length, x, z) {
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(width, length, 4),
      hullMaterial,
    );

    nose.rotation.x = -Math.PI / 2;

    // Flatten the nose so it remains within the ship's
    // current vertical collision envelope.
    nose.scale.z = 0.55;

    nose.position.set(x, 0, z);
    ship.add(nose);
  }

  function addCanopy(x = 0, z = -2.5) {
    const canopy = new THREE.Mesh(
      new THREE.OctahedronGeometry(1, 0),
      canopyMaterial,
    );

    canopy.scale.set(1, 0.65, 1.6);
    canopy.position.set(x, 1.1, z);
    canopy.name = 'ship-cockpit-canopy';
    ship.add(canopy);
  }

  function addFin(x = 0, z = 2) {
    addBox(
      0.3,
      1.3,
      2.5,
      accentMaterial,
      x,
      1.25,
      z,
    );
  }

  function addSweptWing(side) {
    const halfSpan = design.wingSpan / 2;

    // The wing's outer leading edge changes with the selected style.
    const tipFrontZ =
      design.wingStyle === 'forward' ? -1.5 : 2.5;

    const shape = new THREE.Shape();

    // Shape coordinates use -Z as their vertical axis.
    shape.moveTo(side * 0.8, 3);
    shape.lineTo(side * halfSpan, -tipFrontZ);
    shape.lineTo(side * halfSpan, -6);
    shape.lineTo(side * 0.8, -4);
    shape.closePath();

    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: design.wingThickness,
      bevelEnabled: false,
    });

    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, -0.3, 0);

    const wing = new THREE.Mesh(geometry, accentMaterial);
    ship.add(wing);
  }

  function addStrikerPanel(side) {
    // Each panel has its own pivot so it can later be animated.
    const pivot = new THREE.Group();

    pivot.position.set(side * 1.2, 0.1, 0);

    const angle =
      design.wingPosture === 'folded' ? 0.5 : 0.1;

    pivot.rotation.z = side * angle;

    const shape = new THREE.Shape();

    // Shape coordinates use -Z as their vertical axis.
    // The leading outer point creates a long, pointed silhouette.
    shape.moveTo(0, 5);
    shape.lineTo(side * 2.6, 8);
    shape.lineTo(side * 2.9, -4.5);
    shape.lineTo(0, -5);
    shape.closePath();

    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: 0.22,
      bevelEnabled: false,
    });

    geometry.rotateX(-Math.PI / 2);
    geometry.translate(0, -0.1, 0);

    const panel = new THREE.Mesh(geometry, accentMaterial);
    pivot.add(panel);

    // A long spar gives each side a more mechanical appearance.
    const spar = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.22, 11),
      hullMaterial,
    );

    spar.position.set(side * 2.1, 0.18, -0.5);
    pivot.add(spar);

    ship.add(pivot);
  }

  function addEngines(offsets) {
    for (const x of offsets) {
      // Connect the rear of the hull or pod to the engine.
      const mount = new THREE.Mesh(
        new THREE.BoxGeometry(1, 0.7, 3),
        hullMaterial,
      );

      mount.position.set(x, 0, 5.25);
      ship.add(mount);

      const engine = new THREE.Mesh(
        new THREE.CylinderGeometry(
          design.engineSize,
          design.engineSize * 1.2,
          1.5,
          6,
        ),
        engineMaterial,
      );

      engine.rotation.x = Math.PI / 2;
      engine.position.set(x, 0, 7.25);
      ship.add(engine);
    }
  }

  if (design.family === 'interceptor') {
    // Long central body and narrow wings.
    addBox(
      design.hullWidth * 0.7,
      design.hullHeight,
      design.hullLength,
      hullMaterial,
      0,
      0,
      0,
    );

    addNose(
      design.hullWidth * 0.35,
      design.noseLength,
      0,
      -(design.hullLength + design.noseLength) / 2,
    );

    addBox(
      design.wingSpan,
      0.35,
      design.wingDepth * 0.65,
      accentMaterial,
      0,
      -0.25,
      design.wingPositionZ,
    );

    addCanopy();

    if (design.hasFin) addFin();

    addEngines(design.engineCount === 1 ? [0] : [-1.1, 1.1]);
  } else if (design.family === 'delta') {
    // Broad triangular body with integrated wings.
    const halfSpan = design.wingSpan / 2;

    const shape = new THREE.Shape();
    shape.moveTo(0, -9);
    shape.lineTo(-halfSpan, 6);
    shape.lineTo(halfSpan, 6);
    shape.closePath();

    const geometry = new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI / 2);

    const wing = new THREE.Mesh(geometry, hullMaterial);

    // ShapeGeometry is a flat surface; render both sides.
    hullMaterial.side = THREE.DoubleSide;
    wing.position.y = -0.35;
    ship.add(wing);

    addBox(
      design.hullWidth * 0.75,
      design.hullHeight,
      design.hullLength * 0.7,
      accentMaterial,
      0,
      0,
      1,
    );

    addCanopy(0, -2);

    if (design.hasFin) addFin(0, 2.5);

    addEngines([-1.5, 1.5]);
  } else if (design.family === 'twin-hull') {
    // Two independent forward hulls joined by a central bridge.
    const podOffset = 3;

    for (const x of [-podOffset, podOffset]) {
      addBox(
        2.1,
        design.hullHeight,
        design.hullLength,
        hullMaterial,
        x,
        0,
        0,
      );

      addNose(
        0.95,
        design.noseLength,
        x,
        -(design.hullLength + design.noseLength) / 2,
      );

      if (design.hasFin) addFin(x, 2);
    }

    addBox(
      8,
      0.7,
      2.5,
      accentMaterial,
      0,
      0,
      1,
    );

    addCanopy(0, 0);

    addEngines([-podOffset, podOffset]);
  } else if (design.family === 'hauler') {
    // Wide, heavy body with short side structures.
    addBox(
      7.5,
      2.2,
      11,
      hullMaterial,
      0,
      0,
      0,
    );

    addBox(
      10.5,
      0.9,
      3,
      accentMaterial,
      0,
      -0.4,
      2,
    );

    addBox(
      5.5,
      1.2,
      2,
      accentMaterial,
      0,
      0,
      -6.5,
    );

    addCanopy(0, -3);

    if (design.hasFin) {
      addFin(-2.2, 2.5);
      addFin(2.2, 2.5);
    }

    addEngines([-2.2, 2.2]);
  } else if (design.family === 'swept-fighter') {
    // Narrow central hull with broad, individually generated wings.
    addBox(
      2.6,
      design.hullHeight,
      11,
      hullMaterial,
      0,
      0,
      0,
    );

    addNose(
      1.1,
      4,
      0,
      -7.5,
    );

    addSweptWing(-1);
    addSweptWing(1);

    addCanopy(0, -2.4);

    if (design.hasFin) {
      addFin(0, 2.4);
    }

    addEngines(design.engineCount === 1 ? [0] : [-1, 1]);
  } else if (design.family === 'forked-interceptor') {
    // Two forward hulls create a visible gap in the silhouette.
    const podOffset = 2.1;

    for (const x of [-podOffset, podOffset]) {
      addBox(
        1.8,
        design.hullHeight * 0.8,
        11,
        hullMaterial,
        x,
        0,
        0,
      );

      addNose(
        0.85,
        4,
        x,
        -7.5,
      );
    }

    // Central bridge leaves the forward portions of the pods separate.
    addBox(
      5.8,
      1,
      4.5,
      accentMaterial,
      0,
      0,
      1.5,
    );

    addSweptWing(-1);
    addSweptWing(1);

    addCanopy(0, 0.5);

    if (design.hasFin) {
      addFin(-podOffset, 2.4);
      addFin(podOffset, 2.4);
    }

    addEngines([-podOffset, podOffset]);
  } else if (design.family === 'articulated-striker') {
    // Narrow central body.
    addBox(
      2.6,
      design.hullHeight,
      11,
      hullMaterial,
      0,
      0,
      -0.5,
    );

    // Pointed nose.
    addNose(
      1.1,
      4,
      0,
      -8,
    );

    // Broader rear section connects the hull to the engines.
    addBox(
      4,
      1.2,
      3,
      hullMaterial,
      0,
      0,
      5.5,
    );

    addStrikerPanel(-1);
    addStrikerPanel(1);

    addCanopy(0, -2.4);

    if (design.hasFin) {
      addFin(0, 2.5);
    }

    addEngines([-1.1, 1.1]);
  } else {
    throw new RangeError(`Unknown ship family: ${design.family}`);
  }

  return ship;
}