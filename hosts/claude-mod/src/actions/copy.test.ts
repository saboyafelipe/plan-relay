import { stringsFor } from '@plan-relay/i18n';
import type { UiCopyArgs, UiCopyResult } from '../mod-api';
import { settle } from '../testing/clock';
import { copyAction } from './copy';

const en = stringsFor('en');

function fakeCopy(answer: UiCopyResult | Error) {
  const calls: UiCopyArgs[] = [];
  const copy = async (args: UiCopyArgs): Promise<UiCopyResult> => {
    calls.push(args);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { copy, calls };
}

describe('copyAction', () => {
  it('copies the command of the action on the surface of the press, and says it was copied', async () => {
    const fake = fakeCopy({ isCopied: true });
    const notices: (string | undefined)[] = [];
    copyAction(fake.copy, { run: 'recipes' }, en, 'desktop', (t) => notices.push(t));
    expect(fake.calls).toEqual([{ text: '/plan-relay:run agent_plans/recipes', surface: 'desktop' }]);
    await settle();
    expect(notices).toEqual([undefined, 'The command was copied.']);
  });

  it('not copied: a notice with the reason', async () => {
    const fake = fakeCopy({ isCopied: false, reason: 'no-clipboard' });
    const notices: (string | undefined)[] = [];
    copyAction(fake.copy, { plan: 'recipes', id: 'F0-01' }, stringsFor('pt-BR'), 'terminal', (t) => notices.push(t));
    expect(fake.calls[0]?.text).toBe('/plan-relay-pt-br:plan recipes F0-01');
    await settle();
    expect(notices).toEqual([undefined, 'O comando não foi copiado: no-clipboard']);
  });

  it('rejected: a notice with the error', async () => {
    const fake = fakeCopy(new Error('detached'));
    const notices: (string | undefined)[] = [];
    copyAction(fake.copy, { run: 'recipes' }, en, 'terminal', (t) => notices.push(t));
    await settle();
    expect(notices).toEqual([undefined, 'The command was not copied: detached']);
  });
});
