import {
  assetFingerprint,
  inspectMultipartAsset,
  validateAssetRecord,
} from './assetCatalogue.js';
import { validateDocument } from '../editor/design.js';
import { inspectCockpitDesign } from '../ships/cockpitDesign.js';
import { SHIP_FAMILIES } from '../ships/shipGenerator.js';
import { createCatalogueRockGeometry } from '../planets/planetaryCatalogueRocks.js';
import { createCatalogueFloraGeometry } from '../planets/planetaryFloraRenderer.js';

export const OFFICIAL_PACKAGE_ID = '32x-space-official';
export const PUBLISH_CATEGORIES = ['rocks', 'flora', 'cockpits'];
export const REVIEWABLE_SHIP_FAMILIES = SHIP_FAMILIES;

/** Only existing generator contracts are offered; no implicit ship approval. */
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
    add('Ships and stations are not supported by gameplay publishing.');
  const cockpit = document.category === 'cockpits';
  const expected = cockpit
    ? 'reviewed,shipFamilies,updateExisting,usage'
    : 'updateExisting,usage';
  if (
    !settings ||
    typeof settings !== 'object' ||
    Array.isArray(settings) ||
    Object.keys(settings).sort().join(',') !== expected ||
    typeof settings.updateExisting !== 'boolean'
  ) {
    add('Invalid publishing settings.');
    return { issues, record: null };
  }
  const usage = {
    rocks: 'surface-rock-v2',
    flora: 'visual-flora-v2',
    cockpits: 'ship-cockpit-v1',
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
