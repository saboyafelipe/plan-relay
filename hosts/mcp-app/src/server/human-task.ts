// Server side of `show_human_task`: the goal, the steps and the checklist of one `human` task, read as the owner inbox
// reads them (`parseHumanDetails`), for the screen that shows them whole. Pure: the caller reads the plan and the file.
// The screen's data rides in the result `_meta`, out of the model's tool-result limit, but a task file can be of any
// size, so each text has a cap and the steps a total budget: past it, the rest is left out and counted, never refused.
import { relative } from 'node:path';
import { inboxAnswerPrompt } from '../../../../core/panel/src/prompts.ts';
import { parseHumanDetails, type PlanStatus } from '../../../../core/reader/src/index.ts';

/** The caps of the screen's data: one text (a goal, a step, a checklist item) and the sum of the steps and items. */
export const HUMAN_TASK_LIMITS = { itemChars: 2_000, totalChars: 40_000 } as const;

export interface HumanTaskCheck {
  index: number;
  text: string;
  checked: boolean;
  indented: boolean;
}

export interface HumanTaskPayload {
  [key: string]: unknown;
  kind: 'human-task';
  /** The plan folder, absolute. */
  plan: string;
  planName: string;
  planRelativePath: string;
  language: string;
  locale: string;
  phase: { dir: string; title: string };
  task: { id: string; title: string; file: string; status: string; group: string; started: string | null };
  waitingOnOwner: string | null;
  goal: string | null;
  steps: string[];
  checklist: HumanTaskCheck[];
  checkedCount: number;
  totalCount: number;
  readyToClose: boolean;
  /** What the caps took: texts cut short, and steps or items left out past the budget. */
  cut: { items: number; omittedSteps: number; omittedChecks: number };
  /** The command the agent's pane sends to mark the task done. */
  doneCommand: string;
}

export interface BuildHumanTaskOptions {
  status: PlanStatus;
  planDir: string;
  workspaceDir: string;
  id: string;
  /** The task file's text. */
  text: string;
  locale: string;
}

function relativePlanPath(workspaceDir: string, planDir: string): string {
  const rel = relative(workspaceDir, planDir).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') ? rel : planDir.replace(/\\/g, '/');
}

/** Why the task cannot be shown. */
export interface HumanTaskRefusal {
  error: string;
}

/** True when `buildHumanTaskPayload` refused: the payload's index signature keeps `'error' in` from narrowing. */
export function isHumanTaskRefusal(result: HumanTaskPayload | HumanTaskRefusal): result is HumanTaskRefusal {
  return (result as Partial<HumanTaskPayload>).kind !== 'human-task';
}

/** Builds the screen's data, or says why the task cannot be shown. */
export function buildHumanTaskPayload(options: BuildHumanTaskOptions): HumanTaskPayload | HumanTaskRefusal {
  const { status, planDir, workspaceDir, locale } = options;
  const id = options.id.trim();
  const task = status.tasks.find((t) => t.id === id);
  if (!task) return { error: `Task ${id} not found in the plan ${status.name}.` };
  if (task.type !== 'human') return { error: `Task ${id} is not a human task (type ${task.type}).` };

  const details = parseHumanDetails(options.text);
  const cut = { items: 0, omittedSteps: 0, omittedChecks: 0 };
  let budget: number = HUMAN_TASK_LIMITS.totalChars;
  const capped = (text: string): string => {
    if (text.length <= HUMAN_TASK_LIMITS.itemChars) return text;
    cut.items += 1;
    return `${text.slice(0, HUMAN_TASK_LIMITS.itemChars)}…`;
  };
  const goal = details.goal === null ? null : capped(details.goal);

  const steps: string[] = [];
  for (const step of details.steps) {
    const text = capped(step);
    if (text.length > budget) {
      cut.omittedSteps = details.steps.length - steps.length;
      break;
    }
    budget -= text.length;
    steps.push(text);
  }
  const checklist: HumanTaskCheck[] = [];
  for (const item of details.checklist) {
    const text = capped(item.text);
    if (text.length > budget) {
      cut.omittedChecks = details.checklist.length - checklist.length;
      break;
    }
    budget -= text.length;
    checklist.push({ index: item.index, text, checked: item.checked, indented: item.indented });
  }

  const slash = task.file.indexOf('/');
  const phaseDir = slash < 0 ? '' : task.file.slice(0, slash);
  return {
    kind: 'human-task',
    plan: planDir,
    planName: status.name,
    planRelativePath: relativePlanPath(workspaceDir, planDir),
    language: status.language,
    locale,
    phase: { dir: phaseDir, title: status.phases.find((p) => p.dir === phaseDir)?.title ?? phaseDir },
    task: { id: task.id, title: task.title, file: task.file, status: task.status, group: task.group, started: task.started },
    waitingOnOwner: details.waitingOnOwner,
    goal,
    steps,
    checklist,
    checkedCount: details.checkedCount,
    totalCount: details.totalCount,
    readyToClose: details.readyToClose,
    cut,
    doneCommand: inboxAnswerPrompt(status.name, task.id, { done: true }, locale),
  };
}

/** What the model reads in place of the screen: the task, how many steps, and the checklist's count. */
export function formatHumanTaskText(payload: HumanTaskPayload): string {
  const { planName, task, totalCount, checkedCount } = payload;
  const steps = payload.steps.length + payload.cut.omittedSteps;
  return `${planName} · ${task.id} ${task.title} — human task, ${steps} step(s), ${checkedCount}/${totalCount} checked. The screen shows the steps and the checklist.`;
}
