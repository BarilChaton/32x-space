import * as THREE from 'three';
import {
  DISTANCE_UNITS,
  SegmentedPosition,
  fromMetres,
} from '../engine/coordinates/astronomicalCoordinates.js';
import { TransformComponent } from '../engine/ecs/components.js';
import { SeededRandom } from '../engine/procedural/index.js';
import { PixelPlanetMaterial } from '../engine/rendering/pixelPlanetMaterial.js';
import {
  createGasGiantAppearance,
  createIceGiantAppearance,
  createGasGiantTextureData,
} from '../game/planets/gasGiantAppearance.js';
import { LocalCelestialTargetingSystem } from '../game/navigation/localCelestialTargetingSystem.js';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';
import { calculateSolarSystemPositions } from '../game/universe/solarSystemPositions.js';
import { SolarSystemState } from '../game/universe/solarSystemState.js';
import { FlightDemo } from './flightDemo.js';
import { METRES_PER_AU, systemRenderFarPlane } from './celestialScale.js';

const TECHNICAL_METRES_PER_DISPLAY_UNIT = METRES_PER_AU / 200;

/** Interactive technical visualization and cockpit targeting sample. */
export class SolarSystemDemo {
  constructor(engine, elements, { seed = createUniverseSeed() } = {}) {
    if (!engine || !elements?.systemSelect || !elements?.bodySelect) {
      throw new TypeError(
        'Solar-system demo requires an engine and inspection controls.',
      );
    }
    this.engine = engine;
    this.world = engine.world;
    this.elements = elements;
    this.generator = new UniverseGenerator();
    this.universe = this.generator.generate(seed);
    this.state = new SolarSystemState();
    this.timeScale = 86_400;
    this.showOrbits = true;
    this.group = new THREE.Group();
    this.engine.scene.add(this.group);
    const stellarFrame = engine.coordinates.frames.get('stellar');
    this.previousStellarFrame = {
      position: stellarFrame.position.clone(),
      rotation: stellarFrame.rotation.clone(),
    };
    this.previousCameraFar = engine.camera.far;
    this.releaseFloatingOrigin = engine.floatingOrigin?.registerParticipant(
      (shift) => this.group.position.sub(shift),
    );
    this.meshes = [];
    this.pathObjects = [];
    this.selectedSystem = null;
    this.solarSystem = null;
    this.targeting = null;
    this.generationMs = 0;
    this.seedInput = elements.seedInput;
    this.seedInput.value = String(seed);
    this.flight = new FlightDemo(
      engine,
      {
        speed: {},
        thrust: {},
        boost: {},
        device: {},
      },
      { includeTemporaryStarfield: false },
    );
    this.populateSystems();
    this.bound = {
      systemChange: () => this.selectSystem(this.elements.systemSelect.value),
      bodyChange: () => this.selectBody(this.elements.bodySelect.value),
      timeScaleChange: () => {
        this.timeScale = Number(this.elements.timeScale.value);
      },
      orbitChange: () => {
        this.showOrbits = this.elements.orbits.checked;
        this.updateOrbitVisibility();
      },
      regenerate: (event) => {
        event.preventDefault();
        this.regenerate(this.seedInput.value);
      },
    };
    elements.systemSelect.addEventListener('change', this.bound.systemChange);
    elements.bodySelect.addEventListener('change', this.bound.bodyChange);
    elements.timeScale.addEventListener('change', this.bound.timeScaleChange);
    elements.orbits.addEventListener('change', this.bound.orbitChange);
    elements.seedForm.addEventListener('submit', this.bound.regenerate);
    this.systemHandle = this.world.addSystem({
      fixedUpdate: (delta) => this.fixedUpdate(delta),
      update: () => this.update(),
    });
    this.selectSystem(this.universe.systems[0].id);
  }

  setSystemRenderRange() {
    if (!this.solarSystem) return;
    this.engine.camera.far = systemRenderFarPlane(this.solarSystem);
    this.engine.camera.updateProjectionMatrix();
  }

  populateSystems() {
    this.elements.systemSelect.replaceChildren(
      ...this.universe.systems.map((system, index) => {
        const option = document.createElement('option');
        option.value = system.id;
        option.textContent = `${String(index + 1).padStart(3, '0')} / ${system.name}`;
        return option;
      }),
    );
  }

  regenerate(seed) {
    this.disposeSystem();
    this.universe = this.generator.generate(seed);
    this.populateSystems();
    this.selectSystem(this.universe.systems[0].id);
  }

