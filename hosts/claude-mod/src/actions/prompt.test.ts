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

/** A report that records what it was told. */
function fakeReport() {
  const told: string[] = [];
  return { told, report: { sent: () => told.push('sent'), dropped: (why: string) => told.push(`dropped: ${why}`) } };
}

describe('runAction', () => {
  it.each(rows)('%j: runs the skill by name with its arguments, in both packages', (action, english, portuguese) => {
    for (const [strings, typed] of [
      [en, english],
      [pt, portuguese],
    ] as const) {
      const fake = fakeRun();
      runAction(fake.run, action, strings, fakeReport().report);
      expect(fake.calls).toHaveLength(1);
      const { command, args = '' } = fake.calls[0] as CommandRunArgs;
      // Typed with its slash, it is the same text the VS Code panel sends.
      expect(args ? `/${command} ${args}` : `/${command}`).toBe(typed);
    }
  });

  it('runs the command once, never as a slash prompt, and returns before it ran: nothing is told yet', () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    runAction(fake.run, { plan: 'recipes', id: 'F0-01' }, en, report);
    expect(fake.calls).toEqual([{ command: 'plan-relay:plan', args: 'recipes F0-01' }]);
    expect(told).toEqual([]);
  });

  it('ran: sent', async () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    runAction(fake.run, { run: 'recipes' }, en, report);
    fake.answer({});
    await settle();
    expect(told).toEqual(['sent']);
  });

  it('rejected: dropped with the error, an Error or anything else', async () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    runAction(fake.run, { idea: true }, pt, report);
    fake.fail(new Error('no session'));
    await settle();
    runAction(fake.run, { idea: true }, en, report);
    fake.fail('gone');
    await settle();
    expect(told).toEqual(['dropped: no session', 'dropped: gone']);
  });
});

describe('sendAnswer', () => {
  it('runs the plan skill with the answer after the ID and returns before it ran', () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    sendAnswer(fake.run, 'recipes', 'F0-02', { choice: 'Gas', reason: 'fast' }, en, report);
    expect(fake.calls).toEqual([{ command: 'plan-relay:plan', args: 'recipes F0-02 answer: Gas — reason: fast' }]);
    expect(told).toEqual([]);
  });

  it('ran: sent', async () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    sendAnswer(fake.run, 'recipes', 'F0-03', { done: true }, pt, report);
    expect(fake.calls).toEqual([{ command: 'plan-relay-pt-br:plan', args: 'recipes F0-03 feita' }]);
    fake.answer({});
    await settle();
    expect(told).toEqual(['sent']);
  });

  it('rejected: dropped with the error, an Error or anything else', async () => {
    const fake = fakeRun();
    const { told, report } = fakeReport();
    sendAnswer(fake.run, 'recipes', 'F0-03', { done: true }, en, report);
    fake.fail(new Error('no session'));
    await settle();
    sendAnswer(fake.run, 'recipes', 'F0-02', { choice: 'Gas' }, en, report);
    fake.fail('gone');
    await settle();
    expect(told).toEqual(['dropped: no session', 'dropped: gone']);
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
      const { told, report } = fakeReport();
      askScreen(fake.submit, screen, 'garden-v2', strings, report);
      expect(fake.calls).toEqual([{ text: screenPrompt(screen, 'garden-v2', strings.language) }]);
      expect(told).toEqual([]);
    }
  });

  it('asks for the full steps of a human task with its ID', () => {
    const fake = fakeSubmit();
    const { report } = fakeReport();
    askScreen(fake.submit, 'human-task', 'recipes', pt, report, 'F0-04');
    expect(fake.calls).toEqual([{ text: screenPrompt('human-task', 'recipes', 'pt-BR', 'F0-04') }]);
    expect(fake.calls[0]!.text).toContain('F0-04');
  });

  it('taken: sent', async () => {
    const fake = fakeSubmit();
    const { told, report } = fakeReport();
    askScreen(fake.submit, 'graph', 'recipes', en, report);
    fake.answer({});
    await settle();
    expect(told).toEqual(['sent']);
  });

  it('rejected or dropped by a hook: dropped with why', async () => {
    const fake = fakeSubmit();
    const { told, report } = fakeReport();
    askScreen(fake.submit, 'graph', 'recipes', pt, report);
    fake.fail(new Error('no session'));
    await settle();
    askScreen(fake.submit, 'run-summary', 'recipes', en, report);
    fake.answer({ drop: 'blocked by policy' });
    await settle();
    expect(told).toEqual(['dropped: no session', 'dropped: blocked by policy']);
  });
});
