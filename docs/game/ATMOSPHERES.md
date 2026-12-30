# Planetary atmospheres

The Planetary Terrain Demo renders generated atmospheric profiles with a
bounded scattering approximation, depth-tested atmospheric shell, and
depth-aware haze on opaque terrain. Day/night and diagnostic atmosphere
overrides are render-only. An incomplete cloud rendering prototype is described
below; weather remains data-only.

## Generation and calibration

`createPlanetaryAtmosphereDescriptor(body)` in
[`planetaryAtmosphere.js`](../../src/game/planets/planetaryAtmosphere.js)
returns deterministic data without consuming the body's random stream. It
preserves generated body IDs, atmosphere seeds, orbital parameters, terrain
seeds, and save data. Atmospheres are not serialized. Airless profiles have no
physical or visual atmosphere.

The physical profile contains composition, pressure, temperature, density,
scale height, and a bounded thickness estimate. Density and scale height use
the ideal-gas law and an isothermal exponential approximation. Gas-giant
pressures and moon-atmosphere presence are generation estimates, not measured
surface conditions.

### Why the original sky was faint

The original shader treated dimensionless generated visual values as though
they were radiometric scattering coefficients. Its arbitrary coefficients
were combined with density normalized to Earth's sea-level density, but there
was no matching reference profile, optical-depth calibration, or exposure
reference. Low relative stellar flux and the generated profile tint further
reduced visible radiance. Increasing density alone would have made profiles
less physically meaningful and worsened dense-atmosphere compositing.

The renderer now uses Earth's sea-level density (1.225 kg/m³) as the density
reference and a fixed RGB Rayleigh spectral basis of `[0.046, 0.108, 0.265]`,
scaled by profile-specific Rayleigh factors. Mie, aerosol, and absorption
remain profile data, with their optical-depth contribution explicit in the
shader and diagnostic estimate. Atmospheric distances are normalized by the
physical body radius; scale height and thickness remain in metres in profile
data and are converted to body-relative units only for shell integration.

The **Earth-like** diagnostic profile uses 1 atm, 288 K, nitrogen/oxygen/argon,
and 28.97 g/mol mean molar mass. Its density follows the ideal-gas law
(approximately 1.225 kg/m³ at Earth gravity); its scale height is calculated
from the selected body's gravity. It is a useful reference, not a complete
Earth radiative-transfer model. The reference profile's Rayleigh values are
neutral multipliers; the renderer supplies the wavelength basis. Artistic
exposure and a spectrally shaped horizon contribution make the reference
legible at the game's display range without modifying generated density.

Generated visual coefficients remain deterministic, and the composition tint
is derived for rendering only. Diagnostic profiles are also temporary
render-only values: choosing one never mutates the selected body's generated
properties.

## Sky, daylight, and twilight

[`AtmosphereRenderer`](../../src/engine/rendering/atmosphereRenderer.js) is a
reusable Three.js component. It accepts a profile and world-space direction
towards the dominant star; it does not import game or demo code. It integrates
the exponential atmosphere along shell-intersection rays with 4, 8, or 12
samples, Rayleigh and anisotropic Mie phase functions, wavelength-dependent
extinction, absorption, and planetary shadowing. Airless profiles do not
allocate a shell.

The demo derives local up from the observer's body-relative radial position,
not global +Y. Local stellar elevation is the dot product of this up with the
actual dominant-star direction. The star direction follows the selected
body's rotation period and axial tilt. The time-of-day slider spans one body
rotation, and the shader transitions continuously through daylight, sunrise,
sunset, twilight, and night; the nighttime scattering term falls with stellar
elevation instead of keeping a uniformly lit sky.

The sky gradient is evaluated from the view ray and local radial up, so
horizon and zenith radiance vary continuously at different surface locations.
Longer near-horizon paths attenuate the direct stellar spectrum; an additional
bounded spectral weighting makes that extinction visible while preserving
profile-dependent colors. It does not impose a universal orange sunset.
Generated profiles and the diagnostic desert, volcanic, frozen, toxic, and
alien profiles therefore retain distinct spectral responses.

