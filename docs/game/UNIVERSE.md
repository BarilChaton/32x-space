# Procedural universe

The game-specific sector generator lives under
`src/game/universe/`. The reusable deterministic seed and random APIs remain
under `src/engine/procedural/`.

## Architecture

- `UniverseConfig` centralizes sector, stellar and naming parameters.
- `UniverseGenerator` creates the universe, save manifest and query object.
- `SectorGenerator` derives positions and a validation connectivity network.
- `StarSystemGenerator` assigns persistent system identifiers and multiplicity.
- `StellarGenerator` derives star properties and remnants.
- `UniverseQuery` provides identifier, name, distance, direction and jump-range
  queries.

Generated descriptors contain only plain JSON-compatible data. Three.js objects,
ECS entities and physics representations are created only by demonstrations or
future gameplay systems.

## Sector generation

The default sector contains exactly 2,500 systems, with its diameter scaled to
the system count. The implementation uses seeded rejection sampling with a configured
minimum separation and clustered or uniform spatial distributions. Placement
is also constrained to keep each new system within the baseline 12-light-year
jump range of an existing system, so the generated MST network is connected.
This network validates accessibility; it does not restrict future navigation.

Changing a universe seed changes the sector and all hierarchically derived
content. Identifiers and descriptors do not depend on visitation, streaming or
runtime entity order.

## Stellar generation

Stars use weighted spectral classifications and rare remnant probabilities.
Main-sequence mass determines radius and luminosity with simplified stellar
relationships. Evolutionary states are assigned from deterministic age and
random samples. White dwarfs, neutron stars and black holes use gameplay-scale
parameter ranges rather than full stellar evolution models.

Scientific simplifications include:

- Stellar ages and remnant states are not simulated with a full evolution model.
- Binary and trinary stars have simplified deterministic stellar orbits in the
  solar-system descriptor; their full hierarchical dynamics are not simulated.
- Black-hole radius is represented as a simplified stellar-sized mass marker.
- Neutron-star temperatures and luminosities are approximate display values.
- Surface temperatures, metallicities and rotations are procedural constraints,
  not observational data.

## Seeds, identifiers and saves

The universe seed is stored in the save manifest as `masterSeed`.
`UniverseGenerator` creates a stable universe identifier and records generator
versions and serialized configuration. System seeds derive from the universe
seed through the existing `deriveSeed` API. Each system and star has a
persistent identifier and independent seed.

`UniverseGenerator.generateSolarSystem(universe, systemId)` lazily generates a
local stellar neighborhood from that system's seed. Each star-system descriptor
includes its derived `solarSystemSeed`; planetary systems, planets, moons,
rings, belts, and orbit elements derive seeds from stable parent IDs and
indices. Re-requesting a system produces the same data regardless of the order
in which other systems were visited. See
[SOLAR_SYSTEMS.md](./SOLAR_SYSTEMS.md) for the solar-system API and model.

The exploration game selects the nearest systems around its starting system as
settled. The rule is saved as
`gameState.startingSystemVersion`, so an existing universe and its stations do
not move on load:

- `1` (field absent): first system with a solid body.
- `2`: first system with a flora-eligible solid planet (`isFloraEligibleBody`).
- `3`: first system with a solid planet for which `findFloraPatch`
  verifies a reachable patch. A universe with none is rejected with an error.
- `4`: version 3 selection accounting for giant rocks.
- `5` (new games): version 4 selection and the nearest 157 settled systems.
  Technical configurations with fewer than 157 systems settle all of them.

Versions 1–4 continue to settle the nearest 5.5% (rounded, at least one).

`findFloraPatch` runs the real flora generator on at most 512 seeded locations
per eligible planet, sampling only height and climate. A patch has at least five
plants clear of surface rocks, a ship landing site, and a walk from that site to
the patch no steeper than 35 degrees. It is derived, not saved, so any change to
terrain, climate, flora or rock placement for existing saves needs a new
version. `initializeSettledStations` creates
`universe.stations` as plain records with stable IDs, names, system and body
IDs, and mining, refinery or industrial roles. Systems without planets or moons
use their primary star as the associated body. The existing starter station
keeps its original ID, name and body and counts toward its system's total.
Unsettled systems receive no records.

Station records are regenerated, not stored in saves. The station generator
version and configuration are recorded in new manifests; old saves use version
1 and the default counts. Existing player, docking and economy state remains
keyed by its original station IDs.

## Configuration

`UniverseConfig` supports system count, sector diameter, minimum separation,
baseline jump range, clustering, multiplicity probabilities, spectral and
remnant probabilities, stellar age bounds and naming rules. The player-facing
new-game screen allows 1,500–5,000 systems, defaulting to 2,500; technical
configurations may use smaller counts. The cap limits quadratic sector
placement/connectivity costs and avoids approaching the finite unique naming
pool. On one development machine, sector plus station generation took about
0.16 s for 1,500 systems, 0.15 s for 2,500 and 0.48 s for 5,000 using
version 5; sector generation alone took 0.93 s for 7,500. Times vary with
hardware and seed and exclude full game initialization.
`stationGeneration.minimumCount` and `maximumCount` configure the inclusive
per-settled-system range (default 1–3, allowed 1–32).

## Query API

`UniverseQuery` exposes:

- `findByIdentifier`, `findById`
- `findByName`
- `findNearest`, `findNearestSystems`
- `findNearby`, `getNearby`
- `calculateInterstellarDistance`
- `findWithinJumpRange`
- `getStellarProperties`, `getSystemCoordinates`
- `calculateDirection`

## Sector demonstration

The Sector Generation Demo renders every system as a colored 3D marker and
supports seed regeneration, random seeds, copy, pointer rotation, wheel zoom,
pan, view reset, system focus and optional connectivity lines. It also reports
generation statistics and selected-system details.
