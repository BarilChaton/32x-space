import { SectorMap } from './sectorMap.js';
import { calculateOrbitalPosition } from '../universe/orbitalMechanics.js';
import { calculateSolarSystemPositions } from '../universe/solarSystemPositions.js';
import { METRES_PER_UNIT } from '../../engine/coordinates/astronomicalCoordinates.js';
import { LocalMapBodyVisuals } from './localMapBodyVisuals.js';
import { LocalSystemOverview } from './localSystemOverview.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const LOCAL_MAP_BODY_SCALE = 100;

export function localMapRadiusAu(body, bodyScale = LOCAL_MAP_BODY_SCALE) {
  const radiusMetres = Number.isFinite(body.radiusKm)
    ? body.radiusKm * 1_000
    : Number.isFinite(body.radiusSolar)
      ? body.radiusSolar * 695_700_000
      : 0;
  return (
    (Math.max(0, radiusMetres) * bodyScale) / METRES_PER_UNIT.astronomicalUnits
  );
}

/** One system-wide scale leaves clearance even at each moon's periapsis. */
export function calculateLocalMapBodyScale(system) {
  let scale = LOCAL_MAP_BODY_SCALE;
  const limit = (separationAu, a, b) => {
    const radiiAu = localMapRadiusAu(a, 1) + localMapRadiusAu(b, 1);
    if (separationAu > 0 && radiiAu > 0) {
      scale = Math.min(scale, (separationAu * 0.6) / radiiAu);
    }
  };
  for (const moon of system.moons) {
    const parent = system.planets.find(
      (planet) => planet.id === moon.parentPlanetId,
    );
    if (parent && moon.orbit) {
      limit(
        moon.orbit.semiMajorAxisAu * (1 - moon.orbit.eccentricity),
        parent,
        moon,
      );
    }
  }
  for (const planet of system.planets) {
    if (!planet.orbit) continue;
    const periapsis =
      planet.orbit.semiMajorAxisAu * (1 - planet.orbit.eccentricity);
    for (const star of system.stars) {
      const stellarExtent = star.orbit
        ? star.orbit.semiMajorAxisAu * (1 + star.orbit.eccentricity)
        : 0;
      limit(periapsis - stellarExtent, star, planet);
    }
  }
  return scale;
}

export function localMapSphereBlend(radiusPixels) {
  const progress = clamp((radiusPixels - 3) / 9, 0, 1);
  return progress * progress * (3 - 2 * progress);
}