The demo composes the reusable `NavigableStarfield` with generated system
directions passed through a callback and deterministic decorative stars. It
centers the field on the render camera and places the points beyond the
selected body's atmosphere. Atmospheric alpha attenuates this background
starfield in bright skies; airless bodies have no shell and retain black skies
with visible stars. Separate fixed magenta points are test markers for
terrain-occlusion regressions and are hidden in the visual captures below.

## Terrain compositing and coordinates

The shell is transparent, depth-tested, and does not write depth. While the
streamed terrain is visible, the shell draws only the sky behind it, and the
air in front of the ground comes from the terrain haze. Both inside and outside
the atmosphere use this same path, so crossing the shell top does not change the
picture. Only when no hazed surface is visible (the distant planet mesh) does
the shell also overlay the planet's disk.

The renderer uses the same body-centered reference frame as the planetary
terrain demo. It transforms the camera and stellar direction into the
atmosphere parent's frame each update; rebasing and body-frame rotation do not
change the normalized observer location or stellar direction.

Terrain relief can be much taller than a scale height, and typical ground can
lie well above the body radius. The demo therefore measures rendered density
from the median terrain elevation
(`typicalTerrainElevation`, passed as `surfaceElevationMetres`); lower ground
uses surface density. This affects rendering only: terrain, saves and flight
physics still use the body radius.

Terrain haze integrates the same scattering function as the shell, limited to
the air between the camera and the fragment, and blends the same way. The
horizon twilight glow is additionally faded by that air amount so it does not
tint nearby ground.

This is not a full-resolution depth-texture compositing pass. A separate
transparent object inside the shell may need its own atmospheric ordering. A
low shell sample count can show limb artifacts. The
dominant-star model does not combine binary/trinary sources or calculate
eclipses. Generated physical data uses an isothermal atmosphere and should not
be read as a weather or flight-physics model.

## Demonstration controls

In **PLANETARY TERRAIN DEMO**, expand **ATMOSPHERE DIAGNOSTICS**:

- The enabled toggle turns scattering on/off.
- The time-of-day slider inspects a complete body rotation continuously.
- The optional stellar-elevation override sets an exact elevation from -90° to
  +90°, preserving the current stellar azimuth; disable it to return to the
  rotating dominant-star direction.
- The preset selector offers generated, Earth-like, desert, volcanic, frozen,
  toxic, alien, and airless render profiles.
- Density, shell thickness, Rayleigh, Mie, exposure, and haze controls are
  temporary diagnostic overrides.
- The scattering quality selector chooses 4, 8, or 12 integration samples.
- The stellar-angle control offsets the dominant-star direction for
  inspection; zero uses the generated direction.

Readouts include local stellar elevation, local time/phase, observer altitude,
local atmospheric density, vertical optical depth, effective shell thickness,
quality, FPS, and CPU time spent updating atmospheric state. CPU update time is
not GPU cost. Optical-depth density is an estimate based on the calibrated
reference and does not replace the shader's along-ray integration.

## Visual verification captures

The PNGs below are actual 1024x768 WebGL renders captured from the Electron
offscreen rendering fixture while it ran the real Planetary Terrain Demo.
They are **not** screenshots of the packaged Electron window. The fixture
captures diagnostic states with the UI overlay hidden and the magenta test
markers disabled; the generated and decorative starfield remains visible.

| Render state             | Capture                                                                |
| ------------------------ | ---------------------------------------------------------------------- |
| Earth-like daytime sky   | ![Earth-like daytime](../screenshots/atmosphere-earth-day.png)         |
| Sunrise                  | ![Sunrise](../screenshots/atmosphere-sunrise.png)                      |
| Sunset                   | ![Sunset](../screenshots/atmosphere-sunset.png)                        |
| Twilight                 | ![Twilight](../screenshots/atmosphere-twilight.png)                    |
| Night                    | ![Night](../screenshots/atmosphere-night.png)                          |
| Dense alien atmosphere   | ![Dense alien atmosphere](../screenshots/atmosphere-dense-alien.png)   |
| Thin atmosphere          | ![Thin atmosphere](../screenshots/atmosphere-thin.png)                 |
| Dusty desert atmosphere  | ![Dusty desert atmosphere](../screenshots/atmosphere-dusty-desert.png) |
| Airless moon             | ![Airless moon](../screenshots/atmosphere-airless-moon.png)            |
| Atmospheric terrain haze | ![Terrain haze](../screenshots/atmosphere-terrain-haze.png)            |
| Orbital view             | ![Orbital atmosphere](../screenshots/atmosphere-orbital-view.png)      |
| Approach at 1000 km      | ![Approach at 1000 km](../screenshots/atmosphere-approach-1000km.png)  |
| Approach at 100 km       | ![Approach at 100 km](../screenshots/atmosphere-approach-100km.png)    |
| Approach at 10 km        | ![Approach at 10 km](../screenshots/atmosphere-approach-10km.png)      |
| Approach at 1 km         | ![Approach at 1 km](../screenshots/atmosphere-approach-1km.png)        |

