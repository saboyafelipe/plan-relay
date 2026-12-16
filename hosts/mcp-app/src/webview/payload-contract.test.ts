// The two screens and the server agree on the payload: the server sends exactly the fields the screen
// reads, and the screen reads every field it lists. A field the screen starts to read has to enter its
// list (the payload types are checked against it at compile time), and then the server has to send it.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlanStatus } from '../../../../core/reader/src/index.ts';
import { buildPlanGraphPayload, formatPlanGraphSummaryText } from '../server/plan-graph.ts';
import { buildRunSummaryPayload, formatRunSummaryText, type RunSummaryPayload } from '../server/run-summary.ts';
import { planGraphBrief, runSummaryBrief, screenResult } from '../server/screen-result.ts';
import { asPlanGraphPayload, PLAN_GRAPH_FIELDS } from './plan-graph.ts';
import { asRunSummaryPayload, RUN_SUMMARY_FIELDS } from './run-summary.ts';
import { toolResultData } from './tool-result.ts';

const sorted = (keys: readonly string[]): string[] => [...keys].sort();
const keysOf = (value: unknown): string[] => sorted(Object.keys(value as object));

/**
 * The screen's source. With `expansionStart`, without the code from that line to the end of its
 * function: there the payload is copied into what the screen draws, so a field only copied there
 * does not count as read. The validation before it does.
 */
async function screenSource(files: readonly string[], expansionStart?: string): Promise<string> {
  const texts = await Promise.all(files.map((f) => readFile(new URL(f, import.meta.url), 'utf8')));
  return texts
    .map((text) => {
      const start = expansionStart ? text.indexOf(expansionStart) : -1;
      if (start < 0) return text;
      const end = text.indexOf('\n}\n', start);
      return text.slice(0, start) + text.slice(end + 3);
    })
    .join('\n');
}

function unreadFields(source: string, fields: readonly string[]): string[] {
  return fields.filter((field) => !source.includes(`.${field}`) && !new RegExp(`[{,]\\s*${field}\\s*[,}]`).test(source));
}

const graphStatus: PlanStatus = {
  contract: 1,
  name: 'demo',
  language: 'en',
  profile: 'full',
  scripts_version: 23,
  progress: { done: 1, total: 2, pct: 50, in_progress: 0, draft: 0 },
  phases: [{ dir: 'phase-1-core', title: 'Phase 1 - Core', done: 1, total: 2, in_progress: 0 }],
  tasks: [
    {
      id: 'F1-01',
      title: 'Base',
      status: 'done',
      type: 'code',
      track: 'core',
      tier: 'junior',
      repos: [],
      blocked_by: [],
      waiting_on: [],
      group: 'done',
      unblocks: 1,
      started: '2026-12-01T10:00Z',
      finished: '2026-12-01T11:00Z',
      next_step: null,
      file: 'phase-1-core/F1-01-base.md',
    },
    {
      id: 'F1-02',
      title: 'Next',
      status: 'ready',
      type: 'code',
      track: 'core',
      tier: 'mid',
      repos: [],
      blocked_by: ['F1-01'],
      waiting_on: [],
      group: 'available',
      unblocks: 0,
      started: null,
      finished: null,
      next_step: 'Write the tests',
      file: 'phase-1-core/F1-02-next.md',
    },
  ],
  parallel: ['F1-02'],
  run: null,
};

describe('show_plan_graph payload contract', () => {
  const payload = buildPlanGraphPayload({
    status: graphStatus,
    planDir: '/home/dev/project/agent_plans/demo',
    workspaceDir: '/home/dev/project',
    locale: 'en',
    filterPhase: 'phase-1',
  });

  it('sends exactly the fields the graph screen lists', () => {
    expect(keysOf(payload)).toEqual(sorted(PLAN_GRAPH_FIELDS.payload));
    expect(keysOf(payload.progress)).toEqual(sorted(PLAN_GRAPH_FIELDS.progress));
    expect(keysOf(payload.phases[0])).toEqual(sorted(PLAN_GRAPH_FIELDS.phase));
    for (const node of payload.nodes) expect(keysOf(node)).toEqual(sorted(PLAN_GRAPH_FIELDS.node));
  });

  it('draws from the result _meta, and from structuredContent when the result has no _meta', () => {
    const withMeta = screenResult(formatPlanGraphSummaryText(payload), planGraphBrief(payload), payload);
    const drawn = asPlanGraphPayload(payload);
    expect(drawn).toBeDefined();
    expect(asPlanGraphPayload(toolResultData(withMeta))).toEqual(drawn);
    const asToday = { content: [{ type: 'text', text: formatPlanGraphSummaryText(payload) }], structuredContent: payload };
    expect(asPlanGraphPayload(toolResultData(asToday))).toEqual(drawn);
    // A host that drops _meta leaves only the brief: the screen does not take it for its data.
    expect(asPlanGraphPayload(toolResultData({ structuredContent: withMeta.structuredContent }))).toBeUndefined();
  });

  it('has the graph screen read every field it lists', async () => {
    const source = await screenSource(['./plan-graph.ts', './graph-app.ts'], 'const payload = obj as unknown as PlanGraphPayloadData;');
    expect(source).not.toContain('const phaseTitles');
    const all = [...PLAN_GRAPH_FIELDS.payload, ...PLAN_GRAPH_FIELDS.progress, ...PLAN_GRAPH_FIELDS.phase, ...PLAN_GRAPH_FIELDS.node];
    expect(unreadFields(source, all)).toEqual([]);
  });
});

