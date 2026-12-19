# Bugs / gates — fresh start, 2026-10-21

Current acceptance (2026-10-23): **Phase 5 COMPLETE** by explicit user acceptance of the SANDBOX lifecycle, Communication Panel and operational Replay system. **Phase 6 Training Memory requested software COMPLETE** on the final 321-test/audit/build result and both-real-mode reset/reload browser evidence. BEH-003's requested SANDBOX engineering endpoint is accepted; SCI-003 scientific coordinated locomotion/foraging and SCI-006 scientific spontaneous reproduction remain open research limitations. Broader communication/memory and later-phase tasks remain assigned in PROGRESS. Earlier open/pending statements below are historical.

Latest validation qualification: the 321-test full-check log precedes a final one-line UI auto-pause correction (BUG-022). That later fix passes 12 targeted timing/curve/runtime tests, strict types, neural-path audit, production rebuild and actual two-fly browser review; core learning source is unchanged. Original logs are preserved.

Latest review (2026-10-23): a controlled visible SANDBOX conditioning behavior gate and fresh offline Phase8/end-goal matrix are now active; prior software acceptance does not close them. SCI-007 below records scientific associative learning as unresolved. Missing software/data-delivery work remains distinct from research limitations; see DESIGN/ENDGOAL-ACCEPTANCE.md.

Current amendment (2026-10-22): **BEH-001 engineering acceptance CLOSED by explicit user acceptance of SANDBOX 7/12 and held-out 5/12; scientific chemotaxis is SCI-003, an open nonblocking research limitation.** Historical stricter gate statements below are superseded. BEH-002 revised wiring gate is CLOSED on verified proxies in both modes, 184 passing tests and the recorded removal controls; remaining Phase 4 behaviors stay tracked.

Fields: ID, severity, module, repro + seed, expected/actual, status, fix commit, regression.

## GATE-001 — Blocker for Phase-1/B0 sign-off
- Module: plan/brain dependency. Seed n/a.
- Repro: B0 requires real backends before Phase 1 closes, Phase 2 builds them.
- Expected: real full/reduced shared experiment. Actual: neither real backend exists.
- Resolution: verify foundation/stub milestone independently, keep overall gate OPEN until real Phase-2 B0.5. No Phase 3 while open.
- Status OPEN. Fix commit pending. Regression: real-backend B0.5 pending. Stub tests never close this.

## Scientific limitations
- SCI-001: female FAFB brain is not a complete sex-specific CNS; motor/sex mappings require assumptions/validation.
- SCI-002: complete physiology and every emergent behavior are not determined by connectivity. See ASSUMPTIONS.md.
- PERF-001: full-model measured performance unknown until Phase 2. No scientific fps target.

## Implementation defects
Not evaluated yet. Every fixed defect requires regression evidence and fix commit. Green stub tests do not imply full completion or a bug-free project.

## Foundation implementation findings
### BUG-001 — Minor — build types — CLOSED
- Repro seed n/a: first npm run check failed TS2882 on CSS side-effect import.
- Expected: typed Vite asset imports. Actual: CSS module type missing.
- Fix: src/env.d.ts references vite/client. Regression: strict tsc --noEmit in every npm run check, final green.
- Fix commit: 2b345e29744482e524e40435ba3560c4eca9551a.
### BUG-002 — Major — contract input validation — CLOSED
- Repro seed 20261021: setModulators({toString:0.5}) from untyped IPC passed inherited-key check.
- Expected: reject every key outside the three declared modulators. Actual: Object prototype keys admitted.
- Fix: Object.hasOwn for key validation, atomic numeric validation retained.
- Regression: both-mode lifecycle/extreme-input tests explicitly reject toString; final suite green.
- Fix commit: 2b345e29744482e524e40435ba3560c4eca9551a.
### PERF-002 — Minor — loading — OPEN
- Repro seed n/a: Vite build reports JS chunk >500 kB (568.58 kB, gzip144.10 kB), mainly bundled renderer.
- Expected: profile loading/consider splitting for final polish. Actual: local shell loads, warning advisory only.
- Fix commit pending Phase-6/8 profiling. Regression: build size recorded each run; no suppression. Does not close any fps gate.


## Gate transfer following user approval
2026-10-21: user explicitly cleared Phase 1. GATE-001 no longer blocks proceeding to Phase 2. Its real-SANDBOX/full-SCIENTIFIC/B0.5 requirements remain an OPEN Phase-2 gate and cannot be marked passed by administrative approval. No Phase 3 until real evidence.

## Phase 2 recovered issue/gate update — 2026-10-22

The pre-Phase-2 'neither real backend exists' text above is historical. Both real backends and the full pinned baseline now exist. This update preserves earlier records and distinguishes recovered tests from resumed browser/build evidence.

