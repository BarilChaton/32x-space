# 32X Space

## Featured application screenshot

![Spaceship flight in the chase camera](./docs/screenshots/flight-chase.png)

The flight demonstration, captured from the application renderer in a VS Code
browser tab.

## Project overview

32X Space is an original procedural space exploration game in development,
inspired by the low-resolution, low-poly science-fiction aesthetic of the Sega
32X era. It combines a custom JavaScript game engine with Three.js, Electron,
Vite and Rapier.

The long-term vision is an offline single-player universe of 250 procedurally
generated star systems: seamless interstellar and interplanetary travel;
first-person planetary exploration; walkable spacecraft and station
interiors; generated spacecraft, flora, fauna, civilizations and factions;
and a persistent, living universe. Keyboard, mouse and standard controllers
are intended to provide accessible ways to explore it.

## Current development status

**Early development / technical demonstrations.** The repository contains a
working engine foundation and separate demonstrations, not a finished game.
Sector and solar-system generation, navigation, cruise and jumps are implemented
as technical systems and demos. Spherical planetary terrain is **work in
progress**: surface walking, planetary colliders and landing are not complete.

The latest local automated run passed **173 tests**. Tests exercise engine and
game systems; they do not replace manual visual checks or physical controller
testing.

## Implemented features

- Fixed-timestep ECS simulation, interpolated rendering and a configurable
  retro-resolution pipeline with nearest-neighbor upscaling.
- Arcade flight with chase/cockpit cameras, first-person character movement,
  device-independent actions and standard gamepad mappings.
- Rapier character and vehicle collision demonstrations, pilot-seat ownership
  and scoped environment transitions.
- Deterministic, default 250-system sector generation, stellar properties,
  on-demand solar systems, planets, moons, rings, belts and simplified orbits.
- Star and local-body targeting, an optional sector map, interplanetary cruise
  and interstellar jump demonstrations with procedural transit effects.
- Segmented astronomical positions, hierarchical reference frames and a
  floating origin; normal travel retains physical celestial radii and AU
  distances.
- Worker-backed streaming, chunk lifecycle and LOD, resource ownership,
  instanced rendering, versioned saves and stable-ID world deltas.
- **WIP:** deterministic cube-sphere terrain sampling, worker-generated
  spherical chunks, quadtree selection and an orbital inspection demo.
- **WIP:** deterministic atmosphere data, analytical dominant-star direction
  and atmospheric scattering in the terrain demo. A cloud-layer prototype
  is enabled on the reference planet but remains visually unaccepted and
  incomplete.
  See [atmosphere documentation](./docs/game/ATMOSPHERES.md).

## Demonstration gallery

These captures show the running application renderer in a VS Code browser tab,
not the packaged Electron window. They document individual views, not complete
manual verification of each system.

### Engine foundations

| Rendering and ECS                                               | Procedural laboratory                                                      |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| ![Rendering and ECS cube demo](./docs/screenshots/cube-ecs.png) | ![Procedural generation laboratory](./docs/screenshots/procedural-lab.png) |
| Core rendering and ECS entities.                                | Seeded points and noise previews.                                          |

| Instanced resources                                          | Streaming diagnostics                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| ![Instanced resource demo](./docs/screenshots/resources.png) | ![Streaming diagnostics](./docs/screenshots/streaming.png)                               |
| Shared assets and thousands of instances.                    | Chunk boundaries and worker statistics; the terrain is difficult to see in this capture. |

![Astronomical coordinates demonstration](./docs/screenshots/astronomical.png)

Astronomical coordinate and floating-origin diagnostics; foreground geometry
obscures part of the view.

### Flight and environments

| Chase camera                                              | Cockpit camera                                                |
| --------------------------------------------------------- | ------------------------------------------------------------- |
| ![Flight chase view](./docs/screenshots/flight-chase.png) | ![Flight cockpit view](./docs/screenshots/flight-cockpit.png) |
| Third-person arcade flight.                               | First-person flight perspective.                              |

| Character controller                                                    | Vehicle integration                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| ![First-person character test course](./docs/screenshots/character.png) | ![Vehicle integration hangar](./docs/screenshots/vehicle-integration.png) |
| First-person physics test course.                                       | The ship and boarding area in the technical hangar.                       |

![Environment lifecycle demonstration](./docs/screenshots/environments.png)

Environment transition diagnostics in the hangar.

### Universe and travel

| Sector generation                                             | Interactive sector map                                       |
| ------------------------------------------------------------- | ------------------------------------------------------------ |
| ![Generated sector laboratory](./docs/screenshots/sector.png) | ![Interactive sector map](./docs/screenshots/sector-map.png) |
| The 250-system generator and diagnostics.                     | A navigable view of generated systems and jump range.        |

| Navigable starfield                                      | Solar-system laboratory                                                                  |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| ![Navigable starfield](./docs/screenshots/starfield.png) | ![Solar-system laboratory](./docs/screenshots/solar-systems.png)                         |
| Flight among generated-system directions.                | Orbital inspection; the lab exaggerates body radii and bodies appear small in this view. |

