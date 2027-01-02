# Project architecture

This repository separates reusable engine systems, technical demonstrations,
future game-specific code, and Electron application composition. The Phase 11.5
reorganization changes module locations, not system behavior or save data.

## Folder structure

```text
src/
  engine/
    core/           Engine composition and configuration
    ecs/            World, components, and general ECS systems
    rendering/      Three.js rendering and instanced rendering
    input/          Device input and gamepad mapping
    cameras/        Reusable camera controllers
    physics/        Rapier integration
    controllers/    Character, vehicle, and ownership control
    interactions/   Reusable interaction queries and actions
    coordinates/    Astronomical, floating-origin, and entity frames
    assets/         Asset, resource, and procedural-asset ownership
    streaming/      Workers, chunks, LOD, and world streaming
    environments/   Environment scopes and transitions
    persistence/    ECS codecs, world deltas, and save management
    procedural/     Seeded random, noise, math, and terrain generation
    debug/          Diagnostics such as the FPS counter
  demos/            Selectable technical demonstrations and demo-only helpers
  game/
    config/         Game-specific tuning and probability configuration
    universe/       Universe, sector, star-system and solar-system data generation
    planets/        Planet-specific terrain descriptors and surface sampling
    navigation/     Star targeting, destination state, navigation HUD and sector map
    travel/         Game-owned cruise and interstellar propulsion systems
  main.js           Electron main-process entry point
  main/             Main-process-only helpers, including save storage
  preload.js        Restricted Electron context bridge
  renderer.js       Renderer composition root, default GAME and demo selection
  index.css         Renderer styles
docs/
  ARCHITECTURE.md   This guide
  engine/           Engine API, lifecycle, and subsystem guides
  game/             Game-specific design documentation
test/               Automated tests
test-support/       Shared test fixtures
```

Engine modules are kept flat within their responsibility folders. The
procedural math organization is retained because its algorithms are a distinct,
renderer-independent library. Technical demo code lives in `src/demos/` even
when it exercises game-like behavior; `src/game/` is for actual game rules and
content rather than engine samples.

## Module responsibilities

- `game/gameEnvironment.js` is the main playable entry. It specializes the
  shared `game/planets/planetaryExplorationEnvironment.js` composition with a
  minimal HUD and safe system-edge start. The exploration demo subclasses the
  same runtime. Existing travel/flight/terrain composition helpers remain
  shared from `demos/` without navigating between their screens; see
  [GAME.md](./game/GAME.md).

- `core/` constructs the engine and owns the fixed-step simulation and render
  loop. It composes reusable systems rather than implementing demo behavior.
  `Engine` accepts an optional async `fullscreenHandler`; `toggleFullscreen()`
  uses it when supplied and otherwise uses browser fullscreen. Renderer
  composition supplies Electron's restricted preload handler on desktop.
  The main process toggles `BrowserWindow` fullscreen only for requests from
  the application window's own top-level renderer. Context isolation remains
  enabled; the engine does not import Electron.
- `ecs/` defines the `World`, components, and general-purpose ECS systems.
- `rendering/`, `input/`, `cameras/`, and `physics/` isolate presentation and
  device/runtime integration from game rules.
- Normal gameplay rendering preserves physical scale: local transforms and
  ship dimensions use metres, generated body radii are converted from
  kilometres or solar radii, and orbital positions retain authoritative AU
  distances. Astronomical views use logarithmic depth and system-sized camera
  ranges; only clearly labeled technical inspection views may exaggerate body
  radii.
- In-system stars use their generated seed and color for a procedural animated
  surface and camera-facing halo. The system presentation fades between the
  physical surface and a distant point based on projected size; these visual
  resources are reconstructed on entry and disposed with the environment.
- `controllers/`, `interactions/`, and `coordinates/` provide reusable player,
  vehicle, interaction, and spatial systems.
- `assets/` manages asset loading and explicit resource ownership;
  `streaming/` manages asynchronous generation, worker scheduling, chunk
  lifecycles, and LOD.
- `environments/` manages environment resource scopes and entity transfers.
- `persistence/` contains explicit persistent serializers, stable procedural
  identifiers, world deltas, and versioned save management. Runtime handles
  remain owned by their systems and are reconstructed by applications.
