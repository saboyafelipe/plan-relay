import { describe, expect, it } from 'vitest';
import { skillCommand, skillPrompt, PLUGIN_NAMES, pluginForLanguage, skillPrefix, type AgentAction } from './prompts';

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
