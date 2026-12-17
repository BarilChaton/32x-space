# Procedural universe

Phase 12 adds the game-specific 250-star-system sector generator under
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

The default sector is a 100-light-year-diameter volume containing exactly 250
systems. The implementation uses seeded rejection sampling with a configured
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
- Binary and trinary stars have persistent identifiers but no orbital simulation.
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

Generated data can be expanded later for planets, moons, stations and
civilizations. Render objects and runtime resources must remain excluded from
save data.

## Configuration

`UniverseConfig` supports system count, sector diameter, minimum separation,
baseline jump range, clustering, multiplicity probabilities, spectral and
remnant probabilities, stellar age bounds and naming rules. Alternative counts
are intended for testing; the actual game uses 250.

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
