import type { Strings as CoreStrings } from '../../../../core/i18n/src/index.ts';
import { confirmationTitle, statusIcon, type TaskGroup } from '../../../../core/panel/src/index.ts';
import {
  isValidIdeaSlug,
  isValidReason,
  normalizeIdeaQuestions,
  normalizeIdeaSlug,
  type GiveUpFall,
  type GiveUpPreview,
} from '../../../../core/reader/src/index.ts';
import type barEn from '../../../mcp-app/src/webview/i18n/en.json';

export type WebviewStrings = typeof barEn;

export type ConfirmResult = string | { error: string; focus?: HTMLElement | null } | void;

export interface ModalErrorControl {
  errorBannerId: string;
  showError(message: string): void;
  clearError(): void;
}

export interface ModalOptions {
  /** Dialog heading text (referenced by aria-labelledby). */
  title: string;
  /** Body content or factory receiving error display helpers. */
  body: HTMLElement | DocumentFragment | ((controls: ModalErrorControl) => HTMLElement | DocumentFragment);
  /** Accessible role: 'alertdialog' for destructive confirmations, 'dialog' otherwise. */
  role?: 'dialog' | 'alertdialog';
  /** Cancel or dismiss button label. */
  cancelLabel: string;
  /** Optional confirm button label; omit for single-button notice/refusal dialogs. */
  confirmLabel?: string;
  /** Optional busy label shown on the confirm button while async onConfirm runs. */
  confirmBusyLabel?: string;
  /** Style the confirm button as destructive (.cf-danger). */
  confirmDanger?: boolean;
  /** Which element receives initial focus when the dialog opens (defaults to 'cancel'). */
  initialFocus?: 'cancel' | 'confirm' | (() => HTMLElement | null);
  /** Extra CSS class added to the `<dialog>` element. */
  className?: string;
  /** Optional decorative header icon (marked aria-hidden="true"). */
  icon?: SVGElement | HTMLElement;
  /** Element or resolver to restore focus to when cancelled or closed. */
  returnFocusTo?: HTMLElement | (() => HTMLElement | null);
  /**
   * Sync or async confirm handler.
   * Return void/undefined to close with `true`.
   * Return an error string, `{ error, focus }`, or throw to display the error inline and keep the dialog open.
   */
  onConfirm?: (controls: ModalErrorControl) => Promise<ConfirmResult> | ConfirmResult;
  /** Document to mount the dialog in (defaults to global `document`). */
  doc?: Document;
}

export interface DeletePlanModalOptions {
  planId: string;
  planName: string;
  planPath: string;
  strings: WebviewStrings;
  onDelete: () => Promise<string | void>;
  doc?: Document;
}

export type GiveUpActionResult = string | { error: string; isReasonError?: boolean } | void;

export interface GiveUpModalOptions {
  planId: string;
  taskId: string;
  preview: GiveUpPreview;
  phases: Readonly<Record<string, string>>;
  coreStrings: CoreStrings;
  strings: WebviewStrings;
  onGiveUp: (reason: string) => Promise<GiveUpActionResult>;
  doc?: Document;
}

export interface ReopenTaskItem {
  id: string;
  title: string;
  status: string;
  phase: string;
  file: string;
}

export interface ReopenModalOptions {
  planId: string;
  taskId: string;
  tasks: readonly ReopenTaskItem[];
  phases: Readonly<Record<string, string>>;
  coreStrings: CoreStrings;
  strings: WebviewStrings;
  onReopen: () => Promise<string | void>;
  doc?: Document;
}

export interface RefusalModalOptions {
  planId: string;
  taskId: string;
  action?: 'giveUp' | 'reopen';
  title: string;
  message: string;
  strings: WebviewStrings;
  doc?: Document;
}

export interface NewIdeaPayload {
  title: string;
  slug: string;
  summary?: string;
  questions?: string[];
}

export type NewIdeaActionResult = string | { error: string; isTitleError?: boolean; isSlugError?: boolean } | void;

export interface NewIdeaModalOptions {
  strings: WebviewStrings;
  onCreate: (input: NewIdeaPayload) => Promise<NewIdeaActionResult>;
  returnFocusTo?: HTMLElement | (() => HTMLElement | null);
  doc?: Document;
}

