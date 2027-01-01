import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import official from '../src/game/assets/officialAssets.json' with { type: 'json' };
import initial from '../src/game/assets/officialCatalogue.json' with { type: 'json' };
import {
  loadAssetCatalogue,
  RELEASED_ASSET_SNAPSHOTS,
  selectCatalogueAsset,
  selectShipCockpit,
} from '../src/game/assets/assetCatalogue.js';
import { inspectAssetPublication, planAssetRetirement, cataloguePublicationSettings } from '../src/game/assets/assetPublishing.js';
import {
  createAssetPublisher,
  validatePublishingCatalogue,
} from '../src/main/assetPublisher.js';
import { AssetEditor } from '../src/game/editor/assetEditor.js';
import phantom from '../src/game/assets/Phantom-Shard.json' with { type: 'json' };

function design(category) {
  if (category === 'ships')
    return { ...structuredClone(phantom), id: 'published-ships' };
  const record = official.find(
    (asset) =>
      asset.category === category &&
      asset.compatibility.usage ===
        {
          rocks: 'surface-rock-v2',
          flora: 'visual-flora-v2',
          cockpits: 'ship-cockpit-v1',
          ships: 'ship-exterior-v1',
        }[category],
  );
  const document = structuredClone(record.document);
  document.id = `published-${category}`;
  return document;
}

function settings(category, updateExisting = false) {
  return {
    usage: {
      rocks: 'surface-rock-v2',
      flora: 'visual-flora-v2',
      cockpits: 'ship-cockpit-v1',
      ships: 'ship-exterior-v1',
    }[category],
    updateExisting,
    ...(category === 'ships'
      ? { shipFamily: 'articulated-striker', preserveAuthoredColors: true }
      : {}),
    ...(category === 'cockpits'
      ? { reviewed: true, shipFamilies: ['articulated-striker'] }
      : {}),
  };
}

async function fixture(t, io = fs) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), '32x-publish-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'src', 'game', 'assets');
  await fs.mkdir(directory, { recursive: true });
  const filename = path.join(directory, 'officialCatalogue.json');
  await fs.writeFile(
    path.join(directory, 'officialAssets.json'),
    JSON.stringify(official),
  );
  await fs.writeFile(filename, JSON.stringify(initial));
  const publisher = createAssetPublisher({
    sourceRoot: root,
    isPackaged: false,
    io,
  });
  const read = async () => JSON.parse(await fs.readFile(filename, 'utf8'));
  return { root, filename, publisher, read };
}

