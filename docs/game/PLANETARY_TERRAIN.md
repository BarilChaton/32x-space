# Planetary terrain

Phase 16 introduces deterministic data-only terrain profiles for generated
rocky planets, dwarf planets and solid-surface moons. The terrain is evaluated
in body-relative spherical coordinates and uses the generated physical radius
in metres. It does not compress orbital distances, rewrite astronomical
positions, or serialize generated meshes.

## Architecture

- `src/game/planets/planetaryTerrain.js` derives a versioned terrain descriptor
  from a generated planet or moon. The descriptor contains a stable body ID,
  terrain seed, physical radius, gravity baseline, colors and feature
  parameters. Giant planets are rejected as solid terrain targets.
- `src/game/planets/planetaryClimate.js` derives a separate climate profile and
  samples temperature, moisture, biome and blended color in body-relative
  directions. It colors completed terrain meshes without changing their shape.
- `src/engine/procedural/cubeSphere.js` provides the six face bases, projection,
  inverse direction mapping and stable `planet/<id>/<face>/<level>/<x>/<y>`
  chunk IDs.
- `src/engine/procedural/sphericalTerrain.js` evaluates terrain and produces
  transferable typed-array meshes without Three.js, ECS or renderer imports.
- `src/engine/streaming/sphericalQuadtree.js` creates six roots, subdivides
  patches and selects leaves by projected geometric error. The selector
  considers camera distance, viewport/FOV, movement direction and speed,
  subdivision limits, active-chunk budgets and hysteresis.
  Exploration and inspection use the canvas drawing-buffer height for
  screen-space error, not its CSS display height. Enlarging a retro-upscaled
  window therefore does not request finer terrain solely due to display size.
  Changing the actual rendering height or camera FOV refreshes selection,
  including a pending traversal. Physical surface-detail spacing and collision
  rules are unchanged. This fixes LOD/resolution consistency; it is not a
  verified fix for fullscreen presentation stutters.
- `src/engine/streaming/generationWorker.js` accepts
  `terrain.spherical.generate` and returns typed arrays. The existing
  `WorkerPool`, `ChunkManager` and `ResourceManager` own task cancellation,
  stale-result rejection, build budgets and GPU-resource cleanup.
- `src/demos/planetaryTerrainDemo.js` composes those services with generated
  solar-system data and offers an orbital camera that can approach the surface
  continuously.

  The separate [Planetary Exploration Demo](./PLANETARY_EXPLORATION.md) composes
  this streamed terrain with interplanetary cruise and conventional spaceship
  flight. The inspection panel's **MINIMIZE** and **EXPAND** buttons hide
  and restore its controls without changing their values.

Terrain generation is independent of the current render origin. Chunk IDs and
terrain seeds derive only from stable body identity, seed and quadtree address.
Chunk vertex arrays contain offsets from a `Float64Array` local patch origin;
the renderer keeps those offsets for bounds and additionally uploads high/low
body-relative position pairs. `cameraRelativeMaterial.js` subtracts a split
camera position before applying view rotation and projection. This avoids
losing local detail or assigning different GPU positions to shared vertices
solely because their chunk origins differ. The helper requires an unrotated,
body-relative camera/geometry frame; it is not an astronomical frame adapter.
Planet center positions and orbital AU positions remain outside the chunk
buffers.

## Surface sampling and terrain features

`createPlanetTerrainDescriptor(body, { isMoon, version })` calculates the exact
`radiusKm * 1,000` metre radius from generated descriptors and derives
independent continent, regional, mountain, detail and crater seeds.
`createPlanetaryHeightSampler(descriptor)` returns a pure sampler taking a
planet-relative 3D direction. The sampler uses existing seeded 3D gradient,
fractal, ridged and domain-warped noise; it does not create independent 2D
fields per face. Crater centers also derive from the terrain seed.

`samplePlanetarySurface(descriptor, direction)` returns:

- elevation in metres and the body-relative surface position in metres;
- a finite-difference surface normal and local up direction;
- slope in radians; and
- stable cube-face coordinates for the normalized direction.

The same normalized direction uses the same profile at face edges and across
chunk/LOD changes.

## Climate and biomes

The climate profile uses the body's climate seed (or derives one from its
seed), generated temperature, atmospheric presence and pressure, and water
potential. Latitude, elevation and independent seeded 3D regional fields
determine an approximate surface temperature in kelvin and a relative moisture
index from 0 to 1. Airless bodies are always barren. Atmospheric bodies blend
rocky, desert, temperate and icy colors; the diagnostic biome is the dominant
color contribution. The blends are continuous across biome boundaries, while
the label changes discretely. Temperate green is restricted to bodies with
generated surface-water potential; dry atmospheric bodies retain rock, desert
and ice instead.

