import * as THREE from 'three';
import { calculateStarDirection } from './starTargetingSystem.js';

/** Presents navigation state without advancing simulation or generating content. */
export class NavigationHud {
  constructor({
    container,
    universe,
    navigation,
    coordinates,
    jumpRangeLy,
    getTravelStatus = () => null,
    getLocalTargets = () => [],
    onClearTarget = () => {},
  }) {
    if (!container || !universe || !navigation || !coordinates) {
      throw new TypeError('NavigationHud requires navigation display data.');
    }
    this.universe = universe;
    this.navigation = navigation;
    this.coordinates = coordinates;
    this.jumpRangeLy = jumpRangeLy;
    this.getTravelStatus = getTravelStatus;
    this.getLocalTargets = getLocalTargets;
    this.localMarkers = new Map();
    this.root = document.createElement('section');
    this.root.className = 'navigation-hud';
    this.root.innerHTML = `
      <div class="navigation-hud__reticle" aria-hidden="true"></div>
      <div class="navigation-hud__markers" aria-hidden="true">
        <span class="navigation-hud__marker navigation-hud__marker--candidate" data-marker="candidate"></span>
        <span class="navigation-hud__marker navigation-hud__marker--destination" data-marker="destination"></span>
      </div>
      <output class="navigation-hud__target" aria-live="polite" hidden></output>
      <section class="navigation-hud__speed" aria-label="Ship speed" hidden>
        <div class="navigation-hud__speed-value">
          <output class="navigation-hud__speed-number">--</output>
          <span class="navigation-hud__speed-unit">M/S</span>
        </div>
        <output class="navigation-hud__speed-reference"></output>
        <svg viewBox="0 0 600 56" aria-hidden="true">
          <path class="navigation-hud__speed-arc" d="M 8 12 Q 300 54 592 12"></path>
          <path class="navigation-hud__speed-ticks" d="M 8 12 v -8 M 154 27.75 v -8 M 300 33 v -8 M 446 27.75 v -8 M 592 12 v -8"></path>
          <path class="navigation-hud__throttle-pointer" d="M 0 3 L 9 21 L -9 21 Z"></path>
        </svg>
        <output class="navigation-hud__propulsion" hidden></output>
      </section>
      <output class="navigation-hud__warning" aria-live="assertive" hidden></output>
      <div class="navigation-hud__rail" tabindex="0" aria-label="Flight information">
        <output class="navigation-hud__travel" aria-live="polite"></output>
        <output class="navigation-hud__readout" aria-live="polite"></output>
        <output class="navigation-hud__scale" aria-live="polite"></output>
        <output class="navigation-hud__device"></output>
        <output class="navigation-hud__hint">LEFT CLICK TARGET / C CRUISE / ENTER CONFIRM STAR / J JUMP / K CANCEL / M SECTOR MAP / X OR R3 CLEAR TARGET</output>
        <button type="button" class="navigation-hud__clear">CLEAR TARGET [X / R3]</button>
        <details class="navigation-hud__controls">
          <summary>CONTROLS / HELP</summary>
          <div class="navigation-hud__controls-content">
            <p class="navigation-hud__keyboard-help">
              KEYBOARD / MOUSE<br>
              W/S THRUST / BRAKE · A/D + SPACE/CTRL STRAFE · Q/E ROLL<br>
              SHIFT BOOST · MOUSE STEER · LEFT ALT RELEASE / RIGHT ALT LOOK · V CAMERA<br>
              LEFT CLICK TARGET / CLEAR · C CRUISE · ENTER STAR · J JUMP · K CANCEL · M MAP · X CLEAR<br>
              L LAND · E INTERACT / BOARD · T TAKE OFF · ESC RELEASE
            </p>
            <p class="navigation-hud__gamepad-help">
              GAMEPAD<br>
              AXES 0/1 STEER · BUTTONS 7/6 THRUST/BRAKE · 4/5 ROLL · 1 BOOST<br>
              8 CRUISE · 9 JUMP · 10 CANCEL · 11 CLEAR · 0 CONFIRM · 3 MAP<br>
              13 LAND · 2 INTERACT / BOARD · 12 TAKE OFF
            </p>
          </div>
        </details>
        <details class="navigation-hud__diagnostics">
          <summary>DIAGNOSTICS</summary>
          <output class="navigation-hud__debug" aria-live="polite"></output>
        </details>
      </div>
    `;
    this.readout = this.root.querySelector('.navigation-hud__readout');
    this.device = this.root.querySelector('.navigation-hud__device');
    this.travelReadout = this.root.querySelector('.navigation-hud__travel');
    this.targetReadout = this.root.querySelector('.navigation-hud__target');
    this.speedPanel = this.root.querySelector('.navigation-hud__speed');
    this.speedNumber = this.root.querySelector('.navigation-hud__speed-number');
    this.speedUnit = this.root.querySelector('.navigation-hud__speed-unit');
    this.speedReference = this.root.querySelector(
      '.navigation-hud__speed-reference',
    );
    this.throttlePointer = this.root.querySelector(
      '.navigation-hud__throttle-pointer',
    );
    this.propulsionReadout = this.root.querySelector(
      '.navigation-hud__propulsion',
    );
    this.warningReadout = this.root.querySelector('.navigation-hud__warning');
    this.hint = this.root.querySelector('.navigation-hud__hint');
    this.controls = this.root.querySelector('.navigation-hud__controls');
    this.controlsSummary = this.controls.querySelector('summary');
    this.debugReadout = this.root.querySelector('.navigation-hud__debug');
    this.scaleReadout = this.root.querySelector('.navigation-hud__scale');
    this.candidateMarker = this.root.querySelector('[data-marker="candidate"]');
    this.destinationMarker = this.root.querySelector(
      '[data-marker="destination"]',
    );
    this.root
      .querySelector('.navigation-hud__clear')
      .addEventListener('click', (event) => {
        onClearTarget();
        if (event.detail > 0) event.currentTarget.blur();
      });
    container.append(this.root);
  }

