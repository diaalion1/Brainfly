import './style.css';
import type { BrainBackend, Mode } from './contracts.ts';
import { ModeCoordinator, MODE_CONFIRMATION } from './brain-stubs.ts';
import { ConfigStore, EventLog, RenderMeter, SeededRandom } from './foundation.ts';
import { WorldPhysics, ParticleScentField } from './world/index.ts';
import { createWorldScene } from './scene.ts';
import { BrainWorkerPool, WorkerBrainClient } from './runtime/worker-client.ts';
import { CoupledRunner } from './runtime/runner.ts';
import { LatestSelectionReader } from './runtime/selection.ts';
import { SimulationDriver } from './runtime/driver.ts';
import { ResponsiveRenderLoop } from './runtime/render-loop.ts';
import { PerformanceGuardrail } from './runtime/performance-guardrail.ts';
import { ObservedRasterSelection } from './runtime/raster-selection.ts';
import type { RegionRateReport } from './brain/regions.ts';
import { WorldSensorEnvironment } from './mapping/world-sensors.ts';
import type { WorldSensorSample } from './mapping/world-sensors.ts';
import type { WorldSensoryInputs } from './runtime/sensory-delivery.ts';
import { SENSORY_MODALITIES, SENSORY_FEATURES } from './mapping/sensory.ts';
import { CourtshipObserver, REPRODUCTIVE_MOTOR_THRESHOLD } from './reproduction/observer.ts';
import type { ReproductiveReadout } from './reproduction/neural.ts';
import { CommunicationStudy } from './communication/study.ts';
import { COMMUNICATION_MARKUP, CommunicationPanel } from './communication/panel.ts';
import { EggLineage, createNaiveOffspringBrain } from './reproduction/offspring.ts';
import type { Fly } from './contracts.ts';
import { SessionTraining } from './training/session.ts';
import { TRAINING_MARKUP, TrainingPanel } from './training/panel.ts';
import { nextTrainingBatch } from './training/timing.ts';
import type { WeightAudit } from './brain/backends.ts';
import { StatePlayer, StateRecorder, verifyRecording } from './replay/recording.ts';
import { validateSceneRecording } from './replay/scene-validation.ts';
import { captureRenderedState } from './replay/capture.ts';
import type { StateRecording } from './replay/recording.ts';
import type { RecordedScene } from './scene.ts';
import { REPLAY_MARKUP, ReplayPanel } from './replay/panel.ts';
import { exportSceneVideo, sceneRecordingCSV } from './replay/export.ts';
import { NEURAL_RECORDING_MARKUP, renderNeuralRecordingPanel } from './replay/neural-panel.ts';
import { neuralRecordingJSON, neuralRecordingCSV } from './replay/neural-recording.ts';
import type { NeuralRecording, NeuralRecordingStatus } from './replay/neural-recording.ts';
import { WORLD_CONTROLS_MARKUP, WorldControlsPanel } from './world/controls-panel.ts';
import { WorldExtras } from './world/controls.ts';
import type { WorldExtraKind } from './world/controls.ts';
import { InternalStateInputs } from './mapping/internal-state.ts';
import { CRUSHING_CONTROLS_MARKUP, CrushingPanel } from './world/crushing-panel.ts';
import { crushWorldObject } from './world/crushing.ts';
import { DynamicCommunicationField } from './communication/channels.ts';
import type { NeuralReplayPacket } from './replay/integrated-neural.ts';

