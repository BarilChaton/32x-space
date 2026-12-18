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
- `src/engine/procedural/cubeSphere.js` provides the six face bases, projection,
  inverse direction mapping and stable `planet/<id>/<face>/<level>/<x>/<y>`
  chunk IDs.
- `src/engine/procedural/sphericalTerrain.js` evaluates terrain and produces
  transferable typed-array meshes without Three.js, ECS or renderer imports.
- `src/engine/streaming/sphericalQuadtree.js` creates six roots, subdivides
  patches and selects leaves by projected geometric error. The selector
  considers camera distance, viewport/FOV, movement direction and speed,
  subdivision limits, active-chunk budgets and hysteresis.
- `src/engine/streaming/generationWorker.js` accepts
  `terrain.spherical.generate` and returns typed arrays. The existing
  `WorkerPool`, `ChunkManager` and `ResourceManager` own task cancellation,
  stale-result rejection, build budgets and GPU-resource cleanup.
- `src/demos/planetaryTerrainDemo.js` composes those services with generated
  solar-system data and offers an orbital camera that can approach the surface
  continuously.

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

`createPlanetTerrainDescriptor(body, { isMoon })` calculates the exact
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
chunk/LOD changes. Generated vertex colors are temporary and depend on
elevation, slope and the generated palette. The current model includes
continental, regional, mountain, local and impact-crater contributions; it is
not a biome, climate, ocean or erosion simulation.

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

Terrain generator version **2** retains the original macro seeds, physical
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
Changing the generator version intentionally changes regenerated elevations;
there is no migration of old generated meshes or terrain edits.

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
to spread geometry creation across frames. Defaults are exported as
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
surface as if it were the reference sphere.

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
up/orientation then follows the local gravity direction.

The current terrain demo does **not** create Rapier terrain colliders or a
surface character. It does not yet guarantee collider continuity, safe
first-person spawning, walking across chunk/face seams, character camera
orientation smoothing, or collider handoff while chunks are replaced. The
radial-gravity component is an integration point, not a completed planetary
walking implementation. Terrain relief is not yet added to travel safety
boundary calculations.

## Persistence, coordinates and limitations

Universe manifests record `generatorVersions.planetaryTerrain`. Surface
coordinates and terrain profiles are reproducible from generated body IDs and
seeds; generated meshes, GPU resources, worker tasks and physics handles are
not save data. No terrain edit or `WorldDeltaStore` codec is introduced.
Planet-relative directions are stable under body rotation when callers express
them in the body's local frame. The inspection demo currently centers the
selected body locally; it does not yet compose live orbital translation,
planetary rotation, astronomical reference frames or floating-origin rebases.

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
verification. No terrain colliders, surface movement, atmosphere or landing
are implemented by this pass.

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
- `getSphericalCoarserEdges(leaves)` and the stitching helpers in
  `src/engine/streaming/sphericalTerrainStitching.js`
- `PlanetaryTerrainDemo.setObservationAltitudeMetres(altitudeMetres)` and
  `PlanetaryTerrainDemo.getDiagnostics()`
- `RadialGravityComponent({ radiusMetres, surfaceGravityMS2, center })`