| Interplanetary cruise                                 | Interstellar jump                                          |
| ----------------------------------------------------- | ---------------------------------------------------------- |
| ![Cruise acceleration](./docs/screenshots/cruise.png) | ![Jump transit effect](./docs/screenshots/jump-effect.png) |
| Cruise acceleration and cyan pixel effects.           | Jump transit and violet pixel effects.                     |

| Terrain from orbit — WIP                                                | Closer orbital view — WIP                                                                                |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| ![Planetary terrain orbital view](./docs/screenshots/terrain-orbit.png) | ![Closer planetary terrain view](./docs/screenshots/terrain-close.png)                                   |
| Generated solid-body terrain at physical scale.                         | The same body from roughly 1,119 km altitude. A useful near-surface terrain capture remains outstanding. |

## Technology stack

| Area                     | Technology                                        |
| ------------------------ | ------------------------------------------------- |
| Language and interface   | Vanilla JavaScript ES modules, HTML, CSS and GLSL |
| 3D rendering             | Three.js                                          |
| Desktop application      | Electron and Electron Forge                       |
| Development and bundling | Vite                                              |
| Physics                  | Rapier via `@dimforge/rapier3d-compat`            |
| Tests and checks         | Node.js test runner, oxlint and oxfmt             |

## Engine architecture

Reusable systems live in `src/engine/`; game-specific universe, navigation,
travel and terrain rules live in `src/game/`. `src/demos/` composes those
systems into technical scenes. Electron entry points and the renderer compose
the application and its HTML/CSS interface; documentation lives in `docs/`.
Engine modules do not import game or demo code.

```mermaid
flowchart TD
    UI["Electron renderer and demo selection"] --> D["Technical demonstrations"]
    UI --> E["Engine core"]
    D --> G["Game: universe, navigation, travel, planets"]
    D --> E
    G --> E
    E --> W["ECS world and fixed-step simulation"]
    W --> C["Controllers, physics and reference frames"]
    W --> R["Interpolated Three.js retro rendering"]
    E --> I["Input actions and gamepads"]
    E --> S["Workers, streaming, LOD and resources"]
    E --> P["Persistence and environment lifecycle"]
    C --> A["Astronomical coordinates and floating origin"]
```

The engine advances simulation on fixed steps and renders independently using
interpolated transforms. Input contexts route keyboard, mouse and standard
gamepad actions to the active controller. Rapier supplies collision queries
and character movement; reference frames and explicit ownership connect
characters and vehicles. Resource managers own GPU assets and instanced
batches, while workers and chunk managers handle asynchronous generation.
Environment scopes manage transitions and cleanup. Save codecs and world
deltas persist intentional state rather than transient render or physics
objects.

## Project structure

```text
32x-space/
  docs/
    ARCHITECTURE.md
    engine/              Engine subsystem guides
    game/                Universe, navigation, travel and terrain guides
    screenshots/         Application renderer captures
  src/
    engine/              Reusable engine systems
    game/                Game-specific generation and rules
    demos/               Selectable technical demonstrations
    main/                Electron main-process helpers
    main.js              Electron entry point
    preload.js           Isolated renderer bridge
    renderer.js          Application composition and demo selection
    index.css            Application styling
  test/                  Automated tests
  test-support/          Shared test fixtures
  index.html             Application UI
  forge.config.mjs       Electron Forge configuration
  package.json           Scripts and dependencies
```

## Procedural universe architecture

The master universe seed and configuration generate a sector with stable
system identifiers. Independent hierarchical seeds derive stellar and local
solar-system content, including terrain descriptors for solid bodies. The same
seed, generator version and configuration reproduce the same generated data
regardless of visitation order. Future ecosystems are not implemented.

```mermaid
flowchart TD
    U["Universe seed"] --> S["Sector"]
    S --> SS["250 star systems"]
    SS --> ST["Stars"]
    SS --> P["Planets"]
    P --> M["Moons"]
    P --> T["Terrain descriptors — WIP"]
    M --> T
    P -.-> E["Future ecosystems — planned"]
```

Save manifests record seeds, configuration and generator versions. Stable
procedural IDs allow `WorldDeltaStore` overrides to be applied after
regeneration; this is infrastructure for persistent changes, not yet a living
economy or terrain-editing system. Segmented positions keep large
astronomical coordinates separate from local metre-scale physics and rendering.
Nearby reference frames and floating-origin rebasing preserve local precision
without shrinking planetary radii or orbital distances.

## Installation

Prerequisites:

- Node.js **22.13 or newer** and npm; the installed Electron Forge tooling
  requires Node.js 22.13 or newer.
- A desktop environment supported by Electron and the platform tools needed
  by Electron Forge for the desired package target.

From a repository checkout:

```sh
npm ci
```

Dependency installation requires network access. The intended game is offline
single-player; development dependency installation is not an offline step.

## Running the application

```sh
npm start
```

