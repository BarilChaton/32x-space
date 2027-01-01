/** Interactive 3D-projected map view over the generated sector and shared navigation state. */
export class SectorMap {
  constructor({
    universe,
    navigation,
    nebulae = [],
    onClose,
    onLocalMap = null,
    onDestinationSelected = () => {},
  }) {
    this.universe = universe;
    this.settledSystemIds = new Set(universe.settledSystemIds ?? []);
    this.navigation = navigation;
    this.onClose = onClose;
    this.onLocalMap = onLocalMap;
    this.onDestinationSelected = onDestinationSelected;
    this.yaw = 0.55;
    this.pitch = 0.45;
    this.zoom = 1;
    this.pan = { x: 0, y: 0 };
    this.selectedId = navigation.destinationId ?? navigation.currentSystemId;
    this.drag = null;
    this.projected = [];
    this.minimumZoom = nebulae.length ? 0.15 : 0.55;
    this.nebulae = nebulae.map((cloud) => {
      const source = document.createElement('canvas');
      source.width = cloud.size;
      source.height = cloud.size;
      const context = source.getContext('2d');
      const image = context.createImageData(cloud.size, cloud.size);
      image.data.set(cloud.pixels);
      context.putImageData(image, 0, 0);
      return { source, cornersLy: cloud.cornersLy };
    });
    this.root = document.createElement('section');
    this.root.className = 'navigation-map';
    this.root.setAttribute(
      'aria-label',
      'Interactive three-dimensional sector map',
    );
    this.root.innerHTML = `
      <header class="navigation-map__header">
        <div><h2>SECTOR CARTOGRAPHY</h2><p>${universe.systems.length} SYSTEMS / FLIGHT SIMULATION CONTINUES</p></div>
        <button type="button" data-action="local-map">LOCAL SYSTEM</button>
        <button type="button" data-action="close">CLOSE MAP [ESC]</button>
      </header>
      <canvas class="navigation-map__canvas" aria-label="Rotatable star system map"></canvas>
      <aside class="navigation-map__panel">
        <h3 data-role="selection"></h3>
        <p data-role="destination"></p>
        <p style="color: #8fffa0">○ SETTLED SYSTEM</p>
        ${nebulae.length ? '<p>NEBULAE / DISTANT VISUALS ONLY</p>' : ''}
        <label>CLASS FILTER
          <select data-filter="classification" multiple>
            <option value="O">O CLASS</option><option value="B">B CLASS</option>
            <option value="A">A CLASS</option><option value="F">F CLASS</option>
            <option value="G">G CLASS</option><option value="K">K CLASS</option>
            <option value="M">M CLASS</option><option value="REMNANT">REMNANTS</option>
          </select>
        </label>
        <label><input type="checkbox" data-filter="discovered"> DISCOVERED ONLY</label>
        <label><input type="checkbox" data-filter="range"> WITHIN JUMP RANGE</label>
        <label><input type="checkbox" data-filter="sphere" checked> RANGE SPHERE</label>
        <div class="navigation-map__buttons">
          ${nebulae.length ? '<button type="button" data-action="wide-view">WIDE VIEW / NEBULAE</button>' : ''}
          <button type="button" data-action="focus-current">FOCUS CURRENT [C]</button>
          <button type="button" data-action="focus-selected">FOCUS SELECTED [F]</button>
          <button type="button" data-action="select">SET DESTINATION [ENTER]</button>
          <button type="button" data-action="clear">CLEAR DESTINATION [X]</button>
        </div>
        <p class="navigation-map__help">DRAG ROTATE / SHIFT-DRAG PAN / WHEEL ZOOM<br>ARROWS ROTATE / SHIFT-ARROWS PAN / COMMA-PERIOD SELECT / STICKS PAN+ROTATE</p>
      </aside>
    `;
    this.canvas = this.root.querySelector('canvas');
    this.context = this.canvas.getContext('2d');
    this.selectionText = this.root.querySelector('[data-role="selection"]');
    this.destinationText = this.root.querySelector('[data-role="destination"]');
    this.canvas.addEventListener('pointerdown', (event) =>
      this.pointerDown(event),
    );
    this.canvas.addEventListener('pointermove', (event) =>
      this.pointerMove(event),
    );
    this.canvas.addEventListener('pointerup', (event) => this.pointerUp(event));
    this.canvas.addEventListener('pointercancel', () => (this.drag = null));
    this.canvas.addEventListener('wheel', (event) => this.wheel(event), {
      passive: false,
    });
    this.root.addEventListener('click', (event) => this.buttonClick(event));
    document.querySelector('#game').append(this.root);
    this.focusSystem(this.selectedId);
  }

