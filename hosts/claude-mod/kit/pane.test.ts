// Run by `claude plugin test` through tools/mod-test.sh, never by vitest: `claude-code/testing` only exists inside the
// Claude Code binary. The kit mounts the pane the plugin's bundle draws under each surface's rules; it never paints.
import { test, expect } from 'claude-code/testing';

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const;

// A stub of the host API answers with `{ value }`; a bare value makes the engine skip the stub.
test('the empty pane draws on every surface', async ($, on) => {
  on('fs.exists', async () => ({ value: false }));
  on('fs.read', async () => ({ value: '' }));
  on('fs.list', async () => ({ value: [] }));
  on('process.run', async () => ({ value: { exitCode: 0, stdout: '', stderr: '' } }));
  on('ui.log', async () => ({ value: undefined }));

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ plugin: 'plan-relay', surface, component: 'Pane', props: {} as never, requestId: 'plan-relay' });
    expect(await ui.find({ type: 'Text', text: /Plan Relay/ })).toBeDefined();
    expect(await ui.find({ type: 'Text', text: /Now · Plans · Ideas/ })).toBeDefined();
    await ui.unmount();
  }
});
