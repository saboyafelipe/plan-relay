import type { EnvironmentInput } from '../../../../core/panel/src/index.ts';
import type barEn from '../../../mcp-app/src/webview/i18n/en.json';
import type { LiveConversationServiceSnapshot } from './live-sessions.ts';
import { openModalDialog } from './modal.ts';

export type DiagnosticsStrings = typeof barEn;
export type DependencyId = 'jq' | 'git' | 'python3';
export type DependencyStatus = 'ok' | 'missing' | 'outdated';
export type BridgeState = 'connected' | 'waiting' | 'unreachable' | 'disconnected';
export type IndicatorState = 'ok' | 'waiting' | 'warn' | 'unknown';

export interface DiagnosticsDependency {
  id: DependencyId;
  available: boolean;
  status: DependencyStatus;
  required: boolean;
  path?: string;
  version?: string;
  minVersion?: string;
  meetsMinVersion?: boolean;
  error?: string;
}

export interface DiagnosticsBridge {
  connected: boolean;
  listening: boolean;
  state: BridgeState;
  pipePath?: string;
  hasAddress: boolean;
  hasToken: boolean;
  hasProjectId: boolean;
  reason?: string;
  error?: string;
}

export interface DiagnosticsData {
  bridgeConnected: boolean;
  bridge: DiagnosticsBridge;
  dependencies: {
    jq: DiagnosticsDependency;
    git: DiagnosticsDependency;
    python3: DiagnosticsDependency;
  };
  pluginVersion: string;
  customizationUri: string;
  platform: string;
  ok: boolean;
}

export interface DiagnosticsSnapshotHint {
  environment?: EnvironmentInput | undefined;
  conversationService?: LiveConversationServiceSnapshot | undefined;
}

export interface OpenDiagnosticsModalOptions {
  strings: DiagnosticsStrings;
  loadDiagnostics: () => Promise<DiagnosticsData>;
  initialData?: DiagnosticsData | undefined;
  onDiagnosticsLoaded?: (data: DiagnosticsData) => void;
  writeClipboard?: (text: string) => Promise<void>;
  returnFocusTo?: HTMLElement | (() => HTMLElement | null);
  doc?: Document;
}

/** Validates and narrows an unknown `pr_diagnostics` structured payload. */
export function asDiagnosticsData(raw: unknown): DiagnosticsData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.bridgeConnected !== 'boolean' || typeof obj.pluginVersion !== 'string') return undefined;
  if (typeof obj.customizationUri !== 'string') return undefined;
  if (!obj.bridge || typeof obj.bridge !== 'object') return undefined;
  if (!obj.dependencies || typeof obj.dependencies !== 'object') return undefined;
  const deps = obj.dependencies as Record<string, unknown>;
  if (!deps.jq || !deps.git || !deps.python3) return undefined;
  return obj as unknown as DiagnosticsData;
}

/** Computes the status indicator state for the toolbar Diagnostics button. */
export function diagnosticsIndicatorState(snapshot: DiagnosticsSnapshotHint | undefined, latestDiag?: DiagnosticsData): IndicatorState {
  if (latestDiag) {
    const deps = [latestDiag.dependencies.jq, latestDiag.dependencies.git, latestDiag.dependencies.python3];
    if (deps.some((d) => d.status !== 'ok')) return 'warn';
    if (latestDiag.bridge.state === 'unreachable' || latestDiag.bridge.state === 'disconnected') return 'warn';
    if (latestDiag.bridge.state === 'waiting') return 'waiting';
    if (latestDiag.bridge.state === 'connected') return 'ok';
  }

  if (!snapshot) return 'unknown';

  const checks = snapshot.environment?.checks ?? [];
  const missingTool = checks.some((c) => (c.id === 'jq' || c.id === 'git') && c.status !== 'ok');
  if (missingTool) return 'warn';

  const cs = snapshot.conversationService;
  if (cs) {
    if (cs.available) return 'ok';
    if (cs.reason === 'unreachable' || cs.reason === 'http_error') return 'warn';
    if (cs.reason === 'missing_env') return 'waiting';
  }

  return snapshot.environment?.ok ? 'waiting' : 'unknown';
}

