// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screenMarkDonePrompt } from '../../../../core/panel/src/prompts.ts';
import barEn from './i18n/en.json';
import barPt from './i18n/pt-BR.json';
import { asHumanTaskPayload, createHumanTaskView, type HumanTaskViewData } from './human-task.ts';

function sample(overrides: Partial<HumanTaskViewData> = {}): HumanTaskViewData {
  return {
    kind: 'human-task',
    plan: '/home/dev/project/agent_plans/recipes',
    planName: 'recipes',
    planRelativePath: 'agent_plans/recipes',
    language: 'en',
    locale: 'en',
    phase: { dir: 'phase-0-base', title: 'Phase 0 — Base' },
    task: {
      id: 'F0-04',
      title: 'Check the site on a real phone',
      file: 'phase-0-base/F0-04-phone.md',
      status: 'in-progress',
      group: 'in-progress',
      started: '2026-12-07T10:00Z',
    },
    waitingOnOwner: null,
    goal: 'Open the site on a **real** phone.',
    steps: ['**Android:** open `https://recipes.example.com`.', 'Write what failed.'],
    checklist: [
      { index: 0, text: 'Loads in under 2 s.', checked: true, indented: false },
      { index: 1, text: 'Photos fit.', checked: false, indented: false },
      { index: 2, text: '`## Log` filled in.', checked: false, indented: false },
    ],
    checkedCount: 1,
    totalCount: 3,
    readyToClose: false,
    cut: { items: 0, omittedSteps: 0, omittedChecks: 0 },
    doneCommand: '/plan-relay:plan recipes F0-04 done',
    ...overrides,
  };
}

interface Setup {
  root: HTMLElement;
  send: ReturnType<typeof vi.fn>;
  copy: ReturnType<typeof vi.fn>;
}

