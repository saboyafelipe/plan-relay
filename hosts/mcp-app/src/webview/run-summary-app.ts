// Shared MCP App screen for `ui://plan-relay/run-summary.html` (`show_run_summary`). A host entry calls `bootRunSummaryApp`.
import { App } from './sdk.ts';
import { applyInlineTheme, extractInlineToolError, inlineStringsFor, resolveInlineLocale, type InlineAppOptions } from './inline-host.ts';
import { hasModelContextCapability } from './model-context.ts';
import { hasMessageCapability } from './prompt-buttons.ts';
import { asRunReviewData } from './run-review.ts';
import { asRunSummaryPayload, createRunSummaryView } from './run-summary.ts';
import { toolResultData, watchForStall } from './tool-result.ts';

const app = new App({ name: 'Plan Relay Run Summary', version: '0.1.0' }, {});

async function boot(options: InlineAppOptions): Promise<void> {
  const root = document.getElementById('ag-inline-root');
  if (!root) return;

  let canModelContext = false;
  let canServerTools = false;
  let canMessage = false;
  let lastLocale: string | undefined;

  const openFile = options.openFile;
  const view = createRunSummaryView({
    root,
    getStrings: (locale) => inlineStringsFor(locale ?? resolveInlineLocale(app, lastLocale)),
    canUpdateModelContext: () => canModelContext,
    updateModelContext: (params) => app.updateModelContext(params),
    resourceLinks: options.resourceLinks === true,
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
    ...(openFile ? { onOpenFile: (planDir: string, file: string) => openFile(app, planDir, file) } : {}),
    onRefresh: async (planName) => {
      const res = await app.callServerTool({
        name: 'show_run_summary',
        arguments: { plan: planName, locale: resolveInlineLocale(app, lastLocale) },
      });
      return asRunSummaryPayload(toolResultData(res));
    },
    canSendMessage: () => canMessage,
    sendMessage: (params) => app.sendMessage(params),
  });

  // A screen the client recreated in a stopped session may never get a result: say what to do
  // instead of loading forever. A result that arrives later still draws.
  const stall = watchForStall(() => {
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, lastLocale))['summary.stalled']);
  });

  // Register handlers before connect() so initial tool notifications are never missed.
  app.ontoolinput = ({ arguments: args }) => {
    const loc = args && typeof args.locale === 'string' ? args.locale : undefined;
    lastLocale = loc;
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, loc))['summary.loading']);
  };

  app.ontoolresult = (result) => {
    stall.settle();
    const parsed = asRunSummaryPayload(toolResultData(result));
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
  canMessage = options.promptButtons !== false && hasMessageCapability(caps);
  const ctx = app.getHostContext();
  applyInlineTheme(document, ctx);
  document.documentElement.lang = resolveInlineLocale(app, lastLocale);
}

/** Starts the run summary screen; the host entry passes what only the host can do (opening a file). */
export function bootRunSummaryApp(options: InlineAppOptions = {}): void {
  void boot(options).catch((err) => {
    const root = document.getElementById('ag-inline-root');
    if (root) {
      root.textContent = `Plan Relay summary error: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
}
