import type { InboxTaskView, OwnerInboxView, PlanView } from '../../../../core/panel/src/index.ts';
import { isValidReason } from '../../../../core/reader/src/index.ts';
import type barEn from '../../../mcp-app/src/webview/i18n/en.json';
import { openModalDialog, type ModalErrorControl } from './modal.ts';

export type InboxStrings = typeof barEn;

export interface OwnerInboxSnapshot {
  plans: readonly PlanView[];
  ownerInboxes?: readonly OwnerInboxView[];
  revision?: number;
  language?: string;
}

export interface ResolveDecisionParams {
  plan: string;
  id: string;
  optionId?: string;
  customChoice?: string;
  reason?: string;
}

export interface ResolveDecisionResponse {
  decisionId?: string;
  decisionFile?: string;
  choice?: string;
}

export interface UpdateHumanParams {
  plan: string;
  id: string;
  checks?: Array<{ index: number; checked: boolean }>;
  note?: string;
  close?: boolean;
}

export interface UpdateHumanResponse {
  closed?: boolean;
  checkedCount?: number;
  totalCount?: number;
}

export interface OwnerInboxResolutionOutcome {
  kind: 'decision' | 'human';
  planId: string;
  planName: string;
  taskId: string;
  decisionId?: string;
  decisionFile?: string;
  choice?: string;
  checkedCount?: number;
  totalCount?: number;
}

export interface OwnerInboxManagerOptions {
  panelRoot: HTMLElement;
  inboxBar: HTMLElement | null;
  getSnapshot: () => OwnerInboxSnapshot | undefined;
  getStrings: () => InboxStrings;
  resolveDecision: (params: ResolveDecisionParams) => Promise<ResolveDecisionResponse>;
  updateHuman: (params: UpdateHumanParams) => Promise<UpdateHumanResponse>;
  onContinuePilot: (planId: string, planName: string) => Promise<void>;
  onOpenFile: (planId: string, file: string) => Promise<void>;
  onNotice?: (message: string) => void;
  doc?: Document;
}

export interface OwnerInboxManager {
  sync(): void;
  openModalForTask(planId: string, taskId: string): Promise<boolean>;
  dispose(): void;
}

interface DecisionDraft {
  selectedChoice: string;
  customText: string;
  reasonText: string;
}

interface HumanDraft {
  noteText: string;
}

interface IndexedInboxEntry {
  planId: string;
  planName: string;
  item: InboxTaskView;
}

const CUSTOM_CHOICE_VALUE = '__custom__';

function taskKey(planId: string, taskId: string): string {
  return `${planId}\u0000${taskId}`;
}

function defaultDecisionDraft(item: InboxTaskView): DecisionDraft {
  const options = item.decision?.options ?? [];
  const recommended = options.find((o) => o.recommended);
  let selectedChoice = '';
  if (recommended) selectedChoice = recommended.id;
  else if (options.length === 0) selectedChoice = CUSTOM_CHOICE_VALUE;
  return {
    selectedChoice,
    customText: '',
    reasonText: '',
  };
}

function makePill(doc: Document, label: string, toneClass: string): HTMLSpanElement {
  const span = doc.createElement('span');
  span.className = `pill ag-inbox-pill ${toneClass}`;
  span.textContent = label;
  return span;
}

function formatResolutionBanner(outcome: OwnerInboxResolutionOutcome, strings: InboxStrings): string {
  if (outcome.kind === 'decision') {
    return strings['inbox.resolvedDecisionBanner']
      .replace('{0}', outcome.taskId)
      .replace('{1}', outcome.decisionId ?? outcome.choice ?? outcome.taskId)
      .replace('{2}', outcome.decisionFile ?? 'spec/decisions.md');
  }
  return strings['inbox.resolvedHumanBanner']
    .replace('{0}', outcome.taskId)
    .replace('{1}', String(outcome.checkedCount ?? 0))
    .replace('{2}', String(outcome.totalCount ?? 0));
}

function computeBarSignature(
  entries: readonly IndexedInboxEntry[],
  opts: {
    barExpanded: boolean;
    expandedTaskKey: string | undefined;
    pendingKey: string | undefined;
    busyCheckIndex: number | undefined;
    itemErrorKey: string | undefined;
    itemErrorMsg: string | undefined;
    outcome: OwnerInboxResolutionOutcome | undefined;
    continuingPilot: boolean;
    locale: string;
  },
): string {
  const itemsSig = entries
    .map(({ planId, item }) => {
      const decSig = item.decision
        ? `${item.decision.prompt ?? ''}:${item.decision.options.map((o) => `${o.id}:${o.recommended ? '1' : '0'}`).join(',')}`
        : '';
      const humSig = item.human
        ? `${item.human.checkedCount}/${item.human.totalCount}:${item.human.readyToClose ? '1' : '0'}:${item.human.checklist.map((c) => `${c.index}=${c.checked ? '1' : '0'}`).join(',')}`
        : '';
      return `${planId}#${item.id}#${item.status}#${item.inProgress ? '1' : '0'}#${decSig}#${humSig}`;
    })
    .join('|');
  const outcomeSig = opts.outcome
    ? `${opts.outcome.kind}:${opts.outcome.planId}:${opts.outcome.taskId}:${opts.outcome.decisionId ?? ''}:${opts.outcome.checkedCount ?? ''}`
    : '';
  return [
    opts.locale,
    opts.barExpanded ? '1' : '0',
    opts.expandedTaskKey ?? '',
    opts.pendingKey ?? '',
    opts.busyCheckIndex !== undefined ? String(opts.busyCheckIndex) : '',
    opts.itemErrorKey ?? '',
    opts.itemErrorMsg ?? '',
    outcomeSig,
    opts.continuingPilot ? '1' : '0',
    itemsSig,
  ].join('::');
}

interface DecisionFormBuild {
  element: HTMLElement;
  collectPayload: () =>
    { ok: true; payload: Omit<ResolveDecisionParams, 'plan' | 'id'> } | { ok: false; error: string; focus: HTMLElement | null };
}