Worker-generated terrain is colored when each mesh is built. Both orbital and
surface views use the same samples; shared vertices agree across faces and
LODs. Between vertices, colors are interpolated, so coarse orbital meshes
approximate fine boundaries. Normal-flight distant solid bodies bake the same
height and climate samplers into 64-by-32 maps using the save's terrain version.
Subtle elevation-based tonal contrast exposes relief even on uniform biomes.
These are coarse samples of actual terrain and climate, not separate terrain
generation; small features and fine boundaries are approximated or omitted.
Body-local directional mapping keeps features fixed during rotation, wraps
longitude without UV-triangle seams and uses constant polar caps. Nearest
magnification, mipmapped minification and stepped sunlight preserve the retro
style without adding per-frame procedural sampling.

Terrain color generation runs on the main thread within the existing chunk-build
budget. Distant maps take 2,048 samples per body and are generated one body at a
time in a per-system module worker
(`planetaryTextureWorker.js`), so a body shows its plain palette colour until its
map arrives. Maps remain cached on each mesh's material for that environment's
lifetime. Leaving the system terminates the worker and abandons pending maps.
Materials
own their textures and dispose them when the environment is released; revisits
regenerate identical maps rather than retaining an unbounded universe cache.
Close-up terrain geometry, colors and collision remain unchanged. The
fixed-sphere diagnostic keeps its face colors.

Climate is regenerated from body data on load or revisit, without adding save
fields or changing terrain versions. These are illustrative static climate
estimates, not a physical atmosphere, weather, seasons, oceans or vegetation
simulation. Atmospheric inspection presets do not change the generated climate.

## Surface flora

Low-poly flora grows on solid bodies with an atmosphere and
surface-water potential. Alongside the original eight forms, 50 additional
shapes include branches, spirals, hollow tubes, fronds, caps, rings and
creepers. Each planet selects three alien forms alongside the existing ground,
shrub and (in temperate areas) tree forms, and a shared palette including blue,
violet, red and other alien hues; local temperature, moisture and per-plant
tint subtly change the colors. Generated
climate, biome and terrain slope restrict placement; icy, airless, dry and
otherwise unsuitable areas remain barren. Conical trees require a temperate
biome. A seeded three-dimensional patch field and fixed, jittered cube-face
cells give plants stable positions and appearances independent of terrain
chunk boundaries and traversal order. New saves record flora appearance version
3. Saves without an appearance version retain the previous eight-form version 1.

New universes also record surface placement version 2. It favors plants on
gentler, sheltered ground while leaving some exposed ground populated. Rock
groups cluster toward the lower side of suitable slopes, with scattered rocks
and the existing localized ore fields elsewhere. The starting patch search uses
the same placement rules and checks its landing site and walking route against
rocks. These are local terrain approximations, not rainfall or water-flow
simulation; the existing climate and water-potential gates still apply.
Unversioned saves keep placement version 1, including their original rock
positions, IDs, depletion and flora. Placement is generated when regions load,
not recomputed each frame.

In debug mode, the debug menu's flora search lists eligible planets and moons
in all star systems from generated body data, without building terrain.
Teleport is available only for the current system. Eligibility is planet-wide,
so the arrival area may have no plants.

In exploration, flora streams to approximately one kilometre around the player,
like surface rocks, when the observer is within 500 metres of the ground.
Nearby plants retain full density; more distant regions use a stable one-in-eight
subset to limit rendering and generation work. Regions load progressively and
are retained briefly beyond the view distance. Their instanced meshes follow
the published terrain triangles, including stitched boundaries, and are
reprojected as terrain LOD changes. Reprojection uses a soft time budget, so
an individual region can exceed it; candidate generation is divided into cell
rows to limit per-frame work without changing placement. Regions
without current terrain coverage remain hidden, but do not prevent covered
regions or new flora from streaming. A large terrain transition may briefly
hide regions awaiting reprojection. The standalone terrain inspection view
still shows flora only on detailed chunks. Forms share geometry and a material,
with one instance batch per form present in a region. Additional geometries
are created on first use and retained until the body renderer is disposed.
In exploration, all built-in forms and enabled catalogue flora are eligible for
collision while the player is on foot. Eligibility uses the largest dimension
of the rendered geometry after its generated scale: under 2 metres is
passable; 2 metres or larger can collide. The same rule covers medium, large
and giant plants and does not change placement or saves.

Each eligible plant uses up to four simple boxes derived from its visible
components. Segments follow their orientation; hollow rings and tubes use
separate pieces rather than a filled bounding box. For editor-created
catalogue flora without collision metadata, each validated visual part supplies
an oriented box with its full length and 65% of its width and depth. The four
largest, spatially separated pieces are preferred. This conservative
approximation can miss branches or thin details and can include some empty
space; it is not a collider for every leaf.

