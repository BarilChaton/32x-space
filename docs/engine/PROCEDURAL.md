# Procedural generation

This dependency-free ES module library has no renderer, Electron, or ECS dependencies.
Import its public API from `index.js`. Identical seeds, calls, and arguments produce
identical results; changing the algorithm will change generated worlds. Seeds are
finite numbers or strings, distinguished by type (including numeric `-0`).
`hashSeed(seed)` returns a stable unsigned 32-bit FNV-1a hash over typed UTF-16
little-endian bytes. `deriveSeed(parent, ...path)` hashes a parent and one or more
typed path segments without using or modifying random generator state. Derive
each level from its parent, for example:

```js
import {
  deriveSeed,
  SeededRandom,
  createNoise,
  fractalNoise,
} from './index.js';

const system = deriveSeed('universe seed', 'system', 17);
const planet = deriveSeed(system, 'planet', 3);
const biome = deriveSeed(planet, 'biome', 0);
const random = new SeededRandom(biome);
const height = fractalNoise(createNoise(biome).gradient2D, [1.5, -0.3]);
```

Hashes are 32-bit and collisions are possible; they are not cryptographic or
unique identifiers. Persist the original universe seed and stable path identifiers.

## Random sampling

`new SeededRandom(seed)` uses xoshiro128** with a splitmix32-style state
initializer. `nextUint32()` returns an unsigned 32-bit integer. `float(min=0,
max=1)` samples `[min,max)` (equal endpoints return that endpoint);
`integer(min,max)` samples both endpoints using rejection sampling, with at most
2^32 possible values. `boolean(probability=0.5)`, `pick(array)`,
`weighted([{value, weight}, ...])`, and `shuffle(array)` sample choices; shuffle
returns a copy, and weights must be nonnegative with a finite positive sum.
`normal(mean=0, standardDeviation=1)` uses Box-Muller.
`sphereSurface(radius=1)` and `sphereVolume(radius=1)` return `[x,y,z]`
uniformly over surface area and volume respectively.

## Noise

`createNoise(seed)` returns `value2D(x,y)`, `value3D(x,y,z)`,
`gradient2D(x,y)`, and `gradient3D(x,y,z)`. Values are in `[-1,1]`, use
quintic interpolation, and accept finite coordinates in `[-2^31, 2^31-1)`.
Gradient noise is zero at lattice points.

`fractalNoise(noise, point, options)`, `turbulence(noise, point, options)`, and
`ridgedNoise(noise, point, options)` sum signed, absolute, or squared inverted
absolute octaves. The point is a two- or three-element array matching the noise
function. Options default to `{octaves: 5, frequency: 1, amplitude: 1,
persistence: 0.5, lacunarity: 2}`. Octaves are 1-32, frequency and lacunarity
are positive, amplitude is nonnegative, and persistence is in `[0,1]`. Results
are not normalized: for input noise in `[-1,1]`, their absolute bound is the
sum of octave amplitudes. Scaled coordinates must remain in the noise domain.
`domainWarp(noise, point, {strength=1, frequency=1})` displaces coordinates
using offset noise samples and returns the noise value at the warped point.

## Math

`clamp(value,min,max)`, `lerp(a,b,t)`, `inverseLerp(a,b,value)`,
`remap(value,inMin,inMax,outMin,outMax)`, `smoothstep(edge0,edge1,value)`, and
`smootherstep(edge0,edge1,value)` accept finite numbers. Interpolation and
remapping extrapolate; smooth steps clamp. Inverse interpolation rejects equal
endpoints. Invalid arguments throw rather than silently producing fallback data.

Open **PROCEDURAL DEMO** in the application and enter a seed to regenerate its
point distribution, grayscale noise, fractal heightmap and noise-mapped sphere.
Closing it returns to the currently selected flight or ECS cube demo.
