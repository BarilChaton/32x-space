import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SeededRandom,
  hashSeed,
  deriveSeed,
  createNoise,
  fractalNoise,
  ridgedNoise,
  turbulence,
  domainWarp,
  clamp,
  lerp,
  inverseLerp,
  remap,
  smoothstep,
  smootherstep,
} from '../src/engine/procedural/index.js';

test('typed seeds and hierarchical paths are stable and independent of random consumption', () => {
  assert.equal(hashSeed('alpha'), 3859467989);
  assert.equal(deriveSeed('universe', 'system', 4), 1311910985);
  assert.notEqual(hashSeed('1'), hashSeed(1));
  assert.notEqual(hashSeed(0), hashSeed(-0));
  assert.notEqual(deriveSeed('a|s1:b', 'c'), deriveSeed('a', 'b|s1:c'));
  const system = deriveSeed('universe', 'system', 4);
  const planet = deriveSeed(system, 'planet', 2);
  const random = new SeededRandom(system);
  for (let i = 0; i < 100; i++) random.nextUint32();
  assert.equal(
    planet,
    deriveSeed(deriveSeed('universe', 'system', 4), 'planet', 2),
  );
  assert.notEqual(planet, deriveSeed(system, 'planet', 3));
  assert.throws(() => hashSeed(Infinity), TypeError);
  assert.throws(() => deriveSeed('parent'), RangeError);
});

test('random sequences are reproducible and streams remain independent', () => {
  const a = new SeededRandom('seed');
  const b = new SeededRandom('seed');
  const other = new SeededRandom('other');
  const first = Array.from({ length: 64 }, () => a.nextUint32());
  assert.deepEqual(
    first.slice(0, 5),
    [340913593, 2096093229, 4264536782, 2194029512, 4221552025],
  );
  assert.deepEqual(
    first,
    Array.from({ length: 64 }, () => b.nextUint32()),
  );
  assert.notDeepEqual(
    first,
    Array.from({ length: 64 }, () => other.nextUint32()),
  );
  const reference = new SeededRandom('reference');
  reference.state.set([1, 2, 3, 4]);
  assert.deepEqual(
    Array.from({ length: 6 }, () => reference.nextUint32()),
    [11520, 0, 5927040, 70819200, 2031721883, 1637235492],
  );
});

test('random utilities honor bounds, selection, and input validation', () => {
  const random = new SeededRandom('utilities');
  const input = [1, 2, 3, 4, 5];
  const shuffled = random.shuffle(input);
  assert.deepEqual(input, [1, 2, 3, 4, 5]);
  assert.deepEqual([...shuffled].sort(), input);
  assert.equal(random.boolean(0), false);
  assert.equal(random.boolean(1), true);
  assert.equal(
    random.weighted([
      { value: 'no', weight: 0 },
      { value: 'yes', weight: 1 },
    ]),
    'yes',
  );
  assert.equal(random.normal(4, 0), 4);
  for (let i = 0; i < 2000; i++) {
    const value = random.float(-4, 8);
    assert.ok(value >= -4 && value < 8);
    assert.ok(random.integer(-2, 3) >= -2);
    assert.ok(random.integer(-2, 3) <= 3);
    assert.ok(input.includes(random.pick(input)));
    assert.ok(random.float(1, 1 + Number.EPSILON) < 1 + Number.EPSILON);
  }
  for (const action of [
    () => random.float(2, 1),
    () => random.integer(0.5, 2),
    () => random.integer(0, 0x100000000),
    () => random.boolean(1.1),
    () => random.pick([]),
    () => random.weighted([{ weight: -1 }]),
    () => random.weighted([{ weight: 0 }]),
    () => random.shuffle('abc'),
    () => random.normal(0, -1),
    () => random.sphereSurface(-1),
    () => random.sphereVolume(Infinity),
  ])
    assert.throws(action);
});