for (const category of ['ships', 'rocks', 'flora', 'cockpits']) {
  test(`retiring ${category} preserves saved releases and records and survives restart`, async (t) => {
    const { publisher, read, root } = await fixture(t);
    const document = design(category);
    const published = await publisher.publish(document, settings(category));
    const before = await read();
    const source = [...official, ...before.records];
    const old = loadAssetCatalogue(published.catalogueVersion, source, before);
    const status = await publisher.status();
    assert.equal(status.assets.find((asset) => asset.id === document.id).retired, false);
    const request = { id: document.id, category };
    const result = await publisher.retire(request);
    assert.equal(result.ok, true);
    assert.equal(result.unchanged, false);
    const after = await read();
    assert.equal(after.currentVersion, String(BigInt(before.currentVersion) + 1n));
    assert.deepEqual(after.records, before.records);
    for (const [version, snapshot] of Object.entries(before.snapshots))
      assert.deepEqual(after.snapshots[version], snapshot);
    assert.deepEqual(loadAssetCatalogue(before.currentVersion, source, after), old);
    assert.ok(!loadAssetCatalogue(after.currentVersion, source, after).some((record) => record.id === document.id));
    for (const version of Object.keys(RELEASED_ASSET_SNAPSHOTS))
      assert.deepEqual(loadAssetCatalogue(version, source, after), loadAssetCatalogue(version));
    const restarted = createAssetPublisher({ sourceRoot: root, isPackaged: false });
    assert.equal((await restarted.status()).assets.find((asset) => asset.id === document.id).retired, true);
    assert.equal((await restarted.retire(request)).unchanged, true);
    assert.deepEqual(await read(), after);
    assert.deepEqual(document, design(category));
    // The existing explicit revision path is also the deliberate way to re-enable.
    assert.equal((await restarted.publish(document, settings(category, true))).recordVersion, '2');
  });

  test(`publishes a ${category} design, retains IDs/colors and selects it deterministically`, async (t) => {
    const { publisher, read, root } = await fixture(t);
    const document = design(category);
    const result = await publisher.publish(document, settings(category));
    assert.equal(result.ok, true);
    assert.equal(result.assetId, document.id);
    assert.equal(result.recordVersion, '1');
    assert.equal(
      result.catalogueVersion,
      String(BigInt(initial.currentVersion) + 1n),
    );
    const data = await read();
    assert.deepEqual(data.records.at(-1).document, document);
    assert.deepEqual(document, design(category));
    const catalogue = loadAssetCatalogue(
      data.currentVersion,
      [...official, ...data.records],
      data,
    );
    const context = {
      surfaceRockVersion: '2',
      floraAppearanceVersion: '3',
      shipFamily: 'articulated-striker',
    };
    const choices = Array.from({ length: 100 }, (_, i) =>
      selectCatalogueAsset(catalogue, category, 'seed', `object-${i}`, context),
    );
    assert.ok(choices.some((asset) => asset.id === document.id));
    assert.deepEqual(
      choices,
      Array.from({ length: 100 }, (_, i) =>
        selectCatalogueAsset(
          catalogue.toReversed(),
          category,
          'seed',
          `object-${i}`,
          context,
        ),
      ),
    );
    if (category === 'cockpits') {
      const ships = Array.from({ length: 100 }, (_, seed) => ({
        seed,
        family: 'articulated-striker',
        version: 1,
      }));
      const selected = ships.map((ship) => selectShipCockpit(catalogue, ship));
      assert.ok(selected.some((asset) => asset.id === document.id));
      assert.deepEqual(
        selected,
        ships.map((ship) => selectShipCockpit(catalogue.toReversed(), ship)),
      );
    }
    const restarted = createAssetPublisher({
      sourceRoot: root,
      isPackaged: false,
    });
    assert.equal(
      (await restarted.status()).catalogueVersion,
      data.currentVersion,
    );
    assert.equal(
      (await restarted.publish(document, settings(category, true))).unchanged,
      true,
    );
    assert.deepEqual(await read(), data);
  });
}

test('retirement validates identity and category and refuses to remove the last compatible flora', async (t) => {
  const { publisher, read } = await fixture(t);
  const before = await read();
  for (const request of [null, {}, { id: 'missing', category: 'rocks' },
    { id: 'rock-fieldstone', category: 'flora' },
    { id: 'station-sample', category: 'stations' },
    { id: 'rock-fieldstone', category: 'rocks', path: 'elsewhere' }]) {
    assert.equal((await publisher.retire(request)).ok, false);
  }
  assert.deepEqual(await read(), before);
  const effective = validatePublishingCatalogue(before, official);
  const source = [...official, ...before.records];
  const flora = loadAssetCatalogue(effective.currentVersion, source, effective)
    .filter((record) => record.category === 'flora' && record.procedural);
  for (const record of flora.slice(0, -1)) {
    const result = planAssetRetirement(effective, source, { id: record.id, category: 'flora' });
    assert.equal(result.ok, true);
    Object.assign(effective, result.state);
  }
  const result = planAssetRetirement(effective, source, { id: flora.at(-1).id, category: 'flora' });
  assert.equal(result.ok, false);
  assert.match(result.issues[0].message, /Publish a replacement first/);
});

test('released assets retire only from the new snapshot and already-retired releases are no-ops', async (t) => {
  const { publisher, read } = await fixture(t);
  const before = await read();
  const already = await publisher.retire({ id: 'cockpit-striker', category: 'cockpits' });
  assert.equal(already.unchanged, true);
  assert.deepEqual(await read(), before);
  const result = await publisher.retire({ id: 'rock-fieldstone', category: 'rocks' });
  assert.equal(result.ok, true);
  const after = await read();
  assert.deepEqual(after.records, before.records);
  assert.ok(!loadAssetCatalogue(after.currentVersion, [...official, ...after.records], after)
    .some((record) => record.id === 'rock-fieldstone'));
  for (const version of Object.keys(RELEASED_ASSET_SNAPSHOTS))
    assert.deepEqual(loadAssetCatalogue(version, [...official, ...after.records], after), loadAssetCatalogue(version));
});

