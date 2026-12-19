import { graphFromEdges } from './graph.ts';
import type { ConnectomeGraph } from './graph.ts';
import { SANDBOX_REPRODUCTIVE } from '../reproduction/neural.ts';

export const SANDBOX_RANGES = Object.freeze({
  olfactory: [0, 64], visual: [64, 112], alarm: [112, 128], gustatory: [128, 144], mechano: [144, 160], auditory: [160, 176], hygro: [176, 184], thermo: [184, 192],
  projection: [192, 256], inhibitoryLocal: [256, 288], kenyon: [288, 3360], mbOutput: [3360, 3424], dopamine: [3424, 3456], otherModulatory: [3456, 3472],
  navigation: [3472, 3856], descending: [3856, 4048], motor: [4048, 4096],
} satisfies Record<string, readonly [number, number]>);
export const MOTOR_NAMES = Object.freeze(['forward', 'lateral', 'yaw', 'lift', 'wingLeft', 'wingRight', 'proboscis', 'reproductive'] as const);
export type MotorGroup = Readonly<{ channel: typeof MOTOR_NAMES[number]; positive: readonly number[]; negative: readonly number[]; normalizationHz?: number }>;
/** Fixed engineering pools; every pair is constructed before any world stimulus exists. */
export const SANDBOX_OLFACTORY_POOLS = Object.freeze({
  receptor: Object.freeze([0, 32, 64]), projection: Object.freeze([192, 224, 256]), kenyon: Object.freeze([288, 1824, 3360]),
  mbOutput: Object.freeze([3360, 3392, 3424]), navigation: Object.freeze([3472, 3536, 3600]), descending: Object.freeze([3856, 3888, 3920]),
} satisfies Record<string, readonly [number, number, number]>);
/** Ordinary touch propagates without an effector; noxious receptors have separate paths. */
export const SANDBOX_MECHANOSENSORY_POOLS = Object.freeze({ navigation: Object.freeze([3600, 3616]), descending: Object.freeze([3984, 4000]) } satisfies Record<string, readonly [number, number]>);
/** Disclosed static conditioning analogue, not acquired mushroom-body anatomy. */
export const SANDBOX_CONDITIONING = Object.freeze({ cue: Object.freeze([3736, 3744]), feeding: Object.freeze([3744, 3748]),
  sugar: Object.freeze([3748, 3756]), odorCue: Object.freeze([3756, 3764]), inhibitory: Object.freeze([3764, 3768]),
  descending: Object.freeze([4000, 4004]), motor: Object.freeze([4084, 4090]), cueSites: 2, inhibitoryCueSites: 3, sugarSites: 640 });
/** Fixed synthetic populations, never inferred source anatomy or runtime commands. */
export const SANDBOX_AVERSIVE_POOLS = Object.freeze({
  alarmOdor: Object.freeze({ receptor: [112, 120, 128], navigation: [3632, 3648, 3664], descending: [3936, 3944, 3952] }),
  noxious: Object.freeze({ receptor: [152, 156, 160], navigation: [3616, 3624, 3632], descending: [3920, 3928, 3936] }),
  warmth: Object.freeze({ receptor: [184, 186, 188], navigation: [3664, 3672, 3680], descending: [3952, 3960, 3968] }),
  cooling: Object.freeze({ receptor: [188, 190, 192], navigation: [3680, 3688, 3696], descending: [3968, 3976, 3984] }),
} satisfies Record<string, { receptor: readonly [number, number, number]; navigation: readonly [number, number, number]; descending: readonly [number, number, number] }>);

/** Reproducible structural variation only; there is no learned state in the generator. */
function random(seed: number): () => number {
  let value = seed >>> 0;
  return () => { value = (value + 0x6d2b79f5) >>> 0; let t = Math.imul(value ^ value >>> 15, 1 | value); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 0x100000000; };
}

/**
 * A 4,096-cell synthetic circuit, not sampled FlyWire connectivity.
 * Motifs: sparse PN→KC convergence (Caron 2013), MB layers (Aso 2014),
 * navigation layers inspired by Hulse 2021. Every exact edge/count/weight and
 * all cross-modal/body extensions below are engineering hypotheses. Paired
 * olfactory pathways are a static bilateral chemotaxis hypothesis, not a
 * calibrated biological circuit or an authored trajectory/controller.
 */
