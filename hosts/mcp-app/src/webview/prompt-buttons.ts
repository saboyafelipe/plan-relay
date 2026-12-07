// Prompt buttons of the read screens: a press puts the action's prompt in the host's message box through
// `sendMessage`, and the person sends it with Enter. The text comes from the shared panel model, the same the agent's
// pane runs. Drawn only where the host advertises `message` and the host entry brings no prompt buttons of its own.
import type { McpUiHostCapabilities } from './sdk.ts';
import { screenOpenPlanPrompt, screenRunTaskPrompt } from '../../../../core/panel/src/prompts.ts';
import type barEn from './i18n/en.json';

type PromptStrings = typeof barEn;

/** The `ui/message` request a prompt button sends: the prompt as the person's own text. */
export interface PromptMessage {
  role: 'user';
  content: Array<{ type: 'text'; text: string }>;
}

/** `app.sendMessage`, as the screen sees it. */
export type SendPrompt = (params: PromptMessage) => Promise<unknown>;

/** The groups whose tasks have Run (available, owner) or Resume (in progress), as in the agent's pane. */
const EXECUTABLE: ReadonlySet<string> = new Set(['available', 'owner', 'in-progress']);

/** Returns true when the MCP App host advertised support for `ui/message` (`app.sendMessage`). */
export function hasMessageCapability(capabilities: McpUiHostCapabilities | undefined): boolean {
  return Boolean(capabilities?.message);
}

/** Whether a task of this group gets a Run or Resume button. */
export function isExecutable(group: string): boolean {
  return EXECUTABLE.has(group);
}

/**
 * The prompt that runs or resumes a task, in the package of the plan's language: a phrase that ends with the skill
 * command, because the Claude host refuses a screen message that starts with a slash.
 */
export function runTaskPrompt(plan: string, id: string, language: string): string {
  return screenRunTaskPrompt(plan, id, language);
}

/** The prompt that opens a plan (its progress and the next task): a phrase that ends with the skill command. */
export function openPlanText(plan: string, language: string): string {
  return screenOpenPlanPrompt(plan, language);
}

/** The text of the first text block of a result, trimmed, or undefined. */
function firstText(res: unknown): string | undefined {
  const content = (res as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return undefined;
  for (const block of content as Array<{ type?: unknown; text?: unknown }>) {
    if (block?.type === 'text' && typeof block.text === 'string' && block.text.trim()) return block.text.trim();
  }
  return undefined;
}

/** The host's reason for a refusal: the message of an Error or of a JSON-RPC error object, or undefined. */
function rejectionReason(err: unknown): string | undefined {
  const message = (err as { message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' && message.trim() ? message.trim() : undefined;
}

export interface PromptButtonOptions {
  doc: Document;
  action: string;
  label: string;
  text: string;
  strings: PromptStrings;
  send: SendPrompt;
  /** Called after the host took the prompt, with the notice to show, or after it refused, with the error. */
  onDone: (result: { notice: string } | { error: string }) => void;
  className?: string;
  taskId?: string;
}

/** A button that puts `text` in the message box; its tooltip says the text waits there for Enter. */
export function createPromptButton(options: PromptButtonOptions): HTMLButtonElement {
  const { doc, strings } = options;
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = options.className ?? 'ag-btn ag-btn-sm';
  btn.dataset.agAction = options.action;
  if (options.taskId) btn.dataset.taskId = options.taskId;
  btn.textContent = options.label;
  btn.title = strings['prompt.hint'];
  btn.setAttribute('aria-description', strings['prompt.hint']);
  btn.addEventListener('click', () => {
    options.send({ role: 'user', content: [{ type: 'text', text: options.text }] }).then(
      (res) =>
        options.onDone(
          (res as { isError?: boolean } | undefined)?.isError
            ? { error: firstText(res) ?? strings['prompt.errorFallback'] }
            : { notice: strings['prompt.placed'].replace('{0}', options.text) },
        ),
      (err: unknown) => options.onDone({ error: rejectionReason(err) ?? strings['prompt.errorFallback'] }),
    );
  });
  return btn;
}
