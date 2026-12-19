# Phase 3 mapping supplement v1 — 2026-10-22

Phase 2 closed at source checkpoint 79b4f53. Frozen src/contracts.ts and BrainBackend v1 remain unchanged. Phase 3 is active; this supplement defines a bounded mapping foundation, not a completed environmental sensor or body-control loop.

## First slice: receptor populations and current encoding

src/mapping/sensory.ts owns a backend-neutral receptor profile and pure encoding/delivery helpers. Scientific profiles bind the installed annotation rows to exact graph root-ID order and sensory role. IDs remain decimal strings; no unsafe Number conversion. Scientific modality assignment follows published class/subclass labels, with auditory JO-A/JO-B classified before generic mechanosensory cells. Unclassified afferents remain explicit rather than assigned by guessed cell-type behavior.

Full scientific sensory inventory from the pinned local annotations:

| Modality | Cells |
| --- | ---: |
| Visual | 11,391 |
| Olfactory | 2,281 |
| Gustatory | 343 |
| Mechanosensory excluding JO-A/JO-B | 2,255 |
| Auditory JO-A/JO-B | 393 |
| Hygrosensory | 74 |
| Thermosensory | 29 |
| Explicitly unassigned | 137 |
| Total | 16,903 |

SANDBOX uses its existing 192 synthetic receptor ranges; their modality assignment is engineering design, not FlyWire anatomy. Synthetic sides remain unknown because the ranges contain no laterality metadata. Bilateral left/right input is averaged for center/unknown sides as an explicitly assumed transduction rule. Scientific source side labels and unknown sides must retain their meaning. Full profiles can be projected onto an exact retained graph without introducing omitted cells or currents. The current role-neighborhood-v1 induced graph has no thermosensory afferents. Its missing modality is reported explicitly; another modality cannot stand in for it. A future selection-policy change needs its own version and new exact count/provenance evidence.

Encoding converts validated normalized modality amplitudes into held receptor currents through an explicit finite engineering gain (default maximum 1 nA). It emits only sensory receptor IDs. A positive input for an unavailable modality rejects instead of silently disappearing. Missing/zero input yields no positive current; the backend's existing stimulus snapshot semantics clear previous held inputs. This uniform transduction is not receptor chemistry, empirical current calibration or behavioral valence. Delivery accepts only the shared BrainBackend.stimulate interface. There is no direct motor output, added connection, learned-state import or persistence path.

## Remaining runtime integration

World samplers will supply raycast visual signals, sampleScent olfactory concentrations, gustatory contact, touch/crush/vibration, wingbeat acoustic observations, humidity and temperature fields. Their gains, coordinate frames, units, update cadence and damage effects must be explicit assumptions. These samplers are not implemented by the population/encoder slice.

Brain-local tick, runner neural tick and physics substep tick are distinct. Newly switched brains start local tick zero; reset retains each brain's local monotonic clock. Rebase sensory snapshots to the destination brain's current tick at an acknowledged boundary. Do not use world.snapshot().tick as the neural stimulus timestamp. The current 32-tick worker batches would imply a sample-and-hold interval up to 32 ms if sampled once per batch; document and test the actual causal policy before enabling the integration.

## Motor boundary

The pinned scientific annotations identify 106 motor cells (54 right, 52 left) but do not provide the full body-effector/channel mapping. Scientific body channels therefore remain zero in this first slice. An eventual experimental mapping must use actual motor cells, be inspectable/configurable, and be labeled an assumed motor-to-body proxy. Descending neurons are not relabeled as motor neurons. No added graph edges or stimulus-to-body rules may supply a desired response.

## Acceptance

The first slice passes when exact source/profile inventories, separate seven-modality targets, bilateral input policy, missing/unassigned populations, invalid-input rejection, defensive ownership and same-interface delivery pass targeted tests, with real SANDBOX and full SCIENTIFIC receptor activity/propagation evidence. The full Phase 3 gate remains open until physical sensory input changes real motor firing and body motion in both backends through the shared interface, with no scripted reactions.


## First-slice verification

Implemented 2026-10-22 in src/mapping/sensory.ts. Public helpers: buildAnnotatedReceptorProfile, buildSandboxReceptorProfile, projectReceptorProfile, encodeSensoryFrame and deliverSensoryFrame. Encoder options permit only an explicit finite maxCurrentNA (default 1, engineering range 0..100 nA); invalid shapes, unknown options and explicit null/undefined gains reject before delivery. Positive unavailable-modality input rejects; zero is allowed. Profiles and nested arrays/entries are frozen and own their metadata.

13 targeted tests passed, followed by the root full 123-test/typecheck/source-audit/build check. Both actual backends exhibit all seven distinct receptor responses and clearing; olfactory input propagates into non-afferent spikes through existing source connectivity. Scientific body outputs remain unmapped/zero. Evidence: LOGS/phase3-mapping-foundation-regression.txt. Physical sensor sampling and motor/body integration remain open.

## Phase 3 physical integration and gate closure — 2026-10-22

**Phase 3 engineering integration is CLOSED. Phase 4 emergence validation is ACTIVE.** The earlier first-slice pending statements above describe checkpoint c66f97c and are superseded by this section.

Implemented WorldSensorEnvironment (mapping/world-sensors.ts): quaternion-relative bilateral antenna/eye probes; three actual physics-geometry rays per eye and occluded point-light samples; actual concentration field at antenna positions; sugar only at real contact-manifold points; collision normal forces/relative speed, structural damage and contact-gated substrate vibration; neighboring actual neural wing-channel amplitudes for an acoustic envelope proxy; compact-support humidity/temperature fields. Sources are operator-editable physical fields and never select motor channels. The renderer displays source markers and actual body state without timing-based gait/wing animation.

