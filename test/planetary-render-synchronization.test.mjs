import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { World } from '../src/engine/ecs/world.js';
import { TransformComponent } from '../src/engine/ecs/components.js';
import { ReferenceFrameSystem } from '../src/engine/coordinates/referenceFrameSystem.js';
import { FloatingOriginSystem } from '../src/engine/coordinates/floatingOriginSystem.js';
import { RenderSystem } from '../src/engine/rendering/renderSystem.js';
import { PlanetaryExplorationDemo } from '../src/demos/planetaryExplorationDemo.js';
import { PlanetaryTerrainDemo } from '../src/demos/planetaryTerrainDemo.js';
import { GameEnvironment } from '../src/game/gameEnvironment.js';
import {
  PROPULSION_STATES,
  PropulsionStateComponent,
} from '../src/game/travel/propulsionState.js';
import { InterstellarSystemEnvironment } from '../src/demos/interstellarSystemEnvironment.js';
import {
  AstronomicalCoordinateSystem,
  AstronomicalPositionComponent,
} from '../src/engine/coordinates/astronomicalCoordinates.js';
import {
  FlightSystem,
  SpaceshipFlightComponent,
} from '../src/engine/controllers/flightSystem.js';
import { CruiseDriveSystem } from '../src/game/travel/cruiseDriveSystem.js';
import { AstronomicalFlightSyncSystem } from '../src/game/travel/astronomicalFlightSyncSystem.js';
import { PlanetaryReferenceFrame } from '../src/game/planets/planetaryReferenceFrame.js';

