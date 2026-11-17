// A task's detail, read-only: ID, title and state (glyph and word), the next step, the replacement of a cancelled task or the
// root of an abandoned one, the fields, and «Depends on» and «Unblocks» with a Button per dependency that opens its detail.
// «Back» has the focus when the detail opens; it walks back through the dependencies followed and then hands the focus to the
// row the detail came from. No action button here: the actions hang on this view later.
import type { Strings } from '@plan-relay/i18n';
import { shortDuration, type PanelState, type PlanView, type TaskRef, type TaskView } from '@plan-relay/panel/model';
import type { Elements, RenderElement } from '../mod-api';
import { TASK_GLYPHS } from './glyphs';
import type { Act } from './now';

/** `YYYY-MM-DDTHH:MMZ` as «YYYY-MM-DD HH:MM UTC»; empty or out of format, «—». */
function readableDate(text: string | null): string {
  const m = text === null ? null : /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})Z$/.exec(text);
  return m ? `${m[1]} ${m[2]} UTC` : '—';
}

const same = (a: TaskRef, b: TaskRef): boolean => a.plan === b.plan && a.id === b.id;

/** The dependencies followed from one detail to the next, so «Back» walks them backwards. */
const trail: { from: TaskRef; to: TaskRef }[] = [];

/** The row to hand the focus to when the list is drawn next: set by «Back», taken (once) by the list. */
let focusBack: TaskRef | undefined;

/** The task whose row takes the focus on this draw, if any; asking clears it, so only one draw has it. */
export function takeTaskFocusBack(): TaskRef | undefined {
  const ref = focusBack;
  focusBack = undefined;
  return ref;
}

/** The plan and task the open detail names, when the pane has them; a task that is gone gives nothing. */
export function openedTask(s: PanelState): { plan: PlanView; task: TaskView } | undefined {
  const ref = s.detail;
  if (ref === undefined || !('plan' in ref)) return undefined;
  const plan = s.last?.plans.find((p) => p.id === ref.plan);
  const task = plan?.tasks.find((t) => t.id === ref.id);
  return plan && task ? { plan, task } : undefined;
}

/** What the lists of dependencies need: the elements, the strings, how to act, the plan and the task the detail is of. */
interface Ctx {
  el: Elements;
  x: Strings;
  act: Act;
  plan: PlanView;
  ref: TaskRef;
}

/**
 * The dependencies as Buttons, each opening that task's detail; one waiting on is also said in words, not only by place. An
 * ID that is not in the plan is plain text, since there is nowhere to go.
 */
function dependencies(c: Ctx, kind: string, ids: readonly string[], missing: readonly string[]): RenderElement[] {
  const { Box, Button, Text } = c.el;
  if (ids.length === 0) return [Text({ key: `none:${kind}`, dimColor: true, children: c.x.t('detail.none') })];
  const byId = new Map(c.plan.tasks.map((k) => [k.id, k]));
  const items = ids.map((id): RenderElement => {
    const d = byId.get(id);
    if (!d) return Text({ key: `gone:${kind}:${id}`, dimColor: true, children: `${id} (${c.x.t('detail.notInPlan')})` });
    const said = missing.includes(id) ? ` (${c.x.t('detail.missing')})` : '';
    const to: TaskRef = { plan: c.plan.id, id };
    return Button({
      key: `${kind}:${id}`,
      label: `${TASK_GLYPHS[d.group]} ${id}${said}`,
      onPress: () => {
        trail.push({ from: c.ref, to });
        c.act((st) => ({ ...st, detail: to }));
      },
    });
  });
  return [Box({ key: `list:${kind}`, flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: items })];
}

/** The detail of the task `t` of the plan `p`, with «Back». */
export function taskDetailBody(el: Elements, p: PlanView, t: TaskView, x: Strings, act: Act): RenderElement {
  const { Box, Button, Text } = el;
  const ref: TaskRef = { plan: p.id, id: t.id };
  const last = trail.at(-1);
  if (last !== undefined && !same(last.to, ref)) trail.length = 0;
  const c: Ctx = { el, x, act, plan: p, ref };
  const label = (key: string, text: string) => Text({ key, bold: true, children: text });
  const field = (name: string, text: string, value: string) =>
    Text({ key: `field:${name}`, wrap: 'wrap', children: `${text}: ${value === '' ? '—' : value}` });

  const step =
    t.nextStep && t.nextStep !== '—'
      ? [label('label-next-step', x.t('detail.nextStep')), Text({ key: 'task-next-step', wrap: 'wrap', children: t.nextStep })]
      : [];
  // The replacement of a cancelled task and the root an abandoned one fell with, as Buttons like the dependencies; the root says the owner gave up.
  let output: RenderElement[] = [];
  if (t.group === 'cancelled' && t.replacement)
    output = [label('label-link', x.t('detail.replacedBy')), ...dependencies(c, 'link', [t.replacement], [])];
  else if (t.group === 'abandoned' && t.giveUpRoot)
    output = [label('label-link', x.t('detail.abandonedWith')), ...dependencies(c, 'link', [t.giveUpRoot], [])];
  else if (t.group === 'abandoned' && t.ownerGiveUp)
    output = [Text({ key: 'owner-give-up', wrap: 'wrap', children: x.t('panel.ownerGiveUp') })];

  const waiting = t.waitingOn.length ? x.t('detail.countMissing', t.waitingOn.length) : '';
  return Box({
    key: 'task-detail',
    flexDirection: 'column',
    children: [
      Button({
        key: `back:${t.id}`,
        label: x.t('giveup.back'),
        autoFocus: true,
        onPress: () => {
          const prev = trail.at(-1);
          if (prev !== undefined) {
            trail.pop();
            act((st) => ({ ...st, detail: prev.from }));
            return;
          }
          focusBack = ref;
          act((st) => ({ ...st, detail: undefined }));
        },
      }),
      Text({ key: 'task-head', bold: true, children: `${TASK_GLYPHS[t.group]} ${t.id} · ${x.t(`detail.status-${t.group}`)}` }),
      Text({ key: 'task-title', wrap: 'wrap', children: t.title }),
      ...step,
      ...output,
      field('phase', x.t('detail.phase'), p.phases.find((f) => f.dir === t.phase)?.title ?? t.phase),
      field('type', x.t('detail.type'), t.type),
      field('track', x.t('detail.track'), t.track),
      field('tier', x.t('detail.tier'), t.tier),
      field('repos', x.t('detail.repos'), t.repos.join(', ')),
      field('started', x.t('detail.started'), readableDate(t.started)),
      field('finished', x.t('detail.finished'), readableDate(t.finished)),
      field('duration', x.t('detail.duration'), t.duration === null ? '' : shortDuration(t.duration, x)),
      field('file', x.t('detail.file'), t.file),
      label('label-depends', `${x.t('detail.dependsOn', t.blockedBy.length)}${waiting}`),
      ...dependencies(c, 'dep', t.blockedBy, t.waitingOn),
      label('label-unblocks', x.t('detail.unblocks', t.unblocks.length)),
      ...dependencies(c, 'unblock', t.unblocks, []),
    ],
  });
}
