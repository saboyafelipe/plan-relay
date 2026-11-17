// The Claude Code prompts for each panel action: the plugin's skills with the prefix of the package. Shared by every
// host that asks the agent for work (the VS Code panel and the Claude Code pane), so the text has one source. Pure.

/**
 * What the panel asks of the agent. `map`: the `.md` to map (a general plan or an idea), relative to the workspace
 * folder (with `/`). `refine`: the idea file to refine, with the same relative path. `plan`: the plan folder under
 * `agent_plans/` and the task ID. `run`: the plan folder under `agent_plans/`. `idea`: create a new idea, with no
 * argument; the agent asks for the subject.
 */
export type AgentAction = { map: string } | { refine: string } | { plan: string; id: string } | { run: string } | { idea: true };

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

/** The prompt for the action; `plugin` is the package (English when it is not known). */
export function claudeCodePrompt(action: AgentAction, plugin: PluginName = 'plan-relay'): string {
  const prefix = skillPrefix(plugin);
  if ('refine' in action) return `${prefix}refine ${action.refine}`;
  if ('map' in action) return `${prefix}map ${action.map}`;
  if ('plan' in action) return `${prefix}plan ${action.plan} ${action.id}`;
  if ('idea' in action) return `${prefix}idea`;
  return `${prefix}run agent_plans/${action.run}`;
}