The physics query layer validates initial AABBs and exposes defensive SI ray/contact observations. Sleeping contact retention verifies both participants still exist and have unchanged poses; retained impact velocity is zero. Removing/moving either participant invalidates stale observation. No force law changed.

The integrated app samples the world once before each acknowledged batch of at most 32 fixed 1 ms ticks. The worker validates/encodes inputs at each destination brain's local tick and holds that snapshot for the batch. A new mode starts local tick zero; reset retains local tick and clears held currents. Enabled physical sensors resample on the next boundary. Exact motor frames from every neural tick commit to physics and scent separately at 1 ms. No simulation tick is skipped or replaced by the final frame. Optional operator receptor drive is explicitly merged into receptor currents; it is not a behavior controller.

Scientific worker creation authenticates the pinned annotation bytes, then passes motorGroups from buildScientificMotorProfile to ScientificBackend. Policy source-side-round-robin-v1 assigns all 106 genuine motor cells (54 right/52 left) in stable exact-ID order, cycling through forward/lateral/yaw/lift/same-side wing/proboscis/reproductive, with declared opponent signs. This untuned arbitrary engineering partition is inspectable in the UI. It is not an anatomical effector map, a learned mapping or fitted navigation. Projection retains original assignments. No descending substitution, added graph edge or changed learned/baseline weight is involved. Direct low-level backends constructed without motorGroups still intentionally return zero channels; the installed app explicitly supplies the proxy.

The current scientific subgraph has no thermal afferents. Its missing population remains displayed; a positive thermal snapshot rejects before neural advancement instead of receiving an invented alias. This limited fidelity is not claimed equivalent to full scientific sensing. Full SANDBOX and full SCIENTIFIC support all seven modalities.

Gate evidence: 155/155 tests, zero skips/failures; strict typecheck; frozen-contract/source audit; AST neural-path audit; production build in LOGS/phase3-final-regression.txt. Actual physical samples under normal gravity produce translation/joints in both complete backends; motor silence removes all active output while upstream firing persists and passive settling matches disabled-input controls exactly. Scientific movement was 1.246 mm horizontally in 384 neural ms, SANDBOX 1.526 mm. Baseline/working weights unchanged. See LOGS/phase3-physical-neural-loop.txt. Worker staging, mapping inventories, local-tick reset/replacement and missing-modality rejection have actual-worker regressions.

Browser: current four-fly workload with environmental sensing, sugar source, painted scent and 4,846 parcels renders 33.3 fps / 983 neural ticks/s; full 139,255 cells with 6,548 parcels renders 33.3 fps / 319 neural ticks/s and actual nonzero motor readout 0.393. Rates are separate and workload-specific. Mode cancel/accept preserves paused world time/field mass/parcels and exposes all 106 motor rows. Desktop/mobile layout has no horizontal overflow; emulation is not a mobile performance claim. Evidence: LOGS/phase3-browser-evidence.json, phase3-scientific-desktop.png, phase3-mobile.png and empty phase3-ui-detector.json.

Strict audit: 32 runtime TypeScript files, 53 reviewed physical/motor mutation sites, zero failures; 17 injected bypass cases across five regression groups. No animation state machine, authored gait/wing oscillator, goal-to-force rule, sensory-to-body bypass or live learned-state persistence/import found. Active force authority remains WorldPhysics.#force fed by actual motor spike-rate channels. Passive gravity/contact/damping and operator setup are distinct. Full report/inventory: LOGS/phase3-no-scripts-audit.md and phase3-no-scripts-inventory.json. This supports current-source actuation honesty; it is not proof of all future JavaScript or biological validity.

Scientific limits remain explicit: three-ray vision and illumination proxies, pooled chemical tuning, compound-body contact rather than individual tarsi, acoustic amplitude envelope rather than sound/song waveform, prescribed humidity/thermal fields, arbitrary gains and missing effector anatomy. Phase 4 must establish behavior separately. The first 56-trial foraging screen produced zero sugar contacts; no directional success is claimed.

## Current Phase 4 proxy supplement — 2026-10-22 user acceptance

This supersedes historical source-side-round-robin-v1 and unavailable-full-crush descriptions. The installed scientific worker now uses **source-side-round-robin-v2-reverse-proxy**, retaining all106 actual source motor cells and their channel partition;16 forward cells have fixed negative sign for every input. Scientific output still uses actual source motor spike EMA50ms/100Hz. No DN substitution, source graph edit or input-conditional motor sign.

The annotated input profile exposes **mechanosensory-max-v1**: full2,255 nonauditory source mechanosensors (subgraph105) receive an explicit engineering injury feature and coarse max-of-aversive feature recruitment. Native ORN_V67/warm7/cool9 entries remain present. The current subgraph lacks native alarm/thermal populations and still rejects them. Native-only control is available; all policies and exact counts are inspectable. These are model assumptions, never a claim of native peripheral biology. Switching/reset/world preservation/RAM learning rules are unchanged.

The user accepted SANDBOX foraging; native full scientific chemotaxis and aggregation approach remain research limitations, not SANDBOX blockers. Phases4.1/4.2 acceptance and4.3 paint evidence are recorded in PROGRESS and PHASE4-ACCEPTANCE.md.
