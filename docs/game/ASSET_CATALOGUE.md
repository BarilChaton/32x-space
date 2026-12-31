# Official asset catalogue

The official catalogue is bundled as local data; there is no player-mod loader
or online lookup. Version 1 contains editor-format examples for all five
categories and a reusable flora part. Only the `flora-stemleaf@1` **visual**
design is enabled for gameplay. It can replace an existing flora form, without
changing plant IDs, positions, eligibility, scale, climate, streaming or game
state. Its editor colors are multiplied by the existing planet/instance tint.
It has no collision or interaction. Existing saves without a catalogue version
continue using the original flora; new worlds record catalogue version `1`.

Ships and cockpits are disabled: the editor format does not define or validate
flight collision envelopes, seat/camera placement, instruments or HUD
integration. Rocks are disabled until their authored geometry can be reconciled
with resource-colored instances, mining identities, size/clearance and the
existing placement and collision rules. Stations are disabled until authored
doorways, docking bays, routes, interiors and colliders can be proven safe.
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
   flora design may currently use `true` and
   `{"usage":"visual-flora-v1","floraAppearanceVersions":["3"]}`.
   The loader rejects attempts to enable other categories or reusable parts.
   Future compatibility rules require code and tests, not just metadata.
4. An enabled flora design must be connected by its editor attachment graph,
   have 1–8 parts, positions within ±3, scales at most 1.5, dimensions at
   most 3, taper at most 2 and shear at most 30 degrees. Its **actual transformed
   geometry** must fit X/Z −3..3 and Y −0.15..4 in ground-relative units.
   Check its appearance against terrain and its tint in game. These are visual
   bounds, not a physical or interaction validation.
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

6. Run `node --test test/asset-catalogue.test.mjs test/planetary-flora.test.mjs`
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

The deterministic `alpha` starting-patch case is covered by the catalogue
test. Automated tests also exercise a save-storage round trip and check that
the selection, placement and instance resource ownership remain stable.
