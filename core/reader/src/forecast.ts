// The forecast of what is left of a plan (core/contract/contract.md, «Forecast»): the size table, the
// correction by what the plan has shown and the simulation over N workers. Pure and without Node APIs,
// so that it also runs in a browser. The reference implementation is core/template/status.sh; the
// conformance suite checks the two against the same cases.
import { TIERS, type Forecast, type ForecastLine, type Range, type Tier } from './contract';
import { listsOverlap, validOwns } from './owns';

export type Size = 'small' | 'medium' | 'large';

/** One row of the size table: minutes and tokens, both as a range. */
export interface SizeRow {
  minutes: Range;
  tokens: Range;
}

export type SizeTable = Readonly<Record<Size, SizeRow>>;

/** The default table of the contract, «The size table». */
export const DEFAULT_SIZE_TABLE: SizeTable = {
  small: { minutes: { min: 5, max: 10 }, tokens: { min: 75000, max: 150000 } },
  medium: { minutes: { min: 8, max: 20 }, tokens: { min: 115000, max: 225000 } },
  large: { minutes: { min: 15, max: 30 }, tokens: { min: 175000, max: 350000 } },
};

const MAX_WORKERS = 16;
const MIN_SAMPLE_MINUTES = 2;
const SAMPLE_MAXIMA = 4;
const SAMPLES_TO_CORRECT = 5;
const STAMP = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})Z$/;

function isSize(v: string | undefined): v is Size {
  return v === 'small' || v === 'medium' || v === 'large';
}

/** The table in use for the text of the project file (`undefined` when there is none). */
export function readSizeTable(text: string | undefined): { table: SizeTable; source: Forecast['table'] } {
  if (text === undefined) return { table: DEFAULT_SIZE_TABLE, source: 'default' };
  const invalid = { table: DEFAULT_SIZE_TABLE, source: 'invalid' as const };
  const rows = new Map<Size, SizeRow>();
  for (const line of text.split('\n')) {
    // Only spaces and tabs separate fields: `\s` would accept more than the contract.
    const fields = line
      .replace(/\r$/, '')
      .split(/[ \t]+/)
      .filter((f) => f !== '');
    const [size, ...numbers] = fields;
    if (size === undefined || size.startsWith('#')) continue;
    if (fields.length !== 5 || !isSize(size) || rows.has(size)) return invalid;
    if (!numbers.every((n) => /^[0-9]+$/.test(n) && Number(n) > 0)) return invalid;
    const [min = 0, max = 0, tokensMin = 0, tokensMax = 0] = numbers.map(Number);
    if (min > max || tokensMin > tokensMax) return invalid;
    rows.set(size, { minutes: { min, max }, tokens: { min: tokensMin, max: tokensMax } });
  }
  return { table: { ...DEFAULT_SIZE_TABLE, ...Object.fromEntries(rows) }, source: 'project' };
}

/** What the forecast reads of one task file. */
export interface ForecastTask {
  id: string;
  /** The status that counts: empty for a duplicated id, which has none. */
  state: string;
  duplicated: boolean;
  type: string;
  tier: Tier;
  size?: string | undefined;
  tokens?: number | undefined;
  repos: readonly string[];
  owns: readonly string[];
  blockedBy: readonly string[];
  /** Times the id is cited by the `Blocked by:` of open tasks. */
  unblocks: number;
  started: string;
  finished: string;
}

const isOpen = (t: ForecastTask) => t.state !== 'done' && t.state !== 'cancelled' && t.state !== 'abandoned';
const isOwnerTask = (t: ForecastTask) => t.type === 'decision' || t.type === 'human';