test('failed retirement write preserves the catalogue and releases the shared lock for retry', async (t) => {
  let fail = false;
  const io = {
    ...fs,
    rename: (...args) => {
      if (fail) throw new Error('Injected retirement failure');
      return fs.rename(...args);
    },
  };
  const { publisher, read, filename } = await fixture(t, io);
  const document = design('rocks');
  await publisher.publish(document, settings('rocks'));
  const before = await read();
  fail = true;
  await assert.rejects(publisher.retire({ id: document.id, category: 'rocks' }), /previous catalogue is unchanged/);
  assert.deepEqual(await read(), before);
  await assert.rejects(fs.stat(`${filename}.pending`), { code: 'ENOENT' });
  await assert.rejects(fs.stat(`${filename}.lock`), { code: 'ENOENT' });
  fail = false;
  assert.equal((await publisher.retire({ id: document.id, category: 'rocks' })).ok, true);
});

test('revision appends a record and snapshot, while every old saved catalogue stays identical', async (t) => {
  const { publisher, read } = await fixture(t);
  const document = design('rocks');
  await publisher.publish(document, settings('rocks'));
  const before = await read();
  const oldCatalogue = loadAssetCatalogue(
    before.currentVersion,
    [...official, ...before.records],
    before,
  );
  document.parts[0].color = '#123456';
  const result = await publisher.publish(document, settings('rocks', true));
  const after = await read();
  assert.equal(result.recordVersion, '2');
  assert.deepEqual(
    after.records.slice(0, before.records.length),
    before.records,
  );
  assert.deepEqual(
    after.snapshots[before.currentVersion],
    before.snapshots[before.currentVersion],
  );
  assert.deepEqual(
    loadAssetCatalogue(
      before.currentVersion,
      [...official, ...after.records],
      after,
    ),
    oldCatalogue,
  );
  assert.ok(
    Object.hasOwn(after.snapshots[after.currentVersion], `${document.id}@2`),
  );
  assert.ok(
    !Object.hasOwn(after.snapshots[after.currentVersion], `${document.id}@1`),
  );
  for (const version of Object.keys(RELEASED_ASSET_SNAPSHOTS))
    assert.deepEqual(
      loadAssetCatalogue(version, [...official, ...after.records], after),
      loadAssetCatalogue(version),
    );
  assert.deepEqual(
    loadAssetCatalogue('0', [...official, ...after.records], after),
    [],
  );
  const corrupt = structuredClone(after);
  corrupt.records[0].document.parts[0].color = '#ffffff';
  assert.throws(
    () => validatePublishingCatalogue(corrupt, official),
    /changed or is incompatible/,
  );
  corrupt.snapshots['7'] = {};
  assert.throws(
    () => validatePublishingCatalogue(corrupt, official),
    /released snapshot/,
  );
});

test('explicit color policies publish as append-only revisions for all supported categories', async (t) => {
  const { publisher, read } = await fixture(t);
  for (const category of ['ships', 'rocks', 'flora', 'cockpits']) {
    const document = design(category);
    const on = { ...settings(category), preserveAuthoredColors: true };
    const first = await publisher.publish(document, on);
    assert.equal(first.ok, true);
    const before = await read();
    const old = loadAssetCatalogue(first.catalogueVersion, [...official, ...before.records], before);
    const second = await publisher.publish(document, {
      ...on, preserveAuthoredColors: false, updateExisting: true,
    });
    assert.equal(second.recordVersion, '2');
    const after = await read();
    assert.deepEqual(loadAssetCatalogue(first.catalogueVersion, [...official, ...after.records], after), old);
    assert.equal(after.records.at(-1).compatibility.preserveAuthoredColors, false);
    const invalid = await publisher.publish(document, { ...on, preserveAuthoredColors: 1 });
    assert.equal(invalid.ok, false);
    assert.deepEqual(await read(), after);
  }
});

