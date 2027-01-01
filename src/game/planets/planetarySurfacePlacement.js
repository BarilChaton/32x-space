export const SURFACE_PLACEMENT_VERSION = '2';
export const LEGACY_SURFACE_PLACEMENT_VERSION = '1';

/** Unversioned saves used the original surface placement rules. */
export function validateSurfacePlacementVersion(version) {
  if (!['1', SURFACE_PLACEMENT_VERSION].includes(version)) {
    throw new RangeError(`Unsupported surface placement version: ${version}`);
  }
  return version;
}

/** Resolves and validates the placement version recorded in a save. */
export function savedSurfacePlacementVersion(manifest, navigation) {
  const version =
    manifest && Object.hasOwn(manifest, 'surfacePlacement')
      ? manifest.surfacePlacement
      : LEGACY_SURFACE_PLACEMENT_VERSION;
  const navigationVersion =
    navigation && Object.hasOwn(navigation, 'surfacePlacement')
      ? navigation.surfacePlacement
      : LEGACY_SURFACE_PLACEMENT_VERSION;
  if (version !== navigationVersion) {
    throw new Error('Saved surface placement version is inconsistent.');
  }
  return validateSurfacePlacementVersion(version);
}

/** Local concavity from four height samples; no water flow is simulated. */
export function sampleSurfaceShelter(
  direction,
  radiusMetres,
  sampleHeight,
  height,
) {
  const up = direction;
  const tangent =
    Math.abs(up[1]) < 0.9 ? [-up[2], 0, up[0]] : [0, up[2], -up[1]];
  const length = Math.hypot(...tangent);
  const t = tangent.map((value) => value / length);
  const b = [
    up[1] * t[2] - up[2] * t[1],
    up[2] * t[0] - up[0] * t[2],
    up[0] * t[1] - up[1] * t[0],
  ];
  let sum = 0;
  for (const axis of [t, b]) {
    for (const sign of [-1, 1]) {
      const point = up.map(
        (value, index) => value + (sign * 20 * axis[index]) / radiusMetres,
      );
      const magnitude = Math.hypot(...point);
      sum += sampleHeight(point.map((value) => value / magnitude));
    }
  }
  return Math.max(0, Math.min(1, 0.5 + (sum / 4 - height) / 4));
}
