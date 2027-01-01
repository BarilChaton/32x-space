# Project: 32X Space

## Project vision

32X Space is an original, offline single-player, seamless 3D space
exploration game inspired by the graphical aesthetic of the Sega 32X era.

The long-term goal is a persistent procedural universe with exploration,
trading, production, ships, stations, factions and a living economy.

Distinguish between features that already exist and features that are planned.
Do not describe planned features as implemented.

## Technology

- Vanilla JavaScript using ES modules.
- Three.js for 3D rendering.
- Rapier for physics.
- Electron for desktop execution.
- Vite for development and bundling.
- HTML and CSS for user interfaces.
- GLSL for custom shaders.
- Node.js test runner for automated tests.
- No React.
- No TypeScript.

## Game requirements

- The current sector configuration contains 2,500 procedurally generated
  star systems. Do not revert it to 250.
- New games generate a universe from a seed.
- World generation must be deterministic for the same seed, configuration
  and generator version.
- Support seamless planetary surface-to-space travel and interplanetary flight.
- Support direct star targeting, interstellar jumps and an optional 3D sector map.
- Generate planets, moons, space stations, ships, rocks and resources
  procedurally. Initial procedural flora is visual-only.
- Factions, civilizations, fauna, settlements, advanced flora interactions
  and other future systems remain planned unless already implemented.
- Persist player and simulation changes to the universe.
- Maintain offline single-player gameplay.
- The player begins in a settled system. Preserve existing starting-station
  and new-game selection behavior unless a task explicitly changes it.

## Engine architecture

- Separate reusable engine code from game-specific logic.
- Use the existing component-based entity architecture and lifecycle hooks.
- Advance gameplay simulation on the fixed timestep.
- Keep rendering and camera smoothing independent of simulation rate.
- Preserve hierarchical astronomical coordinates, floating origin and
  camera-relative rendering.
- Use dynamic terrain and asset streaming with distance-based LOD.
- Use seeded procedural generation and stable generated identifiers.
- Use Web Workers for expensive generation where appropriate.
- Engine modules must not import game or demo modules.

## Rendering and art direction

- Preserve the retro, low-resolution, low-poly Sega 32X-inspired aesthetic.
- Favor flat shading, angular geometry and pixelated visual details.
- Keep normal gameplay physically scaled: local transforms use metres,
  celestial radii are converted from kilometres or solar radii, and orbital
  positions retain authoritative astronomical distances.
- Only clearly labeled technical inspection views may exaggerate body sizes.
- Preserve configurable internal rendering resolution and nearest-neighbor
  upscaling.
- Custom shaders and optional dithering may be used where appropriate.
- Maintain responsive, smooth gameplay with retro visuals.
- Preserve deterministic, distance-aware gas giant and star visuals.
- Avoid abrupt appearance changes, gaps, flickering and unnecessary LOD
  popping during transitions.
- Dispose of unused Three.js geometries, materials, textures and other GPU
  resources according to their ownership and sharing rules.

## Flight, travel and input

- Flight is accessible, responsive and forward-directed, not a fully
  Newtonian flight simulation.
- Map keyboard, mouse and standard gamepads through reusable,
  device-independent input actions.
- Preserve configurable deadzones, sensitivity, response curves and Y inversion.
- Preserve the existing flight controls and input contexts, including
  strafing, roll, mouse steering, cruise, jump and cancellation.
- Keep cockpit, chase and free-look cameras separate from ship orientation.
- Keep the first-person cockpit and its displays compatible with existing
  ship types and flight states.
- Preserve safe cruise departure, approach, cancellation and arrival behavior.
  Handle moving celestial bodies, stations and reference-frame handoffs
  without unintended position jumps or excessive relative velocity.
- Preserve obstacle checks and the existing restrictions on cruising directly
  to stars and gas giants.
- Preserve jump alignment feedback, jump control lock and arrival behavior.
- Do not silently change controls or remove gamepad support.

## Player and reference frames

- The player is an independent character entity, never the spaceship entity.
- Model pilot seats, boarding, exiting and exclusive controller ownership
  explicitly.
- Transfer input contexts and camera targets with ownership.
- Support first-person character and cockpit cameras without binding the
  player, camera or flight controller to one vehicle.
- Preserve world pose and appropriate velocity across moving reference-frame
  transitions and floating-origin rebases.
- Support seamless movement on planets and stations. Design for future
  settlements and large ship interiors without assuming those systems exist.

## Planetary terrain, atmospheres and flora

- Keep game-specific planet and moon descriptors, climate rules and surface
  sampling under `src/game/planets/`.
- Keep reusable cube-sphere geometry and spherical spatial algorithms in
  appropriate engine procedural or streaming modules.
- Use physical body radii in metres and stable terrain chunk identifiers.
- Keep terrain noise in planet-relative directions and worker payloads as
  plain data.
- Do not save generated meshes or colliders; rebuild them from deterministic
  data on load.
- Do not generate solid terrain for gas or ice giants.
- Keep planetary gravity radial and derive local up from body-relative position.
- Preserve deterministic atmosphere and climate profiles.
- Atmosphere and cloud rendering are implemented. Preserve smooth transitions
  between space, atmosphere and surface, and keep airless bodies airless.