function setup(canMessage: boolean, data = sample(), strings = barEn): Setup {
  document.body.innerHTML = '';
  document.documentElement.dataset.look = 'pane';
  const root = document.createElement('main');
  document.body.appendChild(root);
  const send = vi.fn(() => Promise.resolve({}));
  const copy = vi.fn(() => Promise.resolve());
  const view = createHumanTaskView({
    root,
    getStrings: () => strings,
    canSendMessage: () => canMessage,
    sendMessage: send,
    onCopyCommand: copy,
  });
  view.setData(data);
  return { root, send, copy };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('asHumanTaskPayload', () => {
  it('takes only the human task data', () => {
    expect(asHumanTaskPayload(sample())).toBeDefined();
    expect(asHumanTaskPayload({ kind: 'plan-graph' })).toBeUndefined();
    expect(asHumanTaskPayload(undefined)).toBeUndefined();
  });
});

describe('createHumanTaskView', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('draws the head as the mockup: the glyph, the ID, the title, where the task is and the progress badge', () => {
    const { root } = setup(true);
    const head = root.querySelector('[data-part="head"]')!;
    expect(head.querySelector('.pl-glyph')!.textContent).toBe('◆');
    expect(head.querySelector('.pl-id')!.textContent).toBe('F0-04');
    expect(head.querySelector('.pl-title')!.textContent).toBe('Check the site on a real phone');
    expect(head.querySelector('.pl-caption')!.textContent).toBe('recipes · Phase 0 — Base · human · waiting on you since 2026-12-07');
    expect(head.querySelector('[data-part="badge"]')!.textContent).toBe('1 / 3');
  });

  it('renders the goal and the steps as Markdown, the steps in a numbered list', () => {
    const { root } = setup(true);
    expect(root.querySelector('[data-part="goal"] strong')!.textContent).toBe('real');
    const steps = root.querySelector('[data-part="steps"]')!;
    expect(steps.querySelector('.pl-caption')!.textContent).toBe('Steps · 2');
    const items = steps.querySelectorAll('ol > li');
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector('strong')!.textContent).toBe('Android:');
    expect(items[0]!.querySelector('code')!.textContent).toBe('https://recipes.example.com');
  });

  it('draws the fenced block of a step as a code block under its item, with the text as it is', () => {
    const steps = ['Point the CNAME.', 'Check it with:\n```sh\ndig +short www.example.test CNAME\n  <b>x</b>\n```', 'Wait.'];
    const { root } = setup(true, sample({ steps }));
    const items = root.querySelectorAll('[data-part="steps"] ol > li');
    expect(items).toHaveLength(3);
    expect(items[1]!.firstChild!.textContent).toBe('Check it with:');
    const block = items[1]!.querySelector('pre > code')!;
    expect(block.textContent).toBe('dig +short www.example.test CNAME\n  <b>x</b>');
    expect(items[1]!.querySelector('b')).toBeNull();
    expect(items[0]!.querySelector('pre')).toBeNull();
  });

  it('a block that a cap left open still draws as a code block', () => {
    const { root } = setup(true, sample({ steps: ['Run:\n```\nmake all'] }));
    expect(root.querySelector('[data-part="steps"] li pre > code')!.textContent).toBe('make all');
  });

  it('draws the checklist with a box character, and a press only changes the local draft and the counts', () => {
    const { root, send, copy } = setup(true);
    const checks = root.querySelectorAll<HTMLButtonElement>('[data-part="done-when"] [role="checkbox"]');
    expect(checks).toHaveLength(3);
    expect(checks[0]!.getAttribute('aria-checked')).toBe('true');
    expect(checks[0]!.textContent).toContain('☑');
    expect(checks[1]!.textContent).toContain('☐');
    expect(root.querySelector('[data-part="done-when"] code')!.textContent).toBe('## Log');
    checks[1]!.click();
    const again = root.querySelectorAll<HTMLButtonElement>('[data-part="done-when"] [role="checkbox"]');
    expect(again[1]!.getAttribute('aria-checked')).toBe('true');
    expect(root.querySelector('[data-part="badge"]')!.textContent).toBe('2 / 3');
    expect(root.querySelector('[data-part="count"]')!.textContent).toBe('2 / 3');
    expect(root.querySelector('[data-part="draft-note"]')!.textContent).toBe(barEn['human.draftNote']);
    expect(send).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
  });

  it('puts the same answer the pane sends in the message box with «Mark as done…» when the host has message', async () => {
    const { root, send } = setup(true);
    const done = root.querySelector<HTMLButtonElement>('[data-ag-action="prompt-mark-done"]')!;
    expect(done.textContent).toBe('Mark as done…');
    expect(done.className).toContain('ag-btn-pri');
    done.click();
    await flush();
    expect(send).toHaveBeenCalledWith({ role: 'user', content: [{ type: 'text', text: screenMarkDonePrompt('recipes', 'F0-04', 'en') }] });
    expect(root.querySelector('.ag-prompt-notice')!.textContent).toContain('message box');
  });

  it('copies the command instead when the host has no message, and says what it copied', async () => {
    const { root, copy } = setup(false);
    expect(root.querySelector('[data-ag-action="prompt-mark-done"]')).toBeNull();
    const button = root.querySelector<HTMLButtonElement>('[data-ag-action="copy-done-command"]')!;
    expect(button.textContent).toBe('Copy command');
    expect(button.className).toContain('ag-btn-pri');
    button.click();
    await flush();
    expect(copy).toHaveBeenCalledWith('/plan-relay:plan recipes F0-04 done');
    expect(root.querySelector('.ag-prompt-notice')!.textContent).toBe('Copied: /plan-relay:plan recipes F0-04 done');
  });

  it('says what was cut, and points at the task file', () => {
    const { root } = setup(true, sample({ cut: { items: 1, omittedSteps: 3, omittedChecks: 0 } }));
    expect(root.querySelector('[data-part="cut"]')!.textContent).toBe(
      'Part of the task was too long for this screen; the whole text is in agent_plans/recipes/phase-0-base/F0-04-phone.md.',
    );
    expect(root.querySelector('[data-part="steps"] .pl-caption')!.textContent).toBe('Steps · 5');
  });

  it('speaks the plan language and leaves out the date of a task not started', () => {
    const data = sample({ task: { ...sample().task, status: 'ready', group: 'owner', started: null }, language: 'pt-BR', locale: 'pt-BR' });
    const { root } = setup(true, data, barPt);
    expect(root.querySelector('[data-part="head"] .pl-caption')!.textContent).toBe('recipes · Phase 0 — Base · human');
    expect(root.querySelector('[data-part="done-when"] .pl-caption')!.textContent).toBe('Pronto quando');
    expect(root.querySelector('[data-ag-action="prompt-mark-done"]')!.textContent).toBe('Dar por feita…');
  });
});