test('normal and sphere sampling follow their expected distributions', () => {
  const random = new SeededRandom('statistics');
  let normalSum = 0;
  let normalSquares = 0;
  let zSum = 0;
  let volumeRadiusCubed = 0;
  const count = 12000;
  for (let i = 0; i < count; i++) {
    const n = random.normal();
    normalSum += n;
    normalSquares += n * n;
    const surface = random.sphereSurface(3);
    assert.ok(Math.abs(Math.hypot(...surface) - 3) < 1e-12);
    zSum += surface[2] / 3;
    const inside = random.sphereVolume(2);
    const radius = Math.hypot(...inside) / 2;
    assert.ok(radius <= 1 + 1e-12);
    volumeRadiusCubed += radius ** 3;
  }
  assert.ok(Math.abs(normalSum / count) < 0.04);
  assert.ok(Math.abs(normalSquares / count - 1) < 0.06);
  assert.ok(Math.abs(zSum / count) < 0.04);
  assert.ok(Math.abs(volumeRadiusCubed / count - 0.5) < 0.02);
});

test('value and gradient noise are seeded, bounded and continuous across lattice boundaries', () => {
  const a = createNoise('noise');
  const b = createNoise('noise');
  const c = createNoise('other');
  for (const name of ['value2D', 'value3D', 'gradient2D', 'gradient3D']) {
    const is3D = name.endsWith('3D');
    let differs = false;
    for (let i = 0; i < 100; i++) {
      const point = [
        i * 0.123 - 5,
        i * 0.321 - 8,
        ...(is3D ? [i * 0.217 - 7] : []),
      ];
      const value = a[name](...point);
      assert.equal(value, b[name](...point));
      differs ||= value !== c[name](...point);
      assert.ok(value >= -1 && value <= 1);
    }
    assert.ok(differs);
    const left = is3D ? [1 - 1e-6, -0.37, 0.49] : [1 - 1e-6, -0.37];
    const right = [...left];
    right[0] = 1 + 1e-6;
    assert.ok(Math.abs(a[name](...left) - a[name](...right)) < 0.00001);
    assert.throws(() => a[name](NaN, 0, 0), RangeError);
  }
});

test('noise modifiers are deterministic, configured, bounded and reject invalid parameters', () => {
  const noise = createNoise(42);
  for (const fn of [
    noise.value2D,
    noise.gradient2D,
    noise.value3D,
    noise.gradient3D,
  ]) {
    const point =
      fn === noise.value2D || fn === noise.gradient2D
        ? [0.31, -0.72]
        : [0.31, -0.72, 0.18];
    const options = {
      octaves: 4,
      frequency: 2,
      amplitude: 0.8,
      persistence: 0.5,
      lacunarity: 2,
    };
    const bound = 0.8 * (1 + 0.5 + 0.25 + 0.125);
    for (const modifier of [fractalNoise, turbulence, ridgedNoise]) {
      const result = modifier(fn, point, options);
      assert.equal(result, modifier(fn, point, options));
      assert.ok(Math.abs(result) <= bound);
    }
    assert.equal(domainWarp(fn, point, { strength: 0 }), fn(...point));
    assert.equal(domainWarp(fn, point), domainWarp(fn, point));
    assert.equal(fractalNoise(fn, point, { octaves: 1 }), fn(...point));
  }
  for (const action of [
    () => fractalNoise(noise.value2D, [0, 0], { octaves: 0 }),
    () => fractalNoise(noise.value2D, [0, 0], { frequency: 0 }),
    () => fractalNoise(noise.value2D, [0, 0], { persistence: 2 }),
    () => fractalNoise(noise.value2D, [0, 0], { amplitude: -1 }),
    () => fractalNoise(noise.value2D, [0, 0], { lacunarity: Infinity }),
    () => domainWarp(noise.value2D, [0, 0], { frequency: -1 }),
    () => domainWarp(() => NaN, [0, 0]),
    () => noise.value2D(2147483647, 0),
  ])
    assert.throws(action);
});

test('math utilities interpolate, clamp and validate degenerate intervals', () => {
  assert.equal(clamp(5, 0, 3), 3);
  assert.equal(lerp(2, 6, 0.25), 3);
  assert.equal(inverseLerp(2, 6, 3), 0.25);
  assert.equal(remap(3, 2, 6, 0, 100), 25);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  assert.equal(smootherstep(0, 1, 0.5), 0.5);
  assert.equal(smoothstep(0, 1, -2), 0);
  assert.equal(smootherstep(0, 1, 3), 1);
  assert.throws(() => inverseLerp(1, 1, 1), RangeError);
  assert.throws(() => clamp(0, 2, 1), RangeError);
  assert.throws(() => lerp(NaN, 1, 0), TypeError);
});
