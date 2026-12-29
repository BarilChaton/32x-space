import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { UniverseGenerator } from '../src/game/universe/universeGenerator.js';
import {
  initializeSettledStations,
  starterStationId,
} from '../src/game/stations/stationGenerator.js';
import {
  getStationVisualOffset,
  StationVisuals,
} from '../src/game/stations/stationVisuals.js';
import {
  getStationDestination,
  getStarterStationOffset,
} from '../src/game/stations/stationPositions.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import { AstronomicalCoordinateSystem } from '../src/engine/coordinates/astronomicalCoordinates.js';

function createStationFixture() {
  const generator = new UniverseGenerator({
    starSystemCount: 80,
    stationGeneration: { minimumCount: 3, maximumCount: 3 },
  });
  const universe = generator.generate('station-visuals');
  const starter = initializeSettledStations(universe, generator);
  return { generator, universe, starter };
}

function createScene() {
  const children = [];
  return {
    children,
    add(object) {
      children.push(object);
    },
    remove(object) {
      const index = children.indexOf(object);
      if (index >= 0) children.splice(index, 1);
    },
  };
}

test('station placement is deterministic and depends on its body and system seed', () => {
  const { generator, universe } = createStationFixture();
  const station = universe.stations.find(
    (record) => !record.id.startsWith('starter-station:'),
  );
  const system = universe.query.findByIdentifier(station.systemId);
  const solarSystem = generator.generateSolarSystem(universe, system.id);
  const body = [
    ...solarSystem.planets,
    ...solarSystem.moons,
    ...solarSystem.stars,
  ].find((candidate) => candidate.id === station.bodyId);
  const first = getStationVisualOffset(station, system, body);
  const repeated = getStationVisualOffset(station, system, body);
  const changedSystem = getStationVisualOffset(
    station,
    { ...system, seed: `${system.seed}-different` },
    body,
  );
  const changedBody = getStationVisualOffset(station, system, {
    ...body,
    seed: `${body.seed}-different`,
  });

  assert.deepEqual(first, repeated);
  assert.notDeepEqual(first, changedSystem);
  assert.notDeepEqual(first, changedBody);
  const radiusMetres = body.radiusKm
    ? body.radiusKm * 1_000
    : body.radiusSolar * 695_700_000;
  const isStar = Number.isFinite(body.radiusSolar);
  assert.ok(
    Math.abs(
      first.length() -
        (radiusMetres +
          Math.max(
            isStar ? radiusMetres * 2 : radiusMetres * 0.12,
            isStar ? 5_000_000 : 100_000,
          )),
    ) < 1e-6,
  );
});

test('only active-system station visuals are loaded and prior visuals are cleaned up', () => {
  const { generator, universe, starter } = createStationFixture();
  const scene = createScene();
  const visuals = new StationVisuals(scene, universe);
  const starterSystem = generator.generateSolarSystem(
    universe,
    starter.systemId,
  );
  const starterRecords = universe.stations.filter(
    (station) => station.systemId === starter.systemId,
  );
  const starterVisualCount = starterRecords.filter(
    (station) =>
      station.id !== starterStationId(station.systemId, station.bodyId),
  ).length;

  visuals.setActiveSystem(starter.systemId, starterSystem);
  assert.equal(visuals.visuals.length, starterVisualCount);
  assert.equal(scene.children.length, starterVisualCount);
  assert.ok(
    visuals.visuals.every(
      (visual) =>
        !visual.group.userData.stationId.startsWith('starter-station:'),
    ),
  );

  const bodyPosition = new THREE.Vector3(10, 20, 30);
  visuals.update(0.5, (bodyId, alpha) => {
    assert.equal(alpha, 0.5);
    return starterSystem.planets
      .concat(starterSystem.moons, starterSystem.stars)
      .some((body) => body.id === bodyId)
      ? bodyPosition
      : null;
  });
  for (const visual of visuals.visuals) {
    assert.deepEqual(
      visual.group.position,
      bodyPosition.clone().add(visual.offset),
    );
  }

  const otherSystemId = universe.settledSystemIds.find(
    (systemId) => systemId !== starter.systemId,
  );
  const otherSystem = generator.generateSolarSystem(universe, otherSystemId);
  const expectedRecords = universe.stations.filter(
    (station) => station.systemId === otherSystemId,
  );
  visuals.setActiveSystem(otherSystemId, otherSystem);
  assert.equal(visuals.activeSystemId, otherSystemId);
  assert.equal(visuals.visuals.length, expectedRecords.length);
  assert.equal(scene.children.length, expectedRecords.length);
  assert.ok(
    scene.children.every((group) =>
      expectedRecords.some(
        (station) => station.id === group.userData.stationId,
      ),
    ),
  );

  visuals.clear();
  assert.equal(scene.children.length, 0);
  assert.equal(visuals.visuals.length, 0);
});

test('the existing starter station is preserved and not rendered a second time', () => {
  const { generator, universe, starter } = createStationFixture();
  const scene = createScene();
  const starterId = starterStationId(starter.systemId, starter.bodyId);
  const existingStarterGroup = { userData: { stationId: starterId } };
  scene.add(existingStarterGroup);
  const visuals = new StationVisuals(scene, universe);
  visuals.setActiveSystem(
    starter.systemId,
    generator.generateSolarSystem(universe, starter.systemId),
  );

  assert.equal(
    scene.children.filter((group) => group.userData.stationId === starterId)
      .length,
    1,
  );
  assert.ok(scene.children.includes(existingStarterGroup));
  visuals.dispose();
  assert.ok(scene.children.includes(existingStarterGroup));
  assert.equal(scene.children.length, 1);
});

test('station targets follow their actual visual positions, including the starter', () => {
  const { generator, universe, starter } = createStationFixture();
  const system = universe.query.findByIdentifier(starter.systemId);
  const solarSystem = generator.generateSolarSystem(universe, system.id);
  const presentation = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
  });
  const record = { system, solarSystem, presentation };
  const stations = universe.stations.filter(
    (station) => station.systemId === system.id,
  );
  for (const time of [0, 100_000]) {
    for (const station of stations) {
      const target = getStationDestination(record, station, time);
      const parent = presentation.destination(station.bodyId, time);
      const body = solarSystem.stars
        .concat(solarSystem.planets, solarSystem.moons)
        .find((item) => item.id === station.bodyId);
      const expected =
        station.id === starterStationId(starter.systemId, starter.bodyId)
          ? getStarterStationOffset(
              parent,
              presentation.destination(solarSystem.stars[0].id, time),
            )
          : getStationVisualOffset(station, system, body);
      assert.ok(
        target.position.relativeTo(parent.position).distanceTo(expected) < 1e-6,
      );
      assert.equal(target.cruiseSupported, false);
    }
  }
  assert.equal(
    getStationDestination(record, { ...stations[0], systemId: 'other' }, 0),
    null,
  );
  presentation.dispose();
});