/** Returns an actionable, platform-appropriate install or upgrade command for a dependency. */
export function installCommandFor(id: DependencyId, platform: string): string {
  if (id === 'jq') {
    if (platform === 'darwin') return 'brew install jq';
    if (platform === 'win32') return 'winget install jqlang.jq';
    return 'sudo apt install jq';
  }
  if (id === 'git') {
    if (platform === 'darwin') return 'xcode-select --install';
    if (platform === 'win32') return 'winget install Git.Git';
    return 'sudo apt install git';
  }
  if (platform === 'darwin') return 'brew install python@3.12';
  if (platform === 'win32') return 'winget install Python.Python.3.12';
  return 'sudo apt install python3';
}

function makeBadge(doc: Document, label: string, tone: 'ok' | 'missing' | 'wait'): HTMLSpanElement {
  const badge = doc.createElement('span');
  badge.className = `pill ag-diag-badge ag-diag-badge-${tone}`;
  badge.textContent = label;
  return badge;
}

function bridgeBadgeMeta(state: BridgeState, strings: DiagnosticsStrings): { label: string; tone: 'ok' | 'missing' | 'wait' } {
  switch (state) {
    case 'connected':
      return { label: strings['diag.badgeOk'], tone: 'ok' };
    case 'waiting':
      return { label: strings['diag.badgeWaiting'], tone: 'wait' };
    case 'unreachable':
    case 'disconnected':
      return { label: strings['diag.badgeMissing'], tone: 'missing' };
  }
}

function bridgeDescription(bridge: DiagnosticsBridge, strings: DiagnosticsStrings): string {
  switch (bridge.state) {
    case 'connected':
      return strings['diag.bridgeConnected'];
    case 'waiting':
      return strings['diag.bridgeWaiting'];
    case 'unreachable':
      return strings['diag.bridgeUnreachable'].replace('{0}', bridge.error ?? bridge.reason ?? 'error');
    case 'disconnected':
      return strings['diag.bridgeDisconnected'];
  }
}

function dependencyPurpose(dep: DiagnosticsDependency, strings: DiagnosticsStrings): string {
  switch (dep.id) {
    case 'jq':
      return strings['diag.jqPurpose'];
    case 'git':
      return strings['diag.gitPurpose'];
    case 'python3':
      return strings['diag.pythonPurpose'].replace('{0}', dep.minVersion ?? '3.10');
  }
}

function dependencyBadgeMeta(dep: DiagnosticsDependency, strings: DiagnosticsStrings): { label: string; tone: 'ok' | 'missing' | 'wait' } {
  if (dep.status === 'ok') return { label: strings['diag.badgeOk'], tone: 'ok' };
  if (dep.status === 'outdated') return { label: strings['diag.badgeOutdated'], tone: 'wait' };
  return { label: strings['diag.badgeMissing'], tone: 'missing' };
}

function renderSectionHeading(doc: Document, title: string): HTMLHeadingElement {
  const h3 = doc.createElement('h3');
  h3.className = 'ag-diag-heading';
  h3.textContent = title;
  return h3;
}

