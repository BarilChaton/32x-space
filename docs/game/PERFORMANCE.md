# Planetary terrain performance

## Normal-approach diagnostics

The in-game slow-frame report now includes bounded main-thread work timings,
result-promise callbacks, allocation/upload byte counts, optional
long-animation-frame script attribution and explicit physics recovery status.
See [capture instructions and interpretation](./PLANETARY_EXPLORATION.md).
Mesh construction uses the transferred normal/colour arrays directly and avoids
a second copy of the converted position array. Authoritative double-precision
positions and original seam indices remain independent of mutable render
buffers. This removes redundant allocations without changing terrain quality,
collision readiness or replacement publication. It is not a measured fix for
the reported 318-954 ms callback gaps; no new approach benchmark has been run.

## Profiling method

Run `npm run profile:planetary` to launch the Planetary Terrain Demo in an
offscreen Electron window with the Vite renderer, real module workers, Three.js
and Rapier. The benchmark uses the fixed `terrain-demo` seed and generated
planet `Velayraum Major Aster` (radius `6,000,645.27 m`). It samples
stationary surface observation, walking, sprinting, rapid camera rotation,
orbital approach and repeated LOD transitions.

The harness records rendered-frame intervals, demo update and quadtree
selection durations, main-thread mesh construction, Rapier fixed-step time,
collision coverage updates, renderer CPU time, `bufferData` submission time,
WebGL2 timer-query GPU time, heap samples, worker activity, terrain/collider
counts, draw calls, triangles and estimated resident buffer memory. GPU timer
queries report GPU execution time when the extension is available;
`bufferData` timing is CPU submission time, not completion of the GPU transfer.
Heap and garbage-collection data are Chromium telemetry and can be
implementation-dependent. Zero reported GC events does not prove that no
collection occurred.

## Predictive streaming and frame pacing

The orbital observer now predicts a bounded position from its measured
velocity. The lookahead is 1.5 seconds by default, is limited by altitude and
local-detail distance, and cannot place the predicted observer below the
reference sphere. Selection
refreshes when the prediction changes, including when movement stops. The
selected cover remains complete and balanced; prediction does not change the
planet's physical scale. The scheduler can also prepare one additional
subdivision branch while its parent is still generating. Immediate
intermediate coverage and balance prerequisites retain priority.

Regional replacement planning now yields between candidates and resumes within
the existing selection time budget. Publication still waits for complete,
balanced geometry, stitching and collision handoff. The time budget is
cooperative: an individual planning operation can exceed it. Cache accounting
now avoids rescanning and sorting the entire cache on every retention. A
retained queued task can start and complete as cached geometry; previously it
could remain stuck in the queued state and block balance prerequisites.

### Isolated approach measurements

The following are new runs of the three isolated Electron profiles described
below, with the High preset and the same seed and body. Requested LOD is the
selected predictive cover under the current observer; active LOD and spacing
are measured from its actually visible mesh.

| Approach | Active LOD | Final requested / active | Final spacing | Stop to LOD 19 | Tasks/s | Frame median / p95 / p99 / max | Frames > 33 ms |
| -------- | ---------- | -----------------------: | ------------: | -------------: | ------: | -----------------------------: | -------------: |
| Slow     | 4 -> 9     |                   10 / 9 |     1,449.5 m |         3.96 s |    36.6 |  16.7 / 16.8 / 16.8 / 116.6 ms |        2 / 710 |
| Moderate | 4 -> 7     |                    9 / 7 |     5,802.4 m |         4.13 s |    79.0 |   16.7 / 16.7 / 16.8 / 66.6 ms |        1 / 298 |
| Rapid    | 4 -> 7     |                    9 / 7 |     5,802.4 m |         4.43 s |    84.4 |  16.7 / 16.7 / 16.8 / 133.4 ms |        2 / 227 |

Generation throughput is completed tasks divided by the movement interval,
including intermediate and other terrain tasks, not just observer-tile work.
All three runs reported zero cancellations during movement. Sampling is every
250 ms; these representative intervals show actual sampled altitude, not
interpolated positions. The final row of each profile is at 2 m altitude.