test('duplicate IDs require explicit revision approval; wrong categories and invalid input never write', async (t) => {
  const { publisher, read } = await fixture(t);
  const document = design('rocks');
  await publisher.publish(document, settings('rocks'));
  const before = await read();
  assert.match(
    (await publisher.publish(document, settings('rocks'))).issues[0].message,
    /already registered/,
  );
  const collision = design('flora');
  collision.id = document.id;
  assert.match(
    (await publisher.publish(collision, settings('flora', true))).issues[0]
      .message,
    /different asset category/,
  );
  document.parts[0].color = 'execute()';
  assert.equal(
    (await publisher.publish(document, settings('rocks', true))).ok,
    false,
  );
  assert.equal((await publisher.publish(null, {})).ok, false);
  assert.equal(
    (
      await publisher.publish(design('flora'), {
        ...settings('flora'),
        path: 'elsewhere',
      })
    ).ok,
    false,
  );
  assert.deepEqual(await read(), before);
});

test('all actionable multipart errors identify their parts and geometry uses game bounds', () => {
  const rock = design('rocks');
  rock.parts[0].position = [6, 7, 8];
  rock.parts[0].scale = [3, 4, 5];
  const report = inspectAssetPublication(rock, settings('rocks'));
  assert.ok(report.issues.length >= 6);
  assert.ok(report.issues.every((issue) => issue.partId === rock.parts[0].id));
  const flora = design('flora');
  for (const part of flora.parts) part.position[1] += 1;
  assert.match(
    inspectAssetPublication(flora, settings('flora')).issues[0].message,
    /ground plane/,
  );
  const thin = design('rocks');
  thin.parts = [thin.parts.find((part) => part.type === 'rock')];
  Object.assign(thin.parts[0], {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [0.01, 1, 1],
    attachment: null,
  });
  assert.equal(inspectAssetPublication(thin, settings('rocks')).record, null);
});

test('cockpits require manual family review, reject unsupported families and list clearance conflicts', () => {
  const cockpit = design('cockpits');
  for (const change of [
    { reviewed: false },
    { shipFamilies: [] },
    { shipFamilies: ['unknown'] },
    { shipFamilies: ['articulated-striker', 'articulated-striker'] },
  ])
    assert.equal(
      inspectAssetPublication(cockpit, { ...settings('cockpits'), ...change })
        .record,
      null,
    );
  cockpit.parts[0].position = [0, 0, -1];
  const report = inspectAssetPublication(cockpit, settings('cockpits'));
  assert.ok(
    report.issues.some((issue) => issue.partId === cockpit.parts[0].id),
  );
  for (const category of ['ships', 'stations']) {
    const document = structuredClone(
      official.find((asset) => asset.category === category).document,
    );
    assert.equal(
      inspectAssetPublication(document, { usage: '', updateExisting: false })
        .record,
      null,
    );
  }
});

for (const stage of ['write', 'sync', 'rename']) {
  test(`failed ${stage} preserves committed data and permits retry`, async (t) => {
    let fail = true;
    const io = {
      ...fs,
      async open(filename, ...args) {
        const handle = await fs.open(filename, ...args);
        if (!filename.endsWith('.pending')) return handle;
        return {
          close: () => handle.close(),
          writeFile: (...values) => {
            if (fail && stage === 'write')
              throw new Error('Injected write failure');
            return handle.writeFile(...values);
          },
          sync: () => {
            if (fail && stage === 'sync')
              throw new Error('Injected sync failure');
            return handle.sync();
          },
        };
      },
      rename: (...args) => {
        if (fail && stage === 'rename')
          throw new Error('Injected rename failure');
        return fs.rename(...args);
      },
    };
    const { publisher, read, filename } = await fixture(t, io);
    await assert.rejects(
      publisher.publish(design('rocks'), settings('rocks')),
      /previous catalogue is unchanged/,
    );
    assert.deepEqual(await read(), initial);
    await assert.rejects(fs.stat(`${filename}.pending`), { code: 'ENOENT' });
    await assert.rejects(fs.stat(`${filename}.lock`), { code: 'ENOENT' });
    fail = false;
    assert.equal(
      (await publisher.publish(design('rocks'), settings('rocks'))).ok,
      true,
    );
  });
}

