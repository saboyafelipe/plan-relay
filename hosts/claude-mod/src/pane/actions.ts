// The action buttons of the pane, where the VS Code panel has them, for the keyboard: the footer of a task's detail (Run
// or Resume, Copy command), the row under an open plan card's header (Run plan, Copy run command), the footer of an
// idea's detail (Refine, Create tasks) and the top of the Ideas tab (New idea). Never inside a row's or a header's Button,
// and never only on hover. Run plan with an open run and Create tasks with open questions confirm inline first.
import type { Strings } from '@plan-relay/i18n';
import { GIVE_UP_GROUPS, type AgentAction, type IdeaView, type PlanView, type TaskView } from '@plan-relay/panel/model';
import { copyAction, type Copy } from '../actions/copy';
import { runAction, type RunCommand } from '../actions/prompt';
import type { RunProcess } from '../actions/write';
import type { ModFs } from '../data/files';
import type { Elements, RenderElement, Surface } from '../mod-api';
import { askConfirmation, focusReturn } from './confirm';
import { ideaSlug, isWorked } from './idea-detail';
import { notifier } from './notice';
import { askGiveUp, askReopen } from './write-confirm';

/**
 * What the action buttons call: the host's closures of `$.command.run` and `$.ui.copy`, and a redraw; for Give up and
 * Reopen, the closure of `$.process.run`, the session's root, the files to read the plan again, and a read at once.
 */
export interface Agent {
  run: RunCommand;
  copy: Copy;
  redraw: () => void;
  exec: RunProcess;
  root: () => Promise<string>;
  fs: ModFs;
  reload: () => void;
}

/** What every action button needs. */
export interface ActionCtx {
  el: Elements;
  x: Strings;
  agent: Agent;
}

/** The groups whose tasks have Run (available, owner) or Resume (in progress), as in the VS Code panel. */
const EXECUTABLE: ReadonlySet<string> = new Set(['available', 'owner', 'in-progress']);

function send(c: ActionCtx, action: AgentAction): void {
  runAction(c.agent.run, action, c.x, notifier(c.agent.redraw));
}

function copyTo(c: ActionCtx, action: AgentAction, surface: Surface): void {
  copyAction(c.agent.copy, action, c.x, surface, notifier(c.agent.redraw));
}

function button(c: ActionCtx, key: string, label: string, onPress: (surface: Surface) => void, primary = false): RenderElement {
  return c.el.Button({
    key,
    label,
    ...(primary ? { variant: 'primary' as const } : {}),
    ...(focusReturn() === key ? { autoFocus: true as const } : {}),
    onPress: (e) => onPress(e.surface),
  });
}

/** A row of buttons; the callers return before it when there is no button to show. */
function row(c: ActionCtx, key: string, buttons: RenderElement[]): RenderElement[] {
  return [c.el.Box({ key, flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: buttons })];
}

/**
 * The footer of a task's detail: Run or Resume and Copy command for a task that can run, Give up where the VS Code panel
 * has it, and Reopen on the root of the owner's give-up. Give up and Reopen confirm inline first.
 */
export function taskActions(c: ActionCtx, p: PlanView, t: TaskView): RenderElement[] {
  const buttons: RenderElement[] = [];
  if (EXECUTABLE.has(t.group)) {
    const action: AgentAction = { plan: p.name, id: t.id };
    const run = c.x.t(t.group === 'in-progress' ? 'panel.resume' : 'panel.run');
    buttons.push(
      button(c, `run:${t.id}`, run, () => send(c, action), true),
      button(c, `copy:${t.id}`, c.x.t('detail.copyCommand'), (surface) => copyTo(c, action, surface)),
    );
  }
  const giveUpKey = `giveup:${t.id}`;
  if (GIVE_UP_GROUPS.has(t.group)) buttons.push(button(c, giveUpKey, c.x.t('panel.giveUp'), () => void askGiveUp(c, p, t, giveUpKey)));
  const reopenKey = `reopen:${t.id}`;
  if (t.group === 'abandoned' && t.ownerGiveUp)
    buttons.push(button(c, reopenKey, c.x.t('panel.reopen'), () => void askReopen(c, p, t, reopenKey)));
  return buttons.length === 0 ? [] : row(c, 'task-actions', buttons);
}

/** The row under an open card's header: Run plan (confirmed inline with a run open) and Copy run command. */
export function planActions(c: ActionCtx, p: PlanView): RenderElement[] {
  if (p.error !== undefined) return [];
  const action: AgentAction = { run: p.name };
  const key = `run-plan:${p.id}`;
  const run = () => {
    if (!p.runOpen) {
      send(c, action);
      return;
    }
    askConfirmation(
      {
        key,
        text: c.x.t('notice.runOpenResume', p.log ?? ''),
        detail: c.x.t('notice.runOpenDispute'),
        confirm: c.x.t('option.run'),
        origin: key,
        onConfirm: () => send(c, action),
      },
      c.agent.redraw,
    );
  };
  return row(c, `plan-actions:${p.id}`, [
    button(c, key, c.x.t('panel.runPlan'), run, true),
    button(c, `copy-plan:${p.id}`, c.x.t('panel.menuCopy'), (surface) => copyTo(c, action, surface)),
  ]);
}

/** The questions notice of Create tasks: the count, or that it is not known. */
function questionsNotice(x: Strings, i: IdeaView): string {
  return i.questions === null ? x.t('notice.ideaQuestionsUnknown', i.title) : x.t('notice.ideaQuestions', i.title, i.questions);
}

/**
 * The footer of an idea's detail: Refine and Create tasks while it is worked on, the main one first (Create tasks for a
 * ready idea). Create tasks with open questions, or an unknown count, confirms inline first.
 */
export function ideaActions(c: ActionCtx, i: IdeaView): RenderElement[] {
  if (!isWorked(i)) return [];
  const path = `agent_plans/_ideas/${ideaSlug(i.id)}.md`;
  const ready = i.status === 'ready';
  const mapKey = `map:${i.id}`;
  const map = () => {
    if (i.questions === 0) {
      send(c, { map: path });
      return;
    }
    askConfirmation(
      {
        key: mapKey,
        text: questionsNotice(c.x, i),
        detail: c.x.t('notice.ideaRefine'),
        confirm: c.x.t('option.map-anyway'),
        origin: mapKey,
        onConfirm: () => send(c, { map: path }),
      },
      c.agent.redraw,
    );
  };
  const refineButton = button(c, `refine:${i.id}`, c.x.t('ideas.refine'), () => send(c, { refine: path }), !ready);
  const mapButton = button(c, mapKey, c.x.t('ideas.createTasks'), map, ready);
  return row(c, 'idea-actions', ready ? [mapButton, refineButton] : [refineButton, mapButton]);
}

/** New idea, at the top of the Ideas tab. */
export function newIdeaButton(c: ActionCtx): RenderElement {
  return button(c, 'new-idea', c.x.t('ideas.new'), () => send(c, { idea: true }));
}
