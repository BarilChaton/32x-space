# Asset and resource management

The engine creates one `ResourceManager`, `AssetManager`, and
`ProceduralAssetRegistry`. `RenderSystem` acquires resources referenced by ECS
render objects and releases those references when objects leave the world.
Engine shutdown releases cached assets and then disposes any remaining managed
resources. The engine's existing scene sweep remains the fallback for
non-ECS, non-managed scene objects and skips resources already disposed by the
manager. Do not separately dispose a resource while an engine, group, cache, or
render entity still owns it.

## Explicit resource ownership

`ResourceManager.acquire(resource, owner)` registers one owner reference for a
resource leaf.
`release(resource, owner)` releases one reference; the resource's `dispose()` (or
`close()`) is called after its final reference. `releaseOwner(owner)` releases
all of an owner's references. Owners should be stable objects, symbols, or
strings and must release only references they acquired. Releasing an unknown
reference throws.

The manager recognizes BufferGeometry, materials (including ShaderMaterial),
textures in material properties and shader uniforms, and object graphs such as
GLTF scenes. It can also track opaque audio objects such as AudioBuffer; those
are removed from the manager when unused and left to JavaScript garbage
collection if they provide no `dispose()` or `close()` method.
For object graphs, use the exported `collectThreeResources(root)` helper and
acquire each returned leaf with the same owner. `RenderSystem` performs this
collection automatically for ECS render objects.

## Asynchronous assets

```js
const group = await engine.assetManager.loadGroup(
  'hangar',
  [
    { type: 'gltf', url: '/assets/hangar.glb' },
    { type: 'texture', url: '/assets/panels.png' },
    { type: 'audio', url: '/assets/engine.ogg' },
    { type: 'json', url: '/assets/manifest.json' },
  ],
  {
    signal: abortController.signal,
    onProgress: ({ group, url, loaded, total, percent, completed }) => {},
  },
);
// group.assets follows request order.
group.release();
```

Supported types are `gltf`, `glb`, `texture`, `audio`, and `json`. Concurrent
requests for the same type and URL share a load. Use `assetManager.acquire()`
for a standalone asset; it returns `{ asset, release }`. A bare `load()` result
is cache-owned and should not be used beyond the cache lifetime. Groups keep
their resources referenced until released. Releasing a group twice is safe.
Loading errors reject the promise; network JSON/audio requests include response
status and report byte progress when the response exposes a readable stream.

`new AssetManager(resourceManager, { maxCacheEntries, fetchImpl, gltfLoader,
textureLoader, audioContext })` permits loader injection and sets the cache
limit. Cache eviction is least-recently-used and only removes assets with no
active group lease. The cache may temporarily exceed its configured limit while
every candidate is in use; it trims when a lease is released or another load
completes. Callers that attach an asset outside ECS rendering must retain it
with a lease or an explicit `ResourceManager` owner.

## Procedural assets

```js
engine.proceduralAssets.register(
  'terrain.mesh',
  '1',
  ({ seed, parameters, signal }) => makeGeometry(seed, parameters, signal),
);
const lease = await engine.proceduralAssets.generate(
  'terrain.mesh',
  'universe-42',
  { radius: 2, resolution: 24 },
  { signal: abortController.signal },
);
useGeometry(lease.asset);
lease.release();
```

Generator IDs are unique per registry. Cache keys include ID, version, typed
seed, and recursively key-sorted plain JSON parameters; cyclic, non-finite, or
non-JSON values are rejected. Concurrent identical requests share generation.
Generators receive an `AbortSignal`; cancellation reaches the shared generator
when all waiting callers cancel. A generator must cooperate with that signal.
The interface passes plain input data and a signal so callers can later add a
worker-backed generator adapter, but workers are not implemented.

`new ProceduralAssetRegistry(resourceManager, { maxCacheEntries })` configures
the LRU cache. An entry cannot be evicted while a returned lease or another
engine owner still references one of its resources. As with loaded assets, the
cache can exceed its limit while all entries are referenced.
Pass `assetOptions` and `proceduralAssetOptions` to the `Engine` constructor to
configure the engine-owned managers.

## Instanced rendering

`InstancedMeshManager` takes a BufferGeometry, material, parent Object3D,
ResourceManager, and fixed capacity. `addInstance()` returns a stable ID;
`updateInstance(id, { position, rotation, scale, color })` changes supplied
fields; `removeInstance(id)` compacts the batch. Updates reuse scratch
Three.js objects and mark instance buffers dirty only when an instance changes.
The manager uses local-space matrices. Parent the batch below a renderable ECS
object attached to a `ReferenceFrameSystem` frame, and keep instance positions
local to that frame to preserve precision before conversion to GPU float
buffers.

Frame-parented batches follow floating-origin shifts through their parent.
Standalone batches can be registered as origin participants and implement
`rebase(shift)` by translating the batch object; do not shift both a batch and
its already-shifted parent.

## Demonstration and limitations

Select **RESOURCE DEMO** for 5,600 seeded low-poly instances, shared materials,
procedural geometry variants, a dynamic 64-object batch toggle, and live cache,
draw-call, triangle, and FPS statistics. It returns to the previously active
cube or flight demonstration; all existing demos remain available.

Three.js GLTFLoader and TextureLoader do not expose a common AbortSignal API, so
cancelling a group stops waiting and cancels fetch-backed JSON/audio where
possible, but may not stop an in-progress GLTF or texture transfer. Audio is
decoded through Web Audio and has no separate streaming or browser-cache
policy. Procedural caching expects deterministic, side-effect-free generators;
the registry cannot enforce determinism or cancel a generator that ignores its
signal. Worker scheduling, persistence across application launches, asset
hot-reload, and automatically retaining arbitrary non-ECS scene objects are
not implemented.