test('moon cruise handoff and cross-surface flight keep HUD, camera and terrain synchronized through rebases', () => {
  const world = new World();
  const scene = new THREE.Scene();
  const renderSystem = world.addSystem(new RenderSystem(scene));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const astronomical = world.addComponent(
    ship,
    new AstronomicalPositionComponent(),
  );
  const flight = world.addComponent(ship, new SpaceshipFlightComponent());
  const drive = world.addComponent(ship, new PropulsionStateComponent());
  const floating = world.addSystem(
    new FloatingOriginSystem(world, {
      threshold: 1_000,
      gridSize: 1_000,
      frames,
      renderSystem,
      getObserverPosition: () => transform.position,
    }),
  );
  const coordinates = new AstronomicalCoordinateSystem();
  const orbit = (semiMajorAxisAu, periodSeconds) => ({
    semiMajorAxisAu,
    periodSeconds,
    eccentricity: 0,
    inclinationRad: 0,
    ascendingNodeRad: 0,
    argumentOfPeriapsisRad: 0,
    meanAnomalyAtEpochRad: 0,
  });
  const moon = {
    id: 'moon',
    parentPlanetId: 'planet',
    radiusKm: 2_000,
    orbit: orbit(0.002, 1_000_000),
  };
  const solarSystem = {
    systemId: 'jump-destination',
    stars: [],
    planets: [{ id: 'planet', radiusKm: 6_000, orbit: orbit(1, 31_557_600) }],
    moons: [moon],
    rings: [],
    asteroidBelts: [],
  };
  const presentation = new InterstellarSystemEnvironment({
    scene,
    solarSystem,
    coordinates,
    floatingOrigin: floating,
  });
  const record = { solarSystem, presentation, elapsed: 0 };
  const start = presentation.destination(moon.id, 0).position;
  start.addMeters([0, 0, 50_000_000]);
  astronomical.position.copy(start);
  transform.teleport({ position: start.toVector3() });
  const dynamics = {
    gravityVelocity: new THREE.Vector3(),
    frameDrift: new THREE.Vector3(),
  };
  const game = Object.assign(Object.create(GameEnvironment.prototype), {
    engine: { world, renderSystem },
    travel: {
      flight: { entity: ship, frames },
      currentPresentation: record,
      simulationRate: 1,
    },
    terrain: {
      selectedBody: moon,
      descriptor: { radiusMetres: 2_000_000, surfaceGravityMS2: 1 },
      group: new THREE.Group(),
    },
    activeBodyId: moon.id,
    planetEntity: null,
    dynamics,
    initialFrameCapture: false,
  });
  game.shipFrame = new PlanetaryReferenceFrame({
    world,
    frames,
    entity: ship,
    dynamics,
  });
  const cruise = world.addSystem(
    new CruiseDriveSystem({
      coordinates,
      getControlledEntity: () => ship,
      getDestination: (id) => presentation.destination(id, record.elapsed),
      getSafetyBodies: (delta) =>
        presentation.safetyBodies(record.elapsed, record.elapsed + delta),
      config: {
        chargingSeconds: 0,
        minimumEngagementDistance: 1,
        acceleration: 500_000_000,
        deceleration: 500_000_000,
        maximumSpeed: 5_000_000_000,
        arrivalSafetyDistance: 50_000,
      },
    }),
  );
  world.addSystem({ fixedUpdate: (delta) => game.updateBodyMotion(delta) });
  world.addSystem(new FlightSystem());
  world.addSystem({ fixedUpdate: () => game.shipFrame.commit() });
  const sync = world.addSystem(
    new AstronomicalFlightSyncSystem({
      entity: ship,
      coordinates,
      floatingOrigin: floating,
    }),
  );
  world.addSystem({
    fixedUpdate: (delta) => {
      record.elapsed += delta;
    },
  });
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 1e12);
  game.engine.camera = camera;
  floating.registerCamera(camera);
  world.initialize();
  sync.synchronize(start);
  const step = () => world.fixedUpdate(1 / 60);
  const check = () => {
    const center = game.getBodyPosition(moon.id);
    const hudDistance = astronomical.position.distanceTo(
      presentation.destination(moon.id, record.elapsed).position,
    );
    assert.ok(
      Math.abs(hudDistance - transform.position.distanceTo(center)) < 0.01,
      `HUD ${hudDistance} disagrees with ship distance ${transform.position.distanceTo(center)}`,
    );
    assert.ok(
      astronomical.position
        .toVector3()
        .distanceTo(transform.position.clone().add(floating.origin)) < 0.01,
      'cruise displacement must not be counted again as conventional movement',
    );
    for (const alpha of [0, 0.5, 1]) {
      PlanetaryTerrainDemo.prototype.updateBodyPosition.call(
        {
          group: game.terrain.group,
          selectedBody: moon,
          exploration: {
            getBodyPosition: (id, value) =>
              game.getRenderBodyPosition(id, value),
            getBodyRotation: (id, value) =>
              game.getRenderBodyRotation(id, value),
          },
        },
        alpha,
      );
      camera.position.copy(
        renderSystem.getInterpolatedTransform(ship, alpha).position,
      );
      camera.updateMatrixWorld(true);
      const relative = camera.position
        .clone()
        .sub(game.terrain.group.position)
        .applyQuaternion(game.terrain.group.quaternion.clone().invert());
      assert.ok(relative.toArray().every(Number.isFinite));
      assert.ok(relative.length() > moon.radiusKm * 1_000);
      assert.ok(game.getObserverPosition(moon.id).distanceTo(relative) < 0.01);
    }
  };
  try {
    assert.equal(cruise.engage(ship, { destinationId: moon.id }), true);
    for (
      let index = 0;
      index < 600 && drive.state !== PROPULSION_STATES.COOLDOWN;
      index += 1
    )
      step();
    assert.equal(drive.state, PROPULSION_STATES.COOLDOWN);
    check();
    step();
    check();
    assert.notEqual(game.shipFrame.parent, null);
    flight.controls.thrust = 1;
    flight.config.maxSpeed = 120;
    transform.rotation.setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      new THREE.Vector3(1, 0, 0),
    );
    game.shipFrame.commit();
    const shifts = floating.shiftCount;
    for (let index = 0; index < 1_200; index += 1) {
      step();
      if (index % 60 === 0) check();
    }
    assert.ok(
      floating.shiftCount > shifts,
      'cross-moon flight triggers rebasing',
    );
    check();
    const inertial = transform.position.clone().add(floating.origin);
    game.shipFrame.setParent(null, game.frameVelocity);
    assert.ok(
      transform.position.clone().add(floating.origin).distanceTo(inertial) <
        0.01,
    );
    step();
    check();
  } finally {
    presentation.dispose();
    world.dispose();
  }
});

