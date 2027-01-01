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
  MESH_DESIGN_VERSION,
  COCKPIT_MESH_VERSION,
  hasPilotViewpoint,
  PILOT_VIEWPOINT_ID,
} from './design.js';
import {
  validateMeshData,
  vertexSelectionCenter,
  withVertexSelectionCoordinate,
} from './meshData.js';
import { mirrorPartFaceTriangles } from './partGeometry.js';
import { AssetPreview, PLAYER_REFERENCE_HEIGHT } from './preview.js';
import { DISPLAY_PURPOSES, screenFacesAway } from '../ships/cockpitDisplays.js';
import {
  COCKPIT_LIMITS,
  inspectCockpitDesign,
} from '../ships/cockpitDesign.js';
import {
  inspectAssetPublication,
  PUBLISH_CATEGORIES,
  REVIEWABLE_SHIP_FAMILIES,
  cataloguePublicationSettings,
} from '../assets/assetPublishing.js';
import { rotateShipExterior } from '../ships/shipExterior.js';
import { PROCEDURAL_CATALOGUE_ENTRIES, createProceduralCatalogueVariation } from './proceduralCatalogue.js';

/** Writes a preview mesh's transform back onto its part or the viewpoint. */
export function applyMeshTransform(design, mesh) {
  if (mesh.userData.multiSelection) {
    if (
      !Number.isFinite(mesh.scale.x) || mesh.scale.x <= 0 ||
      mesh.scale.x !== mesh.scale.y || mesh.scale.x !== mesh.scale.z
    ) throw new TypeError('Group scaling must be uniform and positive.');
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
      if (!mesh.quaternion.equals(new THREE.Quaternion()))
        part.rotation = new THREE.Euler()
          .setFromQuaternion(rotation)
          .toArray()
          .slice(0, 3)
          .map(THREE.MathUtils.radToDeg);
      part.scale = child.scale.clone().multiplyScalar(mesh.scale.x).toArray();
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

function upgradeForMesh(design) {
  design.version = hasPilotViewpoint(design.version)
    ? COCKPIT_MESH_VERSION : MESH_DESIGN_VERSION;
}

/** Commits the local-space vertex data without altering the part transform. */
export function applyVertexTransform(design, pivot) {
  const part = design.parts.find((item) => item.id === pivot.userData.partId);
  if (!part) throw new Error('Selected part no longer exists.');
  part.mesh = structuredClone(validateMeshData(pivot.userData.meshData));
  upgradeForMesh(design);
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
    this.publishAvailable = false;
    this.publishing = false;
    this.publishedAssets = [];
    this.catalogueEntries = [];
    this.loadedPublication = null;
    this.publicationUsage = null;
    container.innerHTML = `
      <header><h1>ASSET EDITOR / FOUNDATION</h1><button data-action="close">RETURN TO MENU</button></header>
      <p>Publish supported designs as official bundled content in development. Attachments are logical links, not verified fits.</p>
      <div class="asset-toolbar">
        <label>New category <select data-field="category"></select></label>
        <button data-action="new">NEW DESIGN</button><button data-action="open">IMPORT</button>
        <button data-action="browse-catalogue" disabled>BROWSE GAME CATALOGUE</button>
        <button data-action="save">SAVE DESIGN</button><button data-action="save-part">SAVE PART</button>
        <button data-action="undo">UNDO</button><button data-action="redo">REDO</button>
      </div>
      <div class="asset-workspace" data-field="catalogue-browser" hidden>
        <aside>
          <h2>GAME CATALOGUE</h2>
          <button data-action="catalogue-back">BACK TO DESIGN</button>
          <label>Category <select data-field="catalogue-category"></select></label>
          <label>Catalogue assets <select data-field="catalogue-items" size="12" aria-label="Catalogue assets"></select></label>
          <label>Procedural seed <input data-field="catalogue-seed" value="1" maxlength="64"></label>
          <button data-action="catalogue-regenerate">PREVIEW SEED</button>
          <p>Choose a named item to preview it, then LOAD INTO EDITOR. Browsing does not change your draft or any design file.</p>
        </aside>
        <div class="asset-viewport">
          <canvas data-field="catalogue-canvas" tabindex="0" aria-label="Read-only catalogue asset preview"></canvas>
          <p>Authored editor geometry and colors; gameplay may apply procedural scaling or tinting. Cockpit displays show sample values. Drag to orbit, right-drag to pan, wheel to zoom.</p>
        </div>
        <aside>
          <h2 data-field="catalogue-name"></h2>
          <output data-field="catalogue-details" aria-live="polite"></output>
          <button data-action="catalogue-load" disabled>LOAD INTO EDITOR</button>
          <p>Loading retains IDs, geometry, colors and publishing policies. Publishing a revision still requires ownership confirmation; cockpit changes require fresh manual review. Retired IDs can be re-enabled by a valid revision.</p>
          <p>Published entries contain released, complete editor documents. Procedural entries use the existing built-in generators; only faithful conversions can be loaded. A converted variation is a new independent design, not an edit to the whole procedural family.</p>
          <p>Generated station layouts and live cockpit interiors need runtime docking, services or ship telemetry; standalone editable conversions are not available here. This is not a mod manager.</p>
          <output data-field="catalogue-unsupported"></output>
        </aside>
      </div>
      <div class="asset-workspace" data-field="editor-workspace">
        <aside>
          <strong data-field="current-category"></strong>
          <label>Design name <input data-field="name" maxlength="100"></label>
          <h2>PUBLISH TO GAME</h2>
          <output data-field="publish-availability" aria-live="polite">Checking official publishing availability...</output>
          <button data-action="check-publishing">CHECK PUBLISHING ACCESS</button>
          <p data-field="publish-id"></p>
          <label>Gameplay settings <select data-field="publish-usage"></select></label>
          <div data-field="publish-ship">
            <label>Ship class / procedural family <select data-field="publish-ship-family"></select></label>
            <p>Family controls compatibility, cockpit choice and procedural selection. It does not change flight statistics or gameplay roles.</p>
            <button data-action="rotate-ship">ROTATE WHOLE SHIP 180 Y</button>
            <p>Explicitly turns every part about the origin. Use for a +Z-facing design; game forward is -Z. Nothing is reversed automatically. UNDO restores the previous orientation.</p>
            <p>Automatic bounds checks do not certify visibility or gameplay readiness. Review cockpit/free look, landing, takeoff, boarding and station docking in game.</p>
          </div>
          <label data-field="publish-colors"><input type="checkbox" data-field="publish-preserve-colors" checked> Preserve authored colors</label>
          <p>On: no procedural recoloring (lighting still applies). Off: deterministic procedural colors or tints. Publishing settings are not included in SAVE DESIGN; choose them again after import.</p>
          <div data-field="publish-cockpit">
            <p>Select only ship families manually reviewed in game. Automatic clearance checks do not certify visibility, free look, sway, HUD readability, boarding or flight.</p>
            <div data-field="publish-families"></div>
            <label><input type="checkbox" data-field="publish-reviewed"> I completed the required manual review for every selected family.</label>
          </div>
          <label><input type="checkbox" data-field="publish-update"> This ID is mine: publish a new revision if already registered.</label>
          <button data-action="validate-publish">VALIDATE FOR GAME</button>
          <button data-action="publish">PUBLISH TO GAME</button>
          <p>New games only, after restarting the application. Existing saves retain their recorded catalogue. SAVE DESIGN before restarting.</p>
          <div data-field="publish-issues" class="asset-conflicts" aria-live="polite"></div>
          <div data-field="retirement-tools">
            <h2>RETIRE PUBLISHED ASSET</h2>
            <label>Published item <select data-field="retire-asset"></select></label>
            <button data-action="retire">RETIRE FROM FUTURE GAMES</button>
            <p>Removes selection from new games after restart. Existing saves keep their recorded content. Your design file is not deleted.</p>
          </div>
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
            <button data-action="vertex-mode" aria-pressed="false">EDIT VERTICES</button><button data-action="part-mode">EDIT PART</button>
            <label data-field="overlay-toggle"><input type="checkbox" data-field="overlay" checked> Cockpit validation overlay</label></div>
          <label data-field="player-reference-toggle"><input type="checkbox" data-field="player-reference" checked> Player reference: ${PLAYER_REFERENCE_HEIGHT.toFixed(1)} m tall (1 editor unit = 1 metre)</label>
          <p data-field="vertex-state"></p>
          <p data-field="flora-ground-hint">Flora ground: gold/cyan wireframe = Y = 0, with 1-unit squares across X/Z +/-3. Place the base on this plane. Editor-only; not exported.</p>
          <p>Left drag: orbit / handles. Shift + left drag: box-select part centers. Right drag: pan. Cyan arrow: forward (-Z). Group MOVE / ROTATE preserves relative placement; group SCALE uniformly scales sizes and spacing about the selection center.</p>
        </div>
        <aside data-field="inspector">
          <h2>SELECTED PART</h2>
          <div data-field="vertex-fields" hidden>
            <h2>VERTEX POSITION / LOCAL</h2>
            <p data-field="vertex-selection"></p>
            <label>X <input type="number" step="any" aria-label="Vertex local X" data-field="vertex-x" data-vertex-axis="0"></label>
            <label>Y <input type="number" step="any" aria-label="Vertex local Y" data-field="vertex-y" data-vertex-axis="1"></label>
            <label>Z <input type="number" step="any" aria-label="Vertex local Z" data-field="vertex-z" data-vertex-axis="2"></label>
            <button type="button" data-action="mirror-triangles">MIRROR LEGACY FACE TRIANGLES</button>
          </div>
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
    this.field('publish-families').append(
      ...REVIEWABLE_SHIP_FAMILIES.map((family) => {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.shipFamily = family;
        label.append(input, document.createTextNode(family));
        return label;
      }),
    );
    this.field('category').append(
      ...Object.keys(CATEGORIES).map((key) => option(key, key)),
    );
    this.field('catalogue-category').append(
      option('', 'All categories'),
      ...Object.keys(CATEGORIES).map((key) => option(key, key)),
    );
    this.field('publish-ship-family').append(
      ...REVIEWABLE_SHIP_FAMILIES.map((family) => option(family, family)),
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
      () => this.updateVertexFields(),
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
    this.checkPublishing();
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
    this.field('publish-reviewed').checked = false;
    this.refresh();
  }
  async checkPublishing() {
    try {
      if (!window.assetFiles?.publishStatus)
        throw new Error(
          'Official publishing requires Electron development (npm start). Browser and packaged builds cannot publish official content.',
        );
      const result = await window.assetFiles.publishStatus();
      if (this.abort.signal.aborted) return;
      this.publishAvailable = result.available;
      this.publishedAssets = result.assets ?? [];
      this.field('publish-availability').textContent = [
        result.message,
        result.catalogueVersion
          ? `Current catalogue: ${result.catalogueVersion}.`
          : '',
        ...(result.warnings ?? []),
      ].join(' ');
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.publishAvailable = false;
      this.publishedAssets = [];
      this.field('publish-availability').textContent =
        `Publishing unavailable: ${error.message}`;
    }
    this.refreshPublishing();
    this.container.querySelector('[data-action="browse-catalogue"]').disabled = !this.publishAvailable;
  }
  async browseCatalogue() {
    if (!this.publishAvailable || !window.assetFiles?.browse)
      throw new Error('Catalogue browsing requires Electron development (npm start).');
    if (this.publishing) throw new Error('Wait for the current catalogue operation to finish.');
    const result = await window.assetFiles.browse();
    if (this.abort.signal.aborted) return;
    this.catalogueEntries = [...result.entries, ...PROCEDURAL_CATALOGUE_ENTRIES];
    this.field('catalogue-unsupported').textContent = result.unsupported
      .map((item) => `${item.name}: ${item.reason}`).join('\n');
    this.setCatalogueVisible(true);
    if (!this.cataloguePreview) {
      this.cataloguePreview = new AssetPreview(this.field('catalogue-canvas'), () => {}, () => {});
      this.cataloguePreview.transform.enabled = false;
      this.cataloguePreview.helper.visible = false;
      this.cataloguePreview.setPlayerReference(false);
    }
    this.refreshCatalogue();
    this.status(`Browsing catalogue ${result.catalogueVersion}. ${(result.warnings ?? []).join(' ')} Your draft and files are unchanged.`);
  }
  setCatalogueVisible(visible) {
    this.field('catalogue-browser').hidden = !visible;
    this.field('editor-workspace').hidden = visible;
    if (!visible && this.cataloguePreview) {
      this.cataloguePreview.dispose();
      this.cataloguePreview = null;
      this.catalogueVariation = null;
    }
  }
  refreshCatalogue() {
    const list = this.field('catalogue-items');
    const previous = list.value;
    const category = this.field('catalogue-category').value;
    const entries = this.catalogueEntries.filter((entry) =>
      !category || entry.category === category);
    list.replaceChildren(...entries.map((entry) =>
      option(entry.id, `${entry.name} / ${entry.category}${entry.kind === 'procedural' ? ' / PROCEDURAL' : ` @${entry.record.version}${entry.retired ? ' / RETIRED' : !entry.record.procedural ? ' / LIBRARY ONLY' : ''}`}`)));
    if (entries.some((entry) => entry.id === previous)) list.value = previous;
    this.previewCatalogue();
  }
  previewCatalogue() {
    const entry = this.catalogueEntries.find((item) =>
      item.id === this.field('catalogue-items').value);
    this.catalogueVariation = null;
    const load = this.container.querySelector('[data-action="catalogue-load"]');
    load.disabled = true;
    this.field('catalogue-seed').disabled = !entry?.seeded;
    this.container.querySelector('[data-action="catalogue-regenerate"]').disabled = !entry?.seeded;
    this.field('catalogue-canvas').hidden = !entry;
    this.field('catalogue-name').textContent = entry?.name ?? 'No standalone previews in this category';
    if (entry?.kind === 'procedural') {
      const seed = this.field('catalogue-seed').value;
      // Clear the old visual before generating so failed seeds cannot look successful.
      this.cataloguePreview.show({ category: entry.category, parts: [] }, null);
      this.field('catalogue-details').textContent = 'Procedural preview unavailable until this seed generates successfully. Errors are reported below.';
      const variation = createProceduralCatalogueVariation(entry, seed);
      this.catalogueVariation = { ...variation, id: entry.id, seed };
      this.cataloguePreview.showObject(variation.object, entry.category);
      this.cataloguePreview.resizeCanvas();
      this.cataloguePreview.frameAsset();
      this.field('catalogue-details').textContent = `PROCEDURAL. ${variation.detail} ${variation.reason}`;
      load.disabled = !variation.document;
      return;
    }
    this.field('catalogue-details').textContent = entry
      ? `${entry.record.id}@${entry.record.version}. ${entry.retired ? 'Retired: absent from new-game selection; can still be loaded.' : entry.record.procedural ? 'In current catalogue selection.' : 'Library only: not selected for gameplay.'} ${entry.canRepublish ? 'Eligible for revision validation and ownership confirmation.' : `Not currently republishable: ${entry.issues.map((issue) => issue.message).join(' ')}`}`
      : 'Choose another category.';
    if (entry) {
      load.disabled = false;
      this.cataloguePreview.show(structuredClone(entry.record.document), null);
      this.cataloguePreview.resizeCanvas();
      this.cataloguePreview.frameAsset();
    }
  }
  replaceDesign(document, settings = null) {
    validateDocument(document);
    if (!confirm(`Replace the current design with "${document.name}"? Unsaved editor work will be lost. No design file will be overwritten.`))
      return false;
    this.history = new DesignHistory(document);
    this.loadedPublication = settings ? structuredClone(settings) : null;
    this.publicationUsage = settings?.usage ?? null;
    this.selectedId = null;
    this.selectedIds = [];
    this.field('category').value = document.category;
    this.field('publish-reviewed').checked = false;
    this.field('publish-update').checked = false;
    this.field('publish-preserve-colors').checked = settings
      ? settings.preserveAuthoredColors ?? false : true;
    this.field('publish-ship-family').value = settings?.shipFamily ?? REVIEWABLE_SHIP_FAMILIES[0];
    this.field('publish-families').querySelectorAll('input').forEach((input) => {
      input.checked = settings?.shipFamilies?.includes(input.dataset.shipFamily) ?? false;
    });
    this.showPublicationIssues([]);
    this.setCatalogueVisible(false);
    this.refresh();
    return true;
  }
  refreshPublishing() {
    const category = this.design.category;
    const supported = PUBLISH_CATEGORIES.includes(category);
    const usage = {
      rocks: [
        'surface-rock-v2',
        'Multipart surface rock v2',
      ],
      flora: [
        'visual-flora-v2',
        'Multipart flora v2 / appearance 3',
      ],
      cockpits: [
        'ship-cockpit-v1',
        'Cockpit for explicitly reviewed version-1 ship families',
      ],
      ships: ['ship-exterior-v1', 'Ship exterior v1 / player and AI small ships'],
    }[category];
    this.field('publish-usage').replaceChildren(
      option(
        usage?.[0] ?? '',
        usage?.[1] ??
          'Unsupported: stations need physical interiors, docking and services',
      ),
      ...(this.publicationUsage && this.publicationUsage !== usage?.[0]
        ? [option(this.publicationUsage, `${this.publicationUsage} / recorded policy; choose a supported usage to migrate`)] : []),
    );
    if (this.publicationUsage) this.field('publish-usage').value = this.publicationUsage;
    this.field('publish-id').textContent = `Stable asset ID: ${this.design.id}`;
    this.field('publish-cockpit').hidden = category !== 'cockpits';
    this.field('publish-ship').hidden = category !== 'ships';
    this.field('publish-colors').hidden = !supported;
    this.container.querySelector('[data-action="validate-publish"]').disabled =
      !supported || this.publishing;
    this.container.querySelector('[data-action="publish"]').disabled =
      !supported || !this.publishAvailable || this.publishing;
    this.refreshRetirement();
  }
  refreshRetirement() {
    const supported = PUBLISH_CATEGORIES.includes(this.design.category);
    const list = this.field('retire-asset');
    const previous = list.value;
    const assets = this.publishedAssets.filter((asset) => asset.category === this.design.category);
    this.field('retirement-tools').hidden = !supported;
    list.replaceChildren(...(assets.length
      ? assets.map((asset) => option(asset.id, `${asset.name} (${asset.id})${asset.retired ? ' — already retired / not selected' : ''}`))
      : [option('', 'No published items in this category')]));
    if (assets.some((asset) => asset.id === previous)) list.value = previous;
    list.disabled = !this.publishAvailable || this.publishing || !assets.length;
    this.container.querySelector('[data-action="retire"]').disabled =
      !supported || list.disabled;
  }
  publicationSettings() {
    return {
      usage: this.field('publish-usage').value,
      updateExisting: this.field('publish-update').checked,
      ...(!this.loadedPublication || Object.hasOwn(this.loadedPublication, 'preserveAuthoredColors') ||
        this.field('publish-preserve-colors').checked
        ? { preserveAuthoredColors: this.field('publish-preserve-colors').checked } : {}),
      ...(this.design.category === 'ships'
        ? { shipFamily: this.field('publish-ship-family').value }
        : {}),
      ...(this.design.category === 'cockpits'
        ? {
            reviewed: this.field('publish-reviewed').checked,
            shipFamilies: [
              ...this.field('publish-families').querySelectorAll(
                'input:checked',
              ),
            ].map((input) => input.dataset.shipFamily),
          }
        : {}),
    };
  }
  showPublicationIssues(issues) {
    this.field('publish-issues').replaceChildren(
      ...issues.map(({ message, partId }) => {
        const element = document.createElement(partId ? 'button' : 'p');
        if (partId) {
          element.type = 'button';
          element.dataset.conflictPart = partId;
        }
        const index = this.design.parts.findIndex((part) => part.id === partId);
        element.textContent = `${partId ? `${index < 0 ? 'PILOT VIEWPOINT' : `Part ${index + 1} (${partId})`}: ` : ''}${message}`;
        return element;
      }),
    );
  }
  applyTransform(mesh) {
    try {
      if (mesh.userData.vertexEdit) {
        if (mesh.userData.vertexError) throw new Error(mesh.userData.vertexError);
        if (JSON.stringify(mesh.userData.initialVertices) ===
          JSON.stringify(mesh.userData.meshData.vertices)) return;
        this.commit((design) => applyVertexTransform(design, mesh));
      } else this.commit((design) => applyMeshTransform(design, mesh));
    } catch (error) {
      this.status(error.message);
      this.refresh();
    }
  }
  /** Revalidates during a handle drag without adding undo history. */
  previewTransform(mesh) {
    if (mesh.userData.vertexEdit) this.updateVertexFields();
    if (mesh.userData.vertexError) {
      this.status(mesh.userData.vertexError);
      return;
    }
    if (mesh.userData.vertexEdit) this.status('');
    if (this.design.category !== 'cockpits') return;
    const next = structuredClone(this.design);
    try {
      if (mesh.userData.vertexEdit) applyVertexTransform(next, mesh);
      else applyMeshTransform(next, mesh);
      this.showValidation(next);
    } catch (error) {
      this.status(error.message);
    }
  }
  updateVertexFields() {
    const active =
      this.preview.vertexMode && this.preview.vertexPartId === this.selectedId;
    const indices = active ? this.preview.vertexSelection ?? [] : [];
    this.field('vertex-fields').hidden = !active;
    this.field('vertex-selection').textContent = indices.length > 1
      ? `${indices.length} vertices selected; values move the selection center.`
      : indices.length === 1
        ? '1 vertex selected.'
        : 'Select a vertex to edit its local position.';
    const center = indices.length
      ? vertexSelectionCenter(this.preview.vertexData, indices)
      : null;
    for (const [axis, name] of ['x', 'y', 'z'].entries()) {
      const input = this.field(`vertex-${name}`);
      input.disabled = !center;
      input.value = center ? String(center[axis]) : '';
    }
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
    this.field('flora-ground-hint').hidden = design.category !== 'flora';
    this.field('player-reference-toggle').hidden = design.category === 'cockpits';
    this.refreshPublishing();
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
    const vertexMode = this.preview.vertexMode && this.preview.vertexPartId === this.selectedId;
    this.container.querySelector('[data-action="vertex-mode"]').setAttribute('aria-pressed', String(Boolean(vertexMode)));
    this.field('vertex-state').textContent = vertexMode
      ? 'VERTEX EDIT: click a handle; Ctrl/Cmd-click adds or removes. Shift-drag selects a box. Move with the gizmo.'
      : 'PART EDIT: select one part to edit its vertices.';
    this.field('inspector').querySelector('h2').textContent = pilot
      ? 'PILOT VIEWPOINT / EYES'
      : 'SELECTED PART';
    this.field('part-fields').hidden = !selected;
    for (const name of ['color', 'parentId', 'parentPort', 'port'])
      this.value(name).closest('label').hidden = Boolean(pilot);
    for (const name of ['width', 'height', 'length', 'taper', 'angle']) {
      this.value(`shape.${name}`).closest('label').hidden = Boolean(pilot);
      this.value(`shape.${name}`).disabled = Boolean(selected?.mesh);
    }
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
    this.updateVertexFields();
    this.showValidation(design);
  }
  change(event) {
    const target = event.target;
    try {
      if (target === this.field('catalogue-category')) {
        this.refreshCatalogue();
        return;
      }
      if (target === this.field('catalogue-items')) {
        this.previewCatalogue();
        return;
      }
      if (target === this.field('catalogue-seed')) {
        this.previewCatalogue();
        return;
      }
      if (
        target.closest('[data-field="publish-families"]') ||
        target === this.field('publish-usage') ||
        target === this.field('publish-ship-family') ||
        target === this.field('publish-preserve-colors') ||
        target === this.field('publish-update')
      ) {
        if (target === this.field('publish-usage')) this.publicationUsage = target.value;
        this.field('publish-reviewed').checked = false;
        this.showPublicationIssues([]);
        return;
      }
      if (target === this.field('publish-reviewed')) return;
      if (target === this.field('retire-asset')) return;
      if (target === this.field('player-reference')) {
        this.preview.setPlayerReference(target.checked);
        return;
      }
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
      if (target.dataset.vertexAxis !== undefined) {
        const axis = Number(target.dataset.vertexAxis);
        const indices = this.preview.vertexSelection;
        if (
          !this.preview.vertexMode ||
          this.preview.vertexPartId !== this.selectedId ||
          !indices?.length
        )
          throw new Error('Select one or more vertices.');
        if (!target.value.trim() || !Number.isFinite(Number(target.value)))
          throw new TypeError('Enter a finite vertex coordinate.');
        const value = Number(target.value);
        const mesh = this.preview.vertexData;
        if (value !== vertexSelectionCenter(mesh, indices)[axis]) {
          const next = withVertexSelectionCoordinate(mesh, indices, axis, value);
          this.commit((design) => applyVertexTransform(design, {
            userData: { partId: this.selectedId, meshData: next },
          }));
        } else this.updateVertexFields();
        this.status('');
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
            if (design.version !== COCKPIT_MESH_VERSION)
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
      if (action === 'browse-catalogue') {
        await this.browseCatalogue();
      } else if (action === 'catalogue-back') {
        this.setCatalogueVisible(false);
      } else if (action === 'catalogue-regenerate') {
        this.previewCatalogue();
      } else if (action === 'catalogue-load') {
        if (!this.publishAvailable)
          throw new Error('Catalogue loading requires Electron development (npm start).');
        const entry = this.catalogueEntries.find((item) =>
          item.id === this.field('catalogue-items').value);
        if (!entry) throw new Error('Choose a catalogue design to load.');
        if (entry.kind === 'procedural') {
          const variation = this.catalogueVariation;
          if (variation?.id !== entry.id || variation.seed !== this.field('catalogue-seed').value)
            throw new Error('Preview the current seed before loading.');
          if (!variation.document) throw new Error(variation.reason);
          if (this.replaceDesign(variation.document, variation.settings))
            this.status(`Loaded an independent procedural variation. ${variation.reason} Your design file is unchanged.`);
        } else if (this.replaceDesign(entry.record.document, cataloguePublicationSettings(entry.record)))
          this.status(`Loaded "${entry.record.document.name}" @${entry.record.version}${entry.retired ? ' (retired)' : ''}. IDs and publishing policies retained; confirm ownership before publishing a revision. Your design file is unchanged.`);
      } else if (action === 'check-publishing') {
        await this.checkPublishing();
      } else if (action === 'retire') {
        if (!this.publishAvailable)
          throw new Error('Official retirement is available only in Electron development.');
        if (this.publishing) return;
        const asset = this.publishedAssets.find((item) =>
          item.id === this.field('retire-asset').value && item.category === this.design.category);
        if (!asset) throw new Error('Choose a published item in this category.');
        if (asset.retired) {
          this.status(`"${asset.name}" is already retired / absent from current selection. Existing saves and your design file are unchanged.`);
          return;
        }
        if (!confirm(`Retire "${asset.name}" (${asset.id})?\n\nAfter restarting, future NEW GAMES will no longer select this item. Released records and snapshots are retained so existing saves keep their recorded content. Your design file and current editor draft will not be deleted or changed.`)) return;
        this.publishing = true;
        this.refreshPublishing();
        try {
          const result = await window.assetFiles.retire({ id: asset.id, category: asset.category });
          if (this.abort.signal.aborted) return;
          this.showPublicationIssues(result.issues ?? []);
          this.status(result.ok
            ? `${result.unchanged ? 'Already retired' : 'Retired'}: "${asset.name}"; catalogue ${result.catalogueVersion}. ${(result.warnings ?? []).join(' ')} Restart npm start before starting a NEW GAME. Existing saves and your design file are unchanged.`
            : 'Not retired. See the reported issue; no catalogue content was deleted.');
          await this.checkPublishing();
        } finally {
          this.publishing = false;
          if (!this.abort.signal.aborted) this.refreshPublishing();
        }
      } else if (action === 'vertex-mode' || action === 'part-mode') {
        this.preview.setVertexMode(action === 'vertex-mode');
        this.refresh();
        this.status(action === 'vertex-mode'
          ? 'Vertex edit enabled. Select handles, then drag MOVE or enter local coordinates.'
          : 'Part editing restored.');
      } else if (action === 'mirror-triangles') {
        if (!this.preview.vertexMode || this.preview.vertexPartId !== this.selectedId)
          throw new Error('Select a part in vertex edit mode first.');
        const mesh = mirrorPartFaceTriangles(this.selected);
        if (mesh) {
          this.commit((design) => applyVertexTransform(design, {
            userData: { partId: this.selectedId, meshData: mesh },
          }));
          this.status('Face triangles mirrored. Use UNDO to restore the previous layout.');
        } else this.status('Face triangles are already mirrored.');
      } else if (action === 'rotate-ship') {
        this.commit(rotateShipExterior);
        this.status(
          'Explicitly rotated the complete ship 180 degrees about Y. Validate again. UNDO restores its previous orientation.',
        );
      } else if (action === 'publish' || action === 'validate-publish') {
        const design = structuredClone(this.design);
        const settings = this.publicationSettings();
        const report = inspectAssetPublication(design, settings);
        this.showPublicationIssues(report.issues);
        if (report.issues.length) {
          this.status(
            `Not published: ${report.issues.length} actionable validation issue(s). Select a listed part to correct it.`,
          );
          return;
        }
        if (action === 'validate-publish') {
          this.status(
            'Passes automatic game validation, not manual gameplay certification. Review appearance, cockpit view, landing/takeoff, boarding and docking in game.',
          );
          return;
        }
        if (!this.publishAvailable)
          throw new Error(
            'Official publishing is unavailable in this application.',
          );
        if (this.publishing) return;
        this.publishing = true;
        this.refreshPublishing();
        try {
          const result = await window.assetFiles.publish(design, settings);
          if (this.abort.signal.aborted) return;
          if (!result.ok) {
            this.showPublicationIssues(result.issues);
            this.status('Not published. Correct the listed issues and retry.');
          } else {
            this.status(
              `${result.unchanged ? 'Already published (unchanged)' : 'Published'}: ${result.assetId}@${result.recordVersion}; catalogue ${result.catalogueVersion}; package ${result.packageId}. ${(result.warnings ?? []).join(' ')} SAVE DESIGN, restart npm start, then start a NEW GAME. Existing saves are unchanged.`,
            );
            await this.checkPublishing();
          }
        } finally {
          this.publishing = false;
          if (!this.abort.signal.aborted) this.refreshPublishing();
        }
      } else if (action === 'select-all') {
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
            design.version = design.version === MESH_DESIGN_VERSION
              ? COCKPIT_MESH_VERSION : COCKPIT_DESIGN_VERSION;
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
        this.loadedPublication = null;
        this.publicationUsage = null;
        this.setCatalogueVisible(false);
        this.field('publish-reviewed').checked = false;
        this.field('publish-update').checked = false;
        this.field('publish-families')
          .querySelectorAll('input')
          .forEach((input) => {
            input.checked = false;
          });
        this.showPublicationIssues([]);
        this.selectedId = null;
        this.selectedIds = [];
        this.refresh();
      } else if (action === 'undo' || action === 'redo') {
        this.history[action]();
        this.field('publish-reviewed').checked = false;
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
          if (part.mesh) {
            for (const vertex of part.mesh.vertices) vertex[0] = -vertex[0];
            for (const triangle of part.mesh.triangles)
              [triangle[1], triangle[2]] = [triangle[2], triangle[1]];
          }
          part.attachment = null;
        }
        this.commit((design) => {
          if (part.mesh) upgradeForMesh(design);
          design.parts.push(part);
        });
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
          if (this.replaceDesign(document)) this.status('Design imported.');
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
    this.cataloguePreview?.dispose();
    this.container.replaceChildren();
  }
}
