// The «Last run» section of an open plan card: the review of the newest autopilot journal. One section row, closed until
// pressed, with the journal's date and state in the title and what the run gained at the right; open, a summary line, the
// tasks' results as lines with the result at the right, the `[autopilot]` decisions with their review state (shown, never
// changed), the escalations, the share conflicts and the commits waiting for a push, and, on the Desktop, the buttons that ask
// the agent for the graph and the run summary. A list with nothing in it is left out, and a plan with no journal draws nothing.
import type { Strings } from '@plan-relay/i18n';
import { togglePhase, type PanelState, type PlanView } from '@plan-relay/panel/model';
import { askScreen } from '../actions/prompt';
import type { RunReview } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import type { Agent } from './actions';
import { reporter, stateRows } from './action-state';
import { focusReturn } from './confirm';
import { TASK_COLORS, TASK_GLYPHS } from './glyphs';
import type { Act } from './now';
import { rightColumn, sectionRow, taskLine } from './pieces';

const SEPARATOR = ' · ';

/** What the section's open state is stored under in the plan's run key. */
const SECTION = 'run';

/** The `openPhases` key of a plan's last run: apart from its phases and groups, so they never open each other. */
export function runKey(plan: string): string {
  return `${plan}\u0000run`;
}

/** What every part of the section needs. */
interface Ctx {
  el: Elements;
  x: Strings;
  act: Act;
  s: PanelState;
  agent: Agent;
}

/** The task group whose glyph and color a run result borrows. */
const RESULT_GROUP = {
  COMPLETED: 'done',
  INTERRUPTED: 'in-progress',
  BLOCKED: 'blocked',
  'WAITING-ON-OWNER': 'owner',
  UNKNOWN: 'available',
} as const;

/** How many tasks of `rows` there are: a task relaunched in the run is in the journal more than once but counts once. */
function distinctTasks(rows: readonly { taskId: string }[]): number {
  return new Set(rows.map((t) => t.taskId)).size;
}

/** What the run gained, at the right of the closed section: tasks done, decisions to review, escalations; nothing when none. */
function gained(x: Strings, review: RunReview): string | undefined {
  const done = distinctTasks(review.tasks.filter((t) => t.result === 'COMPLETED'));
  const toReview = review.view.pendingDecisionsCount + review.view.needsReviewDecisionsCount;
  const parts = [
    ...(done > 0 ? [x.t('run.gained', done)] : []),
    ...(toReview > 0 ? [x.t('run.toReview', toReview)] : []),
    ...(review.escalations.length > 0 ? [x.t('run.escalated', review.escalations.length)] : []),
  ];
  return parts.length === 0 ? undefined : parts.join(SEPARATOR);
}

/** The summary line: tasks run, escalations and commits to push; what is zero is left out. */
function summary(x: Strings, review: RunReview): string {
  const push = review.view.pendingPush.count;
  const ran = distinctTasks(review.tasks);
  return [
    ...(ran > 0 ? [x.t('run.ran', ran)] : []),
    ...(review.escalations.length > 0 ? [x.t('run.escalated', review.escalations.length)] : []),
    ...(push > 0 ? [x.t('run.toPush', push)] : []),
  ].join(SEPARATOR);
}