  update(activeDevice, camera, targeting, shipRotation) {
    const destination = this.navigation.destination;
    const candidate = this.navigation.candidate;
    const target = candidate ?? destination;
    const distance = target ? this.navigation.distanceTo(target.id) : null;
    const stars = target?.stars ?? [];
    const classification = stars.length
      ? [
          ...new Set(
            stars.map(
              (star) => star.spectralClassification ?? star.evolutionaryState,
            ),
          ),
        ].join('/')
      : '--';
    const discovered =
      target && this.navigation.isDiscovered(target.id)
        ? 'DISCOVERED'
        : 'UNDISCOVERED';
    const range =
      target && this.navigation.isWithinJumpRange(target.id, this.jumpRangeLy)
        ? 'IN JUMP RANGE'
        : 'OUTSIDE JUMP RANGE';
    const candidateAngle = candidate
      ? `${THREE.MathUtils.radToDeg(
          targeting.getAngle(candidate.id, shipRotation),
        ).toFixed(1)} DEG`
      : 'ALIGN RETICLE TO NAVIGABLE STAR';
    const destinationReadout =
      destination && destination.id !== candidate?.id
        ? `\nDESTINATION ${destination.name} / ${this.navigation.distanceTo(destination.id).toFixed(2)} LY / ${this.navigation.isWithinJumpRange(destination.id, this.jumpRangeLy) ? 'IN RANGE' : 'OUT OF RANGE'}`
        : '';
    const travel = this.getTravelStatus();
    const thirdPerson =
      this.root?.classList.contains('navigation-hud--third-person') ?? false;
    setTextContent(
      this.readout,
      thirdPerson
        ? [
            `SYSTEM ${this.navigation.currentSystem.name}`,
            target
              ? `${classification} / ${stars.length} STAR${stars.length === 1 ? '' : 'S'}`
              : 'NO STAR TARGET',
            target
              ? `${discovered} / ${range}`
              : `JUMP RANGE ${this.jumpRangeLy.toFixed(1)} LY`,
          ].join('\n')
        : target
          ? `${candidate ? 'CANDIDATE' : 'DESTINATION'} ${target.name} / ${distance.toFixed(2)} LY\n${classification} / ${stars.length} STAR${stars.length === 1 ? '' : 'S'}\n${discovered} / ${range}\n${candidate ? `ALIGNMENT ${candidateAngle}` : 'NO CANDIDATE'}${destinationReadout}`
          : 'NO DESTINATION SELECTED\nAIM AT A STAR TO INSPECT',
    );
    setTextContent(this.device, `INPUT ${activeDevice.toUpperCase()}`);
    this.controls?.classList.toggle('is-gamepad', activeDevice === 'gamepad');
    setHidden(this.speedPanel, !thirdPerson);
    setHidden(this.targetReadout, !thirdPerson);
    setHidden(this.propulsionReadout, !thirdPerson);
    setHidden(this.warningReadout, !thirdPerson || !travel?.warning);
    if (thirdPerson) {
      setTextContent(
        this.controlsSummary,
        `CONTROLS / ${activeDevice.toUpperCase()}`,
      );
      const localTarget = travel?.localDestination;
      const selectedLabel = localTarget
        ? `LOCAL ${localTarget.kind ?? 'TARGET'} ${localTarget.name ?? travel.destinationName ?? 'UNKNOWN'} / ${Number.isFinite(travel.distanceMetres) ? formatDistance(travel.distanceMetres) : '--'}`
        : target
          ? `${candidate ? 'CANDIDATE' : 'DESTINATION'} ${target.name} / ${distance.toFixed(2)} LY`
          : 'NO TARGET SELECTED';
      setTextContent(this.targetReadout, selectedLabel);
      setTextContent(
        this.speedNumber,
        Number.isFinite(travel?.velocity)
          ? formatNumber(travel.velocity)
          : '--',
      );
      setTextContent(this.speedUnit, travel?.velocityUnit ?? 'M/S');
      setTextContent(this.speedReference, travel?.velocityReference ?? '');
      setThrottlePointer(this.throttlePointer, travel?.throttle ?? 0);
      setTextContent(
        this.propulsionReadout,
        `${travel?.state?.toUpperCase() ?? 'CONVENTIONAL FLIGHT'} / THROTTLE ${Math.round((travel?.throttle ?? 0) * 100)}%`,
      );
      setTextContent(
        this.warningReadout,
        travel?.warning ? `WARNING / ${travel.warning}` : '',
      );
      setTextContent(
        this.hint,
        activeDevice === 'gamepad'
          ? 'LEFT STICK STEER · RT/LT THRUST/BRAKE · SELECT CRUISE · START JUMP · CONTROLS +'
          : 'MOUSE STEER · CLICK TARGET · W/S THRUST/BRAKE · C CRUISE · V CAMERA · CONTROLS +',
      );
    }
    this.updateTravelReadout(travel, thirdPerson);
    const cruising = travel?.state?.startsWith('Cruise') ?? false;
    this.positionMarker(
      this.candidateMarker,
      cruising ? candidate : null,
      camera,
    );
    this.positionMarker(
      this.destinationMarker,
      cruising || !travel?.localDestination ? destination : null,
      camera,
    );
    this.updateLocalMarkers(camera, travel);
  }

