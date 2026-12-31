import records from './officialAssets.json' with { type: 'json' };
import {
  deriveSeed,
  hashSeed,
  SeededRandom,
} from '../../engine/procedural/index.js';
import { CATEGORIES, validateDocument } from '../editor/design.js';
import { SHIP_FAMILIES } from '../ships/shipGenerator.js';
import { validateCockpitDesign } from '../ships/cockpitDesign.js';

export const CURRENT_ASSET_CATALOGUE_VERSION = '7';

// Immutable release snapshots. Never edit an existing snapshot; create a new one.
const SNAPSHOTS = {
  1: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
  },
  2: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
  },
  3: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
    '62776532-4658-4979-a3c3-8cd7b0a87881@1': '80ad91d5',
    'flora-sprig@1': 'b40b0e0c',
  },
  4: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
    '62776532-4658-4979-a3c3-8cd7b0a87881@1': '80ad91d5',
    'flora-sprig@1': 'b40b0e0c',
    'cockpit-striker@1': '7a99293d',
  },
  5: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
    '62776532-4658-4979-a3c3-8cd7b0a87881@1': '80ad91d5',
    'flora-sprig@1': 'b40b0e0c',
    'cockpit-striker@1': '7a99293d',
    '0296a58e-c31a-4cfc-b1e3-abec6216bcf5@1': 'e8fbbf5b',
  },
  6: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
    '62776532-4658-4979-a3c3-8cd7b0a87881@1': '80ad91d5',
    'flora-sprig@1': 'b40b0e0c',
    'cockpit-striker@1': '7a99293d',
    '0296a58e-c31a-4cfc-b1e3-abec6216bcf5@2': 'c7541237',
  },
  7: {
    'flora-stemleaf@1': 'a7518c82',
    'flora-part-sample@1': '83e48313',
    'ship-sample@1': 'a94f3e00',
    'rock-sample@1': '42ba2b5e',
    'station-sample@1': 'e255c8a1',
    'cockpit-sample@1': '4010ca39',
    'rock-fieldstone@1': 'c9867c0c',
    '62776532-4658-4979-a3c3-8cd7b0a87881@1': '80ad91d5',
    'flora-sprig@1': 'b40b0e0c',
    '0296a58e-c31a-4cfc-b1e3-abec6216bcf5@3': '1cc13621',
  },
};

function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sorted(value[key])]),
    );
  return value;
}

/** Detect accidental edits to a published snapshot; not a security signature. */
export function assetFingerprint(record) {
  return hashSeed(JSON.stringify(sorted(record)))
    .toString(16)
    .padStart(8, '0');
}