const config = new ConfigStore(), log = new EventLog(500), meter = new RenderMeter();
const random = new SeededRandom(config.read().seed);
const world = new WorldPhysics(), scent = new ParticleScentField({ seed: config.read().seed });
const sensorEnvironment = new WorldSensorEnvironment();
const channels = new DynamicCommunicationField({ acousticRadiusM: sensorEnvironment.options.acousticRadiusM });
const worldExtras = new WorldExtras(world, sensorEnvironment), internalStates = new InternalStateInputs();
let extraPlacement: WorldExtraKind | null = null;
const lastSensorSamples = new Map<string, WorldSensorSample>();
const deliveredPhysicalSamples = new Map<string, WorldSensorSample>();
let physicalInputsEnabled = true;
const pool = new BrainWorkerPool(new Worker(new URL('./runtime/brain.worker.ts', import.meta.url), { type: 'module' }), new URL('.', document.baseURI).href);
let scientificFidelity: 'full' | 'subgraph' = 'full';
const guardrail = new PerformanceGuardrail();
const firstBrain = await pool.create('SANDBOX', config.read().seed, 1);
await firstBrain.configureReproduction({ sex: 'female', matingDrive: 0, receptivity: 0 });
const coordinator = new ModeCoordinator('SANDBOX', new Map<string, BrainBackend>([['fly:1', firstBrain]]), (mode, seed) => pool.create(mode, seed, 1, mode === 'SCIENTIFIC' ? scientificFidelity : 'full'));
world.spawn({ id: 'fly:1', sex: 'female', birthMode: 'SANDBOX', structureSeed: config.read().seed, position: { x: 0, y: .0007, z: 0 } });
let selectedFly = 'fly:1', nextFly = 2, nextSource = 1, busy = false, placing = false;
const receptorDrive = new Map<string, boolean>();
const inspectorReader = new LatestSelectionReader(), activityReader = new LatestSelectionReader(), neuronReader = new LatestSelectionReader();
const regionReader = new LatestSelectionReader();
let inspectorLoading = false;
let scene: ReturnType<typeof createWorldScene> | null = null;
let viewportFailed = false;
const liveBrains = () => coordinator.brains() as ReadonlyMap<string, WorkerBrainClient>;
const selectedBrain = () => liveBrains().get(selectedFly)!;
const matingMinimumBoutMs = 1000;
const courtship = new CourtshipObserver({ mode: () => [...liveBrains().values()][0]?.descriptor().badge ?? 'unknown', minimumBoutMs: matingMinimumBoutMs });
const communication = new CommunicationStudy({ acousticRadiusM: sensorEnvironment.options.acousticRadiusM });
const lineage = new EggLineage({ seed: config.read().seed });
const birthQueue = new Map<string, Fly>();
const training = new Map<string, { session: SessionTraining; startGlobal: number; startTick: number; isolated: boolean }>();
const trainingMemory = new Map<string, WeightAudit>();
const trainingErrors = new Map<string, string>();
let pauseAfterTraining = false;
const recorder = new StateRecorder(128 * 1024 * 1024);
let neuralCaptureRequested = false;
let neuralFrame: { globalTick: number; packet: NeuralReplayPacket } | null = null;
async function captureIntegratedNeural(globalTick: number): Promise<void> {
  if (!recorder.active) return;
  neuralCaptureRequested = false;
  const result = await pool.captureAllNeuralReplay(liveBrains(), recorder.remainingBytes);
  if (!result.captured) { recorder.truncate(result.reason); neuralFrame = null; return; }
  neuralFrame = { globalTick, packet: result.packet };
}
let recording: StateRecording | null = null, player: StatePlayer | null = null;
let playbackMeter = new RenderMeter();
let replayLoading = false, replayError: string | null = null;
let videoExportController: AbortController | null = null, replayExportStatus = '';
let replayVerification: { passed: boolean; difference: string | null } | null = null;
const neuralStatuses = new Map<string, NeuralRecordingStatus>();
const archivedNeuralStudies = new Map<string, NeuralRecording>();
const neuralStudyArchive: { flyId: string; study: NeuralRecording }[] = [];
const archivedNeuralGenerations = new WeakMap<WorkerBrainClient, number>();
let neuralStudyGeneration = 0;
let neuralStudyError: string | null = null, readingNeuralStudy = false, lastNeuralStudyRead = 0;
const runner = new CoupledRunner(1, {
  limitBatchTicks: (proposed, tick) => nextTrainingBatch(proposed, tick, [...training.values()].flatMap(entry => {
    const pending = entry.session.pending(); return pending ? [entry.startGlobal + pending.nextBoundaryTick - entry.startTick] : [];
  })),
  advanceNeural: async ticks => {
    for (const fly of birthQueue.values()) {
      if (world.bodies().length >= lineage.settings().maxPopulation) { birthQueue.delete(fly.id); continue; }
      const brain = await createNaiveOffspringBrain(fly, coordinator.mode, (mode, seed) => pool.create(mode, seed, 1, mode === 'SCIENTIFIC' ? scientificFidelity : 'full')) as WorkerBrainClient;
      try {
        await brain.configureReproduction({ sex: fly.sex, matingDrive: 0, receptivity: 0 });
        world.spawn(fly); coordinator.register(fly.id, brain); lineage.confirmBirth(fly.id); birthQueue.delete(fly.id);
        event(`Naive offspring hatched: ${fly.id}`, { birthMode: fly.birthMode, structureSeed: fly.structureSeed }); updateSelection();
      } catch (error) { world.remove(fly.id); if (coordinator.brains().has(fly.id)) await coordinator.remove(fly.id); else await brain.dispose(); lineage.rejectBirth(fly.id, String(error)); birthQueue.delete(fly.id); throw error; }
    }
    channels.advance(runner.tick / 1000, 0, world, scent);
    const inputs: Record<string, WorldSensoryInputs[string]> = {};
    deliveredPhysicalSamples.clear();
    for (const flyId of liveBrains().keys()) {
      const sample = channels.sample(world, flyId, sensorEnvironment.sample(world, scent, flyId));
      const stateInputs = internalStates.apply(flyId, sample, 1 - world.bodySnapshot(flyId).damage.head);
      lastSensorSamples.set(flyId, sample);
      const trial = training.get(flyId)?.session.pending();
      const isolated = !!trial && training.get(flyId)!.isolated;
      if (physicalInputsEnabled && !isolated) deliveredPhysicalSamples.set(flyId, sample);
      inputs[flyId] = { levels: physicalInputsEnabled ? stateInputs.levels : {}, features: physicalInputsEnabled ? stateInputs.features : {}, ...(physicalInputsEnabled ? { reproduction: sample.reproduction } : {}), ...(trial ? { trainingCurrents: trial.currents, isolatedTraining: isolated } : {}), heldReceptorDrive: receptorDrive.get(flyId) ?? false };
    }
    const acknowledged = await pool.advance(liveBrains(), ticks, inputs, recorder.active);
    if (physicalInputsEnabled) communication.capture(runner.tick, world, scent, deliveredPhysicalSamples, [...liveBrains().values()][0]!.descriptor().badge);
    return acknowledged;
  },
  advanceWorld: (tick, motors, dt, reproduction, spikes, localTicks) => {
    for (const [id, entry] of training) if (motors[id]) entry.session.observeMotor(motors[id]);
    world.setReproductiveActivity(reproduction);
    world.step(dt, motors);
    channels.advance(tick / 1000, dt, world, scent);
    for (const body of world.bodies()) scent.updateFlyPosition(body.fly.id, body.position);
    scent.step(dt, { x: windMPS, y: 0, z: 0 });
    courtship.observe(tick, world, physicalInputsEnabled ? deliveredPhysicalSamples : undefined, reproduction);
    lineage.observe(tick, world.snapshot().flies, courtship.events(), coordinator.mode);
    for (const fly of lineage.evaluate(tick, Object.fromEntries(Object.entries(motors).map(([id, channels]) => [id, channels.reproductive]))).offspring) birthQueue.set(fly.id, fly);
    if (spikes) recorder.spikes({ tick, flies: spikes, ...(localTicks ? { localTicks } : {}) });
  },
  afterBatch: async globalTick => {
    for (const [id, entry] of training) {
      const pending = entry.session.pending();
      if (!pending || globalTick !== entry.startGlobal + pending.nextBoundaryTick - entry.startTick) continue;
      const brain = liveBrains().get(id)!;
      const localTick = (await brain.refreshDiagnostics()).tick;
      if (localTick === pending.endTick) {
        const sample = await entry.session.finishTrial(localTick);
        trainingMemory.set(id, await brain.auditWeights());
        event('Training trial measured', { fly: id, ...sample });
      } else await entry.session.advancePhase(localTick);
    }
    if (pauseAfterTraining && ![...training.values()].some(entry => entry.session.pending())) {
      pauseAfterTraining = false; driver.setPaused(true); updateRunControls();
      announce('Training trial complete. Compare a cue-only probe, or start another pairing.');
    }
    if (neuralCaptureRequested) await captureIntegratedNeural(globalTick);
  },
  onError: error => { announce(`Simulation halted: ${error.message}. Reload for a fresh session.`); event('Simulation halted; no ticks skipped', { message: error.message }); updateRunControls(); }
}, 32);
const driver = new SimulationDriver(runner);
let windMPS = .0005;
const element = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
document.querySelector<HTMLDivElement>('#app')!.innerHTML = `
<header class="topbar"><a class="brand" href="#workspace"><svg width="25" height="25" viewBox="0 0 25 25" fill="none" aria-hidden="true"><path d="M5 8L12.5 4L20 8V17L12.5 21L5 17Z M5 8L12.5 12.5L20 8 M12.5 12.5V21" stroke="currentColor" stroke-width="1.4"/></svg>Brainfly<span class="brand-detail">Drosophila research sandbox</span></a><div class="phase-status"><a href="#training-panel">Phase 8 <span>Training &amp; final QA ↓</span></a></div><button class="quiet" id="export">Export event log ↓</button></header>
<div class="notice"><span class="status-dot"></span><strong>Physical sensors → LIF neurons → motor physics.</strong> SANDBOX foraging accepted. Scientific avoidance uses experimental sensory/motor proxies; chemotaxis remains a research limitation.</div>
<main id="workspace" class="workspace phase2">
<aside class="sidebar controls" aria-label="Simulation controls">
  <section><h2>Brain mode</h2><div class="mode-options" role="group" aria-label="Brain mode"><button class="mode-option selected" id="sandbox" aria-pressed="true"><span>SANDBOX</span><small>4,096 synthetic neurons</small></button><button class="mode-option" id="scientific" aria-pressed="false"><span>SCIENTIFIC</span><small>Full FAFB 783 · bundled locally</small></button></div><p id="mode-detail" class="help"></p></section>
  <section><h2>Live simulation</h2><div class="clock-readout"><output id="sim-time" aria-live="off">0.000</output><span>simulated seconds</span></div><div class="button-row"><button id="run" class="primary">Run</button><button id="step">Step 1 ms</button></div><dl class="compact"><div><dt>Tick</dt><dd>1 ms · exact batches</dd></div><div><dt>Backlog</dt><dd id="backlog">0 ms</dd></div><div><dt>Solver</dt><dd>CPU reference · worker</dd></div></dl><p class="help">Rendering and neural throughput are measured separately. No live speed multiplier.</p></section>
  <section><h2>Specimens</h2><label for="fly-select">Selected fly</label><select id="fly-select"></select><div class="button-row spaced"><button id="spawn-female">+ Female</button><button id="spawn-male">+ Male</button></div><button id="spawn-random" class="full">+ Random sex &amp; position</button><div class="button-row spaced"><button id="focus">Focus</button><button id="remove-fly">Remove</button></div><p class="help">Independent brains. Interactive cap: four flies; measured workload limits remain visible.</p></section>
  ${CRUSHING_CONTROLS_MARKUP}
  <section aria-labelledby="reproduction-title"><h2 id="reproduction-title">Reproduction</h2><p class="help">SANDBOX has spiking drive and receptivity states. SCIENTIFIC uses labeled source-afferent proxies. Controls impose physiological input; measured neural rates appear below.</p><label for="mating-drive">Mating drive <output id="mating-drive-value">0</output></label><input id="mating-drive" type="range" min="0" max="1" step="0.05" value="0"><label for="receptivity">Receptivity <output id="receptivity-value">0</output></label><input id="receptivity" type="range" min="0" max="1" step="0.05" value="0"><button class="full" id="apply-reproduction">Apply to selected brain</button><p class="help" id="reproduction-values">Reading actual reproductive neural activity…</p><div class="button-row spaced"><button id="sex-cue">Paint sex cue</button><button id="courtship-pair">Add courtship pair</button></div><p class="help">Pair adds two independent brains, sex cues at 1 a.u./s and a physical lamp at fixed starting positions. Run to observe; no courtship sequence is guaranteed. Reset clears drive and receptivity.</p><details><summary>Reproductive neural assumptions</summary><p class="help" id="reproduction-assumptions"></p></details></section>
  <section><h2>Scent & wind</h2><label for="chemical">Chemical preset</label><select id="chemical">${scent.chemicals().map(chemical => `<option value="${chemical.id}">${chemical.label}</option>`).join('')}</select><div class="button-row spaced"><button id="place-source">Place source</button><button id="paint">Paint fly</button></div><div class="button-row spaced"><button id="remove-paint">Clear paint</button><button id="barrier">Add barrier</button></div><label for="wind">Wind along X <output id="wind-value">0.5 mm/s</output></label><input id="wind" type="range" min="-2" max="2" step="0.1" value="0.5"><p class="help">Parcels carry the actual sampled mass. Presets use arbitrary mass units and assumed diffusion, not calibrated pheromone chemistry. Click the arena to place a source.</p><dl class="compact"><div><dt>Parcels</dt><dd id="particles-count">0</dd></div><div><dt>Mass in field</dt><dd id="field-mass">0</dd></div><div><dt>At selected fly</dt><dd id="sample-scent">0 a.u./m³</dd></div></dl></section>
  <section><h2>Physical sensory inputs</h2><label><input id="physical-inputs" type="checkbox" checked> Enable environmental receptors</label><label for="sensor-source">Place a physical cue</label><select id="sensor-source"><option value="scent">Selected scent</option><option value="sugar">Sugar + food scent</option><option value="light">Light</option><option value="humidity">Humidity field</option><option value="heat">Warm field</option><option value="vibration">Substrate vibration</option></select><p class="help">Choose a cue, then use Place source and click the arena. Inputs sample actual geometry, scent mass, collision contacts and local fields. Neural wing activity from other flies supplies the acoustic proxy.</p><p id="sensor-values" class="help">Run or step to sample physical inputs.</p><p class="help">Observations are held for at most 32 simulated ms per acknowledged neural batch. Gains are experimental; sugar finding is not scripted.</p></section>
  <section><h2>Neural experiment</h2><button id="receptor-drive" class="full">Drive 16 sensory neurons · 1 nA</button><p class="help">Explicit operator current is merged with environmental input. Body forces come only from neural motor channels and passive physics.</p><button id="reset" class="full">Reset all neural baselines</button><p class="help">Clears every fly's RAM learning, currents and neural state. World, bodies, scent and painted chemicals remain; enabled physical sensors resample on the next tick.</p></section>
  <div class="memory-note"><span class="status-dot"></span>Session memory only<p>Reload discards live learning. Read-only recordings can be exported below.</p></div>
</aside>
<section class="viewport-column" aria-labelledby="arena-title">
  <div class="viewport-toolbar"><h1 id="arena-title">Arena</h1><span>20 mm · grid 1 mm</span><span class="local-tag" id="specimen-count">1 specimen</span></div>
  <div class="viewport" id="viewport"><div class="viewport-bottom"><span id="badge"></span><span id="arena-hint">Click to select · drag to orbit</span></div></div>
  <div class="performance" aria-label="Actual measured performance"><div><span>Rendered · idle / live</span><output id="fps" aria-live="off">Measuring…</output></div><div><span>Neural throughput</span><output id="neural-rate" aria-live="off">Paused</output></div><div><span>Simulated / wall second</span><output id="sim-rate" aria-live="off">Paused</output></div><div><span>Neural batch compute</span><output id="batch-latency" aria-live="off">—</output></div><div><span>Scene submission · draw calls</span><output id="render-detail">—</output></div><div><span>Draw scheduler · p95 frame</span><output id="frame-driver">Measuring…</output></div></div>
  <section id="lod-offer" class="neural-panel" hidden><h2>Full scientific model is below your threshold</h2><p class="help">You can retain the full model or switch to a 4,096-neuron induced FAFB subgraph. Switching resets every brain's learning and changes the badge to SCIENTIFIC (subgraph). World and scent remain.</p><div class="button-row spaced"><button id="review-lod">Review subgraph downgrade</button><button id="keep-full">Keep full model</button></div></section>
  <section class="neural-panel"><div class="section-line"><h2>Neural activity</h2><span id="neural-label">First 128 neurons · exact events</span></div><canvas id="raster" width="640" height="112" aria-label="Observed spike raster: exact neural ticks horizontally and first128 neuron indices vertically"></canvas><div class="activity-status"><span id="spike-count">0 spikes in last neural tick</span><span id="motor-readout">Motor output: 0</span></div></section>
  <section class="console"><div class="section-line"><h2>Session events</h2><span>RAM log · not a recording</span></div><ol id="events"></ol></section>
  <section class="neural-panel courtship-panel" aria-labelledby="courtship-title"><div class="section-line"><h2 id="courtship-title">Courtship observations</h2><span id="mating-count">No active modeled mating gate</span></div><p class="help">Labels observe motors and contacts. Song is a wing activity envelope. Mating-start marks contact with neural drive/receptivity, both reproductive motors above ${REPRODUCTIVE_MOTOR_THRESHOLD}, strict terminal geometry and mutual solver contacts. Mating-complete requires ${matingMinimumBoutMs} uninterrupted acknowledged neural ms. These are engineering observation thresholds, not a biological duration or validated copulation.</p><ol id="courtship-events" class="study-events"><li>No courtship observed. Add a pair, then Run.</li></ol></section>
  ${COMMUNICATION_MARKUP}
  <section class="neural-panel" aria-labelledby="lineage-title"><h2 id="lineage-title">Eggs & lineage</h2><p class="help">A completed modeled bout permits motor-gated egg laying. Development is compressed to a 1 second incubation, then an adult body. Offspring receive fresh naive brain baselines and structural variation only. SCIENTIFIC keeps its pinned source graph; the inherited seed controls a small rendered size/bristle variation. The synthetic circuit also uses the recombined seed. Physical colliders retain the sex-specific template.</p><div class="session-fields"><label>Clutch size<input id="clutch-size" type="number" min="1" max="8" value="1"></label><label>Structural mutation probability<input id="mutation-rate" type="number" min="0" max="1" step="0.01" value="0.01"></label><label>Population cap<input id="population-cap" type="number" min="1" max="16" value="4"></label><button id="apply-lineage">Apply limits</button></div><p id="lineage-summary" class="help">No eggs yet.</p><ol id="lineage-events" class="study-events"></ol></section>
  ${TRAINING_MARKUP}
  ${REPLAY_MARKUP}
</section>
<aside class="sidebar inspector" aria-label="Neural inspection and assumptions">
  <section><h2>Backend inspector</h2><dl class="compact"><div><dt>Status</dt><dd id="backend-status">Loading</dd></div><div><dt>Neurons</dt><dd id="neuron-count">—</dd></div><div><dt>Directed pairs</dt><dd id="edge-count">—</dd></div><div><dt>Synapse sites</dt><dd id="site-count">—</dd></div><div><dt>Engine arrays</dt><dd id="memory-bytes">—</dd></div></dl><p class="help" id="motor-mapping"></p></section>
  <details open><summary>Neuron inspector</summary><div class="details-content"><label for="neuron-id">Exact neuron ID</label><input id="neuron-id" type="text" spellcheck="false"><button class="full" id="inspect-neuron">Inspect</button><p id="neuron-info">Select a neuron to inspect its actual membrane state.</p><div class="button-row spaced"><button id="stimulate-neuron">Stimulate</button><button id="silence-neuron">Silence</button></div><p class="help">Direct experiment: 1 nA for 100 neural ticks, or silence for 1,000 ticks. These are logged interventions, not environmental inputs.</p></div></details>
  <details open id="assumptions"><summary>Active approximations</summary><div class="details-content"><p id="scientific-limitation">Scientific mode demonstrates neural sensory processing, but coordinated motor output (locomotion/foraging) is unresolved due to missing physiological synaptic weight data in the connectome.</p><p id="scientific-learning-limitation">Scientific mode has not demonstrated associative learning. Spike-timing weight changes are implemented, but stimulus-specific conditioned motor behavior remains an unresolved research limitation under uncalibrated synaptic physiology and peripheral motor mapping.</p><p>Synapse counts do not supply physiological efficacy. This is a model limitation; neuron dynamics, sensory calibration and peripheral motor mapping also remain unresolved.</p><p>Homogeneous single-compartment LIF; synapse count × 0.275 mV. ACh excites, GABA/glutamate inhibit; unknown and modulatory fast signs are zero. Tick quantization: delay 1.8 → 2 ms; refractory 2.2 → 3 ticks.</p><p>Whole-cell 100 MΩ and normalized modulator effects are engineering assumptions. Female FAFB is not a male reconstruction or a complete nerve cord. The running scientific body map is an experimental source-ID/side partition of the actual 106 motor cells. Effector identities are unknown; this is not a validated muscle reconstruction.</p><p>Physics uses an upright compound body and direct joint/force gains. Meshes illustrate sex differences; they are not measured body reconstructions. Scent uses seeded Brownian parcels and prescribed eddies, not a calibrated fluid/chemical solver.</p><label for="tau">Uniform membrane τ (ms)</label><input id="tau" type="number" value="20" min="1" max="200"><label for="threshold">Uniform spike threshold (mV)</label><input id="threshold" type="number" value="-45" min="-51.9" max="50" step="0.1"><button id="apply-parameters" class="full">Apply labeled parameters</button><label for="dopamine">Dopamine <output id="dopamine-value">0</output></label><input id="dopamine" type="range" min="0" max="1" step="0.05" value="0"><label for="octopamine">Octopamine <output id="octopamine-value">0</output></label><input id="octopamine" type="range" min="0" max="1" step="0.05" value="0"><label for="serotonin">Serotonin <output id="serotonin-value">0</output></label><input id="serotonin" type="range" min="0" max="1" step="0.05" value="0"><p class="help">Live values are per selected brain. Baseline reset restores parameter and modulator defaults.</p></div></details>
  <details><summary>Sensor populations and motor cells</summary><div class="details-content"><p id="mapping-detail">Reading exact source populations…</p><p class="help">Scientific channels are an untuned, fixed source-ID/side partition of actual motor cells. Effector identity is unknown. This is an experimental proxy, not reconstructed muscles.</p><div id="motor-cell-map"></div></div></details>
  <details><summary>Module readiness</summary><ul class="module-list"><li>Brain / neural views<span class="ready-tag">REAL</span></li><li>Physics / body / scent<span class="ready-tag">REAL</span></li><li>Sensory → LIF → motor physics<span class="ready-tag">CONNECTED</span></li><li>Accepted Phase 4 behaviors<span class="ready-tag">ACCEPTED</span></li><li>Courtship / communication study<span class="stub-tag">EXPERIMENTAL</span></li><li>Training / offspring / decoder<span class="stub-tag">EXPERIMENTAL</span></li><li>Recorded-state playback<span class="ready-tag">INSTALLED</span></li></ul></details>
  <details><summary>Dataset provenance</summary><div class="details-content"><p>Full proofread FAFB 783: 139,255 neurons, 15,091,983 directed pairs, 54,492,922 detected chemical sites. Includes one-site pairs and isolated neurons. Release detection threshold remains an upstream limitation.</p><p>Zenodo 10676866 / 783.0, CC BY 4.0. Packed SHA-256 checked before loading. The published skeleton archive is validated for all 139,255 graph neurons, with complete geometry installed separately on this workstation. The viewer still uses point neurons and representative anchors; acquired skeletons do not change electrical dynamics.</p><p><a href="./data/fafb-783/morphology/manifest.json" download>Morphology provenance</a> · <a href="./data/fafb-783/morphology/swc-783-full.bin" download>Installed source geometry</a> (6.44 GB; local server asset mount required)</p></div></details>
  <details><summary>Scientific performance guardrail</summary><div class="details-content"><p>Offer a real subgraph when either measured value stays below its threshold. The full model is never changed automatically.</p><label for="min-render-fps">Minimum rendered fps</label><input id="min-render-fps" type="number" min="1" max="120" value="20"><label for="min-sim-ratio">Minimum simulated / wall second</label><input id="min-sim-ratio" type="number" min="0.001" max="1" step="0.05" value="0.5"><button id="set-guardrail" class="full">Set offer thresholds</button><p id="guardrail-status" class="help">20 fps or 0.50 s/s · offer after sustained low performance</p></div></details>
  <details><summary>Regional firing rates</summary><div class="details-content"><p class="help">Dominant pre+post synaptic neuropil is an engineering partition, not a universal neuron location. Each real neuron belongs to its maximum-site region; all rates use exact cumulative spikes since the last neural baseline.</p><p id="region-status">Reading selected brain…</p><div style="max-height:240px;overflow:auto"><table class="region-table"><thead><tr><th>Region</th><th>Cells</th><th>Spikes</th><th>Mean Hz</th></tr></thead><tbody id="region-rates"></tbody></table></div></div></details>
</aside>
</main><footer><span>Real kernels ≠ validated whole-animal biology</span><span id="status" role="status" aria-live="polite">Paused · local offline assets</span><span>Build 0.2.0</span></footer>
<dialog id="mode-dialog" aria-labelledby="dialog-title"><h2 id="dialog-title">Switch brain mode?</h2><p>${MODE_CONFIRMATION}</p><p class="help">Every live brain is replaced with a fresh target baseline. Objects, scent, paint and body state persist. Full-model initialization verifies the bundled graph.</p><form method="dialog" class="button-row"><button value="cancel" autofocus>Cancel</button><button value="confirm" class="primary">Switch & reset</button></form></dialog>`;

