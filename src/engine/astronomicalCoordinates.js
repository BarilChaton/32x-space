import * as THREE from 'three';

export const DISTANCE_UNITS = Object.freeze({
  METRES: 'metres',
  KILOMETRES: 'kilometres',
  ASTRONOMICAL_UNITS: 'astronomicalUnits',
  LIGHT_YEARS: 'lightYears',
});

export const METRES_PER_UNIT = Object.freeze({
  metres: 1,
  meters: 1,
  m: 1,
  kilometres: 1_000,
  kilometers: 1_000,
  km: 1_000,
  astronomicalUnits: 149_597_870_700,
  au: 149_597_870_700,
  lightYears: 9_460_730_472_580_800,
  ly: 9_460_730_472_580_800,
});

const STANDARD_FRAMES = Object.freeze([
  ['universe', null],
  ['sector', 'universe'],
  ['stellar', 'sector'],
  ['planetary', 'stellar'],
  ['local', 'planetary'],
  ['interior', 'local'],
]);

/** Converts a finite distance between supported units. */
export function convertDistance(value, fromUnit, toUnit) {
  if (!Number.isFinite(value)) {
    throw new TypeError('Distance values must be finite.');
  }
  return assertFiniteDistance(
    (value * unitScale(fromUnit)) / unitScale(toUnit),
  );
}

/** Converts a finite distance to metres. */
export function toMetres(value, unit = DISTANCE_UNITS.METRES) {
  if (!Number.isFinite(value)) {
    throw new TypeError('Distance values must be finite.');
  }
  return assertFiniteDistance(value * unitScale(unit));
}

/** Converts a finite metre distance to the requested unit. */
export function fromMetres(value, unit = DISTANCE_UNITS.METRES) {
  if (!Number.isFinite(value)) {
    throw new TypeError('Distance values must be finite.');
  }
  return assertFiniteDistance(value / unitScale(unit));
}

/**
 * Stores metre coordinates as integer segments plus a small local remainder.
 * The default one-million-metre segment keeps local offsets precise at AU/ly scales.
 */
export class SegmentedPosition {
  constructor(value = [0, 0, 0], { segmentSize = 1_000_000 } = {}) {
    if (!Number.isFinite(segmentSize) || segmentSize <= 0) {
      throw new RangeError('Coordinate segment size must be positive.');
    }
    this.segmentSize = segmentSize;
    this.cells = [0, 0, 0];
    this.offset = [0, 0, 0];
    const vector = readVector(value);
    for (let axis = 0; axis < 3; axis += 1) {
      this.setAxis(axis, vector[axis]);
    }
  }

  static from(value, unit = DISTANCE_UNITS.METRES, options) {
    const scale = unitScale(unit);
    const vector = readVector(value).map((component) => component * scale);
    return new SegmentedPosition(vector, options);
  }

  static fromJSON(value) {
    if (
      !value ||
      !Array.isArray(value.cells) ||
      !Array.isArray(value.offset) ||
      value.cells.length !== 3 ||
      value.offset.length !== 3
    ) {
      throw new TypeError(
        'Serialized positions require three cells and offsets.',
      );
    }
    const position = new SegmentedPosition([0, 0, 0], {
      segmentSize: value.segmentSize,
    });
    for (let axis = 0; axis < 3; axis += 1) {
      if (
        !Number.isSafeInteger(value.cells[axis]) ||
        !Number.isFinite(value.offset[axis])
      ) {
        throw new TypeError('Serialized positions must be finite.');
      }
      position.cells[axis] = value.cells[axis];
      position.offset[axis] = value.offset[axis];
      position.normalizeAxis(axis);
    }
    return position;
  }

  clone() {
    const position = new SegmentedPosition([0, 0, 0], {
      segmentSize: this.segmentSize,
    });
    position.cells = [...this.cells];
    position.offset = [...this.offset];
    return position;
  }

  copy(value) {
    this.assertCompatible(value);
    this.cells = [...value.cells];
    this.offset = [...value.offset];
    return this;
  }

