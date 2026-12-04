import type { PlanView } from '../../../../core/panel/src/index.ts';

export type FocusTab = 'plans' | 'ideas';

export interface FocusDirective {
  tab?: FocusTab;
  focusPlan?: string;
  focusTaskId?: string;
}

export interface FocusSnapshot {
  plans: readonly PlanView[];
}

export interface ApplyFocusOptions {
  panelRoot: HTMLElement;
  snapshot: FocusSnapshot;
  focus: FocusDirective;
  relativeToWorkspace?: (path: string) => string;
}

export interface FocusCoordinator {
  capture(raw: unknown): void;
  attach(panelRoot: HTMLElement, getSnapshot: () => FocusSnapshot | undefined, relativeToWorkspace?: (path: string) => string): void;
  sync(): void;
}

const MAX_MORE_CLICKS = 50;
const DONE_BLOCK_DIR = '@done';
const ABANDONED_BLOCK_DIR = '@abandoned';

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '');
}

function scrollIntoViewIfSupported(el: HTMLElement): void {
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'nearest' });
  }
}

/** Extracts an optional panel focus directive from a tool result payload. */
export function extractFocusDirective(raw: unknown): FocusDirective | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const tab: FocusTab | undefined = obj.tab === 'plans' || obj.tab === 'ideas' ? obj.tab : undefined;
  const focusPlan = nonEmptyString(obj.focusPlan);
  const focusTaskId = nonEmptyString(obj.focusTaskId);
  if (!tab && !focusPlan && !focusTaskId) return undefined;
  return {
    ...(tab ? { tab } : {}),
    ...(focusPlan ? { focusPlan } : {}),
    ...(focusTaskId ? { focusTaskId } : {}),
  };
}

/** Resolves the target plan from an explicit plan name/path or from a task ID. */
export function resolveFocusedPlan(
  plans: readonly PlanView[],
  focusPlan?: string,
  focusTaskId?: string,
  relativeToWorkspace?: (path: string) => string,
): PlanView | undefined {
  if (focusPlan) {
    const rawNeedle = focusPlan.trim();
    const needle = normalizePath(rawNeedle);
    const byId = plans.find((p) => p.id === rawNeedle || normalizePath(p.id) === needle);
    if (byId) return byId;

    const byName = plans.find((p) => p.name === needle);
    if (byName) return byName;

    if (relativeToWorkspace) {
      const byRel = plans.find((p) => normalizePath(relativeToWorkspace(p.id)) === needle);
      if (byRel) return byRel;
    }

    const bySuffix = plans.find((p) => normalizePath(p.id).endsWith(`/${needle}`));
    if (bySuffix) return bySuffix;

    const base = needle.split('/').pop();
    if (base) {
      const byBase = plans.find((p) => p.name === base);
      if (byBase) return byBase;
    }
    return undefined;
  }

  if (focusTaskId) {
    const idNeedle = focusTaskId.trim();
    return plans.find((p) => p.tasks.some((t) => t.id === idNeedle));
  }

  return undefined;
}

function selectTab(panelRoot: HTMLElement, tab: FocusTab): boolean {
  const tabBtn = panelRoot.querySelector<HTMLElement>(`[role="tab"][data-action="tab"][data-tab="${tab}"]`);
  if (!tabBtn) return false;
  if (tabBtn.getAttribute('aria-selected') !== 'true') {
    tabBtn.click();
  }
  return true;
}

function findPlanToggle(panelRoot: HTMLElement, planId: string): HTMLElement | undefined {
  return Array.from(panelRoot.querySelectorAll<HTMLElement>('[data-action="toggle"][data-plan]')).find((el) => el.dataset.plan === planId);
}

function findPhaseButton(panelRoot: HTMLElement, planId: string, phaseDir: string): HTMLElement | undefined {
  return Array.from(panelRoot.querySelectorAll<HTMLElement>('[data-action="phase"][data-plan][data-phase]')).find(
    (el) => el.dataset.plan === planId && el.dataset.phase === phaseDir,
  );
}

function findGroupButton(panelRoot: HTMLElement, planId: string, group: string): HTMLElement | undefined {
  return Array.from(panelRoot.querySelectorAll<HTMLElement>('[data-action="group"][data-plan][data-group]')).find(
    (el) => el.dataset.plan === planId && el.dataset.group === group,
  );
}

function findMoreButton(panelRoot: HTMLElement, planId: string, phaseOrGroup: string): HTMLElement | undefined {
  return Array.from(panelRoot.querySelectorAll<HTMLElement>('[data-action="more"][data-plan][data-phase]')).find(
    (el) => el.dataset.plan === planId && el.dataset.phase === phaseOrGroup,
  );
}