let modalSeq = 0;

function escapeAttrValue(value: string): string {
  return value.replace(/["\\]/g, '\\$&');
}

function isBackdropClick(dialog: HTMLDialogElement, event: MouseEvent): boolean {
  const box = dialog.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return true;
  const { clientX: x, clientY: y } = event;
  return !(x >= box.left && x <= box.right && y >= box.top && y <= box.bottom);
}

function focusableElements(container: ParentNode): HTMLElement[] {
  const selector = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"]):not([disabled])',
  ].join(', ');
  return [...container.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.hidden);
}

function resolveFocusTarget(doc: Document, explicit: ModalOptions['returnFocusTo'], previousActive: Element | null): HTMLElement | null {
  const candidate = typeof explicit === 'function' ? explicit() : explicit;
  if (candidate && candidate.isConnected) return candidate;
  if (previousActive instanceof HTMLElement && previousActive.isConnected && previousActive !== doc.body) {
    return previousActive;
  }
  const panel = doc.getElementById('panel');
  if (!panel) return null;
  const firstInPanel = focusableElements(panel)[0];
  if (firstInPanel) return firstInPanel;
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  return panel;
}

export function createWarningIcon(doc: Document): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'cf-alarm ag-modal-icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');

  const triangle = doc.createElementNS(ns, 'path');
  triangle.setAttribute('d', 'M8 1.8l6.6 11.7H1.4z');
  const mark = doc.createElementNS(ns, 'path');
  mark.setAttribute('d', 'M8 6.3v3.4M8 11.6h0');
  svg.append(triangle, mark);
  return svg;
}

/**
 * Opens an accessible native `<dialog>` modal mounted on `document.body` so background panel redraws do not destroy it.
 * Defaults initial focus to Cancel, traps Tab, closes on Escape or backdrop click, and supports async `onConfirm`.
 */
