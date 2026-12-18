// The agent prompts for each panel action: the plugin's skills with the prefix of the package. Shared by every
// host that asks the agent for work (the editor panel and the agent's own pane), so the text has one source. Pure.
import { stringsFor } from '@plan-relay/i18n';

/**
 * What the panel asks of the agent. `map`: the `.md` to map (a general plan or an idea), relative to the workspace
 * folder (with `/`). `refine`: the idea file to refine, with the same relative path. `plan`: the plan folder under
 * `agent_plans/` and the task ID. `run`: the plan folder under `agent_plans/`. `idea`: create a new idea, with no
 * argument; the agent asks for the subject. `archive`: the done plan folder under `agent_plans/` to archive.
 */
export type AgentAction =
  { map: string } | { refine: string } | { plan: string; id: string } | { run: string } | { idea: true } | { archive: string };

/**
 * The two packages the plan-relay marketplace serves, in the marketplace order: English as `plan-relay`, the one a
 * user gets without choosing, and pt-BR as `plan-relay-pt-br`. The skill prefix follows the name.
 */
export const PLUGIN_NAMES = ['plan-relay', 'plan-relay-pt-br'] as const;

export type PluginName = (typeof PLUGIN_NAMES)[number];

/** The package for a language (the editor's, or the one a bundle was built in): any Portuguese gets pt-BR, anything else English. */
export function pluginForLanguage(language: string): PluginName {
  return /^pt(-|$)/i.test(language) ? 'plan-relay-pt-br' : 'plan-relay';
}

export function skillPrefix(name: PluginName): string {
  return `/${name}:`;
}

/** A slash command apart from its arguments: `command` is the name without its slash, `args` the rest (`''` for none). */
export interface SlashCommand {
  command: string;
  args: string;
}

/**
 * The action as a slash command to run, for a host that runs commands by name and refuses a prompt that starts with a
 * slash; `plugin` is the package (English when it is not known).
 */
export function skillCommand(action: AgentAction, plugin: PluginName = 'plan-relay'): SlashCommand {
  const skill = (name: string, args = '') => ({ command: `${skillPrefix(plugin).slice(1)}${name}`, args });
  if ('refine' in action) return skill('refine', action.refine);
  if ('map' in action) return skill('map', action.map);
  if ('plan' in action) return skill('plan', `${action.plan} ${action.id}`);
  if ('idea' in action) return skill('idea');
  if ('archive' in action) return skill('archive', action.archive);
  return skill('run', `agent_plans/${action.run}`);
}

/** The prompt for the action, the command as the person types it; `plugin` is the package (English when it is not known). */
export function skillPrompt(action: AgentAction, plugin: PluginName = 'plan-relay'): string {
  const { command, args } = skillCommand(action, plugin);
  return args ? `/${command} ${args}` : `/${command}`;
}

/**
 * The prompt for the action in the package of `language` (the bundle's, or the plan's when the host has no language of
 * its own): the text the agent's pane runs and copies, and the one the read screens put in the message box.
 */
export function languagePrompt(action: AgentAction, language: string): string {
  return skillPrompt(action, pluginForLanguage(language));
}

/**
 * A read screen of the plugin's MCP server: the plan graph, the summary of the last autopilot run, or the full steps and
 * checklist of a `human` task.
 */
export type Screen = 'graph' | 'run-summary' | 'human-task';

/** The MCP tool that draws each screen, by its short name: the agent finds the tool under the package's prefix. */
export const SCREEN_TOOLS: Readonly<Record<Screen, string>> = {
  graph: 'show_plan_graph',
  'run-summary': 'show_run_summary',
  'human-task': 'show_human_task',
};

const SCREEN_PROMPT_KEYS = {
  graph: 'screen.graphPrompt',
  'run-summary': 'screen.runSummaryPrompt',
  'human-task': 'screen.humanTaskPrompt',
} as const satisfies Record<Screen, string>;

/**
 * A short request, in `language`, to show the screen of `plan` (its folder under `agent_plans/`) with the tool named;
 * `id` is the task of a screen about one task. Plain text, never a slash command: a host that submits it as a prompt
 * refuses a text that starts with a slash.
 */
export function screenPrompt(screen: Screen, plan: string, language: string, id = ''): string {
  return stringsFor(language).t(SCREEN_PROMPT_KEYS[screen], plan, SCREEN_TOOLS[screen], id);
}

/**
 * The owner's answer to a task of the inbox: the choice of a `decision` (an option's label or the owner's own words) with
 * an optional reason, or a `human` task done.
 */
export type InboxAnswer = { choice: string; reason?: string } | { done: true };

/** Line breaks, tabs and runs of spaces as one space, trimmed: the answer travels as one line of arguments. */
function oneLine(text: string): string {
  return text.split(/\s/).filter(Boolean).join(' ');
}

/**
 * The plan skill with the plan folder, the task ID and the owner's answer after it, in the package of `language`: the
 * agent records the answer by the plan's rules and closes the task. The words around the answer come from the package's
 * string table, and the skill reads them in either language; quotes stay as typed.
 */
export function inboxAnswerCommand(plan: string, id: string, answer: InboxAnswer, language: string): SlashCommand {
  const x = stringsFor(language);
  const command = `${skillPrefix(pluginForLanguage(language)).slice(1)}plan`;
  if ('done' in answer) return { command, args: x.t('inbox.doneArgs', plan, id) };
  const choice = oneLine(answer.choice);
  const reason = oneLine(answer.reason ?? '');
  const args = reason ? x.t('inbox.answerReasonArgs', plan, id, choice, reason) : x.t('inbox.answerArgs', plan, id, choice);
  return { command, args };
}

/** The answer's command as the person would type it: what the confirmation shows and a failure notice quotes. */
export function inboxAnswerPrompt(plan: string, id: string, answer: InboxAnswer, language: string): string {
  const { command, args } = inboxAnswerCommand(plan, id, answer, language);
  return `/${command} ${args}`;
}

/** The plan skill with the plan folder and no task, which shows the plan's progress and offers the next task. */
export function openPlanPrompt(plan: string, language: string): string {
  return `${skillPrefix(pluginForLanguage(language))}plan ${plan}`;
}

/**
 * The text a read screen puts in the host's message box to run or resume a task: a phrase in `language` that names the
 * task and the plan and ends with the command the agent's pane runs. Never a bare slash command: a host may refuse
 * a screen message that starts with a slash.
 */
export function screenRunTaskPrompt(plan: string, id: string, language: string): string {
  return stringsFor(language).t('screen.runTaskPrompt', plan, id, languagePrompt({ plan, id }, language));
}

/** The text a read screen puts in the host's message box to open a plan: a phrase that ends with the plan skill command. */
export function screenOpenPlanPrompt(plan: string, language: string): string {
  return stringsFor(language).t('screen.openPlanPrompt', plan, openPlanPrompt(plan, language));
}

/**
 * The text a read screen puts in the host's message box to mark a `human` task done: a phrase that ends with the command
 * the agent's pane sends for the same answer, so the agent records it by the plan's rules and closes the task.
 */
export function screenMarkDonePrompt(plan: string, id: string, language: string): string {
  return stringsFor(language).t('screen.markDonePrompt', plan, id, inboxAnswerPrompt(plan, id, { done: true }, language));
}