### BUG-003 — Major — worker timeout continuation — FIX PRESENT, FINAL VALIDATION/COMMIT PENDING
- Module: src/runtime/worker-client.ts. Seed 20261021 for session; timeout regression uses a controlled FakeEndpoint and mocked timer, so timing is reproducible without seed dependence.
- Repro: submit neural advance; let its 120-second RPC deadline expire after the worker might have partly advanced a brain; attempt another command.
- Expected: halt live session, terminate worker, reject every outstanding request, and require fresh naive backends. Earlier defect: request timeout could leave a live worker at unknown neural time, risking a later world/neural mismatch.
- Fix present on resume: timeout rejects WORKER_TIMEOUT, calls pool.close(), terminates worker and rejects the remaining queue; later requests reject unavailable.
- Regression added: tests/runtime-review.test.ts, 'timed-out neural work terminates the worker and prevents continuation from an unknown tick'. Adjacent tests cover error/messageerror, late or duplicate acknowledgements and failed coupled batches.
- Evidence: recovered prior-run 65/65 test pass reported by user/interrupted chat. Current production build and browser validation pending. HEAD 242752b commits the regression file; worker-client fix source is in the retained uncommitted integration, so fix commit is still pending.
- Closure gate: resumed final regression/build green plus retained integration commit. No browser timeout experience is inferred from the fake-endpoint test.

### GATE-001 — Phase 2 real-backend/B0 transfer — OPEN
- Full-data assets and actual 139,255-cell neural execution are recovered, and both real backend classes exist. The shared SANDBOX experiment and scientific development-fixture motor experiment are distinct from the separate full-data test.
- Full scientific execution asserts zero body-channel motors because the validated mapping belongs to Phase 3. No descending neuron is relabeled as motor; zero channels here are a disclosed implementation boundary, not a secretly passing movement test.
- Remaining Phase 2 evidence: real-browser integration/per-fly controls, both-mode adversarial review, documented several-fly sandbox load target and honest scientific browser measurements, final build/regressions/source constraints. Root will update this gate only after those checks.

### PERF-001 — Scientific performance — PARTIAL EVIDENCE, OPEN
- Original short one-fly headless CPU benchmark is now preserved at LOGS/phase2-full-benchmark.json (2026-10-21). Quiet 496.28 neural ticks/s and sparse stimulated 420.13 ticks/s at 1 ms; not render fps or browser throughput.
- Browser/worker measurements, dense-firing/long-run stalls and memory growth remain unchecked; no GPU acceleration or 30/60 fps scientific claim. PERF-002 chunk-size follow-up also remains open.

### DATA-001 — Morphology acquisition — OPEN TASK
- Public full skeleton archive identified in manifest/SOURCES, but 5.36 GB sk_lod1_783_healed_ds2.parquet is not bundled. Representative annotation anchors and procedural fly bodies must not be described as neuron/body reconstructions.
- Data availability is established; acquisition/validation is unfinished engineering work. Unknown detailed physiology remains a separate science gap (SCI-002).

No new browser defect is inferred from stale vault text. Resumed browser findings receive their own reproduction, seed, fix and regression evidence.

## Resumed validation and browser findings — 2026-10-22

### BUG-003 closure — CLOSED
- Fix commit: **1f3d4a1**. Full `npm run check` passes 75/75 with zero skips, including the timeout termination regression; source audit and production build pass. Evidence: LOGS/phase2-resume-regression.txt. Worker termination is tested with mocked deadline, not a claimed 120-second live browser stall.

### BUG-004 — Major — stale selected-fly observations — CLOSED
- Module: app inspector/activity/individual-neuron readers. Seed 20261021; reproduce by switching A -> B -> A while asynchronous diagnostics/parameters/modulators or motor/raster replies are pending, or resetting while an old read is in flight.
- Expected: every displayed field belongs to the newest selection/state. Actual before fix: one early identity check followed by additional awaits, or no identity check for activity, allowed stale values to overwrite the selected fly.
- Fix: generation-based LatestSelectionReader, collect observations before atomic publication, invalidate on selection/mutation, suppress stale results/errors, disable controls during pending mutation/inspection. Inspector input IDs are retained during ordinary actions; explicitly cleared on selection.
- Regression: tests/selection.test.ts, four deferred-promise cases cover A/B/A, mutation, atomic multi-field commit, stale errors/current errors. Live browser verifies independent drive/tau/modulator/silence/reset. Fix commit **1f3d4a1**; final suite green.

### BUG-005 — Major — neural work throttled by rendering — CLOSED
- Module: app clock/dispatch. Seed 20261021, 1 ms ticks, four SANDBOX brains, max batch=32. Repro: browser renders 1 frame/s. Earlier code called runner.pump only from requestAnimationFrame; neural dispatch was capped at 32 ticks/s despite a ~4.8 ms compute batch.
- Expected: neural work follows measured wall time independently of drawing, preserves exact tick debt and acknowledges each motor/world tick. Actual: slow drawing imposed an artificial neural ceiling.
- Fix: SimulationDriver with independent 16 ms timer, monotonic measured elapsed delta, pause/resume clock reset without clearing backlog, hidden pause and disposal. Renderer and observers remain on RAF.
- Regression: tests/driver.test.ts (four cases): no-render exact ticks, slow worker/debt/no overlap, 60-second paused gap exclusion with preserved prior debt, idempotent start/disposal/late callback. Fix commit **1f3d4a1**. Browser after fix measures 999–1,003 neural ticks/s for four SANDBOX brains while drawing remains 1 fps. Both real modes tested; no skipped ticks or artificial time multiplier.