test('recovery discards uncommitted data, rejects a live lock and never repairs a corrupt committed catalogue silently', async (t) => {
  const { publisher, read, filename } = await fixture(t);
  await fs.writeFile(`${filename}.pending`, '{"interrupted":');
  const status = await publisher.status();
  assert.match(status.warnings.join(' '), /uncommitted interrupted write/);
  assert.deepEqual(await read(), initial);
  await fs.writeFile(`${filename}.lock`, String(process.pid));
  await assert.rejects(publisher.status(), /holds the catalogue lock/);
  await fs.unlink(`${filename}.lock`);
  await fs.writeFile(filename, '{broken');
  await fs.writeFile(`${filename}.pending`, '{}');
  await assert.rejects(publisher.status(), SyntaxError);
  assert.equal(await fs.readFile(`${filename}.pending`, 'utf8'), '{}');
});

test('dead-process recovery preserves committed snapshots and retries an interrupted publication', async (t) => {
  const { publisher, read, filename } = await fixture(t);
  const owner = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', 'process.exit(0)'], {
      windowsHide: true,
    });
    child.on('error', reject);
    child.on('exit', () => resolve(child.pid));
  });
  await fs.writeFile(`${filename}.lock`, String(owner));
  await fs.writeFile(`${filename}.pending`, '{"incomplete":');
  const result = await publisher.publish(design('flora'), settings('flora'));
  assert.equal(result.ok, true);
  assert.match(
    result.warnings.join(' '),
    /Recovered an interrupted publishing session/,
  );
  assert.match(result.warnings.join(' '), /uncommitted interrupted write/);
  assert.equal((await read()).records.length, initial.records.length + 1);
  await assert.rejects(fs.stat(`${filename}.lock.recovery`), {
    code: 'ENOENT',
  });
});

test('incomplete recovery metadata blocks writes with explicit recovery instructions', async (t) => {
  const { publisher, read, filename } = await fixture(t);
  await fs.writeFile(`${filename}.lock`, '');
  await assert.rejects(publisher.status(), /lock is incomplete/);
  assert.deepEqual(await read(), initial);
  await fs.writeFile(`${filename}.lock.recovery`, '');
  await assert.rejects(
    publisher.publish(design('rocks'), settings('rocks')),
    /removing officialCatalogue.json.lock.recovery/,
  );
  assert.deepEqual(await read(), initial);
});

test('separate publisher instances cannot race or lose an update', async (t) => {
  const { root, publisher, read } = await fixture(t);
  const other = createAssetPublisher({ sourceRoot: root, isPackaged: false });
  const results = await Promise.allSettled([
    publisher.publish(design('rocks'), settings('rocks')),
    other.publish(design('flora'), settings('flora')),
  ]);
  assert.equal(
    results.filter((result) => result.status === 'fulfilled').length,
    1,
  );
  const failedCategory = results[0].status === 'rejected' ? 'rocks' : 'flora';
  assert.equal(
    (await publisher.publish(design(failedCategory), settings(failedCategory)))
      .ok,
    true,
  );
  assert.equal((await read()).records.length, initial.records.length + 2);
});

