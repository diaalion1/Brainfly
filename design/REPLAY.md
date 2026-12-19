# Replay contract v1

No live time-lapse. Live clock: fixed ticks, 1× only, pause/resume/single tick. Backlog slows simulated time; no silent skipped ticks or coarse catch-up step.

Envelope: schema/engine/contract versions, build and asset hashes, seed/named PRNG streams, tick sizes/platform math scope, ISO date, mode segments, measured capture render frames/duration/fps, ordered tick+sequence inputs, exact keyframes/deltas and checksums/truncation status. Inputs include spawns, paint, sliders, crush, training, reset, inspection perturbations and mode switches. State covers neurons/weight deltas/motors/body/damage/scent/particles/comms/lineage/PRNG counters.

Player reads stored states only: no resimulation or fabricated neural interpolation. Default requested playback 60 fps; achieved playback measured separately. Finite captured states stay finite; repeating states for display never creates new neural samples. Every paused/scrub/end/error state retains 'Playback at [N] fps — recorded at [X] fps on [date] — seed [S] — mode [segment]'. No '60 fps simulation' claim.

Verify is a separate isolated naive runner: matching engine/assets + seed/inputs, compare canonical state hashes, fail with first differing tick/field. Tampered seeds fail. No verified runner becomes a live fly. Cross-platform floating point identity is not promised without evidence.

Only live RAM holds learning. Exported recordings may contain historical learning for read-only replay; imports go to player only. No BrainBackend.restore/import, browser database/cookie/storage, remote learned-state service or runtime vault access. Browser downloads require explicit export; web pages cannot silently write F: paths. A later local dev helper may copy study artifacts to vault LOGS without restoring them.

Phase 1: recording/player/verifier contracts and inert stubs only. Record/Verify controls disabled with reason. Seed/event/clock tests are not evidence of full neural determinism. Phase 7 gates remain open.


## User-authorized replay guardrail — 2026-10-23 (supersedes seed-rerun verifier above)

Playback and Verify reconstruct stored actual state deltas/keyframes and actual spike samples. Neither re-simulates floating-point physics from seed. Seed remains descriptive metadata and is integrity checked; tampering fails a stored-envelope checksum. A separate neural deterministic test is not a claim that cross-platform physical trajectories match. The former isolated seed/physics re-run Verify requirement is superseded by the user's explicit instruction.

Installed supplemental format brainfly-state-deltas-v1 records per-render snapshots/deltas with60-frame keyframes, original mode segment, actual capture draw-span fps, exact per-acknowledged-ms spike indices, checksums and explicit truncation. Captured channels: body poses/velocities/joints/damage/motors, objects, physical sockets, actual scent parcels/sources/paint/palette, visible cue markers, mode descriptors, retained courtship/comms/lineage. Last spike ticks arriving after the last rendered state are archived in tailSpikes; no extra visual/neural samples are invented. Delta reconstruction is exact, no interpolation or simulation. Deep-frozen imported player state is separate from the live world. The player has no baseline/working-weight setter.

Requested playback60fps uses the actual display scheduler; achieved recorded-frame and display rates are reported separately. No recorded frames are silently skipped to hide slow playback. Hardware/browser may achieve less. Every playback/pause/scrub/end state keeps original capturefps/date/seed/mode. Export/read-only import is explicit; no learned-state import, automatic saving, runtime vault reads or browser persistence. A32MiB cap stops capture visibly. Current Verify checks noncryptographic corruption checksums, format and reconstruction, not recording authenticity.

Phase7 is partially implemented. Missing original end-goal coverage: full per-neuron membrane/synaptic-state recording and explicit historical weight deltas, complete sensory-field/internal state coverage, video and unified CSV export, broader full-SCIENTIFIC/mode-switch browser performance and final offline restart matrix. No full Phase7 completion claim.

### Recovered-checkpoint review

Before the application enters playback, a separate scene validator checks every reconstructed frame, all six required display arrays, body identity/sex/structural seed/poses/joints/damage/motors, object geometry, scent parcels/sources/palette and cue markers. Generic recording integrity checks are retained separately. Missing scene channels cannot read live-world data as a fallback. Invalid imports retain a visible frame-specific error and leave the previous valid player intact. Reused fly/object/marker IDs must update recorded phenotype, extents and color; return-to-live rebuilds the live appearance.

Capture appends visual states only after a successful actual draw. Failed/unavailable draws accrue no captured-render frames; pending actual spike ticks remain available for the next successful frame or stop tail. Replay shows the recorded specimen count separately from the unchanged live population. A fresh restart/import of the four-fly offspring recording kept live time0.000 and one naive live fly while rendering four recorded specimens. This is a stored-state display check, not resimulation or restoration.


## Current export/coverage amendment — 2026-10-24

Scene recordings additionally capture exact sensorSources, internalStates, worldExtras and physicalInputsEnabled at successful draws. Scene CSV now contains every stored top-level channel, input, spike and metadata as reconstructible keyframes/deltas. Bounded WebM uses isolated stored-state drawing and explicitly discloses codec timing limits; no live stepping or learned restoration. Separate Full neural study captures all neurons of the selected brain at its declared cadence, exact spikes each tick and complete sparse historical working-minus-baseline weights. These studies are not integrated into scene playback for all brains; that original full-session coverage requirement remains OPEN. See LOGS/final-replay-*-20261024* and current root browser evidence.


## Current integrated scope — 2026-10-25
Every live brain now joins matching stored scene frames with complete neural arrays, pending inputs/delays, actual motors, parameters/modulators and sparse working-minus-baseline weights. IEEE bits/source IDs use lossless raw/repeated-word encodings; exact intervening spikes keep local ticks. JSON/CSV/WebM and read-only inspection/Verify are installed. The 128 MiB accounted capture and 256 MiB import caps supersede historical32 MiB. Per-neural-tick whole-world arrays are explicitly deferred under CLOSE-A02; no intermediate state is invented. See docs/REPLAY-STATE.md and current ENDGOAL-ACCEPTANCE.md. Current both-mode offline restart/tamper/import tests pass; these records never restore live learning.
