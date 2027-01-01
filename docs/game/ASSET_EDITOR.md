# Asset editor foundation

From the main menu choose **ASSET EDITOR**. It is an offline visual authoring
tool, separate from game saves. Import/export alone does not register gameplay
content. **PUBLISH TO GAME** registers supported official designs in development.
Reviewed official flora and
rock and cockpit samples are bundled through the [asset catalogue](./ASSET_CATALOGUE.md).

## Try it

1. Run `npm start` and choose **ASSET EDITOR**. Select a category and choose
   **NEW DESIGN** (this discards the current design after confirmation).
2. Select a part type and **ADD PART**. Select parts in the list or preview;
   add more, duplicate or delete. A new part links to the selected part if
   it has an unused port. Otherwise it starts disconnected. Delete detaches
   direct children. Mirrored duplicates reflect position and rotation across
   X, but are disconnected and must be linked manually.
3. Drag the preview to orbit, right-drag to pan and use the wheel to zoom.
   MOVE, ROTATE and SCALE select the visible transform handles. The inspector
   provides numeric position, rotation (degrees), scale, shape dimensions,
   taper, shear angle and color. The parts use low-poly primitives; the rock
   part starts with an existing generated rock geometry.
4. Choose an attachment parent and ports in the inspector. A port can have
   only one link. Links do **not** move or snap parts and do not verify their
   physical fit. UNDO and REDO cover part and inspector edits.
5. **SAVE DESIGN** exports a complete JSON document; **SAVE PART** exports
   the selected part without its attachment. **IMPORT** opens either.
   Imported parts must match the current category, receive a new instance ID
   and start disconnected. Importing a design replaces the current design
   after confirmation. Files are chosen through native Electron dialogs.
6. Reopen each saved file, verify shape and transforms, try undo/redo and
   return to the menu. Unsaved work is lost on return or new design.

### Reshape a part

1. Select one part, then choose **EDIT VERTICES**. Cyan handles show its
   vertices. Click a handle to select it; Ctrl-click (Cmd-click on macOS)
   adds or removes a handle, and Shift-drag box-selects handles. Selected
   handles are gold.
2. Drag the existing MOVE gizmo, or enter X, Y and Z in **VERTEX POSITION /
   LOCAL**. Values are in the part's local coordinates, before its position,
   rotation and scale. For several selected vertices the fields show their
   center; changing one coordinate translates the whole selection along that
   local axis. Each completed drag or numeric change is one UNDO/REDO
   operation; invalid or degenerate results are rejected.
   The part's position, rotation and scale are unchanged. Choose **EDIT PART**
   to return to regular part transforms.
3. **SAVE DESIGN** or **SAVE PART**, then import and check the result. For
   supported gameplay categories use **VALIDATE FOR GAME** and **PUBLISH TO
   GAME** as usual; select a new game after restarting to use a publication.

The first vertex movement bakes the primitive's dimensions, taper and shear
into local-space geometry. Those shape fields are then disabled for that part;
its normal position, rotation and scale remain editable. Coincident primitive
corners (within 0.000001 local units) are welded when baked, so all faces
sharing a corner move together. Imported edited meshes can contain intentionally
separate vertex indices at the same position; those remain independent. Move
one overlapping handle first to expose another. The editor does not split
vertices, check self-intersections, or offer edge beveling.

New vertex edits use matching diagonals on opposing box faces and mirrored
left/right side diagonals on cylinder-based parts. Vertex movement itself is
not mirrored. Previously edited meshes keep their saved triangles; for an
edited box or cylinder that still has its original primitive topology, select
it in vertex mode and choose **MIRROR LEGACY FACE TRIANGLES**. This changes
the surface without moving vertices and can be undone. Custom triangle layouts
cannot be converted by this action. Existing published snapshots are unaffected.

Edited data is versioned: ordinary designs and reusable parts use document
version 4; cockpit designs with a pilot viewpoint use version 5, including
version-3 display purposes. Existing versions and published snapshots are
unchanged. Each edited part is limited to 512 vertices and 1,024 triangles,
with coordinates within ±10,000 local units. A document permits at most 4,096
edited vertices and 8,192 edited triangles and remains subject to the 2 MiB
file limit. Invalid indices, unused vertices, duplicate or degenerate
triangles, and non-finite coordinates are rejected.

