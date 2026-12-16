import { registerFor } from './index';

type Handler = (...args: unknown[]) => unknown;

/** What `on` returns: a registration whose `.catch` these tests do not use. */
const registration = { catch: () => undefined };

/** Runs the `session.start` hook of a register and returns the description it gave the slash command. */
async function commandDescription(language?: string): Promise<string> {
  let start: Handler | undefined;
  registerFor((event: string, ...rest: unknown[]) => {
    if (event === 'session.start') start = rest[rest.length - 1] as Handler;
    return registration;
  }, language);
  let description = '';
  const $ = {
    fs: { exists: () => Promise.resolve(false) },
    ui: { log: () => undefined },
    command: {
      register: (command: { description: string }) => {
        description = command.description;
        return Promise.resolve();
      },
    },
  };
  await start?.($, { surface: 'terminal' }, (e: unknown) => e);
  return description;
}

describe('the hooks module entry', () => {
  it('hooks the events of the pane', () => {
    const events: string[] = [];
    registerFor((event: string) => {
      events.push(event);
      return registration;
    });
    expect(events).toEqual([
      'session.start',
      'session.attach',
      'command.run',
      'ui.render',
      'ui.render',
      'ui.close',
      'turn.complete',
      'tool.call',
    ]);
  });

  it('gives each language its own table, English by default', async () => {
    const english = await commandDescription();
    const portuguese = await commandDescription('pt-BR');
    expect(english).not.toBe('');
    expect(portuguese).not.toBe('');
    expect(portuguese).not.toBe(english);
  });
});