/** The lines of the open section. */
function body(c: Ctx, p: PlanView, review: RunReview): RenderElement[] {
  const { Box, Text } = c.el;
  const { view } = review;
  const line = (key: string, text: string, dim = false): RenderElement =>
    Text({ key: `${key}:${p.id}`, wrap: 'wrap', ...(dim ? { dimColor: true } : {}), children: text });
  const heading = (id: string, title: string): RenderElement =>
    Text({ key: `run-title:${id}:${p.id}`, size: 'caption', dimColor: true, children: title });
  const text = summary(c.x, review);
  const tasks = review.tasks.map((t, i) => {
    const group = RESULT_GROUP[t.result];
    const color = TASK_COLORS[group];
    return taskLine(c.el, {
      key: `run-task:${i}:${p.id}`,
      glyph: TASK_GLYPHS[group],
      ...(color === undefined ? {} : { glyphColor: color }),
      id: t.taskId,
      title: [...(t.tier ? [t.tier] : []), ...(t.model ? [t.model] : [])].join(SEPARATOR),
      right: t.resultLabel,
      // Read only: the line is a Button for the keyboard and the pointer, and pressing it changes nothing.
      onPress: () => undefined,
    });
  });
  const decisions = view.decisions.map((d) =>
    Box({
      key: `run-decision:${d.id}:${p.id}`,
      flexDirection: 'column',
      children: [
        Box({
          key: `run-decision-head:${d.id}:${p.id}`,
          flexDirection: 'row',
          alignItems: 'center',
          columnGap: 1,
          children: [
            Box({ flexGrow: 1, flexShrink: 1, minWidth: 0, children: [line(`run-decision-text:${d.id}`, `${d.taskId} — ${d.text}`)] }),
            rightColumn(c.el, c.x.t(`run.review-${d.reviewStatus}`), d.reviewStatus === 'needs-review' ? 'warning' : undefined),
          ],
        }),
        ...(d.reviewNote ? [line(`run-decision-note:${d.id}`, d.reviewNote, true)] : []),
      ],
    }),
  );
  const list = (id: string, title: string, items: RenderElement[]): RenderElement[] =>
    items.length === 0 ? [] : [heading(id, title), ...items];
  return [
    ...(text === '' ? [] : [Text({ key: `run-recap:${p.id}`, size: 'caption', dimColor: true, wrap: 'wrap', children: text })]),
    ...tasks,
    ...list('decisions', c.x.t('run.decisions', view.decisions.length), decisions),
    ...list(
      'escalations',
      c.x.t('run.escalations', review.escalations.length),
      review.escalations.map((e, i) => line(`run-escalation:${i}`, `${e.taskId}${SEPARATOR}${e.text}`)),
    ),
    ...list(
      'conflicts',
      c.x.t('run.conflicts', view.conflicts.length),
      view.conflicts.map((k, i) =>
        line(`run-conflict:${i}`, `${k.taskId}${k.branch ? `${SEPARATOR}${c.x.t('run.branch', k.branch)}` : ''} — ${k.detail}`),
      ),
    ),
    ...list(
      'pushes',
      c.x.t('run.pendingPush', view.pendingPush.count),
      view.pendingPush.commits.map((k, i) => line(`run-push:${i}`, k.message === null ? k.raw : `${k.hash} — ${k.message}`)),
    ),
    ...screenRow(c, p),
  ];
}

/**
 * View graph and View run summary, which ask the agent for the read screens of the plugin's MCP server; only where the
 * screens draw, the Desktop. Their state (queued, sent, dropped) takes the place of the buttons.
 */
function screenRow(c: Ctx, p: PlanView): RenderElement[] {
  if (c.agent.surface !== 'desktop') return [];
  const keys = [`run-graph:${p.id}`, `run-summary:${p.id}`];
  const shown = stateRows(c, keys);
  if (shown.length > 0) return shown;
  const button = (key: string, label: string, screen: 'graph' | 'run-summary') =>
    c.el.Button({
      key,
      label,
      ...(focusReturn() === key ? { autoFocus: true as const } : {}),
      onPress: () => askScreen(c.agent.submit, screen, p.name, c.x, reporter(key, c.agent.redraw)),
    });
  return [
    c.el.Box({
      key: `run-screens:${p.id}`,
      flexDirection: 'row',
      flexWrap: 'wrap',
      columnGap: 1,
      children: [
        button(keys[0] as string, c.x.t('mod.screenGraph'), 'graph'),
        button(keys[1] as string, c.x.t('mod.screenRunSummary'), 'run-summary'),
      ],
    }),
  ];
}

/** The «Last run» rows of the plan `p`: nothing when it has no journal. */
export function runReviewRows(c: Ctx, p: PlanView, review: RunReview | undefined): RenderElement[] {
  if (review === undefined) return [];
  const { view } = review;
  const open = (c.s.openPhases[runKey(p.id)] ?? []).includes(SECTION);
  const right = gained(c.x, review);
  const head = sectionRow(c.el, {
    key: `run-toggle:${p.id}`,
    open,
    title: c.x.t('run.section', view.date ?? view.file, view.statusLabel),
    ...(right === undefined ? {} : { count: right }),
    onPress: () => c.act((st) => togglePhase(st, runKey(p.id), SECTION)),
  });
  return [
    c.el.Box({
      key: `run:${p.id}`,
      flexDirection: 'column',
      children: [
        head,
        ...(open ? [c.el.Box({ key: `run-body:${p.id}`, flexDirection: 'column', paddingLeft: 2, children: body(c, p, review) })] : []),
      ],
    }),
  ];
}
