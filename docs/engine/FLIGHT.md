# Arcade flight and input

The flight demo is selected at launch; **CUBE DEMO** switches to the previous
scene, **PROCEDURAL DEMO** opens the procedural lab, and **RESOURCE DEMO** opens
the resource-management test scene. Click the flight canvas
to capture the mouse; Escape releases it. W/S control thrust/brake, A/D and
Space/Ctrl strafe, Q/E roll,
left Shift boosts, right Alt + mouse looks independently, left Alt releases the
mouse, and V changes camera.
Standard-mapped Xbox and PlayStation-style gamepads use the left stick for
steering, right stick for look, triggers for thrust/brake, bumpers for roll,
and the east face button for boost. Controllers need to be activated according
to the host browser's Gamepad API policy. Physical controllers have not been
required by the automated tests.

`InputManager.setBindings()` accepts an object mapping action names to arrays
of bindings: `{ type: 'key', code: 'KeyW' }`, `{ type: 'mouse', button: 0 }`,
`{ type: 'button', index: 7 }`, or `{ type: 'axis', index: 0, scale: -1 }`.
Bindings can include `direction: 1` or `-1` to select an axis half, and
`modifiers`, an array of other bindings that must be held. Multiple bindings
select the strongest value. Mouse bindings can set `pointerLocked: true` to
accept presses only when the canvas already owns pointer lock.
`getAction(name)` exposes `value`, `held`,
`pressed`, and `released`; edges last one fixed step. `activeDevice` reports
`keyboard/mouse` or `gamepad`. Button indices follow the standard Gamepad API,
including D-pad indices 12-15. Cruise, fire and scan remain reserved actions in the original flight demo.
Flight bindings also include target-confirm, destination-clear, sector-map and
debug-relocation actions; the **SECTOR NAV DEMO** consumes them and owns its
separate map input context. See [NAVIGATION.md](../game/NAVIGATION.md).

Pass `gamepad: { deadzone, sensitivity, curve, invertY, getGamepads }` and
`mouseSensitivity` to `InputManager` to configure the device layer. Defaults
are 0.15, 1, 1, false and 1, respectively. The demo's `FlightDemo` options
include `mouseMode: 'virtual' | 'direct'`, `mouseSteeringSensitivity`,
`mouseLookSensitivity`, and `invertMouseY`. The virtual joystick accumulates
mouse movement and remains deflected until moved back toward center. A circular
deadzone and smooth bounded response control steering; releasing capture,
free look or switching to a gamepad resets it. Input settings and bindings can be configured in code; no
settings UI or persistence is implemented.

## Player, ownership and reference frames

The original flight demo creates separate player-character and spaceship
entities and starts in the ship's pilot seat. A separate character test course
is available as described below. The interactive, walking-to-pilot flow is
provided by **INTEGRATED DEMO**.

Register named maps with `InputManager.registerContext(name, bindings)` and
select them with `activateContext(name)`. Switching maps discards pending action
edges and mouse deltas. Already-held inputs remain held without a synthetic
press; subsequent releases are reported normally. `deactivateContext()` clears
the current map and `unregisterContext(name)` removes a registered map.

Add `PlayerControllerComponent(characterContext)` and
`ControlTargetComponent` to a character, and `ControlTargetComponent` plus
`PilotSeatComponent` to a vehicle. Register `ControllerOwnership` and
`ReferenceFrameSystem` with the world, in that order. Call
`ownership.claimCharacter(character)` once, then
`ownership.enterVehicle(character, vehicle)` and
`ownership.exitVehicle(character, { frame })` to transfer exclusive control.
The optional exit frame can be the vehicle for a future walkable interior;
omitting it leaves the character in world space. A single ownership manager
owns one character and its input manager. Seat occupancy and target ownership
are cleared on exit or relevant entity/component destruction. The integrated
demo also supports physical interactions and safe exit placement.

`ReferenceFrameSystem.attach(entity, parent, localPose?)` creates a rigid local
pose, preserving the world pose when none is specified. `detach(entity)`
preserves the current world pose. Nested frames are resolved parent-first at
fixed update, after the systems moving their parents; frame cycles are rejected.
Frames currently support translation and quaternion rotation, not inherited
scale, astronomical precision, or full rigid-body dynamics. Systems that
move attached entities must update their local frame pose. Destroying a parent
detaches its direct children while preserving their world poses. Phase 10's
segmented coordinate system stores authoritative astronomical positions
separately; do not copy absolute astronomical translations into local frame
poses.

The demo resolves the controlled flight component and camera target from the
player's current ownership every step rather than storing a permanent ship
target. `FlightCamera` accepts the current seat pose for cockpit view;
`FirstPersonCamera` follows an independent character transform. The separate
character controller consumes its own context and updates its local frame
without changing the flight system.

`FlightCamera.update(delta, transform, cockpitPose, steering, halfExtents)`
optionally accepts positive local collision half-extents. In chase mode it
keeps the configured offset when sufficient, otherwise increases its distance
to frame the bounding sphere using the perspective camera's FOV and aspect.
Omitting bounds preserves the original behavior. Cockpit offsets, free look
and smoothing are unchanged; eye anchoring does not depend on ship size.

