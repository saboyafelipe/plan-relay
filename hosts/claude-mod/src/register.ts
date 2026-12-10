// The hooks module's entry: `register(on)` hooks the session start, a surface attaching, the reopen command, the render
// and the close of the pane, and the session events that ask for a read (a turn ending, a tool touching agent_plans/).
// No hook ever throws into the session: what fails goes to the debug log (`claude --debug-file`).
import type { Strings } from '@plan-relay/i18n';
import type { Copy } from './actions/copy';
import type { RunCommand, SubmitPrompt } from './actions/prompt';
import type { RunProcess } from './actions/write';
import { fingerprint } from './data/fingerprint';
import { modFiles, type ModFs } from './data/files';
import { inboxMessage } from './data/inbox';
import { readPlans, statusMessage } from './data/load';
import { runMessage } from './data/run';
import type { Dollar, On, Surface, TimerCall, UiOpenResult } from './mod-api';
import { outcomeOf, shouldOpen, showsReopen, type OpenOutcome, type OpenSettled, type Trigger } from './open';
import { shell, TITLE } from './pane/shell';
import { PaneStates, STORE_KEY } from './pane/state';
import { Refresh, SIGNAL_FILE, touchesPlans, type RefreshReason } from './refresh';

/** The pane's id: `$.ui.open` takes it and `ui.render` hands it back as `e.requestId`. */
export const PANE_ID = 'plan-relay';

/** The slash command that reopens the pane, run as `/plan-relay-panel`. Apart from the skills (`/plan-relay:…`). */
export const COMMAND = 'plan-relay-panel';