  /** Adds a local metre displacement without flattening the absolute position. */
  addMeters(value) {
    if (value instanceof SegmentedPosition) return this.addPosition(value);
    const vector = readVector(value);
    for (let axis = 0; axis < 3; axis += 1) {
      this.addAxis(axis, vector[axis]);
    }
    return this;
  }

  /** Adds another segmented displacement while retaining its small remainder. */
  addPosition(value) {
    this.assertCompatible(value);
    for (let axis = 0; axis < 3; axis += 1) {
      const cell = this.cells[axis] + value.cells[axis];
      if (!Number.isSafeInteger(cell)) {
        throw new RangeError('Coordinate exceeds the segmented range.');
      }
      this.cells[axis] = cell;
      this.offset[axis] += value.offset[axis];
      this.normalizeAxis(axis);
    }
    return this;
  }

  /** Returns a precise local difference from another segmented position. */
  relativeTo(other) {
    this.assertCompatible(other);
    return new THREE.Vector3(
      (this.cells[0] - other.cells[0]) * this.segmentSize +
        this.offset[0] -
        other.offset[0],
      (this.cells[1] - other.cells[1]) * this.segmentSize +
        this.offset[1] -
        other.offset[1],
      (this.cells[2] - other.cells[2]) * this.segmentSize +
        this.offset[2] -
        other.offset[2],
    );
  }

  distanceTo(other) {
    return this.relativeTo(other).length();
  }

  /** Flattens to a Three.js vector; use only for local/render-space distances. */
  toVector3() {
    return new THREE.Vector3(
      this.cells[0] * this.segmentSize + this.offset[0],
      this.cells[1] * this.segmentSize + this.offset[1],
      this.cells[2] * this.segmentSize + this.offset[2],
    );
  }

  equals(other) {
    return (
      other instanceof SegmentedPosition &&
      this.segmentSize === other.segmentSize &&
      this.cells.every((cell, index) => cell === other.cells[index]) &&
      this.offset.every((component, index) => component === other.offset[index])
    );
  }

  toJSON() {
    return {
      segmentSize: this.segmentSize,
      cells: [...this.cells],
      offset: [...this.offset],
    };
  }

  setAxis(axis, value) {
    if (!Number.isFinite(value)) {
      throw new TypeError('Coordinate values must be finite.');
    }
    const cell = Math.trunc(value / this.segmentSize);
    if (!Number.isSafeInteger(cell)) {
      throw new RangeError('Coordinate exceeds the segmented range.');
    }
    this.cells[axis] = cell;
    this.offset[axis] = value - cell * this.segmentSize;
    this.normalizeAxis(axis);
  }

  addAxis(axis, value) {
    if (!Number.isFinite(value)) {
      throw new TypeError('Coordinate displacements must be finite.');
    }
    const cellDelta = Math.trunc(value / this.segmentSize);
    if (!Number.isSafeInteger(this.cells[axis] + cellDelta)) {
      throw new RangeError('Coordinate exceeds the segmented range.');
    }
    this.cells[axis] += cellDelta;
    this.offset[axis] += value - cellDelta * this.segmentSize;
    this.normalizeAxis(axis);
  }

  normalizeAxis(axis) {
    const carry = Math.floor(
      (this.offset[axis] + this.segmentSize / 2) / this.segmentSize,
    );
    const cell = this.cells[axis] + carry;
    if (!Number.isSafeInteger(cell)) {
      throw new RangeError('Coordinate exceeds the segmented range.');
    }
    this.cells[axis] = cell;
    this.offset[axis] -= carry * this.segmentSize;
  }

  assertCompatible(other) {
    if (
      !(other instanceof SegmentedPosition) ||
      other.segmentSize !== this.segmentSize
    ) {
      throw new TypeError('Positions must use the same segment size.');
    }
  }
}

