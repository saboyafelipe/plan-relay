// The action buttons of the pane, where the VS Code panel has them, for the keyboard: the footer of a task's detail (Run
// or Resume, Copy command), a plan card's third line (Run plan or Resume run) and the row its «⋯» opens (Copy run
// command, on the Desktop View graph and View run summary, Delete plan), the footer
// of an idea's detail (Refine, Create tasks) and the top of the Ideas tab (New idea). Never inside a row's or a header's
// Button, and never only on hover. Run plan with an open run, Create tasks with open questions or with a plan already made
// from the idea, and Delete plan confirm inline first.
import type { Strings } from '@plan-relay/i18n';
import {
  GIVE_UP_GROUPS,
  goToIdeaPlan,
  type AgentAction,
  type IdeaView,
  type PlanView,
  type Screen,
  type TaskView,
} from '@plan-relay/panel/model';
import { copyAction, type Copy } from '../actions/copy';
import { askScreen, runAction, type RunCommand, type SubmitPrompt } from '../actions/prompt';
import type { RunProcess } from '../actions/write';
import type { ModFs } from '../data/files';
import type { Elements, RenderElement, Surface } from '../mod-api';
import { stateRows, reporter } from './action-state';
import { actionsOrConfirmation, askConfirmation, dropConfirmation, focusReturn } from './confirm';
import { askDelete, askTrash, existingPlan, type TargetPlan } from './delete-confirm';
import { ideaSlug, isWorked } from './idea-detail';
import { notifier } from './notice';
import type { Act } from './now';
import { askGiveUp, askReopen } from './write-confirm';

/**
 * What the action buttons call: the host's closures of `$.command.run`, `$.prompt.submit` and `$.ui.copy`, the render's
 * surface, and a redraw; for Give up,
 * Reopen and Delete, the closure of `$.process.run`, the session's root, the files to read the plan again, and a read at
 * once.
 */