export class LocalSystemMap extends SectorMap {
  constructor({
    universe,
    navigation,
    getRecord,
    getShipPositionAu,
    getStationDestination,
    getSelectedDestinationId = () => null,
    setLocalDestination,
    clearLocalDestination,
    terrainVersion,
    onSectorMap,
    onClose,
  }) {
    super({ universe, navigation, onClose });

    this.getRecord = getRecord;
    this.getShipPositionAu = getShipPositionAu;
    this.getStationDestination = getStationDestination;
    this.getSelectedDestinationId = getSelectedDestinationId;
    this.setLocalDestination = setLocalDestination;
    this.clearLocalDestination = clearLocalDestination;
    this.onSectorMap = onSectorMap;
    this.terrainVersion = terrainVersion;
    this.bodyVisuals = null;
    this.overview = null;
    this.visualsUnavailable = false;

    this.record = null;
    this.bodies = [];
    this.orbitPaths = new Map();
    this.focusId = null;
    this.selectedId = null;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.lastDrawTime = 0;
    this.viewMode = '3d';

    this.root.setAttribute('aria-label', 'Interactive local system map');

    this.root.querySelector('h2').textContent = 'LOCAL SYSTEM MAP';
    this.root.querySelector('[data-action="local-map"]').remove();

    this.root.querySelector('.navigation-map__header p').textContent =
      'CURRENT ORBITAL POSITIONS / FLIGHT SIMULATION CONTINUES';

    this.canvas.setAttribute(
      'aria-label',
      'Rotatable map of the current star system',
    );

    const panel = this.root.querySelector('.navigation-map__panel');

    panel.innerHTML = `
      <h3 data-role="selection">LOCAL SYSTEM</h3>
      <p data-role="destination"></p>
      <p data-role="overview-details" hidden></p>

      <label>
        SELECT TARGET
        <select data-role="body-list"></select>
      </label>

      <div class="navigation-map__buttons">
        <button type="button" data-action="toggle-view">
          VIEW: 3D [T / RB]
        </button>
        <button type="button" data-action="focus-selected">
          FOCUS SELECTED [F]
        </button>
        <button type="button" data-action="focus-centre">
          FOCUS SYSTEM CENTRE [C]
        </button>
        <button type="button" data-action="select">
          SET TARGET [ENTER]
        </button>
        <button type="button" data-action="clear">
          CLEAR TARGET [X / WEST]
        </button>
        <button type="button" data-action="sector-map">
          SECTOR MAP
        </button>
      </div>

      <p class="navigation-map__help">
        3D: DRAG ROTATE / SHIFT-DRAG PAN / WHEEL ZOOM<br>
        2D: DRAG / WHEEL SCROLL / SHIFT-WHEEL HORIZONTAL<br>
        ARROWS ROTATE IN 3D / SCROLL IN 2D<br>
        COMMA-PERIOD SELECT<br>
        T / RB SWITCH VIEW / ENTER / SOUTH CONFIRM<br>
        X / WEST CLEAR TARGET<br>
        F FOCUS BODY / C FOCUS CENTRE / ESC CLOSE
      </p>

      <p class="navigation-map__help" data-role="orbital-help">
        <span data-role="body-scale"></span><br>
        DOT MARKERS ARE ENLARGED. MOON ORBITS ARE SHOWN AROUND
        THEIR PLANET'S CURRENT POSITION.
      </p>
      <p class="navigation-map__help" data-role="schematic-help" hidden>
        2D SYSTEM RELATIONSHIPS / NOT ORBITAL POSITIONS.<br>
        SIZES AND SPACING EXAGGERATED FOR READABILITY.
      </p>
    `;

    this.selectionText = panel.querySelector('[data-role="selection"]');
    this.destinationText = panel.querySelector('[data-role="destination"]');
    this.overviewDetails = panel.querySelector(
      '[data-role="overview-details"]',
    );
    this.bodyList = panel.querySelector('[data-role="body-list"]');
    this.bodyScaleText = panel.querySelector('[data-role="body-scale"]');
    this.orbitalHelp = panel.querySelector('[data-role="orbital-help"]');
    this.schematicHelp = panel.querySelector('[data-role="schematic-help"]');

    this.bodyList.addEventListener('change', () => {
      this.selectedId = this.bodyList.value;
      this.focusSystem(this.selectedId);
      this.confirmSelection();
    });

    this.setRecord(this.getRecord());
  }

  setRecord(record) {
    if (!record) return;

    this.bodyVisuals?.dispose();
    this.overview?.dispose();
    this.bodyVisuals = null;
    this.overview = null;
    this.visualsUnavailable = false;
    this.record = record;
    this.system = record.solarSystem;
    this.bodyScale = calculateLocalMapBodyScale(this.system);
    if (this.bodyScaleText) {
      this.bodyScaleText.textContent = `3D BODY RADII: ${Number(this.bodyScale.toPrecision(3))}x ORBITAL SCALE / ORBIT CLEARANCE.`;
    }

    this.bodies = [
      ...this.system.stars.map((body) => ({
        body,
        kind: 'STAR',
      })),
      ...this.system.planets.map((body) => ({
        body,
        kind: 'PLANET',
      })),
      ...this.system.moons.map((body) => ({
        body,
        kind: 'MOON',
      })),
      ...(this.universe.stations ?? [])
        .filter((station) => station.systemId === record.system.id)
        .map((body) => ({ body, kind: 'STATION' })),
    ];
    this.bodies = this.schematicEntries().map(({ body, kind }) => ({
      body,
      kind,
    }));

    this.orbitPaths.clear();

    // Orbit shapes are fixed. Moon paths are offset by the parent
    // planet's current position when drawn.
    for (const { body } of this.bodies) {
      if (!body.orbit) continue;

      const samples = [];
      const sampleCount = 64;

      for (let index = 0; index <= sampleCount; index += 1) {
        const time = (body.orbit.periodSeconds * index) / sampleCount;

        samples.push(calculateOrbitalPosition(body.orbit, time));
      }

      this.orbitPaths.set(body.id, samples);
    }

    this.bodyList.replaceChildren();

    for (const { body, kind } of this.bodies) {
      const option = document.createElement('option');
      option.value = body.id;
      option.textContent = `${kind} / ${body.name ?? body.id}`;
      this.bodyList.append(option);
    }

    const destinationId = this.getSelectedDestinationId();
    this.selectedId = this.bodies.some(({ body }) => body.id === destinationId)
      ? destinationId
      : (this.bodies[0]?.body.id ?? null);
    this.bodyList.value = this.selectedId ?? '';
    this.destinationText.textContent = '';
    this.focusId = null;
    this.zoom = 1;
    this.displayZoom = 1;
    this.lastDrawTime = 0;
    this.pan = { x: 0, y: 0 };
  }

