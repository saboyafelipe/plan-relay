// The preview's cycle over the example plan of fixtures/: tree, HTML, a gesture, a new state, new HTML. And what a
// gesture never does: write to the disk or run a process; the calls only wait in the record.
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fakeClock } from '../../src/testing/clock';
import type { TreeNode } from './render';
import { folderFs } from './server/server';
import { OUTCOMES, PreviewSession, type View } from './session';

const ROOT = realpathSync('fixtures/demo-project');
const DESKTOP: View = { surface: 'desktop', columns: 73, theme: 'dark' };

/** Every file of the fixture with its text and modification time: what a write would change. */
function snapshot(folder: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const info = statSync(path);
    if (info.isDirectory()) Object.assign(out, snapshot(path));
    else out[path] = `${info.mtimeMs} ${readFileSync(path, 'utf8')}`;
  }
  return out;
}

function nodes(tree: TreeNode): TreeNode[] {
  return [tree, ...tree.children.flatMap((c) => (typeof c === 'string' ? [] : nodes(c)))];
}

function keyed(tree: TreeNode, type: string, prefix: string): string {
  const found = nodes(tree).find((n) => n.type === type && typeof n.props.key === 'string' && n.props.key.startsWith(prefix));
  if (!found) throw new Error(`no ${type} keyed ${prefix}…`);
  return found.props.key as string;
}

const tick = () => new Promise((done) => setTimeout(done, 5));

/** A session over the fixture, after its first read; the clock is still, so only the presses read again. */
async function opened(): Promise<PreviewSession> {
  const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock });
  session.tree(DESKTOP);
  while (session.version === 0) await tick();
  return session;
}

/** Waits for what a press started (a read of the plan, a write's check) to show; fails after two seconds. */
async function until(shown: () => boolean): Promise<void> {
  for (let i = 0; i < 400 && !shown(); i++) await tick();
  expect(shown()).toBe(true);
}

async function openCard(session: PreviewSession): Promise<string> {
  session.dispatch({ kind: 'press', key: 'tab-plans' });
  const card = keyed(session.tree(DESKTOP), 'Button', 'card:');
  session.dispatch({ kind: 'press', key: card });
  return card.slice('card:'.length);
}

