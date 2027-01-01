# First integrated GAME environment

Run `npm start` and choose **NEW GAME**. Enter a seed for a reproducible
universe and starting ship, or leave it empty for a fresh random seed. Choose
an exact whole-number system count from 1,500 to 5,000 (default 2,500).
Changing the count changes the universe even with the same seed. **START GAME**
confirms the choices; **BACK** returns without replacing the current game.
The pause menu's **NEW UNIVERSE** uses the same settings. New games settle
exactly 157 systems. The starting system has a verified reachable flora patch
that accounts for giant rocks; the starting body is its first solid planet or
moon. Older saves retain their original generation rules
(see [UNIVERSE.md](./UNIVERSE.md)). GAME starts at its generated home station.

A loading screen stays up after **START GAME** until the universe and starting
system exist, any nearby terrain has a visible surface with collision cover, and
30 consecutive frames each took under 100 ms (or 60 seconds pass). The simulation
is paused during the terrain wait. Finer terrain, distant surface maps and other
streaming continue during play. Loading a save does not use this screen.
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

- Press **C** to engage cruise, with or without a selected target. Mouse steering
  is less sensitive in cruise. Aim the ship at a planet or moon to engage a
  soft steering lock; steer away to release it. Free look does not change the
  ship's aim. Left-click while aiming at a body or station to select it, or
  click empty space to clear the target; the local map can also select targets.
  Bodies within 10,000 km of their surfaces cannot be selected; stations can.
  Press **C** or **K** to decelerate and disengage. Cruise slows
  near stars, planets, moons and stations and exits automatically before their
  safety boundaries; fly the remaining approach conventionally.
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

### Asteroid fields (visual preview)

Generated stellar belts and planetary rings stream low-poly asteroids within
approximately 5 km of the observer. Their placement and rotation derive from
the field seed and existing system simulation time; no asteroid data is saved.
Planetary ring asteroids translate with their parent and share the inclination
of the decorative ring. They do not rotate with the planet's surface.
At longer distances, seeded bands, gaps and clusters make fields visible. The
decorative sheet fades locally into dithered individual rocks near the stream
boundary; it is a visual approximation, not the distribution of those rocks.
The sheet fades at the inner and outer rims; this does not change asteroid
placement or collisions.
The distant sheet is geometrically thin, so it can disappear when viewed
exactly edge-on from within its plane.

Asteroids are **visual only**: ships pass through them and there is no mining.
The local map and cruise do not yet target fields. In the debug menu (the key
below Escape), select a current-system field and use **TELEPORT TO FIELD** to
visit a stellar belt. The list shows field types, ring parents and distances
to the field bounds, with the nearest first. The ship must be boarded,
undocked, and in conventional flight. Planetary rings can be selected but
teleport remains disabled because their moving-frame handoff is not yet safe;
selecting a belt still works. Existing system simulation time is restored on
load, but revisiting a system currently restarts its local time.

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
