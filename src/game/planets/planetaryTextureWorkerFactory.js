/** Null where module workers are unavailable; bodies then keep plain colours. */
export const createPlanetaryTextureWorker =
  typeof Worker === 'function'
    ? () =>
        new Worker(new URL('./planetaryTextureWorker.js', import.meta.url), {
          type: 'module',
        })
    : null;