describe('the preview session', () => {
  it('draws the tabs, and a press on Plans draws the card of the example plan', async () => {
    const session = await opened();
    // The panel opens on Plans; Now comes first here, so the press below is what draws the card.
    expect(session.dispatch({ kind: 'press', key: 'tab-now' })).toBe(true);
    const first = session.html(DESKTOP);
    for (const tab of ['now', 'plans', 'ideas']) expect(first).toContain(`data-key="tab-${tab}"`);
    expect(first).not.toContain('data-key="plan:');

    expect(session.dispatch({ kind: 'press', key: 'tab-plans' })).toBe(true);
    const plans = session.html(DESKTOP);
    expect(plans).toMatch(/data-key="plan:[^"]*site-de-receitas"/);
    expect(plans).toContain('site-de-receitas');
  });

  it('draws the terminal with its own elements, without Svg', async () => {
    const session = await opened();
    const tree = session.tree({ surface: 'terminal', columns: 112, theme: 'light' });
    expect(nodes(tree).some((n) => n.type === 'Svg')).toBe(false);
    expect(session.html({ surface: 'terminal', columns: 112, theme: 'light' })).toContain('pr-terminal pr-light');
  });

  it('records a command, a prompt and a copy instead of making them, and draws the answer the page gives', async () => {
    const session = await opened();
    const plan = await openCard(session);
    session.tree(DESKTOP);
    // The secondary actions are behind the card's «⋯».
    expect(session.dispatch({ kind: 'press', key: `menu:${plan}` })).toBe(true);
    session.tree(DESKTOP);

    // The row of the card's buttons is the state of the action pressed from it, until dismissed.
    const dismiss = () => {
      expect(session.dispatch({ kind: 'press', key: 'action-state-dismiss' })).toBe(true);
      session.tree(DESKTOP);
    };
    expect(session.dispatch({ kind: 'press', key: `run-plan:${plan}` })).toBe(true);
    session.tree(DESKTOP);
    const before = session.version;
    expect(session.dispatch({ kind: 'answer', call: 1, outcome: 'fail' })).toBe(true);
    await tick();
    expect(session.version).toBeGreaterThan(before);
    expect(session.html(DESKTOP)).toContain('refused in the preview');
    dismiss();
    expect(session.dispatch({ kind: 'press', key: `screen-graph:${plan}` })).toBe(true);
    session.tree(DESKTOP);
    expect(session.dispatch({ kind: 'answer', call: 2, outcome: 'fail' })).toBe(true);
    await tick();
    expect(session.html(DESKTOP)).toContain('dropped in the preview');
    dismiss();
    expect(session.dispatch({ kind: 'press', key: `copy-plan:${plan}` })).toBe(true);
    await tick();
    const [run, screen, copy] = session.calls;
    expect(run).toMatchObject({ id: 1, kind: 'command.run' });
    expect(run?.text).toMatch(/^\/plan-relay:run /);
    expect(screen).toMatchObject({ id: 2, kind: 'prompt.submit' });
    expect(copy).toMatchObject({ id: 3, kind: 'ui.copy', answer: 'copied' });
    expect(session.calls.map((c) => c.answer)).toEqual([OUTCOMES['command.run'].fail, OUTCOMES['prompt.submit'].fail, 'copied']);

    // An answered call, a copy and an unknown id take no answer.
    expect(session.dispatch({ kind: 'answer', call: 1, outcome: 'ok' })).toBe(false);
    expect(session.dispatch({ kind: 'answer', call: 3, outcome: 'ok' })).toBe(false);
    expect(session.dispatch({ kind: 'answer', call: 99, outcome: 'ok' })).toBe(false);

    session.tree(DESKTOP);
    session.dispatch({ kind: 'press', key: `run-plan:${plan}` });
    session.tree(DESKTOP);
    expect(session.dispatch({ kind: 'answer', call: 4, outcome: 'ok' })).toBe(true);
    await tick();
    expect(session.html(DESKTOP)).toContain('Sent');
    dismiss();
    session.dispatch({ kind: 'press', key: `screen-graph:${plan}` });
    expect(session.dispatch({ kind: 'answer', call: 5, outcome: 'ok' })).toBe(true);
    await tick();
    expect(session.calls.slice(3).map((c) => c.answer)).toEqual(['ran', 'taken']);
  });

  it('no gesture writes to the disk or runs a process: a give-up only waits in the record', async () => {
    const files = snapshot(ROOT);
    const session = await opened();
    const plan = await openCard(session);

    // Give up F1-01: the detail, the confirmation, a reason typed, and Confirm.
    session.tree(DESKTOP);
    session.dispatch({ kind: 'press', key: `phase:${plan}:phase-1-busca` });
    session.tree(DESKTOP);
    session.dispatch({ kind: 'press', key: `task:${plan}:F1-01` });
    session.tree(DESKTOP);
    session.dispatch({ kind: 'press', key: `giveup:${plan}:F1-01` });
    const hasReason = () => session.html(DESKTOP).includes('data-key="giveup-reason:F1-01"');
    await until(hasReason);
    const tree = session.tree(DESKTOP);
    expect(session.dispatch({ kind: 'input', key: 'giveup-reason:F1-01', value: 'The search moved to another plan' })).toBe(true);
    expect(session.dispatch({ kind: 'press', key: keyed(tree, 'Button', 'confirm-ok:') })).toBe(true);
    const writes = () => session.calls.filter((c) => c.kind === 'process.run');
    await until(() => writes().length === 1);
    const [giveUp] = writes();
    expect(giveUp?.text).toBe(
      `sh ${ROOT}/agent_plans/site-de-receitas/task.sh giveup F1-01 --reason The search moved to another plan --yes`,
    );
    expect(giveUp?.answer).toBeUndefined();

    // The script's answer is the page's: a refusal stays in the block, exit 0 closes it.
    session.dispatch({ kind: 'answer', call: giveUp?.id ?? 0, outcome: 'fail' });
    await until(() => session.html(DESKTOP).includes('not run in the preview: exit 1'));
    session.dispatch({ kind: 'press', key: keyed(session.tree(DESKTOP), 'Button', 'confirm-ok:') });
    await until(() => writes().length === 2);
    const again = writes()[1];
    session.dispatch({ kind: 'answer', call: again?.id ?? 0, outcome: 'ok' });
    await until(() => !hasReason());
    expect(again?.answer).toBe('exit 0');

    expect(snapshot(ROOT)).toEqual(files);
  });

  it('takes a choice, an Enter and a key that is a Button’s hotkey', async () => {
    const session = await opened();
    session.dispatch({ kind: 'press', key: 'tab-plans' });
    session.tree(DESKTOP);
    session.dispatch({ kind: 'press', key: 'advanced' });
    const tree = session.tree(DESKTOP);
    const select = nodes(tree).find((n) => n.type === 'Select');
    const options = select?.props.options as { value: string }[];
    expect(session.dispatch({ kind: 'select', key: select?.props.key as string, value: options.at(-1)?.value ?? '' })).toBe(true);
    expect(session.dispatch({ kind: 'submit', key: 'search', value: 'busca' })).toBe(true);
    expect(session.dispatch({ kind: 'input', key: 'search', value: 'busca' })).toBe(true);

    // No Button of the pane has a hotkey yet: one is given to the Ideas tab, as the shell will.
    const drawn = session.tree(DESKTOP);
    const ideas = nodes(drawn).find((n) => n.props.key === 'tab-ideas');
    (ideas?.props as Record<string, unknown>).hotkey = '4';
    expect(session.dispatch({ kind: 'hotkey', char: '4' })).toBe(true);
    expect(session.dispatch({ kind: 'hotkey', char: '9' })).toBe(false);
    expect(session.html(DESKTOP)).toMatch(/data-key="tab-ideas"[^>]*>[^<]*Ideas/);
  });

  it('hands a link to its Markdown, and logs a handler that rejects', async () => {
    const session = await opened();
    const tree = session.tree(DESKTOP);
    const pressed: string[] = [];
    const extra: TreeNode[] = [
      {
        type: 'Markdown',
        props: { key: 'md', text: '[a](https://a.example)', onLinkPress: (l: { href: string }) => pressed.push(l.href) },
        children: [],
      },
      { type: 'Button', props: { key: 'broken', onPress: () => Promise.reject(new Error('boom')) }, children: [] },
      { type: 'Button', props: { key: 'inert' }, children: [] },
    ];
    (tree.children as (TreeNode | string)[]).push(...extra);
    expect(session.dispatch({ kind: 'link', key: 'md', href: 'https://a.example' })).toBe(true);
    expect(pressed).toEqual(['https://a.example']);
    expect(session.dispatch({ kind: 'press', key: 'broken' })).toBe(true);
    await tick();
    expect(session.logs).toContain('onPress: Error: boom');
    expect(session.dispatch({ kind: 'press', key: 'inert' })).toBe(false);
    expect(session.dispatch({ kind: 'press', key: 'nowhere' })).toBe(false);
  });

  it('gives the mod a $ that opens, logs and registers without Claude Code', async () => {
    const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock });
    const $ = session.dollar();
    expect(await $.ui.open({ id: 'pane' })).toEqual({ isPlaced: true });
    $.ui.log('hello', { to: 'debug' });
    expect(session.logs).toEqual(['hello']);
    expect(await $.command.register({ name: 'c', description: 'd' })).toEqual({ command: 'c' });
    void $.command.run({ command: 'plan-relay:idea' });
    expect(session.calls).toEqual([{ id: 1, kind: 'command.run', text: '/plan-relay:idea', answer: undefined }]);
  });

  it('takes no gesture before the first draw', () => {
    const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock, language: 'pt-BR' });
    expect(session.dispatch({ kind: 'press', key: 'tab-plans' })).toBe(false);
  });

  it('draws the pieces screen with the elements of the surface, and a press on it only logs its key', () => {
    const session = new PreviewSession({ fs: folderFs(ROOT), root: ROOT, clock: fakeClock(0).clock });
    const view: View = { surface: 'terminal', columns: 60, theme: 'light', screen: 'pieces' };
    const html = session.html(view);
    expect(html).toContain('<div class="pr-root pr-terminal pr-light">');
    expect(html).toContain('data-key="card:empty"');
    expect(html).toContain('Open ›');
    expect(session.dispatch({ kind: 'press', key: 'section:closed' })).toBe(true);
    expect(session.logs).toEqual(['pressed section:closed']);
    expect(session.calls).toEqual([]);
    expect(session.version).toBe(0);
  });
});