/** Authoritative astronomical position and the frame its coordinates use. */
export class AstronomicalPositionComponent {
  constructor(position = new SegmentedPosition(), frameId = 'universe') {
    if (!(position instanceof SegmentedPosition)) {
      throw new TypeError('Astronomical positions must be segmented.');
    }
    if (typeof frameId !== 'string' || !frameId) {
      throw new TypeError('Astronomical position frames require an ID.');
    }
    this.position = position.clone();
    this.frameId = frameId;
  }
}

/** Resolves segmented positions through an explicit hierarchy of rigid frames. */
export class AstronomicalCoordinateSystem {
  constructor({ segmentSize = 1_000_000, standardFrames = true } = {}) {
    if (!Number.isFinite(segmentSize) || segmentSize <= 0) {
      throw new RangeError('Coordinate segment size must be positive.');
    }
    this.segmentSize = segmentSize;
    this.frames = new Map();
    if (standardFrames) {
      for (const [id, parent] of STANDARD_FRAMES) {
        this.registerFrame(id, { parent });
      }
    }
  }

  /** Adds a rigid frame whose position and rotation are relative to its parent. */
  registerFrame(
    id,
    {
      parent = null,
      position = [0, 0, 0],
      unit = DISTANCE_UNITS.METRES,
      rotation = new THREE.Quaternion(),
    } = {},
  ) {
    if (typeof id !== 'string' || !id || this.frames.has(id)) {
      throw new Error('Reference frame IDs must be unique nonempty strings.');
    }
    if (parent !== null && !this.frames.has(parent)) {
      throw new Error(`Unknown parent reference frame: ${parent}`);
    }
    if (!rotation?.isQuaternion || !rotation.toArray().every(Number.isFinite)) {
      throw new TypeError('Frame rotations must be finite quaternions.');
    }
    this.frames.set(id, {
      id,
      parent,
      position: SegmentedPosition.from(position, unit, {
        segmentSize: this.segmentSize,
      }),
      rotation: rotation.clone().normalize(),
    });
    return id;
  }

  /** Changes a frame's local pose without changing its hierarchy. */
  setFramePose(id, { position, unit = DISTANCE_UNITS.METRES, rotation } = {}) {
    const frame = this.requireFrame(id);
    if (position !== undefined) {
      frame.position = SegmentedPosition.from(position, unit, {
        segmentSize: this.segmentSize,
      });
    }
    if (rotation !== undefined) {
      if (
        !rotation?.isQuaternion ||
        !rotation.toArray().every(Number.isFinite)
      ) {
        throw new TypeError('Frame rotations must be finite quaternions.');
      }
      frame.rotation.copy(rotation).normalize();
    }
  }

  /** Converts a frame-local segmented position to authoritative universe space. */
  toUniverse(position, frameId) {
    this.assertPosition(position);
    const framePose = this.getUniversePose(frameId);
    return framePose.position.addPosition(
      rotateSegmentedPosition(position, framePose.rotation),
    );
  }

  /** Converts a universe position to segmented coordinates in the given frame. */
  fromUniverse(position, frameId) {
    this.assertPosition(position);
    const framePose = this.getUniversePose(frameId);
    const relative = subtractSegmentedPositions(position, framePose.position);
    return rotateSegmentedPosition(
      relative,
      framePose.rotation.clone().invert(),
    );
  }

  /** Converts a position between any two registered frames. */
  convert(position, fromFrame, toFrame) {
    return this.fromUniverse(this.toUniverse(position, fromFrame), toFrame);
  }

  /** Produces a camera-relative render position with optional independent scaling. */
  cameraRelativePosition(
    objectPosition,
    cameraPosition,
    { renderScale = 1, maxDistance = Infinity } = {},
  ) {
    this.assertPosition(objectPosition);
    this.assertPosition(cameraPosition);
    if (
      !Number.isFinite(renderScale) ||
      renderScale <= 0 ||
      !(
        maxDistance === Infinity ||
        (Number.isFinite(maxDistance) && maxDistance > 0)
      )
    ) {
      throw new RangeError(
        'Camera-relative render scale and range must be positive.',
      );
    }
    const relative = objectPosition.relativeTo(cameraPosition);
    relative.multiplyScalar(renderScale);
    if (relative.length() > maxDistance) relative.setLength(maxDistance);
    return relative;
  }

