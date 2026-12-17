/** Defaults can be overridden with the Engine constructor's config option. */
export const DEFAULT_ENGINE_CONFIG = Object.freeze({
  fixedTimeStep: 1 / 60,
  maximumFrameDelta: 0.25,
  fpsUpdateInterval: 500,
  camera: Object.freeze({
    fieldOfView: 70,
    nearPlane: 0.1,
    farPlane: 1000,
    initialPosition: Object.freeze([0, 0, 6]),
  }),
  renderer: Object.freeze({
    logarithmicDepthBuffer: true,
  }),
  retro: Object.freeze({
    enabled: true,
    internalHeight: 270,
  }),
});