test('packaged restriction precedes filesystem access and renderer exposes only narrow publish IPC', async () => {
  const publisher = createAssetPublisher({
    sourceRoot: 'Z:\\unwritable',
    isPackaged: true,
    io: new Proxy(
      {},
      {
        get() {
          throw new Error('Filesystem touched');
        },
      },
    ),
  });
  assert.equal((await publisher.status()).available, false);
  await assert.rejects(
    publisher.publish(design('rocks'), settings('rocks')),
    /only in development/,
  );
  await assert.rejects(publisher.retire({ id: 'rock-fieldstone', category: 'rocks' }), /only in development/);
  const main = await fs.readFile(
    new URL('../src/main.js', import.meta.url),
    'utf8',
  );
  const preload = await fs.readFile(
    new URL('../src/preload.js', import.meta.url),
    'utf8',
  );
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /senderFrame !== assetWindow.webContents.mainFrame/);
  assert.match(
    preload,
    /publish: \(document, settings\) =>\s+ipcRenderer.invoke\('assets:publish', document, settings\)/,
  );
  assert.match(main, /ipcMain.handle\('assets:retire',[\s\S]*?requireAssetWindow\(event\)/);
  assert.match(preload, /retire: \(request\) => ipcRenderer.invoke\('assets:retire', request\)/);
});

test('editor disables unsupported publishing and collects only explicitly checked ship families', () => {
  const button = {};
  const fields = Object.fromEntries(
    [
      'publish-usage',
      'publish-id',
      'publish-cockpit',
      'publish-update',
      'publish-reviewed',
      'publish-families',
      'publish-ship',
      'publish-ship-family',
      'publish-colors',
      'publish-preserve-colors',
    ].map((key) => [
      key,
      {
        value: 'ship-cockpit-v1',
        checked: true,
        replaceChildren() {},
        querySelectorAll: () => [{ dataset: { shipFamily: 'delta' } }],
      },
    ]),
  );
  const editor = {
    design: design('cockpits'),
    publishAvailable: true,
    publishing: false,
    refreshRetirement() {},
    field: (name) => fields[name],
    container: { querySelector: () => button },
  };
  assert.deepEqual(
    AssetEditor.prototype.publicationSettings.call(editor).shipFamilies,
    ['delta'],
  );
  const original = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  try {
    AssetEditor.prototype.refreshPublishing.call(editor);
    assert.equal(button.disabled, false);
    editor.design.category = 'ships';
    AssetEditor.prototype.refreshPublishing.call(editor);
    assert.equal(button.disabled, false);
    editor.design.category = 'stations';
    AssetEditor.prototype.refreshPublishing.call(editor);
    assert.equal(button.disabled, true);
    editor.design.category = 'rocks';
    editor.publishAvailable = false;
    AssetEditor.prototype.refreshPublishing.call(editor);
    assert.equal(button.disabled, true);
  } finally {
    globalThis.document = original;
  }
});

test('editor retirement names the item, honors cancellation and reports already-retired items without IPC', async () => {
  const previousWindow = globalThis.window;
  const previousConfirm = globalThis.confirm;
  const asset = { id: 'retire-rock', category: 'rocks', name: 'Named Rock', retired: false };
  const calls = [];
  const messages = [];
  let prompt;
  globalThis.confirm = (text) => { prompt = text; return false; };
  globalThis.window = { assetFiles: { retire: async (request) => {
    calls.push(request);
    return { ok: true, catalogueVersion: '9' };
  } } };
  const editor = {
    design: design('rocks'), publishAvailable: true, publishing: false,
    publishedAssets: [asset], field: () => ({ value: asset.id }),
    status: (text) => messages.push(text), refreshPublishing() {},
    showPublicationIssues() {}, checkPublishing: async () => {},
    abort: { signal: { aborted: false } },
  };
  const event = { target: { closest: () => ({ dataset: { action: 'retire' } }) } };
  const before = structuredClone(editor.design);
  try {
    await AssetEditor.prototype.click.call(editor, event);
    assert.match(prompt, /Named Rock/);
    assert.match(prompt, /future NEW GAMES/);
    assert.match(prompt, /existing saves/);
    assert.match(prompt, /design file/);
    assert.equal(calls.length, 0);
    globalThis.confirm = () => true;
    await AssetEditor.prototype.click.call(editor, event);
    assert.deepEqual(calls, [{ id: asset.id, category: 'rocks' }]);
    assert.match(messages.at(-1), /Retired.*Named Rock/);
    asset.retired = true;
    await AssetEditor.prototype.click.call(editor, event);
    assert.equal(calls.length, 1);
    assert.match(messages.at(-1), /already retired/);
    assert.deepEqual(editor.design, before);
    editor.publishAvailable = false;
    await AssetEditor.prototype.click.call(editor, event);
    assert.equal(calls.length, 1);
    assert.match(messages.at(-1), /only in Electron development/);
  } finally {
    globalThis.window = previousWindow;
    globalThis.confirm = previousConfirm;
  }
});

