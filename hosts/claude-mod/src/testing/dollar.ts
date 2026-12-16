// The fakes the mod's tests hook the module with: `on` keeps each hook by event, and `$` implements what the hooks call
// over the in-memory file system, clock, store and elements, recording the calls.
import type {
  CommandRunArgs,
  PromptSubmitArgs,
  Dollar,
  Elements,
  ElementsBySurface,
  PaneOpenArgs,
  ProcessRunInit,
  ProcessRunResult,
  Surface,
  UiCopyArgs,
  UiCopyResult,
  UiOpenResult,
} from '../mod-api';
import { fakeClock } from './clock';
import { memoryFs, type MemoryFs } from './fs';
import { fakeElements, terminalElements } from './ui';

export const ROOT = '/home/dev/project';
export const PLAN = `${ROOT}/agent_plans/recipes`;

/** A small plan: plan.json and one task. */
export function smallPlan(): Record<string, string> {
  return {
    [`${PLAN}/plan.json`]: '{"contract":1,"name":"recipes","source":null,"created":"2026-11-13T15:00Z"}',
    [`${PLAN}/phase-0-base/F0-01-setup.md`]: 'Status: ready\nType: code\nTrack: base\n\n# F0-01 - Setup\n',
  };
}

export type AnyHook = ($: Dollar, e: unknown, next: (e: unknown) => Promise<unknown>) => unknown;

interface Registered {
  event: string;
  matcher: unknown;
  hook: AnyHook;
  /** The handler given to the registration's `.catch`, if any. */
  caught?: AnyHook;
}

export function fakeOn() {
  const hooks: Registered[] = [];
  const on = (event: string, ...rest: unknown[]) => {
    const hook = rest.pop() as AnyHook;
    const registered: Registered = { event, matcher: rest[0], hook };
    hooks.push(registered);
    // Any registration's `.catch`: a handler of any input is one of `e: never`.
    const registration = {
      catch: (handler: ($: Dollar, e: never, next: never) => unknown) => {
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
  /** The `ui.render` hook of one component, where the mod hooks more than one. */
  const renderOf = (component: string) => {
    const found = hooks.find((h) => h.event === 'ui.render' && (h.matcher as { component?: string } | undefined)?.component === component);
    if (!found) throw new Error(`no ui.render hook for ${component}`);
    return found;
  };
  const catchOf = (event: string) => {
    const { caught } = find(event);
    if (!caught) throw new Error(`no .catch for ${event}`);
    return caught;
  };
  return { on, hooks, hookOf, catchOf, renderOf };
}

export interface FakeOptions {
  hasPlans?: boolean | Error;
  open?: UiOpenResult | Error;
  /** What `$.command.register` throws, when it fails: an Error or anything else. */
  register?: unknown;
  fs?: MemoryFs;
  store?: Record<string, unknown>;
  /** What `$.command.run` throws, when it fails. Ran, by default. */
  runFails?: Error;
  /** What `$.ui.copy` answers. Copied, by default. */
  copied?: UiCopyResult;
  /** What `$.process.run` answers, or throws. Exit 0, by default. */
  processed?: ProcessRunResult | Error;
}

export function fakeDollar({
  hasPlans = true,
  open = { isPlaced: true },
  register,
  fs = memoryFs(smallPlan()),
  store = {},
  runFails,
  copied = { isCopied: true },
  processed = { exitCode: 0, stdout: '', stderr: '' },
}: FakeOptions = {}) {
  const processes: { argv: readonly string[]; init: ProcessRunInit | undefined }[] = [];
  const runs: CommandRunArgs[] = [];
  const submits: PromptSubmitArgs[] = [];
  const copies: UiCopyArgs[] = [];
  const opened: PaneOpenArgs[] = [];
  const commands: string[] = [];
  const logs: { text: string; to: string | undefined }[] = [];
  const existsAsked: string[] = [];
  const clock = fakeClock(new Date(2026, 10, 17, 9, 5).getTime());
  const redraws = { count: 0 };
  const $: Dollar = {
    ui: {
      open: async (pane) => {
        opened.push(pane);
        if (open instanceof Error) throw open;
        return open;
      },
      // As the engine does: the terminal's table has no Svg, every other surface's has.
      resolve: <S extends Surface>(e: { surface: S }) => {
        const table: Elements = e.surface === 'terminal' ? terminalElements() : fakeElements();
        return table as ElementsBySurface[S];
      },
      log: (text, options) => logs.push({ text, to: options?.to }),
      invalidate: () => redraws.count++,
      copy: async (args) => {
        copies.push(args);
        return copied;
      },
    },
    clock: clock.clock,
    session: { root: async () => ROOT },
    store: {
      get: async (key) => store[key],
      set: async (key, value) => {
        store[key] = value;
      },
    },
    command: {
      register: async (spec) => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a thrown non-Error is one of the cases tested
        if (register !== undefined) throw register;
        commands.push(spec.name);
        return { command: spec.name };
      },
      run: async (input) => {
        runs.push(input);
        if (runFails) throw runFails;
        return {};
      },
    },
    prompt: {
      submit: async (input) => {
        submits.push(input);
        return {};
      },
    },
    process: {
      run: async (argv, init) => {
        processes.push({ argv, init });
        if (processed instanceof Error) throw processed;
        return processed;
      },
    },
    fs: {
      exists: async (path) => {
        existsAsked.push(path);
        if (hasPlans instanceof Error) throw hasPlans;
        return hasPlans;
      },
      read: (path) => fs.read(path),
      list: (path) => fs.list(path),
    },
  };
  return { $, opened, commands, logs, existsAsked, clock, redraws, fs, store, runs, submits, copies, processes };
}

/** The `next` of the chain: echoes what core would, and counts the calls. */
export function fakeNext<O>(result: O) {
  const calls: unknown[] = [];
  const next = async (e: unknown) => {
    calls.push(e);
    return result;
  };
  return { next, calls };
}
