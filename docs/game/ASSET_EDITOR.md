# Asset editor foundation

From the main menu choose **ASSET EDITOR**. It is an offline visual authoring
tool, separate from game saves. Editor exports are not automatically loaded
into gameplay, even if basic warnings are clear. Reviewed official flora and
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

The editor uses two abstract ports (`left`, `right`) per part. Station warnings
count unused ports as doorways, but these are logical markers rather than
visible, positioned doors. Disconnected warnings describe the attachment
graph, not actual spatial intersections. Ship checks only flag missing hull,
cockpit or engine parts. There is no comprehensive validation or guarantee of
gameplay readiness. Transform controls and camera navigation use mouse and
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

Flyable ships still need physics, flight/cockpit integration and gameplay
validation. Walkable stations need real interiors, docking, collision and
doorway topology. Most procedural assets still need generator integration and gameplay-specific
validation. The official catalogue supports multipart flora and constrained multipart surface rocks;
exterior ship and station examples remain disabled. Catalogue 4 enables explicitly
compatible cockpits as described below. Cockpit displays can show live data.
No general collision generation or player mod loader is included.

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

5. Register the reviewed design using the
   [cockpit catalogue steps](./ASSET_CATALOGUE.md#registering-and-testing-a-cockpit).
   Editor exports are not mods and are not auto-loaded. Basic editor warnings
   are not gameplay certification.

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
authored cockpits the full navigation HUD also remains visible. The built-in
cockpit keeps its own live screens. Editor-created exterior ships and stations
remain disabled.

## Forward direction and group transforms

The cyan arrow at the design origin points toward game forward (-Z). This
editor-only helper is hidden in pilot preview and is not part of exported
designs. Hold Shift and drag a rectangle with the left mouse button to select
parts whose projected centers fall inside it, or use **SELECT ALL PARTS**.
Use MOVE or ROTATE on the shared handle to transform the selection around its
center while preserving relative positions and orientations. Each drag is one
undo step. Group scaling is disabled; scale individual parts instead. The pilot
viewpoint is not selected by the rectangle or Select All.
