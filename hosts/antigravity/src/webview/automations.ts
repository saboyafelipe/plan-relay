import type barEn from '../../../mcp-app/src/webview/i18n/en.json';
import { fill } from '../../../mcp-app/src/webview/fill.ts';

export type AutomationsStrings = typeof barEn;
export type SidecarPreset = 'digest' | 'overnight' | 'custom';
export type SidecarEnabledState = 'enabled' | 'disabled' | 'unknown';

export interface AutomationSidecarView {
  id: string;
  displayName: string;
  description?: string;
  builtin: string;
  restartPolicy?: string;
  preset: SidecarPreset;
  plan?: string;
  cron?: string;
  timezone?: string;
  rawSchedule?: string;
  state: SidecarEnabledState;
  enabled?: boolean;
  grantCount: number;
  workspaceUris: string[];
  valid: boolean;
  error?: string;
}

export interface AutomationsSnapshotData {
  dashboardUri: string;
  sidecarsDir?: string;
  available: boolean;
  userConfigFound?: boolean;
  items: AutomationSidecarView[];
}

export interface AutomationsSnapshot {
  automations?: AutomationsSnapshotData;
  language?: string;
}

export interface AutomationsManagerOptions {
  automationsBar: HTMLElement | null;
  getSnapshot: () => AutomationsSnapshot | undefined;
  getStrings: () => AutomationsStrings;
  loadAutomations?: () => Promise<AutomationsSnapshotData>;
  doc?: Document;
}

export interface AutomationsManager {
  sync(): void;
  dispose(): void;
}

const DEFAULT_DASHBOARD_URI = 'sidecar://dashboard';

/** Validates and narrows an unknown `pr_sidecars_status` or snapshot `automations` payload. */
export function asAutomationsData(raw: unknown): AutomationsSnapshotData | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.dashboardUri !== 'string' || typeof obj.available !== 'boolean' || !Array.isArray(obj.items)) {
    return undefined;
  }
  return obj as unknown as AutomationsSnapshotData;
}

function makePill(doc: Document, label: string, tone: 'ok' | 'wait' | 'danger' | 'neutral'): HTMLSpanElement {
  const span = doc.createElement('span');
  span.className = `pill ag-auto-pill ag-auto-pill-${tone}`;
  span.textContent = label;
  return span;
}

function presetLabel(preset: SidecarPreset, strings: AutomationsStrings): string {
  switch (preset) {
    case 'digest':
      return strings['auto.presetDigest'];
    case 'overnight':
      return strings['auto.presetOvernight'];
    default:
      return strings['auto.presetCustom'];
  }
}

function stateMeta(state: SidecarEnabledState, strings: AutomationsStrings): { label: string; tone: 'ok' | 'wait' | 'neutral' } {
  switch (state) {
    case 'enabled':
      return { label: strings['auto.stateEnabled'], tone: 'ok' };
    case 'disabled':
      return { label: strings['auto.stateDisabled'], tone: 'wait' };
    default:
      return { label: strings['auto.stateUnknown'], tone: 'neutral' };
  }
}

function renderSidecarItem(doc: Document, item: AutomationSidecarView, strings: AutomationsStrings): HTMLLIElement {
  const li = doc.createElement('li');
  li.className = item.valid ? 'ag-auto-item' : 'ag-auto-item ag-auto-item-invalid';
  li.dataset.sidecarId = item.id;

  const head = doc.createElement('div');
  head.className = 'ag-auto-item-head';

  const name = doc.createElement('strong');
  name.className = 'ag-auto-item-name';
  name.textContent = item.displayName;
  head.appendChild(name);

  if (item.displayName !== item.id) {
    const idCode = doc.createElement('code');
    idCode.className = 'ag-auto-id';
    idCode.textContent = item.id;
    head.appendChild(idCode);
  }

  head.appendChild(makePill(doc, presetLabel(item.preset, strings), 'neutral'));

  const st = stateMeta(item.state, strings);
  head.appendChild(makePill(doc, st.label, st.tone));

  if (!item.valid) {
    head.appendChild(makePill(doc, strings['auto.invalidBadge'], 'danger'));
  }

  li.appendChild(head);

  const meta = doc.createElement('div');
  meta.className = 'ag-auto-item-meta';

  if (item.cron) {
    const cronEl = doc.createElement('code');
    cronEl.className = 'ag-auto-cron';
    cronEl.textContent = item.timezone ? `${item.cron} · ${item.timezone}` : item.cron;
    if (item.rawSchedule) cronEl.title = item.rawSchedule;
    meta.appendChild(cronEl);
  }

  if (item.plan) {
    const planEl = doc.createElement('span');
    planEl.className = 'ag-auto-meta-text';
    planEl.textContent = strings['auto.planLabel'].replace('{0}', item.plan);
    meta.appendChild(planEl);
  }

  const grantsEl = doc.createElement('span');
  grantsEl.className = 'ag-auto-meta-text';
  grantsEl.textContent = item.grantCount > 0 ? fill(strings, 'auto.grantsCount', item.grantCount) : strings['auto.grantsEmpty'];
  meta.appendChild(grantsEl);

  li.appendChild(meta);

  if (item.error) {
    const errEl = doc.createElement('p');
    errEl.className = 'ag-auto-item-error';
    errEl.textContent = item.error;
    li.appendChild(errEl);
  } else if (item.description) {
    const descEl = doc.createElement('p');
    descEl.className = 'ag-auto-desc';
    descEl.textContent = item.description;
    descEl.title = item.description;
    li.appendChild(descEl);
  }

  return li;
}

