# Phase 15: interplanetary and interstellar travel

The default [GAME](./GAME.md) entry now reuses these travel systems alongside
planetary landing and walking. Local celestial HUD labels and fixed-size
distant-body point fallbacks make outer-orbit destinations identifiable without
exaggerating physical body meshes.

The **INTERSTELLAR TRAVEL DEMO** combines the generated 250-system sector,
local solar-system generation, arcade flight, authoritative astronomical
coordinates, and existing environment transitions. The player can fly
conventionally, engage cruise with or without a target, or confirm a distant
generated star and jump directly from the cockpit. The optional sector
map is not required for either travel system.

## Architecture and ownership

- `src/game/travel/propulsionState.js` defines the shared
  `PropulsionStateComponent` and explicit propulsion states. It is game-owned;
  engine controllers and persistence do not import game modules.
- `CruiseDriveSystem` advances local travel in the ECS fixed-step loop. It is
  independent of ship geometry and accepts a provider for stable-ID moving
  celestial destinations.
- `JumpDriveSystem` validates stable generated system IDs and coordinates
  asynchronous environment preparation, transition commitment, arrival,
  failure recovery, and future resource hooks through injected adapters.
- `AstronomicalFlightSyncSystem` bridges conventional local flight to
  `AstronomicalPositionComponent`. It accounts for floating-origin shifts and
  subtracts translation already written authoritatively by cruise, including
  the final swept safety-boundary step that releases drive ownership. GAME
  runs this synchronization after frame motion and conventional integration
  so HUD distances and the ship's completed fixed-step pose agree.
- The integrated demo installs a `FloatingOriginSystem` with a 1,000-display-
  unit threshold and registers the camera and local-system presentation groups
  as rebasing participants.
- `SectorNavigationDemo` composes those systems with `NavigationState`,
  `LocalCelestialTargetingSystem`, `UniverseGenerator`,
  `EnvironmentManager`, `TransitionManager`, and `NavigableStarfield`.
- `InterstellarSystemEnvironment` is a demo-owned low-poly visualization. Each
  generated solar system is prepared in its own environment scope. Its render
  meshes and shader/particle resources are not persistent game state.
- Normal travel uses metre-scale local transforms, exact planet/moon radii
  converted from kilometres, and stellar radii converted from solar units.
  Orbital positions remain at generated AU values. A logarithmic depth buffer
  and system-dependent camera range support the local astronomical scene;
  sub-pixel bodies use point rendering sized from physical angular diameter.
  The separately labeled Solar System Generation Lab is the only view that
  exaggerates body radii.
- `RetroTravelEffects` combines deterministic pixel streaks with an original
  faceted violet, ship-aligned tunnel surrounding the camera during jump transit.
  Nearby ship geometry remains in front of the tunnel. It supports `intensity` from 0 to 1 and
  `reducedFlashing: true`; pass `travelEffectIntensity` and `reducedFlashing`
  when constructing `SectorNavigationDemo` to adjust it.

The existing player and spaceship entities remain persistent-owned by the
source environment and are transferred together. Their ECS identity,
components, pilot seat, controller ownership, and world are not recreated.
Engine lifecycle and render composition stay under the existing entry points.

## Propulsion states

`PROPULSION_STATES` exports the following user-visible modes:

```text
Conventional flight
Cruise charging -> Cruise acceleration -> Cruise travel
                  -> Cruise deceleration -> Cooldown
Jump request -> alignment in conventional flight -> Jump charging
             -> Jump transit -> Jump arrival -> Cooldown
```

Only one propulsion mode can control translation at a time. Cruise marks
`SpaceshipFlightComponent.externalMovement` while it owns movement; conventional
flight retains steering and continues to run at the fixed simulation timestep.
Jump validation refuses a second drive while a cruise, jump, arrival, or other
incompatible state is active. Charging can be cancelled; cancelling an active
cruise begins controlled deceleration. Jump cancellation is accepted until the
environment transition begins.

`PropulsionStateComponent` exposes state, progress, destination ID/name,
warning, cruise speed, travelled metres, jump range, and cooldown time to HUD,
effects, and other systems. Render and audio consumers can observe that
component without owning propulsion rules.

## Interplanetary cruise

