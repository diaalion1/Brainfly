# Contracts v1 — freeze before module implementation

Units: world metres/seconds; neural ticks integer, fixed dt in ms; receptor current nA; normalized motor channels [-1,1]; modulators [0,1]. No tick skip or live speed multiplier. Root IDs strings. DTOs structured-clone safe; no class/function messages. Errors throw explicit ContractError codes. All unimplemented modules return status=stub and inert outputs.

BrainBackend: initialize({seed,tickMs}); descriptor(); stimulate({tick,currents:[{receptorId,currentNA}]}); step(ticks)->{firstTick,lastTick,motors,spikes,status}; readMotor(); readModulators(); setModulators(patch); activity({offset,count}); inspect(id); perturb({kind:stimulate|silence,id,value,ticks}); applyPlasticity({reward,ticks})->{applied,changedSynapses,status}; resetToBaseline(); dispose(). All worker-facing commands async; descriptor sync metadata. No live learned-state import/restore; recording adapter separate.

World: step(dt,motors by fly); snapshot(); spawn(spec); damage(fly,part,force); remove(id). Body: channels->joint/rigid-body forces only. Scent: emit(source), paint(fly,chemical,amount), removePaint, step(dt,wind), sampleScent(position), snapshot. Sensory: sample(world,scent,fly)->receptor currents. Motor: apply(fly,channels). All seed/params explicit.

Communication: observe(tick,signals), study()->inference with confidence/label. Reproduction: evaluate(tick,neural reproductive outputs), lineage(); output structure only, never weight handles. Training: trial(spec), curves(), reset(). NeuralView: inspect/region rates/raster via brain reads. AssetProvider: load local immutable validated graph and manifest (counts/hash/license/filtering); no remote data fetching.

RecordingAdapter: read-only capture tick/checkpoint; never live restore. Recorder: start(metadata), append(inputs,state), stop()->Recording. ReplayPlayer: load(recording), frame(index), segment(index), pause/play/scrub; only stored state, no BrainBackend reference. Verifier: verify(recording)->pass or first diff in isolated seeded runner. Stub verifier returns unavailable, never pass.

Foundations: seeded PRNG with named streams; bounded fixed-tick clock with retained backlog; validated config; bounded RAM event log and explicit export. Events: version, tick, sequence, source, kind, payload. ModeCoordinator transaction handles confirmed all-fly replacement and rollback; world outside transaction is not mutated. Descriptor contains mode/display badge/readiness/capabilities/approximation list/actual and planned counts; UI never claims ready from requested mode.

Source-of-truth signature snapshot: BrainBackend + all module DTOs will be src/contracts.ts, copied verbatim here as CONTRACTS.v1.ts and SHA-256 recorded after type validation. Any subsequent signature change requires v2/update rationale and shared contract checks, not silent drift.
