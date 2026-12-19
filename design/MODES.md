# Modes — pre-code decisions, 2026-10-21

Historical status at 2026-10-21 pre-code design: Phase 1 contracts; no earlier code imported. See the dated Phase 2 supplements below for current backend availability and the authorized 20 fps target.

## SANDBOX circuit
Exactly **4,096 synthetic LIF neurons**, not a FlyWire subgraph or a whole-brain model.

| Population | Count |
| --- | ---: |
| Receptors: olfactory 64, visual 64, gustatory 16, mechano 16, auditory 16, hygro 8, thermo 8 | 192 |
| Antennal lobe: projection 64, inhibitory local 32 | 96 |
| Kenyon cells | 3,072 |
| Mushroom-body outputs | 64 |
| Dopaminergic 32, other modulatory 16 | 48 |
| Navigation / central-complex-inspired | 384 |
| Descending | 192 |
| Motor | 48 |
| Total | 4,096 |

Architecture: sensory → projection/MB/navigation → descending → motor. Aso 2014 supplies MB organization; Caron 2013 PN/KC convergence; Hulse 2021 navigation motifs; Shiu 2024 LIF modeling precedent. See SOURCES.md. Exact counts, seeded sparse connectivity, multisensory extensions and motor mapping are engineering hypotheses. No source prescribes this circuit. No behavior lookup or animation state machine.

Omissions: most visual circuitry, complete lateral horn/central complex, morphology/compartments, full nerve cord and peripheral sensors/motor units, electrical synapses, detailed biophysics and validated sex-specific circuitry. Courtship/communication/reproduction still require empirical neural-path evidence. Current target 20 render fps with documented several-fly workload; not a measurement. The former 30 fps target was amended by the user on 2026-10-22.

## SCIENTIFIC performance and data
**Measured full-connectome fps: unavailable / not benchmarked.** A numerical expected measured fps cannot honestly be supplied before implementation and local data loading. Engineering expectation: neural throughput likely constrains performance on six-to-eight CPU cores with 16–32 GB RAM; low confidence, no real-time guarantee. Host inventory: Ryzen 5 3600 / Radeon RX 6500 XT, not a benchmark.

Measure render fps, neural ticks/s, simulated seconds/wall second, step latency p50/p95, memory and worker stalls separately. Rendering an unchanged scene quickly does not establish simulation speed. Shell renders measured fps with neural throughput marked stub/unavailable. Phase 2 benchmark must include hardware/browser/GPU API, release/hash, timestep, fly count, workload and sample duration. A synthetic benchmark is not full-FlyWire performance.

Intended pin: 2024 FAFB materialization 783, 139,255 neurons, approximately 54.5M chemical synapse sites. Distinguish sites from aggregated directed connections and filtered tables. Verify actual file counts, hashes, licenses and ID mappings. Full means all release neurons/connections, not a selected subgraph. Female brain is not a full male/female CNS; missing peripheral/male mapping stays labeled. No silent dataset substitution.

## BrainBackend v1
TypeScript async worker-facing methods with structured-clone DTOs: initialize baseline/seed; stimulate declared receptors; step integer fixed ticks; read motors; read/write dopamine/octopamine/serotonin; inspect neurons/activity ranges; logged experimental stimulation/silencing; apply plasticity; reset baseline; dispose. No working-array access, no restore/import method. Baseline immutable; weights private RAM only. Separate recording adapter reads historical checkpoints for replay/verification, never live restoration.

Factory/coordinator chooses implementation. World/body/scent/sensory/motor/comms/reproduction/training use the shared API only. UI gets generic descriptors/capabilities, not concrete backend class checks. Explicit readiness/errors prevent silent fallback to dummy motors. Stub outputs are always marked stub.

## Switching transaction
Confirmation: 'Switching brain modes resets all learned weights. Continue?'
Cancel changes nothing. Accept pauses at tick boundary, stages fresh target baseline backends for every fly, then commits atomically. Failure disposes staged backends and retains old handles/world unchanged. Dispose old brains after commit. Never translate weights or retain inactive learning buffers. Log seed/tick/IDs/target descriptor/structure provenance. World objects/transforms, scent/clouds, paint and structural lineage persist. Learning curves reset/segment.

Offspring inherit only structure in birth mode. SANDBOX-born flies have no full-connectome counterpart. Assigning them a full female baseline later must be labeled a proxy, not an inherited reconstruction. Low scientific throughput offers, never forces, a reduced subgraph; accepted change resets learning and displays 'SCIENTIFIC (subgraph)' with exact retained counts.

