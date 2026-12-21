// @vitest-environment happy-dom
import { stringsFor } from '@plan-relay/i18n';
import type { TimelineEvent } from '@plan-relay/reader';
import { taskDetail } from './render-detail';
import { parseHtml } from './testing/panel-dom';
import type { PlanView, TaskView } from './view';

function task(id: string, over: Partial<TaskView> = {}): TaskView {
  return {
    id,
    title: id,
    file: `phase-0/${id}.md`,
    group: 'done',
    type: 'code',
    track: 'panel',
    tier: 'mid',
    repos: [],
    blockedBy: [],
    waitingOn: [],
    unblocks: [],
    pendingUnblocks: 0,
    started: null,
    finished: null,
    nextStep: null,
    phase: 'phase-0',
    depth: 0,
    duration: null,
    ...over,
  };
}

function planOf(tasks: TaskView[], timeline?: TimelineEvent[]): PlanView {
  return {
    id: '/ws/agent_plans/a',
    name: 'a',
    badge: 'in-progress',
    pct: 0,
    done: 0,
    total: tasks.length,
    phases: [],
    tasks,
    parallel: [],
    ...(timeline ? { timeline } : {}),
  };
}

const ev = (time: string, kind: TimelineEvent['kind'], tasks: string[], ref: string | null = null): TimelineEvent => ({
  time,
  kind,
  tasks,
  session: null,
  ref,
});

const EN = stringsFor('en');

describe('taskDetail goal, tokens and timeline', () => {
  it('shows the whole goal escaped, keeping the line breaks', () => {
    const html = taskDetail(planOf([task('A-1', { goal: 'Line <b>one</b>\nLine two' })]), 'A-1', EN);
    const goal = parseHtml(html).querySelector('.goal');
    expect(goal?.textContent).toBe('Line <b>one</b>\nLine two');
    expect(goal?.querySelector('b')).toBeNull();
    expect(html).toContain('Goal');
  });

  it('shows the tokens next to the duration only when they exist', () => {
    const withTokens = taskDetail(planOf([task('A-1', { tokens: 12345, duration: 5 })]), 'A-1', EN);
    expect(withTokens).toContain('<dt>Tokens used</dt><dd>12,345</dd>');
    const without = taskDetail(planOf([task('A-1', { duration: 5 })]), 'A-1', EN);
    expect(without).not.toContain('Tokens used');
    expect(taskDetail(planOf([task('A-1', { tokens: 12345 })]), 'A-1', stringsFor('pt-BR'))).toContain('12.345');
  });

  it('lists the timeline lines of the task and not those of another', () => {
    const timeline = [
      ev('2026-01-01T10:00Z', 'claim', ['A-1']),
      ev('2026-01-01T10:30Z', 'claim', ['B-1']),
      ev('2026-01-01T11:00Z', 'close', ['A-1'], 'notes/x.md'),
    ];
    const html = taskDetail(planOf([task('A-1'), task('B-1')], timeline), 'A-1', EN);
    const items = [...parseHtml(html).querySelectorAll('.timeline li')].map((li) => li.textContent);
    // The time as the detail's own fields write it (Started, Finished), not as the file stores it.
    expect(items).toEqual(['2026-01-01 10:00 UTC claimed', '2026-01-01 11:00 UTC closed notes/x.md']);
  });

  it('is as before for a task with none of the three', () => {
    const html = taskDetail(planOf([task('A-1')], [ev('2026-01-01T10:00Z', 'claim', ['B-1'])]), 'A-1', EN);
    expect(html).not.toContain('class="goal"');
    expect(html).not.toContain('class="timeline"');
    expect(html).not.toContain('Tokens used');
  });
});