function buildDecisionForm(
  doc: Document,
  planId: string,
  item: InboxTaskView,
  draft: DecisionDraft,
  strings: InboxStrings,
  opts: {
    idPrefix: string;
    disabled: boolean;
    onClearError?: () => void;
    onDraftChange?: () => void;
  },
): DecisionFormBuild {
  const wrap = doc.createElement('div');
  wrap.className = 'ag-inbox-form';

  const details = item.decision;
  if (details?.prompt && details.prompt !== item.title) {
    const promptEl = doc.createElement('p');
    promptEl.className = 'ag-inbox-prompt';
    promptEl.textContent = details.prompt;
    wrap.appendChild(promptEl);
  }

  const options = details?.options ?? [];
  const radioName = `${opts.idPrefix}-choice-${planId}-${item.id}`;
  const radiosWrap = doc.createElement('div');
  radiosWrap.className = 'ag-inbox-options';
  radiosWrap.setAttribute('role', 'radiogroup');
  radiosWrap.setAttribute('aria-label', item.title);

  let firstRadio: HTMLInputElement | null = null;
  let customRadio: HTMLInputElement | null = null;
  let customInput: HTMLInputElement | null = null;

  for (const opt of options) {
    const label = doc.createElement('label');
    label.className = opt.recommended ? 'ag-inbox-option ag-inbox-option-rec' : 'ag-inbox-option';

    const radio = doc.createElement('input');
    radio.type = 'radio';
    radio.name = radioName;
    radio.value = opt.id;
    radio.checked = draft.selectedChoice === opt.id;
    radio.disabled = opts.disabled;
    radio.dataset.inboxOption = opt.id;
    if (!firstRadio) firstRadio = radio;

    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      draft.selectedChoice = opt.id;
      opts.onClearError?.();
      opts.onDraftChange?.();
    });

    const content = doc.createElement('span');
    content.className = 'ag-inbox-option-body';

    const top = doc.createElement('span');
    top.className = 'ag-inbox-option-head';
    const titleSpan = doc.createElement('strong');
    titleSpan.textContent = opt.label;
    top.appendChild(titleSpan);
    if (opt.recommended) {
      top.appendChild(makePill(doc, strings['inbox.recommendedBadge'], 'ag-inbox-pill-ok'));
    }
    content.appendChild(top);

    if (opt.description && opt.description !== opt.label) {
      const desc = doc.createElement('span');
      desc.className = 'ag-inbox-option-desc';
      desc.textContent = opt.description;
      content.appendChild(desc);
    }

    if (opt.cost || opt.consequence) {
      const meta = doc.createElement('span');
      meta.className = 'ag-inbox-option-meta';
      const parts: string[] = [];
      if (opt.cost) parts.push(strings['inbox.costLabel'].replace('{0}', opt.cost));
      if (opt.consequence) parts.push(strings['inbox.consequenceLabel'].replace('{0}', opt.consequence));
      meta.textContent = parts.join(' · ');
      content.appendChild(meta);
    }

    label.append(radio, content);
    radiosWrap.appendChild(label);
  }

  // Custom choice radio + input.
  const customWrap = doc.createElement('div');
  customWrap.className = 'ag-inbox-option ag-inbox-option-custom';

  const customLabel = doc.createElement('label');
  customLabel.className = 'ag-inbox-custom-head';

  const customRadioEl = doc.createElement('input');
  customRadioEl.type = 'radio';
  customRadioEl.name = radioName;
  customRadioEl.value = CUSTOM_CHOICE_VALUE;
  customRadioEl.checked = draft.selectedChoice === CUSTOM_CHOICE_VALUE;
  customRadioEl.disabled = opts.disabled;
  customRadioEl.dataset.inboxOption = CUSTOM_CHOICE_VALUE;
  customRadio = customRadioEl;
  if (!firstRadio) firstRadio = customRadioEl;

  const customTitle = doc.createElement('span');
  customTitle.textContent = strings['inbox.customOptionLabel'];
  customLabel.append(customRadioEl, customTitle);

  const customInputEl = doc.createElement('input');
  customInputEl.type = 'text';
  customInputEl.className = 'cf-reason ag-inbox-input';
  customInputEl.value = draft.customText;
  customInputEl.placeholder = strings['inbox.customChoicePlaceholder'];
  customInputEl.disabled = opts.disabled;
  customInputEl.dataset.inboxField = 'customChoice';
  customInputEl.setAttribute('aria-label', strings['inbox.customOptionLabel']);
  customInput = customInputEl;

  customRadioEl.addEventListener('change', () => {
    if (!customRadioEl.checked) return;
    draft.selectedChoice = CUSTOM_CHOICE_VALUE;
    opts.onClearError?.();
    opts.onDraftChange?.();
    customInputEl.focus();
  });

  customInputEl.addEventListener('focus', () => {
    if (draft.selectedChoice !== CUSTOM_CHOICE_VALUE) {
      draft.selectedChoice = CUSTOM_CHOICE_VALUE;
      customRadioEl.checked = true;
    }
  });

  customInputEl.addEventListener('input', () => {
    draft.selectedChoice = CUSTOM_CHOICE_VALUE;
    customRadioEl.checked = true;
    draft.customText = customInputEl.value;
    if (customInputEl.getAttribute('aria-invalid') === 'true' && isValidReason(customInputEl.value)) {
      customInputEl.setAttribute('aria-invalid', 'false');
      opts.onClearError?.();
    }
    opts.onDraftChange?.();
  });

  customWrap.append(customLabel, customInputEl);
  radiosWrap.appendChild(customWrap);
  wrap.appendChild(radiosWrap);

  // Justification / reason input.
  const reasonId = `${opts.idPrefix}-reason-${planId.replace(/[^a-zA-Z0-9_-]/g, '_')}-${item.id}`;
  const reasonField = doc.createElement('div');
  reasonField.className = 'ag-inbox-field';
  const reasonLabel = doc.createElement('label');
  reasonLabel.className = 'cf-label ag-inbox-label';
  reasonLabel.htmlFor = reasonId;
  reasonLabel.textContent = strings['inbox.reasonLabel'];

  const reasonInput = doc.createElement('input');
  reasonInput.id = reasonId;
  reasonInput.type = 'text';
  reasonInput.className = 'cf-reason ag-inbox-input';
  reasonInput.value = draft.reasonText;
  reasonInput.placeholder = strings['inbox.reasonPlaceholder'];
  reasonInput.disabled = opts.disabled;
  reasonInput.dataset.inboxField = 'reason';
  reasonInput.addEventListener('input', () => {
    draft.reasonText = reasonInput.value;
    if (
      reasonInput.getAttribute('aria-invalid') === 'true' &&
      (reasonInput.value.trim().length === 0 || isValidReason(reasonInput.value))
    ) {
      reasonInput.setAttribute('aria-invalid', 'false');
      opts.onClearError?.();
    }
    opts.onDraftChange?.();
  });

  reasonField.append(reasonLabel, reasonInput);
  wrap.appendChild(reasonField);

  return {
    element: wrap,
    collectPayload() {
      const selected = draft.selectedChoice;
      const reasonRaw = draft.reasonText.trim();
      if (reasonRaw.length > 0 && !isValidReason(reasonRaw)) {
        reasonInput.setAttribute('aria-invalid', 'true');
        return { ok: false, error: strings['inbox.invalidReasonError'], focus: reasonInput };
      }

      if (selected === CUSTOM_CHOICE_VALUE) {
        const customRaw = draft.customText.trim();
        if (!isValidReason(customRaw)) {
          customInput?.setAttribute('aria-invalid', 'true');
          return { ok: false, error: strings['inbox.chooseOptionError'], focus: customInput };
        }
        return {
          ok: true,
          payload: {
            customChoice: customRaw,
            ...(reasonRaw.length > 0 ? { reason: reasonRaw } : {}),
          },
        };
      }

      const matchedOption = options.find((o) => o.id === selected);
      if (!matchedOption) {
        return { ok: false, error: strings['inbox.chooseOptionError'], focus: firstRadio ?? customRadio };
      }
      return {
        ok: true,
        payload: {
          optionId: matchedOption.id,
          ...(reasonRaw.length > 0 ? { reason: reasonRaw } : {}),
        },
      };
    },
  };
}