At most 96 nearby boxes are active, with at most eight added and 512 plants
examined per 0.2-second update. Large or crowded patches may take several
updates to fill, and some eligible plants may have no collider at the cap.
Overlap checks defer each new shape near the player or ship. The verified
starting patch's landing site and direct walking route to its target stay
clear, while plants elsewhere in the patch can collide. A contacted shape stays
in place during terrain reprojection until its updated pose can be applied
safely. Colliders are transient and may be absent briefly as flora streams or
reprojects. Plants have no harvesting, resources or save records; loading
regenerates them from the body seed and existing terrain and climate data.
Shapes are illustrative rather than species, and do not yet adapt to weather
or player changes.

For a repeatable manual check, open **Planetary Terrain** with seed
`flora-demo-46` and select **Caelethen V Aster**. At the initial camera
direction, approach or spawn on the surface to see temperate flora; move
across LOD boundaries, depart and return, and compare the regenerated plants.
Also check an airless body. This inspection view does not simulate flora
collision. Start the game with `npm run start:debug` and seed `alpha`, open the
debug menu with the key below Esc, and use **VISIT PATCH**. Land and go on foot
on Velaorum V Boreal, then use **FIND NEAREST FLORA COLLIDER**; it reports the
active form and its direction relative to the player. A `TREE` has a conical
crown and narrow trunk: walk into its central trunk, not its foliage. The
starting patch has trees outside the protected route and ship clearance. Wait
for streaming, and compare with passable ground plants. Flora cannot be mined.

To inspect all 58 forms and compare a repeatable synthetic flora-heavy scene,
run `npx vite --config vite.renderer.config.mjs --host 127.0.0.1` and open
`http://127.0.0.1:5173/test-support/flora-gallery.html`. The benchmark reports
draw calls, buffer sizes and synchronized render times, not total game
frame-time or driver memory. For an in-game check, visit a verified starting
patch, inspect plants on foot and in low flight, then cross terrain LOD
boundaries and return. Use the debug flora finder to compare other worlds;
only a planet's selected subset appears there. Check saved games from before
this update and verify their plants retain their prior appearances.

To inspect all 50 procedural surface-rock shapes, use the same Vite command and
open `http://127.0.0.1:5173/test-support/rock-gallery.html`. The gallery shows
the five families at a fixed scale; rock sizes and resource colours vary in game.

To inspect multiple biomes, open **Planetary Terrain**, enter seed
`biome-demo-245`, and select **Tavenen Aster** in the initial system. Orbit with
the arrow keys or mouse and zoom toward the surface; the terrain panel reports
the biome, temperature and moisture at the observer's surface direction. Use
**SPAWN ON SURFACE** to inspect the same terrain on foot. This dry planet
shows ice, rock and desert rather than temperate green. For reference,
latitude/longitude samples (-80, 0), (-80, 45), (-70, 75), and (-70, 270)
degrees are icy, rocky, rocky, and desert respectively. Longitude is
measured from +Z toward +X; the demo initially points near 11.5 degrees north
at longitude zero.

Version **3** adds a seed-derived landform profile with independently varying
regional masks, rolling hills, rounded and sharper mountain ridges, broad
valleys, narrow canyon channels and quieter plains. The fields are sampled in
3D planet-relative directions, not per chunk or cube face. Their wavelengths
are specified in metres and relief is bounded for small bodies. This is
procedural shaping, not an ocean or erosion simulation.

For a repeatable inspection, open the **Planetary Terrain** demo, enter seed
`landforms-37` and submit it. The initial system is **Caelaraen V**, and its
first solid body is **Caelaraen V Aster**. Body selection resets the camera to
yaw 0 and pitch 0.2 radians (direction `[0, 0.198669, 0.980067]`), at a
mountain/canyon area. Without orbiting, choose the **10 km** altitude preset
and disable oblique view for an overhead view; use lower altitudes and oblique
view to inspect the relief. The generated landform contribution varies by
more than 3 km across the surrounding roughly 32 km east-west transect.

Version **4** adds planet-seeded landscape styles. Version **5** adds
low, rounded ridges, shallow channels and uneven ground at walking scales.
These inexpensive erosion-inspired fields follow the existing regional masks,
leaving plains quieter; they are not a physical erosion simulation.

New universes record terrain version 5 in their existing manifest and
navigation state. Loading a version 2, 3 or 4 exploration save regenerates its
original height field for every body, including after changing systems, and
subsequent saves retain that version. Unsupported or inconsistent saved
versions are rejected. Generated meshes and colliders remain transient.
Landing queries sample the same height field as render vertices; colliders use
the render mesh, so between vertices collision is a piecewise-triangular
approximation rather than an exact evaluation of the height field.

For a manual check, start a new game and inspect the reachable flora patch on
foot. Walk across nearby slopes and quiet areas, land on suitable ground, and
cross terrain LOD boundaries while checking plants and rocks remain grounded.
Compare an older save before and after loading; terrain should not change.

### Why the old two-metre view was nearly featureless

The former maximum depth of 18 and 16 segments per tile already allowed
approximately 2.9 m spacing on a 6,000 km-radius planet. Increasing the depth
alone could not add missing geographical frequencies:

