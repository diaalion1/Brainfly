import test from 'node:test';
import assert from 'node:assert/strict';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxGraph, SANDBOX_RANGES, SANDBOX_OLFACTORY_POOLS, SANDBOX_MECHANOSENSORY_POOLS, SANDBOX_CONDITIONING } from '../src/brain/sandbox.ts';
import { buildSandboxReceptorProfile, encodeSensoryFrame, deliverSensoryFrame } from '../src/mapping/sensory.ts';
import type { ReceptorProfile } from '../src/mapping/sensory.ts';
import type { ConnectomeGraph } from '../src/brain/graph.ts';

function reachable(graph: ConnectomeGraph, seeds: readonly number[]): Set<number> {
  const visited = new Set(seeds), queue = [...seeds];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const source = queue[cursor];
    // Match the active solver's nonzero fast weights. Modulatory/unknown
    // transmitter edges remain represented but have zero fast propagation.
    if (graph.transmitter[source] < 1 || graph.transmitter[source] > 3) continue;
    for (let edge = graph.rowOffsets[source]; edge < graph.rowOffsets[source + 1]; edge++) {
      const target = graph.targets[edge]; if (!visited.has(target)) { visited.add(target); queue.push(target); }
    }
  }
  return visited;
}

test('synthetic bilateral graph preserves all populations, deterministic seeded structure and the disclosed neural path', () => {
  const graph = buildSandboxGraph(20261021), same = buildSandboxGraph(20261021), other = buildSandboxGraph(20261022);
  assert.equal(graph.header.neuronCount, 4096); assert.match(graph.header.release, /bilateral-olfactory-v2/);
  assert.deepEqual(graph.targets, same.targets); assert.deepEqual(graph.synapseCounts, same.synapseCounts);
  assert.notDeepEqual(graph.synapseCounts, other.synapseCounts);
  const indices = new Set<number>();
  for (const [start, end] of Object.values(SANDBOX_RANGES)) for (let index = start; index < end; index++) { assert.ok(!indices.has(index)); indices.add(index); }
  assert.equal(indices.size, 4096); assert.equal(graph.roles.filter(role => role === 1).length, 210); assert.equal(graph.roles.filter(role => role === 3).length, 48);
  assert.ok(graph.roles.slice(0, 192).every(role => role === 1), 'all original environmental receptors retained');
  assert.ok(graph.roles.slice(3696, 3712).every(role => role === 1), 'sixteen dedicated reproductive/interoceptive receptors inside the same 4096-cell graph');
  const left = reachable(graph, Array.from({ length: 32 }, (_, index) => index)), right = reachable(graph, Array.from({ length: 32 }, (_, index) => index + 32));
  for (const [, [start, midpoint, end]] of Object.entries(SANDBOX_OLFACTORY_POOLS)) {
    assert.ok(Array.from(left).some(index => index >= start && index < midpoint));
    assert.ok(Array.from(right).some(index => index >= midpoint && index < end));
  }
  // Structural reachability includes the new weak odor->feeding association
  // motif; naive dynamic tests below still require zero proboscis firing.
  // No extra locomotion, lateral, lift, wing or reproductive target is allowed.
  const feedingMotors = Array.from({ length: 6 }, (_, index) => SANDBOX_CONDITIONING.motor[0] + index);
  assert.deepEqual([...left].filter(index => graph.roles[index] === 3).sort((a, b) => a - b), [4048, 4060, ...feedingMotors]);
  assert.deepEqual([...right].filter(index => graph.roles[index] === 3).sort((a, b) => a - b), [4048, 4063, ...feedingMotors]);
  for (let receptor = 0; receptor < 64; receptor++) for (let edge = graph.rowOffsets[receptor]; edge < graph.rowOffsets[receptor + 1]; edge++) {
    const target = graph.targets[edge];
    if ((receptor === 31 || receptor === 63) && target >= SANDBOX_CONDITIONING.odorCue[0] && target < SANDBOX_CONDITIONING.odorCue[1]) {
      assert.equal(graph.synapseCounts[edge], 1920, 'only the two disclosed cue ORNs can project to separate odor relays');
    } else assert.ok(target >= 192 && target < 256, 'all original olfactory steering inputs retain the PN/MB/navigation/descending layers');
  }
  const mechanical = reachable(graph, Array.from({ length: 8 }, (_, index) => index + 144));
  assert.ok([...mechanical].some(index => index >= 3600 && index < 3616)); assert.ok([...mechanical].some(index => index >= 3984 && index < 4000));
  assert.ok([...mechanical].every(index => graph.roles[index] !== 3), 'unsupported contact effector mapping remains explicit, not random flight');
});

test('paired synthetic receptor gains preserve sided inputs/current bounds and reject invalid gain metadata', () => {
  const profile = buildSandboxReceptorProfile(), receptors = profile.features.foodOdor;
  for (let index = 0; index < 32; index++) {
    assert.equal(receptors[index].side, 'left'); assert.equal(receptors[index + 32].side, 'right');
    assert.equal(receptors[index].currentGain, .5 + index / 62); assert.equal(receptors[index].currentGain, receptors[index + 32].currentGain);
  }
  for (const name of ['visual', 'gustatory', 'auditory', 'hygro'] as const) assert.ok(profile.populations[name].every(receptor => receptor.side === 'unknown' && receptor.currentGain === 1));
  const stimulus = encodeSensoryFrame(profile, { tick: 0, levels: { olfactory: { left: 1, right: .5 } } }, { maxCurrentNA: 100 });
  assert.equal(stimulus.currents.length, 64); assert.ok(stimulus.currents.every(current => current.currentNA > 0 && current.currentNA <= 100));
  for (let index = 0; index < 32; index++) assert.equal(stimulus.currents[index].currentNA, stimulus.currents[index + 32].currentNA * 2);
  for (const currentGain of [0, -1, NaN, Infinity, 1.01, null, '1']) {
    const forged = { ...profile, populations: { ...profile.populations, olfactory: [{ ...receptors[0], currentGain }] } } as ReceptorProfile;
    assert.throws(() => encodeSensoryFrame(forged, { tick: 0, levels: { olfactory: 1 } }), /fixed receptor current gain/);
  }
  assert.match(profile.assumptions.join(' '), /sensitivity spread/);
});