function buildHumanForm(
  doc: Document,
  planId: string,
  item: InboxTaskView,
  draft: HumanDraft,
  strings: InboxStrings,
  opts: {
    idPrefix: string;
    disabled: boolean;
    busyCheckIndex?: number | undefined;
    onToggleCheck: (index: number, checked: boolean, el: HTMLInputElement) => void;
    onClearError?: () => void;
    onDraftChange?: () => void;
  },
): { element: HTMLElement; firstUnchecked: () => HTMLInputElement | null; noteInput: HTMLInputElement } {
  const wrap = doc.createElement('div');
  wrap.className = 'ag-inbox-form';

  const details = item.human;
  if (details?.goal) {
    const goalEl = doc.createElement('p');
    goalEl.className = 'ag-inbox-prompt';
    goalEl.textContent = details.goal;
    wrap.appendChild(goalEl);
  }

  if (details && details.steps.length > 0) {
    const stepsWrap = doc.createElement('div');
    stepsWrap.className = 'ag-inbox-steps';
    const stepsHeading = doc.createElement('strong');
    stepsHeading.className = 'ag-inbox-subhead';
    stepsHeading.textContent = strings['inbox.stepsHeading'];
    const ol = doc.createElement('ol');
    ol.className = 'ag-inbox-steps-list';
    for (const step of details.steps) {
      const li = doc.createElement('li');
      li.textContent = step;
      ol.appendChild(li);
    }
    stepsWrap.append(stepsHeading, ol);
    wrap.appendChild(stepsWrap);
  }

  const checkboxes: Array<{ index: number; indented: boolean; el: HTMLInputElement }> = [];
  if (details && details.checklist.length > 0) {
    const checkHead = doc.createElement('div');
    checkHead.className = 'ag-inbox-check-head';
    const checkLabel = doc.createElement('strong');
    checkLabel.className = 'ag-inbox-subhead';
    checkLabel.textContent = strings['inbox.checklistHeading'];
    const progressPill = makePill(doc, details.progressLabel, details.readyToClose ? 'ag-inbox-pill-ok' : 'ag-inbox-pill-neutral');
    checkHead.append(checkLabel, progressPill);
    wrap.appendChild(checkHead);

    const list = doc.createElement('ul');
    list.className = 'ag-inbox-checklist';
    for (const check of details.checklist) {
      const li = doc.createElement('li');
      li.className = check.indented ? 'ag-inbox-check-item ag-inbox-check-indented' : 'ag-inbox-check-item';
      const label = doc.createElement('label');
      label.className = 'ag-inbox-check-label';

      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.checked = check.checked;
      cb.disabled = opts.disabled || opts.busyCheckIndex === check.index;
      cb.dataset.inboxCheckIndex = String(check.index);
      cb.addEventListener('change', () => {
        opts.onClearError?.();
        opts.onToggleCheck(check.index, cb.checked, cb);
      });
      checkboxes.push({ index: check.index, indented: check.indented, el: cb });

      const textSpan = doc.createElement('span');
      textSpan.className = check.checked ? 'ag-inbox-check-text is-checked' : 'ag-inbox-check-text';
      textSpan.textContent = check.text;
      label.append(cb, textSpan);
      if (check.indented) {
        label.appendChild(makePill(doc, strings['inbox.optionalItem'], 'ag-inbox-pill-neutral'));
      }
      li.appendChild(label);
      list.appendChild(li);
    }
    wrap.appendChild(list);
  }

  const noteId = `${opts.idPrefix}-note-${planId.replace(/[^a-zA-Z0-9_-]/g, '_')}-${item.id}`;
  const noteField = doc.createElement('div');
  noteField.className = 'ag-inbox-field';
  const noteLabel = doc.createElement('label');
  noteLabel.className = 'cf-label ag-inbox-label';
  noteLabel.htmlFor = noteId;
  noteLabel.textContent = strings['inbox.noteLabel'];

  const noteInput = doc.createElement('input');
  noteInput.id = noteId;
  noteInput.type = 'text';
  noteInput.className = 'cf-reason ag-inbox-input';
  noteInput.value = draft.noteText;
  noteInput.placeholder = strings['inbox.notePlaceholder'];
  noteInput.disabled = opts.disabled;
  noteInput.dataset.inboxField = 'note';
  noteInput.addEventListener('input', () => {
    draft.noteText = noteInput.value;
    if (noteInput.getAttribute('aria-invalid') === 'true' && (noteInput.value.trim().length === 0 || isValidReason(noteInput.value))) {
      noteInput.setAttribute('aria-invalid', 'false');
      opts.onClearError?.();
    }
    opts.onDraftChange?.();
  });

  noteField.append(noteLabel, noteInput);
  wrap.appendChild(noteField);

  return {
    element: wrap,
    firstUnchecked: () => checkboxes.find((c) => !c.indented && !c.el.checked)?.el ?? checkboxes.find((c) => !c.el.checked)?.el ?? null,
    noteInput,
  };
}

