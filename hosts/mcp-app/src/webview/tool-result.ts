// Reads a screen's data out of a tool result, and notices when no result ever arrives.

/** The `_meta` key under which the server sends a screen's data (the server writes the same key). */
export const SCREEN_DATA_META_KEY = 'plan-relay/screen-data';

/** The parts of an MCP CallToolResult a screen reads. */
export interface ScreenToolResult {
  _meta?: { [key: string]: unknown } | undefined;
  structuredContent?: unknown;
  content?: ReadonlyArray<{ type: string; text?: string }>;
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The screen's data: the object under `SCREEN_DATA_META_KEY` in `_meta`, else `structuredContent`,
 * else the first text block that holds a JSON object.
 * The server puts the data in `_meta` when the client hands it to the screen without counting it
 * against the model's tool-result limit; `structuredContent` then holds only a brief for the model.
 * A client may recreate a screen and hand the new instance the result as the model saw it, with the
 * structuredContent serialized into the text and no structuredContent field.
 */
export function toolResultData(result: ScreenToolResult): unknown {
  const fromMeta = result._meta?.[SCREEN_DATA_META_KEY];
  if (isObject(fromMeta)) return fromMeta;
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
