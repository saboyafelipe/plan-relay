import type { McpUiHostCapabilities } from '../../../mcp-app/src/webview/sdk.ts';
import type { IdeasView, IdeaView, PlanView, TaskView } from '../../../../core/panel/src/index.ts';
import type barEn from './i18n/en.json';

export type ContextStrings = typeof barEn;

export interface ModelContextSnapshot {
  plans: readonly PlanView[];
  ideas?: IdeasView;
  language?: string;
}

export interface ModelContextTextBlock {
  type: 'text';
  text: string;
}

export interface ModelContextResourceLinkBlock {
  type: 'resource_link';
  uri: string;
  name: string;
  description?: string;
  mimeType: 'text/markdown';
}

export type ModelContextContentBlock = ModelContextTextBlock | ModelContextResourceLinkBlock;

export interface ContextTarget {
  kind: 'plan' | 'task' | 'idea';
  key: string;
  label: string;
  text: string;
  resourceLink: ModelContextResourceLinkBlock;
}

export interface ModelContextManagerOptions {
  panelRoot: HTMLElement;
  contextBar: HTMLElement;
  getSnapshot: () => ModelContextSnapshot | undefined;
  isSupported: () => boolean;
  updateModelContext: (params: { content: ModelContextContentBlock[] }) => Promise<unknown>;
  getStrings: () => ContextStrings;
  relativeToWorkspace: (path: string) => string;
  doc?: Document;
}

export interface ModelContextManager {
  sync(): void;
  dispose(): void;
}

/** Returns true when the MCP App host advertised support for `ui/update-model-context`. */
export function hasModelContextCapability(capabilities: McpUiHostCapabilities | undefined): boolean {
  return Boolean(capabilities?.updateModelContext);
}

function joinPath(base: string, child: string): string {
  const cleanChild = child.replace(/^\/+/, '');
  return base.endsWith('/') ? `${base}${cleanChild}` : `${base}/${cleanChild}`;
}

function ideaSlug(filePath: string): string {
  const file = filePath.split(/[\\/]/).pop() ?? filePath;
  return file.replace(/\.md$/i, '');
}