The game and editor use the same edited triangles. Ship and cockpit checks
use their actual transformed bounds; rock and flora publication use the
existing bounded normalization and conservative collision envelopes. Editing
a mesh does not create per-triangle collision. Live cockpit screen overlays
still use their original shape parameters, so reshaping a display does not
reshape its screen; clearance checks include that screen, and manual visibility
review remains essential.

For **flora**, the preview shows a gold/cyan wireframe ground plane at
**Y = 0**, with one-unit squares spanning X/Z -3..3. It stays fixed while
parts move, so you can align the asset's base with the ground. The guide is
visible through parts and is not selectable, exported or rendered in game.
Multipart flora publishing requires the lowest point to be within 0.15 units
of this plane; gameplay then grounds that base at Y = 0. Other categories
retain the normal editing grid.

## Visual game catalogue browser (development only)

Use **BROWSE GAME CATALOGUE** in Electron development (`npm start`).
Filter by category, choose a named item to see its read-only, orbitable 3D preview,
then **LOAD INTO EDITOR**. Loading asks before replacing unsaved work; browsing
and loading do not write design files or catalogue data.

Published entries show the latest released editor document per ID, including
retired designs. Loading preserves asset/part IDs, authored triangles, transforms,
colors, attachments and recorded publishing policies. Ownership confirmation
is never preselected and cockpit manual review must be repeated. Edit, validate,
confirm **This ID is mine**, and publish a new revision through the existing
workflow. Retired IDs can be re-enabled by a valid revision; old snapshots and
saved games keep their recorded versions. Library-only or legacy usages are
labelled with publishing limitations; explicitly choose a supported usage to
migrate, rather than silently changing its policy. Reusable parts are excluded
from this complete-design browser and can still use the normal part import path.

**Procedural entries** use the actual built-in generators, not approximate
editor substitutes:

- All seven ship families can be previewed with a seed. They are preview-only:
  the editor format cannot preserve canopy/engine emissive materials and
  different part roughness.
- Five rock families expose the existing 50 shapes. A seed selects one of the
  ten shapes in that family. The displayed local triangles can be loaded exactly
  as a new, independent edited-mesh design, with the displayed neutral color.
  World-instance scaling and resource tint are not part of this canonical preview.
  Publishing still uses existing rock normalization and validation.
- Expanded flora forms can be previewed with their actual vertex shading.
  They have fixed shape geometry, not seeded shape variations. They are
  preview-only because per-vertex shading and per-instance climate tint/scale
  cannot be represented faithfully by the current part fields.

Editing/publishing a converted variation does **not** modify its original
procedural family, generator or all its instances. Once published, edits to that
new design use ordinary ownership confirmation and append-only revisions.
Runtime station layouts and live cockpit interiors need docking/services or
ship telemetry; no standalone editable conversion is offered. Unsupported
records are explained instead of being silently substituted.

Browser previews use editor lighting; gameplay may use procedural tint/scale.
Cockpit displays show sample values. This browser is not a mod manager.
Packaged and browser-only builds cannot access this authoring browser.

## Player size reference

Ships, rocks, flora and stations show a gold standing figure beside the asset,
labelled **Player 1.8 m**. Its height and 0.6 m width derive from the actual
in-game character capsule (radius 0.3 m, standing half-height 0.6 m).
One editor unit is one metre. Use **Player reference** to show or hide it;
cockpits never show it. It is a local authoring comparison, not a promise of
gameplay size for assets that use existing procedural scaling or normalization.

The figure is separate from editable parts and asset bounds. It cannot be
selected, saved, exported, published or included in collision. Existing designs,
including Phantom Shard, are not resized or modified.

## Retire published assets (development only)

In a publishable category (ships, rocks, flora or cockpits), choose a named item
under **RETIRE PUBLISHED ASSET**, then **RETIRE FROM FUTURE GAMES**.
The confirmation names the asset and explains that new games after restart
will no longer select it, while existing saves keep their recorded content.
Your design file and current editor draft are untouched. Already-retired items
are labelled and report their status without another write.

Retirement uses the same development-only access, catalogue validation, lock
and atomic persistence as publishing. It creates a new snapshot without that
ID; all earlier snapshots and records remain available. It does not delete
content files or add a mod manager. Removing the last compatible flora asset
is blocked because current generation requires one; publish a replacement first.
An explicit publication revision can re-enable a retired ID.