- The finest former noise band was `localFrequency * 2.1^2`, at most about
  212 cycles per unit direction. On this planet its shortest characteristic
  scale was approximately 28 km, not metres.
- The differential normal step was `radius * 1e-5`, approximately 60 m.
- A nadir-facing camera only two metres above the surface sees a few metres
  of an almost planar patch. Strong ambient lighting reduced the remaining
  slope contrast.
- The original 80-chunk budget could prevent deep local refinement once
  balanced neighbors were included. A large maximum depth is not evidence
  that the observer's actual tile reaches it.

Terrain generator version **2** retained the original macro seeds, physical
radius, and continent/regional/mountain/crater fields, and adds independently
seeded, smooth 3D gradient-noise bands:

| Characteristic wavelength | Amplitude parameter |
| ------------------------- | ------------------: |
| 8 km                      |               150 m |
| 1 km                      |                65 m |
| 160 m                     |                18 m |
| 32 m                      |                 8 m |
| 8 m                       |                 2 m |

These are noise amplitudes, not guaranteed peak heights. The existing macro
fields provide thousand- and hundred-kilometre structure. Frequencies are
`radiusMetres / wavelengthMetres`, so small features retain their physical
scale on differently sized bodies. Sampling remains a pure function of the
planet-relative direction, never chunk identity, LOD, or vertex order. All
levels sample the same field; fine meshes resolve additional wavelengths
instead of changing existing boundary samples. Small bands are not currently
band-limited for distant meshes; their relatively low amplitude limits, but
does not eliminate, distant aliasing. Normals now use a 0.25 m difference step.
Version 3 retains these bands while modulating their amplitude in plains.
Old generated meshes are not migrated; version 2 saves regenerate them using
their original terrain algorithm.

## Cube-sphere patches, LOD and cracks

The cube-sphere maps each face's two-dimensional patch coordinates onto a
normalized 3D direction before sampling height. Chunk identity uses the stable
body ID, face, subdivision level, and integer x/y address, independent of
generation order or floating-origin shifts.

`selectSphericalQuadtree()` estimates projected patch error using camera
distance, field of view and viewport height. Configurable budgets bound
subdivision depth and selected chunks. Prior visible descendants use the
hysteresis band to delay merging, while new splits require the opposite side
of that band. The selector budgets any balancing splits together with the
requested split, so edge neighbors, including those across cube faces, differ
by at most one level. The terrain demo keeps its current visible cover until
the complete replacement is ready; this applies to both splits and merges.
The `ChunkManager` rejects late results after cancellation or unloading.

Before publication, fine boundary indices reuse the matching coarse endpoints,
removing odd-edge T-junctions rather than leaving independently rasterized
half-segments. Odd positions also align to coarse straight segments for
consistent bounds. Original positions and indices are retained so a merge
can restore them. All sixteen stitched-edge/corner combinations are tested
for outward/nonnegative triangles and complete parametric patch area.
This requires an even chunk resolution.
The demo does not use deep skirts: they can obscure actual surface geometry.
High/low camera-relative projection preserves the shared endpoint positions.

The original mesh indices reversed the winding implied by every face's
`u`/`v` basis. With the normal front-sided material, the renderer therefore
discarded the exterior and exposed fragments of the far side and skirts. The
surface and skirt indices now use the appropriate outward winding; normals
continue to come from the displaced surface sampler. The demo's fixed sphere
diagnostic generates six equal-resolution, undisplaced root faces without
skirts or culling, using six colors and front-sided materials.

The terrain demo uses the `ChunkManager` build-time and resident-memory budgets
to spread geometry creation across frames. Regional publication also limits
each handoff to two balanced replacement operations, keeping the previous
complete cover visible until each batch and any required collision handoff are
ready. A merge can still replace multiple descendants at once; the time budget
does not preempt individual builds, planning steps, or collision handoffs.
Defaults are exported as
`DEFAULT_PLANETARY_TERRAIN_DEMO_CONFIG` and can be overridden with the demo
constructor's `config` option:

| Option                        |     Default |
| ----------------------------- | ----------: |
| `maxSubdivisionDepth`         |          22 |
| `chunkResolution`             |          16 |
| `targetVertexSpacingMetres`   |           2 |
| `surfaceDetailDistanceMetres` |          64 |
| `screenSpaceErrorPixels`      |           2 |
| `maxActiveChunks`             |         646 |
| `maxQueuedGenerationTasks`    |         646 |
| `maxBuildsPerFrame`           |           2 |
| `buildTimeBudgetMs`           |           3 |
| `memoryBudgetBytes`           | 100,663,296 |
| `lodHysteresis`               |         0.2 |