test('GAME retains exactly one planet representation while loading, stopping and retreating', () => {
  const world = new World();
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const drive = world.addComponent(ship, new PropulsionStateComponent());
  const floating = new FloatingOriginSystem(world, { automatic: false });
  const radius = 2_000_000;
  const planet = {
    id: 'handoff-planet',
    radiusKm: radius / 1_000,
    classification: 'rocky',
    orbit: {
      semiMajorAxisAu: 1,
      eccentricity: 0,
      inclinationRad: 0,
      ascendingNodeRad: 0,
      argumentOfPeriapsisRad: 0,
      meanAnomalyAtEpochRad: 0,
      periodSeconds: 31_557_600,
    },
  };
  const solarSystem = {
    systemId: 'handoff-system',
    stars: [],
    planets: [planet],
    moons: [],
    rings: [],
    asteroidBelts: [],
  };
  const presentation = new InterstellarSystemEnvironment({
    scene: new THREE.Scene(),
    solarSystem,
    coordinates: new AstronomicalCoordinateSystem(),
    floatingOrigin: floating,
  });
  const terrainGroup = new THREE.Group();
  terrainGroup.visible = false;
  const terrain = {
    selectedBody: planet,
    terrainGroup,
    currentVisibleLeaves: [],
  };
  const camera = new THREE.PerspectiveCamera(70, 1, 0.01, 1e12);
  const bodyPosition = presentation.renderPosition(planet.id, 0);
  const game = {
    engine: { world },
    terrain,
    activeBodyId: planet.id,
    travel: {
      flight: { entity: ship },
      currentPresentation: { solarSystem, presentation },
    },
    refreshSystem() {},
    getBodyPosition: () => bodyPosition,
    getDynamicsBody: () => ({
      id: planet.id,
      position: bodyPosition,
      descriptor: { radiusMetres: radius },
    }),
  };
  const check = (distance, terrainReady) => {
    transform.position
      .copy(bodyPosition)
      .add(new THREE.Vector3(0, 0, distance));
    camera.position.copy(transform.position);
    camera.lookAt(bodyPosition);
    presentation.updateProjectedSizes(camera, 270);
    GameEnvironment.prototype.updateExploration.call(game);
    const distant = presentation.meshes.get(planet.id);
    const point = presentation.points.get(planet.id);
    assert.equal(
      Number(distant.visible) +
        Number(point.visible) +
        Number(terrainGroup.visible && terrain.currentVisibleLeaves.length > 0),
      1,
      `one representation at ${distance} m, terrain ready: ${terrainReady}`,
    );
    assert.equal(terrainGroup.visible, terrainReady && distance < radius * 8);
    assert.equal(distant.geometry.parameters.radius, radius);
    assert.equal(distant.userData.bodyId, planet.id);
  };
  try {
    drive.destinationId = planet.id;
    drive.state = PROPULSION_STATES.CRUISE_TRAVEL;
    check(16_001_000, false);
    check(16_000_000, false);
    drive.state = PROPULSION_STATES.CRUISE_DECELERATION;
    check(15_999_000, false);
    drive.state = PROPULSION_STATES.CONVENTIONAL;
    check(15_999_000, false); // Stopped while generation is pending.
    check(16_001_000, false);
    terrain.currentVisibleLeaves = [{ planetId: planet.id }];
    check(15_999_000, true);
    check(radius + 1_000, true);
    check(15_999_000, true);
    check(16_001_000, true);
    check(16_000_000, true);
    const shift = new THREE.Vector3(100_000_000, -25_000, 50_000);
    floating.rebase(shift);
    bodyPosition.sub(shift);
    check(15_999_000, true);
    terrain.currentVisibleLeaves = [];
    check(15_999_000, false);
  } finally {
    presentation.dispose();
    floating.dispose();
    world.dispose();
  }
});