- `procedural/` contains deterministic seed, random, noise, math, and terrain
  generation. It must not depend on rendering, ECS, Electron, or game modules.
- `game/config/` contains game-specific tuning and probability configuration.
- `game/universe/` contains universe, sector, star-system, stellar, solar-system
  and query generation. It may depend on reusable engine APIs but must not
  depend on Three.js, ECS, Electron, demos or rendering runtime objects.
- `game/planets/` contains generated-body terrain profiles and surface sampling
  APIs. Cube-sphere projection, spherical mesh generation and spatial
  subdivision stay reusable under `engine/procedural/` and `engine/streaming/`.
  Terrain uses generated radii in metres and never changes authoritative orbit
  coordinates or serializes generated meshes.
- `game/planets/` also derives data-only atmospheric profiles from independent
  body seeds. The terrain demo passes these and generated stellar directions to
  the reusable atmosphere renderer; see [ATMOSPHERES.md](./game/ATMOSPHERES.md).
  An incomplete cloud-rendering prototype derives a layer from the generated
  atmosphere cloud seed and places it above the body's typical ground and
  highest estimated peak. See the limitations documented there.
- `game/navigation/` owns navigation rules and UI composition for the generated
  sector. It may use the astronomical coordinate system and reusable rendering
  APIs; `engine/rendering/` must receive game-specific direction data through
  callbacks rather than importing game modules.
- `game/travel/` owns game-specific propulsion state and travel systems. Cruise
  motion updates authoritative segmented coordinates; interstellar jumps
  compose environment and transition managers while preserving the engine,
  world, player, and ship.
- `debug/` contains reusable diagnostics. `demos/` assembles these systems into
  the scenes selected by the existing application interface.
- `src/main.js` and `src/preload.js` remain the Electron entry points referenced
  by Forge. `src/renderer.js` remains the renderer entry point and imports
  engine modules and available demonstrations.
- Startup: the window stays hidden until first paint
  (`src/main/startupWindow.js`), which also reports load, preload and renderer
  process failures. `index.html` carries an inline-styled loading screen that
  shows script errors and is removed by `renderer.js` through
  `window.bootScreen.complete()`. Keep that call after all startup work.

See the subsystem guides in [docs/engine](./engine/) for detailed contracts and
examples. Game-specific documentation belongs in [docs/game](./game/).

## Dependency direction

The application renderer composes the engine and demonstrations. Demonstrations
may import reusable engine modules; reusable engine modules must not import
from `src/demos/` or `src/game/`. Game code may depend on the engine, but engine
code must never depend on game rules or content.

Engine subsystems may depend on lower-level shared engine modules where needed,
but dependencies must remain explicit and acyclic. Keep Electron and Node-only
filesystem access in the main process. The renderer accesses save operations
only through the restricted preload bridge.

Worker modules stay beside their factory. `WorkerPool` resolves its module
worker with `new URL('./generationWorker.js', import.meta.url)`, and the worker
uses structured-cloneable payloads rather than renderer runtime objects.
Preserve this relationship when adding or moving worker entries.

## Engine public APIs

There is no generated root barrel for engine exports. Import the class or
function from its responsibility folder and preserve its existing constructor
and method contracts:

- [Engine](../src/engine/core/engine.js) composes runtime services and exposes
  `start()`, `stop()`, `setFloatingOrigin()`, `pauseSimulation()`,
  `resumeSimulation()`, `toggleFullscreen()`, and `dispose()`.
- [World](../src/engine/ecs/world.js) owns entities, components, and systems;
  its lifecycle dispatches `fixedUpdate()` separately from `update()`.
- [InputManager](../src/engine/input/inputManager.js) exposes device-independent
  actions and input contexts. [PhysicsSystem](../src/engine/physics/physicsSystem.js)
  is created asynchronously and owns Rapier resources.
- [AstronomicalCoordinateSystem](../src/engine/coordinates/astronomicalCoordinates.js)
  stores large-scale positions; `ReferenceFrameSystem` handles local moving
  frames, and `FloatingOriginSystem` rebases local render/physics coordinates.
- [WorkerPool](../src/engine/streaming/workerPool.js), [ChunkManager](../src/engine/streaming/chunkManager.js),
  [WorldStreamer](../src/engine/streaming/worldStreamer.js), and
  [LODManager](../src/engine/streaming/lodManager.js) provide the streaming
  building blocks.
