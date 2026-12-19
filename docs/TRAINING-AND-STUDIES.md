# Training and neural studies

Use the local app with `npm run build` then `npm start` or `START.cmd`. All biological assets and dependencies are local after installation. The two modes retain their distinct badges and performance measurements.

## Controlled session learning

Select a fly, keep **Isolate sensory inputs** enabled, and use Light or Food odor at intensity 0.8, outcome strength 0.8, 500 ms settling and a 500 ms cue/outcome window. Probe before training, run twelve sugar pairings, then probe again. The default curve reports the actual cue-only mean proboscis motor, separate from locomotion. Exact trial measurements and RAM fingerprints are inspectable. No smoothed or fabricated learning samples are added.

The dedicated synthetic circuit has separate visual and odor relays, a subthreshold feeding projection, gustatory-driven feeding relays and actual proboscis motors. Shock pairing recruits a separate inhibitory feeding pathway; signed spike-pair eligibility can strengthen that pathway. Twelve shock pairings after acquisition suppress the acquired feeding response under the tested protocol. No trial label, reward scalar or stimulus directly sets a motor or force. Missing receptor/motor/inhibitory populations and dopamine/reward-zero controls establish separate causal boundaries.

This is an authored reduced neural circuit and an engineering demonstration, not measured fly anatomy or calibrated learning physiology. A 0.65-intensity cue did not acquire the response after twelve pairings; the negative result remains recorded. Full SCIENTIFIC supports the same training, weight-update and reset interfaces, but useful stimulus-specific conditioned motor behavior remains an unresolved research limitation.

**Reset Memory** clears only the selected fly’s learned weights, neural state, imposed hunger/stress and trial curves. The external world remains. Reset all clears each live brain. Reload discards every live learned state and RAM study. A read-only recording can never restore a live brain.

## World and internal controls

Choose **Place water** or **Place predator**, then click the arena floor. Objects can be removed through their list. Water has an actual physical contact surface and a moisture/contact-to-hygrosensory proxy. It adds no sugar or reward and does not establish drinking physiology. The stationary predator proxy samples visible angular extent with actual occlusion and recruits declared visual/aversive afferents. It does not chase or script escape.

Hunger and stress are per-fly RAM inputs. Hunger scales existing food/sugar exposure up to the existing sensory cap; stress supplies tonic aversive afferent input. Apply changes to the selected fly. Isolated training excludes these inputs. These are explicit engineering proxies; actual motor spikes remain the only active body-force authority.

## Full-population neural JSON and CSV

**Full neural study** captures the selected live brain independently of scene replay. Choose full-state cadence (100, 10 or 1 neural ms), a payload budget, then Start neural capture. Every neuron is included in each state snapshot. Every tick includes exact spikes, including empty ticks. The snapshot includes membrane/synaptic state, refractory deadlines, spike counters and rates, external/queued inputs, delayed emission ring, perturbations, modulators and parameters. Complete sparse working-minus-installed-baseline weight states accompany start, plasticity, reset and stop; omitted edges equal the pinned baseline. Source root IDs remain exact decimal strings in exports.

Stop and download Neural JSON or CSV. CSV contains metadata, context, neuron, spike and weight rows, with absolute neural ticks and declared cadence. Intermediate membrane states are never invented. The full scientific graph can fill 64 MiB after about eight neural ms at every-ms cadence in a quiet workload; 100 ms snapshots retain a longer interval. Capture stops visibly before an event exceeds its budget. Export/worker copies use additional temporary memory.

Mode replacement archives completed prior-brain segments for export. The archive is bounded to 256 MiB of accounted payload and 32 segments; export and discard old segments when full. Scene replay stays isolated from paused live brains. This supplemental neural study is not a resumable physics/plasticity checkpoint. Scene CSV now exports all stored world/scent/communication/lineage/input/spike channels. Bounded WebM draws reconstructed scene frames with capture/date/seed/mode provenance, up to 3,600 frames/60 seconds/128 MiB; requested and actual submission rates are distinct and browser codec cadence is not certified. Full neural studies are still separate from scene recording/playback; integrated all-brain neural/session coverage remains an original-plan obligation.

## Acquired morphology resources

The complete original [Schlegel et al. skeleton archive](https://zenodo.org/records/10877326) (CC BY 4.0) is locally installed at `F:\BrainflyAssets\morphology\sk_lod1_783_healed_ds2.parquet`. It contains 139,273 source neurons and 268,281,651 nodes; all 139,255 installed graph neuron IDs are covered. Eighteen additional source IDs are retained explicitly. The validator checks every coordinate, radius, node ID, parent, connected component and cycle, together with exact source bytes and hashes.

`public/data/fafb-783/morphology/manifest.json` pins provenance and hashes. Its 29 MB index gives per-neuron bounds/counts and byte windows into the complete lossless `swc-783-full.bin` (6,438,759,624 bytes) installed on F:. Each node uses 24 little-endian bytes: node i32, parent i32, x/y/z f32 nanometres, radius i32 nanometres. Source healing and 2× downsampling are retained. Point-neuron electrical dynamics and the current anchor viewer do not use skeleton shape.

The local production server reads an explicit `work/morphology-installation.json` containing `{"directory":"F:/BrainflyAssets/morphology"}`, or the `BRAINFLY_MORPHOLOGY_DIR` environment override. It serves only the fixed geometry route, with byte ranges and manifest-size checks, without copying the multi-gigabyte file into the build. When moving an install, copy the immutable F: asset directory too and update this local mapping. This directory contains source anatomy, never learned state. `scripts/data/morphology.py` reproduces validation, indexing and optional explicitly budgeted binary packing.

## Scope still open

Crushing, dynamic engineering communication and integrated all-brain stored-frame inspection are now implemented; see [current feature scope](FEATURES-20261024.md). Full arrays follow declared scene-frame cadence. Broader training cue/protocol/outcome coverage, original per-tick reconstruction, the extreme/full-feature workload matrix and general sensor-extension contract remain open. Native scientific chemotaxis/conditioning/spontaneous reproduction remain separate research limits. No whole-project completion is claimed.
