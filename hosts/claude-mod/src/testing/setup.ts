// Loaded before every test file (vitest.config.mts `setupFiles`). The pane keeps a few things in module state between
// redraws: the confirmation shown, the button that gets the focus back, the notice line and the state of the last action. With `isolate: false` the
// files of a worker share one module graph, so a press whose promise settled after its file ended could leave a
// confirmation open for the next file. Each test starts with none of them.
import { beforeEach } from 'vitest';
import { clearActionState } from '../pane/action-state';
import { drawn, dropConfirmation } from '../pane/confirm';
import { clearNotice } from '../pane/notice';

beforeEach(() => {
  dropConfirmation();
  drawn();
  clearNotice();
  clearActionState();
});