Restart `npm start` before starting a **NEW GAME** to use the changed selection.
Browser and packaged builds cannot retire official content.

## Publish to game (development only)

1. Run `npm start` from the source checkout, open **ASSET EDITOR**, then
   create or **IMPORT** a complete **ships**, **rocks**, **flora** or **cockpits** design.
   Keep its document and part IDs: importing a complete design preserves them.
2. Choose the displayed **Gameplay settings**. Rocks use multipart
   `surface-rock-v2`; flora uses multipart `visual-flora-v2`, appearance `3`.
   These are the existing generator contracts, not new gameplay behaviors.
   Choose **Preserve authored colors** (on by default). On uses the editor's
   part colors without procedural recoloring; normal lighting still applies.
   Off uses seeded hull/accent colors for ships, resource tint multiplied by
   part colors for rocks, plant tint multiplied by part colors for flora, and
   the deterministic family palette for cockpit interiors. Live instrument
   screens retain their normal UI colors. Old published records keep their
   old appearance. These publishing settings are not in exported designs:
   reselect family and color policy after import.
   For ships, choose **Ship class / procedural family** from the seven existing
   families. This controls compatible procedural selection and cockpit choice;
   it does **not** change flight statistics, cargo capacity or gameplay roles.
3. For cockpits, select **only** generated version-1 ship families you have
   manually reviewed. Check visibility, free look, extreme sway, HUD/display
   readability at game resolution, boarding, docking and flight for each
   family; then acknowledge the review. Automatic checks cannot certify this.
   Design edits, undo/redo and changes to the family list clear acknowledgement.
4. Click **VALIDATE FOR GAME** or **PUBLISH TO GAME**. Correct the listed
   problems; click a part-specific error to select that part. Validation uses
   the game's document, compatibility, clearance and actual-geometry rules.
   Structural errors can prevent further inspection; correct them and retry.
5. To revise an already registered ID, explicitly check **This ID is mine**.
   A changed design creates a new record version and a new catalogue snapshot,
   never replaces the released record. Re-publishing the active record
   unchanged is a no-op. An ID from another category cannot be reused.
6. Read the success message: it identifies the asset, record version, package
   and catalogue version. **SAVE DESIGN** before restarting. Restart `npm start`
   and choose **NEW GAME** to use the new catalogue. Development hot reload is
   deliberately suppressed for this file so publishing does not discard your
   draft. Selection is deterministic, not guaranteed in every small patch.

Existing saves never gain these changes: they keep their recorded catalogue,
including previously released record versions. Legacy saves retain catalogue
`0`. A future build includes published official content automatically through
the data import. Keep the resulting catalogue source file with the project.
Do not manually edit released records or snapshots.

Publishing is disabled in packaged apps and browser-only development.
Packaged installation files are not assumed writable; import/export remains
available through Electron's existing native dialogs. Stations remain
unsupported for publishing (including the color option): they need physical interiors,
doorways, stable docking bays/reservations, navigation, services and colliders.
Reusable part exports are not directly selected by gameplay generation.

