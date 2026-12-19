# Reusable world streaming

The streaming layer separates CPU generation, spatial policy, main-thread
construction, and resource lifetime. It does not interpret world coordinates or
require a particular terrain, planet, interior, or reference-frame shape. A
spatial adapter maps an observer and candidate descriptors to distances and,
optionally, motion and directional-alignment scores. Use the segmented
astronomical coordinate API in [SPACE.md](./SPACE.md) for persistent positions;
scene coordinates remain temporary render-space values.

## Worker pool

`Engine` owns one `WorkerPool` and disposes it on shutdown. Configure its worker
count with `new Engine({ canvas, workerOptions: { workerCount: 2 } })`, or create
a standalone pool with `new WorkerPool({ workerCount, workerFactory })`.
Workers are created on demand and reused. `submit(type, payload, options)`
returns `{ id, promise, cancel }`. Options include numeric `priority`, an
optional `AbortSignal`, `onProgress`, `onStart`, and a `transfer` array of
transferable objects such as typed-array buffers. Higher priority runs first;
equal priorities preserve queue order. Cancelling queued work removes it, while
cancelling running work terminates that worker so synchronous CPU work cannot
continue after cancellation. A replacement is created when more work is
dispatched.

The worker protocol accepts structured-cloneable inputs and returns plain data.
It must not import Electron, ECS, or Three.js. `generationWorker.js` dispatches
`terrain.generate` and `terrain.spherical.generate`; the spherical task calls
the rendering-independent `generateSphericalTerrainChunk()` function using a
plain terrain profile and quadtree address. Worker results automatically
transfer their unique typed-array backing buffers back to the renderer.

## Chunk lifecycle and budgets

`ChunkManager` accepts a pool and `generateTaskType`, or a custom asynchronous
`generate(payload, { signal, priority, onProgress, onStart })` function. Its
optional `buildChunk`, activation, deactivation, disposal, and generated-result
release callbacks define the application-specific main-thread boundary.
Builders and lifecycle callbacks are synchronous: create Three.js objects,
acquire explicit resource leases, and create ECS entities in the builder;
release those entities, colliders, instance managers, and leases in
`disposeChunk`.

Each chunk moves through `unloaded`, `queued`, `generating`, `ready`, `active`,
`unloading`, or `failed`. Repeated requests for an ID reuse its record and task.
Every attempt has a revision; cancellation or unload invalidates that revision,
so late worker results are released and never built. `processFrame()` limits
main-thread construction by `maxBuildsPerFrame` and `buildTimeBudgetMs`.
`memoryBudgetBytes` and `estimateMemory(result, chunk)` provide a resident-data
budget; builds wait for resident chunks to unload before they exceed it.
`getStats()` exposes lifecycle counts, average worker time, and resident bytes.

`WorldStreamer` calls an adapter's
`getCandidates(observer, radius)` and `distance(observer, candidate)`. The
adapter may also provide `getMotion(previous, current, delta)`,
`directionalAlignment(motion, candidate, observer)`,
`cloneObserver(observer)`, and `estimateMemory(candidate)`. A candidate has a
stable `id`, optional `payload`, and optional finite `importance`. Priorities
combine importance, distance, movement speed, and directional alignment.
`loadDistance` and the larger `unloadDistance` provide boundary hysteresis.
`maxNewChunksPerFrame`, `maxResidentChunks`, and `memoryBudgetBytes` bound
admission; the manager's build budgets independently bound main-thread work.

The adapter contract can represent Cartesian cells, quadtree nodes, asteroids,
station rooms, settlements, or chunks attached to moving frames. The reusable
streamer only asks the adapter for candidates and distances; it neither converts
coordinates nor treats the Three.js scene as permanent world space.

Keep candidate IDs, seeds, and serialized astronomical position data stable
across origin rebases. Rebase only local transforms and render-space
participants; do not rewrite a queued worker payload or use a Three.js transform
as a chunk's persistent coordinate. Segmented positions support `toJSON()` /
`fromJSON()` so worker messages can use plain structured-cloneable data.
Observers with a `.clone()` method are snapshotted automatically; adapters can
provide `cloneObserver` when they need a custom immutable snapshot.

`selectSphericalQuadtreeIncrementally(options)` returns an iterator for
budgeted spherical-cover selection. Advance it with `next()` until `done` is
true; the final `value` is the same balanced leaf cover returned by
`selectSphericalQuadtree(options)`. Each yield bounds traversal to one
candidate, not a fixed amount of time. Keep the options and observer snapshot
unchanged until the traversal completes.

## Levels of detail and resource ownership

`LODManager({ thresholds, hysteresis, maxTransitionsPerFrame, release, onError })`
selects levels from ascending distance thresholds. `adopt(id, level, value)`
registers already-visible detail. `request(id, distance, { create, replace,
release })` builds the replacement before calling the synchronous `replace`
callback; the current level remains visible until then, and its release callback
runs only after publication. Duplicate in-flight requests are coalesced and
superseded builds are aborted. Use `unload()` or `dispose()` to release the
current values.

The chunk builder receives the engine runtime managers in its `runtime`
argument. The streaming demonstration uses `ResourceManager` ownership for
terrain/debug meshes, `InstancedMeshManager` for decorations,
`ProceduralAssetRegistry` for deduplicated worker-backed generation, ECS
entities for render transforms, and `PhysicsSystem` triangle meshes for
collisions. Destroying a chunk destroys its ECS entity (which releases its
collider), instance batch, debug resources, and LOD resources. Asset groups or
other leases retained by a chunk should be released in its disposal callback.

Avoid changing `MeshRendererComponent` resources behind an already registered
render entity. Publish LOD meshes beneath the existing render group and manage
each LOD resource owner explicitly; add new detail before removing old detail.

## Demonstration

Select **STREAMING DEMO** to open the temporary first-person terrain lab. WASD
moves, Space jumps, Shift sprints, Ctrl crouches, and clicking captures the
mouse. The test world uses seeded low-poly terrain and decorations generated in
workers, three mesh densities, skirts along chunk boundaries, triangle-mesh
collision, state-colored chunk borders, and a live overlay listing chunk state,
LOD, and priority. The overlay also reports active chunks, queued work, workers,
average generation time, resident/cached resources, draw calls, triangles, and
FPS. Existing demonstrations remain separate and available from the launch HUD.

This is a technical test environment, not permanent world generation. It does
not implement spherical planets, solar systems, universe persistence, or a
permanent astronomical coordinate system.

## Tests and checks

Run `npm test` for worker scheduling/cancellation, deterministic boundary
sampling, chunk lifecycle and stale-result rejection, traversal hysteresis,
LOD replacement order, resource cleanup, and shutdown coverage. Run
`npm run lint` and `npm run package` to validate formatting/lint and Electron
renderer packaging, including the module worker asset.

Physics tests that mock `window` should use
`test-support/browserWindow.mjs`, which provides the browser APIs expected by
Rapier's WebAssembly backend. An incomplete mock can trap during `World.step()`;
subsequent cleanup may then report a borrowed-Rust-value error that obscures
the original step failure.