### PERF-003 — Major phase gate — SANDBOX render target not reached — OPEN
- Seed 20261021; tested visible Codex in-app browser at default desktop and emulated mobile. Actual renderer reports ~1.0 fps idle and live; four-fly workload with 300 scent parcels remains ~1.0 fps after neural scheduler fix. Expected documented several-fly target >=30 rendered fps.
- Evidence: LOGS/phase2-browser-sandbox-profile.json and screenshots. Short CDP main-thread sample during idle/mode actions used only ~0.338 seconds TaskDuration over ~20.884 seconds wall time, so CPU saturation is not established as cause. Browser/context/frame scheduling needs investigation; no unsupported hardware diagnosis or target substitution.
- Fix pending. Do not close by citing neural ticks/s, headless Node rates or unchanged-scene fps. Combined Phase 2 gate stays OPEN.

### GATE-001 current disposition — PARTLY SATISFIED, COMBINED GATE OPEN
- Real/full shared B0.5 now passes against all pinned cells/edges with positive plasticity and unchanged baseline/peer; no fixture substitution. Browser real-mode switching/control checks pass. Scientific zero body mapping stays an explicit Phase 3 boundary.
- Still open: PERF-003, anatomical region-rate tooling, long-run/full-mode profiling and remaining data/end-review tasks in PROGRESS. No Phase 3 integration or full-project completion claimed.

PERF-001 has a new honest short scientific-browser measurement: 351 neural ticks/s, 0.351 s/s, 1.0 rendered fps, one sparse brain; dense/long-run/GC/memory gates remain OPEN. PERF-002 current app chunk: 729.67 kB / gzip192.18 kB; warning retained. DATA-001 remains OPEN.

Test authoring note: the first new full shared test incorrectly expected neural tick=0 after reset; the frozen/reset implementation intentionally preserves monotonic session time. Corrected assertion to retained tick=200 plus quiet post-reset stepping. Failing test-author evidence retained in LOGS/phase2-resume-test-correction.txt; final 75/75 green. This was not a solver defect.

## Phase 2 final disposition — 2026-10-22

- **GATE-001 CLOSED:** fresh 110/110 real/full regression, typecheck/audit/build and both-mode/fidelity browser review passed. Evidence: LOGS/phase2-resume2-regression.txt and phase2-resume2-browser-evidence.json. Phase 3 may begin. Historical open statuses above are superseded.
- **PERF-003 CLOSED:** visible-browser animation starvation resolved by actual-draw watchdog and reused buffers. Four-fly saved profile29.8–30.9fps across 257.8 s; fresh four-fly active-scent33.3fps confirmation exceeds authorized20fps. Regression: render-loop.test.ts and render-buffers.test.ts. Source checkpoint is the phase2 closeout commit in local history. No neural ticks skipped and no target substituted for a measurement.
- **PERF-001 Phase 2 measurement task CLOSED:** full139255-cell browser execution plus65.38 s bounded dense headless profile, exact counters/reset/hash/finite states and sampled memory/GC recorded. No scientific fps target. Longer browser/worker/complete-feature profiling continues under Phase 6; no leak-free or biological-validity claim.
- **PERF-002 remains OPEN (Minor):**739.15 kB application chunk; retain warning and profile loading for later polish.
- **DATA-001 remains OPEN TASK:** full skeleton acquisition/validation before final offline/resource gate; no morphology claim is supplied by regional summaries or annotation anchors.
- **SCI-001/SCI-002 remain documented scientific limitations.** Phase 3 must label experimental sensor/motor gains and missing effector data. Current scientific subgraph has zero thermo receptors, so Phase 3 mapping must disclose unavailability or version selection instead of aliasing a different modality.

No unresolved current Phase 2 Blocker/Major remains. Full project, Phase 3 body mapping and later end-goal gates remain incomplete.

### BUG-006 — Minor — sensory encoder option validation — CLOSED
- Module: src/mapping/sensory.ts; seed independent malformed-input case during Phase 3 development.
- Repro: pass null current gain, extra option keys, arrays or inherited encoder options before sensory delivery. Earlier development draft silently defaulted or ignored them.
- Expected: reject invalid gain/shape before BrainBackend.stimulate; actual draft could encode a default 1 nA current.
- Fix: ordinary-object validation, only maxCurrentNA allowlisted, own-property distinction plus finite bounds. No affected runtime integration was enabled.
- Regression: sensory-mapping.test.ts invalid options rejection proves receiver call count remains zero. Targeted 13/13 and final 123/123 checks pass. Fix is in the Phase 3 sensory-foundation source checkpoint immediately after 79b4f53.

### BUG-007 — Minor — newly positioned physics geometry missed by initial raycast — CLOSED
- Module: world/physics.ts; deterministic ray/occlusion fixture in tests/world-sensors.test.ts.
- Repro: add a static obstacle or fly and raycast before the first solver step; Cannon's existing shape AABB predates position assignment.
- Fix: mark AABB dirty after boundary/fly/object placement. No force change.
- Regression: immediate ray geometry and light occlusion tests; final 155 test/typecheck/audits/build pass. Phase 3 integration source checkpoint follows c66f97c.

