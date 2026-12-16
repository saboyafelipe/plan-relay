// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { languagePrompt, openPlanPrompt, screenOpenPlanPrompt, screenRunTaskPrompt } from '../../../../core/panel/src/prompts.ts';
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
  it('a phrase that quotes the command of the shared panel model, in both packages', () => {
    for (const language of ['en', 'pt-BR']) {
      expect(runTaskPrompt('recipes', 'F0-01', language)).toBe(screenRunTaskPrompt('recipes', 'F0-01', language));
      expect(runTaskPrompt('recipes', 'F0-01', language)).toContain(languagePrompt({ plan: 'recipes', id: 'F0-01' }, language));
      expect(openPlanText('recipes', language)).toBe(screenOpenPlanPrompt('recipes', language));
      expect(openPlanText('recipes', language)).toContain(openPlanPrompt('recipes', language));
    }
    expect(runTaskPrompt('recipes', 'F0-01', 'pt-BR')).toBe(
      'Execute a task F0-01 do plano "recipes": /plan-relay-pt-br:plan recipes F0-01',
    );
  });

  it('never starts with a slash: the Claude host refuses such a message', () => {
    expect(runTaskPrompt('recipes', 'F0-01', 'en').startsWith('/')).toBe(false);
    expect(openPlanText('recipes', 'en').startsWith('/')).toBe(false);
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

  async function pressWith(send: () => Promise<unknown>): Promise<unknown> {
    const onDone = vi.fn();
    const btn = createPromptButton({
      doc: document,
      action: 'prompt-open-plan',
      label: 'Open plan',
      text: 'Open the plan "recipes": /plan-relay:plan recipes',
      strings: barEn,
      send,
      onDone,
    });
    btn.click();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    return onDone.mock.calls[0]?.[0];
  }

  it('an isError answer with a text shows the host reason', async () => {
    const res = { isError: true, content: [{ type: 'text', text: 'the message box could not take the text' }] };
    expect(await pressWith(async () => res)).toEqual({ error: 'the message box could not take the text' });
  });

  // A host may reject with a JSON-RPC error object or a bare value instead of an Error: that is the case under test.
  it('a rejection that is a plain object with a message shows that message', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    expect(await pressWith(() => Promise.reject({ code: -32603, message: 'unusable' }))).toEqual({ error: 'unusable' });
  });

  it('a rejection with no message keeps the fallback', async () => {
    expect(await pressWith(() => Promise.reject(new Error('')))).toEqual({ error: barEn['prompt.errorFallback'] });
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    expect(await pressWith(() => Promise.reject('nope'))).toEqual({ error: barEn['prompt.errorFallback'] });
  });
});