export function openModalDialog(options: ModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  if (doc.querySelector('dialog.ag-modal[open]')) {
    return Promise.resolve(false);
  }

  modalSeq += 1;
  const id = modalSeq;
  const titleId = `ag-modal-title-${id}`;
  const bodyId = `ag-modal-body-${id}`;
  const errorBannerId = `ag-modal-error-${id}`;
  const previousActive = doc.activeElement;

  const dialog = doc.createElement('dialog');
  dialog.className = options.className ? `dlg ag-modal ${options.className}` : 'dlg ag-modal';
  dialog.setAttribute('role', options.role ?? 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.setAttribute('aria-describedby', bodyId);

  const header = doc.createElement('div');
  header.className = 'dh';
  if (options.icon) {
    options.icon.setAttribute('aria-hidden', 'true');
    header.appendChild(options.icon);
  }
  const headerBody = doc.createElement('div');
  headerBody.className = 'dh-body';
  const heading = doc.createElement('h2');
  heading.id = titleId;
  heading.textContent = options.title;
  headerBody.appendChild(heading);
  header.appendChild(headerBody);

  const bodyWrap = doc.createElement('div');
  bodyWrap.id = bodyId;
  bodyWrap.className = 'db';

  const errorBanner = doc.createElement('p');
  errorBanner.id = errorBannerId;
  errorBanner.className = 'ag-modal-error';
  errorBanner.setAttribute('role', 'alert');
  errorBanner.hidden = true;

  const errorControls: ModalErrorControl = {
    errorBannerId,
    showError(message: string): void {
      errorBanner.textContent = message;
      errorBanner.hidden = message.trim().length === 0;
    },
    clearError(): void {
      errorBanner.textContent = '';
      errorBanner.hidden = true;
    },
  };

  const renderedBody = typeof options.body === 'function' ? options.body(errorControls) : options.body;
  bodyWrap.append(renderedBody, errorBanner);

  const footer = doc.createElement('div');
  footer.className = 'df ag-modal-actions';

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn pri';
  cancelBtn.dataset.modalAction = 'cancel';
  cancelBtn.textContent = options.cancelLabel;

  footer.appendChild(cancelBtn);

  let confirmBtn: HTMLButtonElement | null = null;
  if (options.confirmLabel !== undefined) {
    confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = options.confirmDanger ? 'btn cf-danger' : 'btn';
    confirmBtn.dataset.modalAction = 'confirm';
    confirmBtn.textContent = options.confirmLabel;
    footer.appendChild(confirmBtn);
  }

  dialog.append(header, bodyWrap, footer);
  doc.body.appendChild(dialog);

  return new Promise<boolean>((resolvePromise) => {
    let settled = false;
    let busy = false;

    const setBusy = (nextBusy: boolean) => {
      busy = nextBusy;
      cancelBtn.disabled = nextBusy;
      if (confirmBtn) {
        confirmBtn.disabled = nextBusy;
        if (options.confirmBusyLabel && options.confirmLabel !== undefined) {
          confirmBtn.textContent = nextBusy ? options.confirmBusyLabel : options.confirmLabel;
        }
      }
    };

    const closeWith = (confirmed: boolean) => {
      if (settled) return;
      settled = true;
      if (dialog.open) {
        dialog.close();
      }
      dialog.remove();
      const target = resolveFocusTarget(doc, options.returnFocusTo, previousActive);
      target?.focus({ preventScroll: true });
      resolvePromise(confirmed);
    };

    const handleConfirm = async () => {
      if (busy || settled) return;
      if (!options.onConfirm) {
        closeWith(true);
        return;
      }
      errorControls.clearError();
      setBusy(true);
      try {
        const failure = await options.onConfirm(errorControls);
        const errorText = typeof failure === 'string' ? failure : failure?.error;
        const focusTarget = typeof failure === 'object' && failure !== null ? failure.focus : undefined;
        if (typeof errorText === 'string' && errorText.trim().length > 0) {
          setBusy(false);
          errorControls.showError(errorText);
          (focusTarget ?? confirmBtn ?? cancelBtn).focus({ preventScroll: true });
          return;
        }
        closeWith(true);
      } catch (err) {
        setBusy(false);
        const message = err instanceof Error ? err.message : String(err);
        errorControls.showError(message);
        (confirmBtn ?? cancelBtn).focus({ preventScroll: true });
      }
    };

    cancelBtn.addEventListener('click', () => {
      if (!busy) closeWith(false);
    });

    if (confirmBtn) {
      confirmBtn.addEventListener('click', () => {
        void handleConfirm();
      });
    }

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (!busy) closeWith(false);
    });

    dialog.addEventListener('click', (event) => {
      if (busy || event.target !== dialog) return;
      if (isBackdropClick(dialog, event)) {
        closeWith(false);
      }
    });

    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) closeWith(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = focusableElements(dialog);
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (doc.activeElement === first || !dialog.contains(doc.activeElement))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (doc.activeElement === last || !dialog.contains(doc.activeElement))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    });

    dialog.showModal();

    const initial =
      options.initialFocus === 'confirm' && confirmBtn
        ? confirmBtn
        : typeof options.initialFocus === 'function'
          ? (options.initialFocus() ?? cancelBtn)
          : cancelBtn;
    initial.focus({ preventScroll: true });
  });
}

function findPlanMenuButton(doc: Document, planId: string): HTMLElement | null {
  return doc.querySelector<HTMLElement>(`[data-action="menu"][data-plan="${escapeAttrValue(planId)}"]`);
}

function findTaskFocusTarget(doc: Document, planId: string, taskId: string, action: 'giveUp' | 'reopen'): HTMLElement | null {
  const escapedPlan = escapeAttrValue(planId);
  const escapedTask = escapeAttrValue(taskId);
  return (
    doc.querySelector<HTMLElement>(`[data-action="${action}"][data-plan="${escapedPlan}"][data-id="${escapedTask}"]`) ??
    doc.querySelector<HTMLElement>(`[data-action="detail"][data-plan="${escapedPlan}"][data-id="${escapedTask}"]`)
  );
}

function createStatusIconSpan(doc: Document, group: TaskGroup): HTMLSpanElement {
  const span = doc.createElement('span');
  span.className = 'cf-ic';
  // statusIcon returns static inline SVG with no interpolated plan text.
  span.innerHTML = statusIcon(group);
  return span;
}

