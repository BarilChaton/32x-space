# Planetary Exploration Demo

The same connected runtime now powers the default [GAME](./GAME.md) entry.
GAME begins at the safe system edge; this development demo retains its
close-planet start. Gameplay composition lives in
`src/game/planets/planetaryExplorationEnvironment.js`.

The demo composes the existing interstellar travel, local celestial targeting,
spherical terrain, atmospheric renderer, floating origin and arcade flight
systems. It starts facing a solid planet or moon from approximately 100 km
above its surface. Click the canvas to capture the mouse; Escape releases it.
W/S, mouse steering, A/D and Space/Ctrl strafe, Q/E roll, Shift boost and the existing gamepad mappings
remain available for conventional flight (right/left trigger for thrust/brake,
left stick for steering, bumpers for roll and the east button for boost). Release
thrust or hold S/left trigger to slow down; near a planet the speed limit and
braking are progressively assisted. The navigation HUD's conventional velocity
uses surface-relative velocity (including gravity and frame drift) throughout
the nearby planet frame, labeled `SURFACE` with the body name. Assisted takeoff
shows its actual surface-relative climb speed; landed speed is zero.
Momentum inherited from another frame (for example after undocking from a
station, which does not rotate with its planet) is kept above 250 km, then
released progressively during descent (`surfaceDriftRelease`, at most 80 m/s²)
so the ship can be brought to rest over the ground. Station velocity assist
takes precedence near stations.
On departure the label changes to `SYSTEM` and includes inherited orbital and
rotational velocity, so the number can change without an actual velocity jump.

## Connected exploration loop

1. Fly away from the starting body. Aim the ship at a visible generated star
   and press Enter (gamepad south) to confirm it; J (start/menu) charges the
   jump. The HUD reports range, departure-distance and drive warnings. K
   cancels before the transition starts. M opens the optional sector map.
2. In the destination system, press C (select/back) for cruise; selecting a
   target is optional. Cruise stops outside safety boundaries; fly the remaining
   distance conventionally and brake as you approach the surface.
3. Use L to land, E to exit and explore, E to re-enter, and T to take off.
   The same ship and player travel with you; select another star and repeat.

The sector has a configurable number of deterministic systems for the current
seed (2,500 by default). Destinations
must be within jump range, and jumps require sufficient distance from the
departure star. Cruise safety boundaries may stop it near intervening bodies
or stations. Solid planets and moons use
their generated physical radii and terrain seeds. Gas and ice giants have no
solid terrain, and some systems may have no landable bodies. System resources
are prepared during transit and previous-system resources are released on
arrival; a scene menu or mandatory loading screen is not needed.

Press L (gamepad D-pad down) to request assisted landing and T (D-pad up) to
take off. By default landing requires conventional flight, a solid surface
within 150 m of the ship's centre and speed at most 15 m/s relative to the
planet. The assist searches up to 40 m for a sampled slope no steeper than
20 degrees across the ship footprint, with ready collision cover and a clear
ship-sized landing pose. It levels the ship, approaches the site and descends
with a 1 m safety margin. Rejections appear briefly in the navigation HUD:
descend if too high, brake if too fast, wait for collision cover, or choose
another site if the terrain is steep or obstructed. If the approach becomes
unsafe, climb or choose another site. Takeoff rises 30 m before returning
control to normal flight. Pilot steering and propulsion drives are unavailable
during these assists and while landed.

When landed, press E (gamepad west/X or Square) to exit. The ship remains
landed while a nearby exit is checked against terrain slope, collision support
and capsule clearance; wait for terrain to load or land elsewhere if no safe
exit is found. On foot, use WASD and mouse, Space to jump, Shift to sprint,
Ctrl to crouch, and Escape to release the mouse. A standard gamepad uses the
left stick to move, right stick to look, south to jump, left-stick click to
sprint and east to crouch. The ship locator shows distance and relative
direction. Return within range and press E/west to board the same ship;
after boarding, T/D-pad up starts takeoff. Movement stops at an unprepared
collision boundary until terrain is available. During high jumps, terrain
collision updates can proceed when the replacement remains clear of the
character and has walkable terrain below.