  getUniversePose(id) {
    const frame = this.requireFrame(id);
    if (frame.parent === null) {
      return {
        position: frame.position.clone(),
        rotation: frame.rotation.clone(),
      };
    }
    const parent = this.getUniversePose(frame.parent);
    parent.position.addPosition(
      rotateSegmentedPosition(frame.position, parent.rotation),
    );
    parent.rotation.multiply(frame.rotation).normalize();
    return parent;
  }

  requireFrame(id) {
    const frame = this.frames.get(id);
    if (!frame) throw new Error(`Unknown reference frame: ${id}`);
    return frame;
  }

  assertPosition(position) {
    if (
      !(position instanceof SegmentedPosition) ||
      position.segmentSize !== this.segmentSize
    ) {
      throw new TypeError('Position must use this system’s segment size.');
    }
  }
}

/** Updates one distant Three.js object without putting its absolute position in its transform. */
export class CameraRelativeRenderer {
  constructor(coordinates, { renderScale = 1, maxDistance = 10_000 } = {}) {
    if (!(coordinates instanceof AstronomicalCoordinateSystem)) {
      throw new TypeError('CameraRelativeRenderer requires coordinates.');
    }
    this.coordinates = coordinates;
    this.renderScale = renderScale;
    this.maxDistance = maxDistance;
  }

  update(object, objectPosition, cameraPosition) {
    if (!object?.isObject3D) {
      throw new TypeError(
        'Camera-relative rendering requires a Three.js object.',
      );
    }
    object.position.copy(
      this.coordinates.cameraRelativePosition(objectPosition, cameraPosition, {
        renderScale: this.renderScale,
        maxDistance: this.maxDistance,
      }),
    );
  }
}

function subtractSegmentedPositions(left, right) {
  left.assertCompatible(right);
  const result = left.clone();
  for (let axis = 0; axis < 3; axis += 1) {
    result.cells[axis] -= right.cells[axis];
    result.offset[axis] -= right.offset[axis];
    result.normalizeAxis(axis);
  }
  return result;
}

function rotateSegmentedPosition(position, rotation) {
  const matrix = new THREE.Matrix4().makeRotationFromQuaternion(rotation);
  const elements = matrix.elements;
  const result = new SegmentedPosition([0, 0, 0], {
    segmentSize: position.segmentSize,
  });
  for (let outputAxis = 0; outputAxis < 3; outputAxis += 1) {
    let high = 0;
    let low = 0;
    for (let inputAxis = 0; inputAxis < 3; inputAxis += 1) {
      const coefficient = elements[inputAxis * 4 + outputAxis];
      high += coefficient * position.cells[inputAxis] * position.segmentSize;
      low += coefficient * position.offset[inputAxis];
    }
    result.setAxis(outputAxis, high);
    result.addAxis(outputAxis, low);
  }
  return result;
}

function readVector(value) {
  const vector = Array.isArray(value)
    ? value
    : value?.isVector3
      ? value.toArray()
      : value && typeof value === 'object'
        ? [value.x, value.y, value.z]
        : null;
  if (!vector || vector.length !== 3 || !vector.every(Number.isFinite)) {
    throw new TypeError('Coordinates require three finite components.');
  }
  return vector;
}

function unitScale(unit) {
  const scale = Object.hasOwn(METRES_PER_UNIT, unit)
    ? METRES_PER_UNIT[unit]
    : undefined;
  if (!scale) throw new RangeError(`Unsupported distance unit: ${unit}`);
  return scale;
}

function assertFiniteDistance(value) {
  if (!Number.isFinite(value)) {
    throw new RangeError('Converted distance exceeds the numeric range.');
  }
  return value;
}