function debug($: Dollar, text: string): void {
  $.ui.log(text, { to: 'debug' });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Asks for the pane through `open` and logs what became of it; never rejects. */
async function settleOpen(open: () => Promise<UiOpenResult>, log: (text: string) => void, trigger: Trigger): Promise<OpenOutcome> {
  let settled: OpenSettled;
  try {
    settled = { ok: true, value: await open() };
  } catch (error) {
    settled = { ok: false, error };
  }
  const outcome = outcomeOf(settled);
  log(`pane (${trigger}): ${outcome.kind}${outcome.kind === 'placed' ? '' : `, ${outcome.reason}`}`);
  return outcome;
}

/** Opens the pane and logs what became of it; never rejects. */
async function openPane($: Dollar, trigger: Trigger): Promise<OpenOutcome> {
  return settleOpen(
    () => $.ui.open({ id: PANE_ID, title: TITLE }),
    (text) => {
      $.ui.log(text, { to: 'debug' });
    },
    trigger,
  );
}

/** Whether `agent_plans/` exists at the session's root; false when it cannot be checked. */
async function hasPlans($: Dollar): Promise<boolean> {
  try {
    return await $.fs.exists('agent_plans');
  } catch (error) {
    debug($, `agent_plans: not checked, ${message(error)}`);
    return false;
  }
}

/**
 * Whether the pane is drawn in this session, which the band's button reads. Set by an open that placed it and by its
 * render, cleared by its close; each change redraws the band through `redraw`.
 */
class PaneShown {
  private shown = false;

  get isOpen(): boolean {
    return this.shown;
  }

  set(shown: boolean, redraw: () => void): void {
    if (this.shown === shown) return;
    this.shown = shown;
    redraw();
  }
}

/** Opens the pane when the rule says so. Not awaited by the session hooks: the session does not wait for the pane. */
async function openIfDue($: Dollar, trigger: Trigger, surface: Surface | null, shown: PaneShown): Promise<void> {
  if (!shouldOpen({ trigger, surface, hasPlans: await hasPlans($) })) return;
  if ((await openPane($, trigger)).kind === 'placed') shown.set(true, () => $.ui.invalidate('ui.render'));
}

async function registerCommand($: Dollar, strings: Strings): Promise<void> {
  try {
    await $.command.register({ name: COMMAND, description: strings.t('mod.command') });
  } catch (error) {
    debug($, `/${COMMAND}: not registered, ${message(error)}`);
  }
}

/**
 * The host calls the pane's schedule and its action buttons make after the render returns. `claude plugin validate` lets `$` go only to a
 * function declared at the top level and never be kept, bound or passed on, so each call is spelled `$.noun.method`
 * here, inside a closure, and only the closures travel.
 */
interface PaneHostApi {
  fs: ModFs;
  after: TimerCall;
  every: TimerCall;
  now: () => Promise<number>;
  root: () => Promise<string>;
  invalidate: () => void;
  load: () => Promise<unknown>;
  save: (value: unknown) => Promise<void>;
  log: (text: string) => void;
  run: RunCommand;
  submit: SubmitPrompt;
  exec: RunProcess;
  copy: Copy;
}

function hostApi($: Dollar): PaneHostApi {
  return {
    fs: {
      exists: (path) => $.fs.exists(path),
      read: (path) => $.fs.read(path),
      list: (path) => $.fs.list(path),
    },
    after: (ms, fn) => $.clock.after(ms, fn),
    every: (ms, fn) => $.clock.every(ms, fn),
    now: () => $.clock.now(),
    // The session's root, absolute; the working directory when it cannot be asked.
    root: async () => {
      try {
        return await $.session.root();
      } catch {
        return '.';
      }
    },
    invalidate: () => {
      $.ui.invalidate('ui.render');
    },
    load: () => $.store.get(STORE_KEY),
    save: (value) => $.store.set(STORE_KEY, value),
    log: (text) => {
      $.ui.log(text, { to: 'debug' });
    },
    run: (input) => $.command.run(input),
    submit: (input) => $.prompt.submit(input),
    exec: (argv, init) => $.process.run(argv, init),
    copy: (args) => $.ui.copy(args),
  };
}

/**
 * What the pane keeps while the session lasts: the state of each pane and the schedule of its reads. The schedule
 * starts with the first render of the pane and stops when it closes; its timers keep the host calls of that render.
 */
function paneHost(strings: Strings) {
  let api: PaneHostApi | undefined;
  let refresh: Refresh | undefined;
  const panes = new PaneStates({
    // One redraw per change; the surface folds sooner calls.
    invalidate: () => api?.invalidate(),
    persist: (saved) => {
      api?.save(saved).catch((error: unknown) => api?.log(`pane state: not saved, ${message(error)}`));
    },
  });

  async function read(host: PaneHostApi, reason: RefreshReason): Promise<void> {
    // Only the button draws the read in progress: an automatic read draws once, at its end.
    panes.setLoading(true, reason === 'button');
    try {
      const reading = await readPlans(modFiles(host.fs), await host.root());
      panes.status(
        statusMessage(reading, new Date(await host.now()), strings),
        inboxMessage(reading.inbox, strings),
        runMessage(reading.runs, strings),
      );
    } catch (error) {
      host.log(`read (${reason}): ${message(error)}`);
      panes.setLoading(false, true);
    }
  }

  async function restore(host: PaneHostApi): Promise<void> {
    try {
      panes.restore(await host.load());
    } catch (error) {
      host.log(`pane state: not restored, ${message(error)}`);
    }
  }

  return {
    panes,
    /** The pane drew: the schedule starts, once, with the host calls of that render. */
    start(host: PaneHostApi): void {
      if (refresh?.isStarted) return;
      api = host;
      refresh = new Refresh({
        clock: { after: host.after, every: host.every },
        fingerprint: async () => fingerprint(host.fs, await host.root()),
        // The stamp of the plugin's FileChanged hook; the tick reads it, and a new one asks for a read.
        signal: async () => host.fs.read(`${(await host.root()).replace(/\/+$/, '')}/${SIGNAL_FILE}`),
        read: (reason) => read(host, reason),
      });
      void restore(host);
      refresh.start();
    },
    stop(id: string): void {
      refresh?.stop();
      panes.forget(id);
    },
    request(reason: RefreshReason): void {
      refresh?.request(reason);
    },
    refreshNow(): void {
      refresh?.now('button');
    },
  };
}

/**
 * Hooks the session start, a surface attaching, the reopen command, the render and close of the pane, and the events
 * that ask for a read. A plain function taking `on`, not a factory: `claude plugin validate` only lets `on` go to a
 * function declared at the top level.
 */
export function registerPane(on: On, strings: Strings): void {
  const host = paneHost(strings);
  const shown = new PaneShown();

  // A hook that returns without next(e) is skipped, so every path returns it.
  on('session.start', async ($, e, next) => {
    void openIfDue($, 'session.start', e.surface, shown);
    await registerCommand($, strings);
    return next(e);
  });

  // The Desktop app's session starts with no surface; the pane opens when the app attaches.
  on('session.attach', ($, e, next) => {
    void openIfDue($, 'session.attach', e.surface, shown);
    return next(e);
  });

  // The matcher is a literal, not COMMAND: `claude plugin validate` reads it from the bundle's text. The command is a
  // gate, so a `.catch` answers it even when the open overruns the hook's budget.
  on('command.run', { command: 'plan-relay-panel' }, async ($) => {
    if ((await openPane($, 'command')).kind === 'placed') shown.set(true, () => $.ui.invalidate('ui.render'));
    return {};
  }).catch(($) => {
    debug($, `/${COMMAND}: the pane did not open in time`);
    return {};
  });

  on('ui.render', { component: 'Pane' }, ($, e, next) => {
    if (e.requestId !== PANE_ID) return next(e);
    const api = hostApi($);
    host.start(api);
    // An open that waited for a surface draws here first. No redraw from inside a render: the first read, which this
    // render starts, redraws at its end, and the band loses its button then.
    shown.set(true, () => undefined);
    const id = e.requestId;
    return shell(
      $.ui.resolve(e),
      host.panes.of(id),
      strings,
      {
        selectTab: (tab) => host.panes.selectTab(id, tab),
        refresh: () => host.refreshNow(),
        act: (transition) => host.panes.change(id, transition),
        details: host.panes.details(id),
        ideaDetails: host.panes.ideaDetails(id),
        // The press handlers take this render's closures of `$.command.run`, `$.prompt.submit`, `$.ui.copy` and
        // `$.process.run`, never `$`, and the render's surface.
        agent: {
          run: api.run,
          submit: api.submit,
          surface: e.surface,
          copy: api.copy,
          redraw: api.invalidate,
          exec: api.exec,
          root: api.root,
          fs: api.fs,
          reload: () => host.refreshNow(),
        },
      },
      host.panes.inboxRead(),
      host.panes.runsOf(),
    );
  });

  // The band above the prompt: on the Desktop app, a button that reopens the closed pane, since no menu of the app can.
  // Passes (next(e)) wherever the rule says no. The press takes closures of `$.ui.open`, `$.ui.log` and
  // `$.ui.invalidate`, never `$`. A `.catch` passes too, so a failed check leaves the band as it was.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const band = { surface: e.surface, isPaneOpen: shown.isOpen, hasSurvey: e.props.hasSurvey };
    // The folder is asked last, only when the rest already says yes.
    if (!showsReopen({ ...band, hasPlans: true }) || !showsReopen({ ...band, hasPlans: await hasPlans($) })) return next(e);
    const open = () => $.ui.open({ id: PANE_ID, title: TITLE });
    const log = (text: string) => {
      $.ui.log(text, { to: 'debug' });
    };
    const redraw = () => {
      $.ui.invalidate('ui.render');
    };
    const { Box, Button } = $.ui.resolve(e);
    return Box({
      key: 'plan-relay-reopen',
      flexDirection: 'row',
      children: Button({
        key: 'plan-relay-reopen-button',
        label: strings.t('mod.reopen'),
        onPress: async () => {
          if ((await settleOpen(open, log, 'button')).kind === 'placed') shown.set(true, redraw);
        },
      }),
    });
  }).catch((_$, e, next) => next(e));

  // The pane closing stops its schedule and gives the band its button back; next(e) lets it close.
  on('ui.close', ($, e, next) => {
    if (e.id === PANE_ID) {
      host.stop(e.id);
      shown.set(false, () => $.ui.invalidate('ui.render'));
    }
    return next(e);
  });

  // A turn's end and a tool call on agent_plans/ ask for a read, after the call: the debounce folds them.
  on('turn.complete', (_$, e, next) => {
    host.request('event');
    return next(e);
  });

  on('tool.call', (_$, e, next) => {
    const result = next(e);
    if (touchesPlans(e)) {
      const ask = () => host.request('event');
      void result.then(ask, ask);
    }
    return result;
  });
}