On foot, press I (gamepad Y) to show the suit inventory. Near your landed or
docked ship, the same display also shows ship cargo; B / left bumper transfers
what fits to the ship and N / right bumper transfers what fits to the suit.
These transfers use proximity, not a look-at-ship requirement, and are separate
from station personal storage.

At the docked starter station, leave the ship and use E/west at the trade
console. Station needs show missing inputs for currently considered automatic
market-production batches, with an indicative station buying price. Amounts
are per recipe, not guaranteed purchase orders or reserved goods. Use MARKET
to buy from or sell to the station using ship cargo and credits. Listed unit
prices are indicative; the selected batch shows the total calculated using
the current stock. Use PERSONAL STORAGE to select an individual stack and
transfer a chosen quantity between ship cargo and your separate station
storage. Selected transfers require the full quantity to fit; TRANSFER ALL
still moves as much as possible. The current save format supports resource
IDs and quantities only, so stacks with additional unsupported metadata are
not transferred. Click or scroll with the mouse, or use the gamepad D-pad
or left stick to select, south to confirm and east to go back. Escape also
goes back or closes the console.

The console does not start or cancel manual production jobs. Existing manual
jobs still resume against their original personal station storage and continue
in simulation time, including while away. They can still wait for inputs or
space; they are not migrated or cancelled. Automatic production uses market
stock, not personal storage or ship cargo.

Generated stations have five enclosed docking bays facing away from their
host body, each with a clear opening in its roof. New games use station layout
version 5 (interior version 2), with corner bays 180 m from the centre on each
axis and shorter corridors and room. Saves with layout version 4 or earlier keep
the longer 360 m by 320 m corner spacing and interior version 1. Approach above a bay in conventional flight and slow to at most
40 m/s relative to the station; docking engages automatically. K cancels the
assist. Once fully docked, E (gamepad west) exits beside the ship at its assigned
bay. Enclosed, lit corridors connect every bay to a shared room. Floors, walls
and ceilings use deterministic station-local geometry and collision cover;
the docking shafts remain open. Ribs, panels, lights and safety markings frame
the bays. Angular, visual-only guides extend above operational hangar openings:
blue means available and red means reserved by the player or a trader. The
legacy starter hangar has the same guide. Corridor supports, panels, cyan lights and amber doorway accents
frame the routes, with seed-selected benches, crates and maintenance panels
along the walls. Seeded, role-dependent furniture, wall panels, structural
supports, cyan lights and amber markings decorate the shared room.
These details are visual-only and kept clear of central walkways and bay
entrances; existing collision and saved positions are unchanged. Use the existing walking controls and ship
locator, return within boarding range, and press E/west to board. T (D-pad up)
undocks only after boarding. The marked console at the right-hand side of the
shared room offers the same trade and separate personal storage views as the
starter terminal. Each station has separate market stock and credits, and
separate personal storage; the player's credits and docked ship cargo travel
with the player. Mining, refinery and industrial stations each have the
existing refinery and component factory. The refinery alternates eligible
iron-to-refined-metal and copper-ore-to-refined-copper batches; the factory
alternates eligible electronics and hull-component batches. A worker skips
recipes whose output is at its market target or whose inputs or output space
are unavailable. It waits for a started batch if its requirements later
disappear. Station needs show missing inputs for currently considered batches,
not guaranteed orders. Existing manual jobs continue against the personal
storage where they were started.
Generated station production is distributed across fixed simulation steps,
with roughly one update per station per simulated second, including when the
player is away. Saved jobs and scheduler progress resume on load; older saves
start generated automatic production from their saved market stock without
retroactive progress. No simulation advances while the game is closed.
Stations with an unrecognized role have no automatic production. Generated
stations do not have the starter station's background market consumption.
Station-relative velocity assistance helps match
the host's orbital motion near a station. Nearby generated exterior modules have
collision cover, with clear vertical approaches to each berth. The selected
berth stays reserved until undocking or cancellation; its stable station and
port IDs are saved while docked. Existing single-port saves retain their primary
berth. The player and station colliders share the docked ship's moving frame;
orbital movement and floating-origin rebases preserve their local poses.
Station cruise and NPC docking remain unavailable.