These captures show a blue daytime gradient, gradual low-sun color changes,
dark nighttime/airless skies, composition-dependent alien/desert colors, and
the atmosphere shell from orbit into the approach. Terrain and shell
continuity, full-cycle brightness steps, background extinction, and terrain
occlusion are also covered by the Electron/WebGL regression test. The
low-poly surface and restrained atmosphere remain visibly stylized rather than
photorealistic; the sunset gradient is intentionally subtle.

## Performance

The offscreen Electron/WebGL2 `orbital-approach` profile was measured for
approximately five seconds per run at the default eight samples:

| Atmosphere |  FPS | Renderer CPU average | GPU frame average | GPU median / p95 |
| ---------- | ---: | -------------------: | ----------------: | ---------------: |
| Disabled   | 54.4 |             1.235 ms |          2.773 ms | 2.754 / 4.074 ms |
| Enabled    | 58.6 |             1.073 ms |          2.805 ms | 2.754 / 3.958 ms |

The medians showed no measurable renderer CPU or GPU-frame increase in this
pair. Average renderer CPU time and FPS varied with terrain scheduling and
long-frame outliers (five frames over 33 ms disabled, one enabled); the
enabled run included one 133 ms outlier. Draw counts were 142 disabled and
148 enabled. These are whole-frame GPU timings, not isolated atmosphere-pass
timings, and do not establish a hardware-independent performance guarantee.

Repeat the pair in PowerShell with:

```powershell
$env:TERRAIN_ATMOSPHERE_DISABLED = '1'
npm run profile:planetary:approach -- --approach=orbital-approach
Remove-Item Env:\TERRAIN_ATMOSPHERE_DISABLED
npm run profile:planetary:approach -- --approach=orbital-approach
```

## Validation and remaining limitations

The automated checks cover deterministic profiles and preset isolation,
reference optical depth, local radial stellar elevation, day/night
continuity, extinction, shell alignment across floating-origin rebases,
resource disposal, rendered terrain/star occlusion, and scattering changes
through the full rotation. Run the full suite and project checks with:

```powershell
npm test
npm run lint
npm run package
git diff --check
```

The scattering is a lightweight artistic approximation rather than a
spectral radiative-transfer solution. Multiple stars, eclipses, weather, and
physically based atmospheric flight are out of scope. Separate
magenta background markers remain regression fixtures rather than part of the
generated starfield.

## Cloud layer prototype (incomplete)

The application terrain demo starts on Seraenis Major Dione, with clouds
enabled and the Earth-like atmospheric diagnostic preset selected. That preset
is a visual/physical reference override; it does not change the generated
planet's composition. The **CLOUD DIAGNOSTICS** section provides transient
coverage, density, altitude, thickness, wind and detail controls and presets.
The readout includes the seed, altitude range, camera position relative to
the layer, quality, fixed-step simulation time and CPU update time. The last
number is not GPU time.

The original prototype was disabled by default, and some generated cloud
layers were lower than the terrain. Additionally, its fine noise used a
large sine-hash input that produced nearly uniform surface views on the test
renderer. The revised shader uses bounded arithmetic hashing and keeps the
seed offset independent of fine-scale multiplication.