| Approach |   Altitude | Requested / active LOD | Actual spacing | Spacing / altitude |
| -------- | ---------: | ---------------------: | -------------: | -----------------: |
| Slow     | 5,025.6 km |                  4 / 4 |     46,796.8 m |             0.0093 |
| Slow     |   937.2 km |                  7 / 7 |      5,802.4 m |             0.0062 |
| Slow     |        2 m |                 10 / 9 |      1,449.5 m |              724.8 |
| Moderate | 4,812.8 km |                  5 / 5 |     23,139.7 m |             0.0048 |
| Moderate | 1,222.2 km |                  7 / 7 |      5,802.4 m |             0.0047 |
| Moderate |        2 m |                  9 / 7 |      5,802.4 m |            2,901.2 |
| Rapid    | 5,091.0 km |                  5 / 4 |     46,796.8 m |             0.0092 |
| Rapid    | 1,169.0 km |                  7 / 6 |     11,583.8 m |             0.0099 |
| Rapid    |        2 m |                  9 / 7 |      5,802.4 m |            2,901.2 |

The earlier results below reached LOD 7, 6 and 5 respectively while moving;
these runs reached 9, 7 and 7. A new same-machine pre-change slow run had
median/p95/p99/max frame intervals of 16.7/33.2/33.4/33.4 ms, and a moderate
run measured 16.7/16.8/33.4/33.4 ms. Those short baselines had lower maximum
intervals than the new runs, so they do **not** establish fewer worst-case
spikes. The previous benchmark did not count long intervals, preventing a
reliable before/after spike-frequency comparison.

Before the change, slow and moderate regional planning calls peaked at 30.8
and 35.1 ms. The new incremental planning slices peaked at 6.9, 7.4 and 7.0 ms
in the three profiles; the measurements are per slice rather than per complete
plan. The slow profile's mesh creation and individual disposal calls peaked at
0.5 ms, worker-result processing and individual upload submissions at 0.1 ms,
and measured GPU execution at 4.7 ms. The large remaining frame gaps were not
explained by an overlapping measured operation of comparable duration. These
instrumented calls do not cover all browser, operating-system, compositor or
GC work, so their cause remains unconfirmed. The runs do not establish
uniformly smooth frame pacing.

Peak estimated terrain-resident memory during the slow, moderate and rapid
approaches was 36.8, 35.7 and 34.7 MiB, respectively, below the High preset's
96 MiB budget. At their end 1,086, 1,070 and 1,102 chunk records were tracked;
these include cached and in-flight records, not just active geometry. This is
not a bound on total JavaScript heap or pending worker-result buffers.

### Surface and extended validation

The full benchmark also completed 30 seconds each of walking and sprinting:
119.5 m and 179.0 m, crossing six and eight terrain tiles. All 3,404 sampled
frames retained terrain and collision support, as did two repeated surface
spawns. Estimated terrain memory during the extended walk started and peaked
at 38.2 MiB and ended at 36.5 MiB; sprinting peaked at 37.1 MiB. This finite
test and the bounded cache do not establish multi-minute heap stability.

Surface frame tails remain a limitation: extended walking measured
16.7/16.8/100.0 ms median/p95/p99, with 21 frames over 50 ms; sprinting
measured 16.7/16.8/33.3 ms, with 17 over 50 ms. The maximum in each was about
133 ms. Across the full profile, physics peaked at 6.1 ms, GPU timing at
8.3 ms and an individual quadtree scheduling call at 31.1 ms. No GC events
were reported, which does not rule out GC. Further profiling on representative
hardware is needed before attributing or resolving the remaining stalls.

## Continuous approach task lifecycle and publication

The generation identity is independent of observer position and refinement
plan revisions. It includes the planet/generator versions, seed, radius,
profile, baseline mode, chunk address, resolution and skirt depth. Replacing a
selection retains non-visible chunks in the bounded cache; queued work is
reprioritized, and a result remains usable while its identity is unchanged.
Only identity changes, explicit body disposal, or bounded cache/memory eviction
make that generation obsolete.

The publication bottleneck was more specific than the old whole-target barrier:
regional publication already allowed local replacement, but it rebuilt and
revalidated the entire visible cover for each replacement operation on every
render frame. Balance validation sampled every edge of every current leaf and
searched from the planet's maximum LOD, multiplying the work as the cover grew.
This synchronous validation dominated approach frame-time outliers and delayed
regional publication even when replacement children were already generated.
The benchmark also called `selectBody()` between speed profiles on the same
planet, disposing the manager and cancelling otherwise-useful tasks; that test
reset did not model observer movement and corrupted its own cancellation
measurements.

