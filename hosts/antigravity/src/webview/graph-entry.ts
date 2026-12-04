// Antigravity entry for `ui://plan-relay/graph.html`: the shared graph screen plus the host's file opener.
import { bootGraphApp } from '../../../mcp-app/src/webview/graph-app.ts';
import { openPlanFileInAuxPane } from './aux-pane.ts';

bootGraphApp({ openFile: openPlanFileInAuxPane });
