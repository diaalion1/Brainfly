# Phase 2 world modules

These implementations satisfy the frozen `WorldBackend`, `BodyBackend` and `ScentField` v1 shapes. They have no access to a concrete brain backend, receptors, network data, learned weights, browser storage or the development vault.

```ts
import { WorldPhysics, ParticleScentField, createFlyMesh, updateFlyMesh } from './world/index.ts';

const world = new WorldPhysics();
const scent = new ParticleScentField({ seed: 20261021 });
world.spawn({ id: 'fly-1', sex: 'female', birthMode: 'SANDBOX',
  position: { x: 0, y: .00061, z: 0 }, structureSeed: 19 });
const mesh = createFlyMesh({ sex: 'female', structureSeed: 19, flyId: 'fly-1' });

// motors comes only from BrainBackend.readMotor()/step(), never from scent or UI rules.
world.step(.001, { 'fly-1': motors });
const body = world.bodySnapshot('fly-1');
updateFlyMesh(mesh, body);
scent.updateFlyPosition('fly-1', body.position);
scent.step(.001, { x: .001, y: 0, z: 0 });

scent.emit({ id: 'food-1', chemical: 'food', position: { x: .003, y: .0001, z: 0 }, emissionPerSecond: 1 });
scent.paint('fly-1', 'aggregation', .3); // constant emission in arbitrary mass units/s
const sampled = scent.sampleScent(body.position); // arbitrary mass units / m³
const visualParcels = scent.particles(); // render these exact positions; mass varies!
```

`scent.particles()`, snapshots, body states and chemical definitions are defensive copies. `scent.stats()` reports active/emitted/decayed/underflow mass and parcel coalescing. `fieldMass(chemical)` integrates the same raster used by `sampleScent()`. Removing a fly must call both `world.remove(id)` and `scent.removeFlyPaint(id)`; removing paint does not erase scent that has already been emitted. Changing brain modes must not replace either world instance.

## Physics and morphology assumptions

- Public quantities use SI metres, seconds, kilograms, newtons and newton-metres. Cannon-es internally runs in millimetres and milligrams for conditioning at fly scale. The conversion is explicit, not a change in simulated time. Default floor arena is 20 × 20 mm.
- Rigid-body collision uses a compound head/abdomen/box and spherical leg-support envelope. Roll and pitch are constrained. It is **not an articulated musculoskeletal or aerodynamic fly model**. Legs are rendered, not independently simulated contact bodies.
- Forward/lateral motor channels apply force when grounded, or when wing channels request aerial thrust; yaw requests torque; lift requests upward force. Wings/proboscis/legs respond directly to motor values with a 25 ms mechanical relaxation. There is no clock-driven gait or automatic wingbeat. Neutral motors can still undergo gravity, collision and residual momentum.
- Motor gains, damage force threshold (0.1 mN), masses (male 1 mg/female 1.2 mg), and structural variation are engineering assumptions requiring biological calibration. Body damage attenuates mechanical actuation; no reaction is authored. Sensory damage integration belongs to later mapping.
- Male/female meshes are procedural educational anatomy (compound eyes, six segmented legs, two wings, halteres, antennae, bristles, sex comb illustration and abdomen differences). They are not reconstructed FlyWire meshes or anatomically validated body models.

## Scent assumptions and capacity

- Fixed internal 20 ms transport; the caller can advance at 1 ms without changing the neural timestep. Remaining fractional transport time is retained. Sources emit weighted parcels at 40 packets/s/source by default.
- The particles themselves undergo prescribed-wind advection, analytic divergence-free eddy transport, seeded Brownian diffusion (`sigma = sqrt(2 D dt)`) and exponential decay. This is a Lagrangian advection–diffusion approximation, **not a Navier–Stokes fluid solver** or validated turbulence/chemical model.
- Concentration is deposited by normalized trilinear particle-to-grid weights into a 32 × 12 × 32 raster by default, then sampled with the same stencil. Arena walls reflect mass. Impermeable axis-aligned barriers reject crossing segments and prevent grid interpolation/coalescing through solids. A collision retains the previous parcel position for that transport substep, including tangential motion.
- Parcel number is not concentration: mass changes with decay/coalescing. The renderer should call them weighted parcels and expose sampled concentration/active mass. No separate decorative particle system is used.
- Food, alarm, aggregation, male-associated, female-associated and custom chemical channels have disclosed generic engineering transport presets. They do not claim measured molecular diffusion, pheromone composition or behavioral valence. Custom chemicals can be registered explicitly (up to 32 channels).
- The 12,000-parcel default cap merges compatible parcels without losing mass; it loses fine spatial detail, reported by `coalescedParticles`. A new chemical gets space by merging an existing compatible pair. Mutually isolated saturated pockets raise explicit `CAPACITY`, rather than discard mass. Field pockets smaller than the raster can raise explicit `RESOLUTION`; increase resolution or alter the source geometry. Maximums are explicit validation limits, not adaptive silent degradation.
- Painting is constant emission at the fly's most recent supplied position. No fly position means no paint emission; a fly outside the scent domain emits no in-domain scent until reentry. It is not deposited cuticular chemistry or a finite paint reservoir. Sources inside solids are suppressed. Wind sources inside solids or occluded by a solid are suppressed.
- Seed repeatability is tested for this implementation and fixed input sequence. No cross-engine/platform bitwise physics guarantee or Phase-7 replay completion is implied.

## Sources and evidence

- Cannon-es 0.20.0, MIT: <https://github.com/pmndrs/cannon-es>; official API <https://pmndrs.github.io/cannon-es/docs/>.
- Three.js (existing pinned dependency), MIT: <https://threejs.org/docs/>. No external mesh asset.
- Stam, J. (1999), *Stable Fluids*, <https://doi.org/10.1145/311535.311548>, an advection–diffusion modeling reference only; this module does not implement/copy its fluid solver.
- `node --experimental-strip-types --test tests/world.test.ts`: 23 passing regressions at the first Track-W commit, covering contract shape, motor-only control, floor/box collision, neutral settling, structural damage, deterministic repeats, sexed meshes, identical parcel/raster mass, exponential decay, wind displacement, Brownian variance, barriers, out-of-bounds/extreme inputs, moving paint, custom chemistry, saturation, and 50-fly stress. Full brain/mode/UI phase gates require the root integration checks.