- Preserve deterministic flora eligibility and visual-only flora generation.
  Do not assume flora harvesting, collision or other interactions exist.
- Preserve rock and ore placement, stable mined-rock identities and persistent
  depletion. Ore deposits should form localized patches.
- Consider known cloud placement, atmosphere/drag alignment and performance
  limitations when working on related systems. Do not claim they are resolved
  without evidence.

## Stations, economy and AI traders

- Generated stations support docking, walkable interiors, storage, markets
  and production facilities. Preserve stable station and docking-bay IDs.
- Hangar availability visuals must reflect the existing reservation state.
- Preserve station layout versions so older saves retain their intended layout.
- Keep inventory, station storage, market stock, credits and transactions
  consistent and persistent.
- Production consumes inputs and creates outputs according to existing
  recipes and simulation time. Preserve atomic transaction and save behavior.
- AI traders have persistent identities, cargo, credits, routes and state.
  They can trade locally and travel between systems.
- Preserve shared docking reservations between player and AI ships.
- Advance economy and trader simulation using the existing simulation
  timestep; rendering must not advance economic state.
- Preserve deterministic trader population and existing save migration.
- AI miners, factions, shipyards and broader faction simulation are planned
  unless a task explicitly implements them.

## Procedural generation and saves

- Never use `Math.random()` for deterministic world generation.
- Derive generated content from stable seeds, identifiers and versioned
  configuration; do not make results depend on visitation or load order.
- Use stable IDs for systems, celestial bodies, stations, resources and other
  persistent objects.
- Preserve existing universe generation and player state when loading older
  saves. Do not silently regenerate or change established content without
  an explicit versioning or migration strategy.
- Persist intentional world state and player changes, not runtime entity IDs,
  Three.js objects, generated meshes or transient colliders.
- Maintain save compatibility when adding gameplay features. Test legacy
  saves and malformed data where relevant.
- Consider future modding and editors when choosing content IDs and data
  structures, but do not build a mod system unless explicitly requested.

## Coding conventions

- Never use MAI Code 2 for any task or subagent.
- Give each class or module a clear responsibility.
- Use clear, descriptive names.
- Avoid unnecessary dependencies and hardcoded configuration values.
- Keep procedural generation independent from rendering where practical.
- Document public engine APIs and update relevant documentation when behavior
  or limitations change.
- Keep Electron context isolation enabled.
- Preserve existing user changes and avoid unrelated refactors.
- Implement features incrementally and test affected systems.

## Repository architecture

- `src/engine/` contains reusable engine code organized by responsibility,
  including core, ECS, rendering, input, cameras, physics, controllers,
  interactions, coordinates, assets, streaming, environments, persistence,
  procedural generation and debugging.
- Keep reusable deterministic math in `src/engine/procedural/` independent
  of Three.js, Electron, ECS and game code.
- Put game rules, generation and gameplay-specific systems in `src/game/`.
- Put technical demonstrations and demo-only helpers in `src/demos/`.
- Keep navigation state, targeting and sector-map logic in the appropriate
  `src/game/navigation/` modules; keep reusable rendering in the engine.
- Pass game-specific data into reusable engine systems rather than importing
  game modules from the engine.
- Store engine guides in `docs/engine/`, game guides in `docs/game/`, and
  repository architecture documentation in `docs/ARCHITECTURE.md`.
- Keep Electron entry points and renderer composition at their configured
  paths so Forge and Vite continue to work.
- Keep each worker entry beside its factory. Resolve module workers with
  `new URL('./workerName.js', import.meta.url)`.
- Import modules directly from their responsibility folders. Do not add
  pass-through barrel files.
- When moving files, preserve APIs and update imports, tests, worker paths
  and documentation.

## Testing and working practices

- Inspect the existing implementation and current working tree before making
  changes. Preserve uncommitted user work.
- Add focused, meaningful tests for changed behavior, especially deterministic
  generation, reference-frame transitions and save compatibility.
- Run relevant tests and build or lint checks appropriate to the change.
- Report test failures accurately. Call a failure pre-existing only when it
  has been verified against an appropriate unchanged baseline.
- Report manual checks that remain, particularly visual transitions,
  performance, docking, flight and controller behavior.
- Prefer focused changes and avoid spending time on unrelated work.
- Do not commit or push unless explicitly requested.

## Credit-efficient testing and investigation

- Keep investigations and tool use focused on the requested task.
- Run only the focused tests needed to verify the change, plus a relevant
  build when appropriate.
- Do not run full test suites, broad baseline comparisons, repeated probes,
  profiling, benchmarks or extended exploratory testing unless the user
  explicitly asks for them.
- Do not repeatedly rerun checks that have already passed unless a subsequent
  change or failure makes it necessary.
- If focused checks reveal an unrelated failure, report it without launching
  a broader investigation unless explicitly requested.
- If the requested work cannot be verified adequately with focused checks,
  explain the limitation and ask before running broader checks.
- Stop once the requested change and focused verification are complete.
  Report what was tested and what remains unverified.