/** The minutes of a UTC stamp since the epoch, or `undefined` when it has another form. */
function stampMinutes(stamp: string): number | undefined {
  const m = STAMP.exec(stamp);
  if (!m) return undefined;
  const [, year = 0, month = 0, day = 0, hour = 0, minute = 0] = m.map(Number);
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

interface Sum {
  count: number;
  real: number;
  /** The sum of minimum plus maximum of the rows: two times the sum of the middles. */
  twice: number;
}

function addSample(sums: Map<Tier, Sum>, tier: Tier, real: number, row: Range): void {
  const s = sums.get(tier) ?? { count: 0, real: 0, twice: 0 };
  sums.set(tier, { count: s.count + 1, real: s.real + real, twice: s.twice + row.min + row.max });
}

/** The samples of each tier, for minutes and for tokens apart. */
function samplesOf(tasks: readonly ForecastTask[], table: SizeTable) {
  const limit = SAMPLE_MAXIMA * Math.max(...Object.values(table).map((r) => r.minutes.max));
  const minutes = new Map<Tier, Sum>();
  const tokens = new Map<Tier, Sum>();
  for (const t of tasks) {
    if (t.state !== 'done' || t.duplicated || isOwnerTask(t) || !isSize(t.size)) continue;
    const row = table[t.size];
    const from = stampMinutes(t.started);
    const to = stampMinutes(t.finished);
    if (from !== undefined && to !== undefined && to - from >= MIN_SAMPLE_MINUTES && to - from <= limit)
      addSample(minutes, t.tier, to - from, row.minutes);
    if (t.tokens !== undefined && t.tokens > 0) addSample(tokens, t.tier, t.tokens, row.tokens);
  }
  return { minutes, tokens };
}

/** The range of the table, corrected by the samples of the tier when there are enough. */
function correct(range: Range, sum: Sum | undefined): Range {
  if (!sum || sum.count < SAMPLES_TO_CORRECT) return range;
  // `x * real / (twice / 2)` rounded, halves up, in integers only.
  const scale = (x: number) => Math.max(1, Math.floor((4 * x * sum.real + sum.twice) / (2 * sum.twice)));
  return { min: scale(range.min), max: scale(range.max) };
}

/** An open task in the simulation: indexes point into the list of open tasks, in contract order. */
interface Node {
  blockers: number[];
  /** Only a sized task has a duration and takes a worker. */
  duration?: Range;
  repos: readonly string[];
  owns: string[];
}

function collide(a: Node, b: Node, wide: boolean): boolean {
  if (a.repos.some((r) => b.repos.includes(r))) return true;
  if (a.owns.length === 0 || b.owns.length === 0) return wide;
  return listsOverlap(a.owns, b.owns) !== undefined;
}

/** The minutes until everything ends, contract «The simulation». `priority` lists every node. */
function simulate(nodes: readonly Node[], priority: readonly number[], workers: number, bound: 'min' | 'max', wide: boolean): number {
  const ended = new Set<number>();
  const freed = new Set<number>();
  const running = new Map<number, number>();
  const ready = (i: number) => freed.has(i) || (nodes[i] as Node).blockers.every((b) => ended.has(b));
  let time = 0;
  for (;;) {
    for (let again = true; again;) {
      again = false;
      for (const i of priority) {
        if (ended.has(i) || (nodes[i] as Node).duration || !ready(i)) continue;
        ended.add(i);
        again = true;
      }
    }
    for (const i of priority) {
      const node = nodes[i] as Node;
      if (!node.duration || ended.has(i) || running.has(i) || running.size >= workers || !ready(i)) continue;
      if ([...running.keys()].some((r) => collide(node, nodes[r] as Node, wide))) continue;
      running.set(i, time + node.duration[bound]);
    }
    if (running.size === 0) {
      const stuck = priority.find((i) => !ended.has(i));
      if (stuck === undefined) return time;
      // What is left waits on a cycle: the first one stops waiting, without moving the time.
      freed.add(stuck);
      continue;
    }
    time = Math.min(...running.values());
    for (const [i, end] of running) {
      if (end !== time) continue;
      running.delete(i);
      ended.add(i);
    }
  }
}

/** One line per number of workers, contract «The lines». */
function linesOf(nodes: readonly Node[], priority: readonly number[], wide: boolean): ForecastLine[] {
  const lines: ForecastLine[] = [];
  let previous: Range = { min: Infinity, max: Infinity };
  for (let workers = 1; workers <= MAX_WORKERS; workers++) {
    const a = simulate(nodes, priority, workers, 'min', wide);
    const b = simulate(nodes, priority, workers, 'max', wide);
    // With longer tasks the plan can end earlier, and one more worker can make it slower.
    previous = { min: Math.min(a, b, previous.min), max: Math.min(Math.max(a, b), previous.max) };
    lines.push({ workers, minutes: previous });
  }
  const best = previous;
  const last = lines.findIndex((l) => l.minutes.min === best.min && l.minutes.max === best.max);
  return lines.slice(0, last + 1);
}

/**
 * The forecast of an active plan, or `undefined` when no open task is sized. `tasks` holds every task of
 * the plan, in contract order; `sizes` is the text of the project file, when there is one.
 */
export function forecastOf(tasks: readonly ForecastTask[], wide: boolean, sizes: string | undefined): Forecast | undefined {
  const { table, source } = readSizeTable(sizes);
  const samples = samplesOf(tasks, table);
  const open = tasks.filter(isOpen);

  const indexes = new Map<string, number[]>();
  open.forEach((t, i) => indexes.set(t.id, [...(indexes.get(t.id) ?? []), i]));

  const owner = new Set<string>();
  const unsized = new Set<string>();
  const tokens: Range = { min: 0, max: 0 };
  let sized = 0;
  const nodes: Node[] = open.map((t) => {
    const node: Node = {
      blockers: t.blockedBy.flatMap((b) => indexes.get(b) ?? []),
      repos: t.repos,
      owns: validOwns(t.owns),
    };
    if (isOwnerTask(t)) owner.add(t.id);
    else if (!isSize(t.size)) unsized.add(t.id);
    else {
      sized++;
      const row = table[t.size];
      const spent = correct(row.tokens, samples.tokens.get(t.tier));
      tokens.min += spent.min;
      tokens.max += spent.max;
      node.duration = correct(row.minutes, samples.minutes.get(t.tier));
    }
    return node;
  });
  if (sized === 0) return undefined;

  // In progress first, then by `unblocks`, ties in contract order (the sort is stable).
  const running = (i: number) => (open[i]?.state === 'in-progress' ? 1 : 0);
  const priority = nodes.map((_, i) => i).sort((a, b) => running(b) - running(a) || (open[b]?.unblocks ?? 0) - (open[a]?.unblocks ?? 0));

  const corrected = (sums: Map<Tier, Sum>) => TIERS.filter((t) => (sums.get(t)?.count ?? 0) >= SAMPLES_TO_CORRECT);
  return {
    workers: linesOf(nodes, priority, wide),
    tokens,
    owner: [...owner],
    unsized: [...unsized],
    corrected: { minutes: corrected(samples.minutes), tokens: corrected(samples.tokens) },
    table: source,
  };
}