Cruise changes the ship's segmented astronomical position and local transform
continuously; it never places the ship directly at its destination. The target
provider is queried every fixed step, so current orbit positions are followed
throughout travel. Cruise can also be engaged without a destination, following
the ship's heading; the system API optionally accepts a `THREE.Vector3`
direction. Select a local destination by left-clicking while aiming at it or
through the local map. Celestial bodies at or within 10,000 km of their
surfaces cannot be selected; existing body selections are cleared inside that
distance after any active cruise ends. This restriction does not apply to
stations.
Stars and gas giants (`classification: 'gasGiant'`) remain selectable navigation
destinations, but attempting cruise toward them displays a body-specific
unavailability warning without charging the drive or clearing the selection.
This restriction applies in shared cruise engagement logic for both keyboard
and controller input; eligible planets, moons and stations retain the existing
departure and safety checks.
Destination coordinates are converted into the ship's astronomical reference
frame before distance, arrival-safety, and ETA calculations. In GAME, aiming
the ship at a planet or moon during cruise acquires a soft steering lock. The
lock tracks the moving body, but deliberate steering can override and release
it. It does not change the selected navigation destination; independent free
look does not acquire a lock. The HUD identifies the locked body.

Planetary departure requires at least 1 km above the sampled local terrain.
Within the surface-assistance altitude or the local body's safety envelope,
the ship must point away from the surface; the drive permits outward escape
without disabling collision checks for other bodies. Terrain sampling accounts
for the body's rotation.

While cruise charges, the planetary exploration ship stays in its departure
body's frame, following its orbital motion and rotation so its body-local
position holds still; pilot-controlled speed pauses until travel or
cancellation. Gas and ice giants have no planet frame, so only their orbital
motion is followed. When travel begins, the carried velocity fades linearly to
zero over `departureCarrySeconds` (2 by default, 0 disables it) and is included
in the swept safety checks. A charge started under station velocity assistance
is not carried.

Station targets use their moving positions and stop outside a 100 km safety
boundary. The route to that boundary is checked against celestial
safety envelopes before charging and during travel; an obstructed route
produces a warning and cancels cruise. Arrival transfers station velocity to
conventional flight in the planetary exploration environment.

Every other cruise exit (planet or moon arrival, safety-boundary stop, and
cancellation during charging or travel) makes the planetary exploration ship
co-move with a reference body: the arrival target, otherwise the nearest planet
or moon within the planet frame's entry radius. The inherited velocity is the
body's orbital velocity, plus surface rotation for solid bodies within that
radius. Ship position is unchanged. Without a reference body the ship is left at
rest in system axes. A safety exit by a station instead inherits that station's
velocity.

In the travel demo, the drive accelerates to its configured maximum, estimates braking distance
from current speed, and automatically enters deceleration before the safety
boundary. Each fixed-step movement is swept against all stars, planets and moons
in the current system, not just the selected destination. The sweep uses each
body's authoritative start/end orbital positions, so moving planets and moons
cannot be tunnelled through at high cruise speed. A selected destination retains
its arrival behavior; an intervening or untargeted body clamps movement at its
safety boundary and begins cruise disengagement.
Arrival at the selected target clears its selection. Manual cancellation and
automatic exits caused by another body or station preserve the selection.

GAME enables proximity-based speed control. Each fixed step finds the smallest
surface altitude (center distance minus physical radius) among all stars,
planets, moons and stations, using their current positions. For altitude `h`, the
allowed speed is `minimum + (maximum - minimum) * (h / (h + distance)) **
exponent`. With no bodies it is the maximum. Actual speed approaches that limit
at the configured acceleration or deceleration, without automatically engaging
the drive. Braking and swept safety checks still run independently; an emergency
boundary hit stops cruise immediately. Stations use a 100 km safety radius;
planet and moon boundaries include their physical size and terrain clearance.
Moving bodies are swept using their start and end positions. Solid bodies in
GAME add a conservative bound on
their generated terrain relief to the safety radius, in addition to the
configured clearance. Proximity altitude still uses the physical radius.

