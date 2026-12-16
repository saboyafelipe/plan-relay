// The screen of `show_human_task`: the full goal, steps and checklist of a `human` task, drawn in the pane's look. A head
// (the owner's glyph, the ID, the title, where the task is and since when it waits, and the checklist's progress), then a
// card each for the goal, the steps (a numbered list) and «Done when». Each line is inline Markdown. The checklist's boxes
// are only the person's draft on this screen: the server is read-only, and the agent records the items when it marks the
// task done. The actions: «Mark as done…» puts in the message box the same answer the agent's pane sends, where the host
// has `message`; «Copy command» copies the command, and is the primary where the host has no `message`.
import { screenMarkDonePrompt } from '../../../../core/panel/src/prompts.ts';
import type barEn from './i18n/en.json';
import { appendInlineMarkdown } from './inline-markdown.ts';
import { createPromptButton, type SendPrompt } from './prompt-buttons.ts';

type HumanStrings = typeof barEn;

/** The owner's glyph, the one the pane draws for a task waiting on the owner. */
const OWNER_GLYPH = '◆';

export interface HumanTaskCheckData {
  index: number;
  text: string;
  checked: boolean;
  indented: boolean;
}

/** The data `show_human_task` sends (`server/human-task.ts`). */
export interface HumanTaskViewData {
  kind: 'human-task';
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
  checklist: HumanTaskCheckData[];
  checkedCount: number;
  totalCount: number;
  readyToClose: boolean;
  cut: { items: number; omittedSteps: number; omittedChecks: number };
  doneCommand: string;
}

/** The human task data in a tool result, or undefined. */
export function asHumanTaskPayload(raw: unknown): HumanTaskViewData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const data = raw as Partial<HumanTaskViewData>;
  if (data.kind !== 'human-task' || !data.task || !Array.isArray(data.steps) || !Array.isArray(data.checklist)) return undefined;
  return data as HumanTaskViewData;
}

export interface HumanTaskViewOptions {
  root: HTMLElement;
  getStrings: (locale?: string) => HumanStrings;
  /** True when the host advertised `message` and the host entry brings no prompt buttons of its own. */
  canSendMessage: () => boolean;
  sendMessage: SendPrompt;
  onCopyCommand: (command: string) => Promise<void>;
  onOpenFile?: (planDir: string, file: string) => Promise<void>;
}

export interface HumanTaskController {
  setData(data: HumanTaskViewData): void;
  setLoading(text: string): void;
  setError(text: string): void;
}

function fill(text: string, ...args: Array<string | number>): string {
  return args.reduce<string>((acc, arg, i) => acc.split(`{${i}}`).join(String(arg)), text);
}