Manual generated-station checks:

- Dock at a secondary bay around a moving planet or moon, then press E/west.
  Confirm the exit is beside that ship, the floor is solid, and the ship stays put
  relative to the bay while looking around.
- Walk through the lit corridors to the shared room and other bays. Check wall
  blocking, jumping/crouching and the ship locator on the return route.
- Inspect bay roofs and entrances from inside and outside, and check that
  furnishings are player-scaled and do not obscure exits or boarding points.
- Save on foot in a corridor and standing or crouched in the room, load, and confirm the same station,
  position, orientation and reserved bay. Return, board and undock.
- At two generated stations, trade and transfer cargo. Save on foot, reload,
  and confirm each market and personal storage remains independent.
- Revisit the starter station and check its existing hangar, concourse and
  terminal behavior and inventory are unchanged.

The starter station also consumes its own market stock: one electronics every
300 simulation seconds and one hull component every 600 seconds. Missing goods
are skipped, not owed later. This does not use personal storage or ship cargo.
Consumption continues while away, and its timers are saved; no time passes
while the game is closed. Older saves start the timers from zero.

One background trader alternates buying and selling one refined metal at that market
every 120 simulation seconds, using its own limited credits and inventory.
Blocked attempts are skipped. It uses the same prices and transaction rules as
the player, without accessing player storage or cargo. Its account and timer
are saved, continue while away, and do not advance while the game is closed.
Older saves start with a fresh trader. Set `traderIntervalSeconds` in the
exploration options to configure the interval for a new trader; saves retain
their configured interval.

One additional background route carries one refined metal from a source market
to a destination market in the same settled system, then returns empty. The
deterministic selection prefers two non-starter stations, falling back to a
pair including the starter only if necessary. Universes without a settled
two-station system have no route; no stations are added.

The route trader starts with 250 credits and four cargo slots (25 units per
stack). Both markets use their normal initial stock and credits. Each purchase
and sale uses the existing atomic market transaction and stock-dependent prices:
goods and credits move between the station and trader, never the player.
Blocked purchases wait at the source; blocked sales retain their cargo at the
destination. There is no guaranteed profit, subsidy, replenishment or alternate
route, so exhausted funds or markets can stall trading indefinitely.

The trader reserves an operational bay through the same reservation system as
the player, waits above the station if all bays are occupied, then approaches
and docks. Loading or unloading takes a deterministic 120–300 simulated seconds.
Blocked transactions retry while docked using `routeTradeIntervalSeconds`
(default 120); successful transactions are followed by departure before the bay
is released. `routeTravelSeconds` (default 180) sets each travel leg. Credits,
cargo, route IDs, docking phase, reservation, timers and durations are saved.
Simulation continues across unloaded environments and other systems, but not
during rendering alone, pauses or offline time. Older saves initialize a fresh
route without changing the existing starter trader, facilities or saved markets.

While you are in the route's system, the trader appears as one flat-shaded
hauler whose design is fixed by the universe seed and route. Its pose is derived
from the saved phase and timers and from the moving station visuals. Waiting
ships hold 500 m above the station in its local up direction.
Travel is eased near each end. The rendered path is replanned around the current
physical radii of stars, planets and moons, including the docking approaches.
Set `routeSafetyMarginMetres` in the exploration options to change the default
20,000-metre celestial clearance; the planner adds a small numerical buffer.
The visual only reads the trader and has no
physics collider. It does not avoid ships, stations, rings or other small
obstacles, predict future body motion, or guarantee a continuous swept path
between frames. Detour changes can cause a visible jump. If a station or its
docking path lies inside the margin, or the bounded planner cannot find a route,
the trader visual is hidden and a warning is logged; trading continues normally.
The mid-leg ship is usually too fast and distant to see.

