# Procedural solar systems

Phase 14 adds on-demand local stellar neighborhoods to the existing 250-system
universe. Generation is deterministic data work under `src/game/universe/`.
Three.js objects, ECS entities, collisions and detailed terrain are created only
by the technical demo; generated descriptors contain no runtime handles.

## Generation architecture

- `UniverseGenerator.generateSolarSystem(universe, systemId)` resolves a stable
  generated system ID and invokes `PlanetarySystemGenerator`. It returns a
  detached JSON-compatible descriptor and does not change universe state.
- `PlanetarySystemGenerator` combines the system's component stars, derives its
  habitable-zone guide, chooses a configurable planet count and generates
  planets, moons, rings and optional asteroid belts.
- `PlanetGenerator`, `MoonGenerator`, `PlanetaryRingGenerator` and
  `AsteroidBeltGenerator` own their corresponding body descriptor generation.
- The current generator constrains moon orbital shells to avoid overlap and
  remain inside 0.4 of each parent planet's Hill radius. Systems without enough
  stable orbital space generate fewer moons.
- `orbitalConfiguration.js` produces deterministic orbital elements.
  `orbitalMechanics.js` and `solarSystemPositions.js` calculate positions from
  absolute simulation time rather than frame-to-frame integration.
- `SolarSystemState` contains only the simulation clock and optional selected
  stable body ID. Its `toGameState()` and `restoreGameState()` APIs use the
  existing application-owned `gameState`; no save schema change is required.
- `SolarSystemDemo` composes generation, the existing `FlightDemo`, the engine
  coordinate system, and Three.js low-poly display objects. It explicitly
  disposes its transient geometries and materials when changing systems or
  closing.

The generated default count is 0–12 major planets. `UniverseConfig.solarSystem`
accepts `minimumPlanetCount`, `maximumPlanetCount`,
`planetCountWeights` (13 nonnegative weights indexed from zero), and
`planetCategoryWeights` for `rocky`, `gasGiant`, `iceGiant`, and `dwarfPlanet`.
Weights are validated; limits cannot exceed 12. Defaults favor systems with
several planets without excluding empty systems.

## Seeds and identifiers

Each star system has a derived `solarSystemSeed`. Body seeds derive from that
seed plus typed paths such as `planet, index`, `moon, index`, and `rings, index`.
Planet terrain, atmosphere, climate, geology, flora and fauna receive further
independent derived seeds. Moon terrain and geology are also reserved. The
algorithm never consumes a shared universe random stream for a body's
properties; generating systems in another order does not change their output.

Persistent IDs are namespaced under stable system and parent IDs, for example
`<system-id>:planet-2` and `<planet-id>:moon-0`. They do not use ECS IDs,
streaming order or render-object identity. The solar-system algorithm version
is recorded separately in the universe manifest's `generatorVersions`.
Version 2 corrects moon orbital spacing without changing universe seeds,
star-system IDs, planet IDs or planet orbits. Older saved moon selections that
no longer resolve are cleared during restore.
Version 3 changes only rotation (below). Saves recorded with version 1 or 2 keep
their original planet periods and tilts, and 24-hour moons.

## Rotation and tidal locking

`bodyRotation.js` estimates rotation for new universes. These are plausibility
rules, not predictions. Each body uses its own `rotation` seed stream.

- The locking time is `t = w0 a^6 I Q / (3 G M^2 k2 R^5)` (Gladman et al.
  1996): `a` is the semi-major axis, `M` the parent mass, `R` the radius, and
  `w0` an assumed 12-hour initial spin.
- `I`, tidal quality factor `Q` and Love number `k2` are not generated. Typical
  values are assumed for rocky, icy, ice-giant and gas-giant interiors; solid
  bodies derive `k2` from density, gravity and an assumed rigidity.
- The estimate is scattered by a seeded factor from 0.1 to 10, then compared
  with the mean stellar age. Distance and mass alone do not decide locking.