export function createHumanTaskView(options: HumanTaskViewOptions): HumanTaskController {
  const { root } = options;
  const doc = root.ownerDocument;
  let data: HumanTaskViewData | undefined;
  /** The person's draft of the checklist, by item index; forgotten when new data arrives. */
  let draft = new Map<number, boolean>();
  let notice: string | undefined;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const md = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string): HTMLElementTagNameMap[K] => {
    const node = el(tag, className);
    appendInlineMarkdown(doc, node, text);
    return node;
  };
  const isChecked = (c: HumanTaskCheckData): boolean => draft.get(c.index) ?? c.checked;

  function card(part: string, ...children: HTMLElement[]): HTMLElement {
    const box = el('section', 'pl-card pl-human-card');
    box.dataset.part = part;
    box.append(...children);
    return box;
  }

  function head(d: HumanTaskViewData, x: HumanStrings, checked: number): HTMLElement {
    const row = el('header', 'pl-human-head');
    row.dataset.part = 'head';
    const text = el('div', 'pl-head-text pl-human-head-text');
    const line = el('div', 'pl-human-line');
    line.append(
      el('span', 'pl-glyph pl-state-owner', OWNER_GLYPH),
      el('span', 'pl-id pl-dim', d.task.id),
      el('span', 'pl-title', d.task.title),
    );
    const where = [
      d.planName,
      d.phase.title,
      x['human.kind'],
      ...(d.task.started ? [fill(x['human.since'], d.task.started.slice(0, 10))] : []),
    ];
    text.append(line, el('span', 'pl-caption pl-dim', where.join(' · ')));
    row.appendChild(text);
    if (d.totalCount > 0) {
      const badge = el('span', 'pl-badge pl-human-badge', fill(x['human.progress'], checked, d.totalCount));
      badge.dataset.part = 'badge';
      row.appendChild(badge);
    }
    return row;
  }

  function steps(d: HumanTaskViewData, x: HumanStrings): HTMLElement {
    const total = d.steps.length + d.cut.omittedSteps;
    const caption = el('span', 'pl-caption pl-dim', fill(x['human.steps'], total));
    if (d.steps.length === 0) return card('steps', caption, el('p', 'pl-dim', x['human.noSteps']));
    const list = el('ol', 'pl-md pl-human-steps');
    for (const step of d.steps) list.appendChild(stepItem(step));
    return card('steps', caption, list);
  }

  /** A step: its first line as inline Markdown, then each fenced block of the rest as a `pre > code`, text only. */
  function stepItem(step: string): HTMLElement {
    const lines = step.split('\n');
    const item = md('li', '', lines[0] ?? '');
    let i = 1;
    while (i < lines.length) {
      if (!lines[i]!.startsWith('```')) {
        i++;
        continue;
      }
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.startsWith('```')) body.push(lines[i++]!);
      i++;
      const pre = el('pre', 'pl-human-code');
      pre.appendChild(el('code', undefined, body.join('\n')));
      item.appendChild(pre);
    }
    return item;
  }

  function doneWhen(d: HumanTaskViewData, x: HumanStrings, checked: number): HTMLElement {
    const top = el('div', 'pl-human-row');
    const count = el('span', 'pl-caption pl-dim pl-human-count', fill(x['human.progress'], checked, d.totalCount));
    count.dataset.part = 'count';
    top.append(el('span', 'pl-caption pl-dim', x['human.doneWhen']), count);
    const list = el('div', 'pl-human-checks');
    for (const c of d.checklist) {
      const on = isChecked(c);
      const item = el('button', `pl-human-check${on ? ' pl-human-checked' : ''}${c.indented ? ' pl-human-indented' : ''}`);
      item.type = 'button';
      item.setAttribute('role', 'checkbox');
      item.setAttribute('aria-checked', String(on));
      item.append(el('span', 'pl-human-box', on ? '☑' : '☐'), md('span', 'pl-md', c.text));
      item.addEventListener('click', () => {
        draft.set(c.index, !on);
        render();
      });
      list.appendChild(item);
    }
    const note = el('span', 'pl-caption pl-dim', x['human.draftNote']);
    note.dataset.part = 'draft-note';
    return card('done-when', top, list, note);
  }

  function actions(d: HumanTaskViewData, x: HumanStrings): HTMLElement {
    const row = el('div', 'ag-inline-actions pl-human-actions');
    const canMessage = options.canSendMessage();
    const openFile = options.onOpenFile;
    if (openFile) {
      const open = el('button', 'ag-btn ag-btn-sm', x['human.openFile']);
      open.type = 'button';
      open.dataset.agAction = 'open-task-file';
      open.addEventListener('click', () => void openFile(d.plan, d.task.file));
      row.appendChild(open);
    }
    const copy = el('button', canMessage ? 'ag-btn ag-btn-sm' : 'ag-btn ag-btn-sm ag-btn-pri', x['human.copyCommand']);
    copy.type = 'button';
    copy.dataset.agAction = 'copy-done-command';
    copy.addEventListener('click', () => {
      options.onCopyCommand(d.doneCommand).then(
        () => say(fill(x['human.copied'], d.doneCommand)),
        () => say(fill(x['human.copyFailed'], d.doneCommand)),
      );
    });
    row.appendChild(copy);
    if (canMessage) {
      row.appendChild(
        createPromptButton({
          doc,
          action: 'prompt-mark-done',
          label: x['human.markDone'],
          text: screenMarkDonePrompt(d.planName, d.task.id, d.language),
          strings: x,
          send: options.sendMessage,
          className: 'ag-btn ag-btn-sm ag-btn-pri',
          taskId: d.task.id,
          onDone: (result) => say('notice' in result ? result.notice : result.error),
        }),
      );
    }
    return row;
  }

  function say(text: string): void {
    notice = text;
    render();
  }

  function render(): void {
    if (!data) return;
    const d = data;
    const x = options.getStrings(d.locale || d.language);
    const checked = d.checklist.filter(isChecked).length + Math.max(0, d.checkedCount - d.checklist.filter((c) => c.checked).length);
    const screen = el('div', 'ag-inline-card pl-screen pl-human');
    screen.appendChild(head(d, x, checked));
    if (d.goal) screen.appendChild(card('goal', el('span', 'pl-caption pl-dim', x['human.goal']), md('div', 'pl-md', d.goal)));
    screen.appendChild(steps(d, x));
    if (d.checklist.length > 0) screen.appendChild(doneWhen(d, x, checked));
    if (d.cut.items + d.cut.omittedSteps + d.cut.omittedChecks > 0) {
      const cut = el('p', 'pl-caption pl-dim', fill(x['human.cutNotice'], `${d.planRelativePath}/${d.task.file}`));
      cut.dataset.part = 'cut';
      screen.appendChild(cut);
    }
    screen.appendChild(actions(d, x));
    if (notice) {
      const line = el('p', 'ag-inline-muted ag-prompt-notice', notice);
      line.setAttribute('role', 'status');
      screen.appendChild(line);
    }
    root.replaceChildren(screen);
  }

  function message(className: string, text: string): void {
    data = undefined;
    root.replaceChildren(el('p', className, text));
  }

  return {
    setData(next) {
      data = next;
      draft = new Map();
      notice = undefined;
      render();
    },
    setLoading: (text) => message('ag-inline-empty', text),
    setError: (text) => message('ag-inline-error', text),
  };
}