In the exploration panel, select an **EXPLORATION SAVE SLOT** and use **SAVE
FLIGHT/SHIP** or **LOAD FLIGHT/SHIP**. Saves require the Electron application.
Saving is available during conventional space or planetary flight, and while
landed whether piloting or on foot. Landing, takeoff, boarding/exiting, cruise
or jump travel, and the sector map must be finished/closed before saving.
Saving is also available fully docked at a generated station aboard or on foot,
or at the starter station aboard or on foot in its hangar, corridor or concourse. Docking and undocking
transitions must finish first. Loading restores station-relative ship and
player poses, the reserved port, walking/pilot ownership and camera state;
station colliders are rebuilt before simulation resumes. Its storage and facility jobs
are saved together by stable station ID, including generated station markets
and jobs; a running job resumes with its remaining simulation time
and does not advance while the game is closed. Older refinery jobs are restored;
older saves without production jobs start with idle facilities.
Older saves without generated station facilities start those facilities idle.
Generated-station saves retain station/bay identity, interior generation version,
and station-local ship/player poses, pitch and crouch. Loading checks the
regenerated berth, deck support, headroom and capsule clearance before restoring
walking ownership. Older system-axis dock saves and starter-station saves remain
supported; meshes, colliders and runtime entity IDs are never saved here.
Flight saves restore the current system and simulation time, ship pose and
velocity, system/planet reference frame, pilot ownership, flight input
settings, and cockpit/chase camera mode and look. Live thrust/steering commands
are cleared on load. When restored within the planetary collision region,
simulation remains paused until terrain collision cover is rebuilt. Surface
saves continue restoring landed/on-foot poses and ownership; terrain meshes and
colliders are regenerated, not stored. These slots are separate from the
environment demonstration's slots.

For manual tuning, pass `flightAssistance` and `landingAssist` objects to
`PlanetaryExplorationDemo.create(engine, elements, options)`. Flight assistance
accepts `assistAltitudeMetres` (250000), `surfaceMaxSpeed` (120),
`surfaceBoostSpeed` (240), `surfaceAcceleration` (100),
`surfaceDeceleration` (180), `surfaceBraking` (400), `gravityScale` (0.2),
`surfaceManeuverability` (2), `surfaceSteeringSmoothing` (8),
`gravityDamping` (1.5), `clearanceMetres` (20), and `surfaceSweepStep` (2).
Landing settings are `maxAltitude` (150), `maxSpeed` (15), `maxSlopeDegrees`
(20), `clearance` (1), `searchRadius` (40), `approachSpeed` (10),
`descentSpeed` (5), `rotationSpeed` (1 rad/s), `takeoffHeight` (30), and
`takeoffSpeed` (8). Distances are in metres and speeds in metres per second.
The speed and steering settings blend back to the existing space-flight values
at altitude. `flightInput` overrides the existing flight demo's mouse
settings. `planetFrame` accepts `enterRadius` (8) and `exitRadius` (10),
measured in body radii; the exit threshold must exceed the entry threshold.
These are code options, not a settings screen or persistent preferences.

The distant physical-scale body mesh remains in use until the ship approaches.
The existing worker-backed spherical terrain then refines around the view
camera, and the same generated terrain chunks supply a local collision cover.
The ship receives damped, reduced radial inverse-square gravity and a sampled
terrain clearance correction during conventional flight. Planet positions and flight remain
in the stellar render frame; terrain geometry, atmosphere and collision
sampling are body-relative. Floating-origin shifts therefore do not alter
authoritative AU positions or terrain seeds.