## Display invariants and gate dependency
- Real SANDBOX badge: 'SANDBOX — reduced circuit, not a whole-brain model.'
- Real full badge: 'SCIENTIFIC — full connectome, assumptions active (see Assumptions panel).'
- Phase 1 doubles: 'SANDBOX CONTRACT STUB — no neural simulation' / 'SCIENTIFIC CONTRACT STUB — no connectome loaded'. Never production badges on doubles.
- Live measured render fps always visible, no target substituted. Neural throughput unavailable until real execution.
- B0 requires real backends before Phase 1 ends, but Phase 2 builds them. Scaffold/stubs can be verified now; combined Phase-1/B0 gate stays open until Phase 2 real B0.5 passes. Double tests are contract-shape evidence only. No Phase 3 integration while open.

## Phase 2 implementation supplement — recovered 2026-10-22

This supplement supersedes only the historical availability statements above. Frozen BrainBackend v1 signatures and switching rules remain unchanged.

Both production backend classes now exist in src/brain/backends.ts: SANDBOX is the planned 4,096-cell synthetic graph; SCIENTIFIC loads every neuron and directed connection in the pinned full published proofread FAFB 783 graph. The baseline manifest reports 139,255 neurons / 15,091,983 directed pairs / 54,492,922 chemical sites. graph.bin SHA-256 bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c was rechecked on resume.

Both execute a homogeneous single-compartment CPU reference LIF solver, using sparse outgoing-edge propagation after spikes. Every neuron still advances at each fixed tick. The integrated application hosts neural work in a Web Worker; the saved independent benchmark used native Node's main thread. **No GPU/WASM acceleration is implemented by this reference solver.** The original short one-fly headless measurements are preserved at LOGS/phase2-full-benchmark.json; they are neural throughput, not browser render fps. Browser measurements and the documented SANDBOX several-fly 20 fps load gate remain unchecked until current integration review records them.

SCIENTIFIC default body channels are intentionally **zero**. All 106 annotation-labeled motor cells remain simulated; an anatomically validated channel mapping has not been supplied. The 1,303 descending cells are not substituted for motors. Sensory afferent labels are provisional experimental input entry points, not completed Phase 3 sensory calibration. A female graph assigned to a male body is a disclosed proxy. Body meshes and annotation anchor scatter are not FlyWire morphology; full skeleton acquisition is open.

The recovered tests separate: (a) real SANDBOX shared stimulus/motor/plasticity/reset execution; (b) a clearly labeled three-cell SCIENTIFIC development fixture for motor-interface causality; and (c) actual complete-data scientific execution with count/hash/ID checks, spiking, private working-weight change and exact baseline reset, with zero body channels asserted. A fixture pass cannot establish complete scientific body mapping, and the combined B0/Phase 2 end gate remains open during resumed browser validation.

Worker integration uses request IDs, per-tick acknowledged motor frames and a coupled runner that advances world time only after neural acknowledgement. A 120-second timeout now terminates the worker and rejects outstanding work; continuing from a possibly partial neural tick is forbidden. The defect fix and runtime-review regression were recovered before this resume; final build/browser validation and fix commit are pending. Reset keeps the global tick but clears neural/learning/input/modulator/perturbation state; world, scent and paint remain external and persist. No replay implementation or learned-state import was added.

## Authorized target amendment — 2026-10-22 (Asia/Riyadh)

The user's new SANDBOX target is **20 measured rendered fps**, replacing the former 30 fps requirement in PLAN, B0.2, Phase 2 and Phase 6. This is an authorized acceptance-threshold change, not a new measurement or a simulation-speed multiplier. SCIENTIFIC retains no fixed fps target and must report measured render fps, neural ticks/s and simulated/wall-time ratio honestly.

Historical in-app-browser profiles remain unchanged: about 1 rendered fps with the recorded workloads, despite much higher neural tick throughput. Those observations were gathered under the former 30 fps target and do not establish the new 20 fps pass. The root agent must measure the current several-fly browser workload and log its browser/hardware, duration, active plume/drive/body count, render rate, neural rate and stalls before closing PERF-003.

The Phase 2 performance workload uses implemented features; communication/training are still Phase 5. The amended 20 fps target must be checked again under the later complete workload at Phase 6. Full scientific graph scope, zero unmapped scientific body channels, private RAM learning and no skipped neural/world ticks remain unchanged.

## Explicit SCIENTIFIC fidelity and offer transaction — 2026-10-22

A real induced scientific subgraph is now implemented separately from SANDBOX. Default retained size: **4,096 source neurons, 324,441 directed pairs, 2,651,979 chemical sites**, versus complete parent **139,255 / 15,091,983 / 54,492,922**. It preserves source IDs, transmitters/roles and every induced source connection/site count. The deterministic **role-neighborhood-v1** selection and its bias are disclosed in SOURCES/ASSUMPTIONS. It is an engineering LOD, not an equivalent whole-brain model.

Fidelity is a supplemental runtime choice while BrainBackend mode remains SCIENTIFIC. Descriptor badge **SCIENTIFIC (subgraph)** and exact retained/parent counts must be visible; full selection restores **SCIENTIFIC — full connectome, assumptions active (see Assumptions panel).** The synthetic 4,096-cell SANDBOX is never confused with the equal-sized set of real source neurons.