`PlanetaryTerrainDemo` selects a complete six-face leaf cover before applying
the independent horizon and frustum visibility switches. Culling is applied
to the already resident cover every frame, including while a replacement is
pending; it does not remove leaves from the coverage plan. Bounds include
terrain relief, and the horizon's inner occluder is reduced for coarse mesh
curvature. Six low-detail root chunks remain as initial fallbacks. Resource
ownership is explicit and unloaded chunk records can be forgotten through
`ChunkManager.forget()` to bound traversal metadata. The configured memory
budget must accommodate two full leaf covers and the roots, or construction
fails explicitly. The chunk limit bounds each selected cover, not the combined
old and replacement sets during a handoff. The selector uses the sampled radius
under the observer when estimating distance, rather than treating an elevated
surface as if it were the reference sphere. Predictive observer positioning is
measured from the same local surface, so ground below the body radius refines
to the same detail as ground above it.

Surface refinement within 64 m receives priority over general screen-error
refinement until the requested spacing is reached. The local distance clamps
the observer's projected direction to each patch boundary; it is not the
distance to the chunk centre. General screen error uses a conservative bounds
distance and vertex spacing, rather than treating an entire chunk width as one
vertex. Neighbor-balancing splits are reserved atomically within the budget.
The six roots plus at most 640 selected leaves preserve full planetary
coverage. Generation priorities follow local distance; publication still waits
for a complete replacement cover. Selection is cached while the observer and
published cover remain unchanged.

### Physical spacing by subdivision level

For radius `R`, `N` segments per edge and level `L`, the conservative spherical
spacing bound is `2R / (N * 2^L)`. At a face centre the actual first grid edge
has chord length `2R * sin(atan(2 / (N * 2^L)) / 2)`. Projection elsewhere
reduces spacing (the local derivative ranges from approximately 0.471 to 1
times the face-centre bound); displacement/slope can increase 3D edge length.
The overlay therefore reports **measured generated mesh edges**, not merely
this theoretical bound. Width is the larger centre-line spherical arc across
the observer's resident chunk at the physical reference radius.

The following values are metres for `R = 6,000,000 m`, `N = 16`, without
displacement. The engine address limit is 30; the demo defaults to 22 and stops
at the spacing target rather than attempting to attain that limit everywhere.

| Level | Spacing bound (m) | Face-centre edge (m) |
| ----: | ----------------: | -------------------: |
|     0 |     750000.000000 |        745649.298676 |
|     1 |     375000.000000 |        374452.065333 |
|     2 |     187500.000000 |        187431.378724 |
|     3 |      93750.000000 |         93741.418284 |
|     4 |      46875.000000 |         46873.927159 |
|     5 |      23437.500000 |         23437.365891 |
|     6 |      11718.750000 |         11718.733236 |
|     7 |       5859.375000 |          5859.372905 |
|     8 |       2929.687500 |          2929.687238 |
|     9 |       1464.843750 |          1464.843717 |
|    10 |        732.421875 |           732.421871 |
|    11 |        366.210938 |           366.210937 |
|    12 |        183.105469 |           183.105469 |
|    13 |         91.552734 |            91.552734 |
|    14 |         45.776367 |            45.776367 |
|    15 |         22.888184 |            22.888184 |
|    16 |         11.444092 |            11.444092 |
|    17 |          5.722046 |             5.722046 |
|    18 |          2.861023 |             2.861023 |
|    19 |          1.430511 |             1.430511 |
|    20 |          0.715256 |             0.715256 |
|    21 |          0.357628 |             0.357628 |
|    22 |          0.178814 |             0.178814 |
|    23 |          0.089407 |             0.089407 |
|    24 |          0.044703 |             0.044703 |
|    25 |          0.022352 |             0.022352 |
|    26 |          0.011176 |             0.011176 |
|    27 |          0.005588 |             0.005588 |
|    28 |          0.002794 |             0.002794 |
|    29 |          0.001397 |             0.001397 |
|    30 |          0.000698 |             0.000698 |

Regression cases cover 3,000, 6,371 and 12,000 km-radius planets at face
interiors, edges and corners. All reach <=2 m spacing bounds near a 2 m-high
observer within the default budget, retaining low-depth distant leaves.
An explicit 0.5 m target is also tested. Smaller budgets and depth limits
report their actual stopping condition instead of pretending the target was met.

## Gravity and collision

`RadialGravityComponent` in `src/engine/controllers/radialGravity.js` provides
local-frame inverse-square acceleration using a body's physical radius and
surface gravity. `CharacterSystem` uses the radial direction when a character
is attached to a reference frame whose parent owns this component; character
up/orientation then follows the body-relative radial direction, even for zero
surface gravity. The character transports its tangent-frame heading as local up
changes instead of recomputing it from a fixed global axis.

When using a `FloatingOriginSystem`, register the `CharacterSystem` with
`floatingOrigin.registerParticipant(characterSystem)`. This shifts its cached
world-space frame and support poses alongside the ECS transforms; unregister
the participant when the character system is removed.

### Local collision cover