function createTaskListItem(
  doc: Document,
  opts: {
    id: string;
    title: string;
    phaseLabel: string;
    iconGroup: TaskGroup;
    isDraft?: boolean;
    draftLabel?: string;
    alsoDependsText?: string;
  },
): HTMLLIElement {
  const li = doc.createElement('li');
  const idSpan = doc.createElement('span');
  idSpan.className = 'id';
  idSpan.textContent = opts.id;

  const titleSpan = doc.createElement('span');
  titleSpan.className = 'cf-tt';
  titleSpan.textContent = opts.title;

  const phaseSpan = doc.createElement('span');
  phaseSpan.className = 'cf-phase';
  phaseSpan.textContent = opts.phaseLabel;

  li.append(createStatusIconSpan(doc, opts.iconGroup), idSpan, doc.createTextNode(' '), titleSpan, doc.createTextNode(' '), phaseSpan);

  if (opts.isDraft && opts.draftLabel) {
    const tag = doc.createElement('span');
    tag.className = 'cf-tag';
    tag.textContent = opts.draftLabel;
    li.append(doc.createTextNode(' '), tag);
  }
  if (opts.alsoDependsText) {
    const also = doc.createElement('span');
    also.className = 'cf-also';
    also.textContent = opts.alsoDependsText;
    li.append(doc.createTextNode(' '), also);
  }
  return li;
}

function buildGiveUpGraph(
  doc: Document,
  falls: readonly GiveUpFall[],
  phases: Readonly<Record<string, string>>,
  coreStrings: CoreStrings,
): HTMLDivElement {
  const container = doc.createElement('div');
  container.className = 'cf-graph';
  const rootList = doc.createElement('ul');
  container.appendChild(rootList);

  const stack: HTMLUListElement[] = [rootList];
  let lastLi: HTMLLIElement | null = null;

  for (const item of falls) {
    const targetDepth = Math.max(0, item.depth);
    while (targetDepth + 1 > stack.length && lastLi) {
      const nested = doc.createElement('ul');
      lastLi.appendChild(nested);
      stack.push(nested);
    }
    while (targetDepth + 1 < stack.length && stack.length > 1) {
      stack.pop();
    }
    const li = createTaskListItem(doc, {
      id: item.id,
      title: item.title,
      phaseLabel: phases[item.phase] ?? item.phase,
      iconGroup: item.status === 'draft' ? 'draft' : 'available',
      isDraft: item.status === 'draft',
      draftLabel: coreStrings.t('detail.status-draft'),
      ...(item.also_depends_on.length > 0 ? { alsoDependsText: coreStrings.t('task.giveupAlso', item.also_depends_on.join(', ')) } : {}),
    });
    stack[stack.length - 1]?.appendChild(li);
    lastLi = li;
  }

  return container;
}

/** Opens the confirmation `<dialog>` for deleting a plan folder, showing name, folder path, and warning. */
export function confirmDeletePlan(options: DeletePlanModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const { strings } = options;

  const content = doc.createDocumentFragment();
  const meta = doc.createElement('dl');
  meta.className = 'grid';

  const planDt = doc.createElement('dt');
  planDt.textContent = strings['delete.planLabel'];
  const planDd = doc.createElement('dd');
  planDd.textContent = options.planName;

  const folderDt = doc.createElement('dt');
  folderDt.textContent = strings['delete.folderLabel'];
  const folderDd = doc.createElement('dd');
  folderDd.className = 'file';
  folderDd.textContent = options.planPath;
  folderDd.title = options.planId;

  meta.append(planDt, planDd, folderDt, folderDd);

  const warning = doc.createElement('p');
  warning.className = 'ag-modal-warning';
  warning.textContent = strings['delete.warning'];

  content.append(meta, warning);

  return openModalDialog({
    doc,
    title: strings['delete.title'].replace('{0}', options.planName),
    role: 'alertdialog',
    icon: createWarningIcon(doc),
    body: content,
    cancelLabel: strings['dialog.cancel'],
    confirmLabel: strings['delete.confirm'],
    confirmBusyLabel: strings['delete.deleting'],
    confirmDanger: true,
    initialFocus: 'cancel',
    returnFocusTo: () => findPlanMenuButton(doc, options.planId),
    onConfirm: options.onDelete,
  });
}

