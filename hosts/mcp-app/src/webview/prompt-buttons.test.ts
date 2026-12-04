// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { languagePrompt, openPlanPrompt } from '../../../../core/panel/src/prompts.ts';
import barEn from './i18n/en.json';
import { createPromptButton, hasMessageCapability, isExecutable, openPlanText, runTaskPrompt } from './prompt-buttons.ts';

describe('hasMessageCapability', () => {
  it('true only when the host advertises message, whatever the host is', () => {
    expect(hasMessageCapability(undefined)).toBe(false);
    expect(hasMessageCapability({})).toBe(false);
    expect(hasMessageCapability({ updateModelContext: { text: {} } })).toBe(false);
    expect(hasMessageCapability({ message: { text: {} } })).toBe(true);
    expect(hasMessageCapability({ message: {} })).toBe(true);
  });
});

describe('prompt text', () => {
  it('the same text as the shared panel model, in both packages', () => {
    for (const language of ['en', 'pt-BR']) {
      expect(runTaskPrompt('recipes', 'F0-01', language)).toBe(languagePrompt({ plan: 'recipes', id: 'F0-01' }, language));
      expect(openPlanText('recipes', language)).toBe(openPlanPrompt('recipes', language));
    }
    expect(runTaskPrompt('recipes', 'F0-01', 'pt-BR')).toBe('/plan-relay-pt-br:plan recipes F0-01');
  });

  it('Run or Resume for the groups the agent pane runs', () => {
    expect(['available', 'owner', 'in-progress'].every(isExecutable)).toBe(true);
    expect(['done', 'blocked', 'draft', 'abandoned', 'invalid'].some(isExecutable)).toBe(false);
  });
});

describe('createPromptButton', () => {
  it('a host answer with isError is a failure, not a placed prompt', async () => {
    const onDone = vi.fn();
    const btn = createPromptButton({
      doc: document,
      action: 'prompt-open-plan',
      label: 'Open plan',
      text: '/plan-relay:plan recipes',
      strings: barEn,
      send: async () => ({ isError: true }),
      onDone,
    });
    btn.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(onDone).toHaveBeenCalledWith({ error: barEn['prompt.errorFallback'] });
  });
});