  updateLocalMarkers(camera, travel = this.getTravelStatus()) {
    const targets = this.getLocalTargets(camera);
    const destinationId = travel?.localDestination?.id ?? null;
    const cruising = travel?.state?.startsWith('Cruise') ?? false;
    const ids = new Set(targets.map((target) => target.id));
    for (const [id, marker] of this.localMarkers) {
      if (ids.has(id)) continue;
      marker.remove();
      this.localMarkers.delete(id);
    }
    for (const target of targets) {
      let marker = this.localMarkers.get(target.id);
      if (!marker) {
        marker = document.createElement('span');
        marker.className = 'navigation-hud__local-marker';
        marker.dataset.bodyId = target.id;
        this.root.querySelector('.navigation-hud__markers').append(marker);
        this.localMarkers.set(target.id, marker);
      }
      const isDestination = target.id === destinationId;

      marker.textContent =
        `${isDestination ? 'TARGET / ' : ''}` +
        `${target.kind} ${target.name} / ` +
        formatDistance(target.distanceMetres);
      const projection = projectNavigationMarker(
        target.direction,
        camera,
        this.root.clientWidth,
        this.root.clientHeight,
      );
      marker.hidden =
        (!cruising && !isDestination) ||
        (!projection.onScreen && !target.primary && !isDestination);
      marker.style.left = `${projection.x}px`;
      marker.style.top = `${projection.y}px`;
      marker.classList.toggle('is-offscreen', !projection.onScreen);
      marker.classList.toggle('is-primary', target.primary);
      marker.classList.toggle('is-cruise-destination', isDestination);
      marker.classList.toggle(
        'is-right',
        projection.x > this.root.clientWidth / 2,
      );
      marker.classList.toggle(
        'is-low',
        projection.y > this.root.clientHeight / 2,
      );
    }
  }

