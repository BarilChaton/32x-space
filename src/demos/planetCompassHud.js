import * as THREE from 'three';

const RAD_TO_DEG = 180 / Math.PI;
const HALF_SPAN = 90;

/**
 * Returns local compass directions in world space.
 */
export function planetaryCompassBasis(
  bodyPosition,
  bodyRotation,
  playerPosition,
) {
  const up = playerPosition
    .clone()
    .sub(bodyPosition);

  if (up.lengthSq() < 1e-12) return null;

  up.normalize();

  const north = new THREE.Vector3(0, 1, 0)
    .applyQuaternion(bodyRotation);

  north.addScaledVector(
    up,
    -north.dot(up),
  );

  // At a pole, use a stable fallback direction.
  if (north.lengthSq() < 1e-10) {
    north
      .set(0, 0, -1)
      .applyQuaternion(bodyRotation);

    north.addScaledVector(
      up,
      -north.dot(up),
    );
  }

  if (north.lengthSq() < 1e-10) return null;

  north.normalize();

  const east = north
    .clone()
    .cross(up)
    .normalize();

  return {
    up,
    north,
    east,
  };
}

/**
 * Horizontal bearing, clockwise from planetary north.
 * Returns null if the direction is vertical.
 */
export function compassBearing(direction, basis) {
  const horizontal = direction
    .clone()
    .addScaledVector(
      basis.up,
      -direction.dot(basis.up),
    );

  if (horizontal.lengthSq() < 1e-12) {
    return null;
  }

  return (
    (
      Math.atan2(
        horizontal.dot(basis.east),
        horizontal.dot(basis.north),
      ) *
      RAD_TO_DEG +
      360
    ) % 360
  );
}

export function relativeCompassAngle(bearing, heading) {
  return ((bearing - heading + 540) % 360) - 180;
}

/**
 * Planet-surface compass.
 *
 * Markers use IDs so additional targets can be added later.
 */
export class PlanetCompassHud {
  constructor(container = document.body) {
    this.root = document.createElement('section');

    this.root.setAttribute(
      'aria-label',
      'Planetary compass',
    );

    this.root.style.cssText = `
      position: fixed;
      top: 14px;
      left: 50%;
      transform: translateX(-50%);
      width: min(440px, 70vw);
      height: 70px;
      z-index: 19;
      pointer-events: none;
      color: #d7f4f4;
      font: 12px monospace;
      text-shadow: 0 1px 3px #001016;
    `;

    this.root.hidden = true;

    this.rail = document.createElement('div');

    this.rail.style.cssText = `
      position: absolute;
      top: 31px;
      left: 0;
      right: 0;
      height: 2px;
      background: rgba(195, 241, 232, 0.8);
    `;

    this.ticks = document.createElement('div');

    this.ticks.style.cssText = `
      position: absolute;
      inset: 0;
    `;

    this.markerLayer = document.createElement('div');

    this.markerLayer.style.cssText = `
      position: absolute;
      inset: 0;
    `;

    this.root.append(
      this.rail,
      this.ticks,
      this.markerLayer,
    );

    container.append(this.root);

    this.tickElements = [];

    for (let i = 0; i < 13; i += 1) {
      const tick = document.createElement('div');

      tick.style.cssText = `
        position: absolute;
        top: 26px;
        transform: translateX(-50%);
        text-align: center;
        white-space: nowrap;
      `;

      this.ticks.append(tick);
      this.tickElements.push(tick);
    }

    this.markerElements = new Map();
    this.heading = 0;
  }

  update({
    visible,
    camera,
    playerPosition,
    body,
    markers = [],
  }) {
    this.root.hidden = !visible;

    if (!visible) return;

    if (
      !camera ||
      !playerPosition ||
      !body?.position ||
      !body?.rotation
    ) {
      this.root.hidden = true;
      return;
    }

    const basis = planetaryCompassBasis(
      body.position,
      body.rotation,
      playerPosition,
    );

    if (!basis) {
      this.root.hidden = true;
      return;
    }

    camera.updateWorldMatrix(true, false);

    const forward = camera.getWorldDirection(
      new THREE.Vector3(),
    );

    this.heading =
      compassBearing(forward, basis) ??
      this.heading;

    const start =
      Math.ceil(
        (this.heading - HALF_SPAN) / 15,
      ) * 15;

    const cardinals = {
      0: 'N',
      90: 'E',
      180: 'S',
      270: 'W',
    };

    for (
      let i = 0;
      i < this.tickElements.length;
      i += 1
    ) {
      const absolute = start + i * 15;
      const relative = absolute - this.heading;
      const tick = this.tickElements[i];

      tick.hidden =
        relative < -HALF_SPAN ||
        relative > HALF_SPAN;

      if (tick.hidden) continue;

      tick.style.left =
        `${((relative + HALF_SPAN) /
          (HALF_SPAN * 2)) *
        100
        }%`;

      const angle = ((absolute % 360) + 360) % 360;

      tick.textContent = cardinals[angle]
        ? `│\n${cardinals[angle]}`
        : '│';

      tick.style.whiteSpace = 'pre';
    }

    const seen = new Set();

    for (const marker of markers) {
      if (
        !marker?.id ||
        !marker.position?.isVector3 ||
        seen.has(marker.id)
      ) {
        continue;
      }

      seen.add(marker.id);

      let node = this.markerElements.get(marker.id);

      if (!node) {
        node = document.createElement('div');

        node.style.cssText = `
          position: absolute;
          top: 0;
          transform: translateX(-50%);
          text-align: center;
          white-space: nowrap;
          color: #8ef4de;
          font-weight: bold;
        `;

        this.markerLayer.append(node);

        this.markerElements.set(
          marker.id,
          node,
        );
      }

      const direction = marker.position
        .clone()
        .sub(playerPosition);

      const bearing = compassBearing(
        direction,
        basis,
      );

      const relative =
        bearing === null
          ? 0
          : relativeCompassAngle(
            bearing,
            this.heading,
          );

      const displayed = Math.max(
        -HALF_SPAN + 5,
        Math.min(
          HALF_SPAN - 5,
          relative,
        ),
      );

      node.style.left =
        `${((displayed + HALF_SPAN) /
          (HALF_SPAN * 2)) *
        100
        }%`;

      const arrow =
        relative < -HALF_SPAN
          ? '◀'
          : relative > HALF_SPAN
            ? '▶'
            : '▼';

      node.textContent =
        `${arrow} ${marker.label ?? marker.id} ` +
        `${Math.round(direction.length())} M`;
    }

    for (const [id, node] of this.markerElements) {
      if (!seen.has(id)) {
        node.remove();
        this.markerElements.delete(id);
      }
    }
  }

  dispose() {
    this.markerElements.clear();
    this.root.remove();
  }
}