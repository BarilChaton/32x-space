# Astronomical coordinates and floating origin

Phase 10 adds an authoritative coordinate layer without changing the existing
rigid `ReferenceFrameSystem`. ECS `TransformComponent` positions, Rapier
colliders, and Three.js object transforms remain in local metres. Absolute
astronomical positions belong in `SegmentedPosition` /
`AstronomicalPositionComponent`, never in a Three.js transform or physics
collider.

## Units and precision

`convertDistance(value, fromUnit, toUnit)`, `toMetres(value, unit)`, and
`fromMetres(value, unit)` support metres, kilometres, astronomical units, and
light-years (including short aliases `m`, `km`, `au`, and `ly`). The defined
constants are 149,597,870,700 metres per AU and 9,460,730,472,580,800 metres
per light-year.

`SegmentedPosition` stores each axis as an integer one-million-metre cell and a
small metre remainder. Use `addMeters()` for local travel, `relativeTo()` for
nearby differences, and `toVector3()` only when a local/render-space vector is
needed. Positions can be serialized as plain data with `toJSON()` and restored
with `SegmentedPosition.fromJSON()`, suitable for saved data and worker
payloads. The default segment size is configurable and must match between
positions being compared.

JavaScript numbers are binary64. Segmentation preserves small displacements
when adding them to supported large coordinates, but it does not provide
arbitrary precision for frame rotations, huge coordinate differences flattened
to one `Vector3`, or integer cell indices beyond JavaScript's safe-integer
range. Use nearby hierarchical frames and avoid converting galaxy-wide
differences into local physics positions.

## Hierarchical frames

`AstronomicalCoordinateSystem` owns an explicit parent tree of rigid frames.
By default it registers `universe → sector → stellar → planetary → local →
interior`; register additional instances with `registerFrame(id, { parent,
position, unit, rotation })`. The frame's pose is relative to its parent.
`toUniverse(position, frameId)`, `fromUniverse(position, frameId)`, and
`convert(position, fromFrame, toFrame)` return segmented positions. Frame
rotations are quaternions; scale and non-rigid transforms are not supported.

`AstronomicalPositionComponent` stores an authoritative segmented position and
its frame ID. It deliberately does not synchronize itself with ECS transforms:
game systems must apply local movement deltas to the authoritative value and
must not add origin shifts to it. `Engine.coordinates` is the engine-owned
default coordinate system.

This tree is separate from ECS `ReferenceFrameComponent`. The latter continues
to represent moving entity-to-entity rigid poses and preserve current
boarding/interior behavior. Convert between the systems at explicit game
boundaries; do not attach astronomical absolute translations as local ECS frame
poses.

## Floating origin

Register `new FloatingOriginSystem(world, options)` with the ECS world. Options
include `threshold` (metres), `gridSize` (metres), `automatic`, an
`getObserverPosition()` callback, and optional `frames`, `physics`, and
`renderSystem` dependencies. `rebase(shift)` applies an explicit local-space
translation; `rebaseObserver()` moves the observer to its containing grid
origin. `getStats()` reports accumulated origin, shift count, threshold, and
last shift.

Rebasing translates root ECS current and previous positions by the same amount,
then resolves moving reference-frame descendants. It does not modify velocity
components or authoritative astronomical positions. Collider poses are
synchronized immediately; render interpolation is reset to the rebased pose.
Register independent scene objects and cameras with `registerObject()` and
`registerCamera()`. Other participants (for example an unparented
`InstancedMeshManager`) implement `rebase(shift)` and are added with
`registerParticipant()`. Frame-parented instance batches and chunk entities
already follow their shifted parent and must not also be registered as
independent participants.

The current physics implementation uses collision shapes and a kinematic
character controller, not dynamic rigid bodies. Existing linear and
application-owned angular velocity values are unchanged by a rebase. If
dynamic Rapier bodies are added later, their translations must be shifted while
linear and angular velocities remain unchanged.

## Camera-relative distant rendering