`createPlanetaryCloudDescriptor` uses the existing atmosphere's cloud
properties and derives `deriveSeed(cloudSeed, 'layer', 0)` for independent
layer characteristics. Airless profiles allocate no layer; zero coverage
remains possible. `PlanetaryCloudRenderer` samples a multiscale 3D noise field
in spherical body-relative directions. A full-screen shader intersects a
spherical layer at the generated radius and altitude and approximates opacity
using path length through its thickness. A shader rotation uses fixed-step
simulation time, and the body-relative observer and dominant stellar direction
follow the parent frame. The layer depth-tests at the approximate segment
midpoint, does not write depth, and is drawn before atmospheric scattering.
Its resources are released on body change. This is not a volumetric
raymarcher. Cloud shadows are deferred.

The generated cloud altitude is a height above the ground, not above the
base radius. Both GAME and the terrain inspection demo place the layer at the
larger of:

- the median terrain elevation (`typicalTerrainElevation`) plus the generated
  altitude, and
- the highest estimated peak (`highestTerrainElevation`) plus a clearance of
  1.5 km or 3% of the peak height, whichever is larger, plus half the layer
  thickness.

Both heights are deterministic functions of the terrain descriptor, cached
per descriptor and never saved. The peak is found by sampling 2,048 directions
and hill-climbing the best 24, so it is an estimate rather than a strict
bound; the clearance covers the difference. `terrainReliefBound` is not used
because it is many times taller than real terrain and often taller than the
whole atmosphere. The peak requirement takes precedence over the atmosphere
thickness, so a high-relief planet with thin air can have clouds above its
rendered atmosphere. Manual altitude controls in the demo can still intersect
terrain. The cloud shader converts its output to the display colour space,
as terrain and sky do. GAME uses the saved
solar-system simulation time for cloud wind and stellar illumination, so body
switches within the active system and save/load use that clock. Unloading and
later revisiting a system resets its simulation time. The demo retains its own
fixed-step cloud clock.

The prototype has important unresolved problems:

- One global layer must clear the tallest peak, so it can be tens of
  kilometres above the lowlands on high-relief planets.
- The new analytic layer has not yet been validated through all transitions.
  Midpoint depth is an approximation, particularly for foreground objects
  inside the layer. The inspected orbital and near-surface views still show
  flat, washed-out or overly dark regions rather than convincing clouds.
- The fixed-step clock survives body switches within the demo and pauses with
  the simulation, but is not persisted across demo disposal.
  Independent wind layers, planet rotation integration, quality-preset
  integration and full atmospheric extinction are not implemented.
- The required complete day/night, continuous approach, environment
  switching, foreground-occlusion and surface visual validation has not been
  completed. In particular, a rendered-pixel regression isolates the cloud
  shell from terrain and is not proof of correct terrain/cloud compositing.

The following Electron offscreen WebGL captures are from the revised renderer
with terrain and atmosphere enabled. The surface view uses an orbital camera
100 m above sampled terrain, **not** the walking controller. The screenshots
were inspected and do not establish visual acceptance. The packaged
application was also launched and the terrain demo opened, but desktop
capture was unavailable:

![Orbital cloud prototype](../screenshots/cloud-reference-orbit.png)

![Near-surface cloud prototype](../screenshots/cloud-reference-surface.png)

Two approximately five-second offscreen Electron/WebGL2 orbital approach
pairs used 70% coverage, density 1 and a four-times altitude diagnostic
override on the benchmark body. The GPU measurements are whole-frame
averages, not isolated cloud-pass timings:

| Pair | Clouds   |  FPS | Renderer CPU | GPU frame |
| ---- | -------- | ---: | -----------: | --------: |
| 1    | disabled | 50.4 |      3.96 ms |   2.55 ms |
| 1    | enabled  | 60.0 |      1.89 ms |   3.51 ms |
| 2    | disabled | 54.0 |      3.06 ms |   2.56 ms |
| 2    | enabled  | 46.8 |      3.02 ms |   3.45 ms |

These runs suggest roughly 0.9–1.0 ms extra average GPU frame time, but FPS and
CPU time varied substantially. One additional enabled run failed the existing
terrain LOD progress check; another attempt lost its Electron frame. A stable
60 FPS is therefore not established. These measurements do not cover surface
views. To repeat a pair:

```powershell
$env:TERRAIN_CLOUDS_DISABLED = '1'
npm run profile:planetary:approach -- --approach=orbital-approach
Remove-Item Env:\TERRAIN_CLOUDS_DISABLED
npm run profile:planetary:approach -- --approach=orbital-approach
```