  fixedUpdate(delta, input) {
    const action = (name) => input.getAction(`map${name}`);

    if (action('View').pressed) this.toggleView();
    if (this.viewMode === '2d') {
      this.pan.x -=
        (action('PanX').value + action('RotateX').value) * delta * 180;
      this.pan.y -=
        (action('PanY').value + action('RotateY').value) * delta * 180;
    } else {
      this.yaw -= action('RotateX').value * delta * 1.8;

      this.pitch = clamp(
        this.pitch + action('RotateY').value * delta * 1.8,
        -1.35,
        1.35,
      );

      this.setZoom(this.zoom * Math.exp(action('Zoom').value * delta * 1.5));

      this.pan.x += (action('PanX').value * delta * 180) / this.zoom;
      this.pan.y += (action('PanY').value * delta * 180) / this.zoom;
    }

    if (action('Previous').pressed) this.stepSelection(-1);
    if (action('Next').pressed) this.stepSelection(1);
    if (action('Confirm').pressed) this.confirmSelection();
    if (action('Clear').pressed) this.clearSelection();
    if (action('Focus').pressed) this.focusSystem(this.selectedId);

    if (action('Current').pressed) {
      this.focusId = null;
      this.pan = { x: 0, y: 0 };
    }

    if (action('Close').pressed) this.onClose();
  }

