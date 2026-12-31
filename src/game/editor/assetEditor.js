import * as THREE from 'three';
import {
  CATEGORIES,
  DesignHistory,
  designWarnings,
  newDesign,
  newId,
  newPart,
  partDocument,
  validateDocument,
  COCKPIT_DESIGN_VERSION,
  COCKPIT_DISPLAY_VERSION,
  PILOT_VIEWPOINT_ID,
} from './design.js';
import { AssetPreview } from './preview.js';
import { DISPLAY_PURPOSES, screenFacesAway } from '../ships/cockpitDisplays.js';
import {
  COCKPIT_LIMITS,
  inspectCockpitDesign,
} from '../ships/cockpitDesign.js';

/** Writes a preview mesh's transform back onto its part or the viewpoint. */
export function applyMeshTransform(design, mesh) {
  if (mesh.userData.multiSelection) {
    mesh.updateMatrix();
    for (const child of mesh.children) {
      child.updateMatrix();
      const position = new THREE.Vector3();
      const rotation = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      new THREE.Matrix4()
        .multiplyMatrices(mesh.matrix, child.matrix)
        .decompose(position, rotation, scale);
      const part = design.parts.find((p) => p.id === child.userData.partId);
      if (!part) throw new Error('Selected part no longer exists.');
      part.position = position.toArray();
      part.rotation = new THREE.Euler()
        .setFromQuaternion(rotation)
        .toArray()
        .slice(0, 3)
        .map(THREE.MathUtils.radToDeg);
      part.scale = scale.toArray();
    }
    return;
  }
  const isPilot = mesh.userData.partId === PILOT_VIEWPOINT_ID;
  const target = isPilot
    ? design.pilotViewpoint
    : design.parts.find((item) => item.id === mesh.userData.partId);
  target.position = mesh.position.toArray();
  target.rotation = [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z].map(
    (radians) => (radians * 180) / Math.PI,
  );
  if (!isPilot) target.scale = mesh.scale.toArray();
}

const presets = {
  hull: [3, 1, 6, '#819ba4'],
  cockpit: [2, 1, 2, '#398497'],
  engine: [1, 1.5, 1, '#4d6971'],
  wing: [4, 0.2, 2, '#819ba4'],
  fin: [1, 2, 1, '#819ba4'],
  rock: [2, 2, 2, '#857f73'],
  shard: [1, 3, 1, '#918c7e'],
  stem: [0.5, 3, 0.5, '#567b51'],
  branch: [0.4, 2, 0.4, '#678650'],
  leaf: [1.5, 2, 0.3, '#5e9b65'],
  bulb: [2, 2, 2, '#a97b9d'],
  room: [4, 3, 4, '#899eaa'],
  corridor: [2, 2, 4, '#78919b'],
  hangar: [7, 4, 7, '#78909a'],
  frame: [4, 0.4, 0.4, '#6d7f87'],
  panel: [3, 1, 0.4, '#485f68'],
  display: [1, 0.7, 0.15, '#47b2bd'],
  seat: [1, 2, 1, '#766f6a'],
};

function option(value, text) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = text;
  return element;
}

function availablePort(parts, id) {
  const used = new Set();
  for (const part of parts) {
    if (part.id === id && part.attachment) used.add(part.attachment.port);
    if (part.attachment?.parentId === id) used.add(part.attachment.parentPort);
  }
  return ['left', 'right'].find((port) => !used.has(port));
}

