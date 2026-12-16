// Antigravity entry for `ui://plan-relay/graph.html`: the shared graph screen plus the host's file opener.
// The host's panel already sends each action's prompt (or starts a session, or copies it), so the screen draws no
// prompt buttons of its own. The host reads the server's `plan-relay://` resources, so «Attach» sends the link too.
import { bootGraphApp } from '../../../mcp-app/src/webview/graph-app.ts';
import { openPlanFileInAuxPane } from './aux-pane.ts';

bootGraphApp({ openFile: openPlanFileInAuxPane, promptButtons: false, resourceLinks: true });
