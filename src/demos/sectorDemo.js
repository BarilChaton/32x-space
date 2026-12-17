import * as THREE from 'three';
import { UniverseGenerator } from '../game/universe/universeGenerator.js';

export class SectorDemo {
  constructor(engine, elements = {}) {
    this.engine = engine;
    this.world = engine.world;
    this.canvas = elements.canvas;
    this.stats = elements.stats;
    this.selected = elements.selected;
    this.seedInput = elements.seedInput;
    this.brightness = elements.brightness;
    this.markerSize = elements.markerSize;
    this.networkToggle = elements.networkToggle;
    this.copyButton = elements.copyButton;
    this.randomButton = elements.randomButton;
    if (!(this.canvas instanceof HTMLCanvasElement))
      throw new TypeError('Sector demo requires a canvas.');
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1000);
    this.camera.position.set(75, 55, 75);
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1));
    this.markers = [];
    this.markersBySystem = new Map();
    this.network = new THREE.Group();
    this.scene.add(this.network);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.target = new THREE.Vector3();
    this.dragging = false;
    this.panning = false;
    this.lastPointer = [0, 0];
    this.selectedSystem = null;
    this.startTime = performance.now();
    this.lastStatsUpdate = 0;
    this.pointerStart = [0, 0];
    this.boundHandlers = {
      pointerdown: (event) => this.pointerDown(event),
      pointermove: (event) => this.pointerMove(event),
      pointerup: (event) => {
        if (
          Math.abs(event.clientX - this.pointerStart[0]) < 4 &&
          Math.abs(event.clientY - this.pointerStart[1]) < 4
        ) {
          this.selectAt(event);
        }
        this.dragging = false;
        this.panning = false;
      },
      wheel: (event) => this.wheel(event),
      contextmenu: (event) => event.preventEvent?.(),
    };
    this.canvas.addEventListener('pointerdown', this.boundHandlers.pointerdown);
    this.canvas.addEventListener('pointermove', this.boundHandlers.pointermove);
    this.canvas.addEventListener('pointerup', this.boundHandlers.pointerup);
    this.canvas.addEventListener('wheel', this.boundHandlers.wheel, {
      passive: false,
    });
    this.systemHandle = this.world.addSystem({
      update: () => this.update(),
    });
  }

  regenerate(seed) {
    this.disposeUniverse();
    this.startTime = performance.now();
    this.universe = new UniverseGenerator().generate(seed);
    this.seedInput.value = String(seed);
    this.buildMarkers();
    this.buildNetwork();
    this.selectSystem(this.universe.systems[0]);
  }

  buildMarkers() {
    const brightness = Number(this.brightness?.value ?? 1);
    const markerScale = Number(this.markerSize?.value ?? 0.55);
    for (const system of this.universe.systems) {
      const star = system.stars[0];
      const geometry = new THREE.SphereGeometry(markerScale, 5, 3);
      const material = new THREE.MeshBasicMaterial({
        color: new THREE.Color(star.color),
        transparent: true,
        opacity: Math.max(0.18, Math.min(1, brightness)),
      });
      const marker = new THREE.Mesh(geometry, material);
      marker.position.set(...system.positionLy);
      marker.userData.systemId = system.id;
      marker.userData.system = system;
      this.scene.add(marker);
      this.markers.push(marker);
      this.markersBySystem.set(system.id, marker);
    }
  }

  buildNetwork() {
    if (!this.universe) return;
    const visible = this.networkToggle?.checked ?? false;
    this.network.visible = visible;
    if (!visible) return;
    const systems = new Map(
      this.universe.systems.map((system) => [system.id, system]),
    );
    for (const edge of this.universe.connectivity.edges) {
      const left = systems.get(edge.from);
      const right = systems.get(edge.to);
      const geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...left.positionLy),
        new THREE.Vector3(...right.positionLy),
      ]);
      const material = new THREE.LineBasicMaterial({
        color: 0x274d65,
        transparent: true,
        opacity: 0.22,
      });
      this.network.add(new THREE.LineSegments(geometry, material));
    }
  }

  update() {
    if (!this.universe) return;
    const rect =
      this.canvas.getBoundingRect?.() ?? this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const width = Math.max(1, rect.width);
      const height = Math.max(1, rect.height);
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
        this.camera.aspect = width / height;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(width, height, false);
      }
    }
    this.renderer.render(this.scene, this.camera);
    const now = performance.now();
    if (now - this.lastStatsUpdate > 500) {
      this.lastStatsUpdate = now;
      this.updateStats();
    }
  }

  updateStats() {
    if (!this.stats) return;
    const systems = this.universe.systems;
    const classifications = {};
    const remnants = {};
    let totalStars = 0;
    let minimum = Infinity;
    let maximum = 0;
    let nearestTotal = 0;
    let singles = 0;
    let binaries = 0;
    let trinaries = 0;
    for (const system of systems) {
      totalStars += system.starCount;
      if (system.starCount === 1) singles += 1;
      if (system.starCount === 2) binaries += 1;
      if (system.starCount === 3) trinaries += 1;
      for (const star of system.stars) {
        if (star.spectralClassification)
          classifications[star.spectralClassification] =
            (classifications[star.spectralClassification] ?? 0) + 1;
        if (!star.spectralClassification)
          remnants[star.evolutionaryState] =
            (remnants[star.evolutionaryState] ?? 0) + 1;
      }
    }
    for (let i = 0; i < systems.length; i += 1) {
      let nearest = Infinity;
      for (let j = 0; j < systems.length; j += 1) {
        if (i === j) continue;
        const distance = this.universe.query
          ? this.universe.query.calculateInterstellarDistance(
              systems[i].positionLy,
              systems[j].positionLy,
            )
          : 0;
        nearest = Math.min(nearest, distance);
      }
      minimum = Math.min(minimum, nearest);
      maximum = Math.max(maximum, nearest);
      nearestTotal += nearest;
    }
    const elapsed = performance.now() - this.startTime;
    this.stats.textContent =
      `UNIVERSE SEED ${this.universe.seed}\n` +
      `GENERATOR VERSION ${this.universe.generatorVersion}\n` +
      `SYSTEMS ${systems.length} / STARS ${totalStars}\n` +
      `CLASSIFICATIONS ${JSON.stringify(classifications)}\n` +
      `REMNANTS ${JSON.stringify(remnants)}\n` +
      `SINGLE ${singles} / BINARY ${binaries} / TRINARY ${trinaries}\n` +
      `MIN NN ${minimum.toFixed(3)} LY / MAX NN ${maximum.toFixed(3)} LY\n` +
      `AVG NN ${(nearestTotal / systems.length).toFixed(3)} LY\n` +
      `CONNECTIVITY ${this.universe.connectivity.connected ? 'CONNECTED' : 'DISCONNECTED'}\n` +
      `GENERATION ${elapsed.toFixed(1)} MS`;
  }

  selectSystem(system) {
    if (!system) return;
    this.selectedSystem = system;
    for (const marker of this.markers) marker.scale.setScalar(1);
    const marker = this.markersBySystem.get(system.id);
    if (marker) marker.scale.setScalar(2);
    const nearby = this.universe.query.getNearby(system.positionLy, 20, 6);
    if (this.selected) {
      this.selected.textContent =
        `${system.name}\nIDENTIFIER ${system.id}\n` +
        `COORDINATES ${system.positionLy.map((value) => value.toFixed(3)).join(', ')} LY\n` +
        `SYSTEM SEED ${system.seed} / STARS ${system.starCount}\n\n` +
        system.stars
          .map(
            (star) =>
              `${star.name} / ${star.spectralClassification ?? 'REMNANT'} / ${star.evolutionaryState}\n` +
              `AGE ${star.ageByr.toFixed(3)} BYR / MASS ${star.massSolar.toFixed(3)} SUN\n` +
              `TEMP ${star.surfaceTemperatureK ? `${Math.round(star.surfaceTemperatureK)} K` : 'N/A'} / ` +
              `LUMINOSITY ${star.luminositySolar.toFixed(5)} SUN`,
          )
          .join('\n') +
        `\n\nNEARBY\n` +
        nearby
          .map(
            (entry) =>
              `${entry.system.name} / ${entry.distanceLy.toFixed(3)} LY`,
          )
          .join('\n');
    }
  }

  pointerDown(event) {
    this.dragging = true;
    this.panning = event.button === 1 || event.shiftKey;
    this.lastPointer = [event.clientX, event.clientY];
    this.pointerStart = [event.clientX, event.clientY];
  }

  pointerMove(event) {
    if (!this.dragging) return;
    const dx = event.clientX - this.lastPointer[0];
    const dy = event.clientY - this.lastPointer[1];
    this.lastPointer = [event.clientX, event.clientY];
    if (this.panning) {
      this.target.add(new THREE.Vector3(-dx * 0.08, dy * 0.08, 0));
      this.camera.position.add(new THREE.Vector3(-dx * 0.08, dy * 0.08, 0));
    } else {
      const spherical = new THREE.Spherical().setFromVector3(
        this.camera.position.clone().sub(this.target),
      );
      spherical.theta -= dx * 0.005;
      spherical.phi = THREE.MathUtils.clamp(
        spherical.phi + dy * 0.005,
        0.05,
        Math.PI - 0.05,
      );
      this.camera.position
        .copy(this.target)
        .add(new THREE.Vector3().setFromSpherical(spherical));
    }
    this.camera.lookAt(this.target);
  }

  wheel(event) {
    event.preventDefault();
    const offset = this.camera.position.clone().sub(this.target);
    const distance = THREE.MathUtils.clamp(
      offset.length() * (event.deltaY > 0 ? 1.1 : 0.9),
      25,
      300,
    );
    offset.setLength(distance);
    this.camera.position.copy(this.target).add(offset);
  }

  selectAt(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.markers, false)[0];
    if (hit) this.selectSystem(hit.object.userData.system);
  }

  focusSelected() {
    if (!this.selectedSystem) return;
    this.target.set(...this.selectedSystem.positionLy);
  }

  resetView() {
    this.target.set(0, 0, 0);
    this.camera.position.set(75, 55, 75);
    this.camera.lookAt(this.target);
  }

  disposeUniverse() {
    for (const marker of this.markers) {
      this.scene.remove(marker);
      marker.geometry.dispose();
      marker.material.dispose();
    }
    this.markers = [];
    this.markersBySystem.clear();
    for (const line of Array.from(this.network.children)) {
      this.network.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
  }

  dispose() {
    this.world.removeSystem(this.systemHandle);
    this.canvas.removeEventListener(
      'pointerdown',
      this.boundHandlers.pointerdown,
    );
    this.canvas.removeEventListener(
      'pointermove',
      this.boundHandlers.pointermove,
    );
    this.canvas.removeEventListener('pointerup', this.boundHandlers.pointerup);
    this.canvas.removeEventListener('wheel', this.boundHandlers.wheel);
    this.disposeUniverse();
    this.renderer.dispose();
  }
}
