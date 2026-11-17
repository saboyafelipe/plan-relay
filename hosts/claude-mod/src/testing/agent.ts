// The closures the action buttons call, for the views' tests: every prompt is taken in and every copy works.
import type { Agent } from '../pane/actions';

export function fakeAgent(): Agent {
  return {
    submit: async (input) => ({ text: input.text }),
    copy: async () => ({ isCopied: true }),
    redraw: () => undefined,
  };
}
