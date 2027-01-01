# Sector navigation

The **INTERSTELLAR TRAVEL DEMO** composes the generated universe, arcade flight,
astronomical coordinate system, and input manager. Navigation owns stable
candidate and destination IDs; Phase 15 travel consumes those IDs without
adding predefined routes. A fresh seed is generated when the demo is started;
the first generated system is the player's starting system.

## Architecture

- `NavigationState` in `src/game/navigation/navigationState.js` stores the
  current system, candidate, confirmed destination, and discovered system IDs.
  IDs are stable generated identifiers, never ECS entity numbers.
- `StarTargetingSystem` in
  `src/game/navigation/starTargetingSystem.js` converts system positions from
  the `sector` frame through `AstronomicalCoordinateSystem` and compares unit
  direction vectors.
- `NavigationHud` in `src/game/navigation/navigationHud.js` projects candidate
  and destination markers with the active camera projection, without updating
  the simulation or generating sector content.
- `NavigableStarfield` in
  `src/engine/rendering/navigableStarfield.js` batches accessible systems into
  one vertex-colored `THREE.Points` object. The first generated star represents
  a binary or trinary system, so each system is one destination. Faint stars
  receive a visibility floor; generated stellar color and luminosity inform
  their appearance.
- A second seeded point batch contains decorative stars. It has no system IDs
  and is not passed to target selection.
- `SectorMap` in `src/game/navigation/sectorMap.js` draws the entire sector in a
  rotatable depth-projected view. It reads and changes the same
  `NavigationState` as direct targeting.
- `SectorNavigationDemo` composes those systems with `FlightDemo`; it disables
  the temporary flight starfield in favor of the generated sector.

The distant point field is centered on the render camera every frame. Its
directions are derived only from authoritative sector coordinates, not local
ship positions, so normal flight and floating-origin rebasing introduce no
visible parallax or direction changes. A current-system change rebuilds those
directions from the new origin. Graphics remain subject to the engine's retro
internal resolution and nearest-neighbor upscaling.

## Distant nebulae

`generateSectorNebulae()` in `src/game/universe/sectorNebulae.js` derives three
or four visual-only clouds from the saved master seed using its own versioned
seed path. Their centers lie beyond the sector boundary; widths, heights, rolls,
palettes and brightness vary. Existing system generation, positions, manifests
and save formats are unchanged. Loading rebuilds the same clouds, including
for older saves. Clouds are not targets, navigable objects, physical gas or
colliders.

`SectorNebulaBackground` in `src/engine/rendering/sectorNebulaBackground.js`
retains one 96-by-96 RGBA texture per cloud. Seeded warped wisps and dark dust
gaps are computed in eight-row batches that yield to the event loop during
initialization, never during flight. Textures use linear filtering to avoid
shimmering; the game's low internal resolution provides the retro pixels.

Each cloud is a fixed, rolled plane in sector light-years. Its tessellated
vertices subtract the current system's position, rotate through the sector's
universe-frame orientation (the same axes used by star targeting), then
normalize onto a camera-centered shell inside the starfield radius. Projection
changes only with system position, sector rotation or render range; camera
turning does not rotate the clouds. Rebases and planetary/interior frame changes
only translate the shell with the camera.

Approximations: local AU-scale travel uses the current star system as observer,
as the starfield does; interstellar relocation changes direction and angular
size immediately to the destination view. These are thin luminous patches, not
volumetric gas. Dust removes cloud emission rather than dimming stars. Subdued
alpha blending, transparent texture borders and early transparent render order
leave most of the sky dark, preserve stars, and allow opaque planets and ships
to occlude the clouds. No animated noise or camera-facing billboards are used.

The sector map reuses the cached cloud pixels and three sector-space corners of
each plane. The same rotation, pan and light-year scale used for star systems
transform those corners into a textured parallelogram. Clouds remain at their
actual positions outside the sector boundary, with no position or size
exaggeration, and render beneath stars and selection rings. They do not enter
the selectable system list or respond to system filters. **WIDE VIEW / NEBULAE**
centers the chart and zooms out to include the clouds; wheel and gamepad zoom
also support this wider range. The default system-focused view is unchanged.
Closing the map releases its small canvas copies without disposing the flight
background's shared textures.

## Angular targeting

For each destination, the system converts its segmented sector position to
universe coordinates, subtracts the current system position, and normalizes the
result. It rotates the ship's local forward vector `(0, 0, -1)` by the ship's
world quaternion and measures the angular separation:

`angle = acos(clamp(dot(shipForward, destinationDirection), -1, 1))`

The default acquisition tolerance is 2 degrees. A currently acquired candidate
is retained within the tolerance plus a 0.8-degree hysteresis margin. The
algorithm is independent of viewport size, internal render resolution, and
camera field of view. It uses ship orientation rather than the free-look camera.
Candidate selection is limited to generated systems; decorative stars cannot
be selected.

