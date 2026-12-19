# Architecture and dependency map

Contract v1 is frozen before module implementations. Source snapshot: CONTRACTS.v1.ts; SHA-256 852c4ee03a585cef5e988b0f61ab2e12d0affe5f7c726b657b4817977af877cc. Any signature change requires version update/rationale and both-mode contract tests. Backend-local step tick intervals are [firstTick,lastTick); baseline reset preserves tick. Coordinator must retain a session↔backend tick-origin mapping when real mode-switched brains are integrated; no fake historical stepping.

Browser shell → descriptor/config/clock/event log. Composition root → ModeCoordinator → BrainBackend. World+Scent → SensoryMapper → receptor commands → BrainBackend → MotorMapper → Body/physics. Communication observes physical signals; Reproduction consumes neural outputs and structure only; Training changes private working weights through neural API. NeuralView reads activity/inspection. RecordingAdapter observes exact state; Recorder produces artifacts; ReplayPlayer has no BrainBackend reference; isolated Verifier starts naive engines.

| Track | Required inputs | Allowed parallel work |
| --- | --- | --- |
| Foundations/contracts | none | first, small |
| Brain: reduced + full assets/dynamics | frozen v1 | world |
| World: bodies/physics/scent/paint | frozen v1 | brain |
| Mapping | real brain + world | finish before behavior |
| Emergence | mapping | validation/profiling continuous |
| Comms/training/reproduction | behavior; reproduction needs comms | feature tracks |
| Multi-fly | behavior | continuous profiling |
| Recording | real behavior + both backends | after Phase 4 and realistic load |
| Final QA | all gates | no completion shortcuts |

Worker protocol will use {contractVersion,requestId,command,payload}; responses {requestId,ok,result|error}, DTOs only, validated numeric bounds and declared IDs. Worker stepping serializes requests. Engine-owned arrays stay private; transferable readouts are copies/double buffers, never baseline or working weight ownership handed to UI. Baseline file assets immutable/hash-verified; graph IDs use strings/64-bit representation.

The Phase-1 mode fixture is not a live fly; the UI clock is not connected to biological simulation. Pending actual workers, graph loaders, solver, physics and recording are never marked ready. Source doubles are named ContractBrainStub, WorldStub, etc. Runtime never reads vault notes.

Mode switching is a tick-boundary transaction. Stage initialized baselines; commit all or none; discard old buffers, retain world/scent/paint/structural lineage. Cleanup errors after commit are explicit, not pretend rollback. Constructor contract requires fresh backend instances; returned mode is checked.

UI direction follows the plan: dark scientific Operate workspace, no invented neural charts, arena reference geometry only, native reset-confirmation dialog, accessible labels/focus, responsive controls. No extra aesthetic approval gate introduced because user explicitly directed Phase-1 work after the specified questions.