`PlanetaryTerrainColliderManager` in `src/game/planets/` derives Rapier
triangle meshes from the same resident chunk data as the renderer. It accepts
`{ world, physics, planetEntity, radiusMetres, regionRadiusMetres,
collisionResolution, maxDeviationMetres }`. The planet entity must have a
`TransformComponent`; register `ReferenceFrameSystem` before `PhysicsSystem`.
The planet transform and its parent frames must place the local physics observer
near the floating origin. Colliders are ECS children of the planet frame, with
double-precision planet-local chunk origins and Float32 chunk-local vertices.
Frame synchronization and normal physics synchronization move them with planet
rotation and floating-origin rebases.

Call `update(leaves, observerPosition, getChunk)` at a simulation boundary before
the physics step. `leaves` is the renderer's complete, balanced six-face cover
with stable IDs and `planetId`, and `observerPosition` is a nonzero body-local
position. The region is an angular surface footprint projected from that
position; the manager conservatively includes whole chunks intersecting the
footprint, not only triangles inside it. `getChunk(id)` returns the resident
value containing `originalPositions` (Float64), `originalIndices` (Uint32),
`localOrigin`, and `resolution`, or null while it is unavailable. The manager
reuses the renderer's edge-stitching rules. A missing replacement returns
`false` and leaves the entire previous collision cover active.

#### Deferred activation in planetary exploration

Exploration builds the terrain cover only when it can be needed. Visible
terrain streaming is unaffected. Clearance is altitude above the sampled local
terrain, not the planet-wide relief bound. Speed is the larger of inward
surface-relative radial velocity and the measured decrease in surface altitude
(including rising terrain). Samples reset on a change of body or cruise.

- The cover is created within `surfaceDetailDistanceMetres` (the finest-detail
  streaming band: 64 m at High quality), plus 5 s of terrain-closing travel.
  Fast approaches intentionally prepare earlier; sideways or outward speed
  alone does not activate collision.
- Initial flight collider creation waits for the resident leaf under the ship
  to reach `targetVertexSpacingMetres` or the configured subdivision limit.
  Colliders reuse the balanced visible cover, including stitched LOD boundary
  neighbors. Existing coverage is retained during refinement; on-foot,
  landing, takeoff and save restoration bypass this initial-detail wait.
- It is released above 1.5 times that distance, or beyond eight body radii.
- It is kept while on foot on a planet, landing, landed, taking off or
  restoring a save (still within eight radii).
- Cruise drive speed is ignored, because cruise moves the ship itself and
  stops 10 km above the relief bound. The altitude rule still applies.

If render chunks are not ready in time, the radial clearance clamp in
`PlanetaryFlightDynamicsSystem` still keeps the ship above the sampled terrain,
and landing is refused without coverage. The slow-frame report's
`currentContext.terrainCollision` shows the activation state, inputs and
`waitingForDetail` when initial creation is deferred for finer resident terrain;
`terrainCollisionMs` reports time spent updating the cover. This removes
high-altitude collider work but has not been measured to fix approach stalls.

Construction
errors are thrown and partial replacements are removed. A successful update
creates the complete new cover before removing the old one; callers must not
step physics or issue queries during that synchronous handoff. Step physics
after publication to update Rapier's scene queries. `dispose()` releases all
owned colliders and entities, and must precede disposal of the world or physics.
Only chunks in the local collision region have their coarser-neighbor edges
calculated, using the full render cover to find those neighbors. Collider
construction and the final handoff still run synchronously.
An optional `canReplace(replacement)` callback can reject a fully constructed
replacement before the old colliders are removed. Unchanged terrain colliders
are reused across handoffs; rejection removes only newly constructed shapes.

By default collision resolution matches the render chunk, preserving the
rendered triangles apart from Float32 physics rounding. An independently
configured even `collisionResolution` must divide the render resolution and
cannot exceed it. For reduced resolution, the manager computes a conservative
geometric error bound for each coarse cell from its render and collision
vertices. It rejects the whole replacement if that bound exceeds
`maxDeviationMetres`; the bound can be much larger than the actual difference.
It does not include Float32 rounding of chunk-local vertices or Rapier poses.
Precision therefore still depends on keeping the observer and relevant chunk
origins close to the physics origin.

The inspection demo's **LOCAL COLLIDER DIAGNOSTIC** checkbox creates an
isolated physics world, projects the orbital observer onto the surface, and
displays the local colliders as cyan wireframes. The overlay reports collider
count and a radial Rapier ray probe. Colliders are disposed on body switch; the
diagnostic world is disposed on disable or demo teardown. Its default footprint
radius is 100 m, configurable through `collisionRegionRadiusMetres`.

The collider manager does not generate or request missing render chunks. Its
coverage and resolution are limited by the caller's loaded cover, and its
footprint alone is not a movement barrier. `covers(position, marginMetres)`
tests whether a body-local footprint is contained in the last successfully
published collision region. Failed or incomplete replacement requests leave
that region unchanged.

### Surface entry and movement

