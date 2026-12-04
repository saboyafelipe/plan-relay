// Antigravity entry for `ui://plan-relay/run-summary.html`: the shared run summary screen plus the host's file opener.
import { bootRunSummaryApp } from '../../../mcp-app/src/webview/run-summary-app.ts';
import { openPlanFileInAuxPane } from './aux-pane.ts';

bootRunSummaryApp({ openFile: openPlanFileInAuxPane });