/**
 * Enhances the Antigravity panel with a discrete Automations section (`#ag-automations-bar`)
 * listing Plan Relay scheduled sidecars and linking directly to `sidecar://dashboard`.
 */
export function createAutomationsManager(options: AutomationsManagerOptions): AutomationsManager {
  const doc = options.doc ?? options.automationsBar?.ownerDocument ?? document;
  let expanded = true;
  let loading = false;
  let barError: string | undefined;
  let manualOverride: AutomationsSnapshotData | undefined;
  let lastSnapAutomationsJson = '';
  let lastRenderedSignature = '';

  const render = (force = false) => {
    const { automationsBar } = options;
    if (!automationsBar) return;

    const snap = options.getSnapshot();
    const strings = options.getStrings();
    const snapAutomations = snap?.automations;
    const snapJson = snapAutomations ? JSON.stringify(snapAutomations) : '';
    if (snapJson !== lastSnapAutomationsJson) {
      lastSnapAutomationsJson = snapJson;
      manualOverride = undefined;
    }

    const data = manualOverride ?? snapAutomations;
    if (!data && !barError) {
      if (!automationsBar.hidden || lastRenderedSignature !== '') {
        automationsBar.hidden = true;
        automationsBar.replaceChildren();
        lastRenderedSignature = '';
      }
      return;
    }

    const items = data?.items ?? [];
    const dashboardUri = data?.dashboardUri || DEFAULT_DASHBOARD_URI;
    const signature = JSON.stringify({
      locale: snap?.language ?? strings['auto.title'],
      expanded,
      loading,
      barError: barError ?? null,
      dashboardUri,
      items,
    });
    if (!force && signature === lastRenderedSignature && !automationsBar.hidden) {
      return;
    }
    lastRenderedSignature = signature;

    automationsBar.hidden = false;
    automationsBar.setAttribute('aria-label', strings['auto.title']);

    const children: Node[] = [];

    const header = doc.createElement('div');
    header.className = 'ag-auto-head';

    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-auto-title-wrap';

    const titleEl = doc.createElement('strong');
    titleEl.className = 'ag-auto-title';
    titleEl.textContent = strings['auto.title'];
    titleWrap.appendChild(titleEl);

    titleWrap.appendChild(makePill(doc, fill(strings, 'auto.count', items.length), 'neutral'));

    const actions = doc.createElement('div');
    actions.className = 'ag-auto-actions';

    const dashboardLink = doc.createElement('a');
    dashboardLink.className = 'btn sm ag-auto-dashboard';
    dashboardLink.href = dashboardUri;
    dashboardLink.dataset.agAction = 'sidecar-dashboard';
    dashboardLink.title = strings['auto.openDashboardTitle'];
    dashboardLink.textContent = strings['auto.openDashboard'];
    actions.appendChild(dashboardLink);

    if (options.loadAutomations) {
      const refreshBtn = doc.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'btn sm';
      refreshBtn.dataset.agAction = 'refresh-automations';
      refreshBtn.disabled = loading;
      refreshBtn.textContent = loading ? strings['auto.refreshing'] : strings['auto.refresh'];
      refreshBtn.addEventListener('click', () => {
        void handleRefresh();
      });
      actions.appendChild(refreshBtn);
    }

    if (items.length > 0) {
      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn sm';
      toggleBtn.dataset.agAction = 'toggle-automations';
      toggleBtn.setAttribute('aria-expanded', String(expanded));
      toggleBtn.textContent = expanded ? strings['auto.collapse'] : strings['auto.expand'];
      toggleBtn.addEventListener('click', () => {
        expanded = !expanded;
        render(true);
      });
      actions.appendChild(toggleBtn);
    }

    header.append(titleWrap, actions);
    children.push(header);

    if (barError) {
      const errEl = doc.createElement('p');
      errEl.className = 'ag-auto-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = barError;
      children.push(errEl);
    }

    if (items.length === 0) {
      const emptyEl = doc.createElement('p');
      emptyEl.className = 'ag-auto-empty';
      emptyEl.textContent = strings['auto.empty'];
      children.push(emptyEl);
    } else if (expanded) {
      const list = doc.createElement('ul');
      list.className = 'ag-auto-list';
      for (const item of items) {
        list.appendChild(renderSidecarItem(doc, item, strings));
      }
      children.push(list);
    }

    automationsBar.replaceChildren(...children);
  };

  const handleRefresh = async (): Promise<void> => {
    if (!options.loadAutomations || loading) return;
    loading = true;
    barError = undefined;
    render(true);
    try {
      manualOverride = await options.loadAutomations();
    } catch (err) {
      const strings = options.getStrings();
      barError = err instanceof Error && err.message.trim().length > 0 ? err.message : strings['auto.errorFallback'];
    } finally {
      loading = false;
      render(true);
    }
  };

  render();

  return {
    sync: () => render(false),
    dispose: () => {
      // No external listeners to tear down.
    },
  };
}