export function validateAssetRecord(record) {
  if (
    !record ||
    typeof record !== 'object' ||
    Array.isArray(record) ||
    Object.keys(record).sort().join(',') !==
    'category,compatibility,document,id,procedural,version' ||
    typeof record.id !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(record.id) ||
    typeof record.version !== 'string' ||
    !/^[1-9][0-9]*$/.test(record.version) ||
    !Object.hasOwn(CATEGORIES, record.category) ||
    typeof record.procedural !== 'boolean'
  ) {
    throw new TypeError('Invalid official asset record.');
  }
  const compatibility = record.compatibility;
  const cockpitUsage = compatibility?.usage === 'ship-cockpit-v1';
  if (
    !compatibility ||
    typeof compatibility !== 'object' ||
    Array.isArray(compatibility) ||
    Object.keys(compatibility).sort().join(',') !==
    (cockpitUsage
      ? 'floraAppearanceVersions,shipFamilies,usage'
      : 'floraAppearanceVersions,usage') ||
    ![
      'library-only',
      'visual-flora-v1',
      'visual-flora-v2',
      'surface-rock-v1',
      'surface-rock-v2',
      'ship-cockpit-v1',
    ].includes(compatibility.usage) ||
    !Array.isArray(compatibility.floraAppearanceVersions) ||
    compatibility.floraAppearanceVersions.some((version) => version !== '3') ||
    new Set(compatibility.floraAppearanceVersions).size !==
    compatibility.floraAppearanceVersions.length
  ) {
    throw new TypeError(`Invalid compatibility rules for ${record.id}.`);
  }
  validateDocument(record.document);
  if (
    record.document.id !== record.id ||
    record.document.category !== record.category
  ) {
    throw new TypeError(
      `Document identity or category mismatch for ${record.id}.`,
    );
  }
  if (record.procedural) {
    if (cockpitUsage) {
      if (
        record.category !== 'cockpits' ||
        compatibility.floraAppearanceVersions.length ||
        !Array.isArray(compatibility.shipFamilies) ||
        !compatibility.shipFamilies.length ||
        new Set(compatibility.shipFamilies).size !==
        compatibility.shipFamilies.length ||
        compatibility.shipFamilies.some(
          (family) => !SHIP_FAMILIES.includes(family),
        )
      )
        throw new TypeError(
          `Invalid explicitly validated cockpit ship families for ${record.id}.`,
        );
      validateCockpitDesign(record.document);
      return record;
    }
    if (
      (record.category === 'rocks' &&
        compatibility.usage === 'surface-rock-v2' &&
        compatibility.floraAppearanceVersions.length === 0) ||
      (record.category === 'flora' &&
        compatibility.usage === 'visual-flora-v2' &&
        compatibility.floraAppearanceVersions.length > 0)
    ) {
      const parts = record.document.parts;
      if (
        record.document.kind !== 'design' ||
        parts.length < 1 ||
        parts.length > 8 ||
        (record.category === 'rocks' &&
          !parts.some((part) => part.type === 'rock')) ||
        parts.some(
          (part) =>
            part.position.some((value) => Math.abs(value) > 5) ||
            part.scale.some((value) => value > 2) ||
            ['width', 'height', 'length'].some((key) => part.shape[key] > 5) ||
            part.shape.taper > 2 ||
            Math.abs(part.shape.angle) > 45,
        )
      ) {
        throw new RangeError(
          `Multipart asset ${record.id} exceeds design limits or lacks a rock base.`,
        );
      }
      return;
    }
    if (
      record.category === 'rocks' &&
      record.document.kind === 'design' &&
      compatibility.usage === 'surface-rock-v1' &&
      compatibility.floraAppearanceVersions.length === 0
    ) {
      const parts = record.document.parts;
      if (
        parts.length !== 1 ||
        parts[0].type !== 'rock' ||
        parts[0].attachment !== null ||
        parts[0].position.some((value) => value !== 0) ||
        parts[0].rotation.some((value) => value !== 0) ||
        parts[0].scale.some((value) => value !== 1)
      ) {
        throw new TypeError(
          `Rock asset ${record.id} must be a centered, untransformed rock part.`,
        );
      }
      return;
    }
    if (
      record.category !== 'flora' ||
      record.document.kind !== 'design' ||
      compatibility.usage !== 'visual-flora-v1' ||
      compatibility.floraAppearanceVersions.length === 0
    ) {
      throw new TypeError(
        `Asset ${record.id} is not approved for procedural use.`,
      );
    }
    const parts = record.document.parts;
    if (
      !parts.length ||
      parts.length > 8 ||
      parts.filter((part) => !part.attachment).length !== 1 ||
      parts.some(
        (part) =>
          part.position.some((value) => Math.abs(value) > 3) ||
          part.scale.some((value) => value > 1.5) ||
          ['width', 'height', 'length'].some((key) => part.shape[key] > 3) ||
          part.shape.taper > 2 ||
          Math.abs(part.shape.angle) > 30,
      )
    ) {
      throw new RangeError(
        `Flora asset ${record.id} exceeds visual-use limits or is disconnected.`,
      );
    }
  } else if (
    compatibility.usage !== 'library-only' ||
    compatibility.floraAppearanceVersions.length
  ) {
    throw new TypeError(
      `Disabled asset ${record.id} must use library-only compatibility.`,
    );
  }
}