- Locked bodies spin once per orbit about the orbit normal, facing their parent
  (a moon faces its planet). Eccentric orbits librate around that direction.
- Unlocked bodies draw a primordial period (gas giants 9-14 h, ice giants
  13-20 h, solid bodies 8-40 h, or 48-240 h for one in ten), slowed in
  proportion to any partial braking.

Planets in multiple-star systems never lock to their stars. Spin-orbit
resonances, thermal tides, moon-induced braking of planets, obliquity damping
short of locking, and changes to orbits are not modelled.

## Planet classes and physical properties

The supported classifications are `rocky`, `gasGiant`, `iceGiant`, and
`dwarfPlanet`. Their procedural mass and density ranges differ, and radius is
derived from mass and density. Surface gravity follows
`g = gEarth * massEarth / radiusEarth^2`. Rotation, axial tilt, eccentricity,
inclination, albedo, atmospheric presence/composition/pressure, color palette,
and optional water potential vary by body seed.

Orbital periods use Kepler's two-body approximation, `P = 1 year *
sqrt(a^3 / M)`, with semimajor axis in AU and central mass in solar masses.
Temperatures are equilibrium-like estimates based on stellar luminosity,
distance and albedo, clamped to broad procedural ranges. The habitable-zone
guide is approximately `sqrt(L / 1.1)` to `sqrt(L / 0.53)` AU; it is only a
stellar-flux heuristic. A planet in that band is not automatically assigned
surface water or habitability.

Moons have a stable parent planet ID, independently derived seed, physically
consistent mass/radius/density/gravity values, composition, temperature and
elliptic orbit. Gas and ice giants tend toward larger moon populations. Rings
are optional lightweight radial descriptors. Asteroid belts are optional
annular descriptors and never instantiate individual asteroids.

## Orbits and multiple stars

`calculateOrbitalPosition(orbit, simulationTimeSeconds)` solves Kepler's
equation iteratively for eccentric anomaly, then rotates the ellipse by its
inclination, ascending node and periapsis argument. The resulting local
position is in AU. It is a pure evaluation: repeated time queries and returning
to an earlier time produce the same pose without accumulated integration error.
Moon orbits use the same evaluator relative to their parent's orbital position.

Single stars are at the system barycentre. Binary components use circular
barycentric paths, mass-weighted around a shared centre. Trinary stars use a
hierarchical stability-inspired inner pair plus a distant tertiary; these
independent circular terms are only a visualization approximation, not an
N-body or fully coupled hierarchical solution. Planets in multiple-star
systems are treated as circumbinary, with a conservative inner orbital cutoff
based on the generated stellar separation. Stellar evolution, perturbations,
resonances, long-term stability and close binary circumstellar zones are not
simulated.

## Coordinates and rendering integration

The integrated travel renderer places the selected system in the existing
`stellar` astronomical frame. Authoritative system coordinates remain in
light-years and body orbits remain in AU; local transforms and rendering use
metres, while generated planet/moon radii in kilometres are multiplied by
1,000. Star radii in solar units use the physical solar-radius conversion.
Normal flight preserves true body radii, orbital directions, apparent angular
sizes and depth. Sub-pixel bodies are rendered as points with size derived from
angular diameter; logarithmic depth and a system-dependent camera far plane
support astronomical distances.

The Solar System Generation Lab is explicitly a technical inspection view:
orbital positions and displayed distances remain physical, while its low-poly
body radii are exaggerated for readability. Its meshes remain render-only and
do not add distant-body collision physics.

The Solar System Generation Lab allows inspection of any of the generated 250
systems, shows optional orbital paths, advances a controllable simulation clock,
and renders low-poly stars, planets, moons, rings and belt bands through the
engine's retro renderer. Stellar color, radius and luminosity influence their
temporary display. Planet patterns use seeded temporary vertex colors;
gas giants instead share the gameplay renderer's pixel-art atmospheric maps.
Switching systems discards and disposes the prior scene resources.

### Gas giant appearance

`src/game/planets/gasGiantAppearance.js` derives a versioned, data-only appearance
from each gas giant's atmosphere seed on an independent `gas-giant-appearance`
stream. Six limited palettes, variable-width layered bands and zero to three
large spiral storms vary by seed. The generator does not alter body generation,
orbits, radii, save schemas, navigation selection or cruise eligibility.
Reloading or revisiting regenerates the same appearance without storing textures.

Surface sampling uses planet-relative directions and tangent-plane storms, not
discontinuous longitude noise. Flow fades into solid polar caps so bands close cleanly.
A transient 512 x 256 RGBA map uses nearest-neighbor magnification for stepped
details and trilinear mipmaps for stable distant bands. One map occupies 512 KiB
before mipmaps; baking occurs only when preparing the local system, never per
frame or for all universe systems. Material disposal also releases the map.

Gas giants retain the same textured sphere at all resolvable distances; they
never enter the solid-terrain streamer or fall back to a rocky mesh. Using the
existing internal-resolution projected-size calculation, the mesh and a
palette-average dot crossfade between one and three pixels in diameter. At
three pixels and above only the textured mesh remains; at one pixel and below
only the dot remains. Mipmaps handle detail LOD without swapping appearances.
The map is shared by normal gameplay and the exaggerated technical lab; stepped
sunlight follows the primary star's direction in system axes.

### Ice giant appearance

Ice giants use the same transient textured-giant rendering and projected-size
fade as gas giants, with their own `ice-giant-appearance` seed stream and
limited icy palettes. Seeded bands and storms remain visible until the planet
is approximately a screen pixel across. The normal system and technical lab
share the appearance. This is visual only: ice giants still have no solid
terrain, and existing generation, navigation and saves remain unchanged.

## Local targeting

`LocalCelestialTargetingSystem` targets local stars, planets and moons using the
ship's world orientation and current body directions. It is separate from
`NavigationState` and interstellar `StarTargetingSystem`; existing stellar
selection and sector-map behavior is unchanged. The technical demo displays
target name/classification, distance, radius, temperature, atmosphere and
surface gravity where applicable. Rings and belts can be inspected but are not
flight targets.

## Public APIs and known limitations

- `UniverseGenerator.generateSolarSystem(universe, systemId)`
- `PlanetarySystemGenerator.generate(starSystem)`
- `PlanetGenerator.generate({ system, index, seed, orbit, habitableZoneAu })`
- `MoonGenerator.generate({ system, planet, index, seed, previousMoon, centralMassSolar })`
- `PlanetaryRingGenerator.generate({ planet, index, seed })`
- `AsteroidBeltGenerator.generate({ system, index, seed, innerRadiusAu, outerRadiusAu })`
- `calculateOrbitalPeriodSeconds(semiMajorAxisAu, centralMassSolar)`
- `calculateOrbitalPosition(orbit, simulationTimeSeconds)`
- `calculateSolarSystemPositions(solarSystem, simulationTimeSeconds)`
- `SolarSystemState.serialize()`, `toGameState(existing)`,
  `restoreGameState(gameState, solarSystem)`
- `LocalCelestialTargetingSystem.update(shipPosition, shipRotation, time)`

The application can persist the demo clock and selected celestial ID without a
schema migration by merging `demo.saveGameState(existingGameState)` into its
existing `gameState`, then selecting the matching `systemId` and calling
`demo.restoreGameState(gameState)` after regenerating that system. Render objects
and transient resources are never part of this snapshot.

All properties are procedural approximations, not observational predictions.
This phase does not implement N-body gravity, atmospheric entry, landing,
ecosystems, stations or civilizations. Phase 16 adds a separate solid-body
terrain descriptor and streaming inspection demo; see
[PLANETARY_TERRAIN.md](./PLANETARY_TERRAIN.md) for its API and limitations.
Interplanetary cruise and interstellar jumps are composed separately by the
Phase 15 travel demo; they do not add planetary collision or landing mechanics.
See [TRAVEL.md](./TRAVEL.md) for those mechanics and their limitations.
