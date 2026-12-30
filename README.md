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

**Early development / first integrated playable environment.** `npm start`
opens **GAME**, connecting generated systems, flight, direct star jumps,
planetary terrain, assisted landing and the existing character/ship ownership
systems. Development demos remain under **DEMOS**.
See [GAME controls and documented limitations](./docs/game/GAME.md).
The exploration loop is playable and remains under development.

## Implemented features

- Fixed-timestep ECS, interpolated rendering, low-resolution rendering and input contexts for keyboard, mouse and standard gamepads.
- Independent character and ship entities, pilot-seat ownership, first-person character and cockpit cameras, and a chase camera.
- A deterministic 250-system sector, generated stars, planets, moons and simplified orbits; direct star targeting and an optional sector map.
- Interstellar jumps, safe system arrivals and proximity-based cruise with celestial safety checks.
- Physical-scale celestial bodies, astronomical coordinates, floating origin and moving planetary reference frames.
- Worker-backed cube-sphere terrain streaming, LOD and collision coverage, assisted landing and takeoff, and on-foot exploration.
- Versioned terrain with hills, mountains, valleys and canyons, plus initial deterministic climate and biome colours.
- Atmosphere and experimental cloud rendering.
- Versioned saves for supported flight, landed and on-foot states; generated terrain meshes and colliders are rebuilt on load.

See [GAME controls and limitations](./docs/game/GAME.md), [terrain](./docs/game/PLANETARY_TERRAIN.md), [atmospheres](./docs/game/ATMOSPHERES.md) and [travel](./docs/game/TRAVEL.md).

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
    P --> T["Terrain and climate descriptors"]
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

Run `npm start` from the repository checkout.

**GAME** starts by default. Use **GAME MENU** for save slots and a new universe,
and **DEMOS** for development scenes. See [GAME.md](./docs/game/GAME.md) for
controls and the integrated exploration loop.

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

Click the game view to capture the mouse; `Esc` releases it. `F` toggles fullscreen.

| Action          | Keyboard / mouse                                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| Flight          | W thrust, S brake, mouse steer, A/D roll, Shift boost, V cockpit/chase                                   |
| Cruise / jump   | Aim at a local body and press C; aim at a star, Enter to confirm and J to jump; Q cancels or decelerates |
| Sector map      | M opens the optional map                                                                                 |
| Land / take off | L requests assisted landing; T takes off                                                                 |
| Exit / board    | E exits a landed ship or boards it                                                                       |
| On foot         | WASD move, mouse look, Space jump, Shift sprint, Ctrl crouch                                             |

Standard gamepad mappings and exact controls are documented in
[GAME.md](./docs/game/GAME.md).

## Testing and validation

Run `npm test` for the automated suite and `npm run lint` for lint and
format checks. Focused test reports and remaining manual checks are documented
in the relevant subsystem guides. Test results are specific to the commit and
environment on which they were run; manual visual and physical-controller
checks complement automated coverage.

## Development roadmap

This roadmap describes the intended direction of the game. “Foundation”
means that a playable or testable version exists; further development and
tuning remain.

The long-term goal is a persistent universe in which factions pursue goals
using real ships, resources, production, logistics, and relationships.

### Foundation and exploration

1. **Engine foundation — implemented foundation**
   - Entity system, rendering, physics, input, and game loop.
   - Keyboard, mouse, and controller support.

2. **Universe generation and streaming — implemented foundation**
   - Procedurally generated star systems and planets.
   - Large-distance coordinates, terrain streaming, and level of detail.
   - A sector of 2,500 systems, with generation designed to scale.

3. **Space travel and navigation — implemented foundation**
   - Conventional flight, adjustable throttle, cruise, and interstellar jumps.
   - Sector map and 3D local system map with orbital paths.
   - Further tuning and testing as the game develops.

4. **Planetary terrain, landing, and walking — implemented foundation**
   - Spherical terrain, landing, and entering and exiting the ship.
   - On-foot movement, terrain collision, and surface exploration.
   - Walking motion, tool sway, and landing camera movement.

5. **Atmospheres, climates, and biomes — initial implementation**
   - Planetary colours, climates, biomes, atmospheres, and an initial
     cloud system.
   - Further visual variety and environmental refinement remain.

6. **Saving and loading — implemented foundation**
   - Persistent universe, flight, and landed/on-foot state.
   - Continue extending and testing saves as gameplay systems are added.

7. **Main menu and desktop build — implemented foundation**
   - Main menu with a procedural orbital planet background.
   - New game, loading, demos, exit, fullscreen, and a first Windows build.
   - Further polish and packaging improvements remain.

### Resources, ships, and equipment

8. **Rocks, minerals, and mining — first playable iteration**
   - Different rock appearances and resource types.
   - Mining, collection, persistent depletion, and collider removal.
   - Expand deposits, distribution, extraction methods, and visual variety.

9. **Suit inventory and ship cargo — first playable iteration**
   - Separate inventories, transfers near the ship, and save/load support.
   - Improve inventory management as trading and crafting are added.

