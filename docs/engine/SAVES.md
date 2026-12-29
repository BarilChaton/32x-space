# Save games and persistence

Phase 11 separates deterministic generated content, persistent ECS state, and
player-authored world changes. Save files are offline JSON documents stored by
Electron in the application's `userData/saves` directory. The renderer receives
only the limited `window.saveSlots` bridge; it cannot choose a file path or
access Node.js APIs.

## Save document

Each file is a versioned envelope:

```json
{
  "schema": "32x-space-save",
  "schemaVersion": 1,
  "saveId": "slot-1",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "manifest": {
    "universeId": "universe-identifier",
    "masterSeed": "seed",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "generatorVersions": { "terrain": "1" },
    "configuration": {},
    "saveFormatVersion": 1
  },
  "world": { "entities": [] },
  "coordinates": null,
  "floatingOrigin": null,
  "gameState": null,
  "worldDeltas": []
}
```

`gameState` is optional application-owned plain JSON. The environment
demonstration stores its active environment there so loading can restore
streaming and collision resources before fixed-step simulation resumes.
The solar-system demo can merge its simulation time, selected system ID and
stable selected body ID into the same field; generated bodies and their render
resources are regenerated rather than serialized.

Exploration flight snapshots optionally include `planetaryExploration.docking`
(version 1 or 2) for a docked station: stable station/body/port IDs, ship and
player poses, on-foot status, character pitch and crouch. Version 1 retains
offsets from the station centre in system axes and remains the starter-station
format. Generated stations now write version 2 with station-local positions and
rotations and `interiorVersion: 1`; older generated version 1 docks still load.
The ship pose is checked against the regenerated assigned berth. On-foot
generated poses must have deck support, headroom, an upright capsule and collision
clearance. Port reservations, station collision cover and moving-frame attachments are rebuilt while
paused. Snapshots without this optional field retain their original flight
or surface load behavior; no envelope migration is required.
Settled station records are regenerated from the seed and station configuration;
older manifests without station settings use version 1 defaults. Existing
starter station IDs and the player and economy state keyed by them are retained.
Generated-station markets and station storage use the existing stable-ID keyed
economy saves. `generatedStationFacilities` stores each visited generated
station's facility jobs separately; it is optional in older saves, which restore
generated facilities idle. Jobs reconnect to their own restored storage and
advance only during fixed simulation steps, not while the application is closed.

The optional `gameState.stationTradeRoute` version 2 snapshot stores the single
background trader's stable system/source/destination station IDs, credits,
inventory, route and docking phases, bay ID, service time and sequence, elapsed
phase time and retry/travel durations. Its shared port reservation is rebuilt
before the player's saved docking reservation. It is restored
alongside `stationMarket` before replacing live station state. Invalid routes,
cargo/phase combinations, bays or timers reject the restore. Version 1 dockside
phases resume by approaching a bay; version 1 travel remains in progress. Missing route snapshots
start a fresh route; configurations without a settled two-station system write
`null`. There is no wall-clock timestamp or offline catch-up.

`world.entities` contains only entities with a `PersistentEntityComponent`.
Every entity and relationship uses its stable string ID, never the transient
numeric `World` entity number. Each registered component is encoded as a
`{ type, data }` entry. The default registry covers transforms, linear and
angular velocity, segmented astronomical positions, astronomical frame trees,
moving ECS reference frames, character state, spaceship flight/state/collision
configuration, pilot-seat occupancy, player control targets and ownership.
Render objects, Rapier handles/controllers, workers, GPU resources, interpolation
history, and runtime support/cache values are excluded.

Save IDs are limited to 1–48 ASCII letters, digits, underscores and dashes,
starting with a letter or digit. The Electron main process validates IDs and
constructs every path beneath the app-specific save directory. Save documents
are limited to 16 MB.

## Serialization API

`createDefaultSerializationRegistry()` returns the engine's explicit component
codecs. To persist an application component, call
`engine.serialization.register(id, ComponentType, { serialize, deserialize })`.
The serializer must return finite plain JSON data; deserializers receive a
context with `resolveEntity(stableId)` for relationships. Mark entities by
adding `new PersistentEntityComponent('stable-id')`.