Publication now validates only the changed replacement leaves against the
unchanged balanced cover, and balance-neighbor lookup starts at the changed
leaf's LOD. Regional-cover planning is marked dirty by target, visible-cover or
usable-geometry changes and is coalesced to at most one plan every 100 ms.
Stitching and collision handoff remain incremental; old parent geometry stays
visible until all replacement children and required neighboring seams are
ready. A 2:1 balance prerequisite blocks only the affected regional split, not
unrelated regions. Local publication does not wait for a planet-wide target
settle.

Run the isolated, real-worker approach profiles with:

```powershell
npm run profile:planetary:approach -- --approach=orbital-approach-slow
npm run profile:planetary:approach -- --approach=orbital-approach
npm run profile:planetary:approach -- --approach=orbital-approach-rapid
```

Each run uses the fixed `terrain-demo` seed, starts from a clean Electron
renderer, records the actually visible mesh under the observer and its physical
vertex spacing while movement continues, then waits for the observer tile to
reach its requested LOD after stopping. Results from the High preset:

| Profile  | Continuous move | Visible LOD |         Vertex spacing | Mean FPS | Frame p95 / max | Stop-to-LOD-19 |
| -------- | --------------: | ----------: | ---------------------: | -------: | --------------: | -------------: |
| Slow     |          12.0 s |      4 -> 7 |  46,796.8 -> 5,802.4 m |     56.5 |  33.3 / 83.4 ms |          5.5 s |
| Moderate |           5.0 s |      4 -> 6 | 46,796.8 -> 11,583.8 m |     55.2 | 16.8 / 100.0 ms |          6.2 s |
| Rapid    |           4.0 s |      4 -> 5 | 46,796.8 -> 23,139.7 m |     55.3 | 16.8 / 116.6 ms |          6.4 s |

All three runs increased rendered LOD during uninterrupted movement, reported
zero cancelled tasks during the approach, and reached observer-tile LOD 19
after stopping. Each run still had 86-105 unrelated generation tasks pending
when the observer tile completed; local refinement does not wait for them.
Frame medians were 16.7 ms. Occasional 83-117 ms maximum frames remain visible
in telemetry and require further profiling; these results establish progressive
rendered detail and local completion, not uniformly smooth frame-time tails or
whole-planet quiescence.

The full `npm run profile:planetary` benchmark also passed after selecting the
moderate approach as its in-process profile. Extended walking and sprinting
covered 119.6 m and 179.0 m, crossed 6 and 8 terrain tiles, and recorded 3,468
combined surface samples with zero uncovered or unsupported frames. Their
average frame rates were 58.3 and 57.2 FPS respectively.

Regression coverage includes task retention, identity invalidation, regional
balanced replacement, complete surface coverage and resumable traversal. The
full benchmark also includes surface walking/sprinting and repeated spawn
scenarios and can take longer than the isolated approach profiles.

## Bottlenecks and changes

The initial Electron run reproduced the surface-exploration slowdown: stationary
observation was about `6.8 FPS`; walking and sprinting were about `2.8 FPS`,
with frame-time p95 around `433 ms` and quadtree selection around `300 ms`.
The original pool allocated 19 workers. These timings identified synchronous
terrain selection and fixed-step coupling as the main surface bottlenecks,
rather than GPU rendering or physics.

The implementation now:

- Runs terrain scheduling as a rendered-frame ECS update and keeps collision
  coverage in fixed updates.
- Uses movement/camera thresholds and a lower selection cadence, a priority
  heap, and cached node measurements to avoid unnecessary quadtree work.
- Limits the default generation pool to three workers on the benchmark machine,
  reserving CPU capacity for rendering and simulation; pool size can be changed
  at runtime.
- Retains supporting collision terrain during nearby visual LOD changes,
  predicts coverage in the movement direction, and validates replacement
  support before publishing it.
- Applies per-frame chunk-build and seam-stitch budgets while leaving the
  previous visible cover in place until replacement geometry is ready.
- Adds Low, Medium, High, Ultra and Custom terrain settings, plus a toggleable
  diagnostics overlay with a rolling frame-time graph.

## Comparable Electron results

