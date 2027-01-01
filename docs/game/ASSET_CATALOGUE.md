# Official asset catalogue

The official catalogue is bundled as local data; there is no player-mod loader
or online lookup. Version 1 contains editor-format examples for all five
categories and a reusable flora part. The `flora-stemleaf@1` design is enabled
for gameplay. It can replace an existing flora form, without
changing plant IDs, positions, eligibility, scale, climate, streaming or game
state. Its editor colors are multiplied by the existing planet/instance tint.
It does not add harvesting. Existing saves without a catalogue version
continue using the original flora; version `1` retains its existing appearance.
New worlds record the current bundled catalogue version (`7` before additional
editor publications).

Version `2` adds the editor-format `rock-fieldstone@1` surface-rock design.
One seeded compatible shape is shared by all rocks in a region. Positions,
resource colors and yields, IDs, depletion, giant-rock eligibility, and the
existing box collision and streaming rules remain unchanged. The editor color
is ignored in favor of the resource color. The actual shape must fit within
the collider and conservative starting-patch clearance bounds. Version `1`
and legacy worlds retain their original rock silhouettes.

Version `3` adds the multipart `Testanite` rock and `flora-sprig` examples.
Each design is merged into one shared geometry; rock regions and flora batches
remain instanced rather than creating objects for each part. Part transforms,
shapes and colors are preserved relative to one another. Rocks use authored
vertex colors multiplied by the existing per-instance resource color, so black
stays black and a dark crystal may appear darker in game. Version `2` rocks
continue using only their resource color. Flora colors are multiplied by the
existing plant tint.

Multipart rocks are uniformly scaled and centered in X/Z. Their bottom is
placed at local Y = -0.25, matching the existing +0.25-height placement offset.
The uniform scale is `min(1.4 / width, 0.95 / height, 1.4 / depth)` using the
complete transformed design bounds. Thus the whole silhouette fits the
existing ±0.7 box collider and the verified starting-patch clearance. The box
is an approximation, not a collider for each shard; the existing size threshold
still applies. Placement, resources, mining, depletion and the unharvestable
giant rule are unchanged.

Multipart flora is shifted vertically to put its lowest point at Y = 0 before
the existing terrain projection offset. Plants smaller than two metres in all
world-space dimensions remain passable. Larger v2 designs can use one box per
part, up to eight, subject to the existing proximity, starting-patch, actor
overlap, update-rate and 96-active-collider limits. Some boxes may therefore
be deferred or absent in dense scenes. Version `1` flora retains its existing
four-box selection and collision dimensions.

Version `4` preserves all version-3 records and adds `cockpit-striker@1`.
It is a cockpit interior, **not an editor-created ship**, and is enabled only
for generated version-1 `articulated-striker` ships. The other six existing
families retain the built-in cockpit. Catalogue versions `0`–`3` always retain
their built-in cockpit, including old saves loaded after this update.

Version `5` adds the reviewed cockpit `0296a58e-c31a-4cfc-b1e3-abec6216bcf5@1`
for `articulated-striker`. Version `6` replaces it with `@2`: the same geometry
as a version-3 document, with its left display showing flight data and its
right display showing navigation data. Worlds saved on catalogue 5 keep the
decorative `@1`.

Version `7` makes that cockpit the only one generation can select: `@3` (the
same document with lighter side frames and panels) is approved for all seven
ship families, and `cockpit-striker@1` is left out. New worlds therefore never
use the built-in cockpit. Worlds saved on earlier catalogues are unchanged.

New publications can enable bounded **ship exteriors** via `ship-exterior-v1`
(see below). No existing release or sample is automatically enabled.
The old `cockpit-sample@1` remains disabled; only reviewed version-2
or version-3 cockpit designs with explicit compatibility can be enabled. Stations
are disabled: abstract editor ports do not define physical doorways, stable
bays, reservations, traversable routes, safe exits, services or colliders.
Their sample records are concepts, not usable gameplay assets. Library parts
are not selected by generation; composition from catalogue parts is future work.

## Publish without editing project files