`AstronomicalCoordinateSystem.cameraRelativePosition()` computes a bounded,
scaled camera-relative vector without flattening absolute positions.
`CameraRelativeRenderer` writes that vector to a render-only Three.js object.
Choose `renderScale` and `maxDistance` for distant visual markers independently
of local object scale. Distant rendering is visual only: it never creates or
moves local colliders. Astronomical local-system scenes use physical metre
coordinates, the engine's logarithmic depth buffer, and a camera far plane
derived from the generated system's outer orbital extent. Celestial meshes use
their physical radii; sub-pixel bodies switch to point rendering with screen
coverage derived from their angular diameter. Camera ranges are restored when
the system view is unloaded.

Normal gameplay rendering positions the selected star system in the existing
`stellar` frame and evaluates generated AU orbits as metre coordinates using
segmented astronomical positions. Ship dimensions, local transforms and
celestial radii use metres; generated planet/moon radii convert from kilometres
and stars from solar radii. Point fallbacks preserve direction and depth while
keeping apparent angular size tied to physical radius and camera distance. The
visualization registers with the active floating origin so its scene group
shifts with the local ship, while generated descriptors and interstellar
directions remain unchanged.

`PixelPlanetMaterial({ data, width, height, averageColor, colorSpace })` accepts a
baked RGBA `Uint8Array` and a three-channel average in [0, 1]. `colorSpace`
defaults to `THREE.SRGBColorSpace`; use `THREE.LinearSRGBColorSpace` for maps and
averages sampled from linear terrain colors. It owns the resulting
texture, repeats longitude, clamps latitude, magnifies with nearest-neighbor
sampling and minifies with trilinear mipmaps. Direction-based texture coordinates
and explicit longitude derivatives prevent wrap seams and polar mip artifacts.
The map must close with constant-color polar caps. Set its `sunDirection` vector in
body-local coordinates before rendering. The material uses the existing Three.js
logarithmic-depth/color pipeline, adds stepped lighting, and supports opacity for
mesh-to-point fades. Calling `dispose()` releases both material and texture.
Procedural appearance generation remains in game code.

The Solar System Generation Lab is a separate, clearly labeled technical
inspection view. It retains a fixed exaggerated body display scale for
readability, but orbital centers, targeting distances and orbital paths remain
at authoritative AU separations.

The Phase 15.1 scale error came from mapping one AU to 12 render units,
combining that compressed orbit scale with a several-unit ship model and
logarithmically exaggerated celestial radii. Normal travel now uses one metre
per local unit, a documented 20-by-12-by-5 metre temporary ship, physical
celestial radii, and the system's actual AU distances. Gameplay accessibility
is provided by configurable cruise speeds rather than compressed astronomy.

## Streaming and lifecycle

Streaming IDs, seeds, descriptors, and generation payloads are authoritative
data and must not be changed during a local rebase. Put serialized segmented
coordinates in candidate payloads; derive render positions only after the
result is published on the main thread. `WorldStreamer` clones observers that
provide `.clone()` (or use the adapter's `cloneObserver`) so motion deltas are
measured between stable snapshots. Rebase callbacks do not cancel or invalidate
worker tasks.

Use `EnvironmentScope.addSystem()` to tie a floating-origin system to an active
environment and `scope.defer()` to unregister external participants or
listeners. Normal ECS entity destruction and physics hooks continue to release
render resources and colliders; origin shifts do not change resource ownership.

## Demonstration and limits

Choose **ASTRONOMICAL DEMO** for a walkable collision course, a controllable
ship, camera-relative reference objects, selectable metre/kilometre/AU/light-year
flight rates, automatic/manual rebasing, and live precision statistics. Press
E to leave the ship or board it again nearby. The demonstration exercises
astronomical-scale coordinates but does not generate the 250-system sector,
solar systems, spherical planets, persistent universe edits, or jump drives.

The system currently assumes one active floating origin per local simulation
world. Frame scale, astronomical rigid-body physics, planet gravity, distributed
coordinates beyond safe integer segment counts, and persistence across
application launches remain future work.
