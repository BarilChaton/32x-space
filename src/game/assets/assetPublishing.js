import {
  assetFingerprint,
  loadAssetCatalogue,
  inspectMultipartAsset,
  validateAssetRecord,
} from './assetCatalogue.js';
import { validateDocument } from '../editor/design.js';
import { inspectCockpitDesign } from '../ships/cockpitDesign.js';
import { SHIP_FAMILIES } from '../ships/shipGenerator.js';
import { createCatalogueRockGeometry } from '../planets/planetaryCatalogueRocks.js';
import { createCatalogueFloraGeometry } from '../planets/planetaryFloraRenderer.js';
import { inspectShipExterior } from '../ships/shipExterior.js';

export const OFFICIAL_PACKAGE_ID = '32x-space-official';
export const PUBLISH_CATEGORIES = ['ships', 'rocks', 'flora', 'cockpits'];
export const REVIEWABLE_SHIP_FAMILIES = SHIP_FAMILIES;

/** Restore authored policies without granting ownership or a fresh manual review. */
export function cataloguePublicationSettings(record) {
  const compatibility = record.compatibility;
  return {
    usage: compatibility.usage,
    updateExisting: false,
    ...(Object.hasOwn(compatibility, 'preserveAuthoredColors')
      ? { preserveAuthoredColors: compatibility.preserveAuthoredColors } : {}),
    ...(record.category === 'ships'
      ? { shipFamily: compatibility.shipFamilies?.[0] ?? '' } : {}),
    ...(record.category === 'cockpits'
      ? { reviewed: false, shipFamilies: [...(compatibility.shipFamilies ?? [])] } : {}),
  };
}

/** Latest released editor documents only; legacy procedural data is not a design. */
export function inspectCatalogueBrowser(state, source) {
  const released = new Set(Object.values(state.snapshots).flatMap(Object.keys));
  const active = state.snapshots[state.currentVersion];
  const latest = new Map();
  const unsupported = [];
  for (const record of source) {
    const name = record.document?.name ?? record.name ?? record.id;
    if (!released.has(`${record.id}@${record.version}`) || !record.document) {
      unsupported.push({ name, category: record.category, reason: 'No released editor document; built-in or procedural data cannot be reconstructed here.' });
      continue;
    }
    if (record.document.kind !== 'design') {
      unsupported.push({ name, category: record.category, reason: 'Reusable part, not a complete design. Use the existing part import workflow.' });
      continue;
    }
    validateDocument(record.document);
    const previous = latest.get(record.id);
    if (!previous || BigInt(record.version) > BigInt(previous.version))
      latest.set(record.id, record);
  }
  const entries = [...latest.values()].map((record) => {
    const settings = cataloguePublicationSettings(record);
    const report = inspectAssetPublication(record.document, {
      ...settings, ...(record.category === 'cockpits' ? { reviewed: true } : {}),
    });
    return {
      id: record.id,
      name: record.document.name,
      category: record.category,
      kind: 'published',
      record: structuredClone(record),
      retired: !Object.keys(active).some((key) => key.startsWith(`${record.id}@`)),
      canRepublish: !report.issues.length,
      issues: report.issues,
    };
  }).sort((a, b) => a.record.document.name.localeCompare(b.record.document.name) ||
    a.record.id.localeCompare(b.record.id));
  return { entries, unsupported };
}

/** Remove only current membership; saved catalogue versions remain immutable. */
export function planAssetRetirement(state, source, request) {
  const fail = (message) => ({ ok: false, issues: [{ message, partId: null }] });
  if (
    !request || typeof request !== 'object' || Array.isArray(request) ||
    Object.keys(request).sort().join(',') !== 'category,id' ||
    typeof request.id !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(request.id) ||
    !PUBLISH_CATEGORIES.includes(request.category)
  ) return fail('Invalid retirement request. Choose a published ship, rock, flora or cockpit.');
  const matches = source.filter((record) => record.id === request.id);
  if (!matches.length) return fail('This asset ID has never been published.');
  if (matches.some((record) => record.category !== request.category))
    return fail('This ID belongs to a different asset category.');
  const current = loadAssetCatalogue(state.currentVersion, source, state);
  const asset = current.find((record) => record.id === request.id);
  if (!asset) return {
    ok: true, unchanged: true, assetId: request.id,
    catalogueVersion: state.currentVersion, state,
  };
  const remaining = current.filter((record) => record.id !== request.id);
  if (request.category === 'flora' && !remaining.some((record) =>
    record.category === 'flora' && record.procedural &&
    ['visual-flora-v1', 'visual-flora-v2'].includes(record.compatibility.usage) &&
    record.compatibility.floraAppearanceVersions.includes('3')
  )) return fail('Cannot retire this item: generation requires at least one compatible flora asset. Publish a replacement first.');
  const version = String(BigInt(state.currentVersion) + 1n);
  const snapshot = { ...state.snapshots[state.currentVersion] };
  delete snapshot[`${asset.id}@${asset.version}`];
  return {
    ok: true, unchanged: false, assetId: asset.id, catalogueVersion: version,
    state: {
      ...state, currentVersion: version,
      snapshots: { ...state.snapshots, [version]: snapshot },
    },
  };
}