  updateTravelReadout(travel = this.getTravelStatus(), compact = false) {
    if (!travel) {
      setHidden(this.travelReadout, true);
      return;
    }
    setHidden(this.travelReadout, false);
    const speed = Number.isFinite(travel.velocity)
      ? `${formatNumber(travel.velocity)} ${travel.velocityUnit ?? 'M/S'}`
      : '--';
    const destination = travel.destinationName ?? 'NONE';
    const distance = Number.isFinite(travel.distanceMetres)
      ? formatDistance(travel.distanceMetres)
      : Number.isFinite(travel.destinationDistanceLy)
        ? `${travel.destinationDistanceLy.toFixed(2)} LY`
        : '--';
    const eta = Number.isFinite(travel.etaSeconds)
      ? formatDuration(travel.etaSeconds)
      : '--';
    const lines = compact
      ? [
          `DESTINATION ${destination} / ${distance}`,
          `ARRIVAL ${eta} / ${Math.round((travel.progress ?? 0) * 100)}%`,
          `JUMP RANGE ${Number.isFinite(travel.jumpRangeLy) ? travel.jumpRangeLy.toFixed(1) : '--'} LY`,
        ]
      : [
          `SYSTEM ${travel.currentSystemName ?? this.navigation.currentSystem.name}`,
          `PROPULSION ${travel.state?.toUpperCase() ?? 'UNKNOWN'}`,
          `THROTTLE ${Math.round((travel.throttle ?? 0) * 100)}%`,
          `VELOCITY ${speed}${travel.velocityReference ? ` / ${travel.velocityReference}` : ''}`,
          `DESTINATION ${destination} / ${distance}`,
          `ARRIVAL ${eta} / PROGRESS ${Math.round((travel.progress ?? 0) * 100)}%`,
          `JUMP RANGE ${Number.isFinite(travel.jumpRangeLy) ? travel.jumpRangeLy.toFixed(1) : '--'} LY`,
        ];
    if (Number.isFinite(travel.cruiseSpeed)) {
      lines.push(
        `CRUISE ${formatNumber(travel.cruiseSpeed)} M/S / INFLUENCE ${travel.cruiseInfluenceName ?? 'NONE'}`,
      );
    }
    if (travel.cruiseLockName) {
      lines.push(`CRUISE LOCK ${travel.cruiseLockName}`);
    }
    if (travel.localDestination) {
      lines.push(
        `LOCAL ${travel.localDestination.name} / ${formatDistance(travel.distanceMetres)}`,
      );
    }
    if (travel.cooldownRemaining > 0) {
      lines.push(`COOLDOWN ${travel.cooldownRemaining.toFixed(1)} S`);
    }
    if (travel.warning && !compact) lines.push(`WARNING ${travel.warning}`);
    setTextContent(this.travelReadout, lines.join('\n'));
    setTextContent(
      this.debugReadout,
      [
        `SYSTEM ${travel.currentSystemName ?? this.navigation.currentSystem.name}`,
        `POSITION ${travel.authoritativePosition ?? '--'}`,
        `ACTIVE ENVIRONMENTS ${travel.activeEnvironments ?? '--'}`,
        `RESOURCES ${travel.resourceUsage ?? '--'} / FPS ${travel.fps ?? '--'}`,
      ].join('\n'),
    );
    const scale = travel.scaleDiagnostic;
    setTextContent(
      this.scaleReadout,
      scale
        ? [
            `SHIP ${scale.shipLengthMetres}M L / ${scale.shipWidthMetres}M W / ${scale.shipHeightMetres}M H`,
            `BODY RADIUS ${Number.isFinite(scale.bodyRadiusKm) ? `${formatNumber(scale.bodyRadiusKm)} KM` : '--'}`,
            `CENTER DISTANCE ${Number.isFinite(scale.distanceToCenterMetres) ? formatDistance(scale.distanceToCenterMetres) : '--'}`,
            `SURFACE ALTITUDE ${Number.isFinite(scale.altitudeMetres) ? formatDistance(scale.altitudeMetres) : '--'}`,
            `ANGULAR DIAMETER ${Number.isFinite(scale.angularDiameterDegrees) ? formatAngularDiameter(scale.angularDiameterDegrees) : '--'}`,
            `RENDER FRAME ${scale.referenceFrame ?? '--'}`,
          ].join('\n')
        : '',
    );
  }

  positionMarker(marker, system, camera) {
    if (!system) {
      marker.hidden = true;
      return;
    }
    const direction = calculateStarDirection(
      this.coordinates,
      this.universe,
      this.navigation.currentSystemId,
      system.id,
    );
    const projection = projectNavigationMarker(
      direction,
      camera,
      this.root.clientWidth,
      this.root.clientHeight,
    );
    marker.hidden = false;
    marker.style.left = `${projection.x}px`;
    marker.style.top = `${projection.y}px`;
    marker.classList.toggle('is-offscreen', !projection.onScreen);
    marker.style.setProperty('--marker-angle', `${projection.angle}rad`);
  }

