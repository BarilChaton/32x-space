# AGENTS.md

## Project

- 32X Space is a vanilla JavaScript ES-module, offline single-player 3D game
  using Three.js, Rapier, Electron, Vite, HTML, CSS and GLSL.
- The reusable engine is in `src/engine/`; game rules and generation are in
  `src/game/`; technical demonstrations are in `src/demos/`; Electron main,
  preload and renderer entry points are in `src/main.js`, `src/preload.js`,
  and `src/renderer.js`.
- Engine modules must not import game or demo modules. Use direct imports from
  responsibility folders; do not add pass-through barrels.
- The configured universe contains 2,500 star systems. New games use a seed;
  generation is deterministic for the same seed, configuration and generator
  version.
- Preserve existing save compatibility and stable IDs. Do not serialize
  generated meshes, Three.js objects, Rapier handles, workers or runtime caches.
  Regenerate deterministic content and apply versioned world deltas after load.
- Keep simulation on fixed steps and rendering/camera smoothing independent.
  The engine default fixed timestep is 1/60 second.
- Keep Electron context isolation enabled and keep Node.js filesystem access in
  the main process. The renderer uses the restricted preload bridge for saves.

## Working changes

- Inspect `git status` and relevant implementation/documentation before editing.
  Preserve existing uncommitted work.
- Make focused, maintainable changes. Use descriptive names and focused
  functions; comment only reasoning that is not obvious. Match existing JavaScript
  style and import conventions.
- Place reusable deterministic math in `src/engine/procedural/`, planet and
  moon descriptors in `src/game/planets/`, navigation logic in
  `src/game/navigation/`, and game-owned travel in `src/game/travel/`.
- Keep worker entries beside their factories and resolve module workers with
  `new URL('./workerName.js', import.meta.url)`.
- Preserve physical-scale transforms and astronomical coordinates. Dispose
  resources through the existing ownership lifecycle.
- Never use `Math.random()` for deterministic generation. Never silently change
  or regenerate established save content.

## Investigation and verification

- Keep investigations and tool use limited to the requested task.
- Run only the smallest relevant focused test or build. Do not run broad suites,
  baseline comparisons, repeated probes, profiling or benchmarks unless
  explicitly requested.
- Report unrelated failures and do not investigate them further unless asked.
- Report what was verified and what remains unverified.
- Do not commit or push unless explicitly requested.