### BUG-008 — Major — stale sleeping contact observations — CLOSED
- Module: world/physics.ts contact observation cache; gravity 0, seed-independent body fixture.
- Repro: colliding a/b at 2 mm high, sleep both, move/remove neighborb, step; solver contacts empty but old a/b manifold, force and impact speed remained cached.
- Expected: retained contact only if both participants still exist and poses remain unchanged; resting historical impact speed zero.
- Fix: record both exact participant poses and validate engine membership/poses when retaining sleeping contacts; clear moved/removed records and zero retained impact velocity. Static floor support remains valid.
- Regression: moved neighbor, moved observer, removed participant and stable sleeping-floor cases in world-sensors.test.ts. Sensor/world38/38, independent18sensor+audit checks and final 155/155 check green. No actuation force changed. Fix in Phase 3 integration checkpoint.

### BEH-001 — Phase 4 validation gate — directional foraging not established — OPEN
- Seed/workload: scripts/foraging-assay.mjs; SANDBOX20261021/22/23,4 bearings; full SCIENTIFIC20261021,opposingX;56paired trials,2 neural seconds each,actual prewarmed source 2.5 mm away.
- Actual: sensory arrival/receptor changes and neural motor motion occur; zero sugar contacts and no consistent paired directional result. All14 motor-removal controls pass; olfactory silence matches no-emission paths. One low-initial-plume sandboxpair separately flagged.
- This is an unfinished emergent-behavior/model calibration gate. It does not justify any goal-to-force rule, authored motor pattern or outcome-fitted ID mapping. No fix/completion claimed. Evidence: LOGS/phase4-first-foraging.json and phase4-foraging-summary.md.

Current disposition: no unresolved Phase 3 Blocker/Major; Phase 3 closed, Phase 4 active. PERF-002 loading polish, DATA-001 morphology and SCI-001/002 limitations remain open as previously assigned. Chunk warning now753.90 kB/gzip200.58 kB and is unsuppressed.

### BUG-009 — Major — synthetic olfactory side identity discarded — CLOSED
- Module: src/mapping/sensory.ts; source-side profile for SANDBOX. Repro: supply different actual left/right antenna concentrations to the original 64 unknown-side synthetic OR cells; every cell receives the bilateral mean, removing directional input before neural propagation.
- Fix: retain 32 synthetic left and 32 right antenna assignments, matching fixed sensitivity ramps on both sides; each receptor receives only its own side's physical level. Scientific source-side labels and gain1 are unchanged. Exact synthetic assignments and gains are disclosed model choices, not acquired anatomy.
- Regression: actual mirrored parcel deposits → ipsilateral receptor current tests, gain/side bounds, mirrored actual LIF responses, zero-input/motor ablation and immutable graph tests. Final source checkpoint is the Phase 4 bilateral tuning commit following ff5c5cd.

### BEH-001 continuation — bilateral neural tuning is not gate closure
- Original zero-contact baseline remains in LOGS/phase4-first-foraging.json. The first bilateral-v2 retest in LOGS/phase4-bilateral-foraging.json produces 3/12 scent-present SANDBOX contacts (all initially ahead), zero other/control contacts and zero directional candidates. All 14 motor removals pass and OR-silenced paths exactly equal no-emission paths. Scientific physical outcomes remain identical to baseline.
- The unmodified success criterion still fails: contacts alone, neural yaw or faster motion do not establish directional foraging. A bounded fixed SANDBOX yaw gain experiment follows; its final result is recorded separately. Avoidance/pheromone gates remain open. No runtime steering controller, trajectory or direct motor override is authorized as a fix.

## Phase 4 resume disposition — 2026-10-22

- **BUG-009 remains CLOSED:** bilateral food input is retained and the corresponding 32+32 cells/gains remain paired. Added alarm cells have a separate feature, not an average with food. Fresh final 179-test suite and actual field tests pass.
- **BEH-001 remains OPEN:** installed 56-trial result is SANDBOX 7/12 scent contacts, 3/12 directional candidates; full SCIENTIFIC 0/2. Held-out SANDBOX 5/12 contacts, 1/12 candidate. All controls pass, but unchanged both-mode/every-bearing criterion does not. Original zero-contact and 3-contact histories remain intact.
- **BUG-010 — Major — alarm entered attractive food circuitry — CLOSED for current engineering mapping.** Repro: an actual alarm parcel entered the same pooled input as food and drove the synthetic attractive circuit. Fix: independently sample alarm concentration; separate feature-only synthetic alarm receptors and exact ORN_V scientific proxy afferents. Non-alarm chemical inputs retain a disclosed coarse fallback; aggregation/courtship/custom valence calibration remains pending. Regression: avoidance-sensory.test.ts, selective runtime/actual-worker tests and paired avoidance assay; final 179/179 pass. No claim of identified pheromone chemistry.
- **BEH-002 — Phase 4.2 validation gate — OPEN.** SANDBOX alarm/heat now pass 4/4 bounded paired distance screens. First thermal-forward hypothesis failed and is retained; static opponent lateral projection improves both thermal sides. Injury produces receptor→neuron→motor reverse/yaw with successful ablations, but no escaping-object endpoint. Full scientific outcomes remain inconsistent; no supported noxious population in the installed brain/peripheral/VNC data. Current subgraph lacks alarm/warm/cool/noxious receptors. No source-ID fitting, fake source edges, scripted escape, force bypass or silent modality alias is permitted as resolution.
- Current code review found no unresolved implementation Blocker/Major after BUG-010's engineering fix; BEH-001/002 remain explicit unfinished scientific/behavior gates. PERF-002 and DATA-001 remain assigned open work.

