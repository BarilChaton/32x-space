# Official asset catalogue

The official catalogue is bundled as local data; there is no player-mod loader
or online lookup. Version 1 contains editor-format examples for all five
categories and a reusable flora part. The `flora-stemleaf@1` design is enabled
for gameplay. It can replace an existing flora form, without
changing plant IDs, positions, eligibility, scale, climate, streaming or game
state. Its editor colors are multiplied by the existing planet/instance tint.
It does not add harvesting. Existing saves without a catalogue version
continue using the original flora; version `1` retains its existing appearance.
New worlds record catalogue version `3`.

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

Ships are disabled: editor parts lack validated flight collision envelopes,
seat and boarding locations, and compatibility with player and AI ship
behavior. Cockpits are disabled: their parts do not define ship compatibility,
camera/visibility placement or bindings for the live instruments. Stations
are disabled: abstract editor ports do not define physical doorways, stable
bays, reservations, traversable routes, safe exits, services or colliders.
Their sample records are concepts, not usable gameplay assets. Library parts
are not selected by generation; composition from catalogue parts is future work.

## Contributing an official asset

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
   The loader rejects attempts to enable ships, cockpits, stations or parts.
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

6. Run `node --test test/asset-catalogue.test.mjs test/asset-catalogue-rocks.test.mjs test/planetary-flora.test.mjs`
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
