# Project: 32X Space

## Project vision

An original, fully procedural, seamless 3D space
exploration game inspired by the graphical aesthetic
of the Sega 32X era.

## Technology

- Vanilla JavaScript using ES modules
- Three.js for 3D rendering
- Electron for desktop execution
- Vite for development and bundling
- HTML and CSS for user interfaces
- GLSL for custom shaders
- No React
- No TypeScript

## Game requirements

- Exactly 250 procedurally generated star systems.
- A new universe seed for each new game.
- Deterministic procedural generation.
- Seamless planetary surface-to-space travel.
- Seamless interplanetary navigation.
- Direct star targeting and interstellar jumps.
- Optional three-dimensional sector map.
- Procedurally generated planets, moons, stations,
  spaceships, factions, civilizations, fauna,
  flora, rocks, settlements and resources.
- Persistent player-driven changes to the universe.
- Offline single-player gameplay.

## Engine architecture

- Separate reusable engine code from game logic.
- Component-based entity architecture.
- Fixed timestep simulation.
- Independent rendering loop.
- Hierarchical astronomical coordinates.
- Floating origin and camera-relative rendering.
- Dynamic asset and terrain streaming.
- Distance-based levels of detail.
- Seeded random number generation.
- Web Workers for expensive generation tasks
  where appropriate.

## Rendering

- Low-poly models.
- Flat shading.
- Keep normal gameplay rendering physically scaled: local transforms use metres,
  celestial radii are converted from kilometres or solar radii, and orbital
  positions retain authoritative AU distances. Only clearly labeled technical
  inspection views may exaggerate body sizes.
- Configurable low internal rendering resolution.
- Nearest-neighbor upscaling.
- Custom retro shaders.
- Optional dithering.
- Modern, smooth gameplay with retro graphics.

## Arcade flight and input

- Flight is accessible, responsive and forward-directed, not Newtonian.
- Advance flight through the existing ECS fixed timestep; rendering and camera
  smoothing remain independent of the simulation rate.
- Keep pilot commands device-independent. Map keyboard/mouse and standard
  Xbox/PlayStation-style gamepads through reusable actions.
- Support configurable deadzones, sensitivity, response curves and Y inversion;
  ignore controller drift when selecting the active device.
- Keep cockpit, chase and independent free-look cameras separate from ship
  orientation. Future action bindings do not imply implementing their systems.
- The player is an independent character entity, never the spaceship entity.
  Model pilot seats, entering/exiting vehicles, and exclusive controller ownership
  explicitly; transfer input contexts and camera targets with ownership.
- Support first-person character and cockpit cameras without binding the
  player, input manager, camera, or flight controller to one vehicle.
- Preserve world pose across moving reference-frame transitions. Design for
  seamless walking on planets, stations, settlements and large ship interiors,
  including future planetary gravity, without assuming these systems exist yet.

## Coding conventions

- Never use MAI Code 2 for any task or subagent.
- Keep game-specific universe and gameplay generation under `src/game/`;
  reusable deterministic math remains in `src/engine/procedural/`.
- Keep generated planet and moon terrain descriptors and surface sampling
  under `src/game/planets/`; reusable cube-sphere geometry and spherical
  spatial algorithms belong in engine procedural/streaming modules.
- Keep atmospheric profiles data-only under `src/game/planets/` and derive
  them independently from each body's atmosphere seed. Reusable atmospheric
  rendering belongs in `src/engine/rendering/`; cloud rendering is not yet
  implemented.
- Terrain must use each generated body's physical radius in metres and stable
  planet/face/level/x/y chunk IDs. Keep noise in planet-relative directions,
  worker payloads as plain data, and generated meshes/colliders out of saves.
- Do not generate solid terrain for gas or ice giants. Keep planetary gravity
  radial and derive local up from the body-relative position; preserve
  authoritative astronomical coordinates across render-origin rebases.
- One responsibility per class or module.
- Use clear, descriptive names.
- Avoid unnecessary dependencies.
- Avoid hardcoded game configuration values.
- Keep procedural generation independent
  of the rendering system.
- Never use Math.random() for deterministic
  world generation.
- Dispose of unused Three.js GPU resources.
- Document public engine APIs.
- Keep Electron context isolation enabled.
- Implement features incrementally.
- Test each system before adding new systems.

## Repository architecture

- `src/engine/` contains reusable engine code, organized by responsibility:
  `core`, `ecs`, `rendering`, `input`, `cameras`, `physics`, `controllers`,
  `interactions`, `coordinates`, `assets`, `streaming`, `environments`,
  `persistence`, `procedural`, and `debug`.
- Keep deterministic math and generation in `src/engine/procedural/`; this
  package must remain independent of Three.js, Electron, ECS, and game code.
- Put technical demonstrations and their demo-only helpers in `src/demos/`.
  Demonstrations may compose engine systems but engine modules must never
  import demonstrations or game modules.
- Put future game rules, content, and gameplay-specific systems in `src/game/`.
- Keep star targeting, navigation state, navigation HUD, and sector-map
  systems in `src/game/navigation/`; keep demo composition in `src/demos/` and reusable starfield rendering in
  `src/engine/rendering/`, passing generated-system directions through a
  callback instead of importing game modules into the engine.
- Navigation and discovery persistence must use stable generated star-system
  identifiers in the existing save `gameState`; never persist runtime entity
  IDs or Three.js render objects.
- Store engine technical guides in `docs/engine/`, game design documentation in
  `docs/game/`, and repository architecture in `docs/ARCHITECTURE.md`.
- Keep Electron entry points (`src/main.js`, `src/preload.js`) and the renderer
  composition root (`src/renderer.js`) at their existing paths so Forge and
  Vite continue to use the configured entries.
- Keep each module's worker entry beside its worker factory. Resolve module
  workers with `new URL('./workerName.js', import.meta.url)` so bundlers retain
  the worker relationship.
- Import modules directly from their responsibility folder; do not add
  pass-through barrel files. Preserve existing APIs and behavior when moving
  files, and update source, tests, worker paths, and documentation references.
- Systems should use existing ECS lifecycle hooks and fixed-step updates,
  explicitly own and release runtime resources, and add persistence codecs
  only for intentional persistent data.
