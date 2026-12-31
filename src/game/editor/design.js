export const CATEGORIES = {
  ships: ['hull', 'cockpit', 'engine', 'wing', 'fin'],
  rocks: ['rock', 'shard'],
  flora: ['stem', 'branch', 'leaf', 'bulb'],
  stations: ['room', 'corridor', 'hangar'],
  cockpits: ['frame', 'panel', 'display', 'seat'],
};

export const FORMAT = '32x-space-asset';
export const VERSION = 1;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const PORTS = ['left', 'right'];
const MAX_PARTS = 256;

export function newId() {
  return crypto.randomUUID();
}

export function newDesign(category = 'ships') {
  if (!Object.hasOwn(CATEGORIES, category))
    throw new TypeError('Unknown category.');
  return {
    schema: FORMAT,
    version: VERSION,
    kind: 'design',
    id: newId(),
    name: 'Untitled',
    category,
    parts: [],
  };
}

export function newPart(type) {
  return {
    id: newId(),
    type,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    shape: { width: 2, height: 1, length: 2, taper: 1, angle: 0 },
    color: '#819ba4',
    attachment: null,
  };
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keys(value, expected, label) {
  if (
    !object(value) ||
    Object.keys(value).some((key) => !expected.includes(key)) ||
    expected.some((key) => !Object.hasOwn(value, key))
  ) {
    throw new TypeError(`${label} has missing or unexpected fields.`);
  }
}

function identifier(value, label) {
  if (typeof value !== 'string' || !ID.test(value))
    throw new TypeError(`Invalid ${label}.`);
}

function vector(value, label, min, max) {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    value.some(
      (n) => typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max,
    )
  ) {
    throw new TypeError(
      `Invalid ${label}; expected three finite values from ${min} to ${max}.`,
    );
  }
}

function checkPart(part, category) {
  keys(
    part,
    [
      'id',
      'type',
      'position',
      'rotation',
      'scale',
      'shape',
      'color',
      'attachment',
    ],
    'Part',
  );
  identifier(part.id, 'part ID');
  if (!CATEGORIES[category].includes(part.type))
    throw new TypeError(`Invalid part type for ${category}: ${part.type}.`);
  vector(part.position, 'position', -10000, 10000);
  vector(part.rotation, 'rotation', -3600, 3600);
  vector(part.scale, 'scale', 0.01, 100);
  keys(part.shape, ['width', 'height', 'length', 'taper', 'angle'], 'Shape');
  for (const key of ['width', 'height', 'length']) {
    if (
      !Number.isFinite(part.shape[key]) ||
      part.shape[key] < 0.01 ||
      part.shape[key] > 1000
    )
      throw new TypeError(`Invalid shape ${key}.`);
  }
  if (
    !Number.isFinite(part.shape.taper) ||
    part.shape.taper < 0.05 ||
    part.shape.taper > 4 ||
    !Number.isFinite(part.shape.angle) ||
    Math.abs(part.shape.angle) > 85
  )
    throw new TypeError('Invalid taper or angle.');
  if (typeof part.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(part.color))
    throw new TypeError('Invalid part color.');
  if (part.attachment !== null) {
    keys(part.attachment, ['parentId', 'parentPort', 'port'], 'Attachment');
    identifier(part.attachment.parentId, 'attachment parent ID');
    if (
      !PORTS.includes(part.attachment.parentPort) ||
      !PORTS.includes(part.attachment.port)
    )
      throw new TypeError('Invalid attachment port.');
  }
}

