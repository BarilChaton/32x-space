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
not player-facing interactions. No walking, gravity, collision, exit animation,
or interior generation is implemented.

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
scale, velocities, gravity, astronomical precision, or collision. Systems that
move attached entities must update their local frame pose. Destroying a parent
detaches its direct children while preserving their world poses.

The demo resolves the controlled flight component and camera target from the
player's current ownership every step rather than storing a permanent ship
target. `FlightCamera` accepts the current seat pose for cockpit view;
`FirstPersonCamera` follows an independent character transform. A future
character controller can consume the character context and update its local
frame without changing the flight system.

`SpaceshipFlightComponent` holds device-independent controls and configurable
`maxSpeed`, `boostSpeed`, `acceleration`, `deceleration`, `braking`,
`maneuverability`, `steeringSmoothing`, `steeringLimit`, `steeringCurve`, and
`autoBank`. `FlightSystem` integrates local quaternion steering and forward
movement in the existing fixed update. `FlightCamera` follows an ECS transform
with exponentially smoothed position and orientation and never changes the
ship's transform.