/**
 * Opens an accessible `<dialog>` showing the give-up closure graph, abandoned phases, and reason field.
 * Validates the reason locally and keeps the dialog open if validation or the server refuses.
 */
export function confirmGiveUp(options: GiveUpModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const { preview, phases, coreStrings, strings } = options;
  const count = preview.falls.length;
  const confirmLabel = count === 1 ? coreStrings.t('giveup.buttonOnly') : coreStrings.t('giveup.button', count);
  let reasonInput: HTMLInputElement | null = null;

  return openModalDialog({
    doc,
    title: confirmationTitle(preview, coreStrings),
    role: 'alertdialog',
    className: 'ag-modal-giveup',
    icon: createWarningIcon(doc),
    cancelLabel: coreStrings.t('giveup.back'),
    confirmLabel,
    confirmBusyLabel: strings['giveup.applying'],
    confirmDanger: true,
    initialFocus: 'cancel',
    returnFocusTo: () => findTaskFocusTarget(doc, options.planId, options.taskId, 'giveUp'),
    body: (controls) => {
      const fragment = doc.createDocumentFragment();
      const summary = doc.createElement('div');
      summary.className = 'cf-summary';

      if (preview.abandoned_phases.length > 0) {
        const phasesList = doc.createElement('ul');
        phasesList.className = 'cf-phases';
        for (const dir of preview.abandoned_phases) {
          const li = doc.createElement('li');
          li.textContent = coreStrings.t('giveup.phase', phases[dir] ?? dir);
          phasesList.appendChild(li);
        }
        summary.appendChild(phasesList);
      }

      const after = doc.createElement('p');
      after.textContent = coreStrings.t('giveup.after', preview.root);
      summary.appendChild(after);

      const graph = buildGiveUpGraph(doc, preview.falls, phases, coreStrings);

      const inputId = `ag-giveup-reason-${modalSeq + 1}`;
      const label = doc.createElement('label');
      label.className = 'cf-label';
      label.htmlFor = inputId;
      label.textContent = coreStrings.t('giveup.reasonQuestion', preview.root);

      const input = doc.createElement('input');
      input.id = inputId;
      input.className = 'cf-reason';
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.setAttribute('aria-describedby', controls.errorBannerId);
      input.addEventListener('input', () => {
        if (input.getAttribute('aria-invalid') === 'true' && isValidReason(input.value)) {
          input.setAttribute('aria-invalid', 'false');
          controls.clearError();
        }
      });
      input.addEventListener('keydown', (event) => {
        // Never abandon on Enter inside the reason input; confirmation requires clicking the button.
        if (event.key === 'Enter') {
          event.preventDefault();
        }
      });
      reasonInput = input;

      fragment.append(summary, graph, label, input);
      return fragment;
    },
    onConfirm: async () => {
      const reason = reasonInput?.value ?? '';
      if (!isValidReason(reason)) {
        reasonInput?.setAttribute('aria-invalid', 'true');
        return { error: coreStrings.t('task.invalidReason'), focus: reasonInput };
      }
      const failure = await options.onGiveUp(reason);
      if (typeof failure === 'string') return failure;
      if (failure && typeof failure === 'object') {
        if (failure.isReasonError) {
          reasonInput?.setAttribute('aria-invalid', 'true');
          return { error: failure.error, focus: reasonInput };
        }
        return { error: failure.error };
      }
      return undefined;
    },
  });
}