- [EnvironmentManager](../src/engine/environments/environmentManager.js) and
  [TransitionManager](../src/engine/environments/transitionManager.js) manage
  scoped resources and environment changes.
- [SerializationRegistry](../src/engine/persistence/serializationRegistry.js),
  [SaveManager](../src/engine/persistence/saveManager.js), and
  [WorldDeltaStore](../src/engine/persistence/worldPersistence.js) expose
  explicit persistent-state APIs. Their serialized identifiers and schema are
  independent of runtime ECS IDs and must remain compatible with existing saves.
- The seeded generation API remains available through
  [procedural/index.js](../src/engine/procedural/index.js).

Moving a module updates its source import path, not its public method signatures,
stable IDs, save schema, or generation algorithm. Import implementation modules
directly; the existing procedural `index.js` remains the public entry for that
library.

## Adding a system

1. Identify whether the behavior is a reusable engine responsibility, a
   technical demo, or game-specific logic. Place it in the matching folder.
2. Keep the module focused and import its dependencies directly. Do not make an
   engine system depend on a demo or game module, and check the dependency
   direction before introducing cross-subsystem imports.
3. Use the existing `World` fixed-step lifecycle for simulation. Keep rendering
   and camera smoothing in their independent update path.
4. Give runtime resources a clear owner and release them through the existing
   ECS, environment, asset, or engine disposal lifecycle. Do not serialize
   render objects, physics handles, workers, or caches.
5. Add an explicit persistence codec only when the data is intentionally
   persistent. Use stable IDs for persistent entities and generated objects.
6. Add focused tests in `test/`, reuse fixtures in `test-support/`, and update
   the subsystem guide under `docs/engine/` or game documentation under
   `docs/game/` when public behavior or contracts change.
7. Keep demonstrations accessible through the existing renderer interface.
   Keep worker factories and worker entry points together, and verify Vite/Electron
   packaging after changing worker or entry-point paths.

## Sector navigation

The Phase 13 navigation demonstration in `src/demos/` composes
`NavigationState`, `StarTargetingSystem`, `NavigableStarfield`, and `SectorMap`.
Stable generated system IDs are the only navigation and save identifiers. The
starfield renderer
is reusable and accepts a direction callback; game-specific angular targeting
and map selection remain under `src/game/navigation/`. See
[docs/game/NAVIGATION.md](./game/NAVIGATION.md) for action bindings, lifecycle,
and persistence contracts.

Phase 14's solar-system generation is on-demand and data-only. The
`SolarSystemDemo` composes those descriptors with the existing flight controls,
astronomical coordinates, and retro renderer; it does not add planetary
collision or surface simulation. See
[docs/game/SOLAR_SYSTEMS.md](./game/SOLAR_SYSTEMS.md) for generation, targeting,
and visualization contracts.

Phase 15's `SectorNavigationDemo` composes local celestial targeting, continuous
cruise travel, stable-ID interstellar jumps, and asynchronously prepared solar
system environments. `src/game/travel/` remains independent of demo meshes and
model geometry; the demo supplies environment, arrival, and presentation
adapters. See [docs/game/TRAVEL.md](./game/TRAVEL.md) for propulsion states,
input, safety, transition, persistence, and visual-effect contracts.

Phase 16 adds deterministic spherical terrain, worker-backed quadtree meshes,
radial gravity, and local Rapier collider covers. `PlanetaryTerrainDemo` composes
these with a temporary first-person surface session using the existing player.
See [docs/game/PLANETARY_TERRAIN.md](./game/PLANETARY_TERRAIN.md) for APIs and
limitations; this technical session is not yet a persistent gameplay transition.

Phase 18.1 adds `PlanetaryExplorationDemo`, which composes the existing
`SectorNavigationDemo` with the worker-backed terrain renderer and collider
manager. It preserves physical body scale, astronomical flight coordinates and
the floating origin while supporting conventional planetary approach, radial
gravity and terrain clearance. See
[docs/game/PLANETARY_EXPLORATION.md](./game/PLANETARY_EXPLORATION.md) for
controls and current limitations.

The Forge and Vite entry configuration remains in the repository root. Do not
move or rename entry files without updating their configured paths and testing
the packaged Electron application.
