// The actions that ask the agent for work: the plugin's skill runs in the current session through the `run` closure the
// host builds per render (never `$` itself), as if the person typed it, with the same text the VS Code panel sends, from
// the shared panel model (`languagePrompt`, which the read screens use too). The package, and so the skill prefix, is
// the one of the bundle's language.
import type { Strings } from '@plan-relay/i18n';
import { skillCommand, languagePrompt, pluginForLanguage, type AgentAction } from '@plan-relay/panel/model';
import type { CommandRunArgs, CommandRunResult } from '../mod-api';

/** `$.command.run`, as a closure of the host. */
export type RunCommand = (input: CommandRunArgs) => Promise<CommandRunResult>;

/** Shows a notice in the pane, or clears it with `undefined`, and draws again. */
export type Notify = (text: string | undefined) => void;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs the skill of the action and returns at once: with a turn running, the command waits for the session to be idle,
 * and a press handler must not wait for it. Ran, nothing more; rejected, a notice in the pane with the command as typed.
 * Nothing is kept pending, so a press after a failure runs again.
 */
export function runAction(run: RunCommand, action: AgentAction, strings: Strings, notify: Notify): void {
  const { command, args } = skillCommand(action, pluginForLanguage(strings.language));
  notify(undefined);
  run(args ? { command, args } : { command }).then(
    () => undefined,
    (error: unknown) => notify(strings.t('mod.commandFailed', languagePrompt(action, strings.language), errorText(error))),
  );
}