Near a solid body, conventional flight uses its translating and rotating frame.
The frame uses the generated axial tilt and rotation period (24 hours for
moons without one). Entry and departure preserve world pose and velocity;
use the brake to reduce any surface-relative drift after arrival. Cruise
continues to own its motion. Terrain, ships and characters share the
interpolated planet pose between fixed simulation steps.
Frame handoffs happen before fixed-step planetary motion, so orbital and
rotational movement are inherited once rather than reapplied on departure.
Exploration keeps orbital time at one simulation second per real second even
far from planets. The sector demonstration's accelerated orbital clock is not
used here: inheriting time-accelerated planetary motion could create enormous
drift and excessive discrete collision-sweep work.

Conventional flight matches a nearby station's current motion, including
generated stations around bodies without solid terrain. Hold S or the gamepad
left trigger to stop relative to it. Assistance begins within 2 km, ends beyond
3 km, and changes velocity gradually; a very fast approach still requires
time and distance to slow down. The starter station retains its existing
docking behavior. Generated stations also support station cruise.

The debug menu (backquote) can teleport a piloted, undocked ship near stars,
planets, moons and stations in the current system. Each star is listed
separately. Arrivals use a clear offset and the destination's motion; normal
gravity and flight continue afterward. This does not enable cruising to stars.

For intermittent stuttering, open the debug menu and select **SHOW RECENT SLOW
FRAMES**. It reports the latest eight intervals of at least 250 ms, their total
count, terrain/render timings, resource counts, and ship/collider context. The
report is local and is cleared when the environment reloads; copy it before
reloading. GPU timing is included only when the performance overlay was enabled.
On desktop, **F** and the fullscreen button toggle Electron-native window
fullscreen, rather than HTML fullscreen. Localhost/browser execution retains
HTML fullscreen. Restart Electron after updating the main process or preload
bridge. This provides an alternative fullscreen path for comparison; it is
not a verified fix for the intermittent presentation stalls.
The report records every interval at or above 250 ms, retaining only the latest
eight; the 250 ms display refresh is not a recording rate limit. It samples
between terrain updates, not between frame starts. When consecutive frame
callbacks are available, `intervalPartitionMs` splits that interval into the
previous callback's tail, time between callbacks, and the current callback
before the sample. `intervalCpuMs` totals fixed-world and Rapier steps plus
terrain, rock and flora collider-update calls between samples; these timings
can overlap and must not be added together. The callback gap includes normal
frame scheduling and other unmeasured work; it does not identify a GPU, GC or
operating-system cause. Timing is unavailable when callbacks cannot be paired.
Individual CPU timings are null when their source is unavailable. Worker message
timings cover the synchronous handler and dispatch, but not message decoding or
subsequent promise callbacks. The bounded long-task and GC entries use the same
performance-clock origin as `elapsedSeconds`; observer delivery may be delayed,
and unsupported observations are marked unavailable. They do not prove GPU or
operating-system causes. Enable the overlay before reproducing to collect GPU
timings, where supported.

Caught physics faults are reported separately from runtime errors, including the
original stack, step phase, collider counts and bounded pose samples. The first
fault triggers one collision-world rebuild; a subsequent fault stops simulation
rather than repeatedly rebuilding a potentially unsafe physics world. The report
can contain error messages, stacks and entity names; review it before sharing.

During one normal cruise approach, enable the performance overlay before
approaching the planet (for optional GPU timing), then open backquote and select
**SHOW RECENT SLOW FRAMES** after the pause. Copy the entire report before
reloading; no profiling run or altered flight controls are needed.
`currentContext` includes physics faults even if no slow frame was recorded,
the selected/reference-frame body and external-movement state.
`physicsStatus` distinguishes normal operation, a rebuilt world awaiting its
first successful step, operation after rebuilding, and a stopped physics loop.
The historical `physicsError` remains present after successful recovery; it
does not by itself mean physics is still failing. Faults include the original
untruncated stack, recovery duration/status/warnings, and the last eight collider
creations/removals (mesh counts, not mesh buffers).