### Resume checkpoint saved

Source commit: **3211a88c08e60ac58af0500bf8ae1ad2ced1648f** (3211a88), clean working tree after committing the recovered tuning and selective aversive wiring. BUG-009/010 engineering fixes and all current regression evidence are included. Browser smoke evidence: LOGS/phase4-resume3-browser.json/.png; actual left-wing injury produced noxious1/0 and active neural motor channels without manual current, app paused after237.228 neural seconds. No console warnings/errors or horizontal overflow (1250/1250). Sample live readout30.7 renderedfps /1001 neural ticks/s /1.001 sim/wall /1.1ms batch is a single-fly smoke observation, not a replacement Phase6 benchmark. PLAN unchanged; Phase4.1 and overall4.2 remain OPEN.

## Accepted Phase 4 gates and research separation — 2026-10-22

- **BEH-001 CLOSED as an engineering acceptance gate** by the user's explicit SANDBOX acceptance of7/12 and held-out5/12. **SCI-003 OPEN, nonblocking:** “FAFB connectome produces no consistent chemotaxis under the current LIF proxy and inferred weights. This is logged as an open research limitation of the scientific mode, not a blocker for the sandbox.” Scientific aggregation's absent approach remains included in this limitation.
- **BEH-002 revised wiring gate CLOSED:**184 green tests,48 physical avoidance trials and36 isolated scientific trials prove crush/alarm/heat afferents→actual source motors→body proxy in both modes, with absence/receptor/recruited-pool/motor controls. Calibrated avoidance and a real crushing-object escape were not silently asserted; these remain explicit later behavior tasks.
- **SCI-004 OPEN, nonblocking model assumption:** scientific injury uses2,255 generic source mechanosensors rather than identified nociceptors; alarm/thermal mechanical-afferent recruitment is an engineered crossmodal surrogate. Native-only alarm/heat produces no motor spikes in isolated tests. Global reverse sign applies to all forward-assigned cells/all inputs; it is not discovered escape anatomy. See P4-A14–A18.
- **4.3 painted-neighbor milestone verified:** SANDBOX6/6 alarm retreats and6/6 aggregation approaches; full scientific proxy2/2 alarm retreats, aggregation2/2 neural/motor changes without physical approach. All16 input and16 motor removals pass; all64 weight audits unchanged.
- Original negative hypotheses, all initial failures and prior source checkpoints remain in LOGS/history. Remaining predator/crowd, chemistry, internal-state and damage behaviors stay open in PROGRESS; DATA-001/PERF-002 unchanged.


## Phase 5 reproduction / communication findings — 2026-10-22

### BUG-011 — Major — false mating attribution from unrelated scientific motor activity — CLOSED
- Module: reproduction observer / per-tick worker evidence. Seed20261022; full139,255-cell source graph, female config `{sex:'female',matingDrive:0,receptivity:0}`, ordinary mechanosensory/noxious input. Actual source reproductive motor proxy can fire (~0.26–0.32 peak in bounded probes) while reproductive auditory readout is0Hz. Motor output plus proximity alone must not imply female receptivity.
- Fix: worker includes a tiny reproductive neural-activity snapshot for each exact acknowledged millisecond; CoupledRunner forwards that frame without resampling. Mating observer requires matching structural/neural sexes, imposed male drive and female receptivity >0, finite actual drive/receptivity rates >0, both reproductive motor outputs >0.05, strict mounted terminal geometry and mutual physical contacts. No motor decoder or source edge is gated/rewritten.
- Regression: reproduction-observer.test.ts missing/zero/NaN activity/config cases, reproduction-scientific.test.ts explicit noxious nonreceptive source-output limitation, and worker-reproduction.test.ts exact frame/reset/replacement evidence. All focused checks pass; final suite/commit reference recorded in PROGRESS Phase5 checkpoint.