/** Builds the DOM body for the diagnostics modal. */
export function renderDiagnosticsBody(params: {
  doc: Document;
  data: DiagnosticsData;
  strings: DiagnosticsStrings;
  busy: boolean;
  onRefresh: () => void;
  writeClipboard?: ((text: string) => Promise<void>) | undefined;
}): HTMLElement {
  const { doc, data, strings, busy, onRefresh, writeClipboard } = params;
  const wrap = doc.createElement('div');
  wrap.className = 'ag-diag-body';

  // 1. Plugin version & customization://plan-relay link.
  const pluginSection = doc.createElement('section');
  pluginSection.className = 'ag-diag-section';

  const pluginHeader = doc.createElement('div');
  pluginHeader.className = 'ag-diag-row-top';
  pluginHeader.append(renderSectionHeading(doc, strings['diag.pluginSection']), makeBadge(doc, strings['diag.badgeOk'], 'ok'));

  const pluginMeta = doc.createElement('div');
  pluginMeta.className = 'ag-diag-plugin-meta';

  const versionSpan = doc.createElement('span');
  versionSpan.className = 'ag-diag-version';
  versionSpan.textContent = strings['diag.pluginVersion'].replace('{0}', data.pluginVersion);

  const linkWrap = doc.createElement('span');
  linkWrap.className = 'ag-diag-link-wrap';

  const link = doc.createElement('a');
  link.className = 'ag-diag-link';
  link.href = data.customizationUri;
  link.dataset.agAction = 'customization-link';
  link.textContent = `${strings['diag.customizationLink']} (${data.customizationUri})`;
  linkWrap.appendChild(link);

  if (writeClipboard) {
    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn sm ag-diag-copy';
    copyBtn.dataset.agAction = 'copy-customization-uri';
    copyBtn.textContent = strings['diag.copyUri'];
    copyBtn.addEventListener('click', () => {
      void writeClipboard(data.customizationUri)
        .then(() => {
          copyBtn.textContent = strings['diag.copiedUri'];
        })
        .catch(() => {
          // Ignore clipboard write refusal in restricted views.
        });
    });
    linkWrap.appendChild(copyBtn);
  }

  pluginMeta.append(versionSpan, linkWrap);
  pluginSection.append(pluginHeader, pluginMeta);

  // 2. ConversationService bridge.
  const bridgeSection = doc.createElement('section');
  bridgeSection.className = 'ag-diag-section';
  const bridgeBadge = bridgeBadgeMeta(data.bridge.state, strings);

  const bridgeHeader = doc.createElement('div');
  bridgeHeader.className = 'ag-diag-row-top';
  bridgeHeader.append(renderSectionHeading(doc, strings['diag.bridgeSection']), makeBadge(doc, bridgeBadge.label, bridgeBadge.tone));

  const bridgeDesc = doc.createElement('p');
  bridgeDesc.className = 'ag-diag-desc';
  bridgeDesc.textContent = bridgeDescription(data.bridge, strings);

  const bridgeDetail = doc.createElement('p');
  bridgeDetail.className = 'ag-diag-sub';
  bridgeDetail.textContent = data.bridge.hasProjectId ? strings['diag.bridgeProjectMapped'] : strings['diag.bridgeProjectPending'];

  bridgeSection.append(bridgeHeader, bridgeDesc, bridgeDetail);

  // 3. Local dependencies (jq, git, python3).
  const depsSection = doc.createElement('section');
  depsSection.className = 'ag-diag-section';
  depsSection.appendChild(renderSectionHeading(doc, strings['diag.depsSection']));

  const list = doc.createElement('ul');
  list.className = 'ag-diag-list';

  for (const dep of [data.dependencies.jq, data.dependencies.git, data.dependencies.python3]) {
    const li = doc.createElement('li');
    li.className = 'ag-diag-item';
    li.dataset.agDep = dep.id;

    const top = doc.createElement('div');
    top.className = 'ag-diag-row-top';

    const titleWrap = doc.createElement('span');
    titleWrap.className = 'ag-diag-dep-name';
    const nameEl = doc.createElement('strong');
    nameEl.textContent = dep.id;
    titleWrap.appendChild(nameEl);

    if (dep.version) {
      const verEl = doc.createElement('span');
      verEl.className = 'ag-diag-dep-ver';
      verEl.textContent = strings['diag.versionLabel'].replace('{0}', dep.version);
      titleWrap.append(doc.createTextNode(' '), verEl);
    }

    const depBadge = dependencyBadgeMeta(dep, strings);
    top.append(titleWrap, makeBadge(doc, depBadge.label, depBadge.tone));

    const purpose = doc.createElement('p');
    purpose.className = 'ag-diag-desc';
    purpose.textContent = dependencyPurpose(dep, strings);

    li.append(top, purpose);

    if (dep.status !== 'ok') {
      const tip = doc.createElement('p');
      tip.className = 'ag-diag-tip';
      const prefixText = dep.status === 'outdated' ? strings['diag.tipUpgradePrefix'] : strings['diag.tipPrefix'];
      const prefix = doc.createElement('span');
      prefix.textContent =
        dep.status === 'outdated' && dep.version
          ? `${strings['diag.pythonOutdated'].replace('{0}', dep.version).replace('{1}', dep.minVersion ?? '3.10')} ${prefixText} `
          : `${strings['diag.notFound']}. ${prefixText} `;
      const code = doc.createElement('code');
      code.textContent = installCommandFor(dep.id, data.platform);
      tip.append(prefix, code);
      li.appendChild(tip);
    }

    list.appendChild(li);
  }
  depsSection.appendChild(list);

  // 4. Re-check trigger inside body so it stays open while refreshing.
  const actionsRow = doc.createElement('div');
  actionsRow.className = 'ag-diag-toolbar';
  const refreshBtn = doc.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn sm';
  refreshBtn.dataset.agAction = 'diagnostics-refresh';
  refreshBtn.disabled = busy;
  refreshBtn.textContent = busy ? strings['diag.checking'] : strings['diag.recheck'];
  refreshBtn.addEventListener('click', onRefresh);
  actionsRow.appendChild(refreshBtn);

  wrap.append(pluginSection, bridgeSection, depsSection, actionsRow);
  return wrap;
}

