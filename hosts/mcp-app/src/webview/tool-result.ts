// Reads a screen's data out of a tool result, and notices when no result ever arrives.

/** The parts of an MCP CallToolResult a screen reads. */
export interface ScreenToolResult {
  structuredContent?: unknown;
  content?: ReadonlyArray<{ type: string; text?: string }>;
}

/**
 * The screen's data: `structuredContent`, else the first text block that holds a JSON object.
 * A client may recreate a screen and hand the new instance the result as the model saw it, with the
 * structuredContent serialized into the text and no structuredContent field.
 */
export function toolResultData(result: ScreenToolResult): unknown {
  if (result.structuredContent && typeof result.structuredContent === 'object') return result.structuredContent;
  for (const block of result.content ?? []) {
    if (block.type !== 'text' || !block.text) continue;
    const text = block.text.trim();
    if (!text.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // Not JSON: a plain summary for the model.
    }
  }
  return undefined;
}

/** How long a screen waits for a tool result before it tells the user what to do. */
export const STALL_TIMEOUT_MS = 10_000;

export interface StallWatch {
  /** A result arrived (data or error): the stall notice is no longer due. */
  settle(): void;
}

/** Calls `onStall` once if `settle` is not called within `timeoutMs`. */
export function watchForStall(onStall: () => void, timeoutMs: number = STALL_TIMEOUT_MS): StallWatch {
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    timer = undefined;
    onStall();
  }, timeoutMs);
  return {
    settle() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