### BEH-003 — Phase 5 Track R physical emergence — OPEN validation gate
- Neural state/cue/motor wiring and strict event observations exist. A software gate fixture is not a spontaneous complete mating bout. Normal-gravity pair assays preserve initial negative hypotheses and final outcomes in LOGS/phase5-courtship*.json. Do not close full Track R without measured courtship/mating/offspring evidence.
- SCI-005 — OPEN nonblocking model limitation: female FAFB reproductive input uses explicitly disclosed sex/drive/receptivity current gains and ordinary source-afferent activity, not reconstructed male P1/VNC or calibrated female internal-state physiology. Connectivity/roles/source motors remain unchanged. The same source graph is intentionally used for either structural sex.
- Communication C1 logs observed signals with chemical origin ambiguity; near-field airflow is an unmapped observation proxy. Pulse/sine acoustics, flashes, causal/vocabulary decoder and full R/T gates remain open.
- Existing DATA-001 morphology acquisition and PERF-002 loading warning remain open; educational sexed body meshes do not close DATA-001.


### BUG-012 — Minor — mobile study panel caused horizontal page overflow — CLOSED
- Module: src/style.css. Repro browser seed20261021,3flies, emulated390×844viewport: client375px/scroll497px after adding the study table. Existing align-self:start let the viewport flex child shrink-wrap its wider descendants.
- Fix: narrow-screen viewport column stretches with width100%; study panel/scroll-container min-width0/max-width100%. The450px data table scrolls inside its328px view.
- Regression evidence: actual browser DOM assertion fails on scrollWidth>clientWidth; final mobile375/375and desktop1146/1146pass in LOGS/phase5-browser-evidence.json and phase5-mobile.jpg. Build/typecheck pass; no physiology or neural-path change. Source checkpoint is the Phase5 commit following8c1f998.

Final Phase5 milestone validation:220/220green tests,0skips/failures; source/frozen/AST audits and production build pass. BUG-011's exact-frame neural evidence fix is included. No current implementation Blocker/Major was found in independent neural/signal/attribution review. BEH-003/SCI-005 and the broader R/C/T outcome gates remain OPEN; no complete mating/biological-validation claim.


## Resume findings — 2026-10-23

- BUG-013 — Major, Cannon upright solver/stacked contact: recovered inverse roll/pitch inertia fix retained. Earlier angularFactor locks were applied after solver compliance; correction removes locked axes from inverse inertia too. Mounted exact-tangent support required finite pad reach/contact pressure. Regression: world-support/world-mount/courtship sensor tests. CLOSED on276green final suite.
- BUG-014 — Major, accepted avoidance/paint displacement regressed after solver correction: shared lateral motor forces fell below passive floor stiction. Universal floor coefficient0.01 and passive drag200/s restore unchanged heat/paint assertions while sockets handle mounting. No sensory-dependent force edits. LOGS/phase5-physics-mobility-comparison.json preserves alternatives; final7/7 heat/paint and8/8 support/socket tests. CLOSED.
- BUG-015 — Major, new training overlay rejected valid supplemental sensory IDs and halted browser before tick1: environmental receptor list omitted declared reproductive sensory receptors. Fixed union and signed/duplicate/shape validation; training-sensory4tests plus actual browser500ms trial. Removal/reset/replacement dispose/drop per-fly training history. CLOSED.
- BUG-016 — Major, new replay data integrity/ownership: final pending spikes could be dropped; capture fps included initial pre-draw delay; public nested recording could mutate after verification; malformed metadata/custom chemical palette could break playback; recorded-body selection could target nonexistent live fly; import during capture could leave capture active. Fixed tail archival, actual draw-span fps, deep frozen player ownership, schema checks, recorded palette/markers, playback selection guard and unconditional stop on playback entry. Regressions in replay-state tests plus fresh browser restart/import exercise. CLOSED. Verify is corruption/integrity checking, not a cryptographic signature or physics re-execution.
- BEH-003 disposition: SANDBOX bounded spontaneous sustained mating VERIFIED5/9; structural offspring/eggs/lineage engineering gates pass. Full scientific operator-mounted proxy completes, but cold separated SCIENTIFIC remains negative. **SCI-006 OPEN:** missing male/VNC/peripheral physiology and current source-afferent/motor proxies do not establish native scientific spontaneous mounting; no direct motor shortcut or fake closure added. Full Phase5 overall stays open under original plan.
- Training useful association/habituation/working memory and complete communication carrier mappings remain outcome gates. Existing DATA-001/PERF-002 and later performance/final QA obligations remain tracked. No current regression failure after276tests; this is not a final bug-free/end-goal declaration.

Replay performance review also removed redundant keyframe reconstruction on sequential frames and retained clock debt after a delayed draw. Exact stored-frame order is preserved; achieved60.3fps measured independently of63.1displayfps. Clock regression tests include delayed draws and exclude paused wall time.

## Recovered-checkpoint independent review — 2026-10-23

