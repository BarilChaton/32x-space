# Arcade flight and input

The flight demo is selected at launch; **CUBE DEMO** switches to the previous
scene and **PROCEDURAL DEMO** opens the procedural lab. Click the flight canvas
to capture the mouse; Escape releases it. W/S control thrust/brake, A/D roll,
left Shift boosts, Alt + mouse looks independently, and V changes camera.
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
select the strongest value. `getAction(name)` exposes `value`, `held`,
`pressed`, and `released`; edges last one fixed step. `activeDevice` reports
`keyboard/mouse` or `gamepad`. Button indices follow the standard Gamepad API,
including D-pad indices 12-15. Cruise, landing, fire, scan and sector map are
reserved empty actions only.

Pass `gamepad: { deadzone, sensitivity, curve, invertY, getGamepads }` and
`mouseSensitivity` to `InputManager` to configure the device layer. Defaults
are 0.15, 1, 1, false and 1, respectively. The demo's `FlightDemo` options
include `mouseMode: 'virtual' | 'direct'`, `mouseSteeringSensitivity`,
`mouseLookSensitivity`, and `invertMouseY`. The virtual joystick accumulates
mouse movement and remains deflected until moved back toward center; releasing
capture resets it. Input settings and bindings can be configured in code; no
settings UI or persistence is implemented.

## Player, ownership and reference frames

The demo creates separate player-character and spaceship entities. The player
starts in the ship's pilot seat; entering and exiting are currently engine APIs,
not player-facing interactions. The flight demo does not implement player-facing walking, exit animation, or
interior generation. A separate character test course is available as
described below.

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
are cleared on exit or relevant entity/component destruction. Transitions are
programmatic and do not implement proximity checks or safe exit placement.

`ReferenceFrameSystem.attach(entity, parent, localPose?)` creates a rigid local
pose, preserving the world pose when none is specified. `detach(entity)`
preserves the current world pose. Nested frames are resolved parent-first at
fixed update, after the systems moving their parents; frame cycles are rejected.
Frames currently support translation and quaternion rotation, not inherited
scale, astronomical precision, or full rigid-body dynamics. Systems that
move attached entities must update their local frame pose. Destroying a parent
detaches its direct children while preserving their world poses.

The demo resolves the controlled flight component and camera target from the
player's current ownership every step rather than storing a permanent ship
target. `FlightCamera` accepts the current seat pose for cockpit view;
`FirstPersonCamera` follows an independent character transform. The separate
character controller consumes its own context and updates its local frame
without changing the flight system.

`SpaceshipFlightComponent` holds device-independent controls and configurable
`maxSpeed`, `boostSpeed`, `acceleration`, `deceleration`, `braking`,
`maneuverability`, `steeringSmoothing`, `steeringLimit`, `steeringCurve`, and
`autoBank`. `FlightSystem` integrates local quaternion steering and forward
movement in the existing fixed update. `FlightCamera` follows an ECS transform
with exponentially smoothed position and orientation and never changes the
ship's transform.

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

The rotational checks are discrete, not continuous angular collision detection.
Fast-moving or rotating obstacles, frame geometry pressing the character into
another object, and initial overlaps are not solved as full rigid-body or
crushing interactions. Reference-frame rotations use the shortest quaternion
arc, so rotations over 180 degrees per fixed step are ambiguous. Rendering
samples the latest fixed-step poses without interpolation, which can produce
visible stepping at render rates above the simulation rate. Interaction,
procedural interiors and terrain are not implemented.
