// Shared MCP App screen for `ui://plan-relay/graph.html` (`show_plan_graph`). A host entry calls `bootGraphApp`.
import { App } from './sdk.ts';
import { applyInlineTheme, extractInlineToolError, inlineStringsFor, resolveInlineLocale, type InlineAppOptions } from './inline-host.ts';
import { hasModelContextCapability } from './model-context.ts';
import { asPlanGraphPayload, createPlanGraphView } from './plan-graph.ts';
import { hasMessageCapability } from './prompt-buttons.ts';
import { toolResultData, watchForStall } from './tool-result.ts';

const app = new App({ name: 'Plan Relay Graph', version: '0.1.0' }, {});

async function boot(options: InlineAppOptions): Promise<void> {
  const root = document.getElementById('ag-inline-root');
  if (!root) return;

  let canModelContext = false;
  let canServerTools = false;
  let canMessage = false;
  let lastLocale: string | undefined;

  const openFile = options.openFile;
  const view = createPlanGraphView({
    root,
    getStrings: (locale) => inlineStringsFor(locale ?? resolveInlineLocale(app, lastLocale)),
    canUpdateModelContext: () => canModelContext,
    updateModelContext: (params) => app.updateModelContext(params),
    resourceLinks: options.resourceLinks === true,
    canOpenFile: () => canServerTools && Boolean(openFile),
    ...(openFile ? { onOpenFile: (planDir: string, file: string) => openFile(app, planDir, file) } : {}),
    canRefresh: () => canServerTools,
    onRefresh: async (planName) => {
      const res = await app.callServerTool({
        name: 'show_plan_graph',
        arguments: { plan: planName, locale: resolveInlineLocale(app, lastLocale) },
      });
      return asPlanGraphPayload(toolResultData(res));
    },
    onCopyCommand: async (command) => {
      await navigator.clipboard?.writeText(command);
    },
    canSendMessage: () => canMessage,
    sendMessage: (params) => app.sendMessage(params),
  });

  // A screen the client recreated in a stopped session may never get a result: say what to do
  // instead of loading forever. A result that arrives later still draws.
  const stall = watchForStall(() => {
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, lastLocale))['graph.stalled']);
  });

  // Register handlers before connect() so initial tool notifications are never missed.
  app.ontoolinput = ({ arguments: args }) => {
    const loc = args && typeof args.locale === 'string' ? args.locale : undefined;
    lastLocale = loc;
    view.setLoading(inlineStringsFor(resolveInlineLocale(app, loc))['graph.loading']);
  };

  app.ontoolresult = (result) => {
    stall.settle();
    const parsed = asPlanGraphPayload(toolResultData(result));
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
  canMessage = options.promptButtons !== false && hasMessageCapability(caps);
  const ctx = app.getHostContext();
  applyInlineTheme(document, ctx);
  document.documentElement.lang = resolveInlineLocale(app, lastLocale);
}

/** Starts the graph screen; the host entry passes what only the host can do (opening a file). */
export function bootGraphApp(options: InlineAppOptions = {}): void {
  void boot(options).catch((err) => {
    const root = document.getElementById('ag-inline-root');
    if (root) {
      root.textContent = `Plan Relay graph error: ${err instanceof Error ? err.message : String(err)}`;
    }
  });
}
