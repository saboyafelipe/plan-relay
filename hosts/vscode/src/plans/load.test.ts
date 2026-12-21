import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyExample, createPlan, temporaryFolder } from '@plan-relay/reader/testing';
import { load, loadHistory } from './load';

let tmp: ReturnType<typeof temporaryFolder>;

beforeEach(() => {
  tmp = temporaryFolder();
});
afterEach(() => tmp.remove());

describe('load', () => {
  it('a plan with an error does not take down the others', async () => {
    const ws = join(tmp.folder, 'ws');
    createPlan(ws, 'a');
    createPlan(ws, 'b', '{ "contract": 1, ');
    createPlan(ws, 'c');
    const r = await load([ws]);
    expect(r.map((p) => p.name)).toEqual(['a', 'b', 'c']);
    expect(r[0]).toMatchObject({ status: { name: 'a', progress: { done: 1, total: 9 } } });
    expect(r[1]).toMatchObject({ name: 'b', error: { code: 'notJson', args: ['plan.json', expect.any(String)] } });
    expect(r[1]).not.toHaveProperty('status');
    expect(r[2]).toMatchObject({ status: { name: 'c' } });
  });

  it('an invalid plan.json shows up with the discovery error, without reading the state', async () => {
    const ws = join(tmp.folder, 'ws');
    createPlan(ws, 'a', '[]');
    const r = await load([ws]);
    expect(r).toEqual([
      expect.objectContaining({
        name: 'a',
        error: { code: 'invalid', args: ['plan.json'], cause: { code: 'notObject', args: ['plan.json'] } },
      }),
    ]);
  });

  it('the example project (copy) loads without error', async () => {
    const ws = join(tmp.folder, 'demo');
    copyExample(ws);
    const r = await load([ws]);
    expect(r).toHaveLength(1);
    expect(r[0]).not.toHaveProperty('error');
    expect(r[0]).toMatchObject({ name: 'site-de-receitas', status: { name: 'site-de-receitas', progress: { done: 2, total: 7 } } });
  });

  it('a plan with notes/timeline.tsv carries its events in the status', async () => {
    const ws = join(tmp.folder, 'ws');
    const plan = createPlan(ws, 'a');
    mkdirSync(join(plan, 'notes'), { recursive: true });
    writeFileSync(join(plan, 'notes', 'timeline.tsv'), '2026-12-16T21:10Z\tclaim\tT-1\ts1\t-\n');
    const r = await load([ws]);
    expect(r[0]).toMatchObject({
      status: { timeline: [{ time: '2026-12-16T21:10Z', kind: 'claim', tasks: ['T-1'], session: 's1', ref: null }] },
    });
  });

  it('a plan without a timeline file loads with an empty timeline', async () => {
    const ws = join(tmp.folder, 'ws');
    createPlan(ws, 'a');
    const r = await load([ws]);
    expect(r[0]).toMatchObject({ status: { timeline: [] } });
  });
});

describe('loadHistory', () => {
  const SUMMARY = `Plan: old
Started: 2026-12-16T21:10Z
Finished: 2027-01-08T18:42Z
Archived: 2027-01-09T10:05Z
Tasks done: 29
Tasks cancelled: 1
Tasks abandoned: 0
Subtasks: 3
Escalations: 2
Runs: 4
Tokens: 100
PR: -

# old — summary

It shipped.
`;

  it('lists the archived plans with the SUMMARY.md data and narrative, not the active ones', async () => {
    const ws = join(tmp.folder, 'ws');
    createPlan(ws, 'active');
    const folder = createPlan(ws, '_archive/old');
    writeFileSync(join(folder, 'SUMMARY.md'), SUMMARY);
    const h = await loadHistory([ws]);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ folder, name: 'old', narrative: 'It shipped.', summary: { plan: 'old', tasksDone: 29, runs: 4 } });
  });

  it('a missing SUMMARY.md becomes a card with the name only', async () => {
    const ws = join(tmp.folder, 'ws');
    const folder = createPlan(ws, '_archive/bare');
    const h = await loadHistory([ws]);
    expect(h).toEqual([{ folder, name: 'bare', summary: null, narrative: '' }]);
  });

  it('an unreadable SUMMARY.md does not take down the others', async () => {
    const ws = join(tmp.folder, 'ws');
    const bad = createPlan(ws, '_archive/bad');
    mkdirSync(join(bad, 'SUMMARY.md'));
    const good = createPlan(ws, '_archive/good');
    writeFileSync(join(good, 'SUMMARY.md'), SUMMARY);
    const h = await loadHistory([ws]);
    expect(h.map((x) => x.name)).toEqual(['bad', 'good']);
    expect(h[0]).toMatchObject({ summary: null, narrative: '' });
    expect(h[1]?.summary).not.toBeNull();
  });

  it('without an archive there is no history', async () => {
    const ws = join(tmp.folder, 'ws');
    createPlan(ws, 'a');
    expect(await loadHistory([ws])).toEqual([]);
  });
});