`serializeWorld(world)` exports persistent entities in stable-ID order.
`restoreWorld(world, snapshot)` updates matching entities and creates missing
ones in two passes so relationships can point forward. It rejects missing
relationship targets and unknown component codecs before applying the snapshot.
It does not delete unrelated generated entities by default.

Use `serializeCoordinates()` / `restoreCoordinates()` for
`AstronomicalCoordinateSystem` frame trees. Use
`serializeFloatingOrigin()` / `restoreFloatingOrigin()` for floating-origin
bookkeeping; local transforms are already serialized by the ECS codecs, so
restoring the origin does not shift them a second time. Register an active
`FloatingOriginSystem` with `engine.setFloatingOrigin(system)` for automatic
inclusion in engine saves.

## Generated content and world deltas

Regenerate content from the manifest seed, configuration and generator
versions. Do not put generated meshes, chunk state, LOD state, render positions,
or colliders in a save. Use `createProceduralObjectId({ generatorId,
generatorVersion, seed, path })` to identify a generated object using only
stable deterministic inputs. The path must describe content identity, not
generation order or a runtime entity number.

`WorldDeltaStore` stores player-authored JSON overrides under those IDs.
`set(id, value)` and `delete(id)` change overrides; `get(id)` returns a copy;
`serialize()` and `restore(entries)` exchange save data; `apply(id, generated,
callback)` applies an override after regeneration. Deltas therefore survive
streaming unloads, LOD replacement and floating-origin shifts without altering
the seeded generator's output.

## SaveManager API and load ordering

Construct `new SaveManager({ storage, serializationRegistry, world,
coordinates, floatingOrigin })`. `storage` is an adapter implementing
`list/read/write`; the Electron preload bridge also provides `readBackup` and
`backup`. Public operations:

- `create(id, { manifest, world, coordinates, worldDeltas })`
- `load(id, { restore, world, worldDeltaStore })`
- `list()`, `update(id, state)`, `validate(documentOrId)`, and `backup(id)`
- `registerMigration(fromVersion, migrate)` for one-step schema migrations
- `startAutosave(id, { intervalMs, capture, onError })` and `stopAutosave(id)`

Loading validates the entire document, applies migrations one schema version
at a time, restores coordinates, then restores ECS state. Applications with
physics or other runtime resources must keep simulation and player control
paused while restoring, rebuild resources from persistent component data, wait
for collision/environment resources to be ready, resynchronize collider poses
and reference frames, and only then resume simulation. The environment
demonstration follows this order and reconnects controller ownership without
creating duplicate pilot or ship entities.

Register each future migration from the prior schema version to the next one.
Migrations receive and return plain save documents; the manager advances the
version after each successful step. A newer unsupported schema, malformed
document, missing migration, or corrupted primary and backup produces an
explicit error.

## Safe writes, backups and recovery

The Electron store validates incoming documents, writes a unique temporary
file, flushes it, reads and validates it back, then renames it into place.
Before replacing a valid save it preserves that save as `.json.bak`. Invalid
input never reaches the rename step. A failed write leaves the previous valid
save in place. If the primary is corrupt or missing, `load()` checks the backup
and reports `recoveredFromBackup`; the backup is retained for a later repair or
update.

Each selected slot can be autosaved by the reusable manager. The environment
demo exposes three independent slots, manual save/load, a persistent beacon
edit, and save-and-reload controls. Generated terrain and beacon geometry are
recreated; beacon changes are reapplied from `WorldDeltaStore`.

## Current limits

The default component registry persists the engine state listed above, not
arbitrary application data. Applications must add explicit codecs and stable
IDs for their own persistent components and ensure all relationship targets
are included. Runtime resources are rebuilt by the owning application; the
generic registry cannot infer Rapier shapes, asset leases, streaming
environments, or application-specific initialization order. World deltas are
JSON overrides and do not implement gameplay, a 250-system sector, economy,
factions, or planetary simulation. Save migration transforms need to be
provided when a later release changes the schema.
