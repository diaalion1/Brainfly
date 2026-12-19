# Engineering release candidate — 2026-10-25

**Engineering feature gate passed under the user's 25 October closure scope.** Named-part and object crushing, motor-gated pulse/sine/reflectance/pheromone/airflow communication, and integrated all-brain stored-scene replay are implemented. Fresh offline validation passes 396 tests, types, all three audits and both-mode browser/reset/import checks. Both four-brain 20-minute stress runs completed, with no detected unbounded memory growth, worker crashes or sustained performance decline; all recorded runtime/build hashes still match. SANDBOX late-run rendering averaged 28.21 fps; full SCIENTIFIC averaged 35.41 fps, with neural throughput reported separately.

Broader training protocols and per-neural-tick full-state recording are explicitly deferred research/engineering limitations authorized for this release. Full neural snapshots follow acknowledged stored-frame cadence; exact intervening spikes retain their ticks. Native scientific chemotaxis, conditioned motor behavior and spontaneous reproduction remain research limitations. Read [the current acceptance matrix](design/ENDGOAL-ACCEPTANCE.md) and [assumptions](design/ASSUMPTIONS.md) for exact boundaries. Portable archive integrity and clean-extraction results accompany the final completion report. Historical checkpoints below describe their original dates.

# Brainfly — Training and Final QA Tools

The dedicated SANDBOX feeding circuit now supports controlled light/scent–sugar acquisition and shock-associated suppression through actual spike-pair plasticity. The naive cue-only proboscis response is zero. Reset restores exact installed weights, and reload discards learning. See [current tools and resource installation](docs/TRAINING-AND-STUDIES.md) for the controls, recording formats, morphology assets and remaining limits.

See [extending chemicals and sensory input](docs/EXTENDING.md) for exact source APIs, supported one-file extensions and the additional work required for a new sensory modality.

Brainfly is a local 3D research sandbox with real neural kernels, rigid-body flies and a physical scent approximation. **SANDBOX** simulates 4,096 synthetic neurons. **SCIENTIFIC** simulates the complete published proofread FAFB 783 female-brain graph: 139,255 neurons, 15,091,983 directed connections and 54,492,922 detected chemical synapse sites. Both expose the same frozen BrainBackend interface.

Actual world geometry, scent concentrations, contact and local fields feed receptor currents; real LIF motor spikes drive body physics in both modes. Phase 4 is formally closed under user acceptance: SANDBOX foraging reached 7/12 original and 5/12 held-out contacts, and both-mode avoidance/paint reactions were verified with disclosed scientific proxies. Native full scientific chemotaxis remains an open research limitation. Deferred behavior studies remain tracked in the vault.

Phase 5 adds synthetic spiking drive/receptivity states, physical courtship cues, motor-only wing/abdomen activity, strict mating observations and a Communication Study Panel. The female scientific graph uses explicitly labeled reproductive sensory/motor proxies; its source cells/roles/edges remain unchanged. A bounded 50-trial screen verified scientific mating event wiring from operator-placed mounted initial conditions with removal controls. The resumed motor-gated socket assay logs sustained spontaneous SANDBOX mating in 5/9 bounded trials; the negative seeds/offsets remain retained evidence.

Phase 5 is complete under the user's 2026-10-23 acceptance of the SANDBOX lifecycle, Communication Panel and operational stored-state Replay system. A bounded lifecycle assay verifies a 1,403 ms spontaneous SANDBOX bout and a 2,734 ms explicitly operator-mounted SCIENTIFIC bout, each followed by one motor-gated egg and one naive offspring. Rejection prevents both births; female-motor/completion, wrong-mode and population-cap controls enforce the lifecycle gates. Phase 6 — Training Memory requested software deliverables are complete on 321 passing tests and both-real-mode browser/reset/reload checks, continuing original Track T. Scientific spontaneous reproduction, native coordinated locomotion/foraging, broader memory outcomes and calibrated communication remain disclosed studies. Neither neural execution nor green software tests establish calibrated whole-animal biology.

## Start the local installation

With an existing production build, run **START.cmd** on Windows, or run:

    node scripts/serve.mjs

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Node **24+** is required. The server binds loopback only, serves dist/ and has no write API. Keep the terminal open while using the app; Ctrl+C stops it. Browser ES-module and worker security require this server instead of opening index.html directly.

