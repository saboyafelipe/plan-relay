// The actions that ask the agent for work: the prompt goes into the current session through the `submit` closure the host
// builds per render (never `$` itself), as the person's own words, with the same text the VS Code panel sends, from the
// shared panel model. The package, and so the skill prefix, is the one of the bundle's language.
import type { Strings } from '@plan-relay/i18n';
import { claudeCodePrompt, pluginForLanguage, type AgentAction } from '@plan-relay/panel/model';
import type { PromptSubmitArgs, PromptSubmitResult } from '../mod-api';

/** `$.prompt.submit`, as a closure of the host. */
export type Submit = (input: PromptSubmitArgs) => Promise<PromptSubmitResult>;

/** Shows a notice in the pane, or clears it with `undefined`, and draws again. */
export type Notify = (text: string | undefined) => void;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The prompt of the action, with the skill prefix of the package of `strings`' language. */
export function promptText(action: AgentAction, strings: Strings): string {
  return claudeCodePrompt(action, pluginForLanguage(strings.language));
}

/**
 * Sends the prompt of the action and returns at once: with a turn running, the promise only settles once the session is
 * idle, and a press handler must not wait for it. Entered, nothing more; dropped (Esc, Stop) or rejected, a notice in the
 * pane. Nothing is kept pending, so a press after a drop sends again.
 */
export function submitAction(submit: Submit, action: AgentAction, strings: Strings, notify: Notify): void {
  const text = promptText(action, strings);
  notify(undefined);
  submit({ text, asUser: true }).then(
    (result) => {
      if (result.drop !== undefined) notify(strings.t('mod.promptDropped', text, result.drop));
    },
    (error: unknown) => notify(strings.t('mod.promptFailed', text, errorText(error))),
  );
}