/** Editor documents and GPU resources are isolated from the active game. */
export class AssetEditor {
  constructor(container, onClose) {
    this.container = container;
    this.onClose = onClose;
    this.abort = new AbortController();
    this.history = new DesignHistory(newDesign());
    this.selectedId = null;
    this.selectedIds = [];
    container.innerHTML = `
      <header><h1>ASSET EDITOR / FOUNDATION</h1><button data-action="close">RETURN TO MENU</button></header>
      <p>Exports require reviewed catalogue registration for gameplay. Attachments are logical links, not verified fits.</p>
      <div class="asset-toolbar">
        <label>New category <select data-field="category"></select></label>
        <button data-action="new">NEW DESIGN</button><button data-action="open">IMPORT</button>
        <button data-action="save">SAVE DESIGN</button><button data-action="save-part">SAVE PART</button>
        <button data-action="undo">UNDO</button><button data-action="redo">REDO</button>
      </div>
      <div class="asset-workspace">
        <aside>
          <strong data-field="current-category"></strong>
          <label>Design name <input data-field="name" maxlength="100"></label>
          <label>Part type <select data-field="type"></select></label>
          <button data-action="add">ADD PART</button><button data-action="duplicate">DUPLICATE</button>
          <label><input type="checkbox" data-field="mirror"> Mirror duplicate across X</label>
          <button data-action="delete">DELETE PART</button><button data-action="select-all">SELECT ALL PARTS</button>
          <label>Parts <select data-field="parts" size="8" aria-label="Parts"></select></label>
          <div data-field="pilot-tools">
            <button data-action="pilot">SELECT / ADD PILOT VIEWPOINT</button>
            <button data-action="pilot-preview">PILOT PREVIEW</button>
            <button data-action="editing-view">EDITING VIEW</button>
            <p>Gold point = eyes; cyan arrow = forward (-Z); gold tick = up (+Y).
            Cockpit-local metres: +X right, +Y up. XYZ rotation in degrees.
            Origin attaches to the ship's existing canopy eye anchor.</p>
          </div>
          <h2>VALIDATION</h2><output data-field="warnings"></output>
          <div data-field="cockpit-validation">
            <output data-field="validation-summary" aria-live="polite"></output>
            <div data-field="conflicts" class="asset-conflicts"></div>
            <p>Overlay: blue = protected forward view, a rectangular pyramid from the eyes
            (±${COCKPIT_LIMITS.visibilityHalfWidthDegrees}° wide, ±${COCKPIT_LIMITS.visibilityHalfHeightDegrees}° tall, ${COCKPIT_LIMITS.visibilityDistance} m deep);
            gold = ${COCKPIT_LIMITS.eyeClearance} m eye clearance; grey = ${COCKPIT_LIMITS.envelope} m limit;
            green boxes pass, red boxes conflict.</p>
            <p>Conservative check: each part is tested as a box aligned to the pilot's eyes,
            not its mesh. A conflict can come from empty space around a rotated or angled part.</p>
          </div>
        </aside>
        <div class="asset-viewport">
          <canvas data-field="canvas" tabindex="0" aria-label="3D asset preview"></canvas>
          <div class="asset-modes"><button data-mode="translate">MOVE</button><button data-mode="rotate">ROTATE</button><button data-mode="scale">SCALE</button>
            <label data-field="overlay-toggle"><input type="checkbox" data-field="overlay" checked> Cockpit validation overlay</label></div>
          <p>Left drag: orbit / handles. Shift + left drag: box-select part centers. Right drag: pan. Cyan arrow: forward (-Z). Group move/rotate preserves relative placement.</p>
        </div>
        <aside data-field="inspector">
          <h2>SELECTED PART</h2>
          <div data-field="part-fields">
            <label>Color <input type="color" data-value="color"></label>
            <label>Display shows <select data-value="instrument"></select></label>
            <div data-field="numbers"></div>
            <label>Attach to <select data-value="parentId"></select></label>
            <label>Parent port <select data-value="parentPort"><option>left</option><option>right</option></select></label>
            <label>Part port <select data-value="port"><option>left</option><option>right</option></select></label>
          </div>
        </aside>
      </div>
      <output class="asset-status" data-field="status" role="status" aria-live="polite"></output>`;
    this.field = (name) => container.querySelector(`[data-field="${name}"]`);
    this.value = (name) => container.querySelector(`[data-value="${name}"]`);
    this.field('category').append(
      ...Object.keys(CATEGORIES).map((key) => option(key, key)),
    );
    const numbers = this.field('numbers');
    this.value('instrument').append(
      option('', 'Nothing (decorative)'),
      ...Object.entries(DISPLAY_PURPOSES).map(([key, label]) =>
        option(key, label),
      ),
    );
    for (const group of ['position', 'rotation', 'scale']) {
      for (let i = 0; i < 3; i++) {
        const label = document.createElement('label');
        label.textContent = `${group} ${'XYZ'[i]}${group === 'rotation' ? ' (deg)' : ''} `;
        const input = document.createElement('input');
        input.type = 'number';
        input.step = '0.1';
        input.dataset.value = `${group}.${i}`;
        label.append(input);
        numbers.append(label);
      }
    }
    for (const key of ['width', 'height', 'length', 'taper', 'angle']) {
      const label = document.createElement('label');
      label.textContent = `${key}${key === 'angle' ? ' (deg)' : ''} `;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = '0.1';
      input.dataset.value = `shape.${key}`;
      label.append(input);
      numbers.append(label);
    }
    this.preview = new AssetPreview(
      this.field('canvas'),
      (id) => {
        this.selectedIds = Array.isArray(id) ? id : [];
        this.selectedId = Array.isArray(id)
          ? id.length === 1
            ? id[0]
            : null
          : id;
        this.refresh();
      },
      (mesh) => this.applyTransform(mesh),
      (mesh) => this.previewTransform(mesh),
    );
    const signal = this.abort.signal;
    container.addEventListener('click', (event) => this.click(event), {
      signal,
    });
    container.addEventListener('change', (event) => this.change(event), {
      signal,
    });
    container.addEventListener('keydown', (event) => event.stopPropagation(), {
      signal,
    });
    container.addEventListener('keyup', (event) => event.stopPropagation(), {
      signal,
    });
    this.refresh();
    this.field('name').focus();
  }