`SpaceshipFlightComponent` holds device-independent controls and configurable
`maxSpeed`, `boostSpeed`, `acceleration`, `deceleration`, `braking`,
`maneuverability`, `steeringSmoothing`, `steeringLimit`, `steeringCurve`, and
`autoBank`. `FlightSystem` integrates local quaternion steering and forward
movement in the existing fixed update. `FlightCamera` follows the interpolated
render pose, tracking translation directly while smoothing its offset and
orientation. It never changes the ship's authoritative transform.
In cockpit mode, optional ship-local steering adds a subtle, smoothed visual
sway; it settles when steering stops and is absent from chase view.
It also publishes `eyePosition` (before sway) and `bodyRotation` (without free
look), both following the smoothed camera. Position cockpit geometry from
these, not from the ship transform; otherwise the camera's lag behind a turning
ship shows as large cockpit movement.

## Integrated hangar demonstration

Select **INTEGRATED DEMO** to start on foot in a temporary low-poly hangar. Look
at the ship and press E (or the gamepad west/interaction button) to board. When
the ship is landed, use the same interaction action near the seat to exit; exit
positions are tested against the physics world, and boarding an occupied seat
is unavailable. W thrusts, S brakes, A/D roll, mouse steers, Shift boosts, and L
requests landing. The HUD shows speed, ship state, active input device and the
current interaction prompt. The hangar entrance opens into a deterministic
starfield with distant visual markers. All scene geometry is temporary demo
content; the cube, flight, character and procedural demonstrations remain
available.

`InteractionComponent` defines a prompt, maximum distance, availability
predicate, behavior, and either camera-ray or proximity selection.
`InteractionSystem` resolves the actor, publishes the current prompt, and
activates the target from the `interact` action during the fixed step.
`ControllerOwnership.exitVehicle()` selects a configured local seat exit pose
and checks it with the supplied `isSafePosition` callback in the integrated
demo; it throws without changing ownership when every exit is blocked. Reusable
callers should provide their own collision-world validator. The optional
`frame` argument preserves a character's current pose when returning to an
interior reference frame.

`SpaceshipStateComponent` provides Landed, Taking off, In flight and Landing
states. `VehicleCollisionComponent` supplies a swept box to `FlightSystem`
through the physics system; collider poses are synchronized after flight
integration. Landing is an explicit action and uses the configured landing
position/radius. This is a basic translation collision check, not rigid-body
dynamics, collision response, or a full takeoff/landing simulation.

## Render interpolation

`Engine` passes its fixed-step accumulator fraction to `RenderSystem`. The
system interpolates render-only transforms between fixed simulation poses,
without writing to authoritative ECS transforms. Reference-frame children are
interpolated from their local pose and recursively interpolated parent pose;
camera targets can use `RenderSystem.getInterpolatedTransform(entity, alpha)`.
Use `TransformComponent.teleport()` or `RenderSystem.resetInterpolation()` for
root entities and `ReferenceFrameSystem.teleport()` for a world-space
discontinuity on an attached entity. Interpolation does not add inherited scale
to rigid reference frames.

## Character test course

Select **CHARACTER DEMO** and click the canvas to capture the mouse. WASD
moves, Space jumps, Shift sprints, Ctrl crouches, and Escape releases the
mouse. E is reserved for interaction; it does not enter or exit vehicles.
On a standard gamepad, the left stick moves, right stick looks, south jumps,
left-stick click sprints, east crouches, and west is reserved for interaction.
The FPS counter is shared with the other demos. The course includes stairs,
a ramp, a narrow low-ceiling passage, and a moving platform.

Create physics with `await PhysicsSystem.create()`, then register it with the
ECS world. `createBox(entity, halfExtents, transform)` creates a collider;
`removeCollider(entity)` removes it. Colliders are also removed when their
entity or transform is removed, and disposal frees the Rapier world.
Register the frame system before physics, and physics before `CharacterSystem`,
so moving frames and colliders are resolved before character movement. Each
system runs within the existing fixed timestep. Spaceship flight remains
independent of this collision world.

Add a `CharacterComponent`, `TransformComponent`, `PlayerControllerComponent`
and `ControlTargetComponent` to an independent character. Register
`CHARACTER_BINDINGS` as the character input context and use
`ControllerOwnership.claimCharacter()`. The controller accepts configuration
for capsule dimensions, speeds, acceleration, jump, slope and step settings,
look sensitivity, and gravity. Gravity is a Three.js `Vector3` in the
character's parent-frame coordinates; its length is acceleration. Character
positions are capsule centers. `FirstPersonCamera.update(transform, delta,
character)` uses the collision-resolved pose and supports optional head bob,
field of view and crouch smoothing.

Frame motion is rigid translation and rotation; scale, inherited momentum,
and large-coordinate precision remain future work. Frame translation is swept
against external colliders; rotation follows a subdivided arc with capsule
overlap checks. `maxFrameRotationStep` controls the angular subdivision
(default five degrees). Colliders in the same frame are excluded during frame
transport; relative movement and walking still collide with them. A moving
support inside that frame contributes only its additional local motion.

Register `CharacterSystem` as a `FloatingOriginSystem` participant to shift
its cached world-space character, frame and support poses during rebases.
Unregister it when removing the character system.

`CharacterSystem(physics, { filterMovement })` optionally accepts a synchronous
fixed-step callback receiving `{ entity, character, transform, movement, up }`.
It must return a finite `Vector3`; use it to constrain collision-resolved
movement before it is sent to physics. It does not replace frame-motion
sweeps, collision queries, or a caller's responsibility to prepare terrain.

The rotational checks are discrete, not continuous angular collision detection.
Fast-moving or rotating obstacles, frame geometry pressing the character into
another object, and initial overlaps are not solved as full rigid-body or
crushing interactions. Reference-frame rotations use the shortest quaternion
arc, so rotations over 180 degrees per fixed step are ambiguous. The hangar is
only a test environment; procedural interiors, terrain, and fully continuous
vehicle collision/landing behavior are not implemented.
