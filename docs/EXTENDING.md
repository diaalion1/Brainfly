# Extending chemicals and sensory input

This guide describes the installed source APIs. Brainfly has no dynamically loaded sensor-plugin interface. A new transport preset or an alternative transducer within an existing modality can require one production-source file. A new independently addressable sensory modality requires coordinated changes. Tests, scientific assumptions and documentation still need updating even when the implementation fits in one file.

## What can be a one-file implementation?

| Change | Production implementation | Limits |
| --- | --- | --- |
| Another named chemical with its own color, diffusion and decay | Add one entry to `DEFAULT_CHEMICALS` in `src/world/scent.ts`. | The initial chemical selector and renderer palette use the registered list. This creates a transported chemical, not a selective receptor or known behavioral meaning. |
| Another source instance of an existing field | Call `setLight`, `setSugar`, `setHumidity`, `setTemperature` or `setVibration` on `WorldSensorEnvironment`. | Existing app controls already create these field types. A new named UI tool needs UI/event handling changes. |
| Alternative observation/transduction using existing source state and an existing modality/feature | Change `WorldSensorEnvironment.sample()` in `src/mapping/world-sensors.ts`; the thresholded thermal example below needs no additional production module. | It reuses existing receptor identity and output channels. It does not add a separately selectable receptor class or establish biological tuning. |
| New chemical-specific neural selectivity | Update the world transducer and receptor profile/mapping as needed. | Registering a chemical alone does not assign sensory cells, source anatomy, valence or a learned association. |
| A genuinely new modality, source type, independently controllable sensor or new worker payload | Multiple modules; see the integration list below. | There is no general one-file plugin seam for these changes. |

## Chemical APIs

`Chemical` and `ParticleScentField` are implemented in `src/world/scent.ts`. Positions are metres, diffusion is m²/s, decay is s⁻¹, and emission is arbitrary mass units/s. Color is a numeric RGB value. Chemical IDs are strings; use a unique simple ID and plain text label for source presets. The field permits at most 32 registered chemicals and 256 continuous sources.

For a permanent new preset, add an entry such as this to `DEFAULT_CHEMICALS` and rebuild:

```ts
{ id: 'mint-demo', label: 'Mint demonstration proxy', color: 0x8acbbb,
  diffusionM2S: 8e-8, decayPerSecond: .08 },
```

The app builds its chemical selector from `scent.chemicals()` at initialization. The renderer consumes the registered palette and each parcel's chemical ID. No separate hard-coded renderer color table is required. Registering a chemical after the app has already constructed its selector does not append a new HTML option automatically.

The same preset can be registered through the concrete API in an integration or experiment. For example, a script saved as `work/extension-demo.ts` can use these imports:

```ts
import { ParticleScentField } from '../src/world/scent.ts';

const scent = new ParticleScentField({ seed: 20261024, turbulenceMPS: 0 });
scent.registerChemical({
  id: 'mint-demo', label: 'Mint demonstration proxy', color: 0x8acbbb,
  diffusionM2S: 8e-8, decayPerSecond: .08,
});
scent.emit({
  id: 'mint-source', chemical: 'mint-demo',
  position: { x: .002, y: .001, z: 0 }, emissionPerSecond: .02,
});
scent.step(.02, { x: .0005, y: 0, z: 0 });
console.log(scent.sampleScent({ x: .002, y: .001, z: 0 }).concentration);

// Paint emits from the supplied current physical fly position.
scent.paint('fly-1', 'mint-demo', .02);
scent.updateFlyPosition('fly-1', { x: 0, y: .00061, z: 0 });
scent.step(.02, { x: .0005, y: 0, z: 0 });
scent.removeSource('mint-source');
scent.removePaint('fly-1', 'mint-demo');
```

Run a saved experiment with `node --experimental-strip-types work/extension-demo.ts`. `ParticleScentField` is a concrete class with supplemental methods such as `registerChemical`, `removeSource`, `updateFlyPosition` and `chemicals`. Those methods are not all part of the frozen minimal `ScentField` interface in `src/contracts.ts`.

Visible weighted parcels supply the sampled concentration raster. Keep that shared mass path; do not add a second decorative plume and report it as sensed concentration. The app updates painted fly positions after each acknowledged motor/physics step and then advances scent transport. A standalone integration must supply the same current physical positions itself.

### Chemical identity does not determine neural meaning

