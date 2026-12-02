import { describe, expect, it } from 'vitest';
import {
  assess,
  assessProvider,
  generateLoads,
  meanLatencyMs,
  parseSkew,
  scaleLoads,
  verdictOf,
} from './capacity.js';
import { DEFAULT_OPTIONS } from './constants/capacity.constants.js';
import { parseCommand } from './cli.js';
import { formatAssessment } from './format.js';
import { parseCsv, parseInput, parseJson } from './input.js';

/** The defaults without the per-call overhead, so the arithmetic reads as K × L. */
const NO_OVERHEAD = { ...DEFAULT_OPTIONS, overheadMs: 0 };

const load = (records: number, p50: number, p95 = p50) => ({
  provider: 'p',
  records,
  p50LatencyMs: p50,
  p95LatencyMs: p95,
});

describe('capacity of one in-flight call per provider', () => {
  it('needs K × L seconds of the day', () => {
    const result = assessProvider(load(10_000, 800), NO_OVERHEAD);

    expect(result.requiredSeconds).toBe(8_000);
    expect(result.utilisation).toBeCloseTo(8_000 / 86_400, 10);
    expect(result.verdict).toBe('fits');
    expect(result.minConcurrency).toBe(1);
  });

  it('classifies fits / tight / does not fit around the target and the full day', () => {
    expect(verdictOf(0.7, 0.7)).toBe('fits');
    expect(verdictOf(0.71, 0.7)).toBe('tight');
    expect(verdictOf(1, 0.7)).toBe('tight');
    expect(verdictOf(1.01, 0.7)).toBe('does_not_fit');
  });

  it('gives the smallest concurrency that brings the provider under the target', () => {
    // 108 000 records × 1 s = 108 000 s; budget 0.7 × 86 400 = 60 480 s → 2 lanes.
    const result = assessProvider(load(108_000, 1_000), NO_OVERHEAD);

    expect(result.verdict).toBe('does_not_fit');
    expect(result.minConcurrency).toBe(2);
    expect(result.capacityRecords).toBe(60_480);
    // Exactly at the budget still fits with one lane.
    expect(assessProvider(load(60_480, 1_000), NO_OVERHEAD).minConcurrency).toBe(1);
  });

  it('uses the lognormal mean, not the median, when a p95 is given', () => {
    expect(meanLatencyMs(800, 800)).toBe(800);
    const mean = meanLatencyMs(800, 2_000);
    const sigma = Math.log(2_000 / 800) / 1.6448536269514722;

    expect(mean).toBeCloseTo(800 * Math.exp((sigma * sigma) / 2), 6);
    expect(mean).toBeGreaterThan(800);
  });

  it('adds the per-call overhead and the expected retries', () => {
    const options = { ...DEFAULT_OPTIONS, overheadMs: 200, callsPerRecord: 1.5 };

    expect(assessProvider(load(1_000, 800), options).requiredSeconds).toBeCloseTo(1_500, 6);
  });

  it('charges 100 ms of queue and database time per call by default', () => {
    expect(DEFAULT_OPTIONS.overheadMs).toBe(100);
    expect(assessProvider(load(1_000, 800), DEFAULT_OPTIONS).requiredSeconds).toBeCloseTo(900, 6);

    const command = parseCommand(['--records', '10', '--providers', '1']);

    expect(command).toMatchObject({ kind: 'run', plan: { options: { overheadMs: 100 } } });
  });

  it('says in the report what the numbers assume', () => {
    const text = formatAssessment('current', assess([load(1_000, 800)]), null);

    expect(text).toContain('assumes: one call in flight per provider');
    expect(text).toContain('plus 100 ms of queue and database round trips');
    expect(text).toContain('1 call(s) per record');
  });

  it('totals average and peak rate, verdict counts and lanes needed', () => {
    const result = assess(
      [
        { ...load(200_000, 1_000), provider: 'big' },
        { ...load(1_000, 500), provider: 'small' },
      ],
      NO_OVERHEAD,
    );

    expect(result.providers.map((p) => p.provider)).toEqual(['big', 'small']);
    expect(result.totals).toMatchObject({
      providers: 2,
      records: 201_000,
      fits: 1,
      doesNotFit: 1,
      totalMinConcurrency: 4 + 1,
    });
    expect(result.totals.averageRps).toBeCloseTo(201_000 / 86_400, 10);
    expect(result.totals.peakRps).toBeCloseTo(1 + 2, 10);
  });

  it('scales every provider by N', () => {
    expect(scaleLoads([load(10, 1), load(3, 1)], 2.5).map((l) => l.records)).toEqual([25, 8]);
  });
});