async function response(backend: SandboxBackend, profile: ReceptorProfile, left: number, right: number, mechano = 0, ablate = false) {
  await backend.resetToBaseline();
  if (ablate) for (let index = 4048; index < 4096; index++) await backend.perturb({ kind: 'silence', id: String(index + 1), value: 1, ticks: 1500 });
  await deliverSensoryFrame(backend, profile, { tick: backend.describeDiagnostics().tick, levels: { olfactory: { left, right }, mechano } });
  let forward = 0, yaw = 0, peak = 0, otherPeak = 0, spikes = 0;
  for (let tick = 0; tick < 1500; tick++) {
    const result = await backend.step(1); spikes += result.spikes;
    const { forward: f, yaw: y, ...others } = result.motors;
    peak = Math.max(peak, Math.abs(f), Math.abs(y)); otherPeak = Math.max(otherPeak, ...Object.values(others).map(Math.abs));
    if (tick >= 500) { forward += f; yaw += y; }
  }
  return { forward: forward / 1000, yaw: yaw / 1000, peak, otherPeak, spikes, counts: backend.readSpikeCounts().counts };
}

test('actual LIF spikes produce mirrored graded steering, equal-input forward drive and no authored flight across structural seeds', async t => {
  const profile = buildSandboxReceptorProfile();
  for (const seed of [20261021, 20261022, 20261023]) {
    const backend = new SandboxBackend(); await backend.initialize({ seed, tickMs: 1 });
    try {
      const before = backend.auditWeights(), quiet = await response(backend, profile, 0, 0);
      assert.equal(quiet.spikes, 0); assert.equal(quiet.peak, 0); assert.equal(quiet.otherPeak, 0);
      let previous = 0;
      for (const level of [.2, .3, .4, .6]) {
        const equal = await response(backend, profile, level, level);
        assert.ok(equal.forward > previous + .001, `seed ${seed} common drive grows across the tested range`); previous = equal.forward;
        assert.equal(equal.yaw, 0); assert.ok(equal.peak < .95); assert.equal(equal.otherPeak, 0);
      }
      const left = await response(backend, profile, .32, .2), right = await response(backend, profile, .2, .32);
      assert.ok(left.yaw > .02); assert.ok(right.yaw < -.02); assert.equal(left.forward, right.forward); assert.equal(left.yaw, -right.yaw);
      const fineLeft = await response(backend, profile, .35, .33), fineRight = await response(backend, profile, .33, .35);
      assert.ok(fineLeft.yaw > .001); assert.equal(fineLeft.yaw, -fineRight.yaw); assert.equal(fineLeft.forward, fineRight.forward);
      assert.ok(left.peak <= 1); assert.ok(fineLeft.peak <= 1);
      assert.ok(left.yaw < 1 && fineLeft.yaw < left.yaw, 'amplification preserves a graded mean response rather than permanent full-scale turning');
      assert.equal(left.otherPeak, 0); assert.equal(fineLeft.otherPeak, 0);
      assert.deepEqual(backend.auditWeights(), before, 'fixed baseline connectivity creates responses; no plasticity or persistent state manufactures steering');
      t.diagnostic(JSON.stringify({ seed, meanLeftYaw: left.yaw, meanRightYaw: right.yaw, fineLeftYaw: fineLeft.yaw, fineRightYaw: fineRight.yaw, meanForward: left.forward, peak: left.peak }));
    } finally { await backend.dispose(); }
  }
});

test('tonic contact still spikes internally without overriding olfaction; motor ablation removes every actuation channel', async () => {
  const backend = new SandboxBackend(), profile = buildSandboxReceptorProfile(); await backend.initialize({ seed: 20261021, tickMs: 1 });
  try {
    const mechanical = await response(backend, profile, 0, 0, .4);
    assert.ok(mechanical.spikes > 0); assert.equal(mechanical.peak, 0); assert.equal(mechanical.otherPeak, 0);
    for (const [start, end] of Object.values(SANDBOX_MECHANOSENSORY_POOLS)) assert.ok(mechanical.counts.slice(start, end).some(count => count > 0));
    const olfactory = await response(backend, profile, .32, .2), combined = await response(backend, profile, .32, .2, .4);
    assert.equal(combined.forward, olfactory.forward); assert.equal(combined.yaw, olfactory.yaw); assert.equal(combined.otherPeak, 0);
    const ablated = await response(backend, profile, .32, .2, .4, true);
    assert.ok(ablated.spikes > 0); assert.equal(ablated.peak, 0); assert.equal(ablated.otherPeak, 0); assert.ok(ablated.counts.slice(4048).every(count => count === 0));
    await backend.resetToBaseline(); assert.equal((await backend.step(500)).spikes, 0);
  } finally { await backend.dispose(); }
});