const trainingPanel = new TrainingPanel(element('training-panel'));
const replayPanel = new ReplayPanel(element('replay-panel'));
document.querySelector('.sidebar.controls .memory-note')!.insertAdjacentHTML('beforebegin', WORLD_CONTROLS_MARKUP);
const worldControlsPanel = new WorldControlsPanel(element('world-controls'), {
  place: kind => { extraPlacement = extraPlacement === kind ? null : kind; placing = !!extraPlacement; scene?.setPlacing(placing); element('arena-hint').textContent = placing ? `Click floor to place ${extraPlacement}` : 'Click to select · drag to orbit'; element('place-source').textContent = 'Place source'; },
  remove: id => { void mutate(() => { worldExtras.remove(id); scene?.removeCueMarker(id); event('World object removed', { id }); }); },
  apply: state => { void mutate(() => { if (training.get(selectedFly)?.session.pending()) throw new Error('Finish or reset the selected trial before changing internal state.'); internalStates.set(selectedFly, state); event('Internal state input changed', { fly: selectedFly, ...state }); }); }
});
function renderWorldControls(): void {
  const observations = lastSensorSamples.get(selectedFly)?.observations;
  worldControlsPanel.render({ flyId: selectedFly, internal: internalStates.read(selectedFly), entries: worldExtras.entries(), waterContact: observations?.waterContact, predatorThreat: observations?.predatorThreat,
    busy: busy || inspectorLoading || replayLoading, disabledReason: player ? 'Return to live to change the world.' : runner.failed ? 'The neural session halted. Reload for a fresh session.' : null });
}
element('replay-panel').insertAdjacentHTML('afterend', NEURAL_RECORDING_MARKUP);
function renderNeuralStudy(): void {
  const exportSource = element<HTMLSelectElement>('neural-export-source');
  if (exportSource.options.length !== neuralStudyArchive.length + 1) {
    const current = exportSource.value;
    exportSource.replaceChildren(new Option('Selected live brain’s study', 'live'), ...neuralStudyArchive.map((entry, index) => new Option(`${entry.flyId} · ${entry.study.metadata.badge} · ticks ${entry.study.status.firstTick}–${entry.study.status.lastCompleteTick}`, String(index))));
    exportSource.value = [...exportSource.options].some(option => option.value === current) ? current : 'live';
  }
  const archivedSelection = exportSource.value !== 'live' ? neuralStudyArchive[Number(exportSource.value)] : null;
  renderNeuralRecordingPanel(element('neural-recording-panel'), { flyId: selectedFly, status: neuralStatuses.get(selectedFly) ?? archivedNeuralStudies.get(selectedFly)?.status ?? null,
    archived: !neuralStatuses.has(selectedFly) && archivedNeuralStudies.has(selectedFly), busy: busy || inspectorLoading || replayLoading, playback: !!player, error: neuralStudyError });
  if (archivedSelection) for (const id of ['export-neural-json', 'export-neural-csv']) element<HTMLButtonElement>(id).disabled = busy || replayLoading || !archivedSelection.study.status.events;
  exportSource.disabled = busy || replayLoading;
  element<HTMLButtonElement>('discard-neural-archive').disabled = busy || replayLoading || !archivedSelection;
  element('neural-archive-summary').textContent = `${neuralStudyArchive.length} prior brain segments · ${(neuralStudyArchive.reduce((sum, entry) => sum + entry.study.status.estimatedPayloadBytes, 0) / 1048576).toFixed(1)} / 256 MiB archival payload. Export and discard old segments to make room.`;
}
async function refreshNeuralStudy(): Promise<void> {
  if (readingNeuralStudy || busy) return;
  readingNeuralStudy = true;
  const id = selectedFly, brain = selectedBrain(), generation = neuralStudyGeneration;
  try { const status = await brain.readNeuralRecordingStatus(); if (generation === neuralStudyGeneration && liveBrains().get(id) === brain) { if (status) neuralStatuses.set(id, status); else neuralStatuses.delete(id); } }
  catch (error) { if (generation === neuralStudyGeneration && liveBrains().get(id) === brain) neuralStudyError = String(error); }
  finally { readingNeuralStudy = false; renderNeuralStudy(); }
}
async function archiveNeuralStudy(id: string): Promise<void> {
  const brain = liveBrains().get(id)!;
  const status = await brain.readNeuralRecordingStatus();
  if (status) {
    if (archivedNeuralGenerations.get(brain) === status.events) return;
    if (neuralStudyArchive.length >= 32 || neuralStudyArchive.reduce((sum, entry) => sum + entry.study.status.estimatedPayloadBytes, 0) + status.estimatedPayloadBytes > 256 * 1048576) throw new Error('Neural study archive is full. Export and discard an archived study before removing or replacing this brain.');
    neuralStudyGeneration++; const stopped = (await brain.stopNeuralRecording())!;
    if (neuralStudyArchive.reduce((sum, entry) => sum + entry.study.status.estimatedPayloadBytes, 0) + stopped.estimatedPayloadBytes > 256 * 1048576) throw new Error('Final neural snapshot fills the archive. Export and discard an archived study, then retry. The stopped live study is retained.');
    const study = await brain.exportNeuralRecording(); archivedNeuralStudies.set(id, study); neuralStudyArchive.push({ flyId: id, study }); archivedNeuralGenerations.set(brain, stopped.events);
  }
  neuralStatuses.delete(id);
}
function renderReplayPanel(): void {
  replayPanel.render({ capture: { ...recorder.stats(), active: recorder.active }, recording, player, achievedPlaybackFPS: playbackMeter.fps, displayFPS: meter.fps,
    requestedFPS: Number(element<HTMLSelectElement>('playback-fps').value), loading: replayLoading, busy, error: replayError, verification: replayVerification,
    videoExporting: !!videoExportController, exportStatus: replayExportStatus,
    blockedReason: runner.failed ? 'Live neural session halted' : null, sceneAvailable: !!scene && !viewportFailed });
}
function renderTrainingPanel(): void {
  const session = training.get(selectedFly)?.session, pending = session?.pending(), details = session?.inspect();
  trainingPanel.render({ flyId: selectedFly, mode: selectedBrain().descriptor().badge, samples: session?.curves().samples ?? [], pending,
    completedTrials: details?.completedTrials, droppedTrials: details?.droppedTrials, memory: trainingMemory.get(selectedFly),
    busy: busy || inspectorLoading || replayLoading, disabledReason: player ? 'Return to live to train a fly.' : runner.failed ? 'The neural session halted. Reload to create a fresh brain.' : null,
    error: trainingErrors.get(selectedFly), proboscisJoint: world.bodySnapshot(selectedFly).joints[11] ?? 0,
    status: pending ? `${selectedFly} · ${pending.phase === 'settling' ? 'Cue-free settling' : pending.phase === 'cue' ? 'Measuring cue only' : 'Cue and outcome'} · ${(pending.endTick - pending.tick)} neural ms trial${runner.paused ? ' · paused; Run or Step to continue' : ' · running'}.` : undefined });
}
function announce(value: string): void { element('status').textContent = value; }
function event(kind: string, payload: unknown = {}): void {
  log.append(runner.tick, kind, payload);
  recorder.input({ tick: runner.tick, kind, payload });
  const list = element('events'); list.replaceChildren();
  for (const entry of log.read().slice(-4).toReversed()) { const row = document.createElement('li'); const time = document.createElement('time'); time.textContent = `t ${entry.tick}`; const text = document.createElement('span'); text.textContent = entry.kind; row.append(time, text); list.append(row); }
}
function updateRunControls(): void {
  for (const control of document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('.workspace button, .workspace input, .workspace select')) control.disabled = busy || replayLoading || runner.failed;
  for (const id of ['neuron-id', 'inspect-neuron', 'stimulate-neuron', 'silence-neuron', 'tau', 'threshold', 'apply-parameters', 'dopamine', 'octopamine', 'serotonin', 'receptor-drive', 'mating-drive', 'receptivity', 'apply-reproduction']) element<HTMLButtonElement>(id).disabled = busy || replayLoading || runner.failed || inspectorLoading || Boolean(training.get(selectedFly)?.session.pending());
  element('run').textContent = runner.paused ? 'Run' : 'Pause'; element<HTMLButtonElement>('run').disabled = busy || replayLoading || runner.failed;
  element<HTMLButtonElement>('step').disabled = busy || replayLoading || !runner.paused || runner.busy || runner.failed;
  if (player) for (const control of document.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('.sidebar button, .sidebar input, .sidebar select')) control.disabled = true;
  renderTrainingPanel();
  renderReplayPanel();
  renderNeuralStudy();
  renderWorldControls();
  crushingPanel.render(world.bodySnapshot(selectedFly), world.objectStates(), player ? 'Return to live to apply damage.' : busy || replayLoading ? 'Waiting for neural work.' : runner.failed ? 'Reload the halted session.' : null);
}
async function mutate(action: () => Promise<void> | void): Promise<void> {
  if (player) { announce('Return to live before changing the live session.'); return; }
  if (busy || replayLoading) return; busy = true; driver.setPaused(true); updateRunControls();
  inspectorReader.invalidate(); activityReader.invalidate(); neuronReader.invalidate(); regionReader.invalidate(); rasterSelection.clear();
  try { await runner.settle(); neuralFrame = null; await action(); if (recorder.active) await captureIntegratedNeural(runner.tick); }
  catch (error) { announce(String(error)); event('Action failed; retained state disclosed', { message: String(error) }); }
  finally { await updateInspector(); busy = false; updateRunControls(); }
}
function updateSelection(): void {
  inspectorReader.invalidate(); activityReader.invalidate(); neuronReader.invalidate(); regionReader.invalidate(); rasterSelection.clear();
  element('region-rates').replaceChildren(); element('region-status').textContent = 'Reading selected brain…';
  const select = element<HTMLSelectElement>('fly-select'); select.replaceChildren();
  for (const body of world.bodies()) { const option = document.createElement('option'); option.value = body.fly.id; option.textContent = `${body.fly.id} · ${body.fly.sex}`; select.append(option); }
  select.value = selectedFly; scene?.select(selectedFly);
  element('specimen-count').textContent = `${world.bodies().length} specimen${world.bodies().length === 1 ? '' : 's'}`;
  const recipients = element<HTMLSelectElement>('signal-recipient'), currentRecipient = recipients.value;
  recipients.replaceChildren(new Option('All flies', 'all'), ...world.bodies().map(body => new Option(`${body.fly.id} · ${body.fly.sex}`, body.fly.id)));
  recipients.value = [...recipients.options].some(option => option.value === currentRecipient) ? currentRecipient : 'all';
  element('receptor-drive').textContent = receptorDrive.get(selectedFly) ? 'Stop held receptor drive' : 'Drive 16 sensory neurons · 1 nA';
  element('neuron-info').textContent = 'Select a neuron to inspect its actual membrane state.';
  element<HTMLInputElement>('neuron-id').value = '';
  element('motor-readout').textContent = 'Reading selected brain…';
  element<HTMLCanvasElement>('raster').getContext('2d')?.clearRect(0, 0, 640, 112);
  if (!busy) void updateInspector();
}
async function updateInspector(): Promise<void> {
  const brain = selectedBrain(); if (!brain) return;
  inspectorLoading = true; updateRunControls();
  await inspectorReader.run(async () => {
    const [diagnostics, parameters, modulators, mapping, reproduction, memory] = await Promise.all([
      brain.refreshDiagnostics(),
      pool.request<{ membraneTauMs: number; thresholdMV: number }>('call', { method: 'readParameters', payload: null }, brain.id),
      brain.readModulators(),
      pool.request<{ sensoryCount: number; unknownCount: number; populations: Record<string, number>; unavailableModalities: string[]; features: Record<string, number>; unavailableFeatures: string[]; aversiveRecruitment: string; motor: { label: string; motors: { id: string; channel: string; polarity: string | number }[] } }>('call', { method: 'readMapping', payload: null }, brain.id),
      brain.readReproduction(), brain.auditWeights()
    ]);
    return { description: brain.descriptor(), diagnostics, parameters, modulators, mapping, reproduction, memory };
  }, ({ description, diagnostics, parameters, modulators, mapping, reproduction, memory }) => {
  trainingMemory.set(selectedFly, memory);
  element('badge').textContent = description.badge;
  element('backend-status').textContent = `${description.status} · ${String(diagnostics.engine)}`;
  element('neuron-count').textContent = description.neuronCount.toLocaleString();
  element('edge-count').textContent = Number(diagnostics.edgeCount).toLocaleString();
  element('site-count').textContent = Number(diagnostics.synapseSites).toLocaleString();
  element('memory-bytes').textContent = `${(Number(diagnostics.memoryBytes) / 1048576).toFixed(1)} MiB`;
  element('motor-mapping').textContent = description.mode === 'SCIENTIFIC' ? `${mapping.motor.label} · ${mapping.motor.motors.length} actual motor cells; rate EMA 50 ms / 100 Hz` : String(diagnostics.motorMapping);
  element('mapping-detail').textContent = `${mapping.sensoryCount.toLocaleString()} environmental afferents · ${mapping.unknownCount} unassigned.${description.mode === 'SANDBOX' ? ' Plus 18 separate reproductive receptors: 210 total sensory cells.' : ''} ${Object.entries(mapping.populations).map(([name, count]) => `${name}: ${count.toLocaleString()}`).join(' · ')}${mapping.unavailableModalities.length ? `. Unavailable in this selection: ${mapping.unavailableModalities.join(', ')}. Positive input to an unavailable modality halts visibly.` : '.'}`;
  element('mapping-detail').textContent += ` Selective inputs: ${Object.entries(mapping.features).map(([name, count]) => `${name}: ${count}`).join(' · ')}. Alarm is an experimental stress-odor/CO₂ proxy. ${mapping.unavailableFeatures.length ? `Unavailable: ${mapping.unavailableFeatures.join(', ')}; positive exposure halts visibly.` : 'Selective sensory assignments are experimental.'}`;
  if (description.mode === 'SCIENTIFIC') element('mapping-detail').textContent += ` Experimental aversive input recruitment: ${mapping.aversiveRecruitment}. Alarm/thermal input can recruit mechanical afferents as a coarse proxy. The fixed reverse motor polarity applies to every stimulus, including food.`;
  const motorCells = element('motor-cell-map'); motorCells.replaceChildren();
  for (const cell of mapping.motor.motors) { const row = document.createElement('p'); row.className = 'help'; row.style.overflowWrap = 'anywhere'; row.textContent = `${cell.id} → ${cell.channel} (${cell.polarity})`; motorCells.append(row); }
  element('mode-detail').textContent = description.mode === 'SANDBOX' ? 'Seeded sparse synthetic circuit. Reduced model, provisional motor mapping.' : description.capabilities.includes('scientific-induced-subgraph') ? `Induced FAFB subgraph · ${description.neuronCount.toLocaleString()} retained neurons · assumptions active.` : 'Full detected proofread graph · assumptions active. Measured throughput below.';
  for (const mode of ['SANDBOX', 'SCIENTIFIC'] as Mode[]) { const button = element(mode.toLowerCase()); button.classList.toggle('selected', description.mode === mode); button.setAttribute('aria-pressed', String(description.mode === mode)); }
  if (!element<HTMLInputElement>('neuron-id').value) element<HTMLInputElement>('neuron-id').value = (diagnostics.receptorIds as string[])[0] ?? '';
  element<HTMLInputElement>('tau').value = String(parameters.membraneTauMs); element<HTMLInputElement>('threshold').value = String(parameters.thresholdMV);
  for (const key of ['dopamine', 'octopamine', 'serotonin'] as const) { element<HTMLInputElement>(key).value = String(modulators[key]); element(`${key}-value`).textContent = String(modulators[key]); }
  element<HTMLInputElement>('mating-drive').value = String(reproduction.matingDrive); element('mating-drive-value').textContent = String(reproduction.matingDrive);
  element<HTMLInputElement>('receptivity').value = String(reproduction.receptivity); element('receptivity-value').textContent = String(reproduction.receptivity);
  const poolLabel = (ids: readonly string[]) => `${ids.length} cells (${ids.slice(0, 4).join(', ')}${ids.length > 4 ? ', …' : ''})`;
  element('reproduction-assumptions').textContent = `${reproduction.sourceLabel} State pools: drive ${poolLabel(reproduction.statePools.drive)}; receptivity ${poolLabel(reproduction.statePools.receptivity)}. Input pools: ${Object.entries(reproduction.pools).map(([name, ids]) => `${name}: ${poolLabel(ids)}`).join('; ')}.${reproduction.unavailable.length ? ` Unavailable: ${reproduction.unavailable.join(', ')}.` : ''}`;
  showReproductiveRates(reproduction);
  inspectorLoading = false; updateRunControls();
  }, error => { inspectorLoading = false; updateRunControls(); announce(`Selected brain unavailable: ${String(error)}`); });
}
let pendingMode: Mode | null = null;
let pendingFidelity: 'full' | 'subgraph' = 'full';
function requestMode(mode: Mode, fidelity: 'full' | 'subgraph' = 'full'): void {
  if (busy || (mode === coordinator.mode && (mode !== 'SCIENTIFIC' || fidelity === scientificFidelity))) return;
  pendingMode = mode; pendingFidelity = fidelity;
  const dialog = element<HTMLDialogElement>('mode-dialog'); dialog.returnValue = '';
  element('dialog-title').textContent = fidelity === 'subgraph' ? 'Switch to SCIENTIFIC (subgraph)?' : 'Switch brain mode?';
  dialog.showModal();
}
for (const mode of ['SANDBOX', 'SCIENTIFIC'] as Mode[]) element(mode.toLowerCase()).addEventListener('click', () => {
  requestMode(mode);
});
element('review-lod').addEventListener('click', () => requestMode('SCIENTIFIC', 'subgraph'));
element('keep-full').addEventListener('click', () => { guardrail.dismiss(); element('lod-offer').hidden = true; event('Scientific downgrade declined; full model retained'); });
element('set-guardrail').addEventListener('click', () => {
  try {
    const minRenderFps = Number(element<HTMLInputElement>('min-render-fps').value), minSimulationRatio = Number(element<HTMLInputElement>('min-sim-ratio').value);
    guardrail.configure({ minRenderFps, minSimulationRatio });
    element('guardrail-status').textContent = `${minRenderFps} fps or ${minSimulationRatio.toFixed(2)} s/s · offer after sustained low performance`;
    event('Scientific offer thresholds changed', { minRenderFps, minSimulationRatio });
  } catch (error) { announce(String(error)); }
});
element<HTMLDialogElement>('mode-dialog').addEventListener('close', () => {
  const target = pendingMode; pendingMode = null;
  if (element<HTMLDialogElement>('mode-dialog').returnValue !== 'confirm' || !target) { event('Mode switch cancelled'); return; }
  void mutate(async () => {
    announce('Loading and verifying target baseline…');
    const fidelity = pendingFidelity;
    for (const id of liveBrains().keys()) await archiveNeuralStudy(id);
    try {
      const structuralSexes = [...liveBrains().keys()].map(id => world.bodySnapshot(id).fly.sex); let stagedIndex = 0;
      await coordinator.switchTo(target, true, config.read().seed, { replace: target === coordinator.mode, factory: async (mode, seed) => {
        const brain = await pool.create(mode, seed, 1, mode === 'SCIENTIFIC' ? fidelity : 'full');
        try { await brain.configureReproduction({ sex: structuralSexes[stagedIndex++]!, matingDrive: 0, receptivity: 0 }); return brain; }
        catch (error) { await brain.dispose(); throw error; }
      } });
    } finally {
      const committed = [...coordinator.brains().values()][0]?.descriptor();
      scientificFidelity = committed?.mode === 'SCIENTIFIC' && committed.capabilities.includes('scientific-induced-subgraph') ? 'subgraph' : 'full';
      guardrail.reset(); element('lod-offer').hidden = true;
    }
    courtship.segment(runner.tick, 'Brain mode/fidelity replaced; reproductive state reset');
    world.clearMounts(); birthQueue.clear(); training.clear(); trainingMemory.clear(); trainingErrors.clear(); internalStates.reset(); pauseAfterTraining = false; lineage.segment(runner.tick, coordinator.mode, 'Brain mode/fidelity replaced');
    communication.segment(runner.tick, 'Brain mode/fidelity replaced; neural baselines reset', [...liveBrains().values()][0]!.descriptor().badge);
    receptorDrive.clear(); updateSelection(); await updateInspector(); event(`All brains switched to ${target}; world preserved`, { target }); announce(`${target} ready · world and scent preserved; neural learning reset.`);
  });
});
element('run').addEventListener('click', () => { if (player) return; driver.setPaused(!runner.paused); updateRunControls(); event(runner.paused ? 'Live simulation paused' : 'Live simulation running'); });
element('physical-inputs').addEventListener('change', () => { void mutate(() => { physicalInputsEnabled = element<HTMLInputElement>('physical-inputs').checked; event('Environmental receptor delivery changed', { enabled: physicalInputsEnabled }); announce(physicalInputsEnabled ? 'Physical receptors resample at the next neural boundary.' : 'Environmental delivery disabled; the next snapshot clears held physical currents. Existing neural and passive mechanical state may continue.'); }); });
element('step').addEventListener('click', () => { void runner.stepOne().then(updateRunControls).catch(error => announce(String(error))); });
for (const choice of ['male', 'female', 'random'] as const) element(`spawn-${choice}`).addEventListener('click', () => { void mutate(async () => {
  if (world.bodies().length >= 4) throw new Error('The measured interactive workload supports four independent brains. Remove a specimen first.');
  const sex = choice === 'random' ? random.next() < .5 ? 'male' : 'female' : choice;
  const id = `fly:${nextFly++}`, seed = (config.read().seed + nextFly) >>> 0, brain = await pool.create(coordinator.mode, seed, 1, coordinator.mode === 'SCIENTIFIC' ? scientificFidelity : 'full');
  try { await brain.configureReproduction({ sex, matingDrive: 0, receptivity: 0 }); world.spawn({ id, sex, birthMode: coordinator.mode, structureSeed: seed, position: { x: (random.next() - .5) * .012, y: .0007, z: (random.next() - .5) * .012 } }); coordinator.register(id, brain); }
  catch (error) { await brain.dispose(); throw error; }
  selectedFly = id; updateSelection(); event(`Spawned ${sex} ${id} with independent brain`);
}); });
element('remove-fly').addEventListener('click', () => { void mutate(async () => {
  if (world.bodies().length === 1) throw new Error('Keep at least one brain in this Phase-2 experiment.');
  const id = selectedFly; await archiveNeuralStudy(id); await coordinator.remove(id); world.remove(id); internalStates.reset(id); scent.removeFlyPaint(id); receptorDrive.delete(id); training.delete(id); trainingMemory.delete(id); trainingErrors.delete(id); lastSensorSamples.delete(id); courtship.segment(runner.tick, `Specimen removed: ${id}`); selectedFly = world.bodies()[0].fly.id; communication.segment(runner.tick, `Specimen removed: ${id}`, selectedBrain().descriptor().badge); updateSelection(); event(`Removed ${id}`);
}); });
element<HTMLSelectElement>('fly-select').addEventListener('change', e => { const select = e.target as HTMLSelectElement; if (busy) { select.value = selectedFly; return; } selectedFly = select.value; updateSelection(); });
element('focus').addEventListener('click', () => scene?.focus(selectedFly));
const crushingPanel = new CrushingPanel(document, {
  fly: (part, forceN) => { void mutate(() => { world.damage(selectedFly, part, forceN); event(`Crushed ${selectedFly} ${part}`, { flyId: selectedFly, part, forceN }); }); },
  object: (id, forceN, axis) => { void mutate(() => { const state = crushWorldObject(world, scent, id, forceN, axis); event(`Crushed object ${id}`, { id, forceN, axis, halfExtents: state.halfExtents }); }); }
});
element('place-source').addEventListener('click', () => { extraPlacement = null; placing = !placing; scene?.setPlacing(placing); element('place-source').textContent = placing ? 'Cancel placement' : 'Place source'; element('arena-hint').textContent = placing ? 'Click floor to place selected source' : 'Click to select · drag to orbit'; });
element('paint').addEventListener('click', () => { void mutate(() => { const chemical = element<HTMLSelectElement>('chemical').value; scent.paint(selectedFly, chemical, .02); scent.updateFlyPosition(selectedFly, world.getFly(selectedFly).position); event(`Painted ${selectedFly}: ${chemical}`, { rate: .02 }); }); });
element('remove-paint').addEventListener('click', () => { void mutate(() => { scent.removeFlyPaint(selectedFly); event(`Removed painted chemicals from ${selectedFly}`); }); });
element('barrier').addEventListener('click', () => { void mutate(() => {
  const id = `barrier:${nextSource++}`, position = { x: .003, y: .001, z: -.003 }, halfExtents = { x: .0003, y: .001, z: .002 };
  scent.addBarrier({ id, min: { x: position.x - halfExtents.x, y: 0, z: position.z - halfExtents.z }, max: { x: position.x + halfExtents.x, y: .002, z: position.z + halfExtents.z } });
  world.addObject({ id, position, halfExtents, massKg: 0 }); event('Added shared physics/scent barrier', { id });
}); });
element<HTMLInputElement>('wind').addEventListener('input', e => { windMPS = Number((e.target as HTMLInputElement).value) / 1000; element('wind-value').textContent = `${(windMPS * 1000).toFixed(1)} mm/s`; });
element('wind').addEventListener('change', () => event('Wind changed', { x: windMPS }));
element('receptor-drive').addEventListener('click', () => { void mutate(async () => {
  const flyId = selectedFly, brain = selectedBrain(), diagnostics = await brain.refreshDiagnostics(); const active = !receptorDrive.get(flyId);
  const ids = (diagnostics.receptorIds as string[]).slice(0, 16);
  await brain.stimulate({ tick: diagnostics.tick, currents: active ? ids.map(receptorId => ({ receptorId, currentNA: 1 })) : [] });
  receptorDrive.set(flyId, active); element('receptor-drive').textContent = active ? 'Stop held receptor drive' : 'Drive 16 sensory neurons · 1 nA'; event('Receptor-current experiment changed', { fly: flyId, active, ids }); announce('Receptor snapshot set. Run or step to propagate neural activity.');
}); });
element('reset').addEventListener('click', () => { void mutate(async () => { for (const brain of liveBrains().values()) await brain.resetToBaseline(); training.clear(); trainingMemory.clear(); trainingErrors.clear(); internalStates.reset(); pauseAfterTraining = false; birthQueue.clear(); world.clearMounts(); lineage.segment(runner.tick, coordinator.mode, 'All neural baselines reset'); receptorDrive.clear(); courtship.segment(runner.tick, 'All neural baselines reset'); communication.segment(runner.tick, 'All neural baselines reset', selectedBrain().descriptor().badge); updateSelection(); event('All neural baselines reset; world preserved'); announce('Naive neural baselines restored. Bodies, field, clouds and paint remain.'); }); });
for (const id of ['mating-drive', 'receptivity']) element<HTMLInputElement>(id).addEventListener('input', () => { element(`${id}-value`).textContent = element<HTMLInputElement>(id).value; });
element('apply-reproduction').addEventListener('click', () => { void mutate(async () => {
  const settings = { sex: world.bodySnapshot(selectedFly).fly.sex, matingDrive: Number(element<HTMLInputElement>('mating-drive').value), receptivity: Number(element<HTMLInputElement>('receptivity').value) };
  await selectedBrain().configureReproduction(settings); event('Reproductive physiological inputs changed', { fly: selectedFly, ...settings }); announce('Physiological inputs set. Run to measure the resulting neural activity.');
}); });
element('sex-cue').addEventListener('click', () => { void mutate(() => {
  const body = world.bodySnapshot(selectedFly); scent.paint(selectedFly, body.fly.sex, 1); scent.updateFlyPosition(selectedFly, body.position); event('Sex-associated cue painted', { fly: selectedFly, chemical: body.fly.sex, rate: 1 });
}); });
element('courtship-pair').addEventListener('click', () => { void mutate(async () => {
  if (world.bodies().length > 2) throw new Error('A courtship pair needs two free slots within the four-brain cap. Remove specimens first.');
  const staged: { id: string; sex: 'male' | 'female'; seed: number; brain: WorkerBrainClient; position: { x: number; y: number; z: number } }[] = [];
  try {
    for (const sex of ['female', 'male'] as const) {
      const id = `fly:${nextFly++}`, seed = (config.read().seed + nextFly) >>> 0;
      const brain = await pool.create(coordinator.mode, seed, 1, coordinator.mode === 'SCIENTIFIC' ? scientificFidelity : 'full');
      staged.push({ id, sex, seed, brain, position: { x: sex === 'female' ? -.003 : -.0058, y: .0007, z: .004 } });
      await brain.configureReproduction({ sex, matingDrive: sex === 'male' ? .8 : 0, receptivity: sex === 'female' ? 1 : 0 });
    }
  } catch (error) { await Promise.allSettled(staged.map(item => item.brain.dispose())); throw error; }
  for (const item of staged) {
    world.spawn({ id: item.id, sex: item.sex, birthMode: coordinator.mode, structureSeed: item.seed, position: item.position }); coordinator.register(item.id, item.brain);
    scent.paint(item.id, item.sex, 1); scent.updateFlyPosition(item.id, item.position);
  }
  const lamp = { id: 'courtship-lamp', position: { x: -.004, y: .005, z: .004 }, radius: .015, intensity: 1 };
  sensorEnvironment.setLight(lamp); scene?.setCueMarker(lamp.id, lamp.position, 0xf0deb0);
  selectedFly = staged[1]!.id; updateSelection(); scene?.focus(selectedFly);
  event('Courtship pair placed by operator', { flies: staged.map(({ id, sex, seed, position }) => ({ id, sex, seed, position })), lamp }); announce('Pair placed with separate brains, sex cues and a lamp. Press Run to observe the neural response.');
}); });
function showReproductiveRates(readout: ReproductiveReadout): void {
  const proxy = selectedBrain().descriptor().mode === 'SCIENTIFIC' ? 'source-afferent proxy' : 'neural';
  element('reproduction-values').textContent = `${readout.sex} · ${proxy} drive ${readout.driveHz.toFixed(2)} Hz · ${proxy} receptivity ${readout.receptivityHz.toFixed(2)} Hz. Imposed inputs: ${readout.matingDrive.toFixed(2)} / ${readout.receptivity.toFixed(2)}.`;
}
function showCourtship(): void {
  const stats = courtship.stats(), events = courtship.events();
  element('mating-count').textContent = `${stats.activeMatings} active modeled mating gate${stats.activeMatings === 1 ? '' : 's'} · ${events.filter(entry => entry.kind === 'mating-complete').length} sustained completions retained${stats.dropped ? ` · ${stats.dropped} older observations dropped` : ''}`;
  const list = element('courtship-events'); list.replaceChildren();
  if (!events.length) { const row = document.createElement('li'); row.textContent = 'No courtship observed. Add a pair, then Run.'; list.append(row); }
  for (const entry of events.slice(-5).toReversed()) { const row = document.createElement('li'); row.textContent = `${(entry.tick / 1000).toFixed(3)} s · ${entry.sender ?? 'session'}${entry.recipient ? ` → ${entry.recipient}` : ''} · ${entry.kind.startsWith('mating-') ? 'modeled ' : ''}${entry.kind} · ${recordedModeLabel(entry.mode)}${entry.kind === 'mating-complete' ? ` · ${entry.evidence.durationMs} ms continuous contact` : ''}`; row.title = JSON.stringify(entry); list.append(row); }
}
function recordedModeLabel(mode: string): string { return mode.startsWith('SANDBOX') ? 'SANDBOX' : mode.includes('SCIENTIFIC (subgraph)') ? 'SCIENTIFIC (subgraph)' : mode.startsWith('SCIENTIFIC') ? 'SCIENTIFIC full' : mode; }
const communicationPanel = new CommunicationPanel(element('communication-study'), communication, {
  selectedFly: () => selectedFly, seed: () => config.read().seed, courtshipEvents: () => courtship.events(), courtshipDropped: () => courtship.stats().dropped, announce,
});
function showCommunication(): void { communicationPanel.render(); }
function inspectNeuron(): void {
  const brain = selectedBrain(), id = element<HTMLInputElement>('neuron-id').value.trim();
  void neuronReader.run(() => brain.inspect(id), neuron => {
    element<HTMLInputElement>('neuron-id').value = neuron.id;
    element('neuron-info').textContent = `${neuron.id} · ${neuron.role} · ${neuron.membraneMV.toFixed(3)} mV · ${neuron.silenced ? 'silenced' : 'active'}`;
  }, error => announce(String(error)));
}
element('inspect-neuron').addEventListener('click', inspectNeuron);
element<HTMLInputElement>('neuron-id').addEventListener('input', () => neuronReader.invalidate());
for (const kind of ['stimulate', 'silence'] as const) element(`${kind}-neuron`).addEventListener('click', () => { void mutate(async () => { const id = element<HTMLInputElement>('neuron-id').value.trim(); await selectedBrain().perturb({ kind, id, value: 1, ticks: kind === 'stimulate' ? 100 : 1000 }); event(`Direct neural ${kind} experiment`, { id }); announce('Neural perturbation scheduled. Run or step to execute.'); }); });
element('apply-parameters').addEventListener('click', () => { void mutate(async () => { const payload = { membraneTauMs: Number(element<HTMLInputElement>('tau').value), thresholdMV: Number(element<HTMLInputElement>('threshold').value) }; await pool.request('call', { method: 'setParameters', payload }, selectedBrain().id); event('Explicit uniform dynamics approximation edited', payload); announce('Labeled model parameters changed for selected brain.'); }); });
for (const key of ['dopamine', 'octopamine', 'serotonin'] as const) {
  element<HTMLInputElement>(key).addEventListener('input', e => { element(`${key}-value`).textContent = (e.target as HTMLInputElement).value; });
  element<HTMLInputElement>(key).addEventListener('change', e => { const value = Number((e.target as HTMLInputElement).value); void mutate(async () => { await selectedBrain().setModulators({ [key]: value }); event('Normalized modulator changed', { fly: selectedFly, key, value }); }); });
}
element('export').addEventListener('click', () => {
  event('Development log exported; not a replay'); const url = URL.createObjectURL(new Blob([log.exportJSON()], { type: 'application/json' })); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `brainfly-phase2-events-${config.read().seed}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); announce('Development events downloaded. They do not restore learning or replay neural state.');
});
try {
  scene = createWorldScene(element('viewport'), world, scent, {
    emissions: () => channels.emissions(),
    select: id => { if (busy || player) return; selectedFly = id; updateSelection(); },
    place: position => { void mutate(() => {
      if (extraPlacement) { const entry = worldExtras.add(extraPlacement, `world:${nextSource++}`, position); scene?.setCueMarker(entry.id, entry.position, entry.color); event(`Placed ${extraPlacement}`, entry); return; }
      const kind = element<HTMLSelectElement>('sensor-source').value, id = `source:${nextSource++}`;
      const chemical = kind === 'sugar' ? 'food' : element<HTMLSelectElement>('chemical').value;
      if (kind === 'scent' || kind === 'sugar') scent.emit({ id, chemical, position, emissionPerSecond: .02 });
      if (kind === 'sugar') sensorEnvironment.setSugar({ id, position, radius: .0015, concentration: 10 });
      if (kind === 'light') sensorEnvironment.setLight({ id, position: { ...position, y: .0035 }, radius: .012, intensity: 1 });
      if (kind === 'humidity') sensorEnvironment.setHumidity({ id, position, radius: .004, delta: .5 });
      if (kind === 'heat') sensorEnvironment.setTemperature({ id, position, radius: .004, delta: 15 });
      if (kind === 'vibration') sensorEnvironment.setVibration({ id, position, radius: .004, amplitudeMPS: .03 });
      if (kind !== 'scent' && kind !== 'sugar') scene?.setCueMarker(id, kind === 'light' ? { ...position, y: .0035 } : position, kind === 'light' ? 0xf0deb0 : kind === 'heat' ? 0xda9c78 : 0x8cbccc);
      event(`Placed physical ${kind} cue`, { id, position, chemical: kind === 'scent' || kind === 'sugar' ? chemical : null });
    }); }
  });
} catch (error) { viewportFailed = true; announce(`WebGL viewport unavailable: ${String(error)}`); }
element('viewport').addEventListener('viewport-error', e => { viewportFailed = true; announce((e as CustomEvent<string>).detail); });
let lastUpdate = 0, lastRegionUpdate = 0, inspecting = false, readingRegions = false;
type RasterView = { events: { tick: number; index: number }[]; trackedCount: number; droppedEvents: number };
const rasterSelection = new ObservedRasterSelection<WorkerBrainClient>();
element('raster').addEventListener('click', e => {
  if (busy || inspectorLoading) return;
  const canvas = element<HTMLCanvasElement>('raster'), mouse = e as MouseEvent;
  const index = rasterSelection.pick(selectedBrain(), mouse.offsetX / canvas.clientWidth, mouse.offsetY / canvas.clientHeight, canvas.width, canvas.height);
  if (index === null) { announce('Click an observed spike, or enter an exact neuron ID in the inspector.'); return; }
  element<HTMLInputElement>('neuron-id').value = `neuron:${index}`; inspectNeuron();
});
async function refreshActivity(): Promise<void> {
  if (inspecting || busy) return; inspecting = true;
  const brain = selectedBrain();
  try { await activityReader.run(async () => {
    const [motors, raster, reproduction] = await Promise.all([brain.readMotor(), pool.request<RasterView>('call', { method: 'readRaster', payload: null }, brain.id), brain.readReproduction()]);
    return { motors, raster, reproduction };
  }, ({ motors, raster, reproduction }) => {
    showReproductiveRates(reproduction);
    const max = Math.max(...Object.values(motors).map(Math.abs)); element('motor-readout').textContent = `Largest motor channel: ${max.toFixed(3)}`;
    const canvas = element<HTMLCanvasElement>('raster'), context = canvas.getContext('2d')!;
    context.fillStyle = '#111a14'; context.fillRect(0, 0, canvas.width, canvas.height);
    const end = raster.events.at(-1)?.tick ?? 0, start = Math.max(0, end - 1000);
    rasterSelection.publish(brain, raster, start);
    context.strokeStyle = '#2e3d2d'; context.lineWidth = 1;
    for (let i = 0; i < 5; i++) { const x = i * canvas.width / 4; context.beginPath(); context.moveTo(x, 0); context.lineTo(x, canvas.height); context.stroke(); }
    context.fillStyle = '#b6d99c';
    for (const spike of raster.events) if (spike.tick >= start) context.fillRect((spike.tick - start) / 1000 * canvas.width, spike.index / raster.trackedCount * canvas.height, 2, 1);
    element('neural-label').textContent = `${raster.trackedCount.toLocaleString()} neurons · exact spike ticks ${start}–${end}${raster.droppedEvents ? ' · bounded history' : ''}`;
    canvas.setAttribute('aria-label', `Observed spike raster for ${selectedFly}, ${raster.trackedCount} neurons. Click an observed spike to inspect its neuron, or use the exact ID input.`);
  }, error => { element('neural-label').textContent = `Activity observer unavailable: ${String(error)}`; }); }
  finally { inspecting = false; }
}
function frame(now: number): void {
  if (player) {
    const previous = player.index;
    const state = player.updateView(now);
    if (scene && state.bodies && scene.render(state as unknown as RecordedScene)) meter.sample(now);
    if (player.index !== previous) playbackMeter.sample(now);
    const recordedCount = (state as unknown as RecordedScene).bodies.length;
    element('specimen-count').textContent = `${recordedCount} recorded specimen${recordedCount === 1 ? '' : 's'}`;
    element('badge').textContent = player.frame()?.mode ?? 'Replay';
    renderReplayPanel();
    const frame = player.frame(), spikes = frame?.spikes ?? [];
    element('replay-spikes').textContent = `${spikes.length} recorded neural ticks in this frame · ${spikes.reduce((sum, tick) => sum + Object.values(tick.flies).reduce((count, ids) => count + ids.length, 0), 0).toLocaleString()} actual spike events. Live simulation paused.`;
    element('fps').textContent = `${meter.fps?.toFixed(1) ?? 'Measuring'} fps · playback display`;
    const canvas = element<HTMLCanvasElement>('raster'), context = canvas.getContext('2d')!;
    context.clearRect(0, 0, canvas.width, canvas.height); context.fillStyle = '#b6d99c';
    const first = spikes[0]?.tick ?? frame?.tick ?? 0, last = spikes.at(-1)?.tick ?? first;
    const fly = spikes.some(spike => Object.hasOwn(spike.flies, selectedFly)) ? selectedFly : Object.keys(spikes[0]?.flies ?? {})[0];
    const counts = state.brains as Record<string, { neuronCount: number }> | undefined, count = fly ? counts?.[fly]?.neuronCount ?? 139255 : 1;
    for (const spike of spikes) for (const index of spike.flies[fly ?? ''] ?? []) context.fillRect((spike.tick - first) / Math.max(1, last - first) * (canvas.width - 2), index / count * canvas.height, 2, 1);
    element('neural-label').textContent = `Recorded ${fly ?? 'no fly'} spike indices · exact ticks ${first}–${last}`;
    return;
  }
  const rendered = scene?.render() ?? false;
  if (rendered) meter.sample(now); else if (scene) viewportFailed = true;
  const readyNeural = neuralFrame?.globalTick === runner.tick ? neuralFrame.packet : null;
  const captured = captureRenderedState(recorder, rendered && !!readyNeural && !busy && !replayLoading, () => ({ tick: runner.tick, wallMs: now, mode: selectedBrain().descriptor().badge, state: {
    bodies: world.bodies(), objects: world.objectStates(), particles: scent.particles(), sources: scent.sources(), chemicals: scent.chemicals(), mounts: world.mounts(), markers: scene?.cueSnapshot() ?? [],
    scent: scent.snapshot(), sensorSources: sensorEnvironment.sources(), internalStates: internalStates.snapshot(), worldExtras: worldExtras.entries(), physicalInputsEnabled,
    courtship: courtship.events(), eggs: lineage.eggs(), lineage: lineage.lineage(), communication: communication.records().slice(-64), brains: Object.fromEntries([...liveBrains()].map(([id, brain]) => [id, brain.descriptor()])),
    neuralMetadata: readyNeural!.metadata, neural: { schema: readyNeural!.schema, brains: readyNeural!.brains }, communicationEmissions: channels.emissions(),
  } }));
  if (captured) neuralFrame = null;
  if (recorder.active && rendered) neuralCaptureRequested = true;
  if (now - lastUpdate > 250) {
    renderSessionPanels();
    element('sim-time').textContent = (runner.tick / 1000).toFixed(3); element('backlog').textContent = `${runner.backlogMs.toFixed(0)} ms`;
    element('fps').textContent = viewportFailed ? 'Unavailable' : meter.fps === null ? 'Measuring…' : `${meter.fps.toFixed(1)} fps ${runner.paused ? '· idle' : '· live'}`;
    element('neural-rate').textContent = runner.paused ? 'Paused' : `${runner.neuralTicksPerSecond.toFixed(0)} ticks/s`;
    element('sim-rate').textContent = runner.paused ? 'Paused' : `${runner.simulatedSecondsPerWallSecond.toFixed(3)} s/s`;
    element('batch-latency').textContent = `${runner.stepLatencyMs.toFixed(1)} ms · last batch`;
    scene?.adaptRendering(now, meter.fps, !document.hidden && !busy && !replayLoading);
    const rendering = scene?.performance();
    if (rendering) {
      element('render-detail').textContent = `${rendering.renderMs.toFixed(1)} ms · ${rendering.drawCalls} calls · ${rendering.renderQuality} · ${rendering.pixelRatio.toFixed(2)}×`;
      element('render-detail').title = `${rendering.triangles.toLocaleString()} triangles, ${rendering.points} points, ${rendering.geometries} geometries · shadows ${rendering.shadows ? 'on' : 'off'} · ${rendering.qualityReason} · ${rendering.vendor} / ${rendering.renderer}`;
      element('render-detail').dataset.profile = JSON.stringify(rendering);
    }
    element('frame-driver').textContent = `${renderLoop.fallbackActive ? 'Visible fallback' : 'Browser RAF'} · ${meter.p95FrameMs?.toFixed(0) ?? '—'} ms`;
    element('frame-driver').title = `Last browser animation callback interval: ${renderLoop.animationIntervalMs.toFixed(1)} ms. Fps counts actual scene draws; simulation remains fixed-tick.`;
    element('lod-offer').hidden = !guardrail.observe({ nowMs: now, fullScientific: coordinator.mode === 'SCIENTIFIC' && scientificFidelity === 'full', running: !runner.paused && !busy, renderFps: meter.fps, simulationRatio: runner.simulatedSecondsPerWallSecond });
    element('spike-count').textContent = `${runner.spikeCount.toLocaleString()} spikes in last neural tick`;
    const stats = scent.stats(); element('particles-count').textContent = stats.activeParticles.toLocaleString(); element('field-mass').textContent = `${stats.activeMass.toFixed(4)} a.u.`;
    const chemical = element<HTMLSelectElement>('chemical').value; const concentration = scent.sampleScent(world.getFly(selectedFly).position).concentration[chemical] ?? 0;
    element('sample-scent').textContent = `${concentration.toExponential(2)} a.u./m³`;
    const sampled = lastSensorSamples.get(selectedFly);
    if (sampled) element('sensor-values').textContent = `${physicalInputsEnabled ? 'Last delivered observation' : 'Delivery disabled; last observation'}: ${SENSORY_MODALITIES.map(name => { const value = sampled.levels[name] ?? 0; return `${name} ${typeof value === 'number' ? value.toFixed(2) : `${value.left.toFixed(2)}/${value.right.toFixed(2)}`}`; }).join(' · ')}. Selective: ${SENSORY_FEATURES.map(name => { const value = sampled.features[name] ?? 0; return `${name} ${typeof value === 'number' ? value.toFixed(2) : `${value.left.toFixed(2)}/${value.right.toFixed(2)}`}`; }).join(' · ')}`;
    showCourtship(); showCommunication(); updateRunControls(); void refreshActivity(); lastUpdate = now;
  }
  if (now - lastRegionUpdate >= 1000 && !busy && !readingRegions) { lastRegionUpdate = now; void refreshRegionRates(); }
  if (now - lastNeuralStudyRead >= 1000) { lastNeuralStudyRead = now; void refreshNeuralStudy(); }
}
async function refreshRegionRates(): Promise<void> {
  readingRegions = true; const brain = selectedBrain();
  try { await regionReader.run(() => pool.request<RegionRateReport | null>('call', { method: 'readRegionRates', payload: null }, brain.id), report => {
    const body = element('region-rates'); body.replaceChildren();
    if (!report) { element('region-status').textContent = 'SANDBOX has synthetic populations; no anatomical region assignment is claimed.'; return; }
    element('region-status').textContent = `${report.totalNeurons.toLocaleString()} ${report.scope === 'selection' ? 'retained' : 'full-graph'} neurons · ${(report.durationMs / 1000).toFixed(3)} neural s · ${report.totalSpikes.toLocaleString()} exact spikes`;
    for (const region of report.regions) {
      const row = document.createElement('tr');
      for (const value of [region.name, region.neuronCount.toLocaleString(), region.spikeCount.toLocaleString(), region.meanHz.toFixed(3)]) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell); }
      body.append(row);
    }
  }, error => { element('region-status').textContent = `Regional observer unavailable: ${String(error)}`; }); }
  finally { readingRegions = false; }
}
function renderSessionPanels(): void {
  const eggs = lineage.eggs(), links = lineage.lineage().links;
  element('lineage-summary').textContent = `${eggs.filter(egg => egg.state !== 'hatched').length} eggs · ${eggs.filter(egg => egg.state === 'hatched').length} naive offspring hatched · ${links.length} parent links · cap ${lineage.settings().maxPopulation}`;
  const rows = element('lineage-events'); rows.replaceChildren();
  for (const entry of lineage.events().slice(-6).toReversed()) { const row = document.createElement('li'); row.textContent = `${(entry.tick / 1000).toFixed(3)} s · ${entry.kind} · ${entry.child ?? entry.egg ?? entry.mother ?? ''} · ${entry.birthMode} · ${entry.reason}`; rows.append(row); }
  for (const link of links.slice(-8)) { const row = document.createElement('li'); row.textContent = `${link.parent} → ${link.child} · ${link.birthMode} · structural seed ${link.structureSeed}`; rows.append(row); }
  renderTrainingPanel();
  renderReplayPanel();
}
element('apply-lineage').addEventListener('click', () => { void mutate(() => { lineage.configure({ clutchSize: Number(element<HTMLInputElement>('clutch-size').value), mutationRate: Number(element<HTMLInputElement>('mutation-rate').value), maxPopulation: Number(element<HTMLInputElement>('population-cap').value) }); birthQueue.clear(); event('Reproduction limits changed', lineage.settings()); renderSessionPanels(); }); });
async function startTraining(probe: boolean): Promise<void> {
  let armed = false;
  await mutate(async () => {
    const flyId = selectedFly, brain = selectedBrain(); trainingErrors.delete(flyId);
    try {
      const diagnostics = await brain.refreshDiagnostics();
      const protocol = await brain.buildTrainingProtocol(trainingPanel.controls(), probe);
      const entry = training.get(flyId) ?? { session: new SessionTraining(brain, { flyId, tickMs: 1, readTick: () => brain.diagnostics!.tick }), startGlobal: 0, startTick: 0, isolated: true };
      entry.isolated = trainingPanel.isolated();
      await entry.session.startProtocol({ ...protocol, isolated: entry.isolated, tick: diagnostics.tick });
      entry.startGlobal = runner.tick; entry.startTick = diagnostics.tick; training.set(flyId, entry);
      trainingMemory.set(flyId, await brain.auditWeights());
      event('Training protocol started', { fly: flyId, cue: protocol.cue, cueType: protocol.cueType, intensity: protocol.intensity, outcome: protocol.outcome, reward: protocol.reward, dopamine: protocol.dopamine, windowTicks: protocol.windowTicks, washoutTicks: protocol.washoutTicks, isolated: entry.isolated, environmentalInputs: physicalInputsEnabled, heldReceptorDrive: receptorDrive.get(flyId) ?? false });
      pauseAfterTraining = true; armed = true;
    } catch (error) { trainingErrors.set(flyId, String(error)); throw error; }
  });
  if (armed && !player && !runner.failed) { driver.setPaused(false); updateRunControls(); announce('Trial running on exact neural time; it pauses after measurement and reinforcement.'); }
  renderTrainingPanel();
}
element('train-cue').addEventListener('click', () => { void startTraining(false); });
element('test-cue').addEventListener('click', () => { void startTraining(true); });
element('training-focus').addEventListener('click', () => scene?.focus(selectedFly));
element('reset-training-memory').addEventListener('click', () => { void mutate(async () => {
  const id = selectedFly, brain = selectedBrain(), entry = training.get(id);
  if (entry) await entry.session.reset(); else await brain.resetToBaseline();
  training.delete(id); trainingErrors.delete(id); trainingMemory.set(id, await brain.auditWeights());
  internalStates.reset(id);
  receptorDrive.delete(id); pauseAfterTraining = [...training.values()].some(other => other.session.pending()); birthQueue.clear(); world.clearMounts();
  courtship.segment(runner.tick, `Memory reset: ${id}`); communication.segment(runner.tick, `Memory reset: ${id}`, brain.descriptor().badge);
  event('Selected fly memory reset to naive baseline', { fly: id }); updateSelection(); renderTrainingPanel();
  announce('Selected fly forgot its training: naive working weights, neural state and empty trial curves.');
}); });
element('record-session').addEventListener('click', () => { void mutate(() => { recording = null; replayError = null; replayVerification = null; neuralFrame = null; recorder.start(config.read().seed, performance.now()); announce('Recording every live brain with stored world frames, actual motor outputs and exact spike ticks. Capture stops visibly at its RAM budget.'); }); });
element('stop-recording').addEventListener('click', () => { recording = recorder.stop(); renderSessionPanels(); });
function installReplay(candidate: StateRecording): void {
  validateSceneRecording(candidate);
  const replacement = new StatePlayer(candidate);
  replacement.setFPS(Number(element<HTMLSelectElement>('playback-fps').value));
  recording = candidate; player = replacement; replayError = null; replayVerification = null; playbackMeter = new RenderMeter();
  element('workspace').classList.add('playback'); updateRunControls();
}
function openReplay(): void {
  void mutate(() => { try { installReplay(recording ?? recorder.stop()); } catch (error) { replayError = String(error); throw error; } });
}
element('open-replay').addEventListener('click', openReplay);
element('play-replay').addEventListener('click', () => { playbackMeter = new RenderMeter(); player?.play(); });
element('pause-replay').addEventListener('click', () => player?.pause());
element('step-replay').addEventListener('click', () => player?.step());
element('replay-first').addEventListener('click', () => { player?.seek(0); renderReplayPanel(); });
element('replay-back').addEventListener('click', () => { if (player) player.seek(Math.max(0, player.index - 1)); renderReplayPanel(); });
element('exit-replay').addEventListener('click', () => { player = null; element('workspace').classList.remove('playback'); element('replay-status').textContent = 'Playback closed. Live simulation remains paused.'; updateSelection(); updateRunControls(); });
element('replay-scrub').addEventListener('input', () => { if (player) { player.pause(); player.seek(Number(element<HTMLInputElement>('replay-scrub').value)); } });
element('playback-fps').addEventListener('change', () => player?.setFPS(Number(element<HTMLSelectElement>('playback-fps').value)));
element('verify-replay').addEventListener('click', () => { const source = player?.recording ?? recording ?? recorder.stop(); replayVerification = verifyRecording(source); renderReplayPanel(); });
element('export-recording').addEventListener('click', () => { recording ??= recorder.stop(); const url = URL.createObjectURL(new Blob([JSON.stringify(recording)], { type: 'application/json' })), link = document.createElement('a'); link.href = url; link.download = `brainfly-recording-${config.read().seed}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
function downloadRecording(blob: Blob, extension: string): void {
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url; link.download = `brainfly-recording-${(player?.recording ?? recording)?.seed ?? config.read().seed}.${extension}`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
element('export-recording-csv').addEventListener('click', () => {
  try { const source = player?.recording ?? recording; if (!source) throw new Error('Stop a recording before exporting.');
    downloadRecording(new Blob(sceneRecordingCSV(source), { type: 'text/csv' }), 'csv');
    replayExportStatus = 'Session CSV exported: every stored world and all-brain neural channel, exact spikes, actual motors and recorded inputs. Numeric states use exact binary encoding.';
  } catch (error) { replayError = String(error); }
  renderReplayPanel();
});
element('cancel-recording-video').addEventListener('click', () => videoExportController?.abort());
element('export-recording-video').addEventListener('click', () => { void exportRecordedVideo(); });
async function exportRecordedVideo(): Promise<void> {
  if (busy || replayLoading || videoExportController || recorder.active) return;
  const source = player?.recording ?? recording; if (!source) return;
  busy = true; driver.setPaused(true); player?.pause();
  videoExportController = new AbortController(); replayError = null;
  replayExportStatus = 'Preparing isolated stored-state video renderer…'; updateRunControls();
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-10000px;top:0;width:960px;height:540px;pointer-events:none';
  host.setAttribute('aria-hidden', 'true'); document.body.append(host);
  let exportScene: ReturnType<typeof createWorldScene> | null = null;
  try {
    await runner.settle();
    if (videoExportController.signal.aborted) throw new Error('Video export cancelled.');
    exportScene = createWorldScene(host, world, scent, { select: () => {}, place: () => {} });
    // ResizeObserver prepares the separate canvas; preparation must also finish
    // when a hidden or starved browser withholds animation callbacks.
    await new Promise<void>(resolve => setTimeout(resolve, 100));
    if (videoExportController.signal.aborted) throw new Error('Video export cancelled.');
    const sceneCanvas = host.querySelector('canvas')!, output = document.createElement('canvas');
    output.width = 960; output.height = 652;
    const context = output.getContext('2d'); if (!context) throw new Error('Video composition canvas unavailable.');
    const fps = Number(element<HTMLSelectElement>('playback-fps').value);
    const result = await exportSceneVideo(output, source, (state, storedFrame) => {
      if (!exportScene!.render(state as unknown as RecordedScene)) return false;
      context.fillStyle = '#111616'; context.fillRect(0, 0, output.width, output.height);
      context.drawImage(sceneCanvas, 0, 0, 960, 540);
      context.fillStyle = '#e1e8dc'; context.font = '16px system-ui';
      context.fillText(`Stored scene playback · ${fps} fps requested · captured at ${source.captureRenderFPS.toFixed(2)} fps`, 16, 564);
      context.fillText(`Frame ${storedFrame.index + 1}/${source.frameCount} · neural tick ${storedFrame.tick} · seed ${source.seed}`, 16, 588);
      context.fillText(storedFrame.mode, 16, 612);
      context.fillText(`Recorded ${source.capturedAt}`, 16, 636);
      return true;
    }, { fps, signal: videoExportController.signal, onProgress: progress => {
      replayExportStatus = `Encoding stored frames ${progress.framesSubmitted}/${progress.totalFrames}. Live neurons and physics remain paused.`; renderReplayPanel();
    } });
    downloadRecording(result.blob, 'webm');
    replayExportStatus = `WebM exported: ${result.framesSubmitted} stored frames submitted at ${result.measuredSubmissionFPS.toFixed(1)} fps; ${result.requestedFPS} fps requested, ${result.captureRenderFPS.toFixed(1)} fps original capture. Browser codec timing is not certified.`;
  } catch (error) { replayError = String(error); replayExportStatus = 'No video exported.'; }
  finally { exportScene?.dispose(); host.remove(); videoExportController = null; busy = false; updateRunControls(); }
}
element('import-recording').addEventListener('change', () => { void (async () => {
  try { const file = element<HTMLInputElement>('import-recording').files?.[0]; if (!file) return; replayLoading = true; updateRunControls(); driver.setPaused(true); await runner.settle(); if (file.size > 256 * 1024 * 1024) throw new Error('Recording exceeds 256 MiB import limit.'); const candidate = JSON.parse(await file.text()) as StateRecording; driver.setPaused(true); await runner.settle(); installReplay(candidate); }
  catch (error) { replayError = `Playback load failed: ${String(error)}`; announce(replayError); }
  finally { replayLoading = false; element<HTMLInputElement>('import-recording').value = ''; updateRunControls(); }
})(); });
element('start-neural-recording').addEventListener('click', () => { void mutate(async () => {
  neuralStudyError = null;
  neuralStudyGeneration++; archivedNeuralGenerations.delete(selectedBrain());
  const status = await selectedBrain().startNeuralRecording({ snapshotEveryTicks: Number(element<HTMLSelectElement>('neural-recording-cadence').value), maxBytes: Number(element<HTMLSelectElement>('neural-recording-budget').value) });
  neuralStatuses.set(selectedFly, status); archivedNeuralStudies.delete(selectedFly); renderNeuralStudy();
  event('Full-population neural study started', { fly: selectedFly, ...status });
}); });
element('stop-neural-recording').addEventListener('click', () => { void mutate(async () => {
  neuralStudyGeneration++;
  const status = await selectedBrain().stopNeuralRecording(); if (status) neuralStatuses.set(selectedFly, status); renderNeuralStudy();
}); });
async function exportNeuralStudy(format: 'json' | 'csv'): Promise<void> {
  if (busy) return; busy = true; driver.setPaused(true); updateRunControls();
  try {
    await runner.settle(); neuralStudyError = null;
    const source = element<HTMLSelectElement>('neural-export-source').value;
    const current = source === 'live' ? await selectedBrain().readNeuralRecordingStatus() : null;
    const archived = source === 'live' ? null : neuralStudyArchive[Number(source)];
    const study = archived?.study ?? (current ? await selectedBrain().exportNeuralRecording() : archivedNeuralStudies.get(selectedFly));
    if (!study) throw new Error('Capture and stop a neural study before exporting.');
    const parts = format === 'json' ? [neuralRecordingJSON(study)] : neuralRecordingCSV(study);
    const url = URL.createObjectURL(new Blob(parts, { type: format === 'json' ? 'application/json' : 'text/csv' })), anchor = document.createElement('a');
    anchor.href = url; anchor.download = `brainfly-neural-${(archived?.flyId ?? selectedFly).replaceAll(':', '-')}-${study.metadata.mode.toLowerCase()}-${study.metadata.startTick}.${format}`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000); announce(`Neural ${format.toUpperCase()} downloaded: ${study.metadata.neuronCount.toLocaleString()} neurons, exact ticks and recorded weight changes.`);
  } catch (error) { neuralStudyError = String(error); announce(neuralStudyError); }
  finally { busy = false; updateRunControls(); }
}
element('export-neural-json').addEventListener('click', () => { void exportNeuralStudy('json'); });
element('export-neural-csv').addEventListener('click', () => { void exportNeuralStudy('csv'); });
element('neural-export-source').addEventListener('change', renderNeuralStudy);
element('discard-neural-archive').addEventListener('click', () => {
  if (busy) return; const index = Number(element<HTMLSelectElement>('neural-export-source').value);
  if (!Number.isInteger(index) || !neuralStudyArchive[index]) return;
  const removed = neuralStudyArchive.splice(index, 1)[0]!;
  if (archivedNeuralStudies.get(removed.flyId) === removed.study) archivedNeuralStudies.delete(removed.flyId);
  element<HTMLSelectElement>('neural-export-source').value = 'live'; renderNeuralStudy();
});
const renderLoop = new ResponsiveRenderLoop({ draw: frame, minimumFrameMs: () => player ? 15 : 25 });
document.addEventListener('visibilitychange', () => { if (document.hidden) { driver.setPaused(true); updateRunControls(); event('Simulation paused: tab hidden'); } });
addEventListener('pagehide', () => { driver.dispose(); renderLoop.dispose(); scene?.dispose(); pool.close(); });
addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
updateSelection(); updateRunControls(); event('Phase 8 tools initialized: volatile training and full neural studies', { seed: config.read().seed }); driver.start(); renderLoop.start();