GAME accepts `cruiseConfig` options when constructing `GameEnvironment`:
`maximumSpeed` (500,000,000,000 m/s), `acceleration`
(50,000,000,000 m/s²), `deceleration` (500,000,000,000 m/s²),
`initialSpeed` and `proximityMinimumSpeed` (300,000 m/s each), and
`proximityAccelerationFactor` (0.5 per second). Acceleration is capped by
the configured acceleration and by this factor times the greater of current
speed and minimum speed. Other settings include
`proximityDistanceMetres` (200,000,000,000 m), and `proximityExponent` (1).
`proximityEnabled` defaults to true in GAME, and `autoSteer` defaults to false;
the travel demo retains its existing behavior. `arrivalSafetyDistance` is
50,000 m and `terrainClearanceMetres` is 10,000 m in GAME. The speed curve is
a target, not a guarantee of instantaneous compliance; emergency boundary
stops can be abrupt. ETA remains a rough estimate and does not predict the
proximity curve or future orbits.
On charge completion, both propulsion and flight velocity immediately receive
the entry speed: the greater of `initialSpeed` and the enabled proximity
minimum. The same speed is used by activation safety checks. Subsequent fixed
steps move the ship and accelerate it using the existing proximity limits.

GAME's `cruiseMouseSteeringScale` option defaults to `0.35`, applied to both
mouse movement and virtual-joystick steering output while cruise is active.
It does not change gamepad steering, free-look sensitivity, or normal flight.
`cruiseConfig.aimAssistDegreesPerSecond` (2), `aimAssistResponse` (3 per
second), and `aimAssistReleaseDegrees` (6) tune lock correction and release.
The existing local targeting cone acquires the lock. The drive API also
supports `setAimLock(entity, stableBodyId)`; assistance is disabled by default
outside GAME.

Celestial safety boundaries use the body's authoritative physical radius plus
`arrivalSafetyDistance`, `terrainClearanceMetres`, and
`atmosphereClearanceMetres`. The latter two default to zero and can provide
additional clearance for future surface relief and atmospheres without
exaggerating celestial radii. Steering remains available but is limited to the
configured cruise steering rate.

Core `CruiseDriveSystem` tuning defaults are charging 1.5 seconds,
acceleration 25,000 m/s², deceleration 40,000 m/s², maximum speed 250,000 m/s,
initial speed 0 m/s, arrival safety distance 20,000 m, and
terrain/atmosphere clearances of 0 m and cooldown 3 seconds. The minimum
surface departure altitude is 1,000 m and station arrival distance is
100,000 m. Engagement checks include a configurable `activationSafetySeconds`
margin, defaulting to one 1/60-second simulation step. Integrations that
need system-wide protection provide `getSafetyBodies(deltaSeconds)`, returning
each body's stable ID, frame, start and end `SegmentedPosition`, and physical
`radiusMetres`; stations also identify their `kind`. The integrated demo supplies
all stars, planets, moons and stations in the current system. It overrides core tuning values with
gameplay-scaled travel speeds. `metresPerLocalUnit` must match the renderer's
local scale and is `1` for the integrated metre-scale travel renderer.

Cruise APIs:

- `new CruiseDriveSystem({ coordinates, getDestination, getControlledEntity,
getSafetyBodies, getDepartureSurface, getDepartureVelocity, onStationArrival,
onExit, config })`
- `isHoldingDeparture(entity)`
- `setDestination(entity, stableBodyId)`
- `engage(entity, { destinationId, direction })`
- `disengage(entity, warning)`
- `getEstimatedArrivalSeconds(entity)`

ETA is an approximate acceleration/cruise/braking estimate based on the
current target pose. Arbitrary directions do not have a destination ETA.
`getDestination(id, deltaSeconds)` supplies a predicted position for moving
station arrival. `getDepartureSurface(entity)` supplies the sampled altitude,
body ID, world-space up vector and optional `nearSurface` flag;
`onStationArrival(entity, velocity)` receives
the station velocity in the ship's astronomical frame.
`onExit(entity, destinationId)` reports every other release to conventional
flight; `destinationId` is set only for arrivals.
`getDepartureVelocity(entity)` returns the velocity, in metres per second, that
a charging ship is being carried with, or `null`. While `isHoldingDeparture` is
true the integration moves the ship, and `AstronomicalFlightSyncSystem` must be
told so through its `isCarried` option.

## Interstellar jumps