Select **SPAWN ON SURFACE** to descend at the current orbital direction. Terrain
refines before a capsule is created or the player receives surface input.
Terrain that is too steep, collision data that is unavailable, an obstructed
capsule, or an unsupported spawn produces an error rather than enabling
movement. **RETURN TO ORBIT** cancels preparation or releases the surface
systems while retaining the same player entity.

Click the view to capture the mouse; WASD walks, Shift sprints, Space jumps,
and Ctrl crouches. Escape releases the mouse. Standard gamepad bindings use
the left stick to move, right stick to look, south button to jump, left-stick
click to sprint, and east button to crouch. The overlay displays the player's
planet-local position, sampled altitude, gravity direction, grounded state,
coverage, collider count, pending terrain tasks, and FPS.

`PlanetarySurfaceSpawner` takes the planet descriptor and frame, physics
system, collider manager, character configuration, and an asynchronous
`prepare` callback. `findSpawn({ planetId, direction, signal })` samples the
deterministic elevation and slope, waits for `prepare` to return `true`, checks
published coverage, raycasts only owned terrain colliders, and tests capsule
clearance and a grounded kinematic probe. It returns world and planet-local
poses without changing the player or its input ownership. The callback must
publish sufficiently detailed terrain and update Rapier's scene queries before
returning; a caller must dispose any partially prepared resources on failure.

The demo attaches the existing player to a planetary reference frame and
registers radial gravity and the existing character and first-person camera
systems. `PlanetarySurfaceMovementGuard` supplies `CharacterSystem`'s optional
movement filter. It prevents tangential movement beyond the published region
and freezes movement if current coverage is lost. The old collision cover is
retained while terrain replacements prepare; movement resumes after a new
cover is published. During surface exploration the demo also tests replacement
colliders for capsule overlap and support before publishing the matching
render cover. An unsafe handoff retains both the old colliders and old terrain.
The guard relies on callers publishing complete balanced
terrain covers and keeping the player within the collider manager's footprint.
The demonstration uses its fixed-step simulation and a local floating origin;
the first-person camera is updated independently during rendering.

The demo currently chooses the inspected direction only; it does not search for
an alternative when that location is steep or obstructed. Terrain refinement
and whole-cover replacement can pause movement, and the renderer's loaded
coverage limits collision quality. This is not a general planetary landing or
save/restore workflow. Terrain relief is not yet added to travel safety
boundary calculations.

## Persistence, coordinates and limitations

Universe manifests record `generatorVersions.planetaryTerrain`. Surface
coordinates and terrain profiles are reproducible from generated body IDs and
seeds; generated meshes, GPU resources, worker tasks and physics handles are
not save data. No terrain edit or `WorldDeltaStore` codec is introduced.
Planet-relative directions are stable under body rotation when callers express
them in the body's local frame. The inspection demo currently centers the
selected body locally; it does not yet compose live orbital translation,
planetary rotation or astronomical reference-frame transitions. The surface
session uses a separate local floating-origin frame, not persistent
astronomical player coordinates.

## Measured visual validation

The Electron offscreen fixture uses the real demo, worker pool, Three.js
materials and logarithmic depth buffer. Screenshots wait for generation,
geometry builds and cover publication to settle, then request a fresh compositor
frame. They are not captures of the last frame before refinement. The fixture
disables pointer/wheel input and uses a fixed 1024x768 view so screenshot tooling
cannot unintentionally orbit the camera or clip the canvas.

Seed `terrain-demo`, first body **Velayraum Major Aster**, radius **6,000.65 km**,
observer face coordinates `(positive-z, 0, 0.2027)`:

| Altitude / screenshot                                      | Nearest depth |  Chunk width | Measured vertex spacing |
| ---------------------------------------------------------- | ------------: | -----------: | ----------------------: |
| [10,000 km](../screenshots/terrain-resolution-10000km.png) |             4 | 733,557.30 m |   44,059.48-46,796.78 m |
| [1,000 km](../screenshots/terrain-resolution-1000km.png)   |             6 | 183,709.97 m |   11,220.20-11,583.82 m |
| [100 km](../screenshots/terrain-resolution-100km.png)      |             9 |  22,979.53 m |     1,411.17-1,449.52 m |
| [10 km](../screenshots/terrain-resolution-10km.png)        |            12 |   2,871.50 m |         176.42-180.97 m |
| [1 km](../screenshots/terrain-resolution-1km.png)          |            15 |     358.95 m |           22.06-22.88 m |
| [100 m](../screenshots/terrain-resolution-100m.png)        |            18 |      44.87 m |           2.757-2.933 m |
| [2 m](../screenshots/terrain-resolution-2m.png)            |            19 |      22.43 m |           1.378-1.439 m |

All captures have zero pending refinement tasks. The budget limits intermediate
altitude screen-error refinement; the 2 m capture stops because the physical
spacing target is satisfied. The close views now show low-poly undulations and
small surface irregularities, rather than only sampling the old kilometre-scale
field. The [wireframe view](../screenshots/terrain-resolution-wireframe.png)
shows the actual triangle density and transitions. Wireframe intentionally
does not fill triangles, so stars seen through it are not an occlusion failure.
The normal solid view is used for occlusion tests.

