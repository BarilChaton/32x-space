# First integrated GAME environment

Run `npm start`. **GAME** starts automatically; **GAME MENU** contains the
existing flight/surface save slots and **NEW UNIVERSE**. Each new universe uses
a fresh seed and exactly 250 systems. For a given seed and starting-system
version, the starting system is the first generated system with a solid planet
that has a verified, reachable flora patch; the starting body is that system's
first solid planet or moon. Older saves keep the rule they were created with
(see [UNIVERSE.md](./UNIVERSE.md)). GAME starts at its safe
outer-system arrival, facing the primary star. No demo switching is needed.
**DEMOS** remains available for development; choosing a demo leaves GAME.
The development-only `?demos` URL starts the previous flight demonstration.

## Controls

Click the canvas for mouse capture; Escape releases it. W/S thrust/brake,
mouse steering, A/D and Space/Ctrl strafing, Q/E roll, Shift boost, V cockpit/chase, right Alt free look and
F fullscreen use the existing flight actions.
The mouse steering cursor is connected to the center reticle; its inner circle
is a deadzone and steering strength rises smoothly outside it. Lateral flight
velocity is included in the displayed speed and landing and docking limits.
In cockpit view, the ship's family determines the cockpit colors; the layout
is shared by all ships. The screens show flight speed, throttle, altitude above
the nearby body's mean radius (`ALT / R`), and the selected destination and
distance. Unavailable values appear as `--`.
The cockpit view hides the navigation readout rail and title, while keeping
target markers, steering, interaction prompts and warnings visible.

- Aim at a labeled local body and press **C** to engage cruise. Mouse steering
  is less sensitive in cruise. Aim the ship at a planet or moon to engage a
  soft steering lock; steer away to release it. Free look does not change the
  ship's aim. Press **C** or **K** to decelerate and disengage. Cruise slows
  near all stars, planets and moons; fly the remaining approach conventionally.
- Aim at a generated sector star, **Enter** to confirm, **J** to jump.
  **K** cancels charging or decelerates cruise. **M** opens the optional map.
- **L** requests landing below 150 m and 15 m/s surface-relative speed.
  Flat terrain, collision coverage and a clear ship-sized pose are required.
- **E** exits a landed ship or boards that same ship within range.
  Walk with WASD/mouse, Space jump, Shift sprint, Ctrl crouch.
  **T** takes off after boarding.
- Standard gamepad: triggers thrust/brake, left stick steer, bumpers roll,
  east boost; south confirm, select/back cruise, start/menu jump,
  D-pad down/up land/take off, west exit/board. On foot, left stick move,
  right stick look, south jump, left-stick click sprint and east crouch.

The HUD labels the current system, primary star and on-screen local bodies
with distances. The primary star retains an edge marker when off-screen.
During cruise it also shows cruise speed, the nearest influencing body, and
the current steering lock when active.
Local-body and cruise distances are measured to the body's center; the scale
diagnostic separately reports surface altitude (center distance minus radius).
Tiny physical bodies use a two-internal-pixel point representation; this is a
visibility aid, not an exaggerated mesh radius. Diagnostics and terrain tuning
are collapsed by default. Landing/exit rejection messages appear in the HUD.

## Destination loading and rendering

GAME reuses the connected exploration composition in
`src/game/planets/planetaryExplorationEnvironment.js`. The demo entry subclasses
the same runtime. Existing flight, terrain and travel composition helpers are
still shared from `src/demos/`; no scene-selector calls or duplicate systems
are added. Engine modules do not import game or demo code.

The destination ID generates its own solar system inside an environment scope.
Preparation keeps the source active; activation transfers the existing player
and ship together. Source-local planet frames are detached before arrival.
Segmented coordinates, local ship pose, camera history and the stellar frame
are synchronized; the old scope and its render resources are then released.
Arrival uses the existing full orbital-envelope safety calculation, including
the planetless fallback, and faces the primary star's current position.
Celestial mesh radii remain physical metres and orbital positions remain AU.
Inside eight body radii, streamed solid terrain replaces the distant body only
after a complete terrain cover has published. While generation is pending the
distant mesh/point remains visible, including after cruise cancellation or a
stop. Retreating outside that range restores the distant representation and
hides terrain, so the two solid representations never overlap.
Nearby terrain follows the ship's location, not the selected navigation target.
Aiming past the surface at another moon must not unload the moon underneath the
ship and expose its coarse distant mesh. Outside the nearby-body range, the
selected destination can still prepare terrain ahead of arrival.

Cruise safety-boundary completion writes both ship coordinate representations.
Conventional synchronization subtracts that already-written displacement and
runs after ship/frame movement; it must not add the final cruise step again.
The destination distance is independent of the velocity reference (`SYSTEM` or
`SURFACE`), and need not describe the body currently underneath the ship.

The previously dirty worktree already included safe-arrival, source-frame and
initial floating-origin corrections. This integration preserves those fixes.
The additional empty-looking-arrival defect was the distant-body point fallback:
its FOV-based size compensation disagreed with Three.js point attenuation and
could produce a sub-pixel point. Fixed screen-sized fallback points and stable,
camera-relative local-body labels make destinations identifiable. Tests read
actual WebGL pixels at outer-orbit arrival for both star and distant planet.

## Saves and limitations

GAME uses the existing `SaveManager`, preload bridge, manifests, stable
navigation IDs and flight/surface `gameState` snapshots. Existing exploration
slots and demos remain compatible. Saves require Electron and are supported
during conventional flight or while landed, piloting or on foot. Jump, cruise,
landing, takeoff, boarding/exiting and map use reject saving. Collision covers
and meshes regenerate on load; they are never stored.

Focused automated coverage includes default GAME/new seed, GAME flight
save/load, actual destination activation/pixels/labels, safe and planetless
arrivals, preserved player/ship identity, departure from a restored landed
source, jump and cruise to another generated planet, and destination
landing/exit/reboarding/takeoff. The destination landing fixture restores a
surface save after cruise: **the entire conventional descent from cruise
clearance to touchdown has not been verified end-to-end**. Physical input and
manual visual quality still need testing.

Distances are genuinely astronomical; the final conventional approach can
take minutes. Some systems have no solid bodies, and gas/ice giants cannot be
landed on. Landing is an arcade sampled-surface assist, not rigid-body landing
gear; uneven terrain or late collision coverage can reject landing or exit.
Existing atmosphere/cloud prototypes remain visually unaccepted. Ship
interiors, rocks, flora, fauna, fuel, combat and missions are not added.
