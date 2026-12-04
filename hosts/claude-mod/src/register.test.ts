import { stringsFor } from '@plan-relay/i18n';
import { screenPrompt } from '@plan-relay/panel/model';
import { STORE_KEY } from './pane/state';
import { DEBOUNCE_MS, POLL_MS, SIGNAL_FILE, SIGNAL_MS } from './refresh';
import { COMMAND, PANE_ID, registerPane } from './register';
import { settle as flush } from './testing/clock';
import { fakeDollar, fakeNext, fakeOn, PLAN, ROOT, smallPlan, type FakeOptions } from './testing/dollar';
import { memoryFs } from './testing/fs';
import { byKey, byType, nodeOf, press, textOf } from './testing/ui';

/** Lets the opens that the hooks start without waiting settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(options?: FakeOptions) {
  const { on, hooks, hookOf, catchOf } = fakeOn();
  registerPane(on, stringsFor('en'));
  return { hooks, hookOf, catchOf, ...fakeDollar(options) };
}

describe('register(on)', () => {
  it('hooks session.start, session.attach, its own command, the render and close of its pane, and the read events', () => {
    const { hooks } = setUp();
    expect(hooks.map((h) => [h.event, h.matcher])).toEqual([
      ['session.start', undefined],
      ['session.attach', undefined],
      ['command.run', { command: COMMAND }],
      ['ui.render', { component: 'Pane' }],
      ['ui.close', undefined],
      ['turn.complete', undefined],
      ['tool.call', undefined],
    ]);
  });

  it('the command name does not take the plugin skills namespace (/plan-relay:…)', () => {
    expect(COMMAND).toMatch(/^[a-z-]+$/);
    expect(COMMAND).not.toContain(':');
  });
});

describe('session.start', () => {
  const start = { cwd: '/home/dev/project', surface: 'terminal' as const, isInteractive: true };

  it('terminal with agent_plans/: opens the pane, registers the command and returns next(e)', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ cwd: start.cwd });
    expect(await s.hookOf('session.start')(s.$, start, next)).toEqual({ cwd: start.cwd });
    await settle();
    expect(calls).toEqual([start]);
    expect(s.existsAsked).toEqual(['agent_plans']);
    expect(s.opened).toEqual([{ id: PANE_ID, title: 'Plan Relay' }]);
    expect(s.commands).toEqual([COMMAND]);
  });

  it('terminal without agent_plans/: does not open, still registers the command and returns next(e)', async () => {
    const s = setUp({ hasPlans: false });
    const { next, calls } = fakeNext({ cwd: start.cwd });
    await s.hookOf('session.start')(s.$, start, next);
    await settle();
    expect(calls).toHaveLength(1);
    expect(s.opened).toEqual([]);
    expect(s.commands).toEqual([COMMAND]);
  });

  it('no surface (the Desktop app before it attaches, a -p run): does not open and returns next(e)', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ cwd: start.cwd });
    await s.hookOf('session.start')(s.$, { ...start, surface: null, isInteractive: false }, next);
    await settle();
    expect(calls).toHaveLength(1);
    expect(s.opened).toEqual([]);
  });

  it('VS Code: does not open and returns next(e)', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ cwd: start.cwd });
    await s.hookOf('session.start')(s.$, { ...start, surface: 'vscode' }, next);
    await settle();
    expect(calls).toHaveLength(1);
    expect(s.opened).toEqual([]);
  });

  it('an open that rejects (no-surface): handled in silence, to the debug log only, and next(e) returned', async () => {
    const s = setUp({ open: new Error('no-surface') });
    const { next, calls } = fakeNext({ cwd: start.cwd });
    await s.hookOf('session.start')(s.$, start, next);
    await settle();
    expect(calls).toHaveLength(1);
    expect(s.logs).toContainEqual({ text: 'pane (session.start): refused, no-surface', to: 'debug' });
    expect(s.logs.every((l) => l.to === 'debug')).toBe(true);
  });

  it('an open that waits (isPlaced false): logged to debug', async () => {
    const s = setUp({ open: { isPlaced: false, reason: 'below 144 columns' } });
    await s.hookOf('session.start')(s.$, start, fakeNext({ cwd: start.cwd }).next);
    await settle();
    expect(s.logs).toContainEqual({ text: 'pane (session.start): waiting, below 144 columns', to: 'debug' });
  });

  it('agent_plans/ that cannot be checked, or a command that cannot be registered: next(e) still returned', async () => {
    for (const options of [{ hasPlans: new Error('denied') }, { register: new Error('refused') }, { register: 'refused' }]) {
      const s = setUp(options);
      const { next, calls } = fakeNext({ cwd: start.cwd });
      await s.hookOf('session.start')(s.$, start, next);
      await settle();
      expect(calls).toHaveLength(1);
      expect(s.logs.length).toBeGreaterThan(0);
      expect(s.logs.every((l) => l.to === 'debug')).toBe(true);
    }
  });
});

describe('session.attach', () => {
  it('the Desktop app attaching, with agent_plans/: opens the pane and returns next(e)', async () => {
    const s = setUp();
    const attach = { surface: 'desktop' as const, clientId: 'desktop:default' };
    const { next, calls } = fakeNext({ clientId: attach.clientId });
    expect(await s.hookOf('session.attach')(s.$, attach, next)).toEqual({ clientId: attach.clientId });
    await settle();
    expect(calls).toEqual([attach]);
    expect(s.opened).toEqual([{ id: PANE_ID, title: 'Plan Relay' }]);
  });

  it('the Desktop app attaching, without agent_plans/: does not open', async () => {
    const s = setUp({ hasPlans: false });
    await s.hookOf('session.attach')(s.$, { surface: 'desktop', clientId: 'desktop:default' }, fakeNext({ clientId: 'x' }).next);
    await settle();
    expect(s.opened).toEqual([]);
  });

  it('VS Code attaching: does not open and returns next(e)', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ clientId: 'vscode:default' });
    await s.hookOf('session.attach')(s.$, { surface: 'vscode', clientId: 'vscode:default' }, next);
    await settle();
    expect(calls).toHaveLength(1);
    expect(s.opened).toEqual([]);
  });
});

describe('the reopen command', () => {
  it('opens the pane, with or without agent_plans/, and answers without running anything else', async () => {
    for (const hasPlans of [true, false]) {
      const s = setUp({ hasPlans });
      const { next, calls } = fakeNext({ text: 'core' });
      expect(await s.hookOf('command.run')(s.$, { command: COMMAND, args: '' }, next)).toEqual({});
      expect(calls).toEqual([]);
      expect(s.opened).toEqual([{ id: PANE_ID, title: 'Plan Relay' }]);
    }
  });

  it('an open that rejects: the command still answers', async () => {
    const s = setUp({ open: new Error('no-surface') });
    expect(await s.hookOf('command.run')(s.$, { command: COMMAND, args: '' }, fakeNext({}).next)).toEqual({});
  });

  it('a hook that fails or overruns its budget: the .catch answers the command and logs to debug only', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ text: 'core' });
    expect(await s.catchOf('command.run')(s.$, { command: COMMAND, args: '' }, next)).toEqual({});
    expect(calls).toEqual([]);
    expect(s.logs).toEqual([{ text: `/${COMMAND}: the pane did not open in time`, to: 'debug' }]);
  });
});

describe('ui.render', () => {
  const render = { surface: 'terminal' as const, component: 'Pane', props: {} };

  it("another plugin's pane: passed on with next(e)", async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ type: 'Box' });
    await s.hookOf('ui.render')(s.$, { ...render, requestId: 'other' }, next);
    expect(calls).toHaveLength(1);
  });

  it('its own pane: the shell, and the first render starts the read; its end draws again with the plan', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ type: 'Box' });
    const draw = async () => nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, next));
    const first = await draw();
    expect(calls).toEqual([]);
    expect(byKey(first, 'tab-plans')?.type).toBe('Button');
    expect(byKey(first, `card:${PLAN}`)).toBeUndefined();
    await flush();
    expect(s.redraws.count).toBe(1);
    const second = await draw();
    expect(byKey(second, `card:${PLAN}`)?.props.label).toBe('▸ recipes');
    expect(textOf(byKey(second, 'updated') ?? '')).toBe('Updated at 09:05');
    // Drawing again starts nothing more: one tick.
    expect(s.clock.active().filter((t) => t.kind === 'every')).toEqual([{ kind: 'every', ms: SIGNAL_MS, cancelled: false }]);
  });

  it("the action buttons reach $.command.run and $.ui.copy through the render's closures", async () => {
    const s = setUp();
    const draw = async () => nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await draw();
    await flush();
    press(await draw(), `card:${PLAN}`);
    press(await draw(), `run-plan:${PLAN}`);
    press(await draw(), `copy-plan:${PLAN}`, 'desktop');
    expect(s.runs).toEqual([{ command: 'plan-relay:run', args: 'agent_plans/recipes' }]);
    expect(s.copies).toEqual([{ text: '/plan-relay:run agent_plans/recipes', surface: 'desktop' }]);
    const before = s.redraws.count;
    await flush();
    // The copy's notice draws the pane again through $.ui.invalidate.
    expect(s.redraws.count).toBe(before + 1);
    expect(textOf(byKey(await draw(), 'notice') ?? '')).toBe('The command was copied.');
  });

  it("on the Desktop, View graph reaches $.prompt.submit through the render's closure; the terminal has no such button", async () => {
    const s = setUp();
    const draw = async (surface: 'terminal' | 'desktop') =>
      nodeOf(await s.hookOf('ui.render')(s.$, { ...render, surface, requestId: PANE_ID }, fakeNext({}).next));
    await draw('desktop');
    await flush();
    press(await draw('desktop'), `card:${PLAN}`);
    expect(byKey(await draw('terminal'), `screen-graph:${PLAN}`)).toBeUndefined();
    press(await draw('desktop'), `screen-graph:${PLAN}`);
    expect(s.submits).toEqual([{ text: screenPrompt('graph', 'recipes', 'en') }]);
    expect(s.runs).toEqual([]);
  });

  it("Give up reaches $.process.run through the render's closure, at the session's root, and reads again on exit 0", async () => {
    const s = setUp();
    const draw = async () => nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await draw();
    await flush();
    press(await draw(), `card:${PLAN}`);
    press(await draw(), `task:${PLAN}:F0-01`);
    press(await draw(), 'giveup:F0-01');
    await flush();
    const field = byType(await draw(), 'Input')[0];
    (field?.props.onInput as (v: string) => void)('not needed');
    const reads = s.fs.calls.read;
    press(await draw(), `confirm-ok:giveup:${PLAN}:F0-01`);
    await flush();
    expect(s.processes).toEqual([
      {
        argv: ['sh', `${PLAN}/task.sh`, 'giveup', 'F0-01', '--reason', 'not needed', '--yes'],
        init: { cwd: ROOT, timeoutMs: 20_000 },
      },
    ]);
    await s.clock.advance(DEBOUNCE_MS);
    await flush();
    expect(s.fs.calls.read).toBeGreaterThan(reads + 1);
    expect(textOf(byKey(await draw(), 'notice') ?? '')).toBe('F0-01 abandoned');
  });

  it('a command the session refuses shows its notice in the pane', async () => {
    const s = setUp({ runFails: new Error('no session') });
    const draw = async () => nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await draw();
    await flush();
    press(await draw(), `card:${PLAN}`);
    press(await draw(), `run-plan:${PLAN}`);
    await flush();
    expect(textOf(byKey(await draw(), 'notice') ?? '')).toBe(
      'The command /plan-relay:run agent_plans/recipes could not be run: no session',
    );
  });

  it('the poll reads again only when a file changed; «Refresh» reads at once', async () => {
    const s = setUp();
    await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    // The reads of the plans, not those of the FileChanged stamp.
    const reads = () => s.fs.readPaths.filter((p) => !p.endsWith(SIGNAL_FILE)).length;
    const before = reads();
    await s.clock.advance(POLL_MS);
    expect(reads()).toBe(before);
    s.fs.write(`${PLAN}/phase-0-base/F0-01-setup.md`, 'Status: in-progress\nType: code\n\n# F0-01 - Setup\n');
    await s.clock.advance(POLL_MS);
    expect(reads()).toBeGreaterThan(before);
    const afterPoll = reads();
    press(nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next)), 'refresh');
    await flush();
    expect(reads()).toBeGreaterThan(afterPoll);
  });

  it('a read that fails goes to the debug log and ends the read in progress, and the pane still draws', async () => {
    const s = setUp();
    s.$.clock.now = async () => {
      throw new Error('clock gone');
    };
    await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    expect(s.logs).toContainEqual({ text: 'read (open): clock gone', to: 'debug' });
    expect(s.redraws.count).toBe(1);
  });

  it('a store that cannot be read goes to the debug log, and the pane starts from the defaults', async () => {
    const s = setUp();
    s.$.store.get = async () => {
      throw new Error('store gone');
    };
    const node = nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await flush();
    expect(s.logs).toContainEqual({ text: 'pane state: not restored, store gone', to: 'debug' });
    expect(byKey(node, 'tab-plans')?.type).toBe('Button');
  });

  it('a read that rejects without saying why asks the host whether the file is there', async () => {
    const failures = { [`${PLAN}/plan.json`]: new Error('EIO') };
    const s = setUp({ fs: memoryFs(smallPlan(), { failures }) });
    await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    expect(s.existsAsked).toContain(`${PLAN}/plan.json`);
  });

  it('a store that cannot be written goes to the debug log, and the tab still changes', async () => {
    const s = setUp();
    s.$.store.set = async () => {
      throw new Error('store full');
    };
    const draw = async () => nodeOf(await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await draw();
    await flush();
    press(await draw(), 'tab-now');
    await flush();
    expect(s.logs).toContainEqual({ text: 'pane state: not saved, store full', to: 'debug' });
    expect(byKey(await draw(), 'tab-now')?.props.label).toMatch(/^▸ Now/);
  });

  it('a session root that cannot be asked falls back to the working directory', async () => {
    const s = setUp();
    s.$.session.root = async () => {
      throw new Error('no root');
    };
    await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    expect(s.redraws.count).toBe(1);
  });

  it('a tab chosen is saved in the store and comes back on the next session', async () => {
    const store: Record<string, unknown> = {};
    const s = setUp({ store });
    const draw = async (t: typeof s) => nodeOf(await t.hookOf('ui.render')(t.$, { ...render, requestId: PANE_ID }, fakeNext({}).next));
    await draw(s);
    await flush();
    press(await draw(s), 'tab-now');
    await flush();
    expect((store[STORE_KEY] as { tab: string }).tab).toBe('now');
    const again = setUp({ store });
    await draw(again);
    await flush();
    expect(byKey(await draw(again), 'tab-now')?.props.label).toMatch(/^▸ Now/);
  });
});

describe('ui.close', () => {
  it('its own pane closing stops the poll and the debounce, and returns next(e)', async () => {
    const s = setUp();
    await s.hookOf('ui.render')(s.$, { surface: 'terminal', component: 'Pane', props: {}, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    await s.hookOf('turn.complete')(s.$, {}, fakeNext({}).next);
    const { next, calls } = fakeNext(undefined);
    await s.hookOf('ui.close')(s.$, { id: PANE_ID, origin: { kind: 'person' } }, next);
    expect(calls).toHaveLength(1);
    expect(s.clock.active()).toEqual([]);
  });

  it("another plugin's pane closing changes nothing", async () => {
    const s = setUp();
    await s.hookOf('ui.render')(s.$, { surface: 'terminal', component: 'Pane', props: {}, requestId: PANE_ID }, fakeNext({}).next);
    await s.hookOf('ui.close')(s.$, { id: 'other', origin: { kind: 'person' } }, fakeNext(undefined).next);
    expect(s.clock.active().filter((t) => t.kind === 'every')).toHaveLength(1);
  });
});

describe('the read events', () => {
  async function opened() {
    const s = setUp();
    await s.hookOf('ui.render')(s.$, { surface: 'terminal', component: 'Pane', props: {}, requestId: PANE_ID }, fakeNext({}).next);
    await flush();
    return s;
  }

  it('a turn ending returns next(e) and reads after the debounce', async () => {
    const s = await opened();
    const { next, calls } = fakeNext({ ok: true });
    expect(await s.hookOf('turn.complete')(s.$, {}, next)).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    const before = s.redraws.count;
    await s.clock.advance(DEBOUNCE_MS);
    expect(s.redraws.count).toBe(before + 1);
  });

  it('a tool call on agent_plans/ returns what next gave and reads after it; one elsewhere does not read', async () => {
    const s = await opened();
    const before = s.redraws.count;
    const outside = { tool: 'Edit', tool_use_id: '1', file_path: `${ROOT}/src/a.ts` };
    expect(await s.hookOf('tool.call')(s.$, outside, fakeNext({ text: 'ok' }).next)).toEqual({ text: 'ok' });
    await s.clock.advance(DEBOUNCE_MS);
    expect(s.redraws.count).toBe(before);
    const inside = { tool: 'Edit', tool_use_id: '2', file_path: `${PLAN}/phase-0-base/F0-01-setup.md` };
    expect(await s.hookOf('tool.call')(s.$, inside, fakeNext({ text: 'ok' }).next)).toEqual({ text: 'ok' });
    await s.clock.advance(DEBOUNCE_MS);
    expect(s.redraws.count).toBe(before + 1);
  });

  it("a new stamp of the FileChanged hook at the session's root reads within seconds", async () => {
    const s = await opened();
    const before = s.redraws.count;
    await s.clock.advance(SIGNAL_MS * 2);
    expect(s.redraws.count).toBe(before);
    expect(s.fs.readPaths).toContain(`${ROOT}/${SIGNAL_FILE}`);
    s.fs.write(`${ROOT}/${SIGNAL_FILE}`, `100 1 ${PLAN}/phase-0-base/F0-01-setup.md\n`);
    await s.clock.advance(SIGNAL_MS + DEBOUNCE_MS);
    expect(s.redraws.count).toBe(before + 1);
  });

  it('before the pane drew, the events ask for nothing', async () => {
    const s = setUp();
    await s.hookOf('turn.complete')(s.$, {}, fakeNext({}).next);
    await s.clock.advance(POLL_MS);
    expect(s.fs.calls).toEqual({ list: 0, read: 0, exists: 0 });
  });
});