/** Resolve and verify a frozen release. Extra records cannot alter an old release. */
export function loadAssetCatalogue(version, source = records) {
  if (version === '0') return [];
  if (!Object.hasOwn(SNAPSHOTS, version))
    throw new RangeError(
      `Unsupported official asset catalogue version: ${version}.`,
    );
  const snapshot = SNAPSHOTS[version];
  if (!Array.isArray(source))
    throw new TypeError('Official asset catalogue must be an array.');
  const byKey = new Map();
  for (const record of source) {
    const key = `${record?.id}@${record?.version}`;
    if (byKey.has(key))
      throw new TypeError(`Duplicate official asset: ${key}.`);
    byKey.set(key, record);
  }
  return Object.keys(snapshot)
    .sort()
    .map((key) => {
      const record = byKey.get(key);
      if (!record)
        throw new Error(
          `Missing official asset ${key} required by catalogue ${version}.`,
        );
      validateAssetRecord(record);
      if (assetFingerprint(record) !== snapshot[key]) {
        throw new Error(
          `Official asset ${key} has changed or is incompatible with catalogue ${version}.`,
        );
      }
      return structuredClone(record);
    });
}

/** Legacy saves have no catalogue field; explicit invalid versions are errors. */
export function savedAssetCatalogueVersion(
  manifestVersions,
  navigationVersions,
) {
  const version = Object.hasOwn(manifestVersions, 'assetCatalogue')
    ? manifestVersions.assetCatalogue
    : '0';
  const navigationVersion =
    navigationVersions && Object.hasOwn(navigationVersions, 'assetCatalogue')
      ? navigationVersions.assetCatalogue
      : '0';
  if (version !== navigationVersion)
    throw new Error('Saved asset catalogue version is inconsistent.');
  loadAssetCatalogue(version);
  return version;
}

/** A separate seed stream and sorted snapshot make selection independent of visit order. */
export function selectCatalogueAsset(
  catalogue,
  category,
  seed,
  stableId,
  context = {},
) {
  if (
    !Object.hasOwn(CATEGORIES, category) ||
    typeof stableId !== 'string' ||
    !stableId
  ) {
    throw new TypeError(
      'Asset selection requires a category and stable object ID.',
    );
  }
  const candidates = catalogue
    .filter(
      (record) =>
        record.category === category &&
        record.procedural &&
        ((category === 'flora' &&
          ['visual-flora-v1', 'visual-flora-v2'].includes(
            record.compatibility.usage,
          ) &&
          record.compatibility.floraAppearanceVersions.includes(
            context.floraAppearanceVersion,
          )) ||
          (category === 'rocks' &&
            ((record.compatibility.usage === 'surface-rock-v1' &&
              ['1', '2'].includes(context.surfaceRockVersion)) ||
              (record.compatibility.usage === 'surface-rock-v2' &&
                context.surfaceRockVersion === '2'))) ||
          (category === 'cockpits' &&
            record.compatibility.usage === 'ship-cockpit-v1' &&
            record.compatibility.shipFamilies.includes(context.shipFamily))),
    )
    .sort((a, b) =>
      a.id < b.id
        ? -1
        : a.id > b.id
          ? 1
          : a.version < b.version
            ? -1
            : a.version > b.version
              ? 1
              : 0,
    );
  if (!candidates.length)
    throw new Error(
      `No compatible enabled ${category} asset in the official catalogue.`,
    );
  return new SeededRandom(
    deriveSeed(seed, 'official-asset-selection-v1', stableId),
  ).pick(candidates);
}

/** No match intentionally retains the built-in cockpit, including catalogues 0–3. */
export function selectShipCockpit(catalogue, shipDesign) {
  if (!SHIP_FAMILIES.includes(shipDesign?.family) || shipDesign.version !== 1)
    throw new TypeError(
      'Cockpit selection requires a supported version-1 generated ship family.',
    );
  const compatible = catalogue.filter(
    (record) =>
      record.category === 'cockpits' &&
      record.procedural &&
      record.compatibility.usage === 'ship-cockpit-v1',
  );
  compatible.forEach(validateAssetRecord);
  if (
    !compatible.some((record) =>
      record.compatibility.shipFamilies.includes(shipDesign.family),
    )
  )
    return null;
  return selectCatalogueAsset(
    compatible,
    'cockpits',
    shipDesign.seed,
    `ship:${shipDesign.family}:${String(shipDesign.seed)}`,
    { shipFamily: shipDesign.family },
  );
}
