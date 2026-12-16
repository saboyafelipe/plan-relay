// Shared browser-safe MCP App inline-host helpers (theming, locale lookup, and file resolution).
import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from './sdk.ts';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';

export type InlineStrings = typeof barEn;

/** What a host entry hands to a shared screen. Without `openFile`, the screen shows no "open file" button. */
export interface InlineAppOptions {
  /** Opens a plan-relative file in the host's own viewer (typically after `resolvePlanFileUri`). */
  openFile?: (app: App, planDir: string, file: string) => Promise<void>;
  /**
   * `false` when the host already gives the person its own way to send an action's prompt: the screen then draws no
   * prompt buttons. Otherwise they appear wherever the host advertises `message`.
   */
  promptButtons?: boolean;
  /**
   * `true` when the host reads the server's `plan-relay://` resources: «Attach» then sends a `resource_link` after the
   * text. Otherwise it sends the text alone, which is what a host that cannot read the resource uses.
   */
  resourceLinks?: boolean;
}

const INLINE_TABLES = { 'pt-BR': barPtBR, en: barEn } as const;

/** Returns the localized UI string table for a given locale tag. */
export function inlineStringsFor(locale?: string): InlineStrings {
  const lang = locale && locale.trim().length > 0 ? locale : 'en';
  return lang.toLowerCase().startsWith('pt') ? INLINE_TABLES['pt-BR'] : INLINE_TABLES.en;
}

/** Resolves the effective UI locale from payload preference, host context, or browser navigator. */
export function resolveInlineLocale(app: App, preferredLocale?: string): string {
  if (preferredLocale && preferredLocale.trim().length > 0) return preferredLocale;
  const hostLocale = app.getHostContext()?.locale;
  if (hostLocale && hostLocale.trim().length > 0) return hostLocale;
  return navigator.language || 'en';
}

/** Applies the host's light/dark theme and CSS style variables to the inline document. */
export function applyInlineTheme(doc: Document, ctx: McpUiHostContext | undefined): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    doc.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

/** Extracts a readable message from an MCP CallToolResult or error value. */
export function extractInlineToolError(result: { content?: Array<{ type: string; text?: string }> }, fallback: string): string {
  const first = result.content?.[0];
  return first && first.type === 'text' && first.text ? first.text : fallback;
}

/**
 * Resolves a plan-relative file to a URI through the server's `pr_resolve_file` tool.
 * Returns `undefined` when the tool is missing or refuses; a host entry turns the URI into its own "open file" request.
 */
export async function resolvePlanFileUri(app: App, planDir: string, file: string): Promise<string | undefined> {
  try {
    const resolved = await app.callServerTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file },
    });
    return (resolved.structuredContent as { uri?: string } | undefined)?.uri || undefined;
  } catch {
    return undefined;
  }
}
