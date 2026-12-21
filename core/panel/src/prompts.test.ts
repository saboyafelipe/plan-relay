import { describe, expect, it } from 'vitest';
import {
  inboxAnswerCommand,
  inboxAnswerPrompt,
  languagePrompt,
  openPlanPrompt,
  screenMarkDonePrompt,
  screenOpenPlanPrompt,
  screenPrompt,
  screenRunTaskPrompt,
  skillCommand,
  skillPrompt,
  PLUGIN_NAMES,
  SCREEN_TOOLS,
  pluginForLanguage,
  skillPrefix,
  type AgentAction,
} from './prompts';

// Each action in both packages: the text the agent's pane runs and copies, and the one the read screens put in the
// message box, from this one source.
const byLanguage: [AgentAction, string, string][] = [
  [{ plan: 'recipes', id: 'F0-01' }, '/plan-relay:plan recipes F0-01', '/plan-relay-pt-br:plan recipes F0-01'],
  [{ run: 'recipes' }, '/plan-relay:run agent_plans/recipes', '/plan-relay-pt-br:run agent_plans/recipes'],
  [
    { refine: 'agent_plans/_ideas/soup.md' },
    '/plan-relay:refine agent_plans/_ideas/soup.md',
    '/plan-relay-pt-br:refine agent_plans/_ideas/soup.md',
  ],
  [{ map: 'agent_plans/_ideas/soup.md' }, '/plan-relay:map agent_plans/_ideas/soup.md', '/plan-relay-pt-br:map agent_plans/_ideas/soup.md'],
  [{ idea: true }, '/plan-relay:idea', '/plan-relay-pt-br:idea'],
  [{ archive: 'demo' }, '/plan-relay:archive demo', '/plan-relay-pt-br:archive demo'],
];

describe('languagePrompt', () => {
  it.each(byLanguage)('%j: the skill of the package of the language, English and pt-BR', (action, english, portuguese) => {
    expect(languagePrompt(action, 'en')).toBe(english);
    expect(languagePrompt(action, 'pt-BR')).toBe(portuguese);
  });

  it('a language that is not Portuguese takes the English package', () => {
    expect(languagePrompt({ idea: true }, 'x-test')).toBe('/plan-relay:idea');
  });
});

describe('openPlanPrompt', () => {
  it('the plan skill with the plan folder and no ID, in the package of the language', () => {
    expect(openPlanPrompt('recipes', 'en')).toBe('/plan-relay:plan recipes');
    expect(openPlanPrompt('recipes', 'pt-BR')).toBe('/plan-relay-pt-br:plan recipes');
  });
});

describe('screenPrompt', () => {
  it('asks for the graph by the short tool name and the plan, in English and pt-BR', () => {
    expect(screenPrompt('graph', 'recipes', 'en')).toBe('Show the dependency graph of the plan "recipes" with the show_plan_graph tool.');
    expect(screenPrompt('graph', 'recipes', 'pt-BR')).toBe(
      'Mostre o grafo de dependências do plano "recipes" com a ferramenta show_plan_graph.',
    );
  });

  it('asks for the run summary by the short tool name and the plan, in English and pt-BR', () => {
    expect(screenPrompt('run-summary', 'recipes', 'en')).toBe(
      'Show the summary of the last autopilot run of the plan "recipes" with the show_run_summary tool.',
    );
    expect(screenPrompt('run-summary', 'recipes', 'pt-BR')).toBe(
      'Mostre o resumo da última corrida do piloto do plano "recipes" com a ferramenta show_run_summary.',
    );
  });

  it('keeps a plan name with hyphens whole, and never starts with a slash', () => {
    const text = screenPrompt('graph', 'garden-v2-beta', 'en');
    expect(text).toContain('"garden-v2-beta"');
    expect(text.startsWith('/')).toBe(false);
    expect(screenPrompt('run-summary', 'garden-v2-beta', 'pt-BR')).toContain('"garden-v2-beta"');
  });

  it('names the tool even in a language with no table of its own', () => {
    expect(screenPrompt('graph', 'recipes', 'fr')).toContain('show_plan_graph');
  });

  it('asks for the full steps of a human task by the tool name, the task ID and the plan, in English and pt-BR', () => {
    expect(SCREEN_TOOLS['human-task']).toBe('show_human_task');
    expect(screenPrompt('human-task', 'recipes', 'en', 'F0-04')).toBe(
      'Show the full steps of the task F0-04 of the plan "recipes" with the show_human_task tool.',
    );
    expect(screenPrompt('human-task', 'recipes', 'pt-BR', 'F0-04')).toBe(
      'Mostre os passos completos da task F0-04 do plano "recipes" com a ferramenta show_human_task.',
    );
    expect(screenPrompt('human-task', 'recipes', 'en', 'F0-04').startsWith('/')).toBe(false);
  });
});