/**
 * Enhances the Antigravity panel with the Owner Inbox section (`#ag-inbox-bar`),
 * task row / detail dialog "Resolve" actions, modal workflows, and a direct "Continue autopilot" trigger.
 */
export function createOwnerInboxManager(options: OwnerInboxManagerOptions): OwnerInboxManager {
  const doc = options.doc ?? options.panelRoot.ownerDocument;
  const decisionDrafts = new Map<string, DecisionDraft>();
  const humanDrafts = new Map<string, HumanDraft>();

  let barExpanded = true;
  let expandedTaskKey: string | undefined;
  let pendingKey: string | undefined;
  let busyCheckIndex: number | undefined;
  let itemErrorKey: string | undefined;
  let itemErrorMsg: string | undefined;
  let resolvedOutcome: OwnerInboxResolutionOutcome | undefined;
  let continuingPilot = false;
  let lastRenderedSignature = '';
  let syncingDom = false;
  let modalOpen = false;

  const getEntries = (): IndexedInboxEntry[] => {
    const inboxes = options.getSnapshot()?.ownerInboxes ?? [];
    const entries: IndexedInboxEntry[] = [];
    for (const box of inboxes) {
      for (const item of box.items) {
        entries.push({ planId: box.planId, planName: box.planName, item });
      }
    }
    return entries;
  };

  const getDecisionDraft = (key: string, item: InboxTaskView): DecisionDraft => {
    let draft = decisionDrafts.get(key);
    if (!draft) {
      draft = defaultDecisionDraft(item);
      decisionDrafts.set(key, draft);
    }
    return draft;
  };

  const getHumanDraft = (key: string): HumanDraft => {
    let draft = humanDrafts.get(key);
    if (!draft) {
      draft = { noteText: '' };
      humanDrafts.set(key, draft);
    }
    return draft;
  };

  const findEntry = (planId: string, taskId: string): IndexedInboxEntry | undefined =>
    getEntries().find((e) => e.planId === planId && e.item.id === taskId);

  const errorMessageOf = (err: unknown, strings: InboxStrings): string =>
    err instanceof Error && err.message.trim().length > 0 ? err.message : strings['inbox.errorFallback'];

  const submitDecision = async (
    entry: IndexedInboxEntry,
    payload: Omit<ResolveDecisionParams, 'plan' | 'id'>,
    showInlineError = true,
  ): Promise<void> => {
    const key = taskKey(entry.planId, entry.item.id);
    const strings = options.getStrings();
    pendingKey = key;
    itemErrorKey = undefined;
    itemErrorMsg = undefined;
    renderInboxBar(true);
    try {
      const res = await options.resolveDecision({
        plan: entry.planId,
        id: entry.item.id,
        ...payload,
      });
      decisionDrafts.delete(key);
      resolvedOutcome = {
        kind: 'decision',
        planId: entry.planId,
        planName: entry.planName,
        taskId: entry.item.id,
        ...(res.decisionId !== undefined ? { decisionId: res.decisionId } : {}),
        ...(res.decisionFile !== undefined ? { decisionFile: res.decisionFile } : {}),
        ...(res.choice !== undefined ? { choice: res.choice } : {}),
      };
      barExpanded = true;
      const bannerText = formatResolutionBanner(resolvedOutcome, strings);
      options.onNotice?.(bannerText);
    } catch (err) {
      if (showInlineError) {
        itemErrorKey = key;
        itemErrorMsg = errorMessageOf(err, strings);
      }
      throw err;
    } finally {
      pendingKey = undefined;
      renderInboxBar(true);
    }
  };

  const submitHumanUpdate = async (
    entry: IndexedInboxEntry,
    params: Omit<UpdateHumanParams, 'plan' | 'id'>,
    opts: { checkIndex?: number; restoreFocus?: boolean; showInlineError?: boolean } = {},
  ): Promise<UpdateHumanResponse> => {
    const key = taskKey(entry.planId, entry.item.id);
    const strings = options.getStrings();
    pendingKey = key;
    busyCheckIndex = opts.checkIndex;
    itemErrorKey = undefined;
    itemErrorMsg = undefined;
    renderInboxBar(true);
    try {
      const res = await options.updateHuman({
        plan: entry.planId,
        id: entry.item.id,
        ...params,
      });
      if (res.closed) {
        humanDrafts.delete(key);
        resolvedOutcome = {
          kind: 'human',
          planId: entry.planId,
          planName: entry.planName,
          taskId: entry.item.id,
          checkedCount: res.checkedCount ?? entry.item.human?.checkedCount ?? 0,
          totalCount: res.totalCount ?? entry.item.human?.totalCount ?? 0,
        };
        barExpanded = true;
        options.onNotice?.(formatResolutionBanner(resolvedOutcome, strings));
      } else if (params.note && !params.checks) {
        const draft = humanDrafts.get(key);
        if (draft) draft.noteText = '';
      }
      return res;
    } catch (err) {
      if (opts.showInlineError !== false) {
        itemErrorKey = key;
        itemErrorMsg = errorMessageOf(err, strings);
      }
      throw err;
    } finally {
      pendingKey = undefined;
      busyCheckIndex = undefined;
      renderInboxBar(true);
      if (opts.restoreFocus && opts.checkIndex !== undefined && options.inboxBar) {
        const escapedPlan = entry.planId.replace(/["\\]/g, '\\$&');
        const escapedId = entry.item.id.replace(/["\\]/g, '\\$&');
        const cb = options.inboxBar.querySelector<HTMLInputElement>(
          `[data-inbox-plan="${escapedPlan}"][data-inbox-id="${escapedId}"] [data-inbox-check-index="${opts.checkIndex}"]`,
        );
        cb?.focus();
      }
    }
  };

  const openModalForTask = async (planId: string, taskId: string): Promise<boolean> => {
    const initialEntry = findEntry(planId, taskId);
    if (!initialEntry || modalOpen) return false;

    const detailDialog = options.panelRoot.querySelector<HTMLDialogElement>('dialog.dlg');
    if (detailDialog) {
      detailDialog.querySelector<HTMLElement>('[data-action="close"]')?.click();
    }

    modalOpen = true;
    const strings = options.getStrings();
    const { item, planName } = initialEntry;
    const key = taskKey(planId, taskId);

    try {
      if (item.kind === 'decision') {
        const draft = getDecisionDraft(key, item);
        let built: DecisionFormBuild | undefined;
        let didResolve = false;
        const confirmed = await openModalDialog({
          doc,
          title: `${item.id} — ${item.title}`,
          role: 'dialog',
          className: 'ag-modal-inbox',
          cancelLabel: strings['inbox.dismissBanner'],
          confirmLabel: strings['inbox.confirmDecision'],
          confirmBusyLabel: strings['inbox.confirmingDecision'],
          initialFocus: 'confirm',
          returnFocusTo: () =>
            didResolve ? (options.inboxBar?.querySelector<HTMLElement>('[data-ag-action="inbox-continue-pilot"]') ?? null) : null,
          body: (controls: ModalErrorControl) => {
            built = buildDecisionForm(doc, planId, item, draft, strings, {
              idPrefix: 'ag-inbox-modal',
              disabled: false,
              onClearError: () => controls.clearError(),
            });
            return built.element;
          },
          onConfirm: async () => {
            if (!built) return undefined;
            const collected = built.collectPayload();
            if (!collected.ok) {
              return { error: collected.error, focus: collected.focus };
            }
            try {
              await submitDecision(initialEntry, collected.payload, false);
              didResolve = true;
              return undefined;
            } catch (err) {
              return errorMessageOf(err, options.getStrings());
            }
          },
        });
        return confirmed;
      }

      const draft = getHumanDraft(key);
      let modalContainer: HTMLDivElement | undefined;
      let latestBuilt: ReturnType<typeof buildHumanForm> | undefined;
      let modalBusy = false;
      let didComplete = false;

      const renderModalBody = (controls: ModalErrorControl) => {
        const current = findEntry(planId, taskId)?.item ?? item;
        const built = buildHumanForm(doc, planId, current, draft, options.getStrings(), {
          idPrefix: 'ag-inbox-modal',
          disabled: modalBusy,
          onClearError: () => controls.clearError(),
          onToggleCheck: (index, checked) => {
            modalBusy = true;
            renderModalBody(controls);
            void submitHumanUpdate(
              { planId, planName, item: current },
              { checks: [{ index, checked }], close: false },
              { showInlineError: false },
            )
              .catch((err) => {
                controls.showError(errorMessageOf(err, options.getStrings()));
              })
              .finally(() => {
                modalBusy = false;
                renderModalBody(controls);
                const nextCb = modalContainer?.querySelector<HTMLInputElement>(`[data-inbox-check-index="${index}"]`);
                nextCb?.focus();
              });
          },
        });
        latestBuilt = built;
        if (modalContainer) {
          modalContainer.replaceChildren(built.element);
        }
        return built.element;
      };

      const confirmed = await openModalDialog({
        doc,
        title: `${item.id} — ${item.title}`,
        role: 'dialog',
        className: 'ag-modal-inbox',
        cancelLabel: strings['inbox.dismissBanner'],
        confirmLabel: strings['inbox.completeHuman'],
        confirmBusyLabel: strings['inbox.completingHuman'],
        initialFocus: 'cancel',
        returnFocusTo: () =>
          didComplete ? (options.inboxBar?.querySelector<HTMLElement>('[data-ag-action="inbox-continue-pilot"]') ?? null) : null,
        body: (controls: ModalErrorControl) => {
          modalContainer = doc.createElement('div');
          modalContainer.appendChild(renderModalBody(controls));
          return modalContainer;
        },
        onConfirm: async () => {
          const current = findEntry(planId, taskId)?.item ?? item;
          const curStrings = options.getStrings();
          if (current.human && !current.human.readyToClose) {
            return {
              error: curStrings['inbox.incompleteChecklistHint'],
              focus: latestBuilt?.firstUnchecked() ?? null,
            };
          }
          const noteRaw = draft.noteText.trim();
          if (noteRaw.length > 0 && !isValidReason(noteRaw)) {
            latestBuilt?.noteInput.setAttribute('aria-invalid', 'true');
            return {
              error: curStrings['inbox.invalidReasonError'],
              focus: latestBuilt?.noteInput ?? null,
            };
          }
          try {
            const res = await submitHumanUpdate(
              { planId, planName, item: current },
              {
                ...(noteRaw.length > 0 ? { note: noteRaw } : {}),
                close: true,
              },
              { showInlineError: false },
            );
            if (res.closed) didComplete = true;
            return undefined;
          } catch (err) {
            return errorMessageOf(err, options.getStrings());
          }
        },
      });
      return confirmed;
    } finally {
      modalOpen = false;
    }
  };

  const renderInboxBar = (force = false) => {
    const { inboxBar } = options;
    if (!inboxBar) return;

    const snap = options.getSnapshot();
    const strings = options.getStrings();
    const entries = getEntries();

    // Prune drafts for tasks that are no longer in the inbox.
    const liveKeys = new Set(entries.map((e) => taskKey(e.planId, e.item.id)));
    for (const k of decisionDrafts.keys()) if (!liveKeys.has(k)) decisionDrafts.delete(k);
    for (const k of humanDrafts.keys()) if (!liveKeys.has(k)) humanDrafts.delete(k);
    if (expandedTaskKey && !liveKeys.has(expandedTaskKey)) expandedTaskKey = undefined;
    if (!expandedTaskKey && entries[0]) expandedTaskKey = taskKey(entries[0].planId, entries[0].item.id);

    if (entries.length === 0 && !resolvedOutcome && !(itemErrorKey && itemErrorMsg)) {
      lastRenderedSignature = '';
      inboxBar.hidden = true;
      inboxBar.replaceChildren();
      return;
    }

    const sig = computeBarSignature(entries, {
      barExpanded,
      expandedTaskKey,
      pendingKey,
      busyCheckIndex,
      itemErrorKey,
      itemErrorMsg,
      outcome: resolvedOutcome,
      continuingPilot,
      locale: snap?.language ?? '',
    });
    if (!force && sig === lastRenderedSignature) {
      return;
    }
    lastRenderedSignature = sig;

    inboxBar.hidden = false;
    inboxBar.setAttribute('role', 'region');
    inboxBar.setAttribute('aria-label', strings['inbox.title']);

    const children: Node[] = [];

    // Header row.
    const head = doc.createElement('div');
    head.className = 'ag-inbox-head';

    const titleWrap = doc.createElement('div');
    titleWrap.className = 'ag-inbox-title-wrap';
    const titleEl = doc.createElement('strong');
    titleEl.className = 'ag-inbox-title';
    titleEl.textContent = strings['inbox.title'];
    titleWrap.appendChild(titleEl);

    if (entries.length > 0) {
      titleWrap.appendChild(makePill(doc, strings['inbox.countLabel'].replace('{0}', String(entries.length)), 'ag-inbox-pill-owner'));
    }

    const headActions = doc.createElement('div');
    headActions.className = 'ag-inbox-head-actions';

    if (entries.length > 0) {
      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn sm';
      toggleBtn.dataset.agAction = 'toggle-owner-inbox';
      toggleBtn.setAttribute('aria-expanded', String(barExpanded));
      toggleBtn.textContent = barExpanded ? strings['inbox.collapse'] : strings['inbox.expand'];
      toggleBtn.addEventListener('click', () => {
        barExpanded = !barExpanded;
        renderInboxBar(true);
      });
      headActions.appendChild(toggleBtn);
    }

    head.append(titleWrap, headActions);
    children.push(head);

    // Post-resolution banner with immediate "Continue autopilot" button.
    if (resolvedOutcome) {
      const outcome = resolvedOutcome;
      const banner = doc.createElement('div');
      banner.className = 'ag-inbox-banner';
      banner.dataset.agInboxBanner = outcome.taskId;
      banner.setAttribute('role', 'status');

      const msgEl = doc.createElement('p');
      msgEl.className = 'ag-inbox-banner-text';
      msgEl.textContent = formatResolutionBanner(outcome, strings);

      const bannerActions = doc.createElement('div');
      bannerActions.className = 'ag-inbox-banner-actions';

      const continueBtn = doc.createElement('button');
      continueBtn.type = 'button';
      continueBtn.className = 'btn sm pri ag-inbox-continue-btn';
      continueBtn.dataset.agAction = 'inbox-continue-pilot';
      continueBtn.dataset.plan = outcome.planId;
      continueBtn.disabled = continuingPilot;
      continueBtn.textContent = strings['inbox.continuePilot'];
      continueBtn.addEventListener('click', () => {
        if (continuingPilot) return;
        continuingPilot = true;
        renderInboxBar(true);
        void options
          .onContinuePilot(outcome.planId, outcome.planName)
          .then(
            () => {
              resolvedOutcome = undefined;
            },
            (err) => {
              itemErrorKey = taskKey(outcome.planId, outcome.taskId);
              itemErrorMsg = errorMessageOf(err, options.getStrings());
            },
          )
          .finally(() => {
            continuingPilot = false;
            renderInboxBar(true);
          });
      });

      const dismissBtn = doc.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'btn sm';
      dismissBtn.dataset.agAction = 'inbox-dismiss-banner';
      dismissBtn.textContent = strings['inbox.dismissBanner'];
      dismissBtn.addEventListener('click', () => {
        resolvedOutcome = undefined;
        renderInboxBar(true);
      });

      bannerActions.append(continueBtn, dismissBtn);
      banner.append(msgEl, bannerActions);
      children.push(banner);
    }

    if (barExpanded && entries.length > 0) {
      const list = doc.createElement('ul');
      list.className = 'ag-inbox-list';
      const multiPlan = new Set(entries.map((e) => e.planId)).size > 1;

      for (const entry of entries) {
        const { planId, planName, item } = entry;
        const key = taskKey(planId, item.id);
        const isItemExpanded = entries.length === 1 || expandedTaskKey === key;
        const isBusy = pendingKey === key;

        const li = doc.createElement('li');
        li.className = `ag-inbox-item ag-inbox-item-${item.kind}`;
        li.dataset.inboxPlan = planId;
        li.dataset.inboxId = item.id;
        li.dataset.inboxKind = item.kind;

        const meta = doc.createElement('div');
        meta.className = 'ag-inbox-item-meta';

        const metaLeft = doc.createElement('div');
        metaLeft.className = 'ag-inbox-item-meta-left';

        const idCode = doc.createElement('code');
        idCode.className = 'ag-inbox-id';
        idCode.textContent = item.id;
        metaLeft.appendChild(idCode);

        const kindLabel = item.kind === 'decision' ? strings['inbox.kindDecision'] : strings['inbox.kindHuman'];
        metaLeft.appendChild(makePill(doc, kindLabel, 'ag-inbox-pill-owner'));

        if (multiPlan) {
          metaLeft.appendChild(makePill(doc, planName, 'ag-inbox-pill-neutral'));
        }
        if (item.inProgress) {
          metaLeft.appendChild(makePill(doc, strings['inbox.inProgressPill'], 'ag-inbox-pill-run'));
        }
        if (item.unblocks > 0) {
          metaLeft.appendChild(makePill(doc, strings['inbox.unblocksPill'].replace('{0}', String(item.unblocks)), 'ag-inbox-pill-neutral'));
        }

        const metaActions = doc.createElement('div');
        metaActions.className = 'ag-inbox-item-meta-actions';

        const openFileBtn = doc.createElement('button');
        openFileBtn.type = 'button';
        openFileBtn.className = 'btn sm';
        openFileBtn.dataset.agAction = 'inbox-open-file';
        openFileBtn.textContent = strings['inbox.openFile'];
        openFileBtn.addEventListener('click', () => {
          void options.onOpenFile(planId, item.file);
        });
        metaActions.appendChild(openFileBtn);

        if (entries.length > 1) {
          const itemToggle = doc.createElement('button');
          itemToggle.type = 'button';
          itemToggle.className = 'btn sm';
          itemToggle.dataset.agAction = 'inbox-toggle-item';
          itemToggle.setAttribute('aria-expanded', String(isItemExpanded));
          itemToggle.textContent = isItemExpanded ? strings['inbox.itemCollapse'] : strings['inbox.itemExpand'];
          itemToggle.addEventListener('click', () => {
            expandedTaskKey = isItemExpanded ? undefined : key;
            renderInboxBar(true);
          });
          metaActions.appendChild(itemToggle);
        }

        meta.append(metaLeft, metaActions);

        const titleEl = doc.createElement('p');
        titleEl.className = 'ag-inbox-item-title';
        titleEl.textContent = item.title;

        li.append(meta, titleEl);

        if (isItemExpanded) {
          const errorEl = doc.createElement('p');
          errorEl.className = 'ag-inbox-error';
          errorEl.setAttribute('role', 'alert');
          if (itemErrorKey === key && itemErrorMsg) {
            errorEl.textContent = itemErrorMsg;
            errorEl.hidden = false;
          } else {
            errorEl.hidden = true;
          }

          const showItemError = (message: string) => {
            itemErrorKey = key;
            itemErrorMsg = message;
            errorEl.textContent = message;
            errorEl.hidden = false;
          };
          const clearItemError = () => {
            if (itemErrorKey === key) {
              itemErrorKey = undefined;
              itemErrorMsg = undefined;
            }
            errorEl.textContent = '';
            errorEl.hidden = true;
          };

          if (item.kind === 'decision') {
            const draft = getDecisionDraft(key, item);
            const built = buildDecisionForm(doc, planId, item, draft, strings, {
              idPrefix: 'ag-inbox-bar',
              disabled: isBusy,
              onClearError: clearItemError,
            });
            li.appendChild(built.element);
            li.appendChild(errorEl);

            const actionsRow = doc.createElement('div');
            actionsRow.className = 'ag-inbox-actions';

            const confirmBtn = doc.createElement('button');
            confirmBtn.type = 'button';
            confirmBtn.className = 'btn sm pri';
            confirmBtn.dataset.agAction = 'inbox-confirm-decision';
            confirmBtn.dataset.plan = planId;
            confirmBtn.dataset.id = item.id;
            confirmBtn.disabled = isBusy;
            confirmBtn.textContent = isBusy ? strings['inbox.confirmingDecision'] : strings['inbox.confirmDecision'];
            confirmBtn.addEventListener('click', () => {
              const collected = built.collectPayload();
              if (!collected.ok) {
                showItemError(collected.error);
                collected.focus?.focus();
                return;
              }
              void submitDecision(entry, collected.payload).catch(() => {
                // Error already recorded in itemErrorMsg and rendered by submitDecision.
              });
            });

            actionsRow.appendChild(confirmBtn);
            li.appendChild(actionsRow);
          } else {
            const draft = getHumanDraft(key);
            const built = buildHumanForm(doc, planId, item, draft, strings, {
              idPrefix: 'ag-inbox-bar',
              disabled: isBusy && busyCheckIndex === undefined,
              ...(isBusy ? { busyCheckIndex } : {}),
              onClearError: clearItemError,
              onToggleCheck: (index, checked) => {
                void submitHumanUpdate(
                  entry,
                  { checks: [{ index, checked }], close: false },
                  { checkIndex: index, restoreFocus: true },
                ).catch(() => {
                  // Error recorded in itemErrorMsg.
                });
              },
            });
            li.appendChild(built.element);
            li.appendChild(errorEl);

            const actionsRow = doc.createElement('div');
            actionsRow.className = 'ag-inbox-actions';

            const readyToClose = item.human?.readyToClose ?? true;

            const saveNoteBtn = doc.createElement('button');
            saveNoteBtn.type = 'button';
            saveNoteBtn.className = 'btn sm';
            saveNoteBtn.dataset.agAction = 'inbox-save-human-note';
            saveNoteBtn.dataset.plan = planId;
            saveNoteBtn.dataset.id = item.id;
            saveNoteBtn.disabled = isBusy;
            saveNoteBtn.textContent = isBusy && busyCheckIndex === undefined ? strings['inbox.savingProgress'] : strings['inbox.saveNote'];
            saveNoteBtn.addEventListener('click', () => {
              const noteRaw = draft.noteText.trim();
              if (!isValidReason(noteRaw)) {
                built.noteInput.setAttribute('aria-invalid', 'true');
                showItemError(strings['inbox.invalidReasonError']);
                built.noteInput.focus();
                return;
              }
              void submitHumanUpdate(entry, { note: noteRaw, close: false }).catch(() => {
                // Error recorded in itemErrorMsg.
              });
            });

            const completeBtn = doc.createElement('button');
            completeBtn.type = 'button';
            completeBtn.className = 'btn sm pri';
            completeBtn.dataset.agAction = 'inbox-complete-human';
            completeBtn.dataset.plan = planId;
            completeBtn.dataset.id = item.id;
            completeBtn.disabled = isBusy || !readyToClose;
            if (!readyToClose) {
              completeBtn.title = strings['inbox.incompleteChecklistHint'];
            }
            completeBtn.textContent =
              isBusy && busyCheckIndex === undefined ? strings['inbox.completingHuman'] : strings['inbox.completeHuman'];
            completeBtn.addEventListener('click', () => {
              if (!readyToClose) {
                showItemError(strings['inbox.incompleteChecklistHint']);
                built.firstUnchecked()?.focus();
                return;
              }
              const noteRaw = draft.noteText.trim();
              if (noteRaw.length > 0 && !isValidReason(noteRaw)) {
                built.noteInput.setAttribute('aria-invalid', 'true');
                showItemError(strings['inbox.invalidReasonError']);
                built.noteInput.focus();
                return;
              }
              void submitHumanUpdate(entry, {
                ...(noteRaw.length > 0 ? { note: noteRaw } : {}),
                close: true,
              }).catch(() => {
                // Error recorded in itemErrorMsg.
              });
            });

            actionsRow.append(saveNoteBtn, completeBtn);
            li.appendChild(actionsRow);
          }
        }

        list.appendChild(li);
      }

      children.push(list);
    }

    inboxBar.replaceChildren(...children);
  };

  const syncPanelDom = () => {
    if (syncingDom) return;
    syncingDom = true;
    try {
      const strings = options.getStrings();
      const byKey = new Map<string, IndexedInboxEntry>();
      for (const entry of getEntries()) {
        byKey.set(taskKey(entry.planId, entry.item.id), entry);
      }

      // Sync task rows.
      const rows = options.panelRoot.querySelectorAll<HTMLElement>('li.ln');
      for (const row of rows) {
        const bodyBtn = row.querySelector<HTMLElement>('button[data-action="detail"][data-plan][data-id]');
        const acts = row.querySelector<HTMLElement>('.acts');
        const planId = bodyBtn?.dataset.plan;
        const taskId = bodyBtn?.dataset.id;
        const entry = planId && taskId ? byKey.get(taskKey(planId, taskId)) : undefined;
        const existing = acts?.querySelector<HTMLButtonElement>('[data-ag-action="resolve-inbox-task"]');

        if (!acts || !entry) {
          existing?.remove();
          continue;
        }

        if (!existing) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'btn sm ag-inbox-row-btn';
          btn.dataset.agAction = 'resolve-inbox-task';
          btn.dataset.plan = planId!;
          btn.dataset.id = taskId!;
          btn.textContent = strings['inbox.resolveButton'];
          btn.addEventListener('click', (event) => {
            event.stopPropagation();
            void openModalForTask(planId!, taskId!);
          });
          const runBtn = acts.querySelector('.run');
          if (runBtn) acts.insertBefore(btn, runBtn);
          else acts.appendChild(btn);
        } else {
          existing.dataset.plan = planId!;
          existing.dataset.id = taskId!;
          if (existing.textContent !== strings['inbox.resolveButton']) {
            existing.textContent = strings['inbox.resolveButton'];
          }
        }
      }

      // Sync task detail dialog if open.
      const dialog = options.panelRoot.querySelector<HTMLDialogElement>('dialog.dlg');
      if (dialog) {
        const footer = dialog.querySelector<HTMLElement>('.df');
        const openBtn = footer?.querySelector<HTMLElement>('[data-action="open"][data-plan][data-file]');
        const planId = openBtn?.dataset.plan;
        const taskId = dialog.querySelector('.dh .id')?.textContent?.trim();
        const entry = planId && taskId ? byKey.get(taskKey(planId, taskId)) : undefined;
        const existing = footer?.querySelector<HTMLButtonElement>('[data-ag-action="resolve-inbox-task"]');

        if (!footer || !entry) {
          existing?.remove();
        } else if (!existing) {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = 'btn pri ag-inbox-dialog-btn';
          btn.dataset.agAction = 'resolve-inbox-task';
          btn.dataset.plan = planId!;
          btn.dataset.id = taskId!;
          btn.textContent = strings['inbox.resolveInInbox'];
          btn.addEventListener('click', () => {
            void openModalForTask(planId!, taskId!);
          });
          footer.prepend(btn);
        } else {
          existing.dataset.plan = planId!;
          existing.dataset.id = taskId!;
          if (existing.textContent !== strings['inbox.resolveInInbox']) {
            existing.textContent = strings['inbox.resolveInInbox'];
          }
        }
      }
    } finally {
      observer.takeRecords();
      syncingDom = false;
    }
  };

  const sync = () => {
    renderInboxBar(false);
    syncPanelDom();
  };

  const observer = new MutationObserver(() => {
    syncPanelDom();
  });
  observer.observe(options.panelRoot, { childList: true, subtree: true });

  sync();

  return {
    sync,
    openModalForTask,
    dispose() {
      observer.disconnect();
    },
  };
}
