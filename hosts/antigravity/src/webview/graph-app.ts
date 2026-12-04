// MCP App entrypoint for `ui://plan-relay/graph.html` (`show_plan_graph`).
import { App } from '../../../mcp-app/src/webview/sdk.ts';
import { applyInlineTheme, extractInlineToolError, inlineStringsFor, openPlanFileViaHost, resolveInlineLocale } from './inline-host.ts';
import { hasModelContextCapability } from './model-context.ts';
import { asPlanGraphPayload, createPlanGraphView } from './plan-graph.ts';

const app = new App({ name: 'Plan Relay Graph', version: '0.1.0' }, {});

async function boot(): Promise<void> {
  const root = document.getElementById('ag-inline-root');
  if (!root) return;

  let canModelContext = false;
  let canServerTools = false;
  let lastLocale: string | undefined;

  const view = createPlanGraphView({
    root,
    getStrings: (locale) => inlineStringsFor(locale ?? resolveInlineLocale(app, lastLocale)),
    canUpdateModelContext: () => canModelContext,
    updateModelContext: (params) => app.updateModelContext(params),
    canOpenFile: () => canServerTools,
    onOpenFile: (planDir, file) => openPlanFileViaHost(app, planDir, file),
    canRefresh: () => canServerTools,
    onRefresh: async (planName) => {
      const res = await app.callServerTool({
        name: 'show_plan_graph',
        arguments: { plan: planName, locale: resolveInlineLocale(app, lastLocale) },
      });
      return asPlanGraphPayload(res.structuredContent);
    },
    onCopyCommand: async (command) => {
      await navigator.clipboard?.writeText(command);
    },
  });

  // Register handlers before connect() so initial tool notifications are never missed.
  app.ontoolinput = ({ arguments: args }) => {
    const loc = args && typeof args.locale === 'string' ? args.locale : undefined;
    lastLocale = loc;
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, loc))['graph.loading']);
  };

  app.ontoolresult = (result) => {
    const parsed = asPlanGraphPayload(result.structuredContent);
    if (parsed) {
      lastLocale = parsed.locale || parsed.language;
      document.documentElement.lang = lastLocale;
      view.setData(parsed);
      return;
    }
    if (result.isError) {
      const strings = inlineStringsFor(resolveInlineLocale(app, lastLocale));
      view.setError(extractInlineToolError(result, strings['graph.empty']));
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
    root.textContent = `Plan Relay graph error: ${err instanceof Error ? err.message : String(err)}`;
  }
});
