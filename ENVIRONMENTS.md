# Environment lifecycle

`engine.environments` and `engine.transitions` share the existing world,
renderer, resource manager, and simulation loop. An environment is a logical
ownership scope, not a Three.js scene. Several scopes can be active at once.

## Lifecycle

`register(id, { parent, prepare, activate })` registers a location. The parent
must already be registered and must be ready, active, or suspended before
its child can be prepared. `prepare(id, { signal })` runs the asynchronous
preparation callback and moves from Unloaded through Preparing to Ready.
`activate(id, { signal })` runs the asynchronous activation callback and
moves Ready to Active. The callbacks must not resolve until the resources they
require, including collision and rendering data, are ready. `suspend(id)`
pauses environment-owned systems; it does not hide meshes or disable colliders.
Calling `activate` on a suspended scope resumes it.

Errors move the location to Failed, after partial cleanup. Preparation may be
retried from Failed. Aborting preparation or activation releases registered
partial work and rejects with `AbortError`; cleanup errors are reported as an
`AggregateError`. `unload(id, { children: true })` recursively unloads children.
Without that option, a loaded child blocks unloading its parent. Persistent
entities must first be transferred elsewhere. `get(id)` exposes the record;
`getStats()` reports locations and shared resource counts.

The callback receives `(scope, signal)`. Its synchronous registration methods:

- `scope.ownEntity(id, { persistent })` takes ownership of an existing ECS
  entity. Destroying a non-persistent entity also invokes existing render and
  physics entity-destruction hooks.
- `scope.acquire(resource)` acquires a `ResourceManager` owner reference.
- `scope.defer(cleanup)` registers a synchronous cleanup callback for other
  objects, such as a chunk manager, collider, asset group, or scene attachment.
- `scope.addSystem(system)` registers a world system whose update callbacks run
  only while the environment is Active. The system itself must restrict its
  queries to its intended entities.
- A `FloatingOriginSystem` can be environment-owned with `scope.addSystem()`;
  register standalone render objects/cameras as participants and release
  external registrations with `scope.defer()`.
- `await scope.retainLease(promise)` retains an asset or procedural lease and
  releases it on cleanup, including if it resolves after cancellation.
- `scope.assertCurrent()` checks for cancellation or stale work.

Register every object immediately after creation and before awaiting. After an
await, check the scope before publishing results or creating new objects.
`retainLease` is required for leases that might resolve after cancellation.
An asynchronous callback can ignore its signal, but cannot safely mutate the
world or publish a stale result after cancellation.

## Transfers

`transfer([entity, ...], destination, { frame })` changes ownership without
recreating entities or components. Destination must be Active. Attach the
existing `ReferenceFrameSystem` as `engine.environments.frames` before using
the `frame` option. Omit `frame` to keep existing frames, pass `null` to detach
transfer roots, or pass a destination frame entity to reparent them. Include
dependent entities such as an occupied pilot and vehicle together. Existing
world-space poses and velocities are retained; frame motion and inherited
velocity remain subject to the limitations in `src/engine/FLIGHT.md`.

`await engine.transitions.transition({ source, destination, entities, frame,
signal })` prepares and activates the destination before transferring. The
source remains active and responsive during preparation and remains loaded
after commit, allowing overlap. Failure leaves source ownership unchanged.
Only one transition per manager may run at a time.

## Environment demonstration

Select **ENVIRONMENT DEMO**. Click the canvas to capture the mouse. Walk with
WASD, look at the ship and press E to board. W thrusts, S brakes, A/D roll,
and mouse movement steers. Fly out of the hangar toward the gold beacon.
On takeoff the ship first rises to a safe maneuvering height.
Press L while low over the terrain and travelling at no more than 50 units per
second to land; press E to exit. Walk, return to the ship and look at it to
board again. Fly toward the cyan beacon to return, then press L within 12 units
of the hangar pad. Release the mouse with Escape. Standard gamepad bindings
match the integrated hangar demo. The other demonstrations remain available.

The local-space environment is the parent of the hangar and terrain
environments. The route automatically prepares destinations and transfers the
same pilot, ship, and ship-exit entities using `TransitionManager`; it unloads
the hangar and terrain after departure. The space environment stays active.
The demonstration uses one renderer, one world, and one physics system.
Its overlay shows lifecycle and parent states, current owner, reference frame,
preparation/transition, position, chunk and resource counts, and FPS.

Terrain uses the existing `ChunkManager`, `WorldStreamer`, generation workers,
ECS rendering, and physics triangle meshes. It is intentionally flat technical
terrain with temporary decorative rocks, not a planet. An invisible collision
boundary prevents flight into terrain while the surrounding nine chunks lack
render objects or initialized colliders. Preparation failure is displayed in
the overlay; return toward the hangar to release the failed attempt, then
approach again to retry. The boundary also protects the hangar while it is
being rebuilt. Scopes release chunk entities, colliders, GPU resources and
worker tasks on unload.

The terrain has no persistent edits or planetary gravity. The existing arcade
landing system snaps the ship to its requested landing position after braking;
it is not a continuous landing simulation. The streaming safety boundary
protects entry, not arbitrary future chunk failures during on-foot exploration.