/** Reject unsupported versions and all data outside the documented format. */
export function validateDocument(document) {
  keys(
    document,
    ['schema', 'version', 'kind', 'id', 'name', 'category', 'parts'],
    'Document',
  );
  if (
    document.schema !== FORMAT ||
    document.version !== VERSION ||
    !['design', 'part'].includes(document.kind)
  )
    throw new TypeError('Unsupported asset format, version or kind.');
  identifier(document.id, 'document ID');
  if (
    typeof document.name !== 'string' ||
    !document.name.trim() ||
    document.name.length > 100
  )
    throw new TypeError('Name must contain 1–100 characters.');
  if (!Object.hasOwn(CATEGORIES, document.category))
    throw new TypeError('Unknown asset category.');
  if (
    !Array.isArray(document.parts) ||
    document.parts.length > MAX_PARTS ||
    (document.kind === 'part' && document.parts.length !== 1)
  )
    throw new TypeError('Invalid part count (maximum 256).');
  const ids = new Set();
  for (const part of document.parts) {
    checkPart(part, document.category);
    if (ids.has(part.id)) throw new TypeError(`Duplicate part ID: ${part.id}.`);
    ids.add(part.id);
  }
  const usedPorts = new Set();
  for (const part of document.parts) {
    if (!part.attachment) continue;
    const { parentId, parentPort, port } = part.attachment;
    if (!ids.has(parentId) || parentId === part.id)
      throw new TypeError(`Invalid attachment parent for ${part.id}.`);
    for (const key of [`${parentId}:${parentPort}`, `${part.id}:${port}`]) {
      if (usedPorts.has(key))
        throw new TypeError(`Attachment port already used: ${key}.`);
      usedPorts.add(key);
    }
    const visited = new Set([part.id]);
    let parent = part;
    while (parent.attachment) {
      if (visited.has(parent.attachment.parentId))
        throw new TypeError('Attachment cycle detected.');
      visited.add(parent.attachment.parentId);
      parent = document.parts.find(
        (candidate) => candidate.id === parent.attachment.parentId,
      );
      if (!parent) throw new TypeError('Attachment parent not found.');
    }
  }
  return document;
}

export function parseDocument(text) {
  let document;
  try {
    document = JSON.parse(text);
  } catch (error) {
    throw new TypeError(`Invalid JSON: ${error.message}`);
  }
  return validateDocument(document);
}

export function serializeDocument(document) {
  validateDocument(document);
  return JSON.stringify(document, null, 2);
}

export function partDocument(design, part) {
  const copy = structuredClone(part);
  copy.attachment = null;
  return validateDocument({
    ...newDesign(design.category),
    kind: 'part',
    name: `${design.name.slice(0, 95)} part`,
    parts: [copy],
  });
}

/** Advisory checks only; ports and links do not establish spatial fit. */
export function designWarnings(design) {
  const warnings = [];
  if (!design.parts.length) warnings.push('Design has no parts.');
  const roots = design.parts.filter((part) => !part.attachment);
  if (roots.length > 1)
    warnings.push(`${roots.length} disconnected attachment groups.`);
  if (design.category === 'ships') {
    for (const type of ['hull', 'cockpit', 'engine']) {
      if (!design.parts.some((part) => part.type === type))
        warnings.push(`Ship has no ${type}.`);
    }
  }
  if (design.category === 'stations' && design.parts.length) {
    const open =
      design.parts.length * 2 -
      design.parts.filter((part) => part.attachment).length * 2;
    if (open) warnings.push(`${open} unconnected station doorway(s).`);
  }
  return warnings;
}

export class DesignHistory {
  constructor(document) {
    this.current = structuredClone(validateDocument(document));
    this.past = [];
    this.future = [];
  }
  commit(document) {
    validateDocument(document);
    if (JSON.stringify(this.current) === JSON.stringify(document)) return;
    this.past.push(this.current);
    if (this.past.length > 100) this.past.shift();
    this.current = structuredClone(document);
    this.future = [];
  }
  undo() {
    if (this.past.length) {
      this.future.push(this.current);
      this.current = this.past.pop();
    }
    return structuredClone(this.current);
  }
  redo() {
    if (this.future.length) {
      this.past.push(this.current);
      this.current = this.future.pop();
    }
    return structuredClone(this.current);
  }
}