export interface Agent {
  run: RunCommand;
  /** `$.prompt.submit`, for the buttons that ask the agent for a read screen. */
  submit: SubmitPrompt;
  /** The surface this render draws on: the read screens' buttons exist only on the Desktop. */
  surface: Surface;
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

/** Runs the skill of the action; its state shows on the line of the button `key` it was pressed from. */
function send(c: ActionCtx, action: AgentAction, key: string): void {
  runAction(c.agent.run, action, c.x, reporter(key, c.agent.redraw));
}

function copyTo(c: ActionCtx, action: AgentAction, surface: Surface): void {
  copyAction(c.agent.copy, action, c.x, surface, notifier(c.agent.redraw));
}

/** A button with its key, which the row needs to know whether a confirmation was asked from it. */
interface Keyed {
  key: string;
  node: RenderElement;
}

function button(c: ActionCtx, key: string, label: string, onPress: (surface: Surface) => void, primary = false, focus = false): Keyed {
  const node = c.el.Button({
    key,
    label,
    ...(primary ? { variant: 'primary' as const } : {}),
    ...(focus || focusReturn() === key ? { autoFocus: true as const } : {}),
    onPress: (e) => onPress(e.surface),
  });
  return { key, node };
}

/**
 * A row of buttons, or the confirmation one of them asked for in its place; the callers return before it when there is
 * no button to show.
 */
function row(c: ActionCtx, key: string, buttons: Keyed[]): RenderElement[] {
  const shown = stateRows(
    c,
    buttons.map((b) => b.key),
  );
  if (shown.length > 0) return shown;
  const drawn = [c.el.Box({ key, flexDirection: 'row', flexWrap: 'wrap', columnGap: 1, children: buttons.map((b) => b.node) })];
  return actionsOrConfirmation(
    c,
    buttons.map((b) => b.key),
    drawn,
  );
}

/**
 * The footer of a task's detail: Run or Resume and Copy command for a task that can run, Give up where the VS Code panel
 * has it, and Reopen on the root of the owner's give-up. Give up and Reopen confirm inline first.
 */
export function taskActions(c: ActionCtx, p: PlanView, t: TaskView, focusFirst = false): RenderElement[] {
  const buttons: Keyed[] = [];
  // The plan and the ID in every key: two details open at once, of two plans, may show the same ID.
  const at = `${p.id}:${t.id}`;
  if (EXECUTABLE.has(t.group)) {
    const action: AgentAction = { plan: p.name, id: t.id };
    const run = c.x.t(t.group === 'in-progress' ? 'panel.resume' : 'panel.run');
    buttons.push(
      button(c, `run:${at}`, run, () => send(c, action, `run:${at}`), true, focusFirst),
      button(c, `copy:${at}`, c.x.t('detail.copyCommand'), (surface) => copyTo(c, action, surface)),
    );
  }
  const giveUpKey = `giveup:${at}`;
  if (GIVE_UP_GROUPS.has(t.group))
    buttons.push(
      button(c, giveUpKey, c.x.t('panel.giveUp'), () => void askGiveUp(c, p, t, giveUpKey), false, focusFirst && buttons.length === 0),
    );
  const reopenKey = `reopen:${at}`;
  if (t.group === 'abandoned' && t.ownerGiveUp)
    buttons.push(
      button(c, reopenKey, c.x.t('panel.reopen'), () => void askReopen(c, p, t, reopenKey), false, focusFirst && buttons.length === 0),
    );
  return buttons.length === 0 ? [] : row(c, `task-actions:${at}`, buttons);
}

/** A plan card's actions, apart: the card puts the primary on its third line and the secondary ones behind «⋯». */
export interface PlanActions {
  /** Run plan, or Resume run with a run open; nothing on a completed plan or one that could not be read. */
  primary: RenderElement[];
  /** The row of the secondary actions, or nothing. */
  secondary: RenderElement[];
  /** The confirmation or the action's state one of the buttons asked for, drawn in place of them all; else nothing. */
  asked: RenderElement[];
}

/** A plan with every counted task done: nothing left to run. */
function completed(p: PlanView): boolean {
  return p.total > 0 && p.done >= p.total;
}

/**
 * A plan card's actions: the primary, Run plan (Resume run, confirmed inline, with a run open), and the secondary ones,
 * Copy run command, on the Desktop View graph and View run summary and, last, Delete plan (always confirmed inline). A
 * plan that could not be read only deletes, as in the VS Code card's menu. A confirmation or a state asked from any of
 * them takes the place of them all.
 */
export function planActions(c: ActionCtx, p: PlanView): PlanActions {
  const deleteKey = `delete-plan:${p.id}`;
  const deleteButton = button(c, deleteKey, c.x.t('panel.menuDelete'), () => void askDelete(c, p, deleteKey));
  if (p.error !== undefined) return apart(c, p, [], [deleteButton]);
  const action: AgentAction = { run: p.name };
  const key = `run-plan:${p.id}`;
  const run = () => {
    if (!p.runOpen) {
      send(c, action, key);
      return;
    }
    askConfirmation(
      {
        key,
        text: c.x.t('notice.runOpenResume', p.log ?? ''),
        detail: c.x.t('notice.runOpenDispute'),
        confirm: c.x.t('option.run'),
        origin: key,
        onConfirm: () => send(c, action, key),
      },
      c.agent.redraw,
    );
  };
  const primary = completed(p) ? [] : [button(c, key, c.x.t(p.runOpen ? 'plans.resumeRun' : 'panel.runPlan'), run, true)];
  return apart(c, p, primary, [
    button(c, `copy-plan:${p.id}`, c.x.t('panel.menuCopy'), (surface) => copyTo(c, action, surface)),
    ...screenButtons(c, p),
    deleteButton,
  ]);
}

/** The primary and the secondary row as they are, or what one of them asked for in place of both. */
function apart(c: ActionCtx, p: PlanView, primary: Keyed[], secondary: Keyed[]): PlanActions {
  const keys = [...primary, ...secondary].map((b) => b.key);
  const state = stateRows(c, keys);
  const asked = state.length > 0 ? state : actionsOrConfirmation(c, keys, []);
  if (asked.length > 0) return { primary: [], secondary: [], asked };
  const row = c.el.Box({
    key: `plan-actions:${p.id}`,
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 1,
    children: secondary.map((b) => b.node),
  });
  return { primary: primary.map((b) => b.node), secondary: [row], asked: [] };
}

/**
 * View graph and, for a plan with a run log, View run summary: they ask the agent for the read screen of the plugin's
 * MCP server, which shows in the conversation. Only where the screens draw, the Desktop; elsewhere, none.
 */
function screenButtons(c: ActionCtx, p: PlanView): Keyed[] {
  if (c.agent.surface !== 'desktop') return [];
  const ask = (screen: Screen, key: string) => askScreen(c.agent.submit, screen, p.name, c.x, reporter(key, c.agent.redraw));
  const graph = button(c, `screen-graph:${p.id}`, c.x.t('mod.screenGraph'), () => ask('graph', `screen-graph:${p.id}`));
  if (p.log === undefined) return [graph];
  return [
    graph,
    button(c, `screen-run-summary:${p.id}`, c.x.t('mod.screenRunSummary'), () => ask('run-summary', `screen-run-summary:${p.id}`)),
  ];
}

/** The questions notice of Create tasks: the count, or that it is not known. */
function questionsNotice(x: Strings, i: IdeaView): string {
  return i.questions === null ? x.t('notice.ideaQuestionsUnknown', i.title) : x.t('notice.ideaQuestions', i.title, i.questions);
}

/**
 * Create tasks of an idea whose file already produced a plan: the VS Code choice between opening that plan (its card, on
 * Plans) and deleting it to map again, with the delete warning and the open questions, if any. The map command goes only
 * after the plan left, on the script's exit 0.
 */
function deleteAndMap(c: ActionCtx, i: IdeaView, path: string, existing: TargetPlan, origin: string, act: Act): Promise<void> {
  const openKey = `open-existing:${i.id}`;
  return askTrash(c, existing, origin, {
    key: `delete-and-map:${i.id}`,
    action: 'map',
    confirm: c.x.t('option.delete-and-map'),
    rows: (el) => (i.questions === 0 ? [] : [el.Text({ key: 'confirm-questions', wrap: 'wrap', children: questionsNotice(c.x, i) })]),
    buttons: (el) => [
      el.Button({
        key: openKey,
        label: c.x.t('option.open-existing'),
        onPress: () => {
          dropConfirmation();
          act((st) => goToIdeaPlan({ ...st, detail: undefined }, `agent_plans/${existing.name}`).state);
        },
      }),
    ],
    after: () => send(c, { map: path }, origin),
  });
}

/**
 * The footer of an idea's detail: Refine and Create tasks while it is worked on, the main one first (Create tasks for a
 * ready idea); a detail just opened has the focus on that first one. Create tasks first looks for a plan the idea already produced (then it offers to open or delete it); with
 * none, open questions, or an unknown count, confirm inline first.
 */
export function ideaActions(c: ActionCtx, i: IdeaView, act: Act, focusFirst = false): RenderElement[] {
  if (!isWorked(i)) return [];
  const path = `agent_plans/_ideas/${ideaSlug(i.id)}.md`;
  const ready = i.status === 'ready';
  const mapKey = `map:${i.id}`;
  const map = async () => {
    notifier(c.agent.redraw)(undefined);
    const existing = await existingPlan(c, path);
    if (existing) return deleteAndMap(c, i, path, existing, mapKey, act);
    if (i.questions === 0) {
      send(c, { map: path }, mapKey);
      return;
    }
    askConfirmation(
      {
        key: mapKey,
        text: questionsNotice(c.x, i),
        detail: c.x.t('notice.ideaRefine'),
        confirm: c.x.t('option.map-anyway'),
        origin: mapKey,
        onConfirm: () => send(c, { map: path }, mapKey),
      },
      c.agent.redraw,
    );
  };
  const refineButton = button(
    c,
    `refine:${i.id}`,
    c.x.t('ideas.refine'),
    () => send(c, { refine: path }, `refine:${i.id}`),
    !ready,
    focusFirst && !ready,
  );
  const mapButton = button(c, mapKey, c.x.t('ideas.createTasks'), () => void map(), ready, focusFirst && ready);
  return row(c, 'idea-actions', ready ? [mapButton, refineButton] : [refineButton, mapButton]);
}

/** New idea, at the top of the Ideas tab. */
export function newIdeaButton(c: ActionCtx): RenderElement {
  const [shown] = stateRows(c, ['new-idea']);
  return shown ?? button(c, 'new-idea', c.x.t('ideas.new'), () => send(c, { idea: true }, 'new-idea')).node;
}
