import { stringsFor } from '@plan-relay/i18n';
import { languagePrompt, screenPrompt, type AgentAction } from '@plan-relay/panel/model';
import type { CommandRunArgs, CommandRunResult, PromptSubmitArgs, PromptSubmitResult } from '../mod-api';
import { settle } from '../testing/clock';
import { askScreen, runAction, sendAnswer } from './prompt';

const en = stringsFor('en');
const pt = stringsFor('pt-BR');

/** A `run` closure that records each call and answers what the test says, when the test says. */
function fakeRun() {
  const calls: CommandRunArgs[] = [];
  let answer: (r: CommandRunResult) => void = () => undefined;
  let fail: (e: unknown) => void = () => undefined;
  const run = (input: CommandRunArgs) => {
    calls.push(input);
    return new Promise<CommandRunResult>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    });
  };
  return { run, calls, answer: (r: CommandRunResult) => answer(r), fail: (e: unknown) => fail(e) };
}

const rows: [AgentAction, string, string][] = [
  [{ plan: 'recipes', id: 'F0-01' }, '/plan-relay:plan recipes F0-01', '/plan-relay-pt-br:plan recipes F0-01'],
  [{ run: 'recipes' }, '/plan-relay:run agent_plans/recipes', '/plan-relay-pt-br:run agent_plans/recipes'],
  [
    { refine: 'agent_plans/_ideas/soup.md' },
    '/plan-relay:refine agent_plans/_ideas/soup.md',
    '/plan-relay-pt-br:refine agent_plans/_ideas/soup.md',
  ],
  [{ map: 'agent_plans/_ideas/soup.md' }, '/plan-relay:map agent_plans/_ideas/soup.md', '/plan-relay-pt-br:map agent_plans/_ideas/soup.md'],
  [{ idea: true }, '/plan-relay:idea', '/plan-relay-pt-br:idea'],
];

describe('the prompt text, from the shared panel model', () => {
  it.each(rows)('%j: the skill of the package of the bundle language, English and pt-BR', (action, english, portuguese) => {
    expect(languagePrompt(action, en.language)).toBe(english);
    expect(languagePrompt(action, pt.language)).toBe(portuguese);
  });

  it('the test language takes the English package', () => {
    expect(languagePrompt({ idea: true }, stringsFor('x-test').language)).toBe('/plan-relay:idea');
  });
});

describe('runAction', () => {
  it.each(rows)('%j: runs the skill by name with its arguments, in both packages', (action, english, portuguese) => {
    for (const [strings, typed] of [
      [en, english],
      [pt, portuguese],
    ] as const) {
      const fake = fakeRun();
      runAction(fake.run, action, strings, () => undefined);
      expect(fake.calls).toHaveLength(1);
      const { command, args = '' } = fake.calls[0] as CommandRunArgs;
      // Typed with its slash, it is the same text the VS Code panel sends.
      expect(args ? `/${command} ${args}` : `/${command}`).toBe(typed);
    }
  });

  it('runs the command once, never as a slash prompt, and returns before it ran', () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    runAction(fake.run, { plan: 'recipes', id: 'F0-01' }, en, (t) => notices.push(t));
    expect(fake.calls).toEqual([{ command: 'plan-relay:plan', args: 'recipes F0-01' }]);
    // The handler did not wait: nothing beyond clearing the old notice happened yet.
    expect(notices).toEqual([undefined]);
  });

  it('ran: no notice', async () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    runAction(fake.run, { run: 'recipes' }, en, (t) => notices.push(t));
    fake.answer({});
    await settle();
    expect(notices).toEqual([undefined]);
  });

  it('rejected: a notice with the command and the error, an Error or anything else', async () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    runAction(fake.run, { idea: true }, pt, (t) => notices.push(t));
    fake.fail(new Error('no session'));
    await settle();
    runAction(fake.run, { idea: true }, en, (t) => notices.push(t));
    fake.fail('gone');
    await settle();
    expect(notices).toEqual([
      undefined,
      'O comando /plan-relay-pt-br:idea não pôde ser executado: no session',
      undefined,
      'The command /plan-relay:idea could not be run: gone',
    ]);
  });
});

/** A `submit` closure that records each call and answers what the test says, when the test says. */
describe('sendAnswer', () => {
  it('runs the plan skill with the answer after the ID, says it was sent, and returns before it ran', () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    sendAnswer(fake.run, 'recipes', 'F0-02', { choice: 'Gas', reason: 'fast' }, en, (t) => notices.push(t));
    expect(fake.calls).toEqual([{ command: 'plan-relay:plan', args: 'recipes F0-02 answer: Gas — reason: fast' }]);
    expect(notices).toEqual([en.t('inbox.answerSent')]);
  });

  it('ran: the sent notice stays', async () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    sendAnswer(fake.run, 'recipes', 'F0-03', { done: true }, pt, (t) => notices.push(t));
    expect(fake.calls).toEqual([{ command: 'plan-relay-pt-br:plan', args: 'recipes F0-03 feita' }]);
    fake.answer({});
    await settle();
    expect(notices).toEqual([pt.t('inbox.answerSent')]);
  });

  it('rejected: a notice with the command as typed and the error, an Error or anything else', async () => {
    const fake = fakeRun();
    const notices: (string | undefined)[] = [];
    sendAnswer(fake.run, 'recipes', 'F0-03', { done: true }, en, (t) => notices.push(t));
    fake.fail(new Error('no session'));
    await settle();
    sendAnswer(fake.run, 'recipes', 'F0-02', { choice: 'Gas' }, en, (t) => notices.push(t));
    fake.fail('gone');
    await settle();
    expect(notices.filter((t) => t !== en.t('inbox.answerSent'))).toEqual([
      'The command /plan-relay:plan recipes F0-03 done could not be run: no session',
      'The command /plan-relay:plan recipes F0-02 answer: Gas could not be run: gone',
    ]);
  });
});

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

describe('askScreen', () => {
  it('submits the screen request of the shared panel model, in the bundle language, and returns before it is taken', () => {
    for (const [strings, screen] of [
      [en, 'graph'],
      [pt, 'run-summary'],
    ] as const) {
      const fake = fakeSubmit();
      const notices: (string | undefined)[] = [];
      askScreen(fake.submit, screen, 'garden-v2', strings, (t) => notices.push(t));
      expect(fake.calls).toEqual([{ text: screenPrompt(screen, 'garden-v2', strings.language) }]);
      // Sent, not yet taken: the notice says where the screen shows and that it waits for the session.
      expect(notices).toEqual([strings.t('mod.screenSent')]);
    }
  });

  it('taken: the notice stays', async () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    askScreen(fake.submit, 'graph', 'recipes', en, (t) => notices.push(t));
    fake.answer({});
    await settle();
    expect(notices).toEqual(['Asked the agent for the screen: it shows in the conversation once the session is free.']);
  });

  it('rejected or dropped by a hook: a notice with the request and why', async () => {
    const fake = fakeSubmit();
    const notices: (string | undefined)[] = [];
    askScreen(fake.submit, 'graph', 'recipes', pt, (t) => notices.push(t));
    fake.fail(new Error('no session'));
    await settle();
    askScreen(fake.submit, 'run-summary', 'recipes', en, (t) => notices.push(t));
    fake.answer({ drop: 'blocked by policy' });
    await settle();
    expect(notices.filter((_, i) => i % 2 === 1)).toEqual([
      `O pedido "${screenPrompt('graph', 'recipes', 'pt-BR')}" não foi enviado: no session`,
      `The request "${screenPrompt('run-summary', 'recipes', 'en')}" was not sent: blocked by policy`,
    ]);
  });
});
