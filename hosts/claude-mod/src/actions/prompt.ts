// The actions that ask the agent for work: the plugin's skill runs in the current session through the `run` closure the
// host builds per render (never `$` itself), as if the person typed it, with the same text the VS Code panel sends, from
// the shared panel model (`languagePrompt`, which the read screens use too). The package, and so the skill prefix, is
// the one of the bundle's language. The read screens are asked for apart, as a plain prompt through the `submit` closure.
import type { Strings } from '@plan-relay/i18n';
import {
  inboxAnswerCommand,
  inboxAnswerPrompt,
  skillCommand,
  languagePrompt,
  pluginForLanguage,
  screenPrompt,
  type AgentAction,
  type InboxAnswer,
  type Screen,
} from '@plan-relay/panel/model';
import type { CommandRunArgs, CommandRunResult, PromptSubmitArgs, PromptSubmitResult } from '../mod-api';

/** `$.command.run`, as a closure of the host. */
export type RunCommand = (input: CommandRunArgs) => Promise<CommandRunResult>;

/** `$.prompt.submit`, as a closure of the host. */
export type SubmitPrompt = (input: PromptSubmitArgs) => Promise<PromptSubmitResult>;

/** Shows a notice in the pane, or clears it with `undefined`, and draws again. */
export type Notify = (text: string | undefined) => void;

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Asks the agent for a read screen of the plugin's MCP server (the plan graph, the run summary) and returns at once: the
 * request goes as a plain prompt through the host's `submit` closure, the agent calls the tool, and the screen shows in
 * the conversation. The prompt waits for the session to be idle, so the notice says so at the press; rejected, or
 * dropped by a hook, the notice says why, with the request as sent.
 */
export function askScreen(submit: SubmitPrompt, screen: Screen, plan: string, strings: Strings, notify: Notify): void {
  const text = screenPrompt(screen, plan, strings.language);
  const failed = (why: string) => notify(strings.t('mod.promptFailed', text, why));
  notify(strings.t('mod.screenSent'));
  submit({ text }).then(
    (result) => (result.drop === undefined ? undefined : failed(result.drop)),
    (error: unknown) => failed(errorText(error)),
  );
}

/**
 * Sends the owner's answer to an inbox task (`plan` is its folder under agent_plans/) as the plan skill with the answer
 * after the ID, and returns at once: the agent records it by the plan's rules and closes the task, once the session is
 * idle, so the notice says it was sent; rejected, a notice with the command as typed. The mod writes nothing itself.
 */
export function sendAnswer(run: RunCommand, plan: string, id: string, answer: InboxAnswer, strings: Strings, notify: Notify): void {
  notify(strings.t('inbox.answerSent'));
  run(inboxAnswerCommand(plan, id, answer, strings.language)).then(
    () => undefined,
    (error: unknown) => notify(strings.t('mod.commandFailed', inboxAnswerPrompt(plan, id, answer, strings.language), errorText(error))),
  );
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