Failures leave the committed catalogue intact. A stale incomplete temporary
write is discarded on the next successful status check/publish, with a
recovery warning; retry the design to publish it. Another live authoring
process blocks writes. An incomplete lock or interrupted lock recovery
requires closing **all** authoring instances and removing only the lock file
named in the error before retrying. A corrupt committed catalogue is reported,
not repaired or silently replaced; restore the known-good project file.
Use **CHECK PUBLISHING ACCESS** after correcting an access or recovery problem.
See [catalogue publishing](./ASSET_CATALOGUE.md#publish-without-editing-project-files)
for storage and future package boundaries.

The editor uses two abstract ports (`left`, `right`) per part. Station warnings
count unused ports as doorways, but these are logical markers rather than
visible, positioned doors. Disconnected warnings describe the attachment
graph, not actual spatial intersections. Publishing checks complete transformed
ship geometry and its supported collision envelope as described below, but
does not guarantee visual gameplay readiness. Transform controls and camera navigation use mouse and
keyboard; editor-specific gamepad controls are not implemented.

## Version 1 JSON format

The UTF-8 file is limited to 2 MiB. It is plain data, never executable code.
Unknown fields, unsupported versions, malformed values and invalid links are
rejected. No file path is accepted from the renderer: file access is limited
to the native dialogs.

```json
{
  "schema": "32x-space-asset",
  "version": 1,
  "kind": "design",
  "id": "example-design",
  "name": "Example",
  "category": "ships",
  "parts": [
    {
      "id": "example-hull",
      "type": "hull",
      "position": [0, 0, 0],
      "rotation": [0, 0, 0],
      "scale": [1, 1, 1],
      "shape": { "width": 3, "height": 1, "length": 6, "taper": 1, "angle": 0 },
      "color": "#819ba4",
      "attachment": null
    }
  ]
}
```

`kind` is `design` or `part`; a part document contains exactly one part.
IDs are stable within the document, 1–64 ASCII letters, digits, underscores or
hyphens, beginning with a letter or digit. A design holds at most 256 parts.
The categories and allowed part types are:

- `ships`: `hull`, `cockpit`, `engine`, `wing`, `fin`
- `rocks`: `rock`, `shard`
- `flora`: `stem`, `branch`, `leaf`, `bulb`
- `stations`: `room`, `corridor`, `hangar`
- `cockpits`: `frame`, `panel`, `display`, `seat`

Position, XYZ Euler rotation in degrees, and scale are three-element arrays.
Position is within -10000 to 10000, rotation -3600 to 3600, and scale 0.01 to 100. Width, height and length are 0.01 to 1000, taper 0.05 to 4, and shear
angle -85 to 85 degrees. Colors are `#RRGGBB`. A non-null attachment is
`{"parentId":"part-id","parentPort":"right","port":"left"}`. Ports are
`left` or `right`; references must exist, ports cannot be reused, and cycles
are invalid. Positions and rotations are design-local, not relative to the
attachment parent. IDs, links and parameters are intended as a foundation for
future tooling, not a promise of gameplay compatibility.

Published small ship exteriors integrate with the existing flight/cockpit,
collision, landing, boarding and docking systems. Walkable editor stations
still need real interiors, docking, collision and doorway topology.
The official catalogue supports multipart flora, constrained multipart surface
rocks and bounded ship exteriors. The original library-only ship and station
examples remain disabled. Catalogue 4 enables explicitly
compatible cockpits as described below. Cockpit displays can show live data.
No general collision generation or player mod loader is included.

## Ship exterior publishing and Phantom Shard

Ship units are metres, **-Z forward**, +Y up, +X right. Keep the cyan direction
guide and the existing **SELECT ALL PARTS**, box selection and group transform
tools in view. Attachments are logical links; each part's transform remains
design-local, not relative to its attachment parent.

1. Import the complete ship. Include at least one hull, at least one engine,
   and **exactly one cockpit**; use at most 64 parts.
2. Verify its front points toward -Z. For an older +Z-facing export, click
   **ROTATE WHOLE SHIP 180 Y**. This explicitly rotates every position and
   orientation around the design origin, preserving relative placement,
   scales, colors and attachment IDs. **UNDO** restores the previous orientation.
   Alternatively select all parts and use the group **ROTATE** gizmo.
   Publishing never reverses or rescales a ship automatically.
3. Choose its procedural family and color policy, then **VALIDATE FOR GAME**.
   Cockpit centre must be ahead of the engine centres along -Z. Correct
   part-specific errors by clicking them in the validation list.
4. The complete transformed geometry, including taper, shear, rotations and
   scales, must span at least 0.3 m on every axis. Gameplay centres it vertically
   (including AI models), without changing X/Z or physical scale. Its symmetric
   collision box includes **0.15 m padding** on each side and must fit within
   **20 m wide × 12 m high × 24 m long** about the ship origin.
   Large numeric part scales can pass when the resulting geometry fits.
   Oversized designs report the offending axis, measured half-extent and
   supported gameplay envelope. This is a small-ship limit, not support for
   arbitrary capital ships.
5. The transformed cockpit geometry's bounding-box centre plus **0.2 m up**
   anchors the real pilot seat and camera. It must remain inside the padded
   ship bounds. Ship forward remains -Z; rotating an individual cockpit part
   does not reverse flight direction or aim the camera backward.
   A compatible catalogue cockpit interior attaches to this eye anchor using
   its existing pilot-viewpoint offset. Otherwise the built-in cockpit is used.
6. Publish, save the design, restart and start a new game. Published exteriors
   compete deterministically with the built-in exterior for their family;
   publication does not force the player to receive that exterior.
7. Before declaring a design gameplay-ready, review the actual first-person
   view, HUD and instruments, free look, sway, chase camera, collision,
   terrain landing/takeoff, surface exit/re-entry, and station approach,
   docking, walking exit/re-entry and undocking. Automated checks cannot
   certify sightlines, visual gaps, comfort or performance.

The enlarged local `src/game/assets/Phantom-Shard.json` measures approximately
**12.81 m wide × 8.00 m high × 13.15 m long** from its transformed geometry.
Its symmetric padded collider is approximately **13.14 × 8.30 × 14.41 m**,
and its centred eye anchor is **[-0.0102, -0.5487, -3.3707] m**.
The editor does not resize or publish this draft automatically. Its original
released revision remains unchanged; explicitly confirm a new revision to
make the enlarged design eligible for future games. Existing saves retain
their recorded revision and catalogue snapshot.

Landing samples larger footprints at no more than 4 m spacing and retains
the actual collider height for ground clearance, takeoff and surface exits.
Chase framing increases only when the collision bounds and camera field of
view require it; cockpit placement still follows the authored eye anchor.
Station docking checks declared capacity and the actual solid shaft before
reservation, then checks movement even when streamed colliders are absent.
Unsafe ports are rejected, not enlarged. AI route visuals also check their
actual model bounds and approach path, reporting and hiding unsafe paths.
Their simulation still uses the existing conservative reservation envelope;
this does not add physical AI collision bodies or dynamic traffic avoidance.

Focused tests cover enlarged collision/seat geometry, envelope boundaries,
chase framing, real-physics landing/takeoff and planetary boarding, all five
compact generated bays' docking/undocking, legacy starter docking, station
exit/re-entry, AI bounds and blocked paths, and revision/save compatibility.
Manual visual flight, rough-terrain clearance, cockpit sightlines, moving
station transitions and AI traffic review remain required. These checks do
not certify arbitrary designs or replace in-game review.

## Cockpit validation overlay

Cockpit designs show the automatic clearance rules used by catalogue
registration; the editor and the game call the same inspection code. The
overlay is on by default and toggled with **Cockpit validation overlay** below
the viewport. It is never saved, exported or rendered in gameplay. All volumes
are centred on the eyes and turn with the pilot viewpoint.

| Drawing           | Rule                                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Blue pyramid      | Protected forward view: a rectangular pyramid (not a round cone) with its apex at the eyes, ±20° horizontally, ±12° vertically, 6 m along the pilot's forward axis. At 6 m it is about 4.37 m by 2.55 m. |
| Gold sphere       | 0.35 m eye/sway clearance                                                                                                                                                                                |
| Grey cube         | Parts must stay within ±6 m on each eye axis                                                                                                                                                             |
| Green / red boxes | Bounds of a passing / conflicting part; the selected part is brighter                                                                                                                                    |

**PILOT PREVIEW** shows only the pyramid outline and the conflicting or
selected boxes. **VALIDATION** lists every conflict, including several for one
part; click one to select its part. Results update while a handle is dragged
and after inspector edits. The pilot must also face within 30° of -Z, and a
design needs 1–32 parts. A version-1 design needs a pilot viewpoint first.

The check is **conservative**. Each part is tested as a box aligned to the
pilot's eye axes that encloses the transformed mesh, not as the mesh itself.
A rotated, tapered or angled part can conflict because of empty space in its
box, even though the mesh is clear; turning the viewpoint also changes box
sizes. Move the part until its box is green. Passing does not certify
peripheral visibility or instrument readability.

## Cockpit authoring and pilot preview (version 2)

1. Choose category **cockpits**, then **NEW DESIGN**. The gold point marks the
   player's eyes, the cyan arrow points forward, and the gold tick points up.
   Choose **SELECT / ADD PILOT VIEWPOINT** or select **PILOT VIEWPOINT / EYES**
   in the parts list. Use **MOVE** and **ROTATE** handles or the numeric
   position/rotation inspector. Scaling, duplicating, deleting or exporting
   the marker as a part is intentionally unavailable. UNDO/REDO includes its pose.
2. Coordinates are cockpit-local **metres**, with +X right, +Y up and **-Z
   forward**. All part and viewpoint rotations use XYZ Euler degrees, not
   quaternion components. Attachments do not change these coordinates.
   The design origin attaches to the generated ship's existing canopy eye
   anchor; the authored viewpoint is an offset from that anchor. This does
   not move the boarding seat, exit points, ship model or flight collider.
3. Build frames and panels around the marker, leaving the eyes and forward
   view clear. **PILOT PREVIEW** puts the camera exactly at the marker with
   its orientation (70-degree vertical FOV, 0.1-metre near plane). The grid,
   marker and transform handles disappear; orbit/pan/zoom are disabled.
   **EDITING VIEW** restores the previous orbit camera and controls.
   The viewport aspect ratio still depends on the available editor space.
   Preview is an interior inspection, not a flight or live-instrument simulation.
4. **SAVE DESIGN**, then **IMPORT** the saved file and check the marker,
   rotation and preview again. New cockpit designs use numeric document
   `"version": 2` and require:

   ```json
   "pilotViewpoint": {
     "position": [0, 0.05, 0],
     "rotation": [0, 0, 0]
   }
   ```

   Position components must be finite and within ±6 metres; rotations must
   be finite and within ±180 degrees. Missing fields, incorrect array lengths,
   NaN/infinity and unknown fields are errors. The marker is never exported
   as geometry. Version-1 cockpit documents still import unchanged; choose
   **SELECT / ADD PILOT VIEWPOINT** to explicitly upgrade one. Other categories
   and reusable part exports remain version 1.

5. Register the reviewed design using **PUBLISH TO GAME** as described above.
   The [cockpit catalogue reference](./ASSET_CATALOGUE.md#registering-and-testing-a-cockpit)
   explains the compatibility and manual acceptance rules. Editor exports are
   not mods and are not auto-loaded. Basic warnings are not gameplay certification.

### Live cockpit displays (version 3)

Select a `display` part and set **Display shows** in the inspector:

| Choice               | In-game content                                           | When data is missing |
| -------------------- | --------------------------------------------------------- | -------------------- |
| Nothing (decorative) | Plain colored part                                        | —                    |
| Flight               | Speed, throttle, altitude above the current body's radius | `--`                 |
| Navigation           | Target name (cut at 17 characters) and distance           | `--`                 |

The screen is drawn on the part's local **+Z face** (the face toward the pilot
in a new, unrotated part) and follows its position, rotation, scale, taper and
angle. The editor shows sample values; the game shows the same live data and
colors as the built-in cockpit screens. The editor warns if a screen faces away
from the pilot viewpoint. The game renders at a low internal resolution, so
keep a screen about 1 m wide or more at 2 m from the eyes and check readability
in game.

Assigning a purpose changes the document to numeric `"version": 3`, which is
version 2 plus an optional `"instrument": "flight"` or `"navigation"` on
`display` parts. Version-2 files stay valid and unchanged, with decorative
displays. **SAVE PART** drops the purpose; assign it again after placing the part.

The bundled `cockpit-striker@1` is a version-2 example that passes automatic
clearance validation, approved only for `articulated-striker` in catalogue 4.
Its four meshes form an open frame and console without display parts. With
authored cockpits the flight navigation panel is hidden, as in the built-in
cockpit, so only the authored live screens show flight data; warnings and
cruise status stay visible. The built-in
cockpit keeps its own live screens. Editor-created ship exteriors use the
separate publishing contract above; stations remain disabled.

## Forward direction and group transforms

The cyan arrow at the design origin points toward game forward (-Z). This
editor-only helper is hidden in pilot preview and is not part of exported
designs. Hold Shift and drag a rectangle with the left mouse button to select
parts whose projected centers fall inside it, or use **SELECT ALL PARTS**.
Use MOVE, ROTATE or SCALE on the shared handle to transform the selection around
the average of its part positions. Group SCALE is uniform: every handle scales
all three axes together, multiplying both part sizes and offsets from the shared
center by the same factor. Plane handles use whichever axis changes most.
Part rotations, authored geometry and attachment relationships remain unchanged
by scaling. Single-part SCALE still supports independent axes.

Each drag is one undo step; UNDO and REDO restore the complete selection edit.
Group scaling must be positive and stay within existing document position/scale
limits; invalid edits are reported and reverted. Non-uniform group scaling is
not supported. The pilot viewpoint and player reference figure are never part
of group selection or its center/bounds and are not scaled. Changes remain in
the editor until you explicitly SAVE DESIGN.