Runtime assets, including the full baseline, are local. Running an installed build needs no internet connection or npm install. The browser fetches only its own installed baseline files, never public data services or the development vault.

For source development:

    npm ci --ignore-scripts
    npm run dev

For validation and a fresh local production build:

    npm run check

Dependencies are pinned in package-lock.json. Installing development dependencies needs a registry connection unless cached. npm run check performs typechecking, the regression suite, immutable-weight/storage and frozen-contract/source audits, and the production build; npm run build builds without the test/audit sequence.

### Full baseline files

The current working installation contains these local public/data/fafb-783 assets; Vite copies them to dist/data/fafb-783:

| Asset | Bytes | SHA-256 |
| --- | ---: | --- |
| graph.bin | 122,701,831 | bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c |
| annotations.json | 16,387,047 | 14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37 |

Together these two assets occupy about **132.65 MiB**, before code or per-brain RAM. Each full brain allocates its own neural/working-weight state; the asset size is not its runtime memory use.

The two large assets are excluded from Git. A plain source checkout must obtain them through the development-only acquisition/packing process in [scripts/data/README.md](scripts/data/README.md), or copy matching baseline assets from this installation. Preparation requires internet access, Python, NumPy and PyArrow. The normal browser app does not require Python. Tests fail if required full-data assets are absent; fixtures do not replace the full-data gate.

## Controls and current behavior

- **Run / Pause / Step 1 ms:** fixed neural ticks coupled to acknowledged per-tick motor frames before physics advances. Backlog slows simulated time; no skipped ticks or live speed multiplier. Rendering, neural throughput, simulated/wall-time ratio and last batch compute latency are measured separately.
- **Specimens:** spawn male/female flies, select them in the arena or list, focus and remove them. Each fly has its own brain. Manual spawning retains the four-brain interactive cap; Eggs & lineage separately configures the reproduction population cap from one to sixteen, default four. The 50-body world stress regression does not establish interactive performance for 50 full brains.
- **Selected-brain experiments:** drive or stop held currents to 16 sensory neurons; inspect exact neuron IDs or observed raster spikes; stimulate or silence a neuron; edit labeled homogeneous LIF parameters; adjust normalized dopamine, octopamine and serotonin. These interventions do not implement environmental sensory mapping. Selection refreshes keep asynchronous inspector results associated with the current fly.
- **Mode switch:** confirmation replaces every live brain with a fresh target baseline. Cancel keeps the session. Objects, body state, scent and paint persist; learned weights are discarded. There is no weight translation. A female scientific graph on a male body is a proxy, not a male brain reconstruction.
- **Reset all neural baselines:** resets all live brains, including RAM learning, held currents, parameters and modulators, while retaining the world and monotonic session clock.
- **Scent and mechanics:** choose an engineering chemical preset, place a source on the arena floor, paint or clear the selected fly, change wind, add a shared physics/scent barrier, and apply a crush to a body part. Visible weighted parcels supply the same sampled concentration field. Presets use arbitrary mass units and assumed transport; they do not establish pheromone chemistry or behavioral valence.
- **Reproduction:** set mating drive/receptivity for the selected brain and apply, then run to measure actual state spike rates separately from imposed inputs. Reset clears these inputs and neural activity while retaining structural sex. SANDBOX retains 4,096 total cells with 192 environmental plus 18 separate reproductive receptors. Scientific state readouts are ordinary source-afferent proxies, not reconstructed male or calibrated female physiology. Add courtship pair places two independent brains with sex cues at 1 arbitrary unit/s and a real light cue; it does not run a behavioral script. Courtship labels observe motor activity. Two physical tarsal sockets engage only with acknowledged neural drive/receptivity, both reproductive motor outputs, rear proximity and mutual solver contact. Lost drive, rejection, missing motor evidence, damage, removal or reset releases the sockets. Mating logging additionally requires strict mounted terminal geometry and sustained mutual physical contacts.
- **Eggs & lineage:** a completed modeled bout permits female motor-gated egg laying. Set clutch size, structural mutation probability and population cap; inspect egg events and both parent links. Incubation is compressed to one second before an adult body spawns. Recombined structural seeds affect rendered size/bristles in both modes and generate a fresh synthetic SANDBOX circuit; SCIENTIFIC retains its pinned graph. Every child starts with baseline weights, zero learned edits and fresh neural state. Birth-mode provenance prevents cross-mode inheritance or weight translation.
- **Communication Study Panel:** filter sampled signal exchanges by channel/recipient; inspect a link map, channel timeline, grouped exchange dialogue, wing-envelope spectrum/spectrogram, quantized pattern frequencies and exploratory hypotheses with descriptive uncertainty; export JSON/CSV. The log retains 2,048 rows with an explicit dropped counter. Patterns use fixed engineering bins; intervals assume independent samples even though neural samples can be correlated. Chemical emitter identity is unknown even if painted flies are candidates. Airflow is an unmapped near-field observation proxy. Pulse/sine carrier song, reconstructed visual flashes, calibrated acoustics and causal meaning remain open. No intention is translated.
- **Training (Phase 6):** pair a selected fly's light or food-odor receptor cue with a gustatory sugar or noxious punishment proxy, then compare unreinforced probes. Actual ordered emission-time spike pairs provide decaying eligibility for explicit neuromodulator-gated plasticity. Curves show measured cue-only motor response before the outcome and actual working synapses changed; changed weights alone do not establish associative learning. Private weights, eligibility and bounded per-fly histories remain in RAM. Reset Memory restores the selected naive baseline and clears its trials; reload discards learning. Installed assets remain immutable. Current implementation/validation details are in [Training Memory design](design/PHASE6-TRAINING.md).
- **Record & replay:** capture actual rendered body, object, scent and study states as keyframes/deltas plus exact acknowledged per-tick spike indices, within a 32 MiB RAM cap. Export JSON or import it for isolated read-only playback; scrub, pause, step and select 60/30/15/1 fps. Capture fps, requested playback fps and achieved playback rate are shown separately. Playback reconstructs stored frames without advancing physics or neurons or restoring weights. Verify reports stored-state/metadata integrity failures, including tampering. Full PLAN state coverage and video export remain open.
- **Export event log:** downloads the separate bounded development event log; recording export uses Record & replay.

