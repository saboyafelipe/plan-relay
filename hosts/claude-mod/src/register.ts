// The hooks module's entry: `register(on)` hooks the session start, a surface attaching, the reopen command and the
// render of the pane. No hook ever throws into the session: what fails goes to the debug log (`claude --debug-file`).
import type { Strings } from '@plan-relay/i18n';
import type { Dollar, On, Surface } from './mod-api';
import { outcomeOf, shouldOpen, type OpenSettled, type Trigger } from './open';
import { emptyPane, TITLE } from './pane';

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

/** Opens the pane and logs what became of it; never rejects. */
async function openPane($: Dollar, trigger: Trigger): Promise<void> {
  let settled: OpenSettled;
  try {
    settled = { ok: true, value: await $.ui.open({ id: PANE_ID, title: TITLE }) };
  } catch (error) {
    settled = { ok: false, error };
  }
  const outcome = outcomeOf(settled);
  debug($, `pane (${trigger}): ${outcome.kind}${outcome.kind === 'placed' ? '' : `, ${outcome.reason}`}`);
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

/** Opens the pane when the rule says so. Not awaited by the session hooks: the session does not wait for the pane. */
async function openIfDue($: Dollar, trigger: Trigger, surface: Surface | null): Promise<void> {
  if (shouldOpen({ trigger, surface, hasPlans: await hasPlans($) })) await openPane($, trigger);
}

async function registerCommand($: Dollar, strings: Strings): Promise<void> {
  try {
    await $.command.register({ name: COMMAND, description: strings.t('mod.command') });
  } catch (error) {
    debug($, `/${COMMAND}: not registered, ${message(error)}`);
  }
}

/**
 * Hooks the session start, a surface attaching, the reopen command and the render of the pane. A plain function taking
 * `on`, not a factory: `claude plugin validate` only lets `on` go to a function declared at the top level.
 */
export function registerPane(on: On, strings: Strings): void {
  // A hook that returns without next(e) is skipped, so every path returns it.
  on('session.start', async ($, e, next) => {
    void openIfDue($, 'session.start', e.surface);
    await registerCommand($, strings);
    return next(e);
  });

  // The Desktop app's session starts with no surface; the pane opens when the app attaches.
  on('session.attach', ($, e, next) => {
    void openIfDue($, 'session.attach', e.surface);
    return next(e);
  });

  // The matcher is a literal, not COMMAND: `claude plugin validate` reads it from the bundle's text. The command is a
  // gate, so a `.catch` answers it even when the open overruns the hook's budget.
  on('command.run', { command: 'plan-relay-panel' }, async ($) => {
    await openPane($, 'command');
    return {};
  }).catch(($) => {
    debug($, `/${COMMAND}: the pane did not open in time`);
    return {};
  });

  on('ui.render', { component: 'Pane' }, ($, e, next) => (e.requestId === PANE_ID ? emptyPane($.ui.resolve(e), strings) : next(e)));
}