## Navigation state and persistence

`NavigationState` exposes `setCurrentSystem()`, `setCandidate()`,
`confirmCandidate()`, `setDestination()`, `clearDestination()`, `distanceTo()`,
`isWithinJumpRange()`, `serialize()`, `toGameState()`, and
`restoreGameState()`. The current system is discovered on entry. Confirming a
candidate or selecting a map marker changes the same destination ID. The
baseline jump range is the generated universe configuration and is enforced
by the jump drive; it does not create predefined jump lanes.

Use the existing `SaveManager` `gameState` field to persist navigation without
adding render or ECS data:

```js
const gameState = navigation.toGameState(existingGameState);
await engine.saveManager.update(saveId, { gameState });
// After regenerating the matching universe:
navigation.restoreGameState(result.save.gameState);
```

In the `load()` result the document is available as `result.save`; pass
`result.save.gameState` to `restoreGameState()`. A different universe ID, seed,
non-solar generator version, or configuration is rejected. A solar-system
generator version change remains compatible because it does not change stable
star-system IDs. Unknown current IDs fall back to the generated starting
system, unknown destinations are cleared, and unknown discovered IDs are
discarded.
The map candidate is transient and is not serialized. The demo has no save-slot
UI; applications with save slots must call these APIs as part of their existing
save/load flow.

## Flight HUD and controls

Direct flight controls remain: W/S thrust/brake, A/D and Space/Ctrl strafe, Q/E roll, mouse steering,
Shift boost, Alt free-look, and V camera mode. Targeting uses the ship's
orientation even when free-look is active. C or standard gamepad button 8
engages/disengages local cruise; J or button 9 charges a jump; K or button 10
cancels charging or begins cruise deceleration.

- Aim the central reticle at a generated star to acquire a candidate.
- Enter or gamepad south confirms; X/Backspace or right-stick click clears the
  confirmed destination.
- The HUD identifies the candidate and confirmed destination, projects their
  markers into view, and places an arrow at the screen edge for offscreen
  destinations. It shows distance, stellar classifications, multiplicity,
  discovery and jump-range status, active input device, propulsion state,
  velocity, travel progress, ETA, cooldown and warnings.
  The third-person target readout sits in the lower-right corner above the
  controls and diagnostics buttons.
- F6 moves the demo to the next generated system to verify the changing
  directions. This debug relocation is not a jump mechanic.
- M or gamepad north opens the map.

Target tolerance and hysteresis are constructor options on
`StarTargetingSystem`. Its public methods are `refresh()`, `update(rotation)`,
and `getAngle(systemId, rotation)`. `calculateStarDirection()` is also exported
for rendering integrations.

`NavigationHud({ container, universe, navigation, coordinates, jumpRangeLy,
getTravelStatus })`
exposes `update(activeDevice, camera, targeting, shipRotation)` and
`dispose()`. Its exported `projectNavigationMarker(direction, camera, width,
height)` keeps markers aligned with the camera's active projection and returns
viewport coordinates plus an offscreen flag.

## Sector map controls

- Drag to rotate; Shift-drag or middle-drag to pan; wheel to zoom.
- Arrow keys rotate, Shift-arrow keys pan, and `+` / `-` zoom.
- Right stick rotates and left stick pans. D-pad or comma/period changes the
  selected system; south confirms, west clears, left-stick click focuses the
  selected system, and start focuses the current system. Triggers zoom. Y
  toggles discovered-only, left bumper toggles in-range, and east or Escape
  closes the map.
- Click a visible system to set it as destination. The panel can focus the
  current/selected system, clear the destination, toggle discovered/range
  filters, filter stellar classifications, and show/hide the optional
  jump-range sphere.

Opening the map switches to a separate named input context and releases mouse
pointer lock. The fixed-step flight simulation **continues** while the map is
open; flight controls are neutralized so the ship coasts. Closing the map
restores the flight context. Input context activation clears stale action edges
and mouse deltas, preventing stuck flight controls.

## Local system map

Open LOCAL SYSTEM from the sector map. T or the right bumper switches between
the rotatable 3D orbital view and a vertical 2D system overview. Stars are at the
top, with planets below ordered by orbital distance. Moons sit horizontally
beside their planet, and selectable station dots connect to their own star,
planet or moon. Stations without a recognized local body have a separate
SYSTEM STATIONS area. Subtle lines show these relationships, not current
orbital positions.