Courtship and communication logs are RAM-only historical observations. Reset and mode switches segment their analyses; they never restore live learning. Explicit recording exports contain historical states for the isolated player. The remaining original PLAN obligations are broader both-mode behavior/memory validation, complete-load multi-fly performance and adaptive-fidelity checks, full recording coverage/exports, and fresh offline final QA. See [Phase 5 supplemental design](design/PHASE5-REPRODUCTION.md), [offspring scope](docs/PHASE5-OFFSPRING.md) and the authoritative vault progress record for individual gates.

The solver is a **CPU reference LIF implementation in a Web Worker**, with sparse outgoing-edge delivery after spikes and every neuron advancing each tick. No GPU, WebGPU, WASM or multicore acceleration claim is made. A timed-out or failed worker halts the live session; reload creates naive backends.

Procedural fly meshes illustrate sex differences. Mechanics use an upright compound rigid body with direct motor forces and relaxed joints, not articulated muscle or aerodynamic simulation. Scent uses seeded Lagrangian advection-diffusion parcels and a matching grid, not a Navier-Stokes solver.

## Data and modeling provenance

The graph is the **full published proofread adult female brain release**, FlyWire Consortium **783.0, 2 June 2024**, [Zenodo 10676866](https://zenodo.org/records/10676866), licensed **CC BY 4.0**. It retains all official roots, isolated neurons and >=1-site connections; no >=5-site pair cutoff was added. The published detection threshold remains an upstream limitation. Site counts differ from aggregated directed connection counts.

Annotations are pinned to Schlegel et al.'s **v2.1.0, 30 July 2024**, repository commit ebd66db2596fcc39c6950fb54ea3efa00f7fe8a0; the author TSV was verified identical to the Nature supplement. The packer aggregates neuropil rows, sorts exact 64-bit root IDs and compacts annotations without inventing connections. The browser verifies the installed graph hash before scientific initialization. See [data preparation and attribution](scripts/data/README.md), [manifest](public/data/fafb-783/manifest.json) and [third-party notices](THIRD_PARTY.md).

Dorkenwald et al. 2024, [doi:10.1038/s41586-024-07558-y](https://doi.org/10.1038/s41586-024-07558-y), establishes graph provenance. Schlegel et al. 2024, [doi:10.1038/s41586-024-07686-5](https://doi.org/10.1038/s41586-024-07686-5), provides annotations. Shiu et al. 2024, [doi:10.1038/s41586-024-07763-9](https://doi.org/10.1038/s41586-024-07763-9), and the authors' model inform the independently reimplemented LIF/count-weight reference. The synthetic sandbox uses published motifs with engineering counts/connectivity; it is not an extracted FlyWire subgraph.

Active defaults include -52 mV rest/reset, >-45 mV threshold, 20/5 ms membrane/synaptic time constants, 0.275 mV/site effective weights and assumed whole-cell 100 MOhm input resistance. Homogeneous physiology, transmitter signs, uniform modulation and experimental nearest-pair plasticity are disclosed assumptions, not calibrated complete physiology. See [design/ASSUMPTIONS.md](design/ASSUMPTIONS.md) for values, confidence and falsifiers.

The female brain is not the whole CNS, full peripheral sensors/motors or a male reconstruction. The complete source skeleton archive has now been acquired/validated. The portable candidate distributes the lossless 6.44 GB geometry binary plus index/manifest; the original 5.36 GB parquet remains a development provenance asset. Annotation anchors and procedural bodies are not neuron morphology.

## Validation and remaining gates

Phase 2 closure check: **110/110 tests pass, no skips; typecheck, source/frozen-contract audit and production build pass**. The shared B0.5 experiment runs the same stimulus, motor-readout, modulation, plasticity, reset and independence checks against real SANDBOX and the complete SCIENTIFIC graph; both change private working weights while their baseline stays unchanged. The earlier low-level full-backend test without an opt-in motor map still explicitly asserts zero channels; the integrated worker now supplies the experimental source motor map. This is separate from the smaller development-fixture propagation tests. Selected-fly reads use generation guards, and an independent measured-wall-time timer dispatches neural work separately from rendering.

The saved original one-fly headless CPU benchmark used seed 20261021 and 1 ms ticks: about **496 neural ticks/s** quiet and **420 ticks/s** with 24 held sensory currents on a Ryzen 5 3600, Node v24.16.0. Those are short sparse-workload neural rates, not browser render fps, several-fly performance or long-run memory evidence. Original evidence is preserved in vault LOGS/phase2-full-benchmark.json.

The user-authorized SANDBOX acceptance target is **20 measured rendered fps** (amended from the former 30 fps on 2026-10-22). SCIENTIFIC has no fixed fps target. This changes the threshold, not prior measurements or neural ticks.

**Phase 2 closed on 2026-10-22.** Four independent SANDBOX brains with active scent achieved 29.8–30.9 rendered fps across 257.8 seconds; a fresh browser confirmation achieved 33.3 fps / 1,000 neural ticks/s. This passes the 20 fps Phase 2 target. Full SCIENTIFIC saved samples achieved 30.0–35.7 rendered fps while simulating 350–441 neural ticks/s, with actual rates shown separately. Visible-only fallback draws resolved browser animation-callback starvation without changing neural timesteps. The former 1 fps samples remain historical. Cancellation, confirmed downgrade to 4,096 source neurons and restoration to all 139,255 neurons passed with truthful badges and fresh neural baselines. Regional rates use exact counters and retained-population denominators. A 65-second dense headless profile supplies bounded finite-state/reset/memory/GC evidence, not browser or leak-free claims. See [design/PROGRESS.md](design/PROGRESS.md) for logs and exact scope.

Phase 3 integration and Phase 4 engineering acceptance are closed. Phase 5 is complete under the user's accepted SANDBOX lifecycle, Communication Panel and Replay milestone. Phase 6 — Training Memory requested software is complete: 321/321 tests, source/ownership/neural audits, typecheck/build and actual both-mode reset/reload evidence. Scientific spontaneous reproduction and coordinated locomotion/foraging, broader memory outcomes and calibrated communication remain explicit research studies. Original Phase 6 complete-workload multi-fly performance/adaptive fidelity, full Phase 7 recording coverage/exports and Phase 8 offline/end-goal/resource QA remain open. Morphology acquisition and the loading chunk warning remain tracked. Live time-lapse is excluded.

The 321-test full-check checkpoint precedes a final one-line UI auto-pause correction when resetting one fly while another trial is pending. That correction passes 12 targeted tests, typecheck, neural-path audit, rebuild and an actual two-fly browser control with exact trial duration and automatic pause; core learning source is unchanged. Detailed chronology and original logs remain in the progress record.

Learning is private RAM only; immutable baseline assets contain no acquired memories. No browser learned-state persistence, remote runtime service or runtime vault reads are used. Mode switch/reset/reload never restore learned state. Recording import opens the separate historical read-only player and cannot restore a live brain.

## Repository guide

- src/contracts.ts and design/CONTRACTS.v1.ts: frozen v1 contract and mirrored evidence.
- src/brain/: graph parser, exact IDs, synthetic circuit, LIF dynamics and both real backends.
- src/runtime/: worker RPC, local baseline verification, coupled runner and asynchronous selection readers.
- src/world/: physics, procedural meshes and shared parcel/concentration model.
- src/main.ts / src/app.ts / src/scene.ts: application bootstrap, controls and Three.js arena.
- tests/: real/full-data, world, contract, scheduling, isolation and regression checks.
- scripts/audit.mjs: frozen-contract and runtime storage/network boundary checks.
- design/: development decisions mirrored from the external vault; the runtime app does not read them.

The full project remains **in progress**.

## Historical Phase 3 integration and strict audit

This section preserves the Phase 3 milestone evidence; later acceptance and the current validation instructions above supersede its checkpoint status/count. At that checkpoint, **155/155 tests** passed with strict typechecking, source/frozen-contract audit, AST neural-path audit and production build. Physical sensors are in src/mapping/world-sensors.ts; exact receptor profiles/encoding in src/mapping/sensory.ts; the experimental scientific source motor partition in src/mapping/motor.ts. The worker applies observations at each brain's local tick and holds them for at most 32 simulated milliseconds. Every fixed 1 ms motor frame advances physics and scent separately. No ticks, weights or graph connections are invented to produce movement.

Use **Physical sensory inputs** to enable/disable environmental delivery, select a scent/sugar/light/humidity/heat/substrate-vibration cue, then choose **Place source** and click the arena. The population/motor-cell inspector exposes actual source IDs, missing populations and the uncalibrated body mapping. Scientific subgraph thermal input is unavailable and rejects visibly before stepping. Neural baseline reset clears learning/input state; enabled physical sensors resample at the next boundary.

Actual physical samples cause normal-gravity movement in both real backends. Silencing actual motor cells leaves upstream spikes but removes active output and matches passive settling exactly. The strict source review found no animation state machine, authored gait/wing oscillator, food/goal controller or sensory-to-body bypass. It reviewed 32 runtime TypeScript files and 53 physical/motor mutation sites; 17 injected bypass cases are rejected by audit regressions. Passive gravity/contact and operator setup remain physical inputs, not active behavior rules. Details: [design/PHASE3-MAPPING.md](design/PHASE3-MAPPING.md).

The fresh four-fly physical-sensing browser workload rendered at 33.3 fps with 4,846 scent parcels and 983 neural ticks/s. Full scientific rendered at 33.3 fps with 319 neural ticks/s and nonzero motor output. These are specific measured workloads, not scientific speed promises or the later communication/training load gate. The existing loading chunk warning remains visible.

## Historical first Phase 4 foraging screen

This initial negative screen is retained unchanged as evidence; subsequent studies and the user-accepted Phase 4 closure above supersede its former open-gate status. Run `node --experimental-strip-types scripts/foraging-assay.mjs <output.json>` for the bounded study (development artifacts only). The initial fixed assay used 48 SANDBOX and 8 full SCIENTIFIC trials, paired food-emission/no-emission/olfactory-silenced/motor-silenced conditions, 2 neural seconds each, real prewarmed plumes and per-tick motor/world commits. All 14 motor-removal controls passed, and olfactory-silenced paths matched no-emission paths. **Zero sugar contacts and no consistent directional criterion passed.** One of 12 SANDBOX initial-plume preconditions is flagged; both full scientific pairs had usable initial scent. At that checkpoint, Phase 4 foraging remained open; movement was not relabeled as food finding. Tuning must remain a defensible neural/sensory/body model, never an odor-to-turn or goal-to-force rule.