export function buildSandboxGraph(seed: number): ConnectomeGraph {
  const rand = random(seed), edges: { from: number; to: number; sites: number }[] = [], taken = new Map<string, number>();
  function add(from: number, to: number, sites: number): void {
    const key = `${from}:${to}`, previous = taken.get(key);
    if (previous !== undefined) edges[previous].sites += sites;
    else { taken.set(key, edges.length); edges.push({ from, to, sites }); }
  }
  function choose(start: number, end: number, count: number): number[] {
    const chosen = new Set<number>();
    while (chosen.size < Math.min(count, end - start)) chosen.add(start + Math.floor(rand() * (end - start)));
    return [...chosen];
  }
  const transmitter = new Uint8Array(4096).fill(1), roles = new Uint8Array(4096);
  roles.fill(1, 0, 192); roles.fill(1, 3696, 3712); roles.fill(1, 3851, 3853); roles.fill(2, 3856, 4048); roles.fill(3, 4048);
  transmitter.fill(2, 256, 288); transmitter.fill(4, 3424, 3456); transmitter.fill(5, 3456, 3464); transmitter.fill(6, 3464, 3472);
  // Reserved inhibitory interneurons express state-dependent competition
  // between nonspecific locomotion and courtship. These fixed synapses never
  // inspect a partner, body pose, elapsed time or behavioral outcome.
  transmitter.fill(2, 3853, 3856);
  transmitter[3850] = 2;
  transmitter.fill(2, ...SANDBOX_CONDITIONING.inhibitory);
  // Identical left/right graph structure (including seeded structural variation)
  // yields an opponent yaw signal without hard-coded stimulus-to-motor values.
  for (let receptor = 0; receptor < 32; receptor++) {
    const sites = 320 + Math.floor(rand() * 41);
    add(receptor, 192 + receptor, sites); add(receptor + 32, 224 + receptor, sites);
    add(192 + receptor, 256 + receptor % 16, 12); add(224 + receptor, 272 + receptor % 16, 12);
  }
  for (let local = 0; local < 16; local++) {
    for (const target of choose(192, 224, 8)) { add(256 + local, target, 2); add(272 + local, target + 32, 2); }
    for (const target of choose(288, 1824, 32)) { add(256 + local, target, 1); add(272 + local, target + 1536, 1); }
  }
  for (let cell = 0; cell < 1536; cell++) {
    const preferred = 192 + cell % 32, sites = 320 + Math.floor(rand() * 41);
    add(preferred, 288 + cell, sites); add(preferred + 32, 1824 + cell, sites);
    // Five weak additional PN inputs preserve sparse convergence without
    // allowing population synchrony changes to invert the preferred signal.
    for (const source of choose(192, 224, 6).filter(source => source !== preferred).slice(0, 5)) { add(source, 288 + cell, 1); add(source + 32, 1824 + cell, 1); }
    // Balanced convergence avoids a seed-dependent left/right gain imbalance.
    add(288 + cell, 3360 + cell % 32, 7); add(1824 + cell, 3392 + cell % 32, 7);
  }
  for (let cell = 0; cell < 32; cell++) {
    add(3360 + cell, 3424 + cell, 16); add(3392 + cell, 3424 + cell, 16);
  }
  for (let cell = 0; cell < 64; cell++) {
    const source = 3360 + cell % 32, sites = 320 + Math.floor(rand() * 41);
    add(source, 3472 + cell, sites); add(source + 32, 3536 + cell, sites);
  }
  for (let cell = 0; cell < 32; cell++) {
    const sites = 160 + Math.floor(rand() * 21);
    for (const source of [3472 + cell, 3504 + cell]) { add(source, 3856 + cell, sites); add(source + 64, 3888 + cell, sites); }
  }
  // One of the existing three agonist cells per signed channel is active in
  // this pathway. Population averaging bounds the drive without overwriting
  // rates/channels; other motor cells remain available to other neural paths.
  // Positive yaw is left (+Y rotation, +X toward -Z).
  for (let cell = 0; cell < 32; cell++) {
    add(3856 + cell, 4048, 4); add(3888 + cell, 4048, 4);
    add(3856 + cell, 4060, 8); add(3888 + cell, 4063, 8);
  }
  // Ordinary touch stays isolated from effectors. Other generic modalities
  // retain their illustrative extension; aversive inputs have distinct cells.
  const aversiveReceptors = new Set(Object.values(SANDBOX_AVERSIVE_POOLS).flatMap(pool => Array.from({ length: pool.receptor[2] - pool.receptor[0] }, (_, i) => pool.receptor[0] + i)));
  for (let receptor = 64; receptor < 192; receptor++) {
    const mechanical = receptor >= 144 && receptor < 152;
    if (!aversiveReceptors.has(receptor)) for (const target of choose(mechanical ? 3600 : 3728, mechanical ? 3616 : 3850, 4)) add(receptor, target, 40);
  }
  // Neuromodulatory neurons are represented, but their heterogeneous receptor
  // actions are not fabricated as excitatory edges; fast weight is zero.
  for (let mod = 3424; mod < 3472; mod++) for (const target of choose(288, 3360, 32)) add(mod, target, 1);
  for (const [start, end, descendingStart, descendingEnd] of [[3600, 3616, 3992, 4000], [3728, 3850, 4000, 4048]]) for (let nav = start; nav < end; nav++) {
    for (const target of choose(start, end, 2)) if (target !== nav) add(nav, target, 8);
    for (const target of choose(descendingStart, descendingEnd, 4)) add(nav, target, 40);
  }
  // Legacy generic relays retain locomotor/lift/proboscis effectors. Dedicated
  // courtship state/cue circuits own wing and reproductive projections.
  for (let descending = 4000; descending < 4048; descending++) for (const target of choose(0, 30, 4)) add(descending, target < 24 ? 4048 + target : 4084 + target - 24, 48);
  // Supplemental reproduction-v1: eighteen existing navigation cells become
  // dedicated sensory/interoceptive receptors (210 total sensory cells, still
  // 4,096 neurons). State/cue coincidence is computed by spiking relays. No
  // world geometry, behavioral stage, timer or trajectory enters these edges.
  for (let i = 0; i < 4; i++) {
    add(SANDBOX_REPRODUCTIVE.drive[0] + i, 3720 + i, 320);
    add(SANDBOX_REPRODUCTIVE.receptivity[0] + i, 3724 + i, 320);
    add(3720 + i, 3854, 80); add(3724 + i, 3854, 80);
    add(3724 + i, 3855, 80);
  }
  for (let target = 3728; target < 3850; target++) add(3854, target, 160);
  for (let target = 3472; target < 3600; target++) add(3855, target, 160);
  for (let target = 4048; target < 4072; target++) add(3855, target, 1600);
  for (let target = 4060; target < 4066; target++) add(3853, target, 1600);
  // Physical upper-body support recruits a dedicated inhibitory interneuron.
  // Only its actual spikes brake forward/lift motor populations; no pose,
  // behavior label, timer or target trajectory reaches the motor decoder.
  add(3851, 3850, 320); add(3852, 3850, 320);
  for (const target of [4048, 4049, 4050, 4066, 4067, 4068, 4069, 4070, 4071]) add(3850, target, 1600);
  for (let side = 0; side < 2; side++) {
    for (const [cue, gate, state] of [[3706 + side, 3712 + side, 3720 + side], [3704 + side, 3714 + side, 3720 + side], [3710 + side, 3716 + side, 3722 + side], [3708 + side, 3718 + side, 3724 + side]]) {
      add(cue, gate, 24); add(state, gate, 16);
      add(gate, 3984 + gate - 3712, gate >= 3718 ? 96 : 320);
    }
    add(3710 + side, 3990 + side, 16);
    add(3710 + side, 3853, 320);
    add(3984 + side, 4049, 320); add(3984 + side, side === 0 ? 4060 : 4063, 320);
    // Either visible-partner or odor coincidence can recruit wing actuators;
    // each path still needs the spiking male drive state.
    add(3984 + side, side === 0 ? 4072 : 4078, 320);
    add(3984 + side, side === 0 ? 4073 : 4079, 320);
    add(3986 + side, side === 0 ? 4072 : 4078, 320);
    add(3986 + side, side === 0 ? 4073 : 4079, 320);
    add(3988 + side, 4090 + side, 320); add(3988 + side, 4066, 320);
    add(3988 + side, 3853, 320);
    add(3990 + side, 4092 + side, 320);
  }
  // Static excitatory relay hypotheses: afferent -> navigation -> descending ->
  // genuine motor. A left aversive population reaches a right-turn motor and
  // its mirrored right population reaches a left-turn motor. No concentrations,
  // body positions, headings, timers or goal distances enter graph generation.
  for (const [feature, pool] of Object.entries(SANDBOX_AVERSIVE_POOLS)) {
    for (let side = 0; side < 2; side++) {
      const [r0, r1] = [pool.receptor[side], pool.receptor[side + 1]];
      const [n0, n1] = [pool.navigation[side], pool.navigation[side + 1]];
      const [d0, d1] = [pool.descending[side], pool.descending[side + 1]];
      for (let nav = n0; nav < n1; nav++) {
        add(r0 + (nav - n0) % (r1 - r0), nav, 340);
        add(nav, d0 + (nav - n0) % (d1 - d0), 340);
      }
      for (let descending = d0; descending < d1; descending++) {
        // Alarm and thermal lateral effectors move away from the stimulated
        // side; injury activates reverse. Every projection
        // is fixed before sampling and still requires actual downstream spikes.
        const translationMotor = feature === 'noxious' ? 4051 : side === 0 ? 4054 : 4057;
        add(descending, translationMotor, 16);
        add(descending, side === 0 ? 4064 : 4061, 32);
      }
    }
  }
  // Isolate an explicit synthetic visual/sugar feeding-association motif from
  // the older nonspecific sensory-to-all-effector extension. Preserve all random
  // draws above, so unrelated seeded circuits retain their exact source edges.
  // Separate eight-cell visual and odor relays converge weakly on four feeding relays. Sugar recruits
  // postsynaptic firing; only actual spike eligibility can strengthen the weak
  // cue synapses. No trial, reward, target or motor command enters this graph.
  const reserved = new Set([...Array.from({ length: 32 }, (_, i) => 3736 + i), ...Array.from({ length: 4 }, (_, i) => 4000 + i)]);
  const retained = edges.filter(edge => !reserved.has(edge.from) && !reserved.has(edge.to) && !(edge.to >= 4084 && edge.to < 4090));
  const connect = (from: number, to: number, sites: number): void => { retained.push({ from, to, sites }); };
  for (let cell = 0; cell < 48; cell++) connect(64 + cell, 3736 + cell % 8, 640);
  // The two maximally sensitive synthetic ORNs (one per antenna) supply the
  // separate odor cue projection. Its fixed total afferent site count matches
  // each visual relay (6 x 640); broad heterogeneous ORNs keep their existing
  // foraging pathway. This is an explicit reduced-circuit design choice.
  for (const receptor of [31, 63]) for (let cue = 3756; cue < 3764; cue++) connect(receptor, cue, 1920);
  for (let cue = 3736; cue < 3744; cue++) for (let feeding = 3744; feeding < 3748; feeding++) connect(cue, feeding, SANDBOX_CONDITIONING.cueSites);
  for (let cue = 3756; cue < 3764; cue++) for (let feeding = 3744; feeding < 3748; feeding++) connect(cue, feeding, SANDBOX_CONDITIONING.cueSites);
  // A distinct fixed noxious->inhibitory feeding motif supplies postsynaptic
  // inhibitory spikes. Its cue synapses remain subthreshold before pairing.
  // Phase-aligned pre/post firing gives negative nearest-spike eligibility;
  // signed punishment can therefore strengthen the cue's inhibitory route.
  // This is a synthetic timing/valence hypothesis, not measured fly anatomy.
  for (let receptor = 152; receptor < 160; receptor++) connect(receptor, 3764 + (receptor - 152) % 4, 1920);
  for (let inhibitory = 3764; inhibitory < 3768; inhibitory++) {
    for (const cue of [...Array.from({ length: 8 }, (_, i) => 3736 + i), ...Array.from({ length: 8 }, (_, i) => 3756 + i)]) connect(cue, inhibitory, SANDBOX_CONDITIONING.inhibitoryCueSites);
    for (let feeding = 3744; feeding < 3748; feeding++) connect(inhibitory, feeding, 1600);
  }
  for (let sugar = 128; sugar < 144; sugar++) connect(sugar, 3748 + (sugar - 128) % 4, SANDBOX_CONDITIONING.sugarSites);
  for (let cell = 0; cell < 4; cell++) { connect(3748 + cell, 3752 + cell, 3200); connect(3752 + cell, 3744 + cell, 3200); connect(3744 + cell, 4000 + cell, 3200); }
  for (let descending = 4000; descending < 4004; descending++) for (let motor = 4084; motor < 4090; motor++) connect(descending, motor, 640);
  return graphFromEdges({ release: `Brainfly synthetic 4096 bilateral-olfactory-v2 aversive-v1 conditioning-v1; structure seed ${seed >>> 0}`, scope: 'synthetic', neuronCount: 4096, edges: retained, transmitter, roles });
}

/** Six motor cells per channel. First three form an agonist group for signed channels. */
export function sandboxMotorGroups(): readonly MotorGroup[] {
  return MOTOR_NAMES.map((channel, index) => {
    const cells = Array.from({ length: 6 }, (_, k) => 4048 + index * 6 + k);
    // Fixed effector calibration only: actual opponent motor spikes still supply
    // every yaw value. No sensor, heading, world position or goal is consulted.
    return Object.freeze({ channel, positive: Object.freeze(index < 3 ? cells.slice(0, 3) : cells), negative: Object.freeze(index < 3 ? cells.slice(3) : []), normalizationHz: channel === 'lift' || channel === 'yaw' ? 10 : 100 });
  });
}
