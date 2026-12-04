// MCP App entrypoint for `ui://plan-relay/run-summary.html` (`show_run_summary`).
import { App } from '../../../mcp-app/src/webview/sdk.ts';
import { applyInlineTheme, extractInlineToolError, inlineStringsFor, openPlanFileViaHost, resolveInlineLocale } from './inline-host.ts';
import { hasModelContextCapability } from './model-context.ts';
import { asRunReviewData } from './run-review.ts';
import { asRunSummaryPayload, createRunSummaryView } from './run-summary.ts';

const app = new App({ name: 'Plan Relay Run Summary', version: '0.1.0' }, {});

async function boot(): Promise<void> {
  const root = document.getElementById('ag-inline-root');
  if (!root) return;

  let canModelContext = false;
  let canServerTools = false;
  let lastLocale: string | undefined;

  const view = createRunSummaryView({
    root,
    getStrings: (locale) => inlineStringsFor(locale ?? resolveInlineLocale(app, lastLocale)),
    canUpdateModelContext: () => canModelContext,
    updateModelContext: (params) => app.updateModelContext(params),
    canCallTools: () => canServerTools,
    onReviewDecision: async ({ plan, decisionId, status, journalFile }) => {
      const res = await app.callServerTool({
        name: 'pr_review_autopilot_decision',
        arguments: {
          plan,
          decisionId,
          status,
          ...(journalFile ? { journalFile } : {}),
          locale: resolveInlineLocale(app, lastLocale),
        },
      });
      if (res.isError) {
        const strings = inlineStringsFor(resolveInlineLocale(app, lastLocale));
        throw new Error(extractInlineToolError(res, strings['summary.errorFallback']));
      }
      const reviewData = asRunReviewData(res.structuredContent);
      return reviewData ? { decisions: reviewData.autopilotDecisions } : undefined;
    },
    onOpenFile: (planDir, file) => openPlanFileViaHost(app, planDir, file),
    onRefresh: async (planName) => {
      const res = await app.callServerTool({
        name: 'show_run_summary',
        arguments: { plan: planName, locale: resolveInlineLocale(app, lastLocale) },
      });
      return asRunSummaryPayload(res.structuredContent);
    },
  });

  // Register handlers before connect() so initial tool notifications are never missed.
  app.ontoolinput = ({ arguments: args }) => {
    const loc = args && typeof args.locale === 'string' ? args.locale : undefined;
    lastLocale = loc;
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, loc))['summary.loading']);
  };

  app.ontoolresult = (result) => {
    const parsed = asRunSummaryPayload(result.structuredContent);
    if (parsed) {
      lastLocale = parsed.locale || parsed.language;
      document.documentElement.lang = lastLocale;
      view.setData(parsed);
      return;
    }
    if (result.isError) {
      const strings = inlineStringsFor(resolveInlineLocale(app, lastLocale));
      view.setError(extractInlineToolError(result, strings['summary.errorFallback']));
    }
  };

  app.onhostcontextchanged = (ctx) => {
    applyInlineTheme(document, ctx);
    document.documentElement.lang = resolveInlineLocale(app, lastLocale);
  };

  await app.connect();
  const caps = app.getHostCapabilities();
  canModelContext = hasModelContextCapability(caps);
  canServerTools = Boolean(caps?.serverTools);
  const ctx = app.getHostContext();
  applyInlineTheme(document, ctx);
  document.documentElement.lang = resolveInlineLocale(app, lastLocale);
}

void boot().catch((err) => {
  const root = document.getElementById('ag-inline-root');
  if (root) {
    root.textContent = `Plan Relay summary error: ${err instanceof Error ? err.message : String(err)}`;
  }
});
