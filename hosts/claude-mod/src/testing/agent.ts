// The closures the action buttons call, for the views' tests: every command runs, every copy works, every script exits 0,
// over an empty file system unless the test gives one.
import type { Agent } from '../pane/actions';
import { ROOT } from './dollar';
import { memoryFs } from './fs';

export function fakeAgent(over: Partial<Agent> = {}): Agent {
  return {
    run: async () => ({}),
    submit: async () => ({}),
    surface: 'terminal',
    copy: async () => ({ isCopied: true }),
    redraw: () => undefined,
    exec: async () => ({ exitCode: 0, stdout: '', stderr: '' }),
    root: async () => ROOT,
    fs: memoryFs({}),
    reload: () => undefined,
    ...over,
  };
}
