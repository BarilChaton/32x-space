import {
  CATEGORIES,
  DesignHistory,
  designWarnings,
  newDesign,
  newId,
  newPart,
  partDocument,
  validateDocument,
} from './design.js';
import { AssetPreview } from './preview.js';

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
    container.innerHTML = `
      <header><h1>ASSET EDITOR / FOUNDATION</h1><button data-action="close">RETURN TO MENU</button></header>
      <p>Preview only — designs are not playable or used by procedural generation. Attachments are logical links, not verified fits.</p>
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
          <button data-action="delete">DELETE PART</button>
          <label>Parts <select data-field="parts" size="8" aria-label="Parts"></select></label>
          <h2>VALIDATION</h2><output data-field="warnings"></output>
        </aside>
        <div class="asset-viewport">
          <canvas data-field="canvas" tabindex="0" aria-label="3D asset preview"></canvas>
          <div class="asset-modes"><button data-mode="translate">MOVE</button><button data-mode="rotate">ROTATE</button><button data-mode="scale">SCALE</button></div>
          <p>Left drag: orbit / handles. Right drag: pan. Wheel: zoom. Click a part to select.</p>
        </div>
        <aside data-field="inspector">
          <h2>SELECTED PART</h2>
          <div data-field="part-fields">
            <label>Color <input type="color" data-value="color"></label>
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
        this.selectedId = id;
        this.refresh();
      },
      (mesh) => this.applyTransform(mesh),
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
      this.commit((design) => {
        const part = design.parts.find(
          (item) => item.id === mesh.userData.partId,
        );
        part.position = mesh.position.toArray();
        part.rotation = [mesh.rotation.x, mesh.rotation.y, mesh.rotation.z].map(
          (radians) => (radians * 180) / Math.PI,
        );
        part.scale = mesh.scale.toArray();
      });
    } catch (error) {
      this.status(error.message);
      this.refresh();
    }
  }
  refresh() {
    const design = this.design;
    this.field('current-category').textContent =
      `CATEGORY: ${design.category.toUpperCase()}`;
    if (!design.parts.some((part) => part.id === this.selectedId))
      this.selectedId = null;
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
      ...design.parts.map((part, index) =>
        option(part.id, `${index + 1}. ${part.type}`),
      ),
    );
    list.value = this.selectedId ?? '';
    const selected = this.selected;
    this.field('part-fields').hidden = !selected;
    if (selected) {
      this.value('color').value = selected.color;
      for (const group of ['position', 'rotation', 'scale']) {
        for (let i = 0; i < 3; i++)
          this.value(`${group}.${i}`).value = Number(
            selected[group][i].toFixed(4),
          );
      }
      for (const key of Object.keys(selected.shape))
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
    this.field('warnings').textContent =
      `${warnings.length ? warnings.join(' ') : 'No basic warnings.'} Not gameplay validated; links do not verify geometry.`;
    this.preview.show(design, this.selectedId);
  }
  change(event) {
    const target = event.target;
    try {
      if (target === this.field('parts')) {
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
        const part = design.parts.find((item) => item.id === this.selectedId);
        if (key === 'color') part.color = target.value;
        else if (['parentId', 'parentPort', 'port'].includes(key)) {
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
    if (button.dataset.mode) {
      this.preview.setMode(button.dataset.mode);
      return;
    }
    const action = button.dataset.action;
    try {
      if (action === 'close') {
        if (confirm('Return to menu? Unsaved editor changes will be lost.'))
          this.onClose();
      } else if (action === 'new') {
        if (!confirm('Start a new design? Unsaved changes will be lost.'))
          return;
        this.history = new DesignHistory(
          newDesign(this.field('category').value),
        );
        this.selectedId = null;
        this.refresh();
      } else if (action === 'undo' || action === 'redo') {
        this.history[action]();
        this.refresh();
      } else if (action === 'add' || action === 'duplicate') {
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
        const parent = this.selected;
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
