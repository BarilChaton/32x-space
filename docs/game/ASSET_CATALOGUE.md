# Official asset catalogue

The official catalogue is bundled as local data; there is no player-mod loader
or online lookup. Version 1 contains editor-format examples for all five
categories and a reusable flora part. The `flora-stemleaf@1` design is enabled
for gameplay. It can replace an existing flora form, without
changing plant IDs, positions, eligibility, scale, climate, streaming or game
state. Its editor colors are multiplied by the existing planet/instance tint.
It does not add harvesting. Existing saves without a catalogue version
continue using the original flora; version `1` retains its existing appearance.
New worlds record catalogue version `2`.

Version `2` adds the editor-format `rock-fieldstone@1` surface-rock design.
One seeded compatible shape is shared by all rocks in a region. Positions,
resource colors and yields, IDs, depletion, giant-rock eligibility, and the
existing box collision and streaming rules remain unchanged. The editor color
is ignored in favor of the resource color. The actual shape must fit within
the collider and conservative starting-patch clearance bounds. Version `1`
and legacy worlds retain their original rock silhouettes.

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
2. Add a record to `src/game/assets/officialAssets.json`. Copy the entire
   exported document into `document`; do not add executable code. Set `id`
   equal to `document.id`, `category` equal to `document.category`, and
   `version` to a positive integer encoded as a string. Each `id@version` must
   be unique. For a changed released document, retain the old record and add a
   new version instead of editing it.
3. Explicitly declare `procedural` and `compatibility`. For a library-only
   design or part use `false` and
   `{"usage":"library-only","floraAppearanceVersions":[]}`. Only a reviewed
   flora design may use `true` and
   `{"usage":"visual-flora-v1","floraAppearanceVersions":["3"]}`.
   A reviewed rock design may use `true` and
   `{"usage":"surface-rock-v1","floraAppearanceVersions":[]}`.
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
5. Add a **new** snapshot in `src/game/assets/assetCatalogue.js` and set
   `CURRENT_ASSET_CATALOGUE_VERSION` to its new string version. Copy the
   previous snapshot and add the new `id@version` and fingerprint, or remove
   entries only from the new snapshot. Never change a published snapshot,
   released record, version-1 selection algorithm, or version-1 part
   geometry semantics. Keep the old records and code bundled for old saves.
   Compute the fingerprint from the complete record with:

   ```sh
   node --input-type=module -e "import a from './src/game/assets/officialAssets.json' with {type:'json'}; import {assetFingerprint} from './src/game/assets/assetCatalogue.js'; console.log(a.map(x => [x.id, x.version, assetFingerprint(x)]))"
   ```

   The fingerprint catches accidental record edits; it is not a security
   signature. Snapshot membership is explicit and sorted. Adding or reordering
   records outside an existing snapshot cannot alter that snapshot. Missing,
   malformed or changed snapshot records and unknown versions are errors, not
   silent substitutions. Test all previously released snapshots whenever
   adding a version.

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

The deterministic `alpha` starting-patch case is covered by the catalogue
test. Automated tests also exercise a save-storage round trip and check that
the selection, placement and instance resource ownership remain stable.
