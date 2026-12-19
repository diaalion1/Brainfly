import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { ScientificBackend } from '../src/brain/backends.ts';
import { decodeGraph } from '../src/brain/graph.ts';
import { buildAnnotatedReceptorProfile } from '../src/mapping/sensory.ts';
import { buildScientificMotorProfile } from '../src/mapping/motor.ts';
import { prepareSensorySnapshot } from '../src/runtime/sensory-delivery.ts';
import { reproductiveCurrents, ZERO_REPRODUCTIVE_OBSERVATION } from '../src/reproduction/neural.ts';

test('full scientific reproduction proxy preserves real source graph/roles, actual motor authority, reset and peer isolation', async t => {
  const bytes = await readFile(new URL('../public/data/fafb-783/graph.bin', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  const graph = decodeGraph(Uint8Array.from(bytes).buffer), annotations = JSON.parse(await readFile(new URL('../public/data/fafb-783/annotations.json', import.meta.url), 'utf8'));
  const profile = buildAnnotatedReceptorProfile(annotations, graph), motor = buildScientificMotorProfile(annotations, graph);
  const brain = new ScientificBackend(graph, { motorGroups: motor.motorGroups }), peer = new ScientificBackend(graph, { motorGroups: motor.motorGroups });
  await brain.initialize({ seed: 20261022, tickMs: 1 }); await peer.initialize({ seed: 20261023, tickMs: 1 });
  brain.installReproductionProfile(profile); peer.installReproductionProfile(profile);
  const baseline = brain.auditWeights(), peerBaseline = peer.auditWeights(), observation = { courtshipOdor: 1, partnerVisual: 1, courtshipSong: 1, genitalContact: 1, mountedContact: 1 };
  assert.deepEqual((await brain.readReproduction()).pools.mountedContact, profile.populations.mechano.map(cell => cell.id));
  try {
    const rows = [];
    for (const sex of ['male', 'female'] as const) for (const condition of ['active', 'zero-state', 'no-cues', 'motors-silenced'] as const) {
      await brain.resetToBaseline(); const config = { sex, matingDrive: condition === 'zero-state' ? 0 : 1, receptivity: condition === 'zero-state' ? 0 : 1 };
      await brain.configureReproduction(config); const firstTick = brain.describeDiagnostics().tick;
      const input = condition === 'no-cues' ? ZERO_REPRODUCTIVE_OBSERVATION : observation;
      const current = reproductiveCurrents(profile, firstTick, config, input);
      for (const item of current.currents) assert.equal(graph.roles[brain.neuronIndex(item.receptorId)], 1);
      if (condition === 'motors-silenced') for (const cell of motor.motors) await brain.perturb({ kind: 'silence', id: cell.id, value: 1, ticks: 250 });
      await brain.stimulate(prepareSensorySnapshot(profile, firstTick, { levels: {}, reproduction: input }, config));
      let spikes = 0, peak = 0;
      for (let tick = 0; tick < 250; tick++) { const result = await brain.step(1); spikes += result.spikes; peak = Math.max(peak, ...Object.values(result.motors).map(Math.abs)); }
      const counts = brain.readSpikeCounts(), motorSpikes = motor.motorGroups.reduce((sum, group) => sum + [...group.positive, ...group.negative].reduce((total, index) => total + counts.counts[index], 0), 0);
      if (condition === 'active') { assert.ok(spikes > 0); assert.ok(motorSpikes > 0 && peak > 0); }
      else { assert.equal(motorSpikes, 0); assert.equal(peak, 0); }
      const state = await brain.readReproduction(); assert.match(state.sourceLabel, /proxy/); assert.equal(state.sex, sex);
      assert.deepEqual(brain.auditWeights(), baseline); assert.deepEqual(peer.auditWeights(), peerBaseline); assert.equal(peer.describeDiagnostics().tick, 0);
      rows.push({ sex, condition, spikes, motorSpikes, peak, driveHz: state.driveHz, receptivityHz: state.receptivityHz });
    }
    await brain.resetToBaseline(); const reset = await brain.readReproduction(); assert.equal(reset.sex, 'female'); assert.equal(reset.matingDrive, 0); assert.equal(reset.receptivity, 0); assert.equal(reset.driveHz, 0); assert.equal(reset.receptivityHz, 0);
    assert.equal(brain.descriptor().neuronCount, 139255); assert.equal(brain.describeDiagnostics().roles.motor, 106);
    await brain.stimulate(prepareSensorySnapshot(profile, brain.describeDiagnostics().tick, { levels: {}, features: { noxious: 1 } }, brain.readReproductiveConfig()));
    let unrelatedReproductivePeak = 0;
    for (let tick = 0; tick < 100; tick++) unrelatedReproductivePeak = Math.max(unrelatedReproductivePeak, (await brain.step(1)).motors.reproductive);
    assert.ok(unrelatedReproductivePeak > 0, 'fixed scientific effector partition can respond to unrelated stimuli and is never proof of mating');
    const unrelated = brain.readReproductiveActivity(); assert.equal(unrelated.receptivity, 0); assert.equal(unrelated.receptivityHz, 0);
    const unrelatedCounts = brain.readSpikeCounts().counts;
    rows.push({ sex: 'female', condition: 'unrelated-noxious-proxy-limitation', spikes: unrelatedCounts.reduce((sum, count) => sum + count, 0), motorSpikes: motor.motorGroups.reduce((sum, group) => sum + [...group.positive, ...group.negative].reduce((count, index) => count + unrelatedCounts[index], 0), 0), peak: unrelatedReproductivePeak, driveHz: unrelated.driveHz, receptivityHz: unrelated.receptivityHz });
    t.diagnostic(JSON.stringify(rows));
  } finally { await brain.dispose(); await peer.dispose(); }
});