/** Only supported gameplay contracts are offered; stations remain library-only. */
export function inspectAssetPublication(document, settings) {
  const issues = [];
  const add = (message, partId = null) => {
    if (
      !issues.some(
        (issue) => issue.message === message && issue.partId === partId,
      )
    )
      issues.push({ message, partId });
  };
  try {
    validateDocument(document);
  } catch (error) {
    add(error.message);
    return { issues, record: null };
  }
  if (document.kind !== 'design')
    add('Publish a complete design, not a reusable part.');
  if (!PUBLISH_CATEGORIES.includes(document.category))
    add(
      'Stations are not supported by gameplay publishing: physical interiors, docking and services are required.',
    );
  const cockpit = document.category === 'cockpits';
  const ship = document.category === 'ships';
  const hasColors =
    settings && Object.hasOwn(settings, 'preserveAuthoredColors');
  const expected = [
    'updateExisting',
    'usage',
    ...(cockpit ? ['reviewed', 'shipFamilies'] : []),
    ...(ship ? ['shipFamily'] : []),
    ...(hasColors ? ['preserveAuthoredColors'] : []),
  ].sort().join(',');
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    Object.keys(settings).sort().join(',') !== expected ||
    typeof settings.updateExisting !== 'boolean' ||
    (hasColors && typeof settings.preserveAuthoredColors !== 'boolean') ||
    (ship && !hasColors)
  ) {
    add('Invalid publishing settings.');
    return { issues, record: null };
  }
  const usage = {
    rocks: 'surface-rock-v2',
    flora: 'visual-flora-v2',
    cockpits: 'ship-cockpit-v1',
    ships: 'ship-exterior-v1',
  }[document.category];
  if (settings.usage !== usage)
    add('Choose the supported gameplay usage for this category.');
  if (cockpit && settings.reviewed !== true)
    add(
      'Manually review visibility, free look, sway, HUD readability, boarding and flight for every selected ship family, then acknowledge the review.',
    );
  const record = {
    id: document.id,
    version: '1',
    category: document.category,
    procedural: true,
    compatibility: {
      usage,
      floraAppearanceVersions: document.category === 'flora' ? ['3'] : [],
      ...(cockpit ? { shipFamilies: settings.shipFamilies } : {}),
      ...(ship ? { shipFamilies: [settings.shipFamily] } : {}),
      ...(hasColors
        ? { preserveAuthoredColors: settings.preserveAuthoredColors }
        : {}),
    },
    document: structuredClone(document),
  };
  if (['rocks', 'flora'].includes(document.category)) {
    for (const issue of inspectMultipartAsset(document))
      add(issue.message, issue.partId);
  }
  if (cockpit) {
    try {
      for (const issue of inspectCockpitDesign(document).issues)
        add(issue.message, issue.partId);
    } catch (error) {
      add(error.message);
    }
  }
  if (ship) {
    if (!SHIP_FAMILIES.includes(settings.shipFamily))
      add(
        'Choose a supported procedural ship family. Family controls compatibility and selection, not flight statistics.',
      );
    for (const issue of inspectShipExterior(document).issues)
      add(issue.message, issue.partId);
  }
  try {
    validateAssetRecord(record);
  } catch (error) {
    // The authoritative validator remains the final gate; diagnostics above
    // supplement its first-error API with actionable per-part results.
    if (!issues.length || cockpit) add(error.message);
  }
  if (!issues.length) {
    try {
      const geometry =
        document.category === 'rocks'
          ? createCatalogueRockGeometry(record)
          : document.category === 'flora'
            ? createCatalogueFloraGeometry(record)
            : null;
      geometry?.dispose();
    } catch (error) {
      add(error.message);
    }
  }
  return { issues, record: issues.length ? null : record };
}

/** Pure append-only registration; the caller owns persistence and concurrency. */
export function planAssetPublication(state, source, document, settings) {
  const report = inspectAssetPublication(document, settings);
  if (report.issues.length) return { ok: false, issues: report.issues };
  const matches = source.filter((record) => record.id === document.id);
  if (matches.some((record) => !record.document))
    return {
      ok: false,
      issues: [
        {
          message:
            'This ID collides with an unregistered legacy document. Use a distinct design ID.',
          partId: null,
        },
      ],
    };
  if (matches.some((record) => record.category !== document.category))
    return {
      ok: false,
      issues: [
        {
          message: 'This ID belongs to a different asset category.',
          partId: null,
        },
      ],
    };
  if (matches.length && !settings.updateExisting)
    return {
      ok: false,
      issues: [
        {
          message:
            'This asset ID is already registered. Confirm publishing a revision, or import a design with a distinct ID.',
          partId: null,
        },
      ],
    };
  const latest = matches.reduce(
    (previous, record) =>
      !previous || BigInt(record.version) > BigInt(previous.version)
        ? record
        : previous,
    null,
  );
  const record = report.record;
  record.version = latest?.version ?? '1';
  const key = `${record.id}@${record.version}`;
  const active = state.snapshots[state.currentVersion];
  if (
    latest &&
    assetFingerprint(latest) === assetFingerprint(record) &&
    active?.[key] === assetFingerprint(record)
  ) {
    return {
      ok: true,
      unchanged: true,
      assetId: record.id,
      recordVersion: record.version,
      catalogueVersion: state.currentVersion,
      state,
    };
  }
  if (latest) record.version = String(BigInt(latest.version) + 1n);
  const version = String(BigInt(state.currentVersion) + 1n);
  const snapshot = { ...active };
  for (const existing of Object.keys(snapshot))
    if (existing.startsWith(`${record.id}@`)) delete snapshot[existing];
  snapshot[`${record.id}@${record.version}`] = assetFingerprint(record);
  const next = {
    ...state,
    currentVersion: version,
    records: [...state.records, record],
    snapshots: { ...state.snapshots, [version]: snapshot },
  };
  return {
    ok: true,
    unchanged: false,
    assetId: record.id,
    recordVersion: record.version,
    catalogueVersion: version,
    state: next,
  };
}