Electron Forge starts the application with Vite. The flight demonstration
opens initially; use the buttons in the top HUD to select the other technical
demonstrations. Exit an active demo before selecting another. The sector and
procedural labs open from their own HUD buttons.

## Building the desktop application

```sh
npm run package
```

This runs Electron Forge packaging and writes platform-specific output under
`out/`. To request Forge distributables for the current supported target:

```sh
npm run make
```

Makers and their platform-specific prerequisites are defined in
[`forge.config.mjs`](./forge.config.mjs); packaging does not imply a
cross-platform release build.

## Controls

Click the game view to capture the mouse; `Esc` releases it. `F` toggles
fullscreen where available. Bindings depend on the active demonstration:

| Context                      | Keyboard and mouse                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Flight                       | `W` thrust, `S` brake, `A`/`D` roll, mouse steer, `Shift` boost, `Alt` free-look, `V` cockpit/chase                |
| Character / streaming        | `WASD` move, mouse look, `Space` jump, `Shift` sprint, `Ctrl` crouch                                               |
| Integrated / environment     | `E` board or exit; `L` request landing in the technical scene                                                      |
| Interstellar travel          | Aim at a target; `Enter` confirm star, `C` cruise, `J` jump, `Q` cancel/decelerate, `M` map                        |
| Sector map                   | Drag rotate, Shift-drag or middle-drag pan, wheel zoom; arrows rotate, Shift-arrows pan, `+`/`-` zoom, `Esc` close |
| Planetary terrain inspection | `W`/`S` approach/retreat, arrows or mouse orbit                                                                    |

Standard Xbox/PlayStation-style mappings use sticks, triggers and buttons
through the action system; the map has its own input context. For exact
per-demo gamepad mappings and constraints, see
[flight controls](./docs/engine/FLIGHT.md),
[navigation controls](./docs/game/NAVIGATION.md) and
[travel controls](./docs/game/TRAVEL.md). Physical gamepad behavior still
requires manual verification.

## Testing and validation

```sh
npm test
npm run lint
```

`npm test` runs Node's automated tests; `npm run lint` runs oxlint and the
oxfmt formatting check. The latest local run passed **173/173** tests.
Packaging was also verified locally on Windows in the preceding implementation
work. The screenshots were captured from the renderer in a VS Code browser tab;
the packaged app window could not be captured. The screenshots are not a
comprehensive rendering, movement or physical controller verification.

## Development roadmap

| Milestone                                                                         | Status                                                          |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Engine foundation, ECS, rendering, input, physics and technical demos             | Implemented; iterative development continues                    |
| Astronomical coordinates and floating origin (Phase 10)                           | Implemented infrastructure and demo                             |
| Save infrastructure and architecture organization (Phases 11–11.5)                | Implemented infrastructure; game-specific integration continues |
| 250-system sector and navigation (Phases 12–13)                                   | Implemented generators and demonstrations                       |
| Solar systems (Phase 14)                                                          | Implemented procedural data and inspection demo                 |
| Cruise, jumps and astronomical scale correction (Phases 15–15.1)                  | Implemented technical travel demo                               |
| Spherical planetary terrain and geometry correction (Phases 16–16.1)              | **Work in progress**; seam and rendering verification remain    |
| Planetary walking and landing, interiors, ecosystems and living-universe gameplay | Planned                                                         |

## Technical documentation

- [Architecture and dependency direction](./docs/ARCHITECTURE.md)
- Engine: [flight and input](./docs/engine/FLIGHT.md),
  [astronomical coordinates](./docs/engine/SPACE.md),
  [procedural math](./docs/engine/PROCEDURAL.md),
  [streaming](./docs/engine/STREAMING.md),
  [assets and instancing](./docs/engine/ASSETS.md),
  [environments](./docs/engine/ENVIRONMENTS.md), and
  [saves](./docs/engine/SAVES.md).
- Game: [documentation index](./docs/game/README.md),
  [universe](./docs/game/UNIVERSE.md),
  [navigation](./docs/game/NAVIGATION.md),
  [solar systems](./docs/game/SOLAR_SYSTEMS.md),
  [travel](./docs/game/TRAVEL.md), and
  [planetary terrain](./docs/game/PLANETARY_TERRAIN.md).

## Known limitations

- Planetary terrain has no local terrain colliders, safe surface spawn or
  first-person walking. Mixed-LOD seams and complete visual coverage still
  require verification; the terrain demo does not yet compose live orbital
  movement, rotation or floating-origin rebases.
- The flat terrain and landing in the environment demonstration are technical
  examples, not seamless planetary landing.
- Planetary atmospheres, oceans, weather, flora, fauna, stations, generated
  spacecraft, factions, economy and missions are not implemented as finished
  gameplay systems.
- Solar-system properties and orbits are simplified. The solar-system lab
  deliberately exaggerates body sizes; the normal travel renderer does not.
- Save and world-delta APIs exist, but broad player-driven universe simulation,
  terrain editing and travel save-slot UI are not complete.
- Physical controller testing, comprehensive packaged-app visual checks and a
  useful near-surface terrain capture remain outstanding.