/** Opens the actionable diagnostics modal, loading live data from the MCP server. */
export function openDiagnosticsModal(options: OpenDiagnosticsModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const { strings } = options;

  return openModalDialog({
    doc,
    title: strings['diag.title'],
    role: 'dialog',
    className: 'ag-modal-diagnostics',
    cancelLabel: strings['dialog.close'],
    initialFocus: 'cancel',
    ...(options.returnFocusTo ? { returnFocusTo: options.returnFocusTo } : {}),
    body: (controls) => {
      const container = doc.createElement('div');
      container.className = 'ag-diag-container';
      let currentData = options.initialData;

      const renderLoading = () => {
        const p = doc.createElement('p');
        p.className = 'ag-diag-loading';
        p.textContent = strings['diag.checking'];
        container.replaceChildren(p);
      };

      const renderData = (data: DiagnosticsData, busy: boolean) => {
        container.replaceChildren(
          renderDiagnosticsBody({
            doc,
            data,
            strings,
            busy,
            writeClipboard: options.writeClipboard,
            onRefresh: () => {
              void runLoad(true);
            },
          }),
        );
      };

      const runLoad = async (keepExisting: boolean) => {
        controls.clearError();
        if (keepExisting && currentData) {
          renderData(currentData, true);
        } else if (!currentData) {
          renderLoading();
        }
        try {
          const fresh = await options.loadDiagnostics();
          if (!container.isConnected) return;
          currentData = fresh;
          options.onDiagnosticsLoaded?.(fresh);
          renderData(fresh, false);
        } catch (err) {
          if (!container.isConnected) return;
          const msg = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['diag.errorFallback'];
          controls.showError(msg);
          if (currentData) {
            renderData(currentData, false);
          } else {
            const retryBtn = doc.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'btn sm';
            retryBtn.dataset.agAction = 'diagnostics-refresh';
            retryBtn.textContent = strings['diag.recheck'];
            retryBtn.addEventListener('click', () => {
              void runLoad(false);
            });
            container.replaceChildren(retryBtn);
          }
        }
      };

      if (currentData) {
        renderData(currentData, false);
      }
      void runLoad(Boolean(currentData));

      return container;
    },
  });
}