describe('screenRunTaskPrompt and screenOpenPlanPrompt', () => {
  it('a phrase that names the task and quotes the slash command, in English and pt-BR', () => {
    expect(screenRunTaskPrompt('recipes', 'F0-01', 'en')).toBe('Run the task F0-01 of the plan "recipes": /plan-relay:plan recipes F0-01');
    expect(screenRunTaskPrompt('recipes', 'F0-01', 'pt-BR')).toBe(
      'Execute a task F0-01 do plano "recipes": /plan-relay-pt-br:plan recipes F0-01',
    );
  });

  it('a phrase that names the plan and quotes the slash command, in English and pt-BR', () => {
    expect(screenOpenPlanPrompt('recipes', 'en')).toBe('Open the plan "recipes": /plan-relay:plan recipes');
    expect(screenOpenPlanPrompt('recipes', 'pt-BR')).toBe('Abra o plano "recipes": /plan-relay-pt-br:plan recipes');
  });

  it('never starts with a slash, and ends with the command the agent pane runs', () => {
    for (const language of ['en', 'pt-BR', 'fr']) {
      const run = screenRunTaskPrompt('garden-v2-beta', 'F1-02.3', language);
      const open = screenOpenPlanPrompt('garden-v2-beta', language);
      expect(run.startsWith('/')).toBe(false);
      expect(open.startsWith('/')).toBe(false);
      expect(run.endsWith(languagePrompt({ plan: 'garden-v2-beta', id: 'F1-02.3' }, language))).toBe(true);
      expect(open.endsWith(openPlanPrompt('garden-v2-beta', language))).toBe(true);
    }
  });
});

describe('screenMarkDonePrompt', () => {
  it('a phrase that names the task and ends with the command the pane sends for a human task done', () => {
    expect(screenMarkDonePrompt('recipes', 'F0-04', 'en')).toBe(
      'Mark the task F0-04 of the plan "recipes" as done: /plan-relay:plan recipes F0-04 done',
    );
    expect(screenMarkDonePrompt('recipes', 'F0-04', 'pt-BR')).toBe(
      'Dê por feita a task F0-04 do plano "recipes": /plan-relay-pt-br:plan recipes F0-04 feita',
    );
    for (const language of ['en', 'pt-BR', 'fr']) {
      const text = screenMarkDonePrompt('recipes', 'F0-04', language);
      expect(text.startsWith('/')).toBe(false);
      expect(text.endsWith(inboxAnswerPrompt('recipes', 'F0-04', { done: true }, language))).toBe(true);
    }
  });
});

describe('inboxAnswerCommand', () => {
  it('a decision answer: the plan skill of the package, the plan, the ID, the choice and the reason', () => {
    expect(inboxAnswerCommand('recipes', 'F0-02', { choice: 'Gas', reason: 'it is fast' }, 'en')).toEqual({
      command: 'plan-relay:plan',
      args: 'recipes F0-02 answer: Gas — reason: it is fast',
    });
    expect(inboxAnswerCommand('recipes', 'F0-02', { choice: 'Gás', reason: 'é rápido' }, 'pt-BR')).toEqual({
      command: 'plan-relay-pt-br:plan',
      args: 'recipes F0-02 resposta: Gás — motivo: é rápido',
    });
  });

  it('no reason, or a blank one: the choice alone', () => {
    expect(inboxAnswerCommand('recipes', 'F0-02', { choice: 'Gas' }, 'en').args).toBe('recipes F0-02 answer: Gas');
    expect(inboxAnswerCommand('recipes', 'F0-02', { choice: 'Gás', reason: ' \n ' }, 'pt-BR').args).toBe('recipes F0-02 resposta: Gás');
  });

  it('a human task done', () => {
    expect(inboxAnswerCommand('recipes', 'F0-03', { done: true }, 'en')).toEqual({
      command: 'plan-relay:plan',
      args: 'recipes F0-03 done',
    });
    expect(inboxAnswerCommand('recipes', 'F0-03', { done: true }, 'pt-BR')).toEqual({
      command: 'plan-relay-pt-br:plan',
      args: 'recipes F0-03 feita',
    });
  });

  it('line breaks and runs of spaces become one space, quotes stay as typed', () => {
    const { args } = inboxAnswerCommand('recipes', 'F0-02', { choice: '  Keep "both"\n ovens ', reason: 'line one\r\n\tline "two"' }, 'en');
    expect(args).toBe('recipes F0-02 answer: Keep "both" ovens — reason: line one line "two"');
    expect(args).not.toMatch(/[\r\n\t]/);
  });

  it('a language with no table answers in English, with the English package', () => {
    expect(inboxAnswerCommand('recipes', 'F0-03', { done: true }, 'fr')).toEqual({
      command: 'plan-relay:plan',
      args: 'recipes F0-03 done',
    });
  });
});