/** Opens a confirmation `<dialog>` listing all abandoned tasks that will be reopened together. */
export function confirmReopen(options: ReopenModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const { tasks, phases, coreStrings, strings } = options;
  const count = tasks.length;
  const more = count - 1;
  const title =
    more === 0
      ? coreStrings.t('reopen.titleOnly', options.taskId)
      : more === 1
        ? coreStrings.t('reopen.titleOne', options.taskId)
        : coreStrings.t('reopen.title', options.taskId, more);
  const confirmLabel = count === 1 ? coreStrings.t('reopen.buttonOnly') : coreStrings.t('reopen.button', count);

  const fragment = doc.createDocumentFragment();
  const summary = doc.createElement('div');
  summary.className = 'cf-summary';
  const detail = doc.createElement('p');
  detail.textContent = coreStrings.t('reopen.detail');
  summary.appendChild(detail);

  const graph = doc.createElement('div');
  graph.className = 'cf-graph';
  const list = doc.createElement('ul');
  for (const task of tasks) {
    list.appendChild(
      createTaskListItem(doc, {
        id: task.id,
        title: task.title,
        phaseLabel: phases[task.phase] ?? task.phase,
        iconGroup: 'abandoned',
      }),
    );
  }
  graph.appendChild(list);
  fragment.append(summary, graph);

  return openModalDialog({
    doc,
    title,
    role: 'dialog',
    body: fragment,
    cancelLabel: strings['dialog.cancel'],
    confirmLabel,
    confirmBusyLabel: strings['reopen.reopening'],
    confirmDanger: false,
    initialFocus: 'cancel',
    returnFocusTo: () => findTaskFocusTarget(doc, options.planId, options.taskId, 'reopen'),
    onConfirm: options.onReopen,
  });
}

/** Opens a single-button alert `<dialog>` displaying a reader refusal or preview error. */
export function showRefusalDialog(options: RefusalModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const body = doc.createElement('p');
  body.className = 'ag-modal-warning';
  body.textContent = options.message;

  return openModalDialog({
    doc,
    title: options.title,
    role: 'alertdialog',
    icon: createWarningIcon(doc),
    body,
    cancelLabel: options.strings['dialog.close'],
    initialFocus: 'cancel',
    returnFocusTo: () => findTaskFocusTarget(doc, options.planId, options.taskId, options.action ?? 'giveUp'),
  });
}

/**
 * Opens an accessible `<dialog>` for quick idea capture (title, auto-suggested slug, optional summary and open questions).
 * Validates title and slug locally and keeps the modal open on validation or collision errors.
 */