  selectSystem(systemId) {
    const system = this.universe.query.findByIdentifier(systemId);
    if (!system) throw new RangeError(`Unknown star system: ${systemId}`);
    this.disposeSystem();
    const start = performance.now();
    this.selectedSystem = system;
    this.engine.coordinates.setFramePose('stellar', {
      position: system.positionLy,
      unit: DISTANCE_UNITS.LIGHT_YEARS,
    });
    this.stellarFrameOrigin = this.engine.coordinates.toUniverse(
      new SegmentedPosition([0, 0, 0], {
        segmentSize: this.engine.coordinates.segmentSize,
      }),
      'stellar',
    );
    this.solarSystem = this.generator.generateSolarSystem(
      this.universe,
      system.id,
    );
    this.setSystemRenderRange();
    this.generationMs = performance.now() - start;
    this.state.setSimulationTime(0);
    this.state.systemId = system.id;
    this.state.selectedBodyId = this.solarSystem.stars[0].id;
    this.elements.systemSelect.value = system.id;
    this.populateBodies();
    this.buildVisuals();
    this.targeting = new LocalCelestialTargetingSystem(this.solarSystem, {
      positionForBody: (body, time) =>
        this.worldPresentationPosition(body, time),
    });
    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    transform.teleport({
      position: new THREE.Vector3(0, 0, METRES_PER_AU * 0.5),
      rotation: new THREE.Quaternion(),
    });
    this.engine.renderSystem.resetInterpolation(this.flight.entity);
    this.flight.camera.initialized = false;
    this.updateBodyDetails();
    this.updateStatistics();
  }

  populateBodies() {
    const bodies = [
      ...this.solarSystem.stars.map((body) => ({ ...body, bodyType: 'star' })),
      ...this.solarSystem.planets.map((body) => ({
        ...body,
        bodyType: 'planet',
      })),
      ...this.solarSystem.moons.map((body) => ({ ...body, bodyType: 'moon' })),
      ...this.solarSystem.rings.map((body) => ({ ...body, bodyType: 'ring' })),
      ...this.solarSystem.asteroidBelts.map((body) => ({
        ...body,
        bodyType: 'asteroid belt',
      })),
    ];
    this.bodiesById = new Map(bodies.map((body) => [body.id, body]));
    this.elements.bodySelect.replaceChildren(
      ...bodies.map((body) => {
        const option = document.createElement('option');
        option.value = body.id;
        option.textContent = `${body.bodyType.toUpperCase()} / ${body.name ?? body.id}`;
        return option;
      }),
    );
    this.elements.bodySelect.value = this.state.selectedBodyId;
  }

  buildVisuals() {
    this.buildStars();
    this.buildPlanets();
    this.buildMoons();
    this.buildRings();
    this.buildBelts();
    this.buildOrbitPaths();
    this.updatePositions();
  }