- BUG-017 — Major, replay appearance identity: scene caches used only fly/object IDs. A recording reusing a live ID with different sex, inherited seed or object dimensions displayed stale geometry. Fix replaces/disposes meshes when appearance/extent identity differs, including replay-to-live return; tests/scene-geometry.test.ts checks actual meshes, phenotype changes and resource disposal. Final suite reference follows in PROGRESS.
- BUG-018 — Major, recorded-scene import boundary: generic JSON/checksum verification could accept malformed body data or missing scene channels, causing a renderer error or live-state fallback. Fix requires complete reconstructed scene-frame schema before playback; generic integrity verification remains distinct from scene validation. Regression and final source checkpoint are recorded in PROGRESS after validation.
- BUG-019 — Minor, capture-fps accounting: unsuccessful/unavailable scene draws could still append captured frames. Capture now requires the same successful scene.draw outcome used by the rendered-fps meter; capture metadata cannot count failed draws. Recorded spikes remain in the pending tail until a successful frame or stop.
- AUDIT-001 — Memory-audit enforcement gap: direct shared-view baseline writes and working-buffer alias escape were not recognized by the original bounded AST scan. No such runtime violation was found. Strengthened alias/view fixtures and installed-source audit are logged with the final check; this remains bounded static enforcement, not an arbitrary-program information-flow proof.

The 0.02 reproductive motor threshold and 1000 ms uninterrupted bout definition were already present in the recovered socket-start working tree. Relative to committed 8a44982, the earlier threshold was 0.05 and there was no sustained-completion rule. Earlier socket-summary wording "observer unchanged" means unchanged from that recovered checkpoint, not unchanged from 8a44982. Exact current thresholds remain visible in the app and raw studies.

BUG-017/018/019 and AUDIT-001 are CLOSED on the final290/290 source-frozen regression, all audits/build and browser schema controls in LOGS/resume-20261023-final-verified-check.txt. Immutable display views and channel-buffer tracking also preserve read-only ownership, exact frame order and live palette restoration; the four-fly replay reached a measured60.1recordedframes/s. Original biology/outcome and later-phase gates remain as listed above.

BUG-020 — Minor, replay navigation polish — OPEN for Phase8: while a player is already open, loading a different valid recording is stopped by the general mutate() guard until Return to live is clicked. The currently displayed player stays intact, and the chosen recording can then be opened. Malformed imports reject before replacing it and keep the error visible. Expected polish: a dedicated read-only player replacement path or a disabled input with a clear instruction. No live weights or world state are imported. Repro: open valid replayA, select valid replayB while playback is open; notice requests Return to live. No seed dependency. Fix/regression pending; this does not block the implemented memory/physics guardrails.

## Phase 5 acceptance / Phase 6 training disposition — 2026-10-23

BEH-003 is CLOSED for the user-accepted SANDBOX lifecycle engineering milestone on the recorded neural/physical controls and source-frozen 290-test checkpoint. SCI-006 retains native spontaneous scientific reproduction as a research limitation, independently of operational mounted proxy reproduction. The requested scientific limitation notice is recorded in ASSUMPTIONS; absent physiological efficacy has not been isolated as the sole cause of zero motor output. No raw study is removed or rewritten.

Phase 6 improves the nearest-spike implementation from a final-spike comparison to actual ordered emission-time episodes with decaying eligibility and explicit evidence consumption. Relevant defects, if found during fresh regression/browser review, must receive their own evidence; this planned change alone does not establish useful learned behavior. Existing DATA-001/PERF-002/BUG-020 and final project gates remain open.

### BUG-021 — Major — Phase 6 spike-history capacity rejected advertised training protocols — CLOSED

- Module: brain/plasticity.ts history allocation and backend graph-scope capacity; reproducible real worker/session protocols, default seed and disclosed input gains.
- Repro/actual: the initial 262,144-event / 3 MiB ring rejected default 500 ms dense food-odor training near 283,000 spikes. Increasing every brain to 2,097,152 / 24 MiB still rejected full-source 1000 ms light intensity 1 plus outcome strength 1 above two million spikes. Rejection occurred before any partial plasticity update; the explicit resource guard was correct, while the advertised protocol capacity was insufficient.
- Expected/fix: retain complete actual spike evidence for supported controls, bounded to 5 neural seconds. SANDBOX/scientific subgraph/fixtures now allocate 2,097,152 events / 24 MiB (25,165,824 bytes); full-proofread FAFB allocates 4,194,304 / 48 MiB (50,331,648 bytes). Per-brain numeric diagnostics expose actual capacity/bytes and drops. Unsupported dense/long windows still reject, never silently update incomplete evidence.
- Regression: tests/training-protocol.test.ts includes the twelve SANDBOX duration/cue/outcome combinations and representative/maximum-intensity full-source controls. All 7 integration tests plus 10 core plasticity tests pass. Full source maximum-intensity sugar/punishment retain 2,460,179 / 2,680,951 spikes, change 121,676 / 230,829 synapses and drop zero evidence; immutable baseline assertions pass. Closed on source-frozen 321/321 regression, all audits/build and both-real-mode browser/reset/reload evidence; LOGS/phase6-check-final.log and final PROGRESS entry. Fix commit pending; no commit created during this task.

### BUG-022 — Major — selected Reset Memory canceled another fly's trial auto-pause — CLOSED