test('targeting a distant moon while crossing a nearby moon does not replace its ready terrain with a cyan distant mesh', () => {
  const world = new World();
  const ship = world.createEntity('ship');
  const transform = world.addComponent(ship, new TransformComponent());
  const drive = world.addComponent(ship, new PropulsionStateComponent());
  const near = { id: 'near-moon', parentPlanetId: 'planet', radiusKm: 2_000 };
  const far = { id: 'far-moon', parentPlanetId: 'planet', radiusKm: 1_000 };
  const positions = new Map([
    [near.id, new THREE.Vector3()],
    [far.id, new THREE.Vector3(0, 0, -2_052_544_000)],
  ]);
  const terrainGroup = new THREE.Group();
  const selected = [];
  const released = [];
  const meshes = new Map(
    [near, far].map((body) => [body.id, new THREE.Mesh()]),
  );
  const terrain = {
    selectedBody: near,
    terrainGroup,
    currentVisibleLeaves: [{ planetId: near.id }],
    selectBody(id) {
      selected.push(id);
      this.selectedBody = far;
      this.currentVisibleLeaves = [];
    },
  };
  const game = {
    engine: { world },
    terrain,
    activeBodyId: near.id,
    travel: {
      flight: { entity: ship },
      currentPresentation: {
        solarSystem: { planets: [], moons: [near, far] },
        presentation: { meshes, points: new Map() },
      },
    },
    refreshSystem() {},
    releasePlanetFrame() {
      released.push(true);
    },
    getBodyPosition: (id) => positions.get(id),
    getDynamicsBody: () => ({
      id: terrain.selectedBody.id,
      position: positions.get(terrain.selectedBody.id),
      descriptor: { radiusMetres: terrain.selectedBody.radiusKm * 1_000 },
    }),
  };
  try {
    drive.state = PROPULSION_STATES.CONVENTIONAL;
    drive.destinationId = far.id;
    for (const offset of [-1_000, 0, 1_000]) {
      transform.position.set(offset, 0, near.radiusKm * 1_000 + 1_000);
      meshes.get(near.id).visible = true;
      GameEnvironment.prototype.updateExploration.call(game);
      assert.equal(game.activeBodyId, near.id);
      assert.equal(terrainGroup.visible, true);
      assert.equal(meshes.get(near.id).visible, false);
      assert.equal(terrain.currentVisibleLeaves[0].planetId, near.id);
    }
    assert.deepEqual(selected, []);
    assert.deepEqual(released, []);
    transform.position.set(0, 0, near.radiusKm * 1_000 * 21);
    GameEnvironment.prototype.updateExploration.call(game);
    assert.equal(game.activeBodyId, far.id);
    assert.deepEqual(selected, [far.id]);
    assert.equal(terrainGroup.visible, false);
  } finally {
    world.dispose();
  }
});

