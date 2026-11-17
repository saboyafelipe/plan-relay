// The closures the action buttons call, for the views' tests: every command runs and every copy works.
import type { Agent } from '../pane/actions';

export function fakeAgent(): Agent {
  return {
    run: async () => ({}),
    copy: async () => ({ isCopied: true }),
    redraw: () => undefined,
  };
}