export function openNewIdeaModal(options: NewIdeaModalOptions): Promise<boolean> {
  const doc = options.doc ?? document;
  const { strings } = options;
  let titleInput: HTMLInputElement | null = null;
  let slugInput: HTMLInputElement | null = null;
  let summaryInput: HTMLTextAreaElement | null = null;
  let questionsInput: HTMLTextAreaElement | null = null;

  return openModalDialog({
    doc,
    title: strings['ideaNew.title'],
    role: 'dialog',
    className: 'ag-modal-idea-new',
    cancelLabel: strings['dialog.cancel'],
    confirmLabel: strings['ideaNew.confirm'],
    confirmBusyLabel: strings['ideaNew.creating'],
    initialFocus: () => titleInput,
    returnFocusTo: options.returnFocusTo ?? (() => doc.querySelector<HTMLElement>('[data-action="idea-new"]')),
    body: (controls) => {
      const seq = modalSeq;
      const form = doc.createElement('div');
      form.className = 'ag-idea-form';

      const makeField = (id: string, labelText: string, control: HTMLElement, hintEl?: HTMLElement): HTMLDivElement => {
        const field = doc.createElement('div');
        field.className = 'ag-idea-field';
        const label = doc.createElement('label');
        label.className = 'cf-label ag-idea-label';
        label.htmlFor = id;
        label.textContent = labelText;
        field.append(label, control);
        if (hintEl) field.appendChild(hintEl);
        return field;
      };

      const titleId = `ag-idea-title-${seq}`;
      const title = doc.createElement('input');
      title.id = titleId;
      title.className = 'cf-reason ag-idea-input';
      title.type = 'text';
      title.autocomplete = 'off';
      title.placeholder = strings['ideaNew.titlePlaceholder'];
      title.dataset.ideaField = 'title';
      title.setAttribute('aria-describedby', controls.errorBannerId);
      titleInput = title;

      const slugId = `ag-idea-slug-${seq}`;
      const slug = doc.createElement('input');
      slug.id = slugId;
      slug.className = 'cf-reason ag-idea-input ag-idea-slug';
      slug.type = 'text';
      slug.autocomplete = 'off';
      slug.spellcheck = false;
      slug.placeholder = 'my-idea';
      slug.dataset.ideaField = 'slug';
      slug.setAttribute('aria-describedby', controls.errorBannerId);
      slugInput = slug;

      const slugHint = doc.createElement('p');
      slugHint.className = 'ag-idea-hint';
      const updateSlugHint = () => {
        const current = slug.value.trim() || normalizeIdeaSlug(title.value) || '<slug>';
        slugHint.textContent = strings['ideaNew.slugHint'].replace('{0}', `agent_plans/_ideas/${current}.md`);
      };
      updateSlugHint();

      let slugManuallyEdited = false;
      title.addEventListener('input', () => {
        if (title.getAttribute('aria-invalid') === 'true' && title.value.trim().length > 0) {
          title.setAttribute('aria-invalid', 'false');
          controls.clearError();
        }
        if (!slugManuallyEdited) {
          slug.value = normalizeIdeaSlug(title.value);
          slug.setAttribute('aria-invalid', 'false');
        }
        updateSlugHint();
      });

      slug.addEventListener('input', () => {
        const suggested = normalizeIdeaSlug(title.value);
        slugManuallyEdited = slug.value.trim().length > 0 && slug.value !== suggested;
        if (slug.getAttribute('aria-invalid') === 'true' && isValidIdeaSlug(slug.value.trim())) {
          slug.setAttribute('aria-invalid', 'false');
          controls.clearError();
        }
        updateSlugHint();
      });

      const summaryId = `ag-idea-summary-${seq}`;
      const summary = doc.createElement('textarea');
      summary.id = summaryId;
      summary.className = 'ag-idea-textarea';
      summary.rows = 3;
      summary.placeholder = strings['ideaNew.summaryPlaceholder'];
      summary.dataset.ideaField = 'summary';
      summaryInput = summary;

      const questionsId = `ag-idea-questions-${seq}`;
      const questions = doc.createElement('textarea');
      questions.id = questionsId;
      questions.className = 'ag-idea-textarea';
      questions.rows = 3;
      questions.placeholder = strings['ideaNew.questionsPlaceholder'];
      questions.dataset.ideaField = 'questions';
      questionsInput = questions;

      form.append(
        makeField(titleId, strings['ideaNew.titleLabel'], title),
        makeField(slugId, strings['ideaNew.slugLabel'], slug, slugHint),
        makeField(summaryId, strings['ideaNew.summaryLabel'], summary),
        makeField(questionsId, strings['ideaNew.questionsLabel'], questions),
      );
      return form;
    },
    onConfirm: async () => {
      const title = titleInput?.value.trim() ?? '';
      if (!title) {
        titleInput?.setAttribute('aria-invalid', 'true');
        return { error: strings['ideaNew.titleRequired'], focus: titleInput };
      }

      const rawSlug = slugInput?.value.trim() ?? '';
      const effectiveSlug = rawSlug.length > 0 ? rawSlug : normalizeIdeaSlug(title);
      if (!isValidIdeaSlug(effectiveSlug)) {
        slugInput?.setAttribute('aria-invalid', 'true');
        return { error: strings['ideaNew.slugInvalid'], focus: slugInput };
      }

      const summary = summaryInput?.value.trim() ?? '';
      const questions = normalizeIdeaQuestions(questionsInput?.value ?? '');
      const failure = await options.onCreate({
        title,
        slug: effectiveSlug,
        ...(summary ? { summary } : {}),
        ...(questions.length > 0 ? { questions } : {}),
      });
      if (typeof failure === 'string') return failure;
      if (failure && typeof failure === 'object') {
        if (failure.isTitleError) {
          titleInput?.setAttribute('aria-invalid', 'true');
          return { error: failure.error, focus: titleInput };
        }
        if (failure.isSlugError) {
          slugInput?.setAttribute('aria-invalid', 'true');
          return { error: failure.error, focus: slugInput };
        }
        return { error: failure.error };
      }
      return undefined;
    },
  });
}