10. **Procedural player ships — initial implementation**
    - Generated ship silhouettes and connected parts.
    - A generated starting ship for new games.
    - More ship types, equipment, ownership, and production later.

11. **Procedural multi-tool — in progress**
    - Working 3D profiles, colours, mining beam, movement, and persistent
      appearance.
    - Test more profiles, give each tool its own saved identity, and add
      basic mining stats.
    - Add upgrades, crafting, replacement tools, and weapons later.

12. **Player crafting and upgrades — planned**
    - Craft smaller items and components using collected resources.
    - Upgrade or replace equipment.
    - Use goods compatible with the wider economy.
    - Decide where the player crafts; a ship workstation is one option.

13. **Walkable ship interiors — planned**
    - Move around inside ships and interact with seats and equipment.
    - Extend interiors and reference frames as larger ships are developed.

### The living economy

14. **Shared resources, products, and recipes — design next**
    - Define raw materials, refined materials, components, and finished goods.
    - Define production inputs, outputs, and facility requirements.
    - Use compatible goods across player inventory, cargo, stations, and AI ships.

15. **Stations, colonies, and storage — planned**
    - Persistent station and colony identities, ownership, and inventories.
    - Facilities such as mines, refineries, factories, and shipyards.
    - Build functional foundations before extensive visual detail.

16. **Production and physical logistics — planned**
    - Stations consume inputs and produce goods over time.
    - Production waits when required inputs are missing.
    - AI and player ships physically transport cargo.
    - Establish a test chain: ore → metal → components → ship.

17. **AI miners and traders — planned**
    - Persistent ships with cargo, assignments, destinations, and jobs.
    - Miners extract and deliver resources.
    - Traders move goods in response to supply and demand.
    - Extend the existing traffic prototype into a logistics simulation.

18. **Shipyards and fleet production — planned**
    - Shipyards build ships from available components.
    - Orders wait for missing materials and production capacity.
    - Completed ships become persistent faction or player assets.

19. **Trade and player participation — planned**
    - Buy, sell, and deliver goods to stations.
    - Allow player actions to affect shortages and production.
    - Expand into player-owned ships and automated trade.

### Factions and a reactive universe

20. **Faction foundations — planned**
    - Faction identities, home systems, ownership, assets, and relationships.
    - Starting infrastructure and supplies to support an operating economy.
    - Initial activity concentrated in the settled region.

21. **Faction goals and AI packages — planned**
    - Assign factions goals from a defined list.
    - Give factions personalities, priorities, and knowledge.
    - Choose plans, identify needs, issue orders, and react to changing conditions.
    - Begin with a testable economic-development goal.

22. **Exploration and colonization — planned**
    - AI and player exploration beyond established systems.
    - Discover resources and suitable settlement locations.
    - Require ships, supplies, and infrastructure for colonization.
    - Decide how factions may expand beyond the original settled region.

23. **Diplomacy and territory — planned**
    - Relationships, agreements, trade access, and territorial claims.
    - Let faction goals and personalities influence decisions.

24. **Combat, warfare, and conquest — planned**
    - Ship weapons, combat behaviour, defenses, and fleet orders.
    - Factions acquire resources and build fleets for military objectives.
    - Losses, disrupted logistics, and captured territory affect the universe.

25. **Persistent simulation and universe history — planned**
    - Track discoveries, construction, battles, and faction changes.
    - Simulate distant activity while preserving ships, cargo, and outcomes.
    - Record consequential events as the universe develops.

### Wider world and long-term development

26. **Flora and fauna — planned**
    - Procedural plants and animals suited to planetary conditions.
    - Add behaviour and interactions in stages.

27. **Settlements and station life — planned**
    - Develop the visible side of colonies and stations.
    - Add services, interiors, NPCs, and activities over time.

28. **Player ownership and management — planned**
    - Own and manage ships, stations, and eventually fleets.
    - Assign jobs and participate in the same economy as factions.

29. **Polish, performance, and release preparation — ongoing**
    - Performance, usability, controller support, balancing, and save reliability.
    - Continued testing of procedural generation and the simulation.
    - Packaging, presentation, and release preparation.

Faction infrastructure and ordinary human activity initially occupy roughly
5–6% of the sector. The player starts in a populated system. Whether factions
can later expand beyond that initial region remains a design decision.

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

- This is an early playable environment; full gameplay systems and content remain in development.
- Cloud rendering remains experimental: one analytic layer per planet, placed above its highest estimated peak, so on high-relief worlds it sits far above the lowlands and sometimes above the thin rendered air. See [ATMOSPHERES.md](./docs/game/ATMOSPHERES.md).
- Climate and biome generation are static approximations; distant low-poly surfaces approximate streamed biome colours.
- Saving is supported in conventional flight and stable landed/on-foot states; cruise, jumps, landing, takeoff, boarding and the sector map must finish or close before saving.
- The documented destination-landing integration fixture does not verify uninterrupted conventional descent from cruise clearance to touchdown; physical controls and visuals need continued manual testing.
- Landing and terrain collision use approximations and depend on streamed collision coverage.
- Generated rocks, flora, fauna, ship interiors, stations, factions, economy and missions are not yet finished gameplay systems.