Direct cockpit star targeting updates the same stable `NavigationState`
destination used by the optional sector map. Confirm the target with Enter or
standard gamepad south, then engage the drive. The map only provides another
way to choose a destination. Any generated system within jump range is
reachable; no lanes or predefined routes are imposed.

`JumpDriveSystem.validate()` checks a selected non-current system, propulsion
availability, configured jump range, minimum departure distance, and the
`canAfford` hook. The default departure-distance adapter returns zero, so
applications must supply a real safe-distance query to allow jumps. `canAfford`
and `consumeResources` are extension points only; this phase does not implement
fuel or energy inventory.

After a valid request, the HUD prompts `ALIGN SHIP TO TARGET` until the ship
faces within five degrees of the selected system. Flight steering remains
available during alignment; K or the gamepad cancel action cancels the request.
Changing or clearing the destination also cancels it. Charging begins
automatically once aligned and the map is closed, after the drive constraints
are checked again. The required `getAlignmentAngle(entity, systemId)` adapter
returns the ship-to-target angle in radians. Optional `canStartCharging` and
`canContinueAlignment` adapters guard map and pilot availability.

From charging through arrival, pilot flight commands and target changes are
disabled. Camera view changes, free look, and pause remain available. Flight
controls return after arrival, cancellation, failure, or interruption.

After charging, destination solar data and render resources are generated
deterministically on demand. The current environment remains active while the
destination is prepared and during the original shader-based transit effect.
Only after preparation succeeds does `TransitionManager` activate the
destination and transfer the existing player and ship. The demo places arrivals
outside the full orbital envelopes and physical radii of every star, planet
and moon, including cruise safety clearance. The deterministic position remains
clear as those bodies move. At transfer, the ship faces the primary star's
current position; its forward flight speed is preserved and therefore follows
the new orientation. The authoritative position and render pose are synchronized
before committing the new current-system ID. That commit
also refreshes starfield directions. The old source environment and its
resources are released after a successful commit.