  /** Applies map-context actions from the engine's fixed-step input manager. */
  fixedUpdate(delta, input) {
    const action = (name) => input.getAction(`map${name}`);
    this.yaw -= action('RotateX').value * delta * 1.8;
    this.pitch = clamp(
      this.pitch + action('RotateY').value * delta * 1.8,
      -1.35,
      1.35,
    );
    this.zoom = clamp(
      this.zoom * Math.exp(action('Zoom').value * delta * 1.5),
      this.minimumZoom,
      5,
    );
    this.pan.x += (action('PanX').value * delta * 180) / this.zoom;
    this.pan.y += (action('PanY').value * delta * 180) / this.zoom;
    if (action('Previous').pressed) this.stepSelection(-1);
    if (action('Next').pressed) this.stepSelection(1);
    if (action('Confirm').pressed) this.confirmSelection();
    if (action('Clear').pressed) this.navigation.clearDestination();
    if (action('Focus').pressed) this.focusSystem(this.selectedId);
    if (action('Current').pressed)
      this.focusSystem(this.navigation.currentSystemId);
    if (action('Close').pressed) this.onClose();
  }

  update() {
    const bounds = this.canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.draw(bounds.width, bounds.height);
    this.updateLabels();
  }

  draw(width, height) {
    const context = this.context;
    context.fillStyle = '#050a12';
    context.fillRect(0, 0, width, height);
    const center = { x: width / 2 + this.pan.x, y: height / 2 + this.pan.y };
    const scale =
      (Math.min(width, height) * 0.78 * this.zoom) /
      this.universe.config.sectorDiameterLy;
    this.drawNebulae(center, scale);
    this.projected = [];
    for (const system of this.filteredSystems()) {
      const point = projectPoint(
        system.positionLy,
        center,
        scale,
        this.yaw,
        this.pitch,
      );
      this.projected.push({ system, ...point });
    }
    context.strokeStyle = '#163448';
    context.lineWidth = 1;
    context.beginPath();
    context.ellipse(
      center.x,
      center.y,
      (scale * this.universe.config.sectorDiameterLy) / 2,
      (scale * this.universe.config.sectorDiameterLy) / 2,
      0,
      0,
      Math.PI * 2,
    );
    context.stroke();
    if (this.root.querySelector('[data-filter="sphere"]').checked)
      this.drawRangeSphere(center, scale);

    for (const entry of this.projected) {
      const { system, x, y, depth } = entry;
      const current = system.id === this.navigation.currentSystemId;
      const destination = system.id === this.navigation.destinationId;
      const selected = system.id === this.selectedId;
      const inRange = this.navigation.isWithinJumpRange(system.id);
      const color = current
        ? '#fff1aa'
        : destination
          ? '#ff8b67'
          : selected
            ? '#71f6dc'
            : inRange
              ? '#69c5df'
              : this.navigation.isDiscovered(system.id)
                ? '#c1eaa8'
                : stellarColor(system);
      context.globalAlpha = 0.55 + depth * 0.25;
      context.fillStyle = color;
      context.beginPath();
      context.arc(
        x,
        y,
        current || selected || destination ? 4.5 : 2.2,
        0,
        Math.PI * 2,
      );
      context.fill();

      if (this.settledSystemIds.has(system.id)) {
        context.globalAlpha = 0.9;
        context.strokeStyle = '#8fffa0';
        context.lineWidth = 1;
        context.beginPath();

        // Leave room for the existing selection/destination ring.
        context.arc(
          x,
          y,
          current || selected || destination ? 10 : 5,
          0,
          Math.PI * 2,
        );

        context.stroke();
      }

      if (current || selected || destination) {
        context.globalAlpha = 1;
        context.strokeStyle = color;
        context.beginPath();
        context.arc(x, y, 7, 0, Math.PI * 2);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
    context.fillStyle = '#87a9bb';
    context.font = '10px Consolas, monospace';
    context.fillText('SECTOR X / Z', 18, height - 18);
  }

  drawRangeSphere(center, scale) {
    const current = this.universe.query.findByIdentifier(
      this.navigation.currentSystemId,
    );
    const position = projectPoint(
      current.positionLy,
      center,
      scale,
      this.yaw,
      this.pitch,
    );
    const radius = scale * this.universe.config.baselineJumpRangeLy;
    this.context.save();
    this.context.strokeStyle = 'rgba(105, 197, 223, 0.3)';
    this.context.setLineDash([4, 5]);
    this.context.beginPath();
    this.context.arc(position.x, position.y, radius, 0, Math.PI * 2);
    this.context.stroke();
    this.context.restore();
  }

  /** Applies the same map projection to the cloud's fixed sector-space plane. */
  drawNebulae(center, scale) {
    for (const cloud of this.nebulae) {
      const [origin, horizontal, vertical] = cloud.cornersLy.map((corner) =>
        projectPoint(corner, center, scale, this.yaw, this.pitch),
      );
      const context = this.context;
      context.save();
      context.imageSmoothingEnabled = false;
      context.transform(
        (horizontal.x - origin.x) / cloud.source.width,
        (horizontal.y - origin.y) / cloud.source.width,
        (vertical.x - origin.x) / cloud.source.height,
        (vertical.y - origin.y) / cloud.source.height,
        origin.x,
        origin.y,
      );
      context.drawImage(cloud.source, 0, 0);
      context.restore();
    }
  }

  showNebulae() {
    const radiusLy = this.nebulae.reduce(
      (radius, cloud) =>
        Math.max(
          radius,
          ...cloud.cornersLy.map((corner) => Math.hypot(...corner)),
        ),
      this.universe.config.sectorDiameterLy / 2,
    );
    this.zoom = clamp(
      this.universe.config.sectorDiameterLy / (radiusLy * 2),
      this.minimumZoom,
      1,
    );
    this.pan.x = 0;
    this.pan.y = 0;
  }

  filteredSystems() {
    const selectedClasses = new Set(
      Array.from(
        this.root.querySelector('[data-filter="classification"]')
          .selectedOptions,
        (option) => option.value,
      ),
    );
    const discoveredOnly = this.root.querySelector(
      '[data-filter="discovered"]',
    ).checked;
    const withinRange = this.root.querySelector(
      '[data-filter="range"]',
    ).checked;
    return this.universe.systems.filter((system) => {
      const classes = new Set(
        system.stars.map((star) => star.spectralClassification ?? 'REMNANT'),
      );
      if (
        selectedClasses.size &&
        ![...selectedClasses].some((value) => classes.has(value))
      )
        return false;
      if (discoveredOnly && !this.navigation.isDiscovered(system.id))
        return false;
      if (withinRange && !this.navigation.isWithinJumpRange(system.id))
        return false;
      return true;
    });
  }

  pointerDown(event) {
    this.drag = {
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      moved: false,
      pan: event.shiftKey || event.button === 1,
    };
    this.canvas.setPointerCapture(event.pointerId);
  }

  pointerMove(event) {
    if (!this.drag) return;
    const dx = event.clientX - this.drag.lastX;
    const dy = event.clientY - this.drag.lastY;
    this.drag.lastX = event.clientX;
    this.drag.lastY = event.clientY;
    if (
      Math.abs(event.clientX - this.drag.x) +
        Math.abs(event.clientY - this.drag.y) >
      4
    )
      this.drag.moved = true;
    if (this.drag.pan) {
      this.pan.x += dx;
      this.pan.y += dy;
    } else {
      this.yaw -= dx * 0.006;
      this.pitch = clamp(this.pitch + dy * 0.006, -1.35, 1.35);
    }
  }

  pointerUp(event) {
    if (!this.drag) return;
    if (!this.drag.moved) this.selectAt(event.clientX, event.clientY);
    this.drag = null;
  }

  selectAt(clientX, clientY) {
    const bounds = this.canvas.getBoundingClientRect();
    const x = clientX - bounds.left;
    const y = clientY - bounds.top;
    let nearest = null;
    let nearestDistance = 13;
    for (const entry of this.projected) {
      const distance = Math.hypot(entry.x - x, entry.y - y);
      if (distance < nearestDistance) {
        nearest = entry.system;
        nearestDistance = distance;
      }
    }
    if (nearest) {
      this.selectedId = nearest.id;
      this.confirmSelection();
    }
  }

  wheel(event) {
    event.preventDefault();
    this.zoom = clamp(
      this.zoom * (event.deltaY > 0 ? 0.88 : 1.14),
      this.minimumZoom,
      5,
    );
  }

  buttonClick(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    switch (button.dataset.action) {
      case 'wide-view':
        this.showNebulae();
        break;
      case 'local-map':
        this.onLocalMap?.();
        break;
      case 'close':
        this.onClose();
        break;
      case 'focus-current':
        this.focusSystem(this.navigation.currentSystemId);
        break;
      case 'focus-selected':
        this.focusSystem(this.selectedId);
        break;
      case 'select':
        this.confirmSelection();
        break;
      case 'clear':
        this.navigation.clearDestination();
        break;
      default:
        break;
    }
  }

  focusSystem(systemId) {
    const system = this.universe.query.findByIdentifier(systemId);
    if (!system) return;
    const point = rotatePoint(system.positionLy, this.yaw, this.pitch);
    this.pan.x =
      (-point[0] *
        (Math.min(window.innerWidth, window.innerHeight) * 0.78 * this.zoom)) /
      this.universe.config.sectorDiameterLy;
    this.pan.y =
      (point[1] *
        (Math.min(window.innerWidth, window.innerHeight) * 0.78 * this.zoom)) /
      this.universe.config.sectorDiameterLy;
    this.selectedId = systemId;
  }

  stepSelection(direction) {
    const systems = this.filteredSystems();
    if (!systems.length) return;
    const index = systems.findIndex((system) => system.id === this.selectedId);
    this.selectedId =
      systems[(index + direction + systems.length) % systems.length].id;
  }

  confirmSelection() {
    if (!this.selectedId) return;
    const destination = this.navigation.setDestination(this.selectedId);
    if (destination) this.onDestinationSelected(destination);
  }

  toggleFilter(name) {
    const filter = this.root.querySelector(`[data-filter="${name}"]`);
    if (filter && filter.type === 'checkbox') filter.checked = !filter.checked;
  }

  updateLabels() {
    const system = this.universe.query.findByIdentifier(this.selectedId);
    if (!system) return;
    const distance = this.navigation.distanceTo(system.id);
    const range = this.navigation.isWithinJumpRange(system.id)
      ? 'IN RANGE'
      : 'OUT OF RANGE';
    const classes = [
      ...new Set(
        system.stars.map((star) => star.spectralClassification ?? 'REMNANT'),
      ),
    ].join('/');
    this.selectionText.textContent = `${system.name}\n${classes} / ${system.starCount} STAR${system.starCount === 1 ? '' : 'S'} / ${distance.toFixed(2)} LY`;
    this.destinationText.textContent =
      system.id === this.navigation.currentSystemId
        ? 'CURRENT SYSTEM'
        : `${this.navigation.isDiscovered(system.id) ? 'DISCOVERED' : 'UNDISCOVERED'} / ${range}`;
    if (this.settledSystemIds.has(system.id)) {
      this.destinationText.textContent += ' / SETTLED';
    }
  }

  dispose() {
    for (const { source } of this.nebulae) {
      source.width = 0;
      source.height = 0;
    }
    this.root.remove();
  }
}

function rotatePoint(point, yaw, pitch) {
  const [x, y, z] = point;
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const horizontalX = x * cosYaw - z * sinYaw;
  const horizontalZ = x * sinYaw + z * cosYaw;
  return [
    horizontalX,
    y * Math.cos(pitch) - horizontalZ * Math.sin(pitch),
    y * Math.sin(pitch) + horizontalZ * Math.cos(pitch),
  ];
}

function projectPoint(point, center, scale, yaw, pitch) {
  const rotated = rotatePoint(point, yaw, pitch);
  return {
    x: center.x + rotated[0] * scale,
    y: center.y - rotated[1] * scale,
    depth: clamp((rotated[2] + 60) / 120, 0, 1),
  };
}

function stellarColor(system) {
  const color = system.stars[0]?.color ?? '#b9e8ff';
  return color;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
