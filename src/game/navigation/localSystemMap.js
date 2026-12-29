import { SectorMap } from './sectorMap.js';
import { calculateOrbitalPosition } from '../universe/orbitalMechanics.js';
import { calculateSolarSystemPositions } from '../universe/solarSystemPositions.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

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
        2D: DRAG OR WHEEL SCROLL<br>
        ARROWS ROTATE / COMMA-PERIOD SELECT<br>
        T / RB SWITCH VIEW / ENTER / SOUTH CONFIRM<br>
        X / WEST CLEAR TARGET<br>
        F FOCUS BODY / C FOCUS CENTRE / ESC CLOSE
      </p>

      <p class="navigation-map__help">
        MARKERS ARE ENLARGED. MOON ORBITS ARE SHOWN AROUND
        THEIR PLANET'S CURRENT POSITION.
      </p>
    `;

    this.selectionText = panel.querySelector('[data-role="selection"]');
    this.destinationText = panel.querySelector('[data-role="destination"]');
    this.bodyList = panel.querySelector('[data-role="body-list"]');

    this.bodyList.addEventListener('change', () => {
      this.selectedId = this.bodyList.value;
      this.focusSystem(this.selectedId);
      this.confirmSelection();
    });

    this.setRecord(this.getRecord());
  }

  setRecord(record) {
    if (!record) return;

    this.record = record;
    this.system = record.solarSystem;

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
    this.pan = { x: 0, y: 0 };
  }

  fixedUpdate(delta, input) {
    const action = (name) => input.getAction(`map${name}`);

    if (action('View').pressed) this.toggleView();
    if (this.viewMode === '2d') {
      this.pan.y -=
        (action('PanY').value + action('RotateY').value) * delta * 180;
    } else {
      this.yaw -= action('RotateX').value * delta * 1.8;

      this.pitch = clamp(
        this.pitch + action('RotateY').value * delta * 1.8,
        -1.35,
        1.35,
      );

      this.zoom = clamp(
        this.zoom * Math.exp(action('Zoom').value * delta * 1.5),
        0.2,
        100_000,
      );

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

    const positions = calculateSolarSystemPositions(
      this.system,
      record.elapsed,
    );
    for (const { body, kind } of this.bodies) {
      if (kind !== 'STATION') continue;
      const destination = this.getStationDestination(body.id);
      if (destination) positions.set(body.id, destination.positionAu);
    }

    if (this.viewMode === '2d') {
      this.drawSchematic(width, height);
      return;
    }

    const focus = this.focusId
      ? (positions.get(this.focusId) ?? [0, 0, 0])
      : [0, 0, 0];

    const orbitExtents = this.bodies.map(({ body }) =>
      body.orbit && !body.parentPlanetId
        ? body.orbit.semiMajorAxisAu * (1 + body.orbit.eccentricity)
        : 0,
    );

    const extentAu = Math.max(1, ...orbitExtents);

    const scale = (Math.min(width, height) * 0.4 * this.zoom) / extentAu;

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

    for (const { body, kind } of this.bodies) {
      const position = positions.get(body.id);
      if (!position) continue;

      const point = project(position);

      this.projected.push({
        system: body,
        x: point.x,
        y: point.y,
      });

      const selected = body.id === this.selectedId;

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
      if (kind === 'STATION') {
        context.strokeStyle = '#71f6dc';
        context.strokeRect(point.x - 5, point.y - 5, 10, 10);
      }

      if (selected) {
        context.strokeStyle = '#ffffff';
        context.beginPath();
        context.arc(point.x, point.y, 8, 0, Math.PI * 2);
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
    return entries;
  }

  drawSchematic(width, height) {
    const context = this.context;
    const entries = this.schematicEntries();
    const top = this.schematicTop();
    this.pan.y = clamp(
      this.pan.y,
      Math.min(0, height - top - 10 - entries.length * 28),
      0,
    );
    this.projected = [];
    context.font = '12px monospace';
    for (let index = 0; index < entries.length; index += 1) {
      const { body, kind, depth } = entries[index];
      const y = top + index * 28 + this.pan.y;
      if (y < top - 5 || y > height - 5) continue;
      const x = 25 + depth * 24;
      const selected = body.id === this.selectedId;
      if (selected) {
        context.fillStyle = '#153b48';
        context.fillRect(10, y - 14, Math.max(0, width - 20), 25);
      }
      context.fillStyle = selected ? '#ffffff' : '#71f6dc';
      context.fillText(
        `${depth ? '|- ' : ''}${kind} / ${body.name ?? body.id}`,
        x,
        y,
      );
      this.projected.push({ system: body, x, y: y - 5, row: true });
    }
  }

  toggleView() {
    this.viewMode = this.viewMode === '3d' ? '2d' : '3d';
    this.pan = { x: 0, y: 0 };
    this.root.querySelector('[data-action="toggle-view"]').textContent =
      `VIEW: ${this.viewMode.toUpperCase()} [T / RB]`;
    this.canvas.setAttribute(
      'aria-label',
      this.viewMode === '2d'
        ? 'Schematic hierarchy of the current star system'
        : 'Rotatable map of the current star system',
    );
    if (this.viewMode === '2d') this.scrollSelectionIntoView();
  }

  updateLabels() {
    const selected = this.bodies.find(
      ({ body }) => body.id === this.selectedId,
    );

    this.selectionText.textContent = selected
      ? `${selected.kind} / ${selected.body.name ?? selected.body.id}`
      : 'NO BODY SELECTED';
  }

  focusSystem(id) {
    // The parent constructor calls this before the local map is ready.
    if (!this.bodies) return;

    if (!this.bodies.some(({ body }) => body.id === id)) return;

    this.focusId = id;
    this.pan = { x: 0, y: 0 };
    if (this.viewMode === '2d') this.scrollSelectionIntoView();
  }

  stepSelection(direction) {
    if (!this.bodies.length) return;

    const index = this.bodies.findIndex(
      ({ body }) => body.id === this.selectedId,
    );

    const next =
      index < 0
        ? direction < 0
          ? this.bodies.length - 1
          : 0
        : (index + direction + this.bodies.length) % this.bodies.length;

    this.selectedId = this.bodies[next].body.id;
    this.bodyList.value = this.selectedId;
    if (this.viewMode === '2d') this.scrollSelectionIntoView();
  }

  scrollSelectionIntoView() {
    const index = this.schematicEntries().findIndex(
      ({ body }) => body.id === this.selectedId,
    );
    if (index < 0) return;
    const height = this.canvas.getBoundingClientRect().height;
    const top = this.schematicTop();
    const y = top + index * 28 + this.pan.y;
    if (y < top) this.pan.y += top - y;
    if (y > height - 10) this.pan.y -= y - (height - 10);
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
      const distance = entry.row
        ? x >= 10 && x <= bounds.width - 10
          ? Math.abs(entry.y - y)
          : Infinity
        : Math.hypot(entry.x - x, entry.y - y);

      if (distance < nearestDistance) {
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
      this.pan.y -= event.deltaY;
      return;
    }

    this.zoom = clamp(
      this.zoom * (event.deltaY > 0 ? 0.88 : 1.14),
      0.2,
      100_000,
    );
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