`SectorNavigationDemo` accepts `arrivalConfig.minimumDistanceMetres` (default
0.5 AU from each star's centre), including for systems without planets, and
`arrivalConfig.safetyDistanceMetres` (default zero). The effective safety
clearance is at least the configured cruise arrival, terrain and atmosphere
clearances combined, plus the ship's collision bounding radius. More distant or
larger bodies increase the arrival distance automatically.

Preparation or transition failure leaves the source system and navigation
commit intact, reports a propulsion warning, and releases prepared destination
resources. A selected destination may be retried. Cancellation is supported
while charging or preparing and is refused once the transition has begun.
Default charging/transit/arrival/cooldown durations are 4, 5, 1.5, and 6
seconds; these and `alignmentDegrees` are configurable.

Jump APIs:

- `new JumpDriveSystem({ navigation, transitions, prepareDestination,
sourceEnvironmentForSystem, entitiesForTransfer, getDepartureDistanceMetres,
getAlignmentAngle, canStartCharging, canContinueAlignment, getArrival,
applyArrival, canAfford, consumeResources, releaseSource,
cleanupDestination, onCommit, onError, config })`
- `validate(entity, destinationId)`
- `engage(entity, destinationId)`
- `cancel(entity)`

Environment preparation and transition are asynchronous, but the engine and
ECS world continue running. There is no application reload or conventional
loading screen.

## Input and HUD

In the travel demo, keyboard and standard gamepad bindings are:

| Action                                  | Keyboard | Gamepad                |
| --------------------------------------- | -------- | ---------------------- |
| Confirm star destination                | Enter    | South / button 0       |
| Engage or disengage cruise              | C        | Select/Back / button 8 |
| Engage jump drive                       | J        | Start/Menu / button 9  |
| Cancel jump charge or decelerate cruise | K        | button 10              |
| Open optional sector map                | M        | North / button 3       |

Bindings are registered in the existing action-based `InputManager`; device
polling and drift handling remain in the engine. The sector-map input context
is separate, so map actions do not activate flight or propulsion actions.

The navigation overlay reports propulsion mode, velocity, local or interstellar
destination and distance, approximate arrival time, progress/charging,
jump-range status, cooldown, and warnings. It also shows system, authoritative
position, active environments, resource counts, and FPS. A technical scale
readout shows the 20 m ship dimensions, selected body radius, center distance,
surface altitude, apparent angular diameter and astronomical reference frame.
Distances use metres, kilometres, AU, and light-years as appropriate. The
generated marker and propulsion readouts are synchronized from navigation and
propulsion state.

## Persistence and interruption recovery

Use the existing save `gameState`; no engine serializer imports game code:

```js
const gameState = demo.saveGameState(existingGameState);
await engine.saveManager.update(saveId, { gameState });
// Regenerate the same universe and load its committed environment first.
await demo.restoreGameState(result.save.gameState);
```

Navigation uses stable system IDs, and the propulsion snapshot records only
versioned state, stable destination IDs/names, cruise speed, and travelled
distance. The existing ECS codecs persist the stable player/ship identities,
spaceship configuration, transforms, and segmented astronomical coordinates.
The generic spaceship-flight codec stores zero speed while cruise owns
translation, preventing a saved transit speed from being replayed as
conventional flight.

Saving during temporary propulsion is allowed. Cruise and jump are not resumed
from a save: loading maps those transient modes back to conventional flight,
zeros cruise speed/progress/cooldown, retains a valid selected destination, and
sets an interruption warning. Unknown saved destinations are cleared. A jump save therefore returns to the last
committed current system; an uncommitted destination never overwrites
navigation state. The demo restores the generated environment matching the
committed navigation ID before applying the rest of the navigation snapshot.

`saveGameState(existing)` and `restoreGameState(gameState)` are demo helpers;
applications remain responsible for invoking them alongside the existing
`SaveManager` world/coordinate save flow. There is no save-slot UI in the travel
demo.

## Visual effects and resource ownership

Cruise charging/travel and jump charging/transit/arrival use deterministic
procedural pixel streaks with distinct cyan and violet modes. Arrival feedback
is adjustable and reduced-flashing mode suppresses the pulsing modulation.
Cruise uses actual speed relative to the drive's minimum and maximum, with a
logarithmic curve across the large speed range. At minimum speed, brightness
is capped at about 21% of configured intensity and roughly 12% of the existing
360 particles participate; at maximum speed these reach 85% and 75%.
Particle visibility blends over stable ranks rather than abruptly adding
points. Intensity and density smooth toward their speed-dependent levels with
a 0.25-second response time after entry, and brightness fades out after cruise
ends. Entry shows the minimum-speed effect immediately, without a density or
brightness fade-in. Particle motion increases smoothly from 70 to 420 local
units per second as cruise speed rises; an integrated, wrapped phase prevents
position jumps when speed changes. Charging at zero speed has no cruise
particles. Placement, pixel style and jump effects remain unchanged.
All shader materials, geometries, celestial meshes, and environment-owned
systems are released when their environment or demo is unloaded. The existing
retro renderer and low-resolution nearest-neighbor pipeline are unchanged.

## Demonstration and limitations

The original scale mismatch came from rendering one AU as only 12 local units,
while the temporary ship model was several units long and celestial radii were
logarithmically exaggerated. That made the ship appear comparable to planets
and compressed interplanetary distances. Normal travel now maps one local unit
to one metre, renders body centers at authoritative AU distances and uses
physical radii; the temporary ship is 20 m long, 12 m wide and 5 m high.
Cruise speeds remain gameplay-tuned rather than compressing the universe.

The integrated demo starts in one of the deterministically generated 250
systems, renders its local celestial bodies, supports conventional flight,
reticle and local-map targeting, and direct interstellar targeting, and can
repeat jumps between reachable systems. F6 remains a debug relocation shortcut, not a required route or travel
action. The optional sector map remains available with M.

This phase does not add detailed planetary terrain, collisions with celestial
bodies outside the cruise safety boundary, atmospheric entry, landing,
stations, fuel economy, combat, factions, or missions. Cruise evaluates moving
targets at fixed-step intervals rather than predicting future orbital
trajectories. The demo ship remains temporary low-poly geometry. NPC entities
can use the propulsion systems with their own adapters and input owners, but the
integrated demo exposes only the player's controller. Physical keyboard,
mouse, and gamepad hardware must still be checked in the packaged application;
automated coverage exercises the action and gamepad abstraction, not a physical
device.