  draw(width, height) {
    const record = this.getRecord();
    if (!record) return;

    if (record !== this.record) {
      this.setRecord(record);
    }

    const context = this.context;

    context.fillStyle = '#050a12';
    context.fillRect(0, 0, width, height);

    if (this.viewMode === '2d') {
      this.drawSchematic(width, height);
      return;
    }

    const positions = calculateSolarSystemPositions(
      this.system,
      record.elapsed,
    );
    for (const { body, kind } of this.bodies) {
      if (kind !== 'STATION') continue;
      const destination = this.getStationDestination(body.id);
      if (destination) positions.set(body.id, destination.positionAu);
    }

    const focus = this.focusId
      ? (positions.get(this.focusId) ?? [0, 0, 0])
      : [0, 0, 0];

    this.setZoom(this.zoom);
    const now = performance.now();
    const delta = this.lastDrawTime
      ? Math.min((now - this.lastDrawTime) / 1000, 0.1)
      : 0;
    this.lastDrawTime = now;
    this.displayZoom ??= this.zoom;
    this.displayZoom +=
      (this.zoom - this.displayZoom) * (1 - Math.exp(-delta * 12));
    const scale =
      (Math.min(width, height) * 0.4 * this.displayZoom) / this.extentAu();

    const project = (position) => {
      const x = position[0] - focus[0];
      const y = position[1] - focus[1];
      const z = position[2] - focus[2];

      const cosYaw = Math.cos(this.yaw);
      const sinYaw = Math.sin(this.yaw);
      const cosPitch = Math.cos(this.pitch);
      const sinPitch = Math.sin(this.pitch);

      const horizontalX = x * cosYaw - z * sinYaw;
      const horizontalZ = x * sinYaw + z * cosYaw;

      const vertical = y * cosPitch - horizontalZ * sinPitch;

      return {
        x: width / 2 + this.pan.x + horizontalX * scale,
        y: height / 2 + this.pan.y - vertical * scale,
        depth: y * sinPitch + horizontalZ * cosPitch,
      };
    };

    // Draw the generated orbital paths.
    for (const { body, kind } of this.bodies) {
      const path = this.orbitPaths.get(body.id);
      if (!path) continue;

      const parent = body.parentPlanetId
        ? positions.get(body.parentPlanetId)
        : [0, 0, 0];

      if (!parent) continue;

      context.strokeStyle =
        kind === 'MOON'
          ? 'rgba(116, 161, 181, 0.35)'
          : 'rgba(100, 201, 202, 0.45)';

      context.lineWidth = 1;
      context.beginPath();

      path.forEach((point, index) => {
        const projected = project([
          point[0] + parent[0],
          point[1] + parent[1],
          point[2] + parent[2],
        ]);

        if (index === 0) {
          context.moveTo(projected.x, projected.y);
        } else {
          context.lineTo(projected.x, projected.y);
        }
      });

      context.stroke();
    }

    this.projected = [];

    const entries = this.bodies
      .map(({ body, kind }) => {
        const position = positions.get(body.id);
        return position
          ? { body, kind, position, point: project(position) }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.point.depth - b.point.depth);

    for (const { body, kind, position, point } of entries) {
      const radius = ['STAR', 'PLANET', 'MOON'].includes(kind)
        ? localMapRadiusAu(body, this.bodyScale) * scale
        : 0;
      const blend = localMapSphereBlend(radius);
      const visible =
        point.x + Math.max(radius, 13) >= 0 &&
        point.x - Math.max(radius, 13) <= width &&
        point.y + Math.max(radius, 13) >= 0 &&
        point.y - Math.max(radius, 13) <= height;

      this.projected.push({
        system: body,
        x: point.x,
        y: point.y,
        radius: blend > 0 ? radius : 0,
      });

      const selected = body.id === this.selectedId;
      if (!visible) continue;

      if (blend > 0 && !this.visualsUnavailable) {
        try {
          this.bodyVisuals ??= new LocalMapBodyVisuals({
            terrainVersion: this.terrainVersion,
            getSurfaceTexture: (body) =>
              this.overview?.textureFor(body) ?? null,
          });
        } catch (error) {
          this.visualsUnavailable = true;
          console.warn('Local map sphere renderer unavailable:', error);
        }
      }
      if (blend > 0) {
        context.globalAlpha = blend;
        if (this.bodyVisuals) {
          const image = this.bodyVisuals.render(body, {
            kind,
            yaw: this.yaw,
            pitch: this.pitch,
            elapsed: record.elapsed,
            position,
            sunPosition: positions.get(this.system.stars[0]?.id) ?? [0, 0, 0],
          });
          context.imageSmoothingEnabled = false;
          context.drawImage(
            image,
            point.x - radius,
            point.y - radius,
            radius * 2,
            radius * 2,
          );
        } else {
          context.fillStyle =
            kind === 'STAR'
              ? (body.color ?? '#ffcf79')
              : (body.baseColorPalette?.[0] ?? '#9b8c76');
          context.beginPath();
          context.arc(point.x, point.y, radius, 0, Math.PI * 2);
          context.fill();
        }
      }
      context.globalAlpha = 1 - blend;

      context.fillStyle =
        kind === 'STAR'
          ? '#ffcf79'
          : kind === 'PLANET'
            ? '#71f6dc'
            : kind === 'STATION'
              ? '#ffffff'
              : '#a9bdca';

      context.beginPath();
      context.arc(
        point.x,
        point.y,
        selected ? 5 : kind === 'STAR' ? 4 : 2.5,
        0,
        Math.PI * 2,
      );
      context.fill();
      context.globalAlpha = 1;
      if (kind === 'STATION') {
        context.strokeStyle = '#71f6dc';
        context.strokeRect(point.x - 5, point.y - 5, 10, 10);
      }

      if (selected) {
        context.strokeStyle = '#ffffff';
        context.beginPath();
        context.arc(point.x, point.y, Math.max(8, radius + 3), 0, Math.PI * 2);
        context.stroke();
      }
    }

    const shipPosition = this.getShipPositionAu();

    if (shipPosition) {
      const ship = project(shipPosition);

      context.fillStyle = '#ffffff';
      context.fillRect(ship.x - 3, ship.y - 3, 6, 6);
      context.font = '10px monospace';
      context.fillText('SHIP', ship.x + 7, ship.y - 5);
    }
  }

  schematicEntries() {
    const entries = [];
    const stationsFor = (id) =>
      this.bodies.filter(
        ({ body, kind }) => kind === 'STATION' && body.bodyId === id,
      );
    const append = (body, kind, depth) => {
      entries.push({ body, kind, depth });
      for (const station of stationsFor(body.id)) {
        entries.push({ ...station, depth: depth + 1 });
      }
    };
    for (const star of this.system.stars) append(star, 'STAR', 0);
    for (const planet of this.system.planets) {
      append(planet, 'PLANET', 1);
      for (const moon of this.system.moons.filter(
        (body) => body.parentPlanetId === planet.id,
      ))
        append(moon, 'MOON', 2);
    }
    const includedIds = new Set(entries.map(({ body }) => body.id));
    for (const entry of this.bodies) {
      if (entry.kind === 'STATION' && !includedIds.has(entry.body.id)) {
        entries.push({ ...entry, depth: 0 });
      }
    }
    return entries;
  }

  getOverview() {
    this.overview ??= new LocalSystemOverview({
      system: this.system,
      stations: this.bodies
        .filter(({ kind }) => kind === 'STATION')
        .map(({ body }) => body),
      terrainVersion: this.terrainVersion,
      getSurfaceTexture: (body) => this.bodyVisuals?.textureFor(body) ?? null,
    });
    return this.overview;
  }

  drawSchematic(width, height) {
    this.projected = this.getOverview().draw(
      this.context,
      this.schematicViewport(width, height),
      this.pan,
      this.selectedId,
    );
  }

  toggleView() {
    this.viewMode = this.viewMode === '3d' ? '2d' : '3d';
    this.pan = { x: 0, y: 0 };
    this.root.querySelector('[data-action="toggle-view"]').textContent =
      `VIEW: ${this.viewMode.toUpperCase()} [T / RB]`;
    this.canvas.setAttribute(
      'aria-label',
      this.viewMode === '2d'
        ? 'Scrollable vertical system relationship overview'
        : 'Rotatable map of the current star system',
    );
    if (this.orbitalHelp) this.orbitalHelp.hidden = this.viewMode === '2d';
    if (this.schematicHelp) this.schematicHelp.hidden = this.viewMode !== '2d';
    if (this.overviewDetails)
      this.overviewDetails.hidden = this.viewMode !== '2d';
    this.root.querySelector('.navigation-map__header p').textContent =
      this.viewMode === '2d'
        ? 'SCHEMATIC RELATIONSHIPS / NOT CURRENT ORBITAL POSITIONS'
        : 'CURRENT ORBITAL POSITIONS / FLIGHT SIMULATION CONTINUES';
    if (this.viewMode === '2d') this.scrollSelectionIntoView();
  }

  updateLabels() {
    const selected = this.bodies.find(
      ({ body }) => body.id === this.selectedId,
    );

    this.selectionText.textContent = selected
      ? `${selected.kind} / ${selected.body.name ?? selected.body.id}`
      : 'NO BODY SELECTED';
    if (this.viewMode === '2d' && this.overviewDetails) {
      const details = [];
      if (selected) {
        const { body } = selected;
        if (body.classification)
          details.push(body.classification.toUpperCase());
        if (Number.isFinite(body.radiusKm))
          details.push(
            `RADIUS ${Math.round(body.radiusKm).toLocaleString()} KM`,
          );
        if (Number.isFinite(body.radiusSolar))
          details.push(`RADIUS ${body.radiusSolar.toFixed(2)} SOLAR RADII`);
        const parentId =
          selected.kind === 'STATION' ? body.bodyId : body.parentPlanetId;
        if (parentId) {
          const parent = this.bodies.find(
            (entry) => entry.body.id === parentId,
          );
          details.push(
            parent
              ? `PARENT / ${parent.body.name ?? parentId}`
              : 'NO LOCAL PARENT',
          );
        } else if (selected.kind === 'STATION')
          details.push('SYSTEM STATION / NO LOCAL BODY');
      }
      this.overviewDetails.textContent = details.join('\n');
    }
  }

  focusSystem(id) {
    // The parent constructor calls this before the local map is ready.
    if (!this.bodies) return;

    if (!this.bodies.some(({ body }) => body.id === id)) return;

    this.focusId = id;
    this.pan = { x: 0, y: 0 };
    if (this.viewMode === '2d') {
      this.scrollSelectionIntoView();
    } else {
      const radius = localMapRadiusAu(
        this.bodies.find(({ body }) => body.id === id).body,
        this.bodyScale,
      );
      if (radius > 0) this.setZoom((this.extentAu() * 0.3) / radius);
    }
  }

  extentAu() {
    return Math.max(
      1,
      ...this.bodies.map(({ body }) =>
        body.orbit && !body.parentPlanetId
          ? body.orbit.semiMajorAxisAu * (1 + body.orbit.eccentricity)
          : 0,
      ),
    );
  }

  setZoom(value) {
    const focused = this.bodies.find(({ body }) => body.id === this.focusId);
    const radius =
      focused && ['STAR', 'PLANET', 'MOON'].includes(focused.kind)
        ? localMapRadiusAu(focused.body, this.bodyScale)
        : 0;
    // Orthographic inspection never crosses a surface; cap its screen radius.
    const maximum = radius > 0 ? (this.extentAu() * 0.95) / radius : 100_000;
    this.zoom = clamp(value, 0.2, maximum);
    if (radius > 0 && this.displayZoom > maximum) {
      this.displayZoom = maximum;
    }
  }

  stepSelection(direction) {
    const entries =
      this.viewMode === '2d' ? this.getOverview().layout.entries : this.bodies;
    if (!entries.length) return;

    const index = entries.findIndex(({ body }) => body.id === this.selectedId);

    const next =
      index < 0
        ? direction < 0
          ? entries.length - 1
          : 0
        : (index + direction + entries.length) % entries.length;

    this.selectedId = entries[next].body.id;
    this.bodyList.value = this.selectedId;
    if (this.viewMode === '2d') this.scrollSelectionIntoView();
  }

  scrollSelectionIntoView() {
    const { width, height } = this.canvas.getBoundingClientRect();
    this.getOverview().scrollSelectionIntoView(
      this.selectedId,
      this.schematicViewport(width, height),
      this.pan,
    );
  }

  schematicViewport(width, height) {
    const top = this.schematicTop();
    let right = width - 12;
    let bottom = height - 12;
    const canvas = this.canvas.getBoundingClientRect();
    const panel = this.root
      .querySelector('.navigation-map__panel')
      .getBoundingClientRect();
    if (Number.isFinite(panel.left)) {
      if (panel.left - canvas.left >= 204)
        right = Math.min(right, panel.left - canvas.left - 12);
      else bottom = Math.min(bottom, panel.top - canvas.top - 12);
    }
    return {
      left: 12,
      top,
      width: Math.max(1, right - 12),
      height: Math.max(1, bottom - top),
    };
  }

  schematicTop() {
    const header = this.root.querySelector('.navigation-map__header');
    return (
      header.getBoundingClientRect().bottom -
      this.canvas.getBoundingClientRect().top +
      24
    );
  }

  selectAt(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;

    let nearest = null;
    let nearestDistance = 13;

    for (const entry of this.projected) {
      const distance = entry.bounds
        ? x >= entry.bounds.left &&
          x <= entry.bounds.right &&
          y >= entry.bounds.top &&
          y <= entry.bounds.bottom
          ? 0
          : Infinity
        : Math.max(
            0,
            Math.hypot(entry.x - x, entry.y - y) - (entry.radius ?? 0),
          );

      if (
        distance < nearestDistance ||
        (!entry.row && distance === 0 && nearestDistance === 0)
      ) {
        nearest = entry.system;
        nearestDistance = distance;
      }
    }

    if (nearest) {
      this.selectedId = nearest.id;
      this.bodyList.value = nearest.id;
      this.confirmSelection();
    }
  }

  confirmSelection() {
    if (!this.selectedId) return;

    const success = this.setLocalDestination(this.selectedId);

    const station =
      this.bodies.find(({ body }) => body.id === this.selectedId)?.kind ===
      'STATION';
    this.destinationText.textContent = success
      ? station
        ? 'TARGET SET / STATION CRUISE UNAVAILABLE'
        : 'TARGET SET / CRUISE AVAILABLE'
      : 'DESTINATION UNAVAILABLE';
  }

  clearSelection() {
    if (!this.clearLocalDestination()) {
      this.destinationText.textContent = 'TARGET LOCKED / CANCEL DRIVE FIRST';
      return;
    }
    this.selectedId = null;
    this.bodyList.value = '';
    this.destinationText.textContent = 'TARGET CLEARED';
  }

  pointerMove(event) {
    if (this.viewMode === '2d' && this.drag) this.drag.pan = true;
    super.pointerMove(event);
  }

  wheel(event) {
    event.preventDefault();
    if (this.viewMode === '2d') {
      if (event.shiftKey) this.pan.x -= event.deltaY;
      else {
        this.pan.x -= event.deltaX ?? 0;
        this.pan.y -= event.deltaY;
      }
      return;
    }

    this.setZoom(this.zoom * (event.deltaY > 0 ? 0.88 : 1.14));
  }

  dispose() {
    this.bodyVisuals?.dispose();
    this.overview?.dispose();
    this.bodyVisuals = null;
    this.overview = null;
    super.dispose();
  }

  buttonClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;

    switch (button.dataset.action) {
      case 'close':
        this.onClose();
        break;

      case 'focus-selected':
        this.focusSystem(this.selectedId);
        break;

      case 'focus-centre':
        this.focusId = null;
        this.pan = { x: 0, y: 0 };
        break;

      case 'select':
        this.confirmSelection();
        break;

      case 'clear':
        this.clearSelection();
        break;

      case 'toggle-view':
        this.toggleView();
        break;

      case 'sector-map':
        this.onSectorMap();
        break;

      default:
        break;
    }
  }
}
