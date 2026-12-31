# Asset editor foundation

From the main menu choose **ASSET EDITOR**. It is an offline visual authoring
tool, separate from game saves. Editor exports are not automatically loaded
into gameplay, even if basic warnings are clear. Reviewed official flora and
rock samples are bundled through the [asset catalogue](./ASSET_CATALOGUE.md).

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
ship, cockpit and station examples remain disabled. Displays are visual placeholders.
No general collision generation or player mod loader is included.