`intervalWork` provides call counts, total/max CPU milliseconds and byte counts
for available terrain colouring, geometry allocation, build-budget processing,
publication/stitching, selection, scheduling, visibility, disposal, rock
streaming, worker dispatch, result-promise callbacks, physics pose synchronization,
trimesh creation, recovery, and WebGL buffer submissions. `pendingTerrainBuilds`
shows the completed-result backlog. `recentWork` retains only the latest eight
operations taking at least 4 ms, with performance-clock timestamps and bounded
context. These nested timings overlap: do not sum them. Buffer bytes and geometry
allocation bytes are partial accounting, not total memory or measured GPU cost.
Upload timings measure CPU submission, not GPU completion; GPU query backlog is
capped at eight. Worker-result callbacks exclude browser decoding and worker-side
generation. Long-animation-frame script attribution is also included where
Chromium supports it, with at most eight entries/scripts per entry. Unsupported
sources are absent or explicitly marked unavailable.

Large callback gaps with no comparable measured work remain unattributed.
Long-task/script overlap, upload submission time, recovery time and result
backlogs can narrow hypotheses, but do not alone establish that terrain,
workers, GPU work, GC or a Rapier trap caused the pause. The message
`unreachable` alone does not identify the underlying WebAssembly failure.

The same menu shows the verified starting-system flora patch. **VISIT PATCH**
places a piloted, undocked ship 35 m above the guarantee's stored landing site,
level and nose toward the patch about 30 m away. Press **L** to land, then
**E** to leave the seat; if collision cover is still streaming, wait and retry.
The button works only while in the starting system. Saves that predate the
verified patch have none, and the menu says so.

Under **DIAGNOSTICS**, **SHOW COLLIDERS INSTEAD OF TERRAIN** hides the terrain,
rocks and flora and outlines every physics collider, including the ship and
stations. Close the menu to look around. No terrain lines means no terrain
collider exists, as expected high above the surface. The setting is not saved.

Use **DEMOS** to open the scrollable demo selector, and select a demo to close
the menu. Tab and Enter/Space operate the menu and panel controls. Click the
canvas to return keyboard and mouse control to the game; Escape releases the
mouse. The HUD rail and terrain panel scroll independently in smaller windows.
Open **DIAGNOSTICS** in the HUD for system and resource details.

The terrain panel remains available for diagnostics and quality tuning. The
exploration demo hides its surface-session entry/return controls; they belong
only to the separate terrain inspection demo. Use **MINIMIZE** on the panel
to hide its controls and **EXPAND** to restore them; Escape releases the mouse
first if it is captured. The performance readout and graph are inside the panel;
their setting is retained when the panel is minimized and expanded.

Older saves retain their surface-rock placement and mining IDs. New games use
terrain-aware rock placement while keeping deterministic IDs. Most yield stone;
iron, copper, silicon and crystal occur in locally clustered deposits, in that
order of decreasing abundance. Iron and copper reflect their relative base
market values; silicon and crystal do not yet have market prices. Deposit
sampling uses planet-relative coordinates, independent of terrain LOD and cube
faces. Mined rock IDs remain depleted after regeneration and loading, including
IDs from older saves; unmined rocks may have different resources after this
distribution change. Solid surfaces retain the existing resource eligibility
rules.

Ship interiors, atmospheric flight forces, new atmospheric effects, and
additional generated content are not implemented. The exit search samples a
few sites near the ship; uneven terrain or obstacles can prevent exit.
Saves during interstellar travel, cruise, sector-map use, landing, takeoff, or
boarding/exiting are rejected rather than recording a transient state.
Character velocity is reset on load; terrain meshes and colliders are
regenerated, not stored. Landing is an arcade assist,
not a landing-gear or rigid-body simulation; its search and clearance checks
sample a limited number of points and collision motion uses discrete box steps.
Planetary gravity is a lightweight ship-level approximation, and
terrain protection combines streamed trimesh colliders with a radial sampled
surface clearance; it is not a full rigid-body vehicle simulation. Collision
covers follow the visible terrain LOD and may lag refinement by a frame. A
stationary observer's cover is rebuilt when the terrain beneath it becomes two
or more levels finer; smaller changes wait until the observer moves.
