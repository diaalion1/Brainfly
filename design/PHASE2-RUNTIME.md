# Phase 2 supplemental runtime contract v1 — 2026-10-22

Frozen BrainBackend v1 is unchanged. Runtime transport and observations are supplemental engineering APIs; never a learned-state import interface.

- BrainWorkerPool: create(mode, seed, tickMs) creates an independent handle. request(command,payload,brainId) correlates acknowledgements by increasing requestId. advance(fly/brain map,ticks) returns one actual motor frame per requested neural tick. Runner advances world only after acknowledgement. Worker error/messageerror/deadline permanently closes and terminates the pool. No retry from an unknown tick.
- Worker calls are serialized. Methods allowlisted in brain.worker.ts. Graph loads only from exact same-origin baseline allowlist, SHA checked before decode. Shared immutable graph input does not share per-brain working weights, parameters, modulators, state or learning.
- CoupledRunner owns accumulated wall-time debt and exact fixed ticks; bounded batches slow simulated time rather than dropping debt. Pause does not clear existing debt. Reset restores neural baseline/state while retaining each brain's monotonic neural clock; a newly created mode starts a new local neural clock. World time persists.
- SimulationDriver.start() is idempotent, schedules a 16 ms timer with measured monotonic elapsed time independently of RAF. setPaused(value) resets the timer observation clock and forwards pause without clearing runner debt. App calls it on mutations/run/visibility pause. dispose() cancels, ignores queued callbacks and prevents restart. Timer delays are reported by throughput/backlog, not hidden by larger ticks.
- LatestSelectionReader.run(read,commit,onError) supersedes every prior generation, awaits aggregate reads, commits only latest data atomically and suppresses stale failures. invalidate() precedes selection/reset/mutation. Inspector, activity and exact-neuron reads have independent readers. This handles A/B/A and same-fly mutations, not only object identity changes.
- Supplemental observations: describeDiagnostics/readParameters/readRaster contain current state only. Raster contains exact event tick/index pairs with bounded history/dropped count. Whole graph can compress many rows into one display pixel; clicking picks a nearby observed event, resolves its real ID through inspect, and does not infer unseen firing. No fabricated neural interpolation.

Replay remains a separate Phase 7 contract. Event logs and browser profiles are development evidence, not deterministic recordings. No live weights are written to vault or browser storage.

## Supplemental runtime contract update — region observations, fidelity and rendering

Frozen BrainBackend v1 remains unchanged. These are supplemental worker/observer and scheduling APIs.

### Regional observations
- Installed regions.json/regions-manifest.json are same-origin allowlisted baseline-derived reporting assets. Verify byte size/SHA and full graph association; exact root IDs/codes/counts are checked before use. Full source graph and manifest are unchanged.
- parseRegionMembership binds the complete parent ID order; projectRegionMembership maps a selected subgraph by exact ID and recounts its retained region cells. Unknown/duplicate IDs reject. Synthetic SANDBOX returns no anatomical partition.
- readSpikeCounts observes complete actual cumulative counters; region reporting never infers spike totals from a truncated raster. readRegionRates uses a captured baseline snapshot and exact local neural tick delta. Each region exposes name, retained cell count, exact spike count and meanHz; report carries scope, partition disclosure, from/to ticks and neural duration.
- resetToBaseline also refreshes the observer baseline at the **retained monotonic local tick** after counters clear. Creation/replacement captures a fresh baseline. An earlier snapshot may instead define an explicitly labeled last window. A decreased counter, mismatch or invalid denominator fails visibly.
- Selected-fly regional reads use the same generation/invalidation discipline as other observers. Importing any observer snapshot into a live brain is unsupported.

### Fidelity transport and transaction
- Worker creation accepts supplemental scientific fidelity full/subgraph. It verifies the full parent first, then derives the deterministic real-ID induced subset when explicitly requested. No load failure silently chooses a subgraph or synthetic backend.
- Full/subgraph are both SCIENTIFIC BrainBackend mode, distinguished by scope, descriptor badge, capability and retained/parent counts. The coordinator's supplemental same-mode replacement option stages all fresh handles and commits atomically under the existing confirmation/reset rules.
- PerformanceGuardrail is an observation-only policy: running full scientific, measured thresholds (default 20 rendered fps / 0.5 simulated s/s), 3-second warmup plus 3-second continuously low observation. Dismiss retains full; explicit reviewed confirmation is required to replace it. Recovered or invalid samples reset the low interval. A clock regression cannot inherit a future interval.

### Actual drawing independent of simulation
- ResponsiveRenderLoop combines browser RAF with a **visible-only** 16 ms watchdog. If RAF gaps exceed 100 ms, the watchdog may request an actual draw. A shared minimum 25 ms between accepted draws bounds repeated calls and prevents RAF/watchdog duplication; it is a pacing bound, not an achieved-fps promise.
- The draw callback uses the latest acknowledged world and actual neural observer state. Re-drawing a state is allowed; inventing intervening spikes, extrapolating neural events or claiming more simulation samples is not.
- Successful renderer timestamps feed the measured render meter. Scene CPU submission time/draw calls, RAF/fallback state, frame p95, neural ticks/s and simulated/wall ratio remain separately labeled. Timer frequency and configured targets are never reported as measured render fps.
- UI drawing has no authority to advance neural/world ticks. SimulationDriver independently accumulates measured monotonic wall debt; CoupledRunner advances only acknowledged neural/motor frames. Slower simulation increases visible debt rather than skipping ticks.
- Start/dispose remain idempotent; disposal cancels both RAF and watchdog and queued callbacks cannot draw afterward. Hidden tabs do not draw through the watchdog and live simulation is paused by the visibility policy.
- Scent already uses a single Points submission. Reused geometry/material/buffers reduce scene preparation work; the visible plume continues to use actual weighted parcel positions and the matching concentration field. Neither batching nor buffer reuse changes chemistry, neural timing or scientific fidelity.

These implementation contracts await the root agent's final measured browser profile and end review. No final achieved render rate or phase-gate closure is asserted here.

## Final review — 2026-10-22
The root resumed check passed110/110 tests, typecheck, source/frozen-contract audit and build. Full-browser cancellation/confirmed subgraph/full restoration and actual rendered performance exceeded the20fps SANDBOX Phase2 target. Regional full/retained reporting was exercised. Phase2 is CLOSED; see PROGRESS.md and LOGS/phase2-resume2-browser-evidence.json. Earlier pending-review language in this document is historical. The scientific body map remains zero pending Phase3, and no morphology or final end-goal completion is claimed.