describe('generated distributions', () => {
  it('splits the records exactly, uniformly or by Zipf with provider 1 the largest', () => {
    const uniform = generateLoads({
      records: 10,
      providers: 3,
      skew: { kind: 'uniform' },
      p50LatencyMs: 1,
      p95LatencyMs: 1,
    });

    expect(uniform.map((l) => l.records)).toEqual([4, 3, 3]);
    const zipf = generateLoads({
      records: 1_000_000,
      providers: 50,
      skew: { kind: 'zipf', exponent: 1.1 },
      p50LatencyMs: 800,
      p95LatencyMs: 800,
    });
    const counts = zipf.map((l) => l.records);

    expect(counts.reduce((a, b) => a + b, 0)).toBe(1_000_000);
    expect(counts).toEqual([...counts].sort((a, b) => b - a));
    expect(zipf[0]?.provider).toBe('provider-01');
  });

  it('1M records, 50 providers, zipf 1.1, 800 ms: the two largest do not fit', () => {
    const loads = generateLoads({
      records: 1_000_000,
      providers: 50,
      skew: { kind: 'zipf', exponent: 1.1 },
      p50LatencyMs: 800,
      p95LatencyMs: 800,
    });
    const result = assess(loads);

    expect(result.totals.doesNotFit).toBe(2);
    expect(result.providers[0]?.minConcurrency).toBe(4);
  });

  it('parses the skew flag', () => {
    expect(parseSkew('uniform')).toEqual({ kind: 'uniform' });
    expect(parseSkew('zipf:1.1')).toEqual({ kind: 'zipf', exponent: 1.1 });
    expect(parseSkew('zipf')).toBeNull();
    expect(parseSkew('pareto:2')).toBeNull();
  });
});

describe('input files', () => {
  it('reads CSV with a header, tolerating blank lines, comments and an empty p95', () => {
    const parsed = parseCsv(
      'provider,records,p50LatencyMs,p95LatencyMs\n# comment\nacme, 1000, 800, 1500\n\nglobex,20,300,\n',
    );

    expect(parsed).toEqual({
      ok: true,
      loads: [
        { provider: 'acme', records: 1_000, p50LatencyMs: 800, p95LatencyMs: 1_500 },
        { provider: 'globex', records: 20, p50LatencyMs: 300, p95LatencyMs: 300 },
      ],
    });
  });

  it('reports bad rows with their line number', () => {
    const parsed = parseCsv(
      'provider,records,p50LatencyMs,p95LatencyMs\nacme,many,800,900\nx,1,900,100',
    );

    expect(parsed.ok).toBe(false);

    if (!parsed.ok) {
      expect(parsed.problems).toEqual([
        'line 2: records must be a non-negative number',
        'line 3: p95LatencyMs must be ≥ p50LatencyMs',
      ]);
    }

    expect(parseCsv('provider,records\n').ok).toBe(false);
  });

  it('reads a JSON array and picks the format by extension', () => {
    const json = '[{"provider":"acme","records":5,"p50LatencyMs":100,"p95LatencyMs":200}]';

    expect(parseJson(json)).toMatchObject({ ok: true, loads: [{ provider: 'acme', records: 5 }] });
    expect(parseInput('loads.JSON', json).ok).toBe(true);
    expect(parseJson('{"provider":"acme"}').ok).toBe(false);
    expect(parseJson('not json').ok).toBe(false);
  });
});

describe('feasibility CLI arguments', () => {
  it('generates from flags (a leading `--` is ignored)', () => {
    const command = parseCommand([
      '--',
      '--records',
      '1000',
      '--providers',
      '4',
      '--skew',
      'zipf:1',
      '--latency-ms',
      '500',
      '--p95-ms',
      '900',
      '--scale',
      '3',
    ]);

    expect(command.kind).toBe('run');
    if (command.kind !== 'run') return;

    expect(command.plan.scale).toBe(3);
    expect(command.plan.source.kind).toBe('generated');

    if (command.plan.source.kind === 'generated') {
      expect(command.plan.source.loads).toHaveLength(4);
      expect(command.plan.source.loads[0]).toMatchObject({ p50LatencyMs: 500, p95LatencyMs: 900 });
    }
  });

  it('reads model options and rejects invalid values', () => {
    const command = parseCommand([
      '--input',
      'x.csv',
      '--target',
      '0.5',
      '--overhead-ms',
      '30',
      '--calls-per-record',
      '1.2',
    ]);

    expect(command).toMatchObject({
      kind: 'run',
      plan: {
        source: { kind: 'file', file: 'x.csv' },
        options: { utilisationTarget: 0.5, overheadMs: 30, callsPerRecord: 1.2 },
      },
    });
    expect(parseCommand(['--target', '1.5']).kind).toBe('error');
    expect(parseCommand(['--skew', 'zipf']).kind).toBe('error');
    expect(parseCommand(['--latency-ms', '800', '--p95-ms', '100']).kind).toBe('error');
    expect(parseCommand(['--input', 'x.csv', '--records', '5']).kind).toBe('error');
    expect(parseCommand(['--help']).kind).toBe('help');
  });
});