- Module: src/app.ts selected-fly reset UI state. Repro: start/pause a trial for fly A, start/pause a trial for fly B, select A and Reset Memory before B completes, then resume B. Previously the reset cleared the shared automatic-pause flag although B remained pending.
- Expected/fix: reset only A's learning/history and retain the automatic-pause flag while another pending trial exists. One-line UI flag correction; no core neural/plasticity source change.
- Regression: actual two-fly browser control starts B at global462, resets A at721, and observes B complete at1462 (exact1000 ms), with500/500 cue-half samples,response0.952,1190 changed working synapses, recorded completion event and simulation paused/Run label restored. Post-fix strict typecheck, 12 targeted timing/curve/runtime tests, neural-path audit and production rebuild pass. The prior321-test full suite is not relabeled as post-fix evidence. LOGS/phase6-multifly-reset-postfix-20261023.md. Fix commit pending.

### SCI-007 — Scientific associative learning — OPEN research limitation

Scientific mode has not demonstrated associative learning. Spike-timing weight changes are implemented, but stimulus-specific conditioned motor behavior remains unresolved under uncalibrated synaptic physiology and peripheral motor mapping. Connectivity/counts/annotations are verified installed data; full physiological efficacy and calibrated compartment/peripheral mappings are model/science gaps, not missing graph bytes. Actual controlled conditioned responses against unpaired/omitted-gate/reset controls would be needed to change this status. A successful synthetic SANDBOX experiment cannot be relabeled a scientific result.

## Final QA disposition — 2026-10-24

### FINAL-001 — Major acceptance gap — OPEN
- Module: original END GOAL / complete Phase7/Phase8. Seed-independent absent-software cases.
- Repro: attempt object crushing, emitted visual flash or pulse/sine song delivery, near-field airflow receptor delivery, or full recorded neural/weight inspection for every brain within scene replay. Those original operations are not implemented in the current interfaces. The selected-brain Full neural study is real but separate.
- Expected: complete original feature coverage and both-mode fresh acceptance before final completion. Actual: supported software/proxy milestones pass while the listed operations and original performance/adaptive/memory-protocol obligations remain open.
- Fix: unfinished. No test can honestly assert an absent feature works. See DESIGN/ENDGOAL-ACCEPTANCE.md for all42rows and every PartD item. Keep original research limits SCI-003/006/007 separate from these missing software tasks.
- Regression: current focused15tests/36causal trials and final full suite cover supported behavior; they do not close this issue. Fix commit pending. Project cannot be declared finished with FINAL-001 open.

DATA-001 acquisition/validation is CLOSED on the original-source/full-binary manifests and every-root coverage; portable candidate distribution verification is a separate final-install check. PERF-002 remains Minor:902.86kB app chunk warning retained and visible, no suppression. BUG-020 dedicated read-only player replacement implementation is present; final browser replacement/malformed-import result is recorded with the current QA evidence before closing its verification.

## Current engineering defect disposition — 2026-10-25

FINAL-001 — CLOSED for the user's authorized engineering release scope. The earlier missing named/object crushing, emitted communication carriers/receptor delivery, integrated every-brain neural/weight inspection, spatial hashing and renderer adaptation are implemented. Current source passes 396/396 tests, strict types, source/frozen-contract, memory ownership and neural-path audits, plus production build. Final both-mode offline UI reports are LOGS/browser-final-qa-20261025.json and browser-adversarial-20261025.json; exact reset/retrain/reload, world-preserving mode confirmation/cancellation, full/subgraph labels, integrated JSON/CSV, read-only restart replay and tamper rejection pass with zero browser errors. The 44-case crushing and communication/transport causal studies retain source/receptor/motor controls and negative Scientific outcomes.

The user's 25 October instruction explicitly permits complex broader training protocols and per-tick full-state coverage to remain OPEN research/engineering limitations, now CLOSE-A01/A02 in DESIGN/ASSUMPTIONS.md. They are not implemented or relabeled as scientific successes. SCI-003/004/005/006/007 remain nonblocking research/model limits. No current software Blocker/Major is open in the reviewed scope. BUG-020 and DATA-001 are CLOSED on the retained final browser and complete morphology evidence. PERF-002 remains an accepted Minor: 939.66 kB / gzip 258.79 kB app chunk warning, unsuppressed. This is not an unlimited-capacity or absolute leak-free guarantee.

Both 20-minute stress runs completed after the usage cutoff, passed their checks and still match all 65 recorded runtime/build hashes. See LOGS/stress-completion-review-20261025.json. No worker crash, sustained memory growth or sustained rendered-performance decline was detected. Final portable distribution validation is recorded separately in the completion report.

### PERF-004 — Minor, accepted loading limitation — OPEN

Current full-neural replay import validates synchronously. Reusing an unchanged130-frame/two-full-brain12,059,064-byte recording required32.910s for load/validation, exceeding an initial30s QA click timeout. Raw failure is preserved in LOGS/integrated-replay-rate-20261025.json; the same recording with180sQA wait validates, plays at measured60.0frames/s, keeps live time paused and reports zero errors in LOGS/integrated-replay-rate-scientific-review-20261025.json. No timeout/acceptance threshold in runtime changed. This finite loading responsiveness limitation is disclosed for the release; off-main-thread/incremental validation is future optimization. It is not represented as a passing combined raw QA run, zero-delay UI or arbitrary-recording60fps guarantee.
