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