/** Builds the canonical `plan-relay://` URI for a plan's overview resource (`plan.md`). */
export function planResourceUri(planName: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/plan.md`;
}

/** Builds the canonical `plan-relay://` URI for a task resource (`task/<id>`). */
export function taskResourceUri(planName: string, taskId: string): string {
  return `plan-relay://plan/${encodeURIComponent(planName)}/task/${encodeURIComponent(taskId)}`;
}

/** Builds the canonical `plan-relay://` URI for an idea resource (`idea/<slug>`). */
export function ideaResourceUri(slug: string): string {
  return `plan-relay://idea/${encodeURIComponent(slug)}`;
}

/** Builds an MCP `resource_link` content block for a plan task. */
export function buildTaskResourceLink(
  plan: PlanView,
  task: TaskView,
  relativeToWorkspace: (path: string) => string,
): ModelContextResourceLinkBlock {
  const filePath = relativeToWorkspace(joinPath(plan.id, task.file));
  return {
    type: 'resource_link',
    uri: taskResourceUri(plan.name, task.id),
    name: `${task.id} — ${task.title}`,
    description: `Task ${task.id} (${task.group}) in plan ${plan.name}: ${filePath}`,
    mimeType: 'text/markdown',
  };
}

/** Builds an MCP `resource_link` content block for an idea. */
export function buildIdeaResourceLink(idea: IdeaView, relativeToWorkspace: (path: string) => string): ModelContextResourceLinkBlock {
  const slug = ideaSlug(idea.id);
  return {
    type: 'resource_link',
    uri: ideaResourceUri(slug),
    name: `${slug} — ${idea.title}`,
    description: `Idea ${slug} (${idea.status}): ${relativeToWorkspace(idea.id)}`,
    mimeType: 'text/markdown',
  };
}

/** Builds an MCP `resource_link` content block for a plan overview (`plan.md`). */
export function buildPlanResourceLink(plan: PlanView, relativeToWorkspace: (path: string) => string): ModelContextResourceLinkBlock {
  const filePath = relativeToWorkspace(joinPath(plan.id, 'PLAN.md'));
  const summary = plan.error ? `error: ${plan.error}` : `${plan.done}/${plan.total} done, ${plan.pct}%`;
  return {
    type: 'resource_link',
    uri: planResourceUri(plan.name),
    name: `${plan.name} — PLAN.md`,
    description: `Plan ${plan.name} overview (${summary}): ${filePath}`,
    mimeType: 'text/markdown',
  };
}

/** Formats a concise, structured summary of a task for `app.updateModelContext()`. */
export function formatTaskContext(plan: PlanView, task: TaskView, relativeToWorkspace: (path: string) => string): string {
  const fullPath = joinPath(plan.id, task.file);
  const phaseTitle = plan.phases.find((p) => p.dir === task.phase)?.title ?? task.phase;
  const lines = [
    'Plan Relay task context:',
    `- Plan: ${plan.name} (${relativeToWorkspace(plan.id)})`,
    `- Task: ${task.id} — ${task.title}`,
    `- File: ${relativeToWorkspace(fullPath)}`,
    `- Status: ${task.group}`,
  ];
  if (phaseTitle) lines.push(`- Phase: ${phaseTitle}`);
  if (task.nextStep && task.nextStep !== '—') lines.push(`- Next step: ${task.nextStep}`);
  if (task.blockedBy.length > 0) lines.push(`- Blocked by: ${task.blockedBy.join(', ')}`);
  return lines.join('\n');
}

/** Formats a concise, structured summary of an idea for `app.updateModelContext()`. */
export function formatIdeaContext(idea: IdeaView, relativeToWorkspace: (path: string) => string): string {
  const lines = [
    'Plan Relay idea context:',
    `- Idea: ${ideaSlug(idea.id)} — ${idea.title}`,
    `- File: ${relativeToWorkspace(idea.id)}`,
    `- Status: ${idea.status}`,
  ];
  if (idea.questions !== null) lines.push(`- Open questions: ${idea.questions}`);
  if (idea.plan) lines.push(`- Mapped plan: ${idea.plan}`);
  return lines.join('\n');
}

/** Formats a concise, structured summary of a plan for `app.updateModelContext()`. */
export function formatPlanContext(plan: PlanView, relativeToWorkspace: (path: string) => string): string {
  const lines = ['Plan Relay plan context:', `- Plan: ${plan.name}`, `- File: ${relativeToWorkspace(joinPath(plan.id, 'PLAN.md'))}`];
  if (plan.error) {
    lines.push(`- Status: error (${plan.error})`);
    return lines.join('\n');
  }
  const inProgress = plan.tasks.filter((t) => t.group === 'in-progress').map((t) => t.id);
  lines.push(`- Progress: ${plan.done}/${plan.total} (${plan.pct}%)`);
  if (inProgress.length > 0) lines.push(`- In progress: ${inProgress.join(', ')}`);
  if (plan.parallel.length > 0) lines.push(`- Ready in parallel: ${plan.parallel.join(', ')}`);
  return lines.join('\n');
}

function createAttachIcon(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ic ag-ic-attach');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('d', 'M10.8 4.8L5.6 10a1.6 1.6 0 0 0 2.3 2.3l5.4-5.4a2.8 2.8 0 0 0-4-4L3.6 8.6a4 4 0 0 0 5.7 5.7l4.6-4.6');
  svg.appendChild(path);
  return svg;
}

function resolveDialogTarget(
  dialog: HTMLDialogElement,
  snapshot: ModelContextSnapshot | undefined,
  relativeToWorkspace: (path: string) => string,
): ContextTarget | undefined {
  if (!snapshot) return undefined;
  const openTaskBtn = dialog.querySelector<HTMLElement>('.df [data-action="open"][data-plan][data-file]');
  if (openTaskBtn) {
    const planId = openTaskBtn.dataset.plan;
    const file = openTaskBtn.dataset.file;
    const taskId = dialog.querySelector('.dh .id')?.textContent?.trim();
    const plan = snapshot.plans.find((p) => p.id === planId);
    const task = plan?.tasks.find((t) => (taskId ? t.id === taskId : t.file === file));
    if (!plan || !task) return undefined;
    return {
      kind: 'task',
      key: `task:${plan.id}\u0000${task.id}`,
      label: `${task.id} — ${task.title}`,
      text: formatTaskContext(plan, task, relativeToWorkspace),
      resourceLink: buildTaskResourceLink(plan, task, relativeToWorkspace),
    };
  }

  const ideaBtn = dialog.querySelector<HTMLElement>('.df [data-idea]');
  const ideaId = ideaBtn?.dataset.idea ?? dialog.querySelector('.db dd.file')?.textContent?.trim();
  if (!ideaId) return undefined;
  const idea = snapshot.ideas?.items.find((i) => i.id === ideaId);
  if (!idea) return undefined;
  return {
    kind: 'idea',
    key: `idea:${idea.id}`,
    label: `${ideaSlug(idea.id)} — ${idea.title}`,
    text: formatIdeaContext(idea, relativeToWorkspace),
    resourceLink: buildIdeaResourceLink(idea, relativeToWorkspace),
  };
}

function resolveMenuPlan(menu: Element, snapshot: ModelContextSnapshot | undefined): PlanView | undefined {
  if (!snapshot) return undefined;
  const planId =
    menu.querySelector<HTMLElement>('[data-action="delete"][data-plan]')?.dataset.plan ??
    menu.querySelector<HTMLElement>('[data-action="open"][data-plan]')?.dataset.plan;
  if (!planId) return undefined;
  return snapshot.plans.find((p) => p.id === planId);
}

/**
 * Enhances the Antigravity panel with "Attach to chat" controls in detail dialogs and plan menus
 * plus a persistent top confirmation bar with Clear, gated by `updateModelContext` host capability.
 */
export function createModelContextManager(options: ModelContextManagerOptions): ModelContextManager {
  const doc = options.doc ?? options.panelRoot.ownerDocument;
  let attached: ContextTarget | undefined;
  let dialogError: string | undefined;
  let barError: string | undefined;
  let inFlight = false;
  let syncing = false;
  let currentDialogTarget: ContextTarget | undefined;

  const focusPanelFallback = () => {
    const target =
      options.panelRoot.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ??
      options.panelRoot.querySelector<HTMLElement>('button:not([disabled])');
    target?.focus();
  };

  const renderContextBar = () => {
    const { contextBar } = options;
    if (!options.isSupported() || (!attached && !barError)) {
      contextBar.hidden = true;
      contextBar.replaceChildren();
      return;
    }

    const strings = options.getStrings();
    contextBar.hidden = false;
    contextBar.setAttribute('role', 'status');
    contextBar.setAttribute('aria-live', 'polite');

    const children: Node[] = [];
    if (attached) {
      const textWrap = doc.createElement('span');
      textWrap.className = 'ag-context-text';
      const prefix = doc.createElement('strong');
      prefix.textContent = strings['context.attachedLabel'];
      textWrap.append(prefix, doc.createTextNode(` ${attached.label}`));

      const clearBtn = doc.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'ag-workspace-btn ag-context-clear';
      clearBtn.textContent = strings['context.clear'];
      clearBtn.addEventListener('click', () => {
        void clearContext('bar');
      });

      children.push(createAttachIcon(doc), textWrap, clearBtn);
    }

    if (barError) {
      const errEl = doc.createElement('span');
      errEl.className = 'ag-context-error';
      errEl.setAttribute('role', 'alert');
      errEl.textContent = barError;
      children.push(errEl);

      if (!attached) {
        const dismissBtn = doc.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'ag-workspace-btn ag-context-clear';
        dismissBtn.textContent = strings['dialog.close'];
        dismissBtn.addEventListener('click', () => {
          barError = undefined;
          syncAll();
          focusPanelFallback();
        });
        children.push(dismissBtn);
      }
    }

    contextBar.replaceChildren(...children);
  };

  const syncDialog = () => {
    const dialog = options.panelRoot.querySelector<HTMLDialogElement>('dialog.dlg');
    if (!dialog) {
      currentDialogTarget = undefined;
      dialogError = undefined;
      return;
    }

    const footer = dialog.querySelector<HTMLElement>('.df');
    const existingBtn = dialog.querySelector<HTMLButtonElement>('[data-ag-action="attach"]');
    const existingInline = dialog.querySelector<HTMLElement>('.ag-context-inline');
    const existingError = dialog.querySelector<HTMLElement>('.ag-context-error');

    if (!options.isSupported() || !footer) {
      existingBtn?.remove();
      existingInline?.remove();
      existingError?.remove();
      currentDialogTarget = undefined;
      dialogError = undefined;
      return;
    }

    const target = resolveDialogTarget(dialog, options.getSnapshot(), options.relativeToWorkspace);
    if (currentDialogTarget && target && currentDialogTarget.key !== target.key) {
      dialogError = undefined;
    }
    currentDialogTarget = target;
    if (!target) {
      existingBtn?.remove();
      existingInline?.remove();
      existingError?.remove();
      dialogError = undefined;
      return;
    }

    const strings = options.getStrings();
    const isAttached = attached?.key === target.key;

    if (dialogError) {
      const err = existingError ?? doc.createElement('p');
      err.className = 'ag-context-error';
      err.setAttribute('role', 'alert');
      err.textContent = dialogError;
      if (!err.isConnected) dialog.insertBefore(err, footer);
    } else {
      existingError?.remove();
    }

    if (isAttached) {
      existingBtn?.remove();
      if (!existingInline) {
        const inline = doc.createElement('div');
        inline.className = 'ag-context-inline';
        inline.setAttribute('role', 'status');

        const label = doc.createElement('span');
        label.className = 'ag-context-inline-text';
        label.append(createAttachIcon(doc), doc.createTextNode(strings['context.attachedInline']));

        const clearBtn = doc.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn sm ag-context-inline-clear';
        clearBtn.dataset.agAction = 'clear-context';
        clearBtn.textContent = strings['context.clear'];
        clearBtn.addEventListener('click', () => {
          void clearContext('dialog');
        });

        inline.append(label, clearBtn);
        dialog.insertBefore(inline, footer);
      } else {
        const textNode = existingInline.querySelector('.ag-context-inline-text');
        if (textNode) {
          textNode.replaceChildren(createAttachIcon(doc), doc.createTextNode(strings['context.attachedInline']));
        }
        const clearBtn = existingInline.querySelector<HTMLButtonElement>('[data-ag-action="clear-context"]');
        if (clearBtn) clearBtn.textContent = strings['context.clear'];
      }
      return;
    }

    existingInline?.remove();
    if (!existingBtn) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'btn ag-attach-btn';
      btn.dataset.agAction = 'attach';
      btn.append(createAttachIcon(doc), doc.createTextNode(strings['context.attach']));
      btn.addEventListener('click', () => {
        if (currentDialogTarget) {
          void attachTarget(currentDialogTarget, 'dialog');
        }
      });
      const destructiveBtn = footer.querySelector('[data-action="giveUp"], [data-action="reopen"]');
      if (destructiveBtn) footer.insertBefore(btn, destructiveBtn);
      else footer.appendChild(btn);
    } else {
      existingBtn.replaceChildren(createAttachIcon(doc), doc.createTextNode(strings['context.attach']));
    }
  };

  const syncMenus = () => {
    const menus = options.panelRoot.querySelectorAll<HTMLElement>('.menu[role="menu"]');
    for (const menu of menus) {
      const existing = menu.querySelector<HTMLButtonElement>('[data-ag-action="attach-plan"]');
      if (!options.isSupported()) {
        existing?.remove();
        continue;
      }

      const plan = resolveMenuPlan(menu, options.getSnapshot());
      if (!plan) {
        existing?.remove();
        continue;
      }

      const strings = options.getStrings();
      if (existing) {
        const span = existing.querySelector('span');
        if (span) span.textContent = strings['context.attachPlan'];
        continue;
      }

      const item = doc.createElement('button');
      item.type = 'button';
      item.className = 'mi ag-attach-mi';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      item.dataset.agAction = 'attach-plan';
      item.dataset.plan = plan.id;

      const span = doc.createElement('span');
      span.textContent = strings['context.attachPlan'];
      item.append(createAttachIcon(doc), span);

      item.addEventListener('click', () => {
        const menuBtn = menu.closest('.menu-wrap')?.querySelector<HTMLElement>('[data-action="menu"]');
        menuBtn?.focus();
        menuBtn?.click();
        void attachTarget(
          {
            kind: 'plan',
            key: `plan:${plan.id}`,
            label: plan.name,
            text: formatPlanContext(plan, options.relativeToWorkspace),
            resourceLink: buildPlanResourceLink(plan, options.relativeToWorkspace),
          },
          'menu',
        );
      });

      const deleteBtn = menu.querySelector('[data-action="delete"]');
      const separatorBeforeDelete = deleteBtn?.previousElementSibling?.tagName === 'HR' ? deleteBtn.previousElementSibling : deleteBtn;
      if (separatorBeforeDelete) menu.insertBefore(item, separatorBeforeDelete);
      else menu.appendChild(item);
    }
  };

  const attachTarget = async (target: ContextTarget, source: 'dialog' | 'menu') => {
    if (inFlight || !options.isSupported()) return;
    inFlight = true;
    dialogError = undefined;
    barError = undefined;
    let failed = false;
    try {
      await options.updateModelContext({ content: [{ type: 'text', text: target.text }, target.resourceLink] });
      attached = target;
    } catch (err) {
      failed = true;
      const msg = err instanceof Error && err.message.trim().length > 0 ? err.message : options.getStrings()['context.errorFallback'];
      if (source === 'dialog') dialogError = msg;
      else barError = msg;
    } finally {
      inFlight = false;
      syncAll();
      if (source === 'dialog' && !failed) {
        options.panelRoot.querySelector<HTMLElement>('dialog.dlg [data-ag-action="clear-context"]')?.focus();
      }
    }
  };

  const clearContext = async (source: 'dialog' | 'bar') => {
    if (inFlight || !options.isSupported()) return;
    inFlight = true;
    dialogError = undefined;
    barError = undefined;
    let failed = false;
    try {
      await options.updateModelContext({ content: [] });
      attached = undefined;
    } catch (err) {
      failed = true;
      const msg = err instanceof Error && err.message.trim().length > 0 ? err.message : options.getStrings()['context.errorFallback'];
      if (source === 'dialog') dialogError = msg;
      else barError = msg;
    } finally {
      inFlight = false;
      syncAll();
      if (source === 'dialog' && !failed) {
        options.panelRoot.querySelector<HTMLElement>('dialog.dlg [data-ag-action="attach"]')?.focus();
      } else if (source === 'bar' && !failed) {
        focusPanelFallback();
      }
    }
  };

  const syncPanelDom = () => {
    if (syncing) return;
    syncing = true;
    try {
      syncDialog();
      syncMenus();
    } finally {
      observer.takeRecords();
      syncing = false;
    }
  };

  const syncAll = () => {
    renderContextBar();
    syncPanelDom();
  };

  const observer = new MutationObserver(() => {
    syncPanelDom();
  });
  observer.observe(options.panelRoot, { childList: true, subtree: true });

  syncAll();

  return {
    sync: syncAll,
    dispose() {
      observer.disconnect();
    },
  };
}
