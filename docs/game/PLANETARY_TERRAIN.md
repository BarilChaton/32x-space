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
the renderer converts those offsets into GPU float buffers at publication.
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

## Cube-sphere patches, LOD and cracks

The cube-sphere maps each face's two-dimensional patch coordinates onto a
normalized 3D direction before sampling height. Chunk identity uses the stable
body ID, face, subdivision level, and integer x/y address, independent of
generation order or floating-origin shifts.

`selectSphericalQuadtree()` estimates projected patch error using camera
distance, field of view and viewport height. Configurable budgets bound
subdivision depth and selected chunks. Prior visible descendants use the
hysteresis band to delay merging, while new splits require the opposite side
of that band. Movement direction and speed influence worker priority. The
terrain demo keeps its current visible set until its complete replacement is
ready; the `ChunkManager` rejects late results after cancellation or unloading.
Skirts extend each patch edge below the terrain to conceal unmatched LOD
boundaries while replacement chunks are pending.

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

| Option                     |     Default |
| -------------------------- | ----------: |
| `maxSubdivisionDepth`      |          18 |
| `chunkResolution`          |          16 |
| `screenSpaceErrorPixels`   |           2 |
| `maxActiveChunks`          |          80 |
| `maxQueuedGenerationTasks` |          96 |
| `maxBuildsPerFrame`        |           2 |
| `buildTimeBudgetMs`        |           3 |
| `memoryBudgetBytes`        | 100,663,296 |
| `lodHysteresis`            |         0.2 |

`PlanetaryTerrainDemo` selects a complete six-face leaf cover before applying
the independent horizon and frustum visibility switches. Culling is applied
to the already resident cover every frame, including while a replacement is
pending; it does not remove leaves from the coverage plan. Bounds include
terrain relief, and the horizon's inner occluder is reduced for coarse mesh
curvature. Six low-detail root chunks remain as initial fallbacks. Resource
ownership is explicit and unloaded chunk records can be forgotten through
`ChunkManager.forget()` to bound traversal metadata.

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

The current patch selector uses skirts rather than explicit edge-index
stitching. It does not yet rebalance neighboring quadtree leaves to a
one-level difference, and skirts do not prove watertight transitions for
arbitrary LOD differences. Adjacent patch vertices are quantized relative to
different GPU origins, so exact edge coincidence at floating-point precision
is also not guaranteed. LOD transitions, all viewing angles and background
star occlusion require further visual verification. Mesh/collider replacement
and first-person traversal remain incomplete. The demo currently provides seed, system and
solid-body selection, orbital approach, worker-backed progressive detail and
diagnostic statistics. The diagnostic checkbox switches to the fixed sphere;
the frustum and horizon checkboxes toggle the two culling mechanisms separately.
Controls are W/S to approach or retreat, arrow keys or
left stick to orbit, mouse motion to orbit, and Escape to release the pointer.
Physical gamepad behavior and visual quality at ground level still require
manual packaged-app verification.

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
- `RadialGravityComponent({ radiusMetres, surfaceGravityMS2, center })`