At rest, 639 selected leaves plus six fallback roots used approximately
22.49 MiB of CPU mesh arrays and 14.45 MiB of potential GPU buffers. Both
estimates count all resident meshes, not only drawn geometry. Worker queues,
driver overhead, JavaScript object overhead and browser heap are not included;
these are not total-process or GPU-memory measurements. The overlay additionally
reports renderer geometry/texture counts, average generation time and FPS.
The observed idle frame rate was approximately 60 FPS on this machine, not a
hardware-independent performance guarantee.

`test/planetary-render.test.mjs` launches Electron and tests actual framebuffer
pixels, with no mocked renderer:

- The deterministic 9x9 magenta star grid is behind the planet. Stars render
  after opaque terrain with depth testing enabled and depth writes disabled.
  Central stars disappear in orbit while off-limb controls remain visible.
  Hiding terrain reveals the controls, ruling out an absent/clipped starfield.
- At 2 m with a nadir camera, solid terrain occludes every diagnostic star and
  every framebuffer pixel has surface coverage rather than the bright green
  test background.
- At 100 m with the oblique camera, a 1024x1024 framebuffer retains coverage
  throughout the guaranteed foreground, including the area below the horizon
  where tiny dark facets are visible in the screenshot.
- A logarithmic continuous approach and retreat samples 122 moving views.
  The guaranteed foreground region retains coverage while replacement tasks
  run. This is a sampled trajectory, not proof for every possible movement.
- The settled near-surface image is identical with conservative frustum/horizon
  culling enabled and disabled.
- Disposal releases all managed resources. Other regression cases exercise
  repeated chunk generation/unloading, mixed-LOD seams on every face, complete
  leaf coverage, balancing and parent/child handoff.

Run the rendering regression separately with:

```powershell
node --test test\planetary-render.test.mjs
```

To regenerate all seven altitude images and the wireframe image as well:

```powershell
$env:TERRAIN_SCREENSHOT_DIR = (Resolve-Path docs\screenshots).Path
node --test test\planetary-render.test.mjs
Remove-Item Env:\TERRAIN_SCREENSHOT_DIR
```

The regular suite now contains 184 tests, including the previous 178.
The rendering test requires a working Electron/WebGL environment and fails
explicitly rather than silently skipping when one is unavailable.
The full suite, `npm run lint` (lint and formatting), and Windows x64
`npm run package` passed for this pass.

Remaining limitations: whole-cover replacement can lag during rapid motion;
failed generation retains the previous cover but prevents publication. This
pass does not prove seamless rendering for every generated body, viewing
angle, arbitrary GPU or rapid surface trajectory. The flat-shaded material is
still a simple terrain visualization, not a biome/rock/vegetation system.
Phase 16 is not marked complete on the strength of spacing or altitude alone.

The demo provides seed/system/body selection, exact altitude presets,
wireframe, oblique surface inspection and diagnostic stars. The oblique view
blends to a 78-degree tilt from nadir near the surface; it is an inspection
camera, not a character controller. W/S changes altitude multiplicatively
rather than scaling the entire planetary radius, making the last kilometres
controllable. Arrow keys or left stick orbit; mouse motion orbits; Escape
releases the pointer. The fixed sphere, horizon and frustum checkboxes remain
independent. Physical gamepad and packaged-app interaction still need manual
verification. Atmosphere and landing are not implemented.

Public APIs:

- `createPlanetTerrainDescriptor(body, { isMoon })`
- `supportsSolidTerrain(body)`
- `createPlanetaryHeightSampler(descriptor)`
- `samplePlanetarySurface(descriptor, planetRelativeDirection)`
- `planetaryTerrainChunkId(planetId, face, level, x, y)`
- `cubeSphereDirection(faceId, u, v)` and `directionToCubeSphere(direction)`
- `generateSphericalTerrainChunk(payload, { signal, yieldControl })`
- `createSphericalQuadtree(planetId)`,
  `subdivideSphericalNode(node)`, and `selectSphericalQuadtree(options)`
- `measureSphericalNode(node, radiusMetres, resolution, observerPosition?)`
- `getSphericalCoarserEdges(leaves, checkedLeaves?)` and the stitching helpers in
  `src/engine/streaming/sphericalTerrainStitching.js`
- `PlanetaryTerrainDemo.setObservationAltitudeMetres(altitudeMetres)` and
  `PlanetaryTerrainDemo.getDiagnostics()`
- `RadialGravityComponent({ radiusMetres, surfaceGravityMS2, center })`
- `PlanetaryTerrainColliderManager({ world, physics, planetEntity, radiusMetres,
regionRadiusMetres, collisionResolution, maxDeviationMetres })`
- `PlanetarySurfaceSpawner` and `PlanetarySurfaceMovementGuard` under
  `src/game/planets/`