  buildStars() {
    for (const star of this.solarSystem.stars) {
      const luminosityFactor = Math.min(
        1.25,
        0.7 + Math.log10(star.luminositySolar + 1) * 0.18,
      );
      const radius =
        Math.max(
          0.55,
          Math.min(
            3.2,
            Math.log10(star.radiusSolar + 1) * 1.4 * luminosityFactor,
          ),
        ) * TECHNICAL_METRES_PER_DISPLAY_UNIT;
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(star.color ?? '#fff0bd').multiplyScalar(
          luminosityFactor,
        ),
      });
      this.addMesh(
        new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), material),
        star.id,
      );
    }
  }

  buildPlanets() {
    for (const planet of this.solarSystem.planets) {
      const radius =
        presentationRadius(planet.radiusKm) * TECHNICAL_METRES_PER_DISPLAY_UNIT;
      if (['gasGiant', 'iceGiant'].includes(planet.classification)) {
        this.addMesh(
          new THREE.Mesh(
            new THREE.SphereGeometry(radius, 64, 32),
            new PixelPlanetMaterial(
              createGasGiantTextureData(
                planet.classification === 'iceGiant'
                  ? createIceGiantAppearance(planet)
                  : createGasGiantAppearance(planet),
              ),
            ),
          ),
          planet.id,
        );
        continue;
      }
      const geometry = new THREE.IcosahedronGeometry(radius, 2);
      applySurfaceColors(
        geometry,
        planet.seed,
        planet.baseColorPalette,
        planet.classification,
      );
      const material = new THREE.MeshBasicMaterial({
        vertexColors: true,
      });
      this.addMesh(new THREE.Mesh(geometry, material), planet.id);
    }
  }

  buildMoons() {
    for (const moon of this.solarSystem.moons) {
      const radius =
        Math.max(0.16, presentationRadius(moon.radiusKm) * 0.72) *
        TECHNICAL_METRES_PER_DISPLAY_UNIT;
      this.addMesh(
        new THREE.Mesh(
          new THREE.IcosahedronGeometry(radius, 1),
          new THREE.MeshBasicMaterial({
            color: moon.composition === 'icy' ? 0x92cad4 : 0x9b8c76,
          }),
        ),
        moon.id,
      );
    }
  }

  buildRings() {
    for (const ring of this.solarSystem.rings) {
      const parent = this.solarSystem.planets.find(
        (planet) => planet.id === ring.parentPlanetId,
      );
      if (!parent) throw new Error(`Ring ${ring.id} has no parent planet.`);
      const planetRadius =
        presentationRadius(parent.radiusKm) * TECHNICAL_METRES_PER_DISPLAY_UNIT;
      const geometry = new THREE.RingGeometry(
        planetRadius * ring.innerRadiusPlanetRadii,
        planetRadius * ring.outerRadiusPlanetRadii,
        32,
      );
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          color: ring.composition === 'icy' ? 0xc3b994 : 0x927c6a,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.62,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + ring.inclinationRad;
      this.addMesh(mesh, ring.id, ring.parentPlanetId);
    }
  }

  buildBelts() {
    for (const belt of this.solarSystem.asteroidBelts) {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(
          belt.innerRadiusAu * METRES_PER_AU,
          belt.outerRadiusAu * METRES_PER_AU,
          64,
        ),
        new THREE.MeshBasicMaterial({
          color: belt.composition === 'carbonaceous' ? 0x6a6257 : 0x9b8366,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.18,
        }),
      );
      mesh.rotation.x = Math.PI / 2 + belt.inclinationRad;
      this.addMesh(mesh, belt.id);
    }
  }

  buildOrbitPaths() {
    for (const body of [
      ...this.solarSystem.planets,
      ...this.solarSystem.moons,
    ]) {
      const points = [];
      const orbit = body.orbit;
      for (let sample = 0; sample <= 96; sample += 1) {
        const time = (orbit.periodSeconds * sample) / 96;
        const position = body.parentPlanetId
          ? moonPositionAu(this.solarSystem, body, time)
          : this.positionForBodyAu(body, time);
        points.push(
          new THREE.Vector3(...position.map((value) => value * METRES_PER_AU)),
        );
      }
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const material = new THREE.LineBasicMaterial({
        color: body.parentPlanetId ? 0x426e78 : 0x315668,
        transparent: true,
        opacity: 0.35,
      });
      const path = new THREE.Line(geometry, material);
      path.visible = this.showOrbits;
      this.group.add(path);
      this.pathObjects.push(path);
    }
  }

  addMesh(mesh, bodyId, parentId = null) {
    mesh.userData.bodyId = bodyId;
    mesh.userData.parentId = parentId;
    this.group.add(mesh);
    this.meshes.push(mesh);
  }

  updateOrbitVisibility() {
    for (const path of this.pathObjects) path.visible = this.showOrbits;
  }

  positionForBodyAu(body, time) {
    return calculateSolarSystemPositions(this.solarSystem, time).get(body.id);
  }

  presentationPosition(body, time) {
    const position = this.positionForBodyAu(body, time);
    return this.presentationPositionFromAu(position);
  }

  presentationPositionFromAu(position) {
    const authoritative = this.engine.coordinates.toUniverse(
      SegmentedPosition.from(position, DISTANCE_UNITS.ASTRONOMICAL_UNITS, {
        segmentSize: this.engine.coordinates.segmentSize,
      }),
      'stellar',
    );
    const localAu = authoritative
      .relativeTo(this.stellarFrameOrigin)
      .toArray()
      .map((metres) => fromMetres(metres, DISTANCE_UNITS.ASTRONOMICAL_UNITS));
    return new THREE.Vector3(...localAu.map((value) => value * METRES_PER_AU));
  }

  worldPresentationPosition(body, time) {
    return this.presentationPosition(body, time).add(this.group.position);
  }

  fixedUpdate(delta) {
    this.state.advance(delta, this.timeScale);
    const transform = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    );
    const candidate = this.targeting.update(
      transform.position,
      transform.rotation,
      this.state.simulationTimeSeconds,
    );
    this.elements.target.textContent = candidate
      ? formatTarget(
          candidate,
          this.targeting.candidateAngle,
          transform.position,
          this.worldPresentationPosition(
            candidate,
            this.state.simulationTimeSeconds,
          ),
        )
      : 'LOCAL TARGET NONE / AIM AT A STAR, PLANET OR MOON';
  }

  update() {
    this.updatePositions();
    this.updateStatistics();
  }

  updatePositions() {
    if (!this.solarSystem) return;
    const positions = calculateSolarSystemPositions(
      this.solarSystem,
      this.state.simulationTimeSeconds,
    );
    for (const mesh of this.meshes) {
      const body = this.bodiesById.get(mesh.userData.bodyId);
      if (body?.bodyType === 'ring' && mesh.userData.parentId) {
        const parent = this.solarSystem.planets.find(
          (planet) => planet.id === mesh.userData.parentId,
        );
        mesh.position.copy(
          this.presentationPosition(parent, this.state.simulationTimeSeconds),
        );
      } else if (positions.has(mesh.userData.bodyId) && body) {
        mesh.position.copy(
          this.presentationPosition(body, this.state.simulationTimeSeconds),
        );
        if (['gasGiant', 'iceGiant'].includes(body.classification)) {
          const starPosition = positions.get(this.solarSystem.stars[0]?.id);
          if (starPosition) {
            mesh.material.sunDirection
              .fromArray(starPosition)
              .sub(new THREE.Vector3(...positions.get(body.id)))
              .normalize();
          }
        }
      }
    }
    this.updateBodyDetails();
  }

  selectBody(bodyId) {
    if (!this.bodiesById.has(bodyId))
      throw new RangeError(`Unknown celestial body: ${bodyId}`);
    this.state.selectedBodyId = bodyId;
    this.updateBodyDetails();
  }

  updateBodyDetails() {
    const body = this.bodiesById?.get(this.state.selectedBodyId);
    if (!body) return;
    const bodyType = body.bodyType;
    const position = this.positionForInspectableBody(body);
    const ship = this.world.getComponent(
      this.flight.entity,
      TransformComponent,
    )?.position;
    const distanceAu = ship
      ? this.presentationPositionFromAu(position)
          .add(this.group.position)
          .distanceTo(ship) / METRES_PER_AU
      : 0;
    const classification =
      body.classification ??
      body.spectralClassification ??
      body.evolutionaryState ??
      body.composition;
    this.elements.details.textContent =
      `${body.name ?? body.id}\n` +
      `TYPE ${bodyType.toUpperCase()} / ${classification}\n` +
      `DISTANCE ${distanceAu.toPrecision(4)} AU / RADIUS ${formatRadius(body)}\n` +
      `TEMPERATURE ${formatTemperature(body)} / ATMOSPHERE ${formatAtmosphere(body)}\n` +
      `SURFACE GRAVITY ${Number.isFinite(body.surfaceGravityMS2) ? `${body.surfaceGravityMS2.toFixed(2)} M/S2` : 'N/A'}\n` +
      `STABLE ID ${body.id}`;
  }

  positionForInspectableBody(body) {
    if (body.bodyType === 'ring') {
      const parent = this.solarSystem.planets.find(
        (planet) => planet.id === body.parentPlanetId,
      );
      if (!parent)
        throw new RangeError(`Ring ${body.id} has no parent planet.`);
      return this.positionForBodyAu(parent, this.state.simulationTimeSeconds);
    }
    if (body.bodyType === 'asteroid belt') {
      return [(body.innerRadiusAu + body.outerRadiusAu) / 2, 0, 0];
    }
    return this.positionForBodyAu(body, this.state.simulationTimeSeconds);
  }

  updateStatistics() {
    if (!this.solarSystem) return;
    const fps = this.engine.fpsCounter.fps ?? '--';
    this.elements.stats.textContent =
      `SYSTEM ${this.selectedSystem.name}\n` +
      `SYSTEM SEED ${this.selectedSystem.seed} / STARS ${this.solarSystem.stars.length}\n` +
      `PLANETS ${this.solarSystem.planets.length} / MOONS ${this.solarSystem.moons.length}\n` +
      `RINGS ${this.solarSystem.rings.length} / ASTEROID BELTS ${this.solarSystem.asteroidBelts.length}\n` +
      `HABITABLE-ZONE GUIDE ${this.solarSystem.habitableZoneAu.innerAu.toFixed(3)}-${this.solarSystem.habitableZoneAu.outerAu.toFixed(3)} AU\n` +
      `TIME ${this.state.simulationTimeSeconds.toFixed(0)} S / RATE ${this.timeScale}X\n` +
      `GENERATION ${this.generationMs.toFixed(2)} MS / FPS ${fps}`;
  }

  saveGameState(existing = {}) {
    return this.state.toGameState(existing);
  }

  restoreGameState(gameState) {
    const restored = this.state.restoreGameState(gameState, this.solarSystem);
    if (restored) {
      this.elements.bodySelect.value = this.state.selectedBodyId ?? '';
      this.updatePositions();
    }
    return restored;
  }

  disposeSystem() {
    for (const mesh of this.meshes) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
      disposeMaterial(mesh.material);
    }
    for (const path of this.pathObjects) {
      this.group.remove(path);
      path.geometry.dispose();
      disposeMaterial(path.material);
    }
    this.meshes = [];
    this.pathObjects = [];
    this.solarSystem = null;
    this.targeting = null;
    this.bodiesById = null;
  }

  dispose() {
    this.world.removeSystem(this.systemHandle);
    this.elements.systemSelect.removeEventListener(
      'change',
      this.bound.systemChange,
    );
    this.elements.bodySelect.removeEventListener(
      'change',
      this.bound.bodyChange,
    );
    this.elements.timeScale.removeEventListener(
      'change',
      this.bound.timeScaleChange,
    );
    this.elements.orbits.removeEventListener('change', this.bound.orbitChange);
    this.elements.seedForm.removeEventListener('submit', this.bound.regenerate);
    this.disposeSystem();
    this.engine.scene.remove(this.group);
    this.releaseFloatingOrigin?.();
    this.engine.coordinates.setFramePose('stellar', {
      position: this.previousStellarFrame.position.toVector3(),
      unit: DISTANCE_UNITS.METRES,
      rotation: this.previousStellarFrame.rotation,
    });
    this.engine.camera.far = this.previousCameraFar;
    this.engine.camera.updateProjectionMatrix();
    this.flight.dispose();
  }
}