Use **ASSET EDITOR → PUBLISH TO GAME** from `npm start` in the source checkout.
Create/import a complete ship, rock, flora or cockpit, choose its supported gameplay
contract, validate and correct errors, then publish. Cockpit authors must
explicitly select and acknowledge manual review of each compatible ship
family. For an existing ID, confirm **This ID is mine** to publish a revision.
**SAVE DESIGN**, restart the application, then start a **NEW GAME**.
See the [repeatable editor workflow](./ASSET_EDITOR.md#publish-to-game-development-only).
No manual JSON editing, fingerprint calculation or snapshot registration is
required. The success message gives the exact asset ID, record version and
resulting catalogue version.

The trusted Electron main process reads and validates the source checkout,
revalidates the submitted document and settings using the game validators,
and writes `src/game/assets/officialCatalogue.json`. This single data-only
package manifest stores `packageId: "32x-space-official"`, the current version,
all newly published records, and additional immutable snapshots. Original
records in `officialAssets.json` and release snapshots 1–7 are unchanged.
The manifest is imported by the renderer and included in future builds.
Publishing never writes into a packaged installation or a game save.
Renderer IPC accepts documents/settings only, never destination paths.

Each publication appends a record and creates the next snapshot, copying
current membership and replacing only that asset ID's membership in the new
snapshot. Old records and snapshots remain available to saves. An unchanged
re-publication of an active record is a no-op; duplicate IDs require explicit
revision confirmation, and category collisions are rejected. Fingerprints
remain accidental-edit detectors, not cryptographic signatures. Selection
retains the existing sorted, seeded algorithm and generator versions.
No asset code is executed.

The editor's development-only **BROWSE GAME CATALOGUE** reads the same validated
package and latest released complete editor documents, without changing data.
It previews active/retired records and restores their authored design and
publishing policies before the existing ownership/revision workflow. Earlier
snapshots remain immutable. It also previews actual built-in ship, rock and
expanded flora generators, separately labelled procedural. Only canonical rock
variations currently convert faithfully into independent editor designs;
material-dependent ships/flora are preview-only. Conversion does not change a
procedural family. See [browser limitations](./ASSET_EDITOR.md#visual-game-catalogue-browser-development-only).

**Retirement** is available from the editor for the four publishable categories,
under the same development-only restrictions. It appends a snapshot omitting
the selected ID, without changing or deleting any record or earlier snapshot.
After restart, new games use that selection; saved catalogue versions still
resolve their original content. Already-absent IDs are reported as retired and
are a no-op. The user's design file is untouched. The last compatible flora
asset cannot be retired: current flora generation requires at least one;
publish a replacement first. An explicit publishing revision can re-enable an ID.

A fixed exclusive lock prevents concurrent authors from losing updates.
Writes go to a temporary file, flush, then atomically rename over the manifest,
so records/current version/snapshot cannot be partially committed separately.
Status checks validate every saved snapshot before recovering an uncommitted
temporary file. Dead-process locks are recovered with an exclusive recovery
guard. Incomplete lock metadata or interrupted recovery is reported with
explicit instructions; close all instances before removing the named lock.
Corrupt committed data requires restoring a known-good source file, not
automatic regeneration. This is process-interruption recovery, not a guarantee
against disk failure or external edits.

**Official content versus future mods:** this workflow authors the bundled
`32x-space-official` data package for the next build. The package ID, record
versions, immutable snapshots and pure registration planner form an intended
boundary for future data-only packages with stable package IDs and versions.
Player mod loading, a mod manager, package precedence/conflict resolution and
Steam Workshop are **not implemented**. Exported designs are not installed
mods. No code-executing mod system is included.

Focused verification:

```sh
node --test test/asset-publishing.test.mjs test/asset-editor.test.mjs test/asset-catalogue.test.mjs test/asset-catalogue-rocks.test.mjs test/asset-catalogue-cockpits.test.mjs
node --test test/asset-publishing-electron.test.mjs
node --test test/asset-catalogue-ships.test.mjs test/station-docked-save.test.mjs test/station-trade-route-visual.test.mjs
npx vite build --config vite.renderer.config.mjs
```

The Electron integration test exercises real editor DOM/preview,
isolated preload IPC, import/export and trusted publishing using a temporary
source catalogue. Native dialog choices are supplied by the harness; it does
not automate manual appearance acceptance or a complete new-game flight.

## Ship exteriors and color policy

**Ship class / procedural family** uses the existing `interceptor`, `delta`,
`twin-hull`, `hauler`, `swept-fighter`, `forked-interceptor` and
`articulated-striker` families. The selected family is compatibility/selection
metadata, not a flight-statistics or gameplay-role change.

Ship publications have this compatibility shape:

```json
{
  "usage": "ship-exterior-v1",
  "floraAppearanceVersions": [],
  "shipFamilies": ["articulated-striker"],
  "preserveAuthoredColors": true
}
```

The validator requires 1-64 parts, a hull and engine, exactly one cockpit,
and complete transformed geometry within the small-ship envelope:
20 × 12 × 24 metres, including 0.15 m collision padding per side. Geometry
is vertically centred but never automatically reversed or resized.
The cockpit's transformed bounds centre plus 0.2 m up anchors the pilot seat
and camera; the chosen family's existing cockpit-selection contract remains
unchanged. Landing footprint, swept box collision, surface exits, boarding
distance and player station reservations use the complete collision bounds.
This is a conservative box, not concave or per-part collision.
Attachments do not prove physical contact or a usable interior.
Validation reports the measured offending axis when this envelope is exceeded.
Relaxing this limit does not resize designs, alter released records or
republish an existing asset. Enlarged revisions require the normal explicit
revision confirmation.

Larger landing footprints receive denser terrain sampling. Player docking
checks real station solid geometry as well as port capacity before reserving
a bay, and sweeps station-local bounds independently of streamed colliders.
AI route previews check their actual model bounds, shaft and approach path;
an unsafe visual is reported and hidden rather than drawn through the station.
Static checks are conservative: a geometrically possible tight passage may
still be rejected.

Player ships, visible background traffic and station-route/expanded AI traders
use compatible exteriors. Each compatible pool retains a built-in alternative.
The exterior RNG has its own versioned seed stream, so enabling exteriors
does not change the original design's family, palette or parameters.
Ship records are sorted by ID/version before seeded selection. AI selections
use their existing stable identities and universe seed, independent of visit
order. AI route simulation still reserves its conservative 24 × 12 × 24 m
envelope; accepted exteriors fit inside it. AI remains a visual/simulation
path, not a newly boardable or physically simulated player vehicle.

The saved player design stores an optional `exterior: {id, version}` plus its
original seed and generated palette. The universe's frozen catalogue selects
the exact record, geometry and color policy. Saved designs without this field
remain built-in; missing/incompatible explicit references are errors, never
silent replacements. Returning AI ships reconstruct their selection from the
same seed, stable ID and saved catalogue. No generated meshes or runtime IDs
are saved. Existing snapshots, records and appearances are unchanged; adding
ships or changing a color policy creates a normal new publication/revision.

**Preserve authored colors** is supported for all currently publishable
categories:

| Category | On | Off | Old record without the flag |
| --- | --- | --- | --- |
| Ships | Part colors, lit normally | Seeded hull/accent palette; standard canopy color | No old enabled exteriors |
| Multipart rocks v2 | Part vertex colors, no instance recoloring | Part colors × deterministic resource tint/variation | Existing resource tint multiplication |
| Multipart flora v2 | Part vertex colors, no plant tint | Part colors × deterministic plant tint | Existing plant tint multiplication |
| Cockpits | Authored interior colors | Deterministic family palette | Existing authored colors |

Lighting remains active where the category already uses lit materials.
Cockpit interiors retain their existing unlit rendering; live instrument
screens retain their UI colors. Legacy rock/flora v1 contracts are not
reinterpreted: publish an explicit v2 revision to use the option.
Stations cannot yet support it because station gameplay publishing is disabled.

See [ship publishing and Phantom Shard](./ASSET_EDITOR.md#ship-exterior-publishing-and-phantom-shard)
for repeatable orientation and review steps. The local Phantom Shard was used
only as a test fixture, not automatically published or certified gameplay-ready.

## Low-level catalogue reference (manual registration is no longer required)

The following older manual steps describe the record format and gameplay
acceptance limits. Prefer the publishing workflow above for all new designs;
do not edit existing releases. Manual in-game visual acceptance remains
necessary after automatic publishing checks.

1. In **ASSET EDITOR**, create and reshape a design, then **SAVE DESIGN** or
   **SAVE PART**. Export uses the [editor JSON format](./ASSET_EDITOR.md).
   Inspect the exported document and retain its stable document and part IDs.
2. Add a **record** to `src/game/assets/officialAssets.json`, with the complete
   exported JSON as its `document` value. The following illustrates a rock
   record; replace the placeholder with the exported document object:

   ```json
   {
     "id": "same-id-as-exported-document",
     "version": "1",
     "category": "rocks",
     "procedural": true,
     "compatibility": {
       "usage": "surface-rock-v2",
       "floraAppearanceVersions": []
     },
     "document": { "...": "paste the complete exported document here" }
   }
   ```

   Keep the exported document's own `"version": 1` as a number; the outer
   record version is a positive integer **string**. Set the outer `id` and
   `category` to the document's values. Do not put `procedural` or
   `compatibility` inside the document. Each `id@version` must be unique.
   Keep stable part IDs. For changed released content, retain the old record
   and add a new record version instead of editing it.
3. Explicitly declare `procedural` and `compatibility`. For a library-only
   design or part use `false` and
   `{"usage":"library-only","floraAppearanceVersions":[]}`. Only a reviewed
   flora design may use `true` and
   `{"usage":"visual-flora-v1","floraAppearanceVersions":["3"]}`.
   A reviewed rock design may use `true` and
   `{"usage":"surface-rock-v1","floraAppearanceVersions":[]}`.
   For multipart rocks use `surface-rock-v2` with an empty array, as above.
   For multipart flora use `category: "flora"` and
   `{"usage":"visual-flora-v2","floraAppearanceVersions":["3"]}`.
   The loader rejects attempts to enable stations or reusable parts.
   Ships require `ship-exterior-v1` with the rules above; cockpits require
   the separate rules below.
   Future compatibility rules require code and tests, not just metadata.
4. An enabled flora design must be connected by its editor attachment graph,
   have 1–8 parts, positions within ±3, scales at most 1.5, dimensions at
   most 3, taper at most 2 and shear at most 30 degrees. Its **actual transformed
   geometry** must fit X/Z −3..3 and Y −0.15..4 in ground-relative units.
   Check its appearance against terrain and its tint in game. These are visual
   bounds, not a physical or interaction validation.
   A rock design must contain exactly one `rock` part, centered at the origin,
   with zero rotation, unit scale and no attachment. After applying its shape
   parameters, its geometry must extend at least 0.3 and at most 0.7 units on
   both sides of the origin on each axis. These constraints keep it inside
   the existing collider and verified-patch footprint; dimensions are scaled
   by the existing per-rock generation. It uses the resource material rather
   than the authored color. Check grounding, mining, collision and giant
   appearance in game. Reject a design that is visually misleading despite
   satisfying these bounds.
   For either **v2 multipart** usage, use 1–8 parts. Positions must be within
   ±5 on each axis, scales at most 2, shape dimensions at most 5, taper at most
   2 and shear at most 45 degrees. The editor validator also rejects invalid
   part types, references, reused ports, cycles and malformed transforms.
   Standalone parts are allowed. Attachments are logical links and do **not**
   prove physical contact: inspect all parts and reject accidental gaps.
   A rock must include a `rock` base. Its complete transformed bounds must
   span 0.3–10 units on each axis and still span at least 0.3 units after the
   uniform normalization above. Flora's full bounds must fit X/Z ±3 and
   its lowest point must be within ±0.15 of Y = 0; after grounding, its
   height must not exceed 4. Check the actual geometry, not only part values.
5. Add a **new** snapshot in `src/game/assets/assetCatalogue.js` and set
   `CURRENT_ASSET_CATALOGUE_VERSION` to its new string version. Copy the
   previous snapshot and add the new `id@version` and fingerprint, or remove
   entries only from the new snapshot. Never change a published snapshot,
   released record, version-1 selection algorithm, or version-1 part
   geometry semantics. Keep the old records and code bundled for old saves.
   Compute the fingerprint from the complete record, replacing `YOUR_ID`
   and the version with your record's values:

   ```sh
   node --input-type=module -e "import a from './src/game/assets/officialAssets.json' with {type:'json'}; import {assetFingerprint} from './src/game/assets/assetCatalogue.js'; console.log(a.filter(x => x.id === 'YOUR_ID' && x.version === '1').map(assetFingerprint))"
   ```

   The fingerprint catches accidental record edits; it is not a security
   signature. Snapshot membership is explicit and sorted. Adding or reordering
   records outside an existing snapshot cannot alter that snapshot. Missing,
   malformed or changed snapshot records and unknown versions are errors, not
   silent substitutions. Test all previously released snapshots whenever
   adding a version. Only a **new world** using the new snapshot selects the
   new record; existing saves continue using their recorded catalogue.

6. Run `node --test test/asset-catalogue.test.mjs test/asset-catalogue-rocks.test.mjs test/asset-catalogue-cockpits.test.mjs test/planetary-flora.test.mjs`
   and `npx vite build --config vite.renderer.config.mjs`, plus tests for any
   other affected systems. Add tests for the new version and asset. Run
   `npm start`, start a **new game**, reach a flora-eligible planet, and use the
   debug menu's **VISIT PATCH** where available (see
   [planetary exploration](./PLANETARY_EXPLORATION.md)). Land, inspect the
   flora, save and reload, and compare the same patch. Flora selection is
   seeded per plant, with a one-in-five catalogue choice, so a particular
   small patch need not contain the sample. Also load an older save to check
   its unchanged flora. Manually check streaming in and out, tint, grounding,
   frame rate, and the absence of impact on flight and landing.
   For rocks, inspect several resource colors and sizes, mine a normal rock,
   save and reload, check it remains depleted, and verify a giant cannot be
   mined. Approach larger rocks on foot and in a ship to check collision;
   stream regions out and back in, including around the verified flora patch.
   `node test-support/profileMultipartAssets.mjs` measures a synthetic dense
   CPU-side streaming/collision workload; it is not a GPU frame-rate test.

The deterministic `alpha` starting-patch case is covered by the catalogue
test. Automated tests also exercise a save-storage round trip and check that
the selection, placement and instance resource ownership remain stable.

## Registering and testing a cockpit

Use **PUBLISH TO GAME** above instead of manually adding a record, calculating
a fingerprint or updating snapshots. The reference below documents the same
compatibility/clearance contracts and the manual gameplay checks still needed.

1. Create, preview, save and re-import a cockpit following the
   [editor guide](./ASSET_EDITOR.md#cockpit-authoring-and-pilot-preview-version-2).
   To inspect the bundled example in the editor, extract its document from
   the repository root, then **IMPORT** `striker-cockpit.json`:

   ```sh
   node --input-type=module -e "import a from './src/game/assets/officialAssets.json' with {type:'json'}; import {writeFileSync} from 'node:fs'; writeFileSync('striker-cockpit.json', JSON.stringify(a.find(r=>r.id==='cockpit-striker').document,null,2));"
   ```

2. Add the exported document as a new record in
   `src/game/assets/officialAssets.json`, retaining stable IDs:

   ```json
   {
     "id": "same-id-as-document",
     "version": "1",
     "category": "cockpits",
     "procedural": true,
     "compatibility": {
       "usage": "ship-cockpit-v1",
       "floraAppearanceVersions": [],
       "shipFamilies": ["articulated-striker"]
     },
     "document": { "...": "complete version-2 or version-3 exported cockpit design" }
   }
   ```

   The record version is a positive integer **string**; the document version
   is numeric `2`, or `3` when a display has a
   [purpose](./ASSET_EDITOR.md#live-cockpit-displays-version-3).
   No wildcard or implicit compatibility is supported.
   Existing families are `interceptor`, `delta`, `twin-hull`, `hauler`,
   `swept-fighter`, `forked-interceptor`, and `articulated-striker`. List only
   families you have tested. A cockpit can be shared across families only
   after each has been explicitly reviewed; a different family is never
   silently substituted. Unknown/duplicate/empty family lists are errors.
   Exterior ships use their separate bounded publishing contract above;
   stations remain disabled.

3. Validate before registration:

   ```sh
   node --input-type=module -e "import a from './src/game/assets/officialAssets.json' with {type:'json'}; import {validateAssetRecord,assetFingerprint} from './src/game/assets/assetCatalogue.js'; const r=a.find(r=>r.id==='YOUR_ID' && r.version==='1'); validateAssetRecord(r); console.log(assetFingerprint(r));"
   ```

   Automatic checks require a version-2 or version-3 cockpit design with 1–32 valid parts,
   a finite viewpoint, and forward orientation within 30 degrees of ship -Z.
   Transformed part bounds must fit within ±6 metres on every eye-local axis.
   Conservative eye-local bounding boxes must clear a 0.35-metre eye volume
   (covering the default near plane and steering sway) and the central forward
   cone (±20 degrees horizontally, ±12 vertically, up to 6 metres). Bounds
   touching this cone are rejected even if the exact mesh might leave a gap.
   Parts crossing the eye plane are checked against the same forward cone.
   These checks allocate temporary geometry and release it on both success
   and failure. They do **not** validate all free-look angles or screen sizes.
   They also do not check display readability.

4. Add a **new snapshot** (the next after the current version) and update the
   current version constant, as described above. Never edit a released
   snapshot or its records/fingerprints. Changing an enabled cockpit
   requires a new record version and a new snapshot; in the new snapshot,
   replace the old `id@version` entry instead of listing both.
   Selection uses the saved generated ship's seed/family, a separate seeded
   stream and sorted compatible records. It does not depend on entity IDs,
   visits, load order or the generator's random stream. The current player
   ship is presented with the selected interior; AI/exterior ship meshes are
   unchanged. No cockpit mesh, GPU object or transient marker is saved.
   The saved catalogue snapshot and generated ship design reproduce selection.
   No match intentionally uses the built-in cockpit; malformed enabled
   records produce errors, not a silent fallback.

5. Run the focused checks and renderer build:

   ```sh
   node --test test/asset-editor.test.mjs test/asset-catalogue-cockpits.test.mjs test/asset-catalogue.test.mjs test/asset-catalogue-rocks.test.mjs test/cockpit.test.mjs test/cockpit-hud.test.mjs test/flight.test.mjs test/persistence.test.mjs test/station-docked-save.test.mjs
   npx vite build --config vite.renderer.config.mjs
   ```

6. Run `npm start`, choose **NEW GAME**, and enter seed `cockpit-12`.
   This seed generates the sample's `articulated-striker` player ship.
   Enter cockpit view
   with **V**. Confirm the gold/cyan marker is absent and the corner navigation
   panel is hidden, while cockpit warnings, cruise status and boarding prompts
   still appear. Flight data comes only from authored live screens, if the
   design has any. The built-in cockpit
   still uses its live screens for unmatched families and older snapshots.
   Save/reload, leave/revisit a system and compare the same interior.

**Manual acceptance is still required:** inspect forward and peripheral
visibility, free look, extreme steering sway, configurable FOV/aspect ratios,
HUD readability at the retro internal resolution, space/atmosphere/surface
transitions, chase view, keyboard/mouse and gamepad controls, boarding/exiting,
docking/undocking, cruise/jump and floating-origin rebases. Load a catalogue-3
or legacy save and confirm its original cockpit. The example passes automatic
checks; this does not claim those in-game manual checks have been completed.
There is no cockpit collision/interior walking implementation. Runtime meshes
are owned by the cockpit presentation (one draw per part plus one per live
screen, with a canvas texture redrawn only when its text changes), built once,
hidden when not piloting in cockpit mode, and disposed with the environment.
The interior is held around the pilot's head, so ship turning does not slide
it across the view; free look looks around it, and the steering sway moves the
eyes by at most 8.5 cm with about 1.2° of roll. Check actual
frame rate on target hardware; no GPU performance threshold has been measured.
