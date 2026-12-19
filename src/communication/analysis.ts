import type { Signal } from '../contracts.ts';
import { finite, integer } from '../foundation.ts';
import { COMMUNICATION_RESPONSE_THRESHOLDS, wilson95 } from './study.ts';
import type { CommunicationSample, SignalExchange } from './study.ts';

export const SIGNAL_CHANNELS = ['chemical', 'acoustic', 'visual', 'airflow'] as const;
export type HypothesisSpec = Readonly<{
  text: string; recipient: string; channel: Signal['channel']; threshold: number;
  outcome: 'wingMotor' | 'reproductiveMotor'; lagSamples: number;
}>;
type ResponseCount = Readonly<{ trials: number; active: number; rate: number | null; wilson95: readonly [number, number] | null }>;
export type HypothesisResult = Readonly<{
  label: string; spec: HypothesisSpec; exposed: ResponseCount; unexposed: ResponseCount;
  rateDifference: number | null; differenceBounds: readonly [number, number] | null;
  observedLagTicks: readonly [number, number] | null; segment: number | null; mode: string | null;
  responseThreshold: number;
}>;

const responses = (values: readonly boolean[]): ResponseCount => {
  const trials = values.length, active = values.filter(Boolean).length;
  return Object.freeze({ trials, active, rate: trials ? active / trials : null, wilson95: trials ? wilson95(active, trials) : null });
};

/** A proposed association is evaluated against actual zero and positive exposures.
 * No body, brain, observation buffer or baseline is modified by this analysis. */
export function evaluateHypothesis(samples: readonly CommunicationSample[], input: HypothesisSpec): HypothesisResult {
  finite(input.threshold, 'hypothesis normalized threshold', 0, 1000); integer(input.lagSamples, 'hypothesis sample lag', 0, 32);
  if (!SIGNAL_CHANNELS.includes(input.channel) || !['wingMotor', 'reproductiveMotor'].includes(input.outcome) || input.text.length > 200) throw new Error('Invalid hypothesis channel, outcome or claim');
  const spec = Object.freeze({ ...input }), history = samples.filter(sample => sample.recipient === input.recipient);
  const last = history.at(-1), current = last ? history.filter(sample => sample.segment === last.segment && sample.mode === last.mode) : [];
  const exposed: boolean[] = [], unexposed: boolean[] = [], lags: number[] = [];
  for (let index = 0; index + input.lagSamples < current.length; index++) {
    const sample = current[index]!, response = current[index + input.lagSamples]!;
    // A segment with a regressed timestamp is not a valid ordered pair.
    if (response.tick < sample.tick) continue;
    (sample.channels[input.channel] > input.threshold ? exposed : unexposed).push(response[input.outcome] > COMMUNICATION_RESPONSE_THRESHOLDS[input.outcome]);
    lags.push(response.tick - sample.tick);
  }
  const yes = responses(exposed), no = responses(unexposed);
  const bounds = yes.wilson95 && no.wilson95 ? Object.freeze([yes.wilson95[0] - no.wilson95[1], yes.wilson95[1] - no.wilson95[0]] as const) : null;
  return Object.freeze({ label: 'Exploratory association only. Descriptive Wilson 95% group intervals assume independent samples; neural samples are correlated. Difference bounds are conservative interval subtraction, not a calibrated causal confidence interval. No multiple-comparison correction or semantic meaning.',
    spec, responseThreshold: COMMUNICATION_RESPONSE_THRESHOLDS[input.outcome], exposed: yes, unexposed: no, rateDifference: yes.rate !== null && no.rate !== null ? yes.rate - no.rate : null,
    differenceBounds: bounds, observedLagTicks: lags.length ? Object.freeze([Math.min(...lags), Math.max(...lags)] as const) : null, segment: last?.segment ?? null, mode: last?.mode ?? null });
}

export type PatternCluster = Readonly<{
  id: string; description: string; samples: number; fraction: number; fractionWilson95: readonly [number, number];
  wingResponses: ResponseCount; reproductiveResponses: ResponseCount; firstTick: number; lastTick: number; segment: number; mode: string;
}>;
/** Fixed quantization clusters repeatable multi-channel patterns; labels never imply words or intent. */
export function clusterPatterns(samples: readonly CommunicationSample[], recipient: string, channel: Signal['channel'] | 'all' = 'all'): readonly PatternCluster[] {
  const history = samples.filter(sample => sample.recipient === recipient), last = history.at(-1);
  if (!last) return Object.freeze([]);
  const current = history.filter(sample => sample.segment === last.segment && sample.mode === last.mode);
  const channels = channel === 'all' ? SIGNAL_CHANNELS : [channel], groups = new Map<string, CommunicationSample[]>();
  for (const sample of current) {
    const key = channels.map(name => sample.channels[name] <= .01 ? 0 : sample.channels[name] < .25 ? 1 : 2).join('');
    const group = groups.get(key) ?? []; group.push(sample); groups.set(key, group);
  }
  return Object.freeze([...groups.entries()].map(([key, group]) => Object.freeze({
    id: `${channels.join('+')}:${key}`, description: channels.map((name, index) => `${name} ${['≤0.01', '0.01–<0.25', '≥0.25'][Number(key[index])]}`).join(' · '),
    samples: group.length, fraction: group.length / current.length, fractionWilson95: wilson95(group.length, current.length),
    wingResponses: responses(group.map(sample => sample.wingMotor > COMMUNICATION_RESPONSE_THRESHOLDS.wingMotor)), reproductiveResponses: responses(group.map(sample => sample.reproductiveMotor > COMMUNICATION_RESPONSE_THRESHOLDS.reproductiveMotor)),
    firstTick: group[0]!.tick, lastTick: group.at(-1)!.tick, segment: last.segment, mode: last.mode,
  })).sort((a, b) => b.samples - a.samples || a.id.localeCompare(b.id)));
}

export type ExchangeTurn = Readonly<{ tick: number; sender: string | null; recipient: string; segment: number; mode: string; signals: readonly SignalExchange[] }>;
export function exchangeDialogue(records: readonly SignalExchange[], maximum = 12): readonly ExchangeTurn[] {
  integer(maximum, 'dialogue turn limit', 1, 128);
  const groups = new Map<string, SignalExchange[]>();
  for (const record of records) {
    const key = JSON.stringify([record.segment, record.mode, record.tick, record.sender, record.recipient]);
    const group = groups.get(key) ?? []; group.push(record); groups.set(key, group);
  }
  return Object.freeze([...groups.values()].sort((a, b) => a[0]!.segment - b[0]!.segment || a[0]!.tick - b[0]!.tick).slice(-maximum).map(group => {
    const first = group[0]!; return Object.freeze({ tick: first.tick, sender: first.sender, recipient: first.recipient, segment: first.segment, mode: first.mode, signals: Object.freeze(group) });
  }));
}

export function signalsCsv(records: readonly SignalExchange[]): string {
  const columns = ['schema', 'tick', 'segment', 'sender', 'recipient', 'channel', 'value', 'rawValue', 'units', 'detail', 'mode', 'candidateSenders'] as const;
  const quote = (value: unknown): string => {
    let cell = String(Array.isArray(value) ? value.join(';') : value ?? '');
    if ((typeof value === 'string' || Array.isArray(value)) && /^[=+@\-\t\r]/.test(cell)) cell = `'${cell}`;
    return `"${cell.replaceAll('"', '""')}"`;
  };
  return [columns.join(','), ...records.map(record => columns.map(name => quote(record[name])).join(','))].join('\r\n');
}