function applySurfaceColors(geometry, seed, palette, classification) {
  const random = new SeededRandom(seed);
  const colors = [];
  const base = palette.map((value) => new THREE.Color(value));
  const positions = geometry.getAttribute('position');
  for (let index = 0; index < positions.count; index += 1) {
    const y = positions.getY(index);
    const stripe =
      classification === 'gasGiant'
        ? Math.sin(y * 8 + random.float(-0.15, 0.15)) > 0.35
        : classification === 'iceGiant'
          ? Math.sin(y * 13 + random.float(-0.2, 0.2)) > 0.55
          : random.boolean(0.14);
    const color = base[stripe ? random.integer(0, base.length - 1) : 0];
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
}

function presentationRadius(radiusKm) {
  return Math.max(0.2, Math.min(1.7, Math.log10(radiusKm + 1) * 0.28));
}

function formatTarget(body, angle, shipPosition, bodyPosition) {
  const distanceAu = shipPosition.distanceTo(bodyPosition) / METRES_PER_AU;
  const classification =
    body.classification ??
    body.spectralClassification ??
    body.evolutionaryState;
  return (
    `LOCAL TARGET ${body.name} / ${classification}\n` +
    `DISTANCE ${distanceAu.toPrecision(4)} AU / RADIUS ${formatRadius(body)}\n` +
    `TEMPERATURE ${formatTemperature(body)} / ATMOSPHERE ${formatAtmosphere(body)}\n` +
    `SURFACE GRAVITY ${Number.isFinite(body.surfaceGravityMS2) ? `${body.surfaceGravityMS2.toFixed(2)} M/S2` : 'N/A'} / ALIGNMENT ${THREE.MathUtils.radToDeg(angle).toFixed(2)} DEG`
  );
}

function formatRadius(body) {
  if (Number.isFinite(body.radiusKm)) return `${body.radiusKm.toFixed(0)} KM`;
  if (Number.isFinite(body.radiusSolar))
    return `${body.radiusSolar.toFixed(3)} SOLAR`;
  return 'N/A';
}

function formatTemperature(body) {
  return Number.isFinite(body.estimatedTemperatureK)
    ? `${Math.round(body.estimatedTemperatureK)} K`
    : Number.isFinite(body.surfaceTemperatureK)
      ? `${Math.round(body.surfaceTemperatureK)} K`
      : 'N/A';
}

function formatAtmosphere(body) {
  return typeof body.atmosphericPresence === 'boolean'
    ? body.atmosphericPresence
      ? 'PRESENT'
      : 'NONE'
    : 'N/A';
}

function disposeMaterial(material) {
  if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
  else material?.dispose();
}

function moonPositionAu(system, moon, time) {
  return calculateSolarSystemPositions(system, time).get(moon.id);
}

function createUniverseSeed() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const values = new Uint32Array(4);
  globalThis.crypto.getRandomValues(values);
  return Array.from(values, (value) => value.toString(16)).join('-');
}