describe('show_run_summary payload contract', () => {
  let tempRoot: string;
  let workspaceDir: string;
  let planDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-contract-'));
    workspaceDir = join(tempRoot, 'ws');
    planDir = join(workspaceDir, 'agent_plans', 'demo');
    await mkdir(join(planDir, 'phase-1-core'), { recursive: true });
    await writeFile(join(planDir, 'plan.json'), JSON.stringify({ contract: 1, name: 'demo', language: 'en', profile: 'full' }), 'utf8');
    await writeFile(
      join(planDir, 'phase-1-core', 'F1-01-wait.md'),
      [
        'Status: in-progress',
        'Type: code',
        'Started: 2026-12-01T10:00Z',
        '',
        '# F1-01 - Wait',
        '',
        '## Done when',
        '- [ ] Done',
        '',
        '## Log',
        '### 2026-12-01 — session 1',
        '- Next step: Waiting on owner: approve the plan',
      ].join('\n'),
      'utf8',
    );
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('sends exactly the fields the run summary screen lists', async () => {
    const payload = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });
    if ('error' in payload) throw new Error('show_run_summary payload failed');
    expect(keysOf(payload)).toEqual(sorted(RUN_SUMMARY_FIELDS.payload));
    expect(keysOf(payload.decisionCounts)).toEqual(sorted(RUN_SUMMARY_FIELDS.decisionCounts));
    expect(payload.waitingTasks).toHaveLength(1);
    expect(keysOf(payload.waitingTasks[0])).toEqual(sorted(RUN_SUMMARY_FIELDS.waitingTask));
    expect(keysOf(payload.tokens)).toEqual(sorted(RUN_SUMMARY_FIELDS.tokens));

    const withMeta = screenResult(formatRunSummaryText(payload), runSummaryBrief(payload), payload);
    const drawn = asRunSummaryPayload(payload);
    expect(drawn).toBeDefined();
    expect(asRunSummaryPayload(toolResultData(withMeta))).toEqual(drawn);
    const asToday = { content: [{ type: 'text', text: formatRunSummaryText(payload) }], structuredContent: payload };
    expect(asRunSummaryPayload(toolResultData(asToday))).toEqual(drawn);
    expect(asRunSummaryPayload(toolResultData({ structuredContent: withMeta.structuredContent }))).toBeUndefined();
  });

  it('sends the tokens of each journal entry and the total of the entries that have them', async () => {
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-01.md'),
      [
        '# Autopilot — agent_plans/demo — 2026-12-01',
        '',
        '## Tasks',
        '### 10:30 F1-01 - WAITING-ON-OWNER',
        '- Tokens: 1,500',
        '- Waiting on owner: approve the plan',
        '### 10:40 F1-02 - COMPLETED',
        '- Done: written before the line existed',
        '### 10:50 F1-03 - COMPLETED',
        '- Tokens: 2500',
      ].join('\n'),
      'utf8',
    );
    const payload = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });
    if ('error' in payload) throw new Error('show_run_summary payload failed');
    expect(keysOf(payload.tokens)).toEqual(sorted(RUN_SUMMARY_FIELDS.tokens));
    for (const entry of payload.tokens.entries) expect(keysOf(entry)).toEqual(sorted(RUN_SUMMARY_FIELDS.tokenEntry));
    expect(payload.tokens).toEqual({
      entries: [
        { taskId: 'F1-01', line: 4, tokens: 1500 },
        { taskId: 'F1-02', line: 7, tokens: null },
        { taskId: 'F1-03', line: 9, tokens: 2500 },
      ],
      total: 4000,
    });
    expect(asRunSummaryPayload(payload)?.tokens).toEqual(payload.tokens);
  });

  it('sends the parallelism, the decision mode and the run mode of the preflight, null for a run without them', async () => {
    const build = async (): Promise<RunSummaryPayload> => {
      const payload = await buildRunSummaryPayload({
        planDir,
        workspaceDir,
        gitExec: async () => {
          throw new Error('not a git repo');
        },
      });
      if ('error' in payload) throw new Error('show_run_summary payload failed');
      return payload;
    };
    const noJournal = await build();
    expect([noJournal.parallel, noJournal.decisionMode, noJournal.runMode]).toEqual([null, null, null]);

    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-01.md'),
      [
        '# Autopilot — agent_plans/demo — 2026-12-01',
        '',
        '## Preflight',
        '- Parallelism: 2 · Workspace: inherit · Decisions: prepare',
        '- Mode: Workflow (wf_1) · Review: off · Smoke test: —',
        '',
        '## Tasks',
        '### 10:30 F1-01 - COMPLETED',
      ].join('\n'),
      'utf8',
    );
    const withPreflight = await build();
    expect([withPreflight.parallel, withPreflight.decisionMode, withPreflight.runMode]).toEqual([2, 'prepare', 'workflow']);
    const drawn = asRunSummaryPayload(withPreflight);
    expect([drawn?.parallel, drawn?.decisionMode, drawn?.runMode]).toEqual([2, 'prepare', 'workflow']);
  });

  it('sends the totals of the run and its tasks grouped by phase, with the fields the screen lists', async () => {
    await mkdir(join(planDir, 'notes'), { recursive: true });
    await writeFile(
      join(planDir, 'notes', 'run-2026-12-01.md'),
      [
        '# Autopilot — agent_plans/demo — 2026-12-01',
        '',
        '## Tasks',
        '- 10:00 launched F1-01 (mid, sonnet)',
        '### 10:30 F1-01 - WAITING-ON-OWNER',
        '- Tier: mid (sonnet)',
        '- Tokens: 1,500',
        '### 10:40 F7-01 - COMPLETED',
        '- Escalation: escalated from junior: tests failed',
      ].join('\n'),
      'utf8',
    );
    const payload = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });
    if ('error' in payload) throw new Error('show_run_summary payload failed');
    expect(keysOf(payload.totals)).toEqual(sorted(RUN_SUMMARY_FIELDS.totals));
    expect(payload.totals).toEqual({ tasks: 2, seconds: 1800, escalations: 1, tokens: 1500 });
    expect(payload.phases.map((p) => [p.dir, p.tasks.map((t) => t.id)])).toEqual([
      ['phase-1-core', ['F1-01']],
      [null, ['F7-01']],
    ]);
    for (const phase of payload.phases) {
      expect(keysOf(phase)).toEqual(sorted(RUN_SUMMARY_FIELDS.phase));
      for (const task of phase.tasks) expect(keysOf(task)).toEqual(sorted(RUN_SUMMARY_FIELDS.phaseTask));
    }
    expect(payload.phases[1]?.tasks[0]).toEqual({
      id: 'F7-01',
      title: 'F7-01',
      result: 'COMPLETED',
      // No `Tier:` line, but the escalation names where the task went: the reader's default target is senior.
      tier: 'senior',
      model: null,
      seconds: null,
      tokens: null,
      escalated: true,
    });
    expect(asRunSummaryPayload(payload)?.phases).toEqual(payload.phases);
    expect(asRunSummaryPayload({ ...payload, totals: undefined })).toBeUndefined();
    expect(asRunSummaryPayload({ ...payload, phases: [{ ...payload.phases[0], tasks: [{ id: 'F1-01' }] }] })).toBeUndefined();
  });

  it('sends no token total when the plan has no journal', async () => {
    const payload = await buildRunSummaryPayload({
      planDir,
      workspaceDir,
      gitExec: async () => {
        throw new Error('not a git repo');
      },
    });
    if ('error' in payload) throw new Error('show_run_summary payload failed');
    expect(payload.tokens).toEqual({ entries: [], total: null });
  });

  it('has the run summary screen read every field it lists', async () => {
    const source = await screenSource(['./run-summary.ts', './run-summary-app.ts']);
    const all = [
      ...RUN_SUMMARY_FIELDS.payload,
      ...RUN_SUMMARY_FIELDS.decisionCounts,
      ...RUN_SUMMARY_FIELDS.waitingTask,
      ...RUN_SUMMARY_FIELDS.tokens,
      ...RUN_SUMMARY_FIELDS.tokenEntry,
      ...RUN_SUMMARY_FIELDS.totals,
      ...RUN_SUMMARY_FIELDS.phase,
      ...RUN_SUMMARY_FIELDS.phaseTask,
    ];
    expect(unreadFields(source, all)).toEqual([]);
  });
});
