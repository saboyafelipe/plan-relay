import { stringsFor } from '@plan-relay/i18n';
import type { AgentAction } from '@plan-relay/panel/model';
import type { PromptSubmitArgs, PromptSubmitResult } from '../mod-api';
import { settle } from '../testing/clock';
import { promptText, submitAction } from './prompt';

const en = stringsFor('en');
const pt = stringsFor('pt-BR');

/** A `submit` closure that records each call and answers what the test says, when the test says. */
function fakeSubmit() {
  const calls: PromptSubmitArgs[] = [];
  let answer: (r: PromptSubmitResult) => void = () => undefined;
  let fail: (e: unknown) => void = () => undefined;
  const submit = (input: PromptSubmitArgs) => {
    calls.push(input);
    return new Promise<PromptSubmitResult>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
  };
  return { submit, calls, answer: (r: PromptSubmitResult) => answer(r), fail: (e: unknown) => fail(e) };
}

describe('promptText', () => {
  const rows: [AgentAction, string, string][] = [
    [{ plan: 'recipes', id: 'F0-01' }, '/plan-relay:plan recipes F0-01', '/plan-relay-pt-br:plan recipes F0-01'],
    [{ run: 'recipes' }, '/plan-relay:run agent_plans/recipes', '/plan-relay-pt-br:run agent_plans/recipes'],
    [
      { refine: 'agent_plans/_ideas/soup.md' },
      '/plan-relay:refine agent_plans/_ideas/soup.md',
      '/plan-relay-pt-br:refine agent_plans/_ideas/soup.md',
    ],
    [
      { map: 'agent_plans/_ideas/soup.md' },
      '/plan-relay:map agent_plans/_ideas/soup.md',
      '/plan-relay-pt-br:map agent_plans/_ideas/soup.md',
    ],
    [{ idea: true }, '/plan-relay:idea', '/plan-relay-pt-br:idea'],
  ];

  it.each(rows)('%j: the skill of the package of the language, English and pt-BR', (action, english, portuguese) => {
    expect(promptText(action, en)).toBe(english);
    expect(promptText(action, pt)).toBe(portuguese);
  });

  it('the test language takes the English package', () => {
    expect(promptText({ idea: true }, stringsFor('x-test'))).toBe('/plan-relay:idea');
  });
});

describe('submitAction', () => {
  it('sends the prompt as the person, once, and returns before it entered', () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    submitAction(fake.submit, { plan: 'recipes', id: 'F0-01' }, en, (t) => notices.push(t));
    expect(fake.calls).toEqual([{ text: '/plan-relay:plan recipes F0-01', asUser: true }]);
    // The handler did not wait: nothing beyond clearing the old notice happened yet.
    expect(notices).toEqual([undefined]);
  });

  it('entered: no notice', async () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    submitAction(fake.submit, { run: 'recipes' }, en, (t) => notices.push(t));
    fake.answer({ text: '/plan-relay:run agent_plans/recipes' });
    await settle();
    expect(notices).toEqual([undefined]);
  });

  it('dropped (Esc, Stop): a notice with the prompt and the reason', async () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    submitAction(fake.submit, { idea: true }, pt, (t) => notices.push(t));
    fake.answer({ drop: 'interrupted' });
    await settle();
    expect(notices).toEqual([undefined, 'O prompt /plan-relay-pt-br:idea não entrou na sessão: interrupted']);
  });

  it('rejected: a notice with the error, an Error or anything else', async () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    submitAction(fake.submit, { idea: true }, en, (t) => notices.push(t));
    fake.fail(new Error('no session'));
    await settle();
    submitAction(fake.submit, { idea: true }, en, (t) => notices.push(t));
    fake.fail('gone');
    await settle();
    expect(notices).toEqual([
      undefined,
      'The prompt /plan-relay:idea could not be sent: no session',
      undefined,
      'The prompt /plan-relay:idea could not be sent: gone',
    ]);
  });
});
