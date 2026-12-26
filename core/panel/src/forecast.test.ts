import { stringsFor } from '@plan-relay/i18n';
import type { Forecast, PlanStatus } from '@plan-relay/reader';
import { forecastView } from './model';
import { planView, type TaskView } from './view';

const X = stringsFor('en');

const FORECAST: Forecast = {
  workers: [
    { workers: 1, minutes: { min: 420, max: 660 } },
    { workers: 2, minutes: { min: 45, max: 390 } },
  ],
  tokens: { min: 1_800_000, max: 3_400_000 },
  owner: [],
  unsized: [],
  corrected: { minutes: [], tokens: [] },
  table: 'default',
};

const sized = (id: string, size?: string): Pick<TaskView, 'id' | 'size'> => ({ id, ...(size === undefined ? {} : { size }) });

const view = (forecast: Partial<Forecast> = {}, tasks: Pick<TaskView, 'id' | 'size'>[] = []) =>
  forecastView({ forecast: { ...FORECAST, ...forecast }, tasks: tasks as TaskView[] }, X);

describe('forecastView', () => {
  it('gives nothing for a plan without a forecast', () => {
    expect(forecastView({ tasks: [] }, X)).toBeUndefined();
  });

  it('gives one row per number of workers with the time range, and the tokens', () => {
    const f = view();
    expect(f?.rows).toEqual([
      { workers: 1, time: '7 h to 11 h' },
      { workers: 2, time: '45 min to 6 h 30 min' },
    ]);
    expect(f?.tokens).toBe('Tokens: 1,800,000 to 3,400,000');
    expect(f?.notices).toEqual([]);
  });

  it('says on the last row that more workers do not shorten the time, unless the table stops at its limit', () => {
    expect(view()?.enough).toBe('more workers do not shorten it');
    const workers = Array.from({ length: 16 }, (_, i) => ({ workers: i + 1, minutes: { min: 100 - i, max: 200 - i } }));
    expect(view({ workers })?.rows).toHaveLength(16);
    expect(view({ workers })?.enough).toBeUndefined();
  });

  it('writes the ids of the owner tasks and of the unsized ones, with the Size: as written', () => {
    const f = view({ owner: ['F0-02', 'F2-01'], unsized: ['F1-03', 'F1-04'] }, [sized('F1-03', 'huge'), sized('F1-04')]);
    expect(f?.notices).toEqual([
      'For you, their time is not counted: F0-02, F2-01',
      'Without a valid Size:, not counted: F1-03 (Size: huge), F1-04',
    ]);
  });

  it('says which tiers were corrected and that the project table is malformed', () => {
    const f = view({ corrected: { minutes: ['mid', 'senior'], tokens: ['junior'] }, table: 'invalid' });
    expect(f?.notices).toEqual([
      'Minutes corrected by what the done tasks took, for tier: mid, senior',
      'Tokens corrected by what the done tasks spent, for tier: junior',
      'agent_plans/_sizes.tsv is malformed: it was ignored whole and the default table is in use',
    ]);
    expect(view({ table: 'project' })?.notices).toEqual([]);
  });
});

describe('planView and the forecast', () => {
  const status: PlanStatus = {
    contract: 1,
    name: 'demo',
    language: 'en',
    profile: 'full',
    scripts_version: 29,
    progress: { done: 0, total: 0, pct: 0, in_progress: 0, draft: 0 },
    phases: [],
    tasks: [],
    parallel: [],
    run: null,
  };

  it('carries the forecast of the status, and has no key without one', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    expect(planView({ folder: 'f', name: 'demo', status: { ...status, forecast: FORECAST } }, now).forecast).toEqual(FORECAST);
    expect('forecast' in planView({ folder: 'f', name: 'demo', status }, now)).toBe(false);
  });
});
