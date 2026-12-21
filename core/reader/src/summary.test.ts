import { describe, expect, it } from 'vitest';
import type { PlanStatus, TaskStatus } from './contract';
import type { Files } from './files';
import type { ParsedRunJournal } from './journal';
import { parseSummary, readPlanSummaryFromFiles, summarizePlan, summaryNarrative } from './summary';

function task(id: string, file: string, status: string, extra: Partial<TaskStatus> = {}): TaskStatus {
  return {
    id,
    title: id,
    status,
    type: 'code',
    track: 't',
    tier: 'mid',
    repos: [],
    blocked_by: [],
    waiting_on: [],
    group: 'ready',
    unblocks: 0,
    started: null,
    finished: null,
    next_step: null,
    file,
    ...extra,
  } as TaskStatus;
}

function statusOf(tasks: TaskStatus[]): PlanStatus {
  return {
    contract: 1,
    name: 'recipes-site',
    language: 'en',
    profile: 'full',
    scripts_version: 27,
    tasks,
    phases: [],
    parallel: [],
    run: null,
  } as unknown as PlanStatus;
}

function journal(escalations: number): ParsedRunJournal {
  const entries = Array.from({ length: escalations }, (_, i) => ({
    taskId: `F0-0${i}`,
    result: 'COMPLETED',
    model: 'pro',
    tier: 'mid',
    durationMinutes: null,
    escalation: { escalated: true, fromTier: 'junior' },
  }));
  return { file: 'notes/run-2026-12-16.md', open: false, entries, waves: [] } as unknown as ParsedRunJournal;
}

const TASKS = [
  task('F0-01', 'phase-0-base/F0-01-a.md', 'done', { started: '2026-12-16T21:10Z', finished: '2026-12-16T23:00Z', tokens: 100 }),
  task('F0-02', 'phase-0-base/F0-02-b.md', 'done', { started: '2026-12-16T22:00Z', finished: '2026-12-17T02:30Z', tokens: 50 }),
  task('F1-01', 'phase-1-contract/F1-01-c.md', 'done', { started: '2026-12-17T09:00Z', finished: '2026-12-20T17:45Z' }),
  task('F1-01.1', 'phase-1-contract/F1-01.1-d.md', 'cancelled'),
  task('F2-01', 'phase-2-x/F2-01-e.md', 'abandoned'),
];

describe('summarizePlan', () => {
  it('works out every key from the status and the logs', () => {
    const data = summarizePlan({
      status: statusOf(TASKS),
      timeline: [],
      journals: [journal(2), journal(0)],
      archived: '2027-01-09T10:05Z',
      pr: 'https://example.test/pull/31',
    });
    expect(data).toEqual({
      plan: 'recipes-site',
      started: '2026-12-16T21:10Z',
      finished: '2026-12-20T17:45Z',
      archived: '2027-01-09T10:05Z',
      phases: [
        { phase: 0, started: '2026-12-16T21:10Z', finished: '2026-12-17T02:30Z' },
        { phase: 1, started: '2026-12-17T09:00Z', finished: '2026-12-20T17:45Z' },
      ],
      tasksDone: 3,
      tasksCancelled: 1,
      tasksAbandoned: 1,
      subtasks: 1,
      escalations: 2,
      runs: 2,
      tokens: 150,
      pr: 'https://example.test/pull/31',
    });
  });

  it('leaves times null, counts 0 and no phase when nothing has them', () => {
    const data = summarizePlan({ status: statusOf([task('F0-01', 'phase-0-base/F0-01-a.md', 'cancelled')]), timeline: [], journals: [] });
    expect(data.started).toBeNull();
    expect(data.finished).toBeNull();
    expect(data.archived).toBeNull();
    expect(data.pr).toBeNull();
    expect(data.phases).toEqual([]);
    expect(data.tokens).toBe(0);
    expect(data.runs).toBe(0);
  });

  it('orders phases by number, not by name', () => {
    const tasks = [
      task('F10-01', 'phase-10-z/F10-01-a.md', 'done', { started: '2027-01-02T00:00Z', finished: '2027-01-03T00:00Z' }),
      task('F2-01', 'phase-2-a/F2-01-a.md', 'done', { started: '2027-01-01T00:00Z', finished: '2027-01-01T05:00Z' }),
    ];
    const data = summarizePlan({ status: statusOf(tasks), timeline: [], journals: [] });
    expect(data.phases.map((p) => p.phase)).toEqual([2, 10]);
  });
});

