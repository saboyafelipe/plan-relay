import { stringsFor } from '@plan-relay/i18n';
import type { CommandRunInput, CommandRunResult, Dollar, PaneOpenArgs, Registration, RenderElement, UiOpenResult } from './mod-api';
import { COMMAND, PANE_ID, registerPane } from './register';

// The fakes: `on` keeps each hook by event, and `$` implements only what the hooks call, recording the calls.

type AnyHook = ($: Dollar, e: unknown, next: (e: unknown) => Promise<unknown>) => unknown;

interface Registered {
  event: string;
  matcher: unknown;
  hook: AnyHook;
  /** The handler given to the registration's `.catch`, if any. */
  caught?: AnyHook;
}

function fakeOn() {
  const hooks: Registered[] = [];
  const on = (event: string, ...rest: unknown[]) => {
    const hook = rest.pop() as AnyHook;
    const registered: Registered = { event, matcher: rest[0], hook };
    hooks.push(registered);
    const registration: Registration<CommandRunInput, CommandRunResult> = {
      catch: (handler) => {
        registered.caught = handler as AnyHook;
      },
    };
    return registration;
  };
  const find = (event: string) => {
    const found = hooks.find((h) => h.event === event);
    if (!found) throw new Error(`no hook for ${event}`);
    return found;
  };
  const hookOf = (event: string) => find(event).hook;
  const catchOf = (event: string) => {
    const { caught } = find(event);
    if (!caught) throw new Error(`no .catch for ${event}`);
    return caught;
  };
  return { on, hooks, hookOf, catchOf };
}

interface FakeOptions {
  hasPlans?: boolean | Error;
  open?: UiOpenResult | Error;
  /** What `$.command.register` throws, when it fails: an Error or anything else. */
  register?: unknown;
}

function element(type: string) {
  return (props: object): RenderElement => ({ type, ...props });
}

function fakeDollar({ hasPlans = true, open = { isPlaced: true }, register }: FakeOptions = {}) {
  const opened: PaneOpenArgs[] = [];
  const commands: string[] = [];
  const logs: { text: string; to: string | undefined }[] = [];
  const existsAsked: string[] = [];
  const $: Dollar = {
    ui: {
      open: async (pane) => {
        opened.push(pane);
        if (open instanceof Error) throw open;
        return open;
      },
      resolve: () => ({ Box: element('Box'), Text: element('Text') }),
      log: (text, options) => logs.push({ text, to: options?.to }),
    },
    command: {
      register: async (spec) => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a thrown non-Error is one of the cases tested
        if (register !== undefined) throw register;
        commands.push(spec.name);
        return { command: spec.name };
      },
    },
    fs: {
      exists: async (path) => {
        existsAsked.push(path);
        if (hasPlans instanceof Error) throw hasPlans;
        return hasPlans;
      },
    },
  };
  return { $, opened, commands, logs, existsAsked };
}

/** The `next` of the chain: echoes what core would, and counts the calls. */
function fakeNext<O>(result: O) {
  const calls: unknown[] = [];
  const next = async (e: unknown) => {
    calls.push(e);
    return result;
  };
  return { next, calls };
}

/** Lets the opens that the hooks start without waiting settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setUp(options?: FakeOptions) {
  const { on, hooks, hookOf, catchOf } = fakeOn();
  registerPane(on, stringsFor('en'));
  return { hooks, hookOf, catchOf, ...fakeDollar(options) };
}

describe('register(on)', () => {
  it('hooks session.start, session.attach, its own command and the render of its pane', () => {
    const { hooks } = setUp();
    expect(hooks.map((h) => [h.event, h.matcher])).toEqual([
      ['session.start', undefined],
      ['session.attach', undefined],
      ['command.run', { command: COMMAND }],
      ['ui.render', { component: 'Pane' }],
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

  it('its own pane: the empty pane, a title and the line of the tabs', async () => {
    const s = setUp();
    const { next, calls } = fakeNext({ type: 'Box' });
    const tree = await s.hookOf('ui.render')(s.$, { ...render, requestId: PANE_ID }, next);
    expect(calls).toEqual([]);
    expect(tree).toEqual({
      type: 'Box',
      flexDirection: 'column',
      children: [
        { type: 'Text', key: 'title', bold: true, children: 'Plan Relay' },
        { type: 'Text', key: 'tabs', dimColor: true, children: 'Tabs: Now · Plans · Ideas' },
      ],
    });
  });
});
