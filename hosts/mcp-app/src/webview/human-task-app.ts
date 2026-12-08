// MCP App screen for `ui://plan-relay/human-task.html` (`show_human_task`). The host entry calls `bootHumanTaskApp`.
import { App } from './sdk.ts';
import { applyInlineTheme, extractInlineToolError, inlineStringsFor, resolveInlineLocale, type InlineAppOptions } from './inline-host.ts';
import { asHumanTaskPayload, createHumanTaskView } from './human-task.ts';
import { hasMessageCapability } from './prompt-buttons.ts';
import { toolResultData, watchForStall } from './tool-result.ts';

const app = new App({ name: 'Plan Relay Human Task', version: '0.1.0' }, {});

async function boot(options: InlineAppOptions): Promise<void> {
  const root = document.getElementById('ag-inline-root');
  if (!root) return;

  let canMessage = false;
  let lastLocale: string | undefined;
  const strings = () => inlineStringsFor(resolveInlineLocale(app, lastLocale));

  const openFile = options.openFile;
  const view = createHumanTaskView({
    root,
    getStrings: (locale) => inlineStringsFor(locale ?? resolveInlineLocale(app, lastLocale)),
    canSendMessage: () => canMessage,
    sendMessage: (params) => app.sendMessage(params),
    onCopyCommand: async (command) => {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(command);
    },
    ...(openFile ? { onOpenFile: (planDir: string, file: string) => openFile(app, planDir, file) } : {}),
  });

  // A screen the client recreated in a stopped session may never get a result: say what to do
  // instead of loading forever. A result that arrives later still draws.
  const stall = watchForStall(() => view.setLoading(strings()['human.stalled']));

  // Register handlers before connect() so initial tool notifications are never missed.
  app.ontoolinput = ({ arguments: args }) => {
    lastLocale = args && typeof args.locale === 'string' ? args.locale : undefined;
    view.setLoading(strings()['human.loading']);
  };

  app.ontoolresult = (result) => {
    stall.settle();
    const parsed = asHumanTaskPayload(toolResultData(result));
    if (parsed) {
      lastLocale = parsed.locale || parsed.language;
      document.documentElement.lang = lastLocale;
      view.setData(parsed);
      return;
    }
    if (result.isError) view.setError(extractInlineToolError(result, strings()['human.errorFallback']));
  };

  app.onhostcontextchanged = (ctx) => {
    applyInlineTheme(document, ctx);
    document.documentElement.lang = resolveInlineLocale(app, lastLocale);
  };

  await app.connect();
  canMessage = options.promptButtons !== false && hasMessageCapability(app.getHostCapabilities());
  applyInlineTheme(document, app.getHostContext());
  document.documentElement.lang = resolveInlineLocale(app, lastLocale);
}

/** Starts the human task screen; the host entry passes what only the host can do (opening a file). */
export function bootHumanTaskApp(options: InlineAppOptions = {}): void {
  void boot(options).catch((err) => {
    const root = document.getElementById('ag-inline-root');
    if (root) root.textContent = `Plan Relay human task error: ${err instanceof Error ? err.message : String(err)}`;
  });
}
