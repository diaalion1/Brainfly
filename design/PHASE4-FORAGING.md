# First foraging screen — 2026-10-22

**Result: neural causality verified; directional sugar foraging NOT established. Phase 4 remains open.**

| Mode | Paired seed/bearing cases | Trials | Usable initial scent | Sugar contacts (all conditions) | Directional candidates |
| --- | ---: | ---: | ---: | ---: | ---: |
| SANDBOX |12 (3 seeds,4 bearings)|48|11/12|0|0/12|
| Full SCIENTIFIC |2 (1seed,opposingX)|8|2/2|0|0/2|

Each case compares actual food-emission, no-emission, olfactory-silenced and all-motor-silenced conditions. Every trial uses2000fixed1msLIFsteps and2000corresponding1msworld/scent commits; physical inputs held20ticks,30sactual plume prewarm,source 2.5 mm from initialbody,sugar radius.5 mm. Proxies, gains and source conditions were fixed before outcomes. All14 motor-removal controls pass and olfactory-silenced paths match no-emission paths. No manual current/motor command, learned weights, new edge, odor→turn rule or source-dependent mapping fit was used.

One sandboxinitial-plume precondition fails:seed 20261023,-X,level 0.071 belowpredeclared0.1. It later reaches0.168 and3392 olfactoryspikes; this does not erase the initial failure. The remaining13 pairs have usable scent at the start. Full+X has635,541 olfactory and4,997 motor spikes,final 3.167 mm from sugar versus3.679 mm no-emission; full-X has12,970 olfactory and5,047 motor spikes,final 8.281 mm versus7.963 mm no-emission. Neither reaches sugar or meets the preregistered paired criterion.

The complete56 trials took108.33 wall seconds. Raw61.7 MB evidence, parameters, paths, every acknowledged motor frame, exact neuron counts/source hashes and zero-weight-change checks: phase4-first-foraging.json. Reproducer: repository scripts/foraging-assay.mjs. This short exploratory screen is not a statistical no-learning/no-foraging proof; it establishes that current untuned circuits have not passed the tested criterion. Chemical selectivity/valence, source motor effectors and synthetic bilateral tuning remain explicit scientific/model gaps.

Next work must use defensible neural/sensory/body calibration and repeat the same controls plus held-out seeds/bearings. A lucky collision, neural motion or faster rendering cannot close the foraging gate.
