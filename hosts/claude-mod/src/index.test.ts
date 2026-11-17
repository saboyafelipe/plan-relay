import { register } from './index';

describe('the hooks module entry', () => {
  it('exports register(on), which hooks the four events of the pane', () => {
    const events: string[] = [];
    register((event: string) => {
      events.push(event);
    });
    expect(events).toEqual(['session.start', 'session.attach', 'command.run', 'ui.render']);
  });
});