const TEXT = `Plan: recipes-site
Started: 2026-12-16T21:10Z
Finished: 2027-01-08T18:42Z
Archived: 2027-01-09T10:05Z
Phase 0: 2026-12-16T21:10Z 2026-12-17T02:30Z
Phase 1: 2026-12-17T09:00Z 2026-12-20T17:45Z
Tasks done: 29
Tasks cancelled: 1
Tasks abandoned: 0
Subtasks: 3
Escalations: 2
Runs: 4
Tokens: 18452310
PR: https://github.com/o/r/pull/31

# recipes-site — summary

Tokens: 1
`;

describe('parseSummary', () => {
  it('reads every key of the data half', () => {
    expect(parseSummary(TEXT)).toEqual({
      plan: 'recipes-site',
      started: '2026-12-16T21:10Z',
      finished: '2027-01-08T18:42Z',
      archived: '2027-01-09T10:05Z',
      phases: [
        { phase: 0, started: '2026-12-16T21:10Z', finished: '2026-12-17T02:30Z' },
        { phase: 1, started: '2026-12-17T09:00Z', finished: '2026-12-20T17:45Z' },
      ],
      tasksDone: 29,
      tasksCancelled: 1,
      tasksAbandoned: 0,
      subtasks: 3,
      escalations: 2,
      runs: 4,
      tokens: 18452310,
      pr: 'https://github.com/o/r/pull/31',
    });
  });

  it('stops at the first title line, so a key in the narrative does not count', () => {
    expect(parseSummary(TEXT)?.tokens).toBe(18452310);
  });

  it('takes the last of a repeated key and ignores unknown keys and CRLF', () => {
    const d = parseSummary('Plan: a\r\nRuns: 1\r\nColor: red\r\nRuns: 5\r\n# a\r\n');
    expect(d?.plan).toBe('a');
    expect(d?.runs).toBe(5);
  });

  it('leaves absent keys null or 0, and a bad count 0', () => {
    const d = parseSummary('Plan: a\nTokens: many\n');
    expect(d?.started).toBeNull();
    expect(d?.pr).toBeNull();
    expect(d?.phases).toEqual([]);
    expect(d?.tokens).toBe(0);
    expect(d?.tasksDone).toBe(0);
  });

  it('trims spaces and tabs around the value, keeps a colon inside it and skips a line without a key', () => {
    const d = parseSummary('Plan:\t a \t\nPR: https://x/y\n: orphan\nno colon\n');
    expect(d?.plan).toBe('a');
    expect(d?.pr).toBe('https://x/y');
  });

  it('reads a line with a long run of tabs in linear time', () => {
    const line = `9:${'\t'.repeat(200_000)}x`;
    const t0 = Date.now();
    expect(parseSummary(`Plan: a\n${line}\n`)?.plan).toBe('a');
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('returns null without a Plan: key', () => {
    expect(parseSummary('Runs: 1\n# x\n')).toBeNull();
    expect(parseSummary('')).toBeNull();
  });
});

describe('readPlanSummaryFromFiles', () => {
  function files(tree: Record<string, string>, fail = false): Files {
    return {
      join: (...p) => p.join('/'),
      async list() {
        return undefined;
      },
      async read(file) {
        if (fail) throw new Error('EACCES');
        return tree[file];
      },
    };
  }

  it('reads the SUMMARY.md of the folder', async () => {
    const d = await readPlanSummaryFromFiles(files({ 'p/SUMMARY.md': TEXT }), 'p');
    expect(d && 'plan' in d ? d.plan : null).toBe('recipes-site');
  });

  it('is null when there is no file', async () => {
    expect(await readPlanSummaryFromFiles(files({}), 'p')).toBeNull();
  });

  it('is a Failure when the file cannot be read', async () => {
    const d = await readPlanSummaryFromFiles(files({}, true), 'p');
    expect(d).toMatchObject({ error: { code: 'unreadable' } });
  });
});

describe('summaryNarrative', () => {
  it('is the text below the title, without the blank lines around it', () => {
    const text = 'Plan: demo\nTokens: 12\n\n# demo — summary\n\n\nWhat was delivered.\n\n## Lessons\n- one\r\n\n\n';
    expect(summaryNarrative(text)).toBe('What was delivered.\n\n## Lessons\n- one');
  });

  it('is empty without a title or without text below it', () => {
    expect(summaryNarrative('Plan: demo\nTokens: 12\n')).toBe('');
    expect(summaryNarrative('Plan: demo\n\n# demo — summary\n\n')).toBe('');
  });

  it('starts below the first title only: a later `# ` line is part of the text', () => {
    expect(summaryNarrative('Plan: demo\n# demo\nIntro\n# Second\nMore')).toBe('Intro\n# Second\nMore');
  });
});
