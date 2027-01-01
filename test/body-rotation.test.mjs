import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { planetaryRotation } from '../src/game/planets/planetaryReferenceFrame.js';
import { generateBodyRotation } from '../src/game/universe/bodyRotation.js';
import { calculateOrbitalPosition } from '../src/game/universe/orbitalMechanics.js';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';

const orbit = {
  semiMajorAxisAu: 0.00257,
  eccentricity: 0,
  inclinationRad: 0.2,
  ascendingNodeRad: 1,
  argumentOfPeriapsisRad: 2,
  meanAnomalyAtEpochRad: 3,
  periodSeconds: 2_360_000,
};
const moon = {
  seed: 7,
  composition: 'silicate',
  radiusKm: 1737,
  massKg: 7.35e22,
  densityKgM3: 3340,
  surfaceGravityMS2: 1.62,
  orbit,
};

test('a locked body keeps the same face toward its parent along its orbit', () => {
  const body = {
    ...moon,
    ...generateBodyRotation({ body: moon, parentMassKg: 5.97e24, ageByr: 4.5 }),
  };
  assert.equal(body.rotationPeriodHours, orbit.periodSeconds / 3600);
  for (const fraction of [0, 0.3, 0.7, 5.5]) {
    const time = fraction * orbit.periodSeconds;
    const towardParent = new THREE.Vector3(
      ...calculateOrbitalPosition(orbit, time),
    )
      .negate()
      .normalize();
    const face = new THREE.Vector3(1, 0, 0).applyQuaternion(
      planetaryRotation(body, time).rotation,
    );
    assert.ok(face.distanceTo(towardParent) < 1e-6);
  }
});

test('distant or young bodies keep an unlocked spin', () => {
  const far = { ...moon, orbit: { ...orbit, semiMajorAxisAu: 1 } };
  const rotation = generateBodyRotation({
    body: far,
    parentMassKg: 5.97e24,
    ageByr: 4.5,
  });
  assert.equal(rotation.synchronousSpin, undefined);
  assert.ok(rotation.rotationPeriodHours >= 8);
  assert.ok(rotation.rotationPeriodHours <= 240.1);
});

test('version 2 keeps its spin and version 3 changes rotation only', () => {
  const generator = new UniverseGenerator();
  const current = generator.generate('rotation-test');
  const legacy = generator.generate('rotation-test', undefined, {
    solarSystemVersion: '2',
  });
  const id = current.systems.find(
    (system) => generator.generateSolarSystem(current, system).moons.length,
  ).id;
  const after = generator.generateSolarSystem(current, id);
  const before = generator.generateSolarSystem(legacy, id);
  assert.ok(before.moons.every((body) => !('rotationPeriodHours' in body)));
  assert.deepEqual(after, generator.generateSolarSystem(current, id));
  const withoutRotation = (bodies) =>
    bodies.map(
      ({ rotationPeriodHours, axialTiltRad, synchronousSpin, ...rest }) => rest,
    );
  assert.deepEqual(
    withoutRotation(after.planets),
    withoutRotation(before.planets),
  );
  assert.deepEqual(withoutRotation(after.moons), withoutRotation(before.moons));
  assert.deepEqual(after.rings, before.rings);
});
