import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ParticleScentField } from '../src/world/scent.ts';

const origin = { x: .001, y: .002, z: -.003 };
const palette = new Map([['food', { r: .1, g: .2, b: .3 }], ['alarm', { r: .8, g: .7, b: .6 }]]);

test('reusable render buffers match every actual parcel after transport and capacity coalescing', () => {
  const field = new ParticleScentField({ seed: 19, maxParticles: 64 });
  field.deposit('food', origin, .2, 60);
  field.deposit('alarm', { ...origin, x: -.001 }, .3, 20);
  field.step(.02, { x: .001, y: 0, z: 0 });
  const before = field.particles(), mass = field.stats().activeMass;
  const positions = new Float32Array(field.maxParticles * 3), colors = new Float32Array(field.maxParticles * 3);
  const count = field.writeParticleBuffers(positions, colors, palette);
  assert.equal(count, before.length); assert.equal(count, 64);
  for (let i = 0; i < count; i++) {
    const parcel = before[i]!, color = palette.get(parcel.chemical)!;
    assert.deepEqual([...positions.slice(i * 3, i * 3 + 3)], [parcel.position.x, parcel.position.y, parcel.position.z].map(Math.fround));
    assert.deepEqual([...colors.slice(i * 3, i * 3 + 3)], [color.r, color.g, color.b].map(Math.fround));
  }
  assert.deepEqual(field.particles(), before); assert.equal(field.stats().activeMass, mass);
  positions.fill(99); colors.fill(99); assert.deepEqual(field.particles(), before);
});

test('render buffer capacity and palette reject before changing output', () => {
  const field = new ParticleScentField(); field.deposit('food', origin, 1, 2);
  const positions = new Float32Array(6).fill(42), colors = new Float32Array(6).fill(43);
  assert.throws(() => field.writeParticleBuffers(positions.subarray(0, 3), colors, palette), /must fit/);
  assert.throws(() => field.writeParticleBuffers(positions, colors.subarray(0, 3), palette), /must fit/);
  assert.throws(() => field.writeParticleBuffers(positions, colors, new Map()), /Missing render color/);
  assert.deepEqual([...positions], Array(6).fill(42)); assert.deepEqual([...colors], Array(6).fill(43));
});

test('render revisions track parcel, source and chemical mutations independently', () => {
  const field = new ParticleScentField();
  const initialParticles = field.particleVersion, initialSources = field.sourceVersion, initialChemicals = field.chemicalVersion;
  field.deposit('food', origin, 0); assert.equal(field.particleVersion, initialParticles);
  field.deposit('food', origin, 1); assert.ok(field.particleVersion > initialParticles);
  const deposited = field.particleVersion;
  field.step(.001, { x: 0, y: 0, z: 0 }); assert.equal(field.particleVersion, deposited);
  field.step(.02, { x: 0, y: 0, z: 0 }); assert.ok(field.particleVersion > deposited);
  assert.equal(field.sourceVersion, initialSources); assert.equal(field.chemicalVersion, initialChemicals);
  field.emit({ id: 'source', chemical: 'food', position: origin, emissionPerSecond: 1 });
  assert.ok(field.sourceVersion > initialSources);
  const emitted = field.sourceVersion, sources = field.sources();
  (sources[0]!.position as { x: number }).x = 99; assert.equal(field.sources()[0]!.position.x, origin.x);
  field.removeSource('unknown'); assert.equal(field.sourceVersion, emitted);
  field.removeSource('source'); assert.ok(field.sourceVersion > emitted); assert.deepEqual(field.sources(), []);
  field.registerChemical({ ...field.chemicals()[0]!, color: 0xff0000 });
  assert.ok(field.chemicalVersion > initialChemicals);
});