  dispose() {
    this.root.remove();
  }
}

function setTextContent(element, text) {
  if (element && element.textContent !== text) element.textContent = text;
}

/** Places the arrow on the gauge's quadratic arc, M 8 12 Q 300 54 592 12. */
function setThrottlePointer(element, throttle) {
  const t = THREE.MathUtils.clamp(throttle, 0, 1);
  const x = 8 + 584 * t;
  const y = 12 + 84 * t * (1 - t);
  const angle = THREE.MathUtils.radToDeg(Math.atan((84 * (1 - 2 * t)) / 584));
  const transform = `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${angle.toFixed(1)})`;
  if (element && element.getAttribute('transform') !== transform) {
    element.setAttribute('transform', transform);
  }
}

function setHidden(element, hidden) {
  if (element && element.hidden !== hidden) element.hidden = hidden;
}

function formatDistance(metres) {
  const absolute = Math.abs(metres);
  if (absolute >= 9.4607304725808e15) {
    return `${(metres / 9.4607304725808e15).toFixed(2)} LY`;
  }
  if (absolute >= 149_597_870_700) {
    return `${(metres / 149_597_870_700).toFixed(2)} AU`;
  }
  if (absolute >= 1_000_000) {
    return `${(metres / 1_000).toFixed(0)} KM`;
  }
  if (absolute >= 1_000) {
    return `${(metres / 1_000).toFixed(1)} KM`;
  }
  return `${metres.toFixed(0)} M`;
}

function formatNumber(value) {
  return value >= 1_000_000 ? value.toExponential(2) : value.toFixed(1);
}

function formatDuration(seconds) {
  if (seconds < 60) return `${seconds.toFixed(1)} S`;
  if (seconds < 3_600) return `${(seconds / 60).toFixed(1)} MIN`;
  return `${(seconds / 3_600).toFixed(1)} HR`;
}

function formatAngularDiameter(degrees) {
  if (degrees >= 1) return `${degrees.toFixed(2)} DEG`;
  const arcseconds = degrees * 3_600;
  return arcseconds >= 1
    ? `${arcseconds.toFixed(1)} ARCSEC`
    : `${(arcseconds * 1_000).toFixed(1)} MAS`;
}

/** Projects the same world direction into the active viewport and camera FOV. */
export function projectNavigationMarker(
  direction,
  camera,
  width,
  height,
  { horizontalPadding = 26, verticalPadding = 80 } = {},
) {
  if (
    !direction?.isVector3 ||
    !camera?.isCamera ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    throw new TypeError(
      'Navigation marker projection requires a camera and viewport.',
    );
  }
  camera.updateMatrixWorld(true);
  const cameraRotation = camera.getWorldQuaternion(new THREE.Quaternion());
  const cameraDirection = direction
    .clone()
    .applyQuaternion(cameraRotation.invert());
  const projected = camera
    .getWorldPosition(new THREE.Vector3())
    .add(direction.clone().multiplyScalar(100))
    .project(camera);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const onScreen =
    cameraDirection.z < 0 &&
    projected.z >= -1 &&
    projected.z <= 1 &&
    Math.abs(projected.x) < 0.92 &&
    Math.abs(projected.y) < 0.92;
  let x;
  let y;
  if (onScreen) {
    x = (projected.x + 1) * halfWidth;
    y = (1 - projected.y) * halfHeight;
  } else {
    const behind = cameraDirection.z >= 0;
    const depth = Math.max(0.001, Math.abs(cameraDirection.z));
    let directionX =
      ((behind ? -1 : 1) *
        cameraDirection.x *
        camera.projectionMatrix.elements[0]) /
      depth;
    let directionY =
      ((behind ? 1 : -1) *
        cameraDirection.y *
        camera.projectionMatrix.elements[5]) /
      depth;
    if (Math.hypot(directionX, directionY) < 0.001) directionY = -1;
    const edgeScale = Math.min(
      Math.max(1, halfWidth - horizontalPadding) /
        Math.max(Math.abs(directionX), 0.001),
      Math.max(1, halfHeight - verticalPadding) /
        Math.max(Math.abs(directionY), 0.001),
    );
    x = halfWidth + directionX * edgeScale;
    y = halfHeight + directionY * edgeScale;
  }
  return {
    x,
    y,
    onScreen,
    angle: Math.atan2(y - halfHeight, x - halfWidth),
  };
}
