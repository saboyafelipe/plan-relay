// Antigravity entry for `ui://plan-relay/run-summary.html`: the shared run summary screen plus the host's file opener.
// The host's panel already sends each action's prompt (or starts a session, or copies it), so the screen draws no
// prompt buttons of its own. The host reads the server's `plan-relay://` resources, so «Attach» sends the link too.
import { bootRunSummaryApp } from '../../../mcp-app/src/webview/run-summary-app.ts';
import { openPlanFileInAuxPane } from './aux-pane.ts';

bootRunSummaryApp({ openFile: openPlanFileInAuxPane, promptButtons: false, resourceLinks: true });