function findTaskRow(panelRoot: HTMLElement, planId: string, taskId: string): HTMLElement | undefined {
  return Array.from(panelRoot.querySelectorAll<HTMLElement>('.ln-body[data-action="detail"][data-plan][data-id]')).find(
    (el) => el.dataset.plan === planId && el.dataset.id === taskId,
  );
}

function expandIfCollapsed(btn: HTMLElement | undefined): void {
  if (btn && btn.getAttribute('aria-expanded') !== 'true') {
    btn.click();
  }
}

function revealTaskRow(panelRoot: HTMLElement, plan: PlanView, taskId: string): HTMLElement | undefined {
  const task = plan.tasks.find((t) => t.id === taskId);
  if (!task) return undefined;

  const expandPlanAndSection = () => {
    expandIfCollapsed(findPlanToggle(panelRoot, plan.id));

    const phase = plan.phases.find((p) => p.dir === task.phase);
    if (phase && !findPhaseButton(panelRoot, plan.id, task.phase)) {
      if (phase.total > 0 && phase.done === phase.total) {
        expandIfCollapsed(findPhaseButton(panelRoot, plan.id, DONE_BLOCK_DIR));
      } else if (phase.abandoned) {
        expandIfCollapsed(findPhaseButton(panelRoot, plan.id, ABANDONED_BLOCK_DIR));
      }
    }

    expandIfCollapsed(findPhaseButton(panelRoot, plan.id, task.phase));
    expandIfCollapsed(findGroupButton(panelRoot, plan.id, task.group));

    for (let i = 0; i < MAX_MORE_CLICKS; i += 1) {
      const existing = findTaskRow(panelRoot, plan.id, task.id);
      if (existing) return existing;
      const moreBtn = findMoreButton(panelRoot, plan.id, task.phase) ?? findMoreButton(panelRoot, plan.id, `@${task.group}`);
      if (!moreBtn) break;
      moreBtn.click();
    }
    return findTaskRow(panelRoot, plan.id, task.id);
  };

  let row = expandPlanAndSection();
  if (!row) {
    const clearBtn = panelRoot.querySelector<HTMLElement>('[data-action="clear"]');
    if (clearBtn) {
      clearBtn.click();
      row = expandPlanAndSection();
    }
  }
  return row;
}

/** Applies a focus directive (tab, plan card expansion, and task row reveal/scroll/focus) to the bound panel DOM. */
export function applyFocusDirective(options: ApplyFocusOptions): boolean {
  const { panelRoot, snapshot, focus, relativeToWorkspace } = options;

  const closeBtn = panelRoot.querySelector<HTMLElement>('dialog.dlg [data-action="close"]');
  closeBtn?.click();

  const targetTab: FocusTab | undefined = focus.tab ?? (focus.focusPlan || focus.focusTaskId ? 'plans' : undefined);
  if (!targetTab) return false;

  const tabSelected = selectTab(panelRoot, targetTab);
  if (targetTab !== 'plans') {
    return tabSelected;
  }

  const targetPlan = resolveFocusedPlan(snapshot.plans, focus.focusPlan, focus.focusTaskId, relativeToWorkspace);
  if (!targetPlan) {
    return tabSelected;
  }

  const toggleBtn = findPlanToggle(panelRoot, targetPlan.id);
  expandIfCollapsed(toggleBtn);

  if (focus.focusTaskId) {
    const row = revealTaskRow(panelRoot, targetPlan, focus.focusTaskId.trim());
    if (row) {
      scrollIntoViewIfSupported(row);
      row.focus();
      return true;
    }
  }

  if (toggleBtn) {
    scrollIntoViewIfSupported(toggleBtn);
    toggleBtn.focus();
    return true;
  }

  return tabSelected;
}

/** Coordinates tool-driven focus across initial boot (before bindPanel) and subsequent tool calls. */
export function createFocusCoordinator(): FocusCoordinator {
  let pending: FocusDirective | undefined;
  let boundRoot: HTMLElement | undefined;
  let readSnapshot: (() => FocusSnapshot | undefined) | undefined;
  let toRelative: ((path: string) => string) | undefined;

  const sync = (): void => {
    if (!boundRoot || !readSnapshot || !pending) return;
    const snap = readSnapshot();
    if (!snap) return;
    const directive = pending;
    pending = undefined;
    applyFocusDirective({
      panelRoot: boundRoot,
      snapshot: snap,
      focus: directive,
      ...(toRelative ? { relativeToWorkspace: toRelative } : {}),
    });
  };

  return {
    capture(raw: unknown): void {
      const directive = extractFocusDirective(raw);
      if (directive) pending = directive;
    },
    attach(panelRoot, getSnapshot, relativeToWorkspace): void {
      boundRoot = panelRoot;
      readSnapshot = getSnapshot;
      toRelative = relativeToWorkspace;
      sync();
    },
    sync,
  };
}