test('catalogue browser returns latest released complete designs and retired records without writing', async (t) => {
  const { publisher, read, filename } = await fixture(t);
  const document = design('rocks');
  await publisher.publish(document, { ...settings('rocks'), preserveAuthoredColors: false });
  document.parts[0].color = '#123456';
  await publisher.publish(document, { ...settings('rocks', true), preserveAuthoredColors: false });
  await publisher.retire({ id: document.id, category: 'rocks' });
  const before = await read();
  const bytes = await fs.readFile(filename, 'utf8');
  const result = await publisher.browse();
  const entries = result.entries.filter((entry) => entry.id === document.id);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].record.version, '2');
  assert.deepEqual(entries[0].record.document, document);
  assert.equal(entries[0].retired, true);
  assert.equal(entries[0].canRepublish, true);
  assert.equal(entries[0].record.compatibility.preserveAuthoredColors, false);
  assert.ok(result.entries.every((entry) => entry.record.document.kind === 'design'));
  assert.ok(result.unsupported.some((entry) => /Reusable part/.test(entry.reason)));
  assert.ok(result.unsupported.some((entry) => /No released editor document/.test(entry.reason)));
  assert.deepEqual(await read(), before);
  assert.equal(await fs.readFile(filename, 'utf8'), bytes);
  entries[0].record.document.name = 'Changed browser copy';
  assert.deepEqual(await read(), before);
});

for (const category of ['ships', 'rocks', 'flora', 'cockpits']) {
  test(`catalogue browser ${category} revisions preserve old snapshots and require explicit ownership`, async (t) => {
    const { publisher, read } = await fixture(t);
    const document = design(category);
    const published = await publisher.publish(document, {
      ...settings(category), preserveAuthoredColors: false,
    });
    const before = await read();
    const entry = (await publisher.browse()).entries.find((item) => item.id === document.id);
    const loaded = structuredClone(entry.record.document);
    const restored = cataloguePublicationSettings(entry.record);
    assert.equal(restored.updateExisting, false);
    assert.equal(restored.preserveAuthoredColors, false);
    if (category === 'cockpits') {
      assert.equal(restored.reviewed, false);
      assert.deepEqual(restored.shipFamilies, ['articulated-striker']);
    }
    loaded.parts[0].color = '#123456';
    const reviewed = { ...restored, ...(category === 'cockpits' ? { reviewed: true } : {}) };
    assert.equal((await publisher.publish(loaded, reviewed)).ok, false);
    assert.deepEqual(await read(), before);
    const revised = await publisher.publish(loaded, { ...reviewed, updateExisting: true });
    assert.equal(revised.recordVersion, '2');
    const after = await read();
    assert.deepEqual(after.records.at(-1).document, loaded);
    assert.deepEqual(loadAssetCatalogue(published.catalogueVersion, [...official, ...after.records], after),
      loadAssetCatalogue(published.catalogueVersion, [...official, ...before.records], before));
    assert.deepEqual(after.snapshots[published.catalogueVersion], before.snapshots[published.catalogueVersion]);
  });
}

test('catalogue browser rejects packaged access before filesystem use and uses window-guarded IPC', async () => {
  const publisher = createAssetPublisher({
    sourceRoot: 'Z:\\unwritable', isPackaged: true,
    io: new Proxy({}, { get() { throw new Error('Filesystem touched'); } }),
  });
  await assert.rejects(publisher.browse(), /only in development/);
  const main = await fs.readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const preload = await fs.readFile(new URL('../src/preload.js', import.meta.url), 'utf8');
  assert.match(main, /ipcMain.handle\('assets:catalogue',[\s\S]*?requireAssetWindow\(event\)/);
  assert.match(preload, /browse: \(\) => ipcRenderer.invoke\('assets:catalogue'\)/);
});