The overview uses flat, pixel-textured discs, not interactive 3D models.
Larger planets have larger discs, with bounded sizes keeping small moons
readable; sizes and spacing are explicitly labelled as exaggerated. Drag in
either direction, use the wheel vertically or Shift-wheel horizontally, or use
arrows and either stick to scroll. Scroll indicators show overflow. Selection
navigation automatically brings the selected disc and label into view, and
the drawing area avoids the details panel. In either view, click a disc, station
dot or label, or use
comma/period or the D-pad and confirm with Enter or the south button. The
target list provides the same selection. The selected local target stays on the
flight HUD even when offscreen or outside cruise; other local and interstellar
markers are shown during cruise. An interstellar destination remains visible
outside cruise when no local target is selected.

The 3D view keeps overview dots and smoothly reveals pixel-textured spheres as
their projected size grows. Stars reveal their existing seeded, emissive
stellar surfaces too. Focusing a star, planet or moon recentres and smoothly
zooms toward it. All body radii use one system-wide scale, at most **100x orbital
scale**, labelled in the panel. The scale is reduced so combined planet/moon
radii occupy at most 60% of the moon's closest orbital separation; the same
clearance is applied between stars and planetary orbits where their orbital
extents are separate. Relative body sizes and orbital positions are preserved.
Projected overlaps during transits are still possible: rotate the map to see
the separation. Orthographic zoom is capped for the focused body so its surface
cannot be crossed.

Spheres reuse the distant-body pixel material, solid surface generation and
seeded gas/ice-giant appearance. Surface maps are requested once per visible
body in a module worker and cached for the open map; a shaded colour is shown
until ready. Closing the map or changing systems cancels its worker tasks and
releases its materials, textures, shared sphere geometry and offscreen renderer.
The 2D overview shares pending or completed surface texture requests with the
3D view, converts them to cached flat canvas images once, and displays simple
coloured discs until ready. It does not allocate a WebGL renderer. Overview-owned
workers and images are released on map close or system change; borrowed texture
data does not transfer GPU ownership.

Clear targets in flight with X, Backspace, right-stick click (R3), or the HUD
button (release mouse capture with Alt first). In the local map, use the clear
button, X, or the gamepad west button. With mouse capture active, left-click
while aiming at a local body, station, or navigable sector star to select it;
left-click empty space to clear the target. Local targets take precedence when
they overlap sector stars. Local targets can also be chosen in the local map.
Stars, planets and moons cannot be selected at or within 10,000 km of their
surface; stations are unaffected. A body target that moves inside this limit
is cleared automatically, except during active cruise, when it remains selected
until cruise exits.
Confirming an interstellar star also releases an inactive local target; a
local cruise already in progress is not interrupted; the star takes priority
after cruise ends. Cancel an active drive before clearing its target.

Station targets use the same moving positions as their visuals, including the
starter station. Their IDs are saved with the existing propulsion state and
are cleared when changing systems or when no longer available. Station cruise
brakes to approximately 100 km from the moving station. An obstructed route is
rejected or cancelled with a warning. Target changes are unavailable while a
cruise or jump is already active. No docking functionality is added by the map.

## Rendering and public APIs

`NavigableStarfield` accepts a Three.js scene, generated universe, and
`directionForSystem(fromId, toId)` callback. Call `setCurrentSystem(id)` after a
system change, `update(cameraPosition)` every render frame, and `dispose()` at
teardown. This keeps reusable rendering independent of `src/game/`.

The public game-specific classes are `NavigationState`, `StarTargetingSystem`,
`NavigationHud`, and `SectorMap`; import them directly from
`src/game/navigation/`. `SectorNavigationDemo` is demo composition under
`src/demos/`. Engine rendering remains under `src/engine/rendering/`.
The map canvas and HUD are owned and removed by their demo; the point geometry
and materials are explicitly disposed.

## Known limitations

- Persistence UI and scanning-based discovery are not implemented. Applications
  must call the travel save/restore helpers as part of their existing save flow.
- Discovered systems currently include the starting/current system; map filters
  are ready for future discovery gameplay.
- The map is a depth-projected 3D view rather than a volumetric scene, and its
  range sphere is a projected guide.
- A visible star point represents the system primary; binary/trinary orbits and
  per-component star markers are not simulated.
- Physical controller hardware was not tested; standard Gamepad API actions
  are covered through the existing input abstraction.

## Local celestial targeting

The Phase 14 Solar System Generation Demo uses
`LocalCelestialTargetingSystem` in
`src/game/navigation/localCelestialTargetingSystem.js`. It selects the nearest
local star, planet or moon within the angular acquisition tolerance by comparing
the ship's world forward vector with each body's current local direction.
Candidate hysteresis prevents flicker. In the travel demo, aiming at a planet
or moon during cruise can acquire a steering lock without selecting a target.
Local destinations can be selected with a click or in the local map. Local
targets use body IDs and are separate from interstellar system IDs. The solar-system demo reports local
classification, distance, radius, temperature, atmosphere and surface gravity
where those properties apply.
