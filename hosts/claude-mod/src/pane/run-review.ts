// The «Last run» section of an open plan card: the review of the newest autopilot journal, read only. A heading with the
// journal's date and state, then a list each for the tasks' results, the `[autopilot]` decisions (with their review state,
// shown, never changed), the escalations, the share conflicts and the commits waiting for a push; a list with nothing in it
// is left out, and a plan with no journal draws nothing. Wide: the lists are open. Narrow: they are collapsed behind a Button
// with their count, so the card stays short, and the person opens the one they want.
import type { Strings } from '@plan-relay/i18n';
import { togglePhase, type PanelState, type PlanView } from '@plan-relay/panel/model';
import type { RunReview } from '../data/run';
import type { Elements, RenderElement } from '../mod-api';
import { CLOSED_MARK, OPEN_MARK } from './glyphs';
import type { Act } from './now';
import type { Layout } from './width';

const SEPARATOR = ' · ';

type Section = 'tasks' | 'decisions' | 'escalations' | 'conflicts' | 'pushes';

/** The `openPhases` key of a plan's run lists: apart from its phases and groups, so they never open each other. */
export function runKey(plan: string): string {
  return `${plan}\u0000run`;
}

/** What every part of the section needs. */
interface Ctx {
  el: Elements;
  x: Strings;
  act: Act;
  s: PanelState;
  layout: Layout;
}

function rows(c: Ctx, plan: string, review: RunReview): { id: Section; title: string; items: RenderElement[] }[] {
  const { Box, Text } = c.el;
  const { view } = review;
  const line = (key: string, text: string, dim = false): RenderElement =>
    Text({ key: `${key}:${plan}`, wrap: 'wrap', ...(dim ? { dimColor: true } : {}), children: text });
  const sections = [
    {
      id: 'tasks' as const,
      title: c.x.t('run.tasks', review.tasks.length),
      items: review.tasks.map((t, i) =>
        line(`run-task:${i}`, [t.taskId, t.resultLabel, ...(t.tier ? [t.tier] : []), ...(t.model ? [t.model] : [])].join(SEPARATOR)),
      ),
    },
    {
      id: 'decisions' as const,
      title: c.x.t('run.decisions', view.decisions.length),
      items: view.decisions.map((d) =>
        Box({
          key: `run-decision:${d.id}:${plan}`,
          flexDirection: 'column',
          children: [
            Text({
              key: `run-decision-head:${d.id}:${plan}`,
              bold: true,
              children: `${d.taskId}${SEPARATOR}${c.x.t(`run.review-${d.reviewStatus}`)}`,
            }),
            line(`run-decision-text:${d.id}`, d.text),
            ...(d.reviewNote ? [line(`run-decision-note:${d.id}`, d.reviewNote, true)] : []),
          ],
        }),
      ),
    },
    {
      id: 'escalations' as const,
      title: c.x.t('run.escalations', review.escalations.length),
      items: review.escalations.map((e, i) => line(`run-escalation:${i}`, `${e.taskId}${SEPARATOR}${e.text}`)),
    },
    {
      id: 'conflicts' as const,
      title: c.x.t('run.conflicts', view.conflicts.length),
      items: view.conflicts.map((k, i) =>
        line(`run-conflict:${i}`, `${k.taskId}${k.branch ? `${SEPARATOR}${c.x.t('run.branch', k.branch)}` : ''} — ${k.detail}`),
      ),
    },
    {
      id: 'pushes' as const,
      title: c.x.t('run.pendingPush', view.pendingPush.count),
      items: view.pendingPush.commits.map((k, i) => line(`run-push:${i}`, k.message === null ? k.raw : `${k.hash} — ${k.message}`)),
    },
  ];
  return sections.filter((s) => s.items.length > 0);
}

/** The «Last run» rows of the plan `p`: nothing when it has no journal. */
export function runReviewRows(c: Ctx, p: PlanView, review: RunReview | undefined): RenderElement[] {
  if (review === undefined) return [];
  const { Box, Button, Text } = c.el;
  const { view } = review;
  const opened = new Set(c.s.openPhases[runKey(p.id)] ?? []);
  const head = Text({
    key: `run-head:${p.id}`,
    bold: true,
    wrap: 'wrap',
    children: [c.x.t('run.title'), view.date ?? view.file, view.statusLabel].join(SEPARATOR),
  });
  const lists = rows(c, p.id, review).map((r) => {
    const open = c.layout === 'wide' || opened.has(r.id);
    const title =
      c.layout === 'wide'
        ? Text({ key: `run-title:${r.id}:${p.id}`, bold: true, children: r.title })
        : Button({
            key: `run-toggle:${r.id}:${p.id}`,
            label: `${open ? OPEN_MARK : CLOSED_MARK} ${r.title}`,
            onPress: () => c.act((st) => togglePhase(st, runKey(p.id), r.id)),
          });
    return Box({ key: `run-section:${r.id}:${p.id}`, flexDirection: 'column', children: [title, ...(open ? r.items : [])] });
  });
  return [Box({ key: `run:${p.id}`, flexDirection: 'column', marginTop: 1, children: [head, ...lists] })];
}