The post-change run used the same seed, planet, scenarios and default High
settings. The High preset uses a 1,024 active-chunk ceiling and a 512-task
generation/target-cover limit so the old cover and replacement can overlap
without exceeding the active budget. Measurements are from the offscreen
Electron/WebGL2 benchmark and are machine- and driver-dependent.

| Scenario              | Average FPS | Median frame | p95 frame | p99 frame | Maximum frame |
| --------------------- | ----------: | -----------: | --------: | --------: | ------------: |
| Stationary surface    |        58.4 |      16.7 ms |   16.8 ms |   33.3 ms |       66.7 ms |
| Walking               |        59.4 |      16.7 ms |   16.8 ms |   16.8 ms |       50.1 ms |
| Sprinting             |        60.0 |      16.7 ms |   16.8 ms |   16.8 ms |       16.8 ms |
| Rapid camera rotation |        60.0 |      16.7 ms |   16.7 ms |   16.8 ms |       16.8 ms |
| Orbital approach      |        58.2 |      16.7 ms |   16.8 ms |   16.8 ms |      116.7 ms |
| LOD transitions       |        58.7 |      16.7 ms |   16.8 ms |   16.8 ms |       83.3 ms |
| Combined sample       |        59.3 |      16.7 ms |   16.8 ms |   16.8 ms |      116.7 ms |

Across the combined sample, quadtree selection averaged `1.47 ms` (p95
`12.9 ms`, p99 `19.8 ms`, maximum `59.1 ms`). Main-thread mesh construction
averaged `0.052 ms` and peaked at `1.1 ms`. Rapier fixed updates averaged
`0.104 ms` (p95 `0.2 ms`); collision-coverage updates averaged `0.009 ms`.
WebGL2 GPU time averaged `0.84 ms` (p95 `1.33 ms`, maximum `19.13 ms`).
Terrain buffer upload submission averaged `0.0023 ms` per call. Terrain
generation averaged about `15.9 ms` per completed worker task.

The short surface scenarios retained collision coverage and a grounded player,
with 100 active colliders. Walking and sprinting covered about `34.6 m` in
total.

The same run then performed 30-second walking and sprinting stress segments and
two repeated orbital-to-surface spawn cycles. Extended walking covered `119.4
m` and crossed six terrain tiles; sprinting covered `179.1 m` and crossed
another eight. Across 3,567 surface samples, there were zero unsupported or
uncovered frames. Terrain memory during the extended walk was `25.8 MB` at
start/peak and `18.7 MB` at end; during sprinting it ranged from `18.7 MB` to
`20.5 MB` and ended at `18.6 MB`. Both repeated spawns remained grounded and
covered in all sampled frames. The JavaScript heap peaked at about `96.3 MB`
and ended the extended sprint at `62.5 MB`; no GC events were reported.

The pool used three workers. The worker queue peaked at 87 tasks during orbital
approach. That scenario reached 764 active chunks and 898 tracked chunks, with
about `28.0 MB` of resident terrain data. Active chunks stayed below the
configured 1,024 limit; the target cover itself remains bounded by the 512-task
limit while the old cover and replacement overlap during safe handoff.

Compared with the initial run, surface observation improved from about `6.8` to
`58 FPS`, and walking/sprinting from about `2.8` to `59 FPS`. This is a
substantial improvement in sustained surface frame pacing, while the
remaining outliers below still need attention.

## Remaining limitations

- The latest orbital and surface runs still contain frame intervals up to
  `133.4 ms`, and the extended walk's p99 was `100 ms`. The source of those
  intervals is not established by the available instrumentation.
- The active-chunk ceiling reserves capacity for the old visible cover,
  fallback roots and the replacement; the generation queue separately limits
  each target cover. This trades the original 512 active-chunk ceiling for a
  1,024 ceiling at High to preserve the same 512 target-cover budget without
  dropping the previous cover.
- The extended automated traversal lasted 30 seconds per walking/sprinting
  segment and crossed multiple terrain tiles with no support/coverage failures.
  It demonstrates stable terrain-resident memory over this run, but does not
  establish multi-minute stability across different hardware or quality
  presets.
- Surface spawning was repeated twice successfully. The benchmark checks
  collision support and tile transitions, but it does not replace manual visual
  inspection on a range of GPUs and display resolutions.
- Renderer GPU timing, upload timings and memory estimates are telemetry rather
  than hardware-independent guarantees; Three.js buffer sizes are estimates,
  and a zero GC count is inconclusive.