describe('inboxAnswerPrompt', () => {
  it('the command as the person would type it', () => {
    expect(inboxAnswerPrompt('recipes', 'F0-02', { choice: 'Gas' }, 'en')).toBe('/plan-relay:plan recipes F0-02 answer: Gas');
    expect(inboxAnswerPrompt('recipes', 'F0-03', { done: true }, 'pt-BR')).toBe('/plan-relay-pt-br:plan recipes F0-03 feita');
  });
});

describe('skillPrompt', () => {
  it('map: the map skill with the .md relative to the workspace folder', () => {
    expect(skillPrompt({ map: 'docs/PLANO-X.md' })).toBe('/plan-relay:map docs/PLANO-X.md');
  });

  it('refine: the refine skill with the idea file; map accepts the same file', () => {
    expect(skillPrompt({ refine: 'agent_plans/_ideas/minha-ideia.md' })).toBe('/plan-relay:refine agent_plans/_ideas/minha-ideia.md');
    expect(skillPrompt({ map: 'agent_plans/_ideas/minha-ideia.md' })).toBe('/plan-relay:map agent_plans/_ideas/minha-ideia.md');
  });

  it('plan: the plan skill with the plan folder and the ID (subtasks with the full ID)', () => {
    expect(skillPrompt({ plan: 'build-harness', id: 'F1-03' })).toBe('/plan-relay:plan build-harness F1-03');
    expect(skillPrompt({ plan: 'site-de-receitas', id: 'F4-04.1.2' })).toBe('/plan-relay:plan site-de-receitas F4-04.1.2');
  });

  it('run: the run skill with the plan folder from the root', () => {
    expect(skillPrompt({ run: 'site-de-receitas' })).toBe('/plan-relay:run agent_plans/site-de-receitas');
  });

  it('with the pt-BR package installed: the prefix of plan-relay-pt-br', () => {
    expect(skillPrompt({ plan: 'site-de-receitas', id: 'F1-03' }, 'plan-relay-pt-br')).toBe(
      '/plan-relay-pt-br:plan site-de-receitas F1-03',
    );
    expect(skillPrompt({ run: 'site-de-receitas' }, 'plan-relay-pt-br')).toBe('/plan-relay-pt-br:run agent_plans/site-de-receitas');
    expect(skillPrompt({ idea: true }, 'plan-relay-pt-br')).toBe('/plan-relay-pt-br:idea');
  });
});

describe('skillCommand', () => {
  const actions: AgentAction[] = [
    { map: 'docs/PLANO-X.md' },
    { refine: 'agent_plans/_ideas/minha-ideia.md' },
    { plan: 'site-de-receitas', id: 'F4-04.1.2' },
    { run: 'site-de-receitas' },
    { idea: true },
  ];

  it('the skill without its slash and the arguments apart, in both packages', () => {
    expect(skillCommand({ plan: 'build-harness', id: 'F1-03' })).toEqual({ command: 'plan-relay:plan', args: 'build-harness F1-03' });
    expect(skillCommand({ run: 'site-de-receitas' }, 'plan-relay-pt-br')).toEqual({
      command: 'plan-relay-pt-br:run',
      args: 'agent_plans/site-de-receitas',
    });
    expect(skillCommand({ idea: true })).toEqual({ command: 'plan-relay:idea', args: '' });
  });

  it.each(actions)('%j: typed as a slash command, it is the prompt', (action) => {
    for (const plugin of PLUGIN_NAMES) {
      const { command, args } = skillCommand(action, plugin);
      expect(args ? `/${command} ${args}` : `/${command}`).toBe(skillPrompt(action, plugin));
    }
  });
});

describe('plugin names', () => {
  it('English is plan-relay, pt-BR is plan-relay-pt-br, and the skill prefix follows the name', () => {
    expect(PLUGIN_NAMES).toEqual(['plan-relay', 'plan-relay-pt-br']);
    expect(skillPrefix('plan-relay')).toBe('/plan-relay:');
    expect(skillPrefix('plan-relay-pt-br')).toBe('/plan-relay-pt-br:');
  });

  it('a language picks the package: any Portuguese gets pt-BR, anything else English', () => {
    expect(pluginForLanguage('pt-BR')).toBe('plan-relay-pt-br');
    expect(pluginForLanguage('pt')).toBe('plan-relay-pt-br');
    expect(pluginForLanguage('en')).toBe('plan-relay');
    expect(pluginForLanguage('x-test')).toBe('plan-relay');
  });
});
