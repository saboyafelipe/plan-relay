import { stringsFor } from '@plan-relay/i18n';
import { parseRunJournal, type ParsedRunJournal } from '@plan-relay/reader';
import { memoryFs } from '../testing/fs';
import { JOURNAL } from '../testing/journal';
import { WORKFLOW_JOURNAL } from '../testing/workflow-journal';
import { modFiles } from './files';
import { readLatestJournal, runMessage, runReview } from './run';

const x = stringsFor('en');
const PLAN = '/home/dev/project/agent_plans/alpha';

const parsed = (): ParsedRunJournal => parseRunJournal(JOURNAL, 'notes/run-2026-12-03.md');

describe('readLatestJournal', () => {
  it('reads only the newest journal of the plan, by date and then by sequence', async () => {
    const fs = memoryFs({
      [`${PLAN}/notes/run-2026-12-02.md`]: '# Old\n',
      [`${PLAN}/notes/run-2026-12-03.md`]: JOURNAL,
      [`${PLAN}/notes/run-2026-12-03-2.md`]: JOURNAL.replace('2026-12-03', '2026-12-03-2'),
      [`${PLAN}/notes/languages-long-budget.sh`]: 'not a journal',
      [`${PLAN}/notes/run-2026-12-09.md/inner.txt`]: 'a folder named like a journal',
    });
    const journal = await readLatestJournal(modFiles(fs), PLAN);
    expect(journal?.file).toBe('notes/run-2026-12-03-2.md');
    expect(journal?.entries.map((e) => e.taskId)).toEqual(['F1-01', 'F1-02', 'F1-02', 'F1-03']);
    expect(fs.readPaths).toEqual([`${PLAN}/notes/run-2026-12-03-2.md`]);
  });

  it('a plan with no notes folder, or none with a journal, has none', async () => {
    expect(await readLatestJournal(modFiles(memoryFs({ [`${PLAN}/plan.json`]: '{}' })), PLAN)).toBeNull();
    expect(await readLatestJournal(modFiles(memoryFs({ [`${PLAN}/notes/idea.md`]: '# x' })), PLAN)).toBeNull();
  });

  it('a journal that is gone by the time it is read, or cannot be read, is none and does not reject', async () => {
    const file = `${PLAN}/notes/run-2026-12-03.md`;
    const gone = memoryFs({ [file]: JOURNAL }, { failures: { [file]: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) } });
    expect(await readLatestJournal(modFiles(gone), PLAN)).toBeNull();
    const denied = memoryFs({ [file]: JOURNAL }, { failures: { [file]: Object.assign(new Error('EACCES'), { code: 'EACCES' }) } });
    expect(await readLatestJournal(modFiles(denied), PLAN)).toBeNull();
  });
});

describe('runReview', () => {
  it('has the panel view, the result of each execution and the escalations, in the strings language', () => {
    const review = runReview(parsed(), x);
    expect(review.view.date).toBe('2026-12-03');
    expect(review.view.decisions.map((d) => d.taskId)).toEqual(['F1-01', 'F1-01', 'F1-02']);
    expect(review.view.conflicts.map((c) => c.taskId)).toEqual(['F1-03']);
    expect(review.view.pendingPush.count).toBe(4);
    expect(review.tasks.map((t) => [t.taskId, t.result, t.resultLabel, t.tier])).toEqual([
      ['F1-01', 'COMPLETED', x.t('run.result-COMPLETED'), 'junior'],
      ['F1-02', 'INTERRUPTED', x.t('run.result-INTERRUPTED'), 'mid'],
      ['F1-02', 'COMPLETED', x.t('run.result-COMPLETED'), expect.anything()],
      ['F1-03', 'BLOCKED', x.t('run.result-BLOCKED'), 'senior'],
    ]);
    expect(review.escalations).toHaveLength(1);
    expect(review.escalations[0]?.taskId).toBe('F1-02');
    expect(review.escalations[0]?.text).toContain('INTERRUPTED');
  });

  it('says an escalation by its tiers and reason, by its reason alone, or as the journal wrote it', () => {
    const journal = parsed();
    const entry = journal.entries[2];
    if (entry === undefined) throw new Error('fixture has no third entry');
    const escalated = (escalation: NonNullable<typeof entry.escalation>) =>
      runReview({ ...journal, entries: [{ ...entry, escalation }] }, x).escalations[0]?.text;
    const base = { escalated: true, fromTier: null, toTier: null, toModel: null, reason: null, raw: 'as written' };
    expect(escalated({ ...base, fromTier: 'mid', toTier: 'senior', reason: 'context' })).toBe('mid → senior · context');
    expect(escalated({ ...base, fromTier: 'mid', toTier: 'senior' })).toBe('mid → senior');
    expect(escalated({ ...base, reason: 'context' })).toBe('context');
    expect(escalated(base)).toBe('as written');
  });

  it('an entry that did not escalate, or has no note about it, has no escalation', () => {
    const journal = parsed();
    const entry = journal.entries[0];
    if (entry === undefined) throw new Error('fixture has no first entry');
    const none = (escalation: typeof entry.escalation) => runReview({ ...journal, entries: [{ ...entry, escalation }] }, x).escalations;
    expect(none(null)).toEqual([]);
    expect(none({ escalated: false, fromTier: null, toTier: null, toModel: null, reason: null, raw: '—' })).toEqual([]);
  });
});

describe('runReview of a Workflow-mode run', () => {
  it('shows the parallel tasks, the escalation and the conflict of the journal, with no empty field', () => {
    const review = runReview(parseRunJournal(WORKFLOW_JOURNAL, 'notes/run-2026-12-04.md'), x);
    expect(review.view.date).toBe('2026-12-04');
    expect(review.tasks.map((t) => [t.taskId, t.result, t.tier])).toEqual([
      ['F1-01', 'COMPLETED', 'junior'],
      ['F1-02', 'COMPLETED', 'junior'],
      ['F1-03', 'INTERRUPTED', 'junior'],
      ['F1-04', 'COMPLETED', 'junior'],
      ['F1-05', 'BLOCKED', 'junior'],
      ['F1-03', 'COMPLETED', 'junior'],
    ]);
    for (const t of review.tasks) expect(t.resultLabel).not.toBe('');
    expect(review.escalations.map((e) => e.taskId)).toEqual(['F1-03']);
    expect(review.escalations[0]?.text).toContain('INTERRUPTED');
    expect(review.view.conflicts.map((c) => [c.taskId, c.branch])).toEqual([['F1-05', 'wf/exemplo/F1-05']]);
    expect(review.view.decisions.length).toBeGreaterThan(0);
    expect(review.view.pendingPush.count).toBe(4);
  });
});

describe('runMessage', () => {
  it('keeps the review of each plan with a journal, by folder; a plan with none is not there', () => {
    const message = runMessage(
      [
        { folder: PLAN, journal: parsed() },
        { folder: '/home/dev/project/agent_plans/beta', journal: null },
      ],
      x,
    );
    expect([...message.keys()]).toEqual([PLAN]);
    expect(message.get(PLAN)?.view.file).toBe('notes/run-2026-12-03.md');
  });
});