  get design() {
    return this.history.current;
  }
  get selected() {
    if (this.selectedId === PILOT_VIEWPOINT_ID)
      return this.design.pilotViewpoint;
    return this.design.parts.find((part) => part.id === this.selectedId);
  }
  status(text) {
    this.field('status').textContent = text;
  }
  commit(change) {
    const next = structuredClone(this.design);
    change(next);
    this.history.commit(next);
    this.refresh();
  }
  applyTransform(mesh) {
    try {
      this.commit((design) => applyMeshTransform(design, mesh));
    } catch (error) {
      this.status(error.message);
      this.refresh();
    }
  }
  /** Revalidates during a handle drag without adding undo history. */
  previewTransform(mesh) {
    if (this.design.category !== 'cockpits') return;
    const next = structuredClone(this.design);
    applyMeshTransform(next, mesh);
    this.showValidation(next);
  }
  showValidation(design) {
    const panel = this.field('cockpit-validation');
    const isCockpit = design.category === 'cockpits';
    panel.hidden = !isCockpit;
    this.field('overlay-toggle').hidden = !isCockpit;
    let report = null;
    let summary = '';
    if (isCockpit) {
      try {
        report = inspectCockpitDesign(design);
        summary = report.issues.length
          ? `${report.issues.length} CLEARANCE CONFLICT(S)`
          : 'PASSES AUTOMATIC CLEARANCE CHECKS. Manual visibility review still required.';
      } catch (error) {
        summary = `Cannot validate: ${error.message}`;
      }
    }
    this.field('validation-summary').textContent = summary;
    this.field('conflicts').replaceChildren(
      ...(report?.issues ?? []).map(({ partId, reason }) => {
        const index = design.parts.findIndex((part) => part.id === partId);
        if (!partId) {
          const text = document.createElement('p');
          text.textContent = reason;
          return text;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.conflictPart = partId;
        button.textContent = `${
          index < 0
            ? 'PILOT VIEWPOINT'
            : `${index + 1}. ${design.parts[index].type}`
        }: ${reason}`;
        return button;
      }),
    );
    this.preview.showValidation(report);
  }
  refresh() {
    const design = this.design;
    this.selectedIds = this.selectedIds.filter((id) =>
      design.parts.some((p) => p.id === id),
    );
    this.field('current-category').textContent =
      `CATEGORY: ${design.category.toUpperCase()}`;
    const pilot =
      this.selectedId === PILOT_VIEWPOINT_ID && design.pilotViewpoint;
    if (!pilot && !design.parts.some((part) => part.id === this.selectedId))
      this.selectedId = null;
    this.field('pilot-tools').hidden = design.category !== 'cockpits';
    this.field('name').value = design.name;
    const types = this.field('type');
    const previousType = types.value;
    types.replaceChildren(
      ...CATEGORIES[design.category].map((type) => option(type, type)),
    );
    if (CATEGORIES[design.category].includes(previousType))
      types.value = previousType;
    const list = this.field('parts');
    list.replaceChildren(
      ...(design.pilotViewpoint
        ? [option(PILOT_VIEWPOINT_ID, 'PILOT VIEWPOINT / EYES')]
        : []),
      ...design.parts.map((part, index) =>
        option(part.id, `${index + 1}. ${part.type}`),
      ),
    );
    list.value = this.selectedId ?? '';
    const selected = this.selected;
    this.field('inspector').querySelector('h2').textContent = pilot
      ? 'PILOT VIEWPOINT / EYES'
      : 'SELECTED PART';
    this.field('part-fields').hidden = !selected;
    for (const name of ['color', 'parentId', 'parentPort', 'port'])
      this.value(name).closest('label').hidden = Boolean(pilot);
    for (const name of ['width', 'height', 'length', 'taper', 'angle'])
      this.value(`shape.${name}`).closest('label').hidden = Boolean(pilot);
    for (let i = 0; i < 3; i++)
      this.value(`scale.${i}`).closest('label').hidden = Boolean(pilot);
    const isDisplay = !pilot && selected?.type === 'display';
    this.value('instrument').closest('label').hidden = !isDisplay;
    if (isDisplay) this.value('instrument').value = selected.instrument ?? '';
    if (selected) {
      if (!pilot) this.value('color').value = selected.color;
      for (const group of ['position', 'rotation', 'scale']) {
        if (pilot && group === 'scale') continue;
        for (let i = 0; i < 3; i++)
          this.value(`${group}.${i}`).value = Number(
            selected[group][i].toFixed(4),
          );
      }
      for (const key of Object.keys(selected.shape ?? {}))
        this.value(`shape.${key}`).value = selected.shape[key];
      const parent = this.value('parentId');
      parent.replaceChildren(
        option('', 'None / disconnected'),
        ...design.parts
          .filter((part) => part.id !== selected.id)
          .map((part, index) =>
            option(
              part.id,
              `${index + 1}. ${part.type} (${part.id.slice(0, 8)})`,
            ),
          ),
      );
      parent.value = selected.attachment?.parentId ?? '';
      this.value('parentPort').value =
        selected.attachment?.parentPort ?? 'right';
      this.value('port').value = selected.attachment?.port ?? 'left';
    }
    const warnings = designWarnings(design);
    for (const [index, part] of design.parts.entries()) {
      if (part.instrument && screenFacesAway(part, design.pilotViewpoint))
        warnings.push(
          `Part ${index + 1}: screen faces away from the pilot (it is drawn on the part's +Z face).`,
        );
    }
    this.field('warnings').textContent =
      `${warnings.length ? warnings.join(' ') : 'No basic warnings.'} Catalogue validation and manual visibility review required.${
        design.category === 'cockpits'
          ? ' Screens show sample values here and live data in game.'
          : ''
      }`;
    this.preview.show(design, this.selectedId, this.selectedIds);
    this.showValidation(design);
  }
  change(event) {
    const target = event.target;
    try {
      if (target === this.field('overlay')) {
        this.preview.setOverlay(target.checked);
        return;
      }
      if (target === this.field('parts')) {
        this.selectedIds = [];
        this.selectedId = target.value || null;
        this.refresh();
        return;
      }
      if (target === this.field('name')) {
        this.commit((design) => {
          design.name = target.value.trim();
        });
        return;
      }
      const key = target.dataset.value;
      if (!key || !this.selected) return;
      this.commit((design) => {
        const part =
          this.selectedId === PILOT_VIEWPOINT_ID
            ? design.pilotViewpoint
            : design.parts.find((item) => item.id === this.selectedId);
        if (key === 'color') part.color = target.value;
        else if (key === 'instrument') {
          if (target.value) {
            design.version = COCKPIT_DISPLAY_VERSION;
            part.instrument = target.value;
          } else delete part.instrument;
        } else if (['parentId', 'parentPort', 'port'].includes(key)) {
          const parentId = this.value('parentId').value;
          if (!parentId) {
            part.attachment = null;
          } else if (key === 'parentId') {
            part.attachment = null;
            const parentPort = availablePort(design.parts, parentId);
            const port = availablePort(design.parts, part.id);
            if (!parentPort || !port)
              throw new Error(
                'No unused port is available for this attachment.',
              );
            part.attachment = { parentId, parentPort, port };
          } else {
            part.attachment = {
              parentId,
              parentPort: this.value('parentPort').value,
              port: this.value('port').value,
            };
          }
        } else {
          if (target.value.trim() === '')
            throw new TypeError('Enter a number.');
          const [group, index] = key.split('.');
          part[group][index] = Number(target.value);
        }
      });
      this.status('');
    } catch (error) {
      this.status(error.message);
      this.refresh();
    }
  }
  async click(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.conflictPart) {
      this.selectedIds = [];
      this.selectedId = button.dataset.conflictPart;
      this.refresh();
      this.field('parts').focus();
      return;
    }
    if (button.dataset.mode) {
      this.preview.setMode(button.dataset.mode);
      return;
    }
    const action = button.dataset.action;
    try {
      if (action === 'select-all') {
        this.selectedIds = this.design.parts.map((part) => part.id);
        this.selectedId =
          this.selectedIds.length === 1 ? this.selectedIds[0] : null;
        this.refresh();
        this.status(
          `${this.selectedIds.length} parts selected. Use MOVE or ROTATE.`,
        );
      } else if (action === 'close') {
        if (confirm('Return to menu? Unsaved editor changes will be lost.'))
          this.onClose();
      } else if (action === 'pilot') {
        this.selectedIds = [];
        if (this.design.category !== 'cockpits')
          throw new Error('Select a cockpit design first.');
        if (!this.design.pilotViewpoint)
          this.commit((design) => {
            design.version = COCKPIT_DESIGN_VERSION;
            design.pilotViewpoint = {
              position: [0, 0, 0],
              rotation: [0, 0, 0],
            };
          });
        this.selectedId = PILOT_VIEWPOINT_ID;
        this.preview.setMode('translate');
        this.refresh();
      } else if (action === 'pilot-preview' || action === 'editing-view') {
        this.preview.setPilotPreview(action === 'pilot-preview');
        this.status(
          action === 'pilot-preview'
            ? 'Pilot preview: camera at the eyes, facing the authored direction. Choose EDITING VIEW to return.'
            : 'Editing view restored.',
        );
      } else if (action === 'new') {
        if (!confirm('Start a new design? Unsaved changes will be lost.'))
          return;
        this.history = new DesignHistory(
          newDesign(this.field('category').value),
        );
        this.selectedId = null;
        this.selectedIds = [];
        this.refresh();
      } else if (action === 'undo' || action === 'redo') {
        this.history[action]();
        this.refresh();
      } else if (action === 'add' || action === 'duplicate') {
        this.selectedIds = [];
        if (action === 'duplicate' && this.selectedId === PILOT_VIEWPOINT_ID)
          throw new Error(
            'A cockpit has exactly one pilot viewpoint; select a part to duplicate.',
          );
        if (action === 'duplicate' && !this.selected)
          throw new Error('Select a part first.');
        const part =
          action === 'add'
            ? newPart(this.field('type').value)
            : structuredClone(this.selected);
        if (action === 'add') {
          const [width, height, length, color] = presets[part.type];
          Object.assign(part.shape, { width, height, length });
          part.color = color;
        } else part.id = newId();
        const parent = this.design.parts.find(
          (part) => part.id === this.selectedId,
        );
        const port = parent && availablePort(this.design.parts, parent.id);
        part.attachment = port
          ? { parentId: parent.id, parentPort: port, port: 'left' }
          : null;
        if (parent) {
          part.position = [...parent.position];
          part.position[0] += 2;
        }
        if (action === 'duplicate' && this.field('mirror').checked) {
          part.position = [
            -this.selected.position[0],
            this.selected.position[1],
            this.selected.position[2],
          ];
          part.rotation = [
            this.selected.rotation[0],
            -this.selected.rotation[1],
            -this.selected.rotation[2],
          ];
          part.shape.angle = -this.selected.shape.angle;
          part.attachment = null;
        }
        this.commit((design) => design.parts.push(part));
        this.selectedId = part.id;
        this.refresh();
        this.status(
          parent && !port
            ? 'Parent ports are occupied; part added disconnected.'
            : '',
        );
      } else if (action === 'delete') {
        this.selectedIds = [];
        if (this.selectedId === PILOT_VIEWPOINT_ID)
          throw new Error(
            'The pilot viewpoint is required; select a part to delete.',
          );
        if (!this.selected) throw new Error('Select a part first.');
        this.commit((design) => {
          design.parts = design.parts.filter(
            (part) => part.id !== this.selectedId,
          );
          for (const part of design.parts)
            if (part.attachment?.parentId === this.selectedId)
              part.attachment = null;
        });
      } else if (action === 'open') {
        if (!window.assetFiles)
          throw new Error('Import requires the Electron application.');
        const document = await window.assetFiles.open();
        if (!document) return;
        validateDocument(document);
        if (document.kind === 'part') {
          if (document.category !== this.design.category)
            throw new Error('Part category does not match the current design.');
          const part = structuredClone(document.parts[0]);
          part.id = newId();
          part.attachment = null;
          this.commit((design) => design.parts.push(part));
          this.selectedId = part.id;
          this.refresh();
          this.status('Part imported disconnected; attach it as needed.');
        } else {
          if (
            !confirm(
              'Replace the current design? Unsaved changes will be lost.',
            )
          )
            return;
          this.history = new DesignHistory(document);
          this.selectedId = null;
          this.field('category').value = document.category;
          this.refresh();
          this.status('Design imported.');
        }
      } else if (action === 'save' || action === 'save-part') {
        if (!window.assetFiles)
          throw new Error('Saving requires the Electron application.');
        if (action === 'save-part' && !this.selected)
          throw new Error('Select a part first.');
        if (action === 'save-part' && this.selectedId === PILOT_VIEWPOINT_ID)
          throw new Error(
            'The pilot viewpoint is saved with SAVE DESIGN, not as a part.',
          );
        const document =
          action === 'save'
            ? this.design
            : partDocument(this.design, this.selected);
        if (await window.assetFiles.save(document))
          this.status('Asset file saved.');
      }
    } catch (error) {
      this.status(error.message);
    }
  }
  dispose() {
    this.abort.abort();
    this.preview.dispose();
    this.container.replaceChildren();
  }
}