test('moving terrain uses the same interpolated pose as ship and planet-frame character, including after a rebase', () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const planet = world.createEntity('planet');
  const planetTransform = world.addComponent(planet, new TransformComponent());
  const ship = world.createEntity('ship');
  const shipTransform = world.addComponent(
    ship,
    new TransformComponent({ position: new THREE.Vector3(0, 1000, 0) }),
  );
  const player = world.createEntity('character');
  world.addComponent(
    player,
    new TransformComponent({ position: new THREE.Vector3(10, 1000, 0) }),
  );
  world.initialize();
  frames.attach(player, planet);
  const floating = new FloatingOriginSystem(world, { frames, renderSystem });
  const camera = new THREE.PerspectiveCamera();
  const group = new THREE.Group();
  const demo = {
    engine: { world, renderSystem, camera },
    planetEntity: planet,
    activeBodyId: 'planet',
    terrain: { selectedBody: { id: 'planet' }, group },
    getBodyPosition: () => planetTransform.position.clone(),
  };
  demo.getRenderBodyPosition = (id, alpha) =>
    PlanetaryExplorationDemo.prototype.getRenderBodyPosition.call(
      demo,
      id,
      alpha,
    );
  const terrain = {
    group,
    selectedBody: { id: 'planet' },
    exploration: { getBodyPosition: demo.getRenderBodyPosition },
  };
  renderSystem.fixedUpdate();
  planetTransform.position.x += 100;
  shipTransform.position.x += 100;
  frames.sync();
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, alpha);
    const shipPose = renderSystem.getInterpolatedTransform(ship, alpha);
    const playerPose = renderSystem.getInterpolatedTransform(player, alpha);
    assert.ok(
      shipPose.position
        .clone()
        .sub(group.position)
        .distanceTo(new THREE.Vector3(0, 1000, 0)) < 1e-8,
    );
    assert.ok(
      playerPose.position
        .clone()
        .sub(group.position)
        .distanceTo(new THREE.Vector3(10, 1000, 0)) < 1e-8,
    );
    camera.position.copy(playerPose.position);
    camera.updateMatrixWorld();
    assert.ok(
      PlanetaryExplorationDemo.prototype.getObserverPosition
        .call(demo, 'planet')
        .distanceTo(new THREE.Vector3(10, 1000, 0)) < 1e-8,
    );
  }
  floating.rebase(new THREE.Vector3(1000, 0, 0));
  PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, 0.5);
  assert.ok(
    renderSystem
      .getInterpolatedTransform(ship, 0.5)
      .position.clone()
      .sub(group.position)
      .distanceTo(new THREE.Vector3(0, 1000, 0)) < 1e-8,
  );
  floating.dispose();
  world.dispose();
});

test('rotating terrain shares the interpolated planet pose with ship and character', () => {
  const world = new World();
  const renderSystem = world.addSystem(new RenderSystem(new THREE.Scene()));
  const frames = world.addSystem(new ReferenceFrameSystem(world));
  const planet = world.createEntity('planet');
  const transform = world.addComponent(planet, new TransformComponent());
  const entities = [
    new THREE.Vector3(1000, 0, 0),
    new THREE.Vector3(1000, 5, 0),
  ].map((position) => {
    const entity = world.createEntity();
    world.addComponent(entity, new TransformComponent({ position }));
    return entity;
  });
  world.initialize();
  for (const entity of entities) frames.attach(entity, planet);
  const group = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const demo = {
    engine: { world, renderSystem, camera },
    terrain: { selectedBody: { id: 'planet' }, group },
  };
  const terrain = {
    group,
    selectedBody: { id: 'planet' },
    exploration: {
      getBodyPosition: (_id, alpha) =>
        renderSystem.getInterpolatedTransform(planet, alpha).position,
      getBodyRotation: (_id, alpha) =>
        renderSystem.getInterpolatedTransform(planet, alpha).rotation,
    },
  };
  renderSystem.fixedUpdate();
  transform.position.set(100, 25, -50);
  transform.rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3);
  frames.sync();
  for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
    PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, alpha);
    for (const [index, entity] of entities.entries()) {
      const position = renderSystem
        .getInterpolatedTransform(entity, alpha)
        .position.sub(group.position)
        .applyQuaternion(group.quaternion.clone().invert());
      assert.ok(
        position.distanceTo(new THREE.Vector3(1000, index * 5, 0)) < 1e-8,
      );
      camera.position.copy(
        renderSystem.getInterpolatedTransform(entity, alpha).position,
      );
      camera.updateMatrixWorld();
      assert.ok(
        PlanetaryExplorationDemo.prototype.getObserverPosition
          .call(demo, 'planet')
          .distanceTo(position) < 1e-8,
      );
    }
  }
  const floating = new FloatingOriginSystem(world, { frames, renderSystem });
  floating.rebase(new THREE.Vector3(3000, 0, 0));
  PlanetaryTerrainDemo.prototype.updateBodyPosition.call(terrain, 0.5);
  const relative = renderSystem
    .getInterpolatedTransform(entities[0], 0.5)
    .position.sub(group.position)
    .applyQuaternion(group.quaternion.clone().invert());
  assert.ok(relative.distanceTo(new THREE.Vector3(1000, 0, 0)) < 1e-8);
  floating.dispose();
  world.dispose();
});