The current world sampler reports every local chemical concentration. Generic olfaction pools all sampled mass; the coarse `foodOdor` feature pools every chemical except the exact ID `alarm`. `alarmOdor` samples only `alarm`. Reproductive odor additionally recognizes the opposite-sex `male`/`female` ID and an optional registered `courtship` ID. These rules are in `src/mapping/world-sensors.ts`.

A new `mint-demo` preset therefore reaches the existing broad non-alarm olfactory path. It does not acquire mint-specific receptors or demonstrated attraction. Arbitrary chemical selectivity and valence remain uncalibrated. Dynamic communication currently emits the built-in `male`/`female` chemical IDs; adding a preset does not change that emission policy. Transported chemical origin remains ambiguous after mixing.

## Existing physical field and receptor APIs

Continue the preceding script with an existing thermal field:

```ts
import { WorldPhysics } from '../src/world/physics.ts';
import { WorldSensorEnvironment } from '../src/mapping/world-sensors.ts';
import { SandboxBackend } from '../src/brain/backends.ts';
import { buildSandboxReceptorProfile } from '../src/mapping/sensory.ts';
import { deliverWorldSnapshot } from '../src/runtime/sensory-delivery.ts';

const world = new WorldPhysics();
world.spawn({
  id: 'fly-1', sex: 'female', birthMode: 'SANDBOX', structureSeed: 20261024,
  position: { x: 0, y: .00061, z: 0 },
});
const environment = new WorldSensorEnvironment();
environment.setTemperature({
  id: 'warm-spot', position: { x: .001, y: .0007, z: 0 },
  radius: .004, delta: 6,
});
const observed = environment.sample(world, scent, 'fly-1');
console.log(observed.observations.temperatureC, observed.features.warmth);

const brain = new SandboxBackend();
await brain.initialize({ seed: 20261024, tickMs: 1 });
try {
  await deliverWorldSnapshot(brain, buildSandboxReceptorProfile(),
    brain.describeDiagnostics().tick,
    { levels: observed.levels, features: observed.features });
  const result = await brain.step(1);
  world.step(.001, { 'fly-1': result.motors });
} finally {
  await brain.dispose();
}
environment.removeSource('warm-spot');
```

This is an API example, not a claim that one neural millisecond demonstrates a behavior. It omits the full app's communication, internal-state, reproduction and training overlays. In the app, `src/app.ts` composes the base sample with `DynamicCommunicationField.sample()` and the internal/training inputs before worker delivery. Existing dynamic communication may replace or add to auditory, mechanical and visual levels; inspect that composition when changing those inputs.

Selective features also affect encoding: in the installed SCIENTIFIC policy, an explicit `noxious` feature replaces generic mechanical input for the recruited nonauditory mechanosensory cells. A new mechanical observation can therefore be visible in `levels.mechano` without reaching those cells when explicit noxious input is zero. Dynamic wing airflow also uses retained auditory/Johnston afferents for this reason. Do not rename a new physical signal to injury merely to bypass the mapping; document and test its actual receptor route.

The remaining source setters are:

```ts
environment.setLight({ id: 'lamp', position: { x: .003, y: .003, z: 0 }, radius: .01, intensity: 1 });
environment.setSugar({ id: 'food', position: { x: 0, y: 0, z: 0 }, radius: .002, concentration: 3 });
environment.setHumidity({ id: 'moisture', position: { x: 0, y: .001, z: 0 }, radius: .004, delta: .25 });
environment.setVibration({ id: 'shaker', position: { x: 0, y: 0, z: 0 }, radius: .004, amplitudeMPS: .01 });
```

Light uses actual line-of-sight/facing observations; sugar and substrate vibration require actual collision contacts. `setWater` and `setPredator` alone do not create collision geometry. Use `WorldExtras.add()` in `src/world/controls.ts` to create the supported water/predator object together with its sensor registration, and `WorldExtras.remove()` to remove both. Scalar fields are engineering compact-support models, not heat, humidity, photometric or wave solvers.

### One-file example: thresholded thermal transduction

The installed sampler already computes bilateral physical temperature at antenna positions. A proposed alternative warm/cool sensor can reuse those observations, the existing `warmth`/`cooling` features and their existing receptor populations. In the per-side transduction loop inside `WorldSensorEnvironment.sample()`, replace only the two corresponding assignments with:

```ts
const deltaC = temperature[side] - options.ambientTemperatureC;
const thresholdC = 2; // Proposed engineering threshold, not measured physiology.
warmth[side] = clamp((deltaC - thresholdC) / options.temperatureSpanC) * health;
cooling[side] = clamp((-deltaC - thresholdC) / options.temperatureSpanC) * health;
```

This example is documentation for a future edit; it is not installed. It changes only selective warm/cool response functions in one production file. Generic `levels.thermo` would still retain its installed absolute-deviation response unless changed deliberately too. Existing source placement, output shapes, worker encoding and source/synthetic receptor identities remain usable. Update the assumptions in the same module and add focused thermal/bilateral/damage/causal regressions before accepting the changed model. Adding the threshold as a new UI slider or public configuration setting requires the corresponding additional integration work.

## New modalities and independently addressable sensors

`src/mapping/sensory.ts` currently declares seven modality IDs: `olfactory`, `visual`, `gustatory`, `mechano`, `auditory`, `hygro` and `thermo`. The selective features are `foodOdor`, `alarmOdor`, `noxious`, `warmth` and `cooling`. Unknown keys and unavailable positive populations are rejected. A new modality is not supported simply by adding a field to a sampled object.

For a genuinely new sensory channel, review these integration points:

1. Define its physical observation, source configuration, damage attenuation and bounded normalized transduction in `src/mapping/world-sensors.ts`, or explicitly compose a separate adapter. Preserve the sensory → neural → actual motor → physics path.
2. Add the supplemental modality/feature types, strict validation, receptor assignment, unavailable-population behavior and disclosed gains in `src/mapping/sensory.ts`. SCIENTIFIC mappings must use verified source sensory roles/IDs and preserve pinned connectivity and source labels. An unsupported biological receptor must stay unsupported or be explicitly identified as an engineering recruitment proxy. SANDBOX wiring changes need their own model-version and causal evidence.
3. Check `src/runtime/sensory-delivery.ts`, worker/client request paths and local neural-tick ownership. The worker accepts a bounded known input shape. Pass `levels`/`features`, not the complete world sample with `observations`; omitted receptor currents replace and clear previous held snapshots.
4. Update source placement/settings, event payloads, readouts and source removal in `src/app.ts` and relevant panels. Verify that communication/internal/training overlays retain the intended input.
5. Include every new evolving state/source definition in recording capture, validation, export and read-only playback as appropriate. Recording generic JSON does not by itself make a renderer, inspector or importer understand a new field. Document schema compatibility and update supplemental schema versions when their meaning/shape becomes incompatible.
6. Update assumptions/provenance and run both-mode causal controls. Preserve negative results and distinguish physical input delivery from demonstrated behavior.

`Stimulus` in frozen `src/contracts.ts` already carries generic receptor-ID/current pairs. A supplemental mapping change need not modify that interface merely because its modality name is new. If the actual frozen v1 interfaces or their semantics must change, first record the required versioned vault decision and contract regression, then intentionally update the contract/version and its pinned audit expectation. `scripts/audit.mjs` checks the exact frozen contract hash; do not bypass that guard by changing the expected hash alone.

The original unrestricted “new sensor is a one-file change” requirement remains unsatisfied by a general plugin API. The installed one-file cases above cover transport presets and transducers reusing existing channels. They do not close that broader extensibility requirement.

## Verification pointers

For a future implementation change, start with the relevant focused checks:

```text
node --experimental-strip-types --test tests/world.test.ts tests/world-sensors.test.ts tests/sensory-mapping.test.ts tests/sensory-delivery.test.ts tests/worker-sensory-integration.test.ts tests/communication-channels.test.ts tests/crushing.test.ts
npm run check
```

`tests/world.test.ts` covers custom chemicals, mass conservation, sources, moving paint, transport bounds/barriers and capacity behavior. `tests/world-sensors.test.ts` covers physical sampling, occlusion, contacts, bilateral inputs, sensor damage and invalid updates. Sensory mapping/delivery tests cover exact IDs/roles, strict payloads and local ticks. The worker integration test exercises the actual source graph. Communication/crushing tests cover overlay and damage interactions.

`scripts/crushing-assay.mjs` and `scripts/communication-causal-assay.mjs` provide examples of full-source/SANDBOX input → actual spikes → actual motors → physical movement measurements, with omitted-input, receptor and motor controls and immutable-weight checks. Their current results do not automatically validate a future extension. Re-run the relevant assay with source hashes and retain unsuccessful conditions. Finish with current browser placement/removal, both-mode delivery, reset/reload and recorded-player checks.