The optional offer observes a **running full scientific** model only. Defaults are **20 actual rendered fps** and **0.5 simulated seconds/wall second**, both user editable. After **3 seconds warmup**, either metric remaining below its threshold for **3 continuous seconds** may reveal an offer. Invalid/unavailable samples or recovery do not manufacture a low-duration pass; paused/subgraph/sandbox states do not trigger it. Keeping full dismisses the offer. This observer never changes a backend automatically.

Reviewing the offer opens the existing confirmation about resetting learned weights. Accept performs an atomic **same-SCIENTIFIC replacement transaction**: stage fresh subgraph baselines for every live fly, then commit; reset per-brain neural/learning/modulator/perturbation state and the regional observation baseline. Objects, physical body state, scent, paint and other external world state persist. Cancel or failed staging leaves the original full backends and world intact and disposes any staged replacements. No full learned weights are translated into the subset. Selecting full again stages fresh complete baselines, restores the full badge/counts and resets learning; old subgraph learning is not restored.

Scientific body channels remain zero in both fidelities until Phase 3 mapping. Regional rates in a subgraph retain parent neuropil assignments but use only retained cells and exact spikes since the selected brain's latest baseline. Source/region assets remain immutable installed data, never learned-state storage. New offer/region/render paths await final root browser profiling and combined gate review; this supplement does not assert Phase 2 passed or a final achieved fps.

## Final review — 2026-10-22
The root resumed check passed110/110 tests, typecheck, source/frozen-contract audit and build. Full-browser cancellation/confirmed subgraph/full restoration and actual rendered performance exceeded the20fps SANDBOX Phase 2 target. Regional full/retained reporting was exercised. Phase 2 is CLOSED; see PROGRESS.md and LOGS/phase2-resume2-browser-evidence.json. Earlier pending-review language in this document is historical. The scientific body map remains zero pending Phase 3, and no morphology or final end-goal completion is claimed.

## Phase 3 installed mapping — 2026-10-22

The installed worker now supplies verified annotation-derived receptor profiles and the fixed source-side-round-robin-v1 experimental motorGroups to full/subgraph scientific backends. All 106 actual source motors are retained in both current fidelities; no DNs, edges or learned weights are translated. Low-level ScientificBackend without explicit groups remains deliberately unmapped. The UI labels the experimental proxy and exposes exact source motor assignments. Full scientific and SANDBOX receive all seven physical modalities; the current scientific subgraph lacks thermal afferents and rejects positive thermal input before stepping. World fields/sources remain external across confirmation/reset transactions. Enabled physical receptors resample at the next <=32 ms sensory boundary after a neural reset; a reset does not remove the physical environment. Phase 3 integration is closed, Phase 4 foraging remains open after a negative paired screen. See PHASE3-MAPPING.md and PROGRESS.md.

## Phase 4 synthetic population revision — 2026-10-22

The total remains exactly 4,096 synthetic cells / 192 receptors. Of the former 64 visual entries, 16 now form a feature-only alarm-odor population: current olfactory 80 (64 original food +16 alarm), visual 48; other top-level modality totals remain unchanged. Eight mechanosensors split ordinary touch and noxious input; eight thermosensors split warm/cool. These are explicitly synthetic engineering assignments. Yaw normalization is10 Hz, other channels100 Hz; all scientific channels remain100 Hz. See PHASE4-EMERGENCE.md and active assumptions P4-A08–A13. Current full scientific noxious input and all current subgraph aversive features are unavailable and reject positive exposure. No source graph/motor partition or learned weights are translated.

## Current Phase 4 proxy supplement — 2026-10-22 user acceptance

This supersedes historical source-side-round-robin-v1 and unavailable-full-crush descriptions. The installed scientific worker now uses **source-side-round-robin-v2-reverse-proxy**, retaining all106 actual source motor cells and their channel partition;16 forward cells have fixed negative sign for every input. Scientific output still uses actual source motor spike EMA50ms/100Hz. No DN substitution, source graph edit or input-conditional motor sign.

The annotated input profile exposes **mechanosensory-max-v1**: full2,255 nonauditory source mechanosensors (subgraph105) receive an explicit engineering injury feature and coarse max-of-aversive feature recruitment. Native ORN_V67/warm7/cool9 entries remain present. The current subgraph lacks native alarm/thermal populations and still rejects them. Native-only control is available; all policies and exact counts are inspectable. These are model assumptions, never a claim of native peripheral biology. Switching/reset/world preservation/RAM learning rules are unchanged.

The user accepted SANDBOX foraging; native full scientific chemotaxis and aggregation approach remain research limitations, not SANDBOX blockers. Phases4.1/4.2 acceptance and4.3 paint evidence are recorded in PROGRESS and PHASE4-ACCEPTANCE.md.
