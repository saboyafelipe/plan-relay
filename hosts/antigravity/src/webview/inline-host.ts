// Shared browser-safe MCP App inline-host helpers (theming, locale lookup, and file opening).
import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { z } from 'zod/v4';
import barEn from './i18n/en.json';
import barPtBR from './i18n/pt-BR.json';

export type InlineStrings = typeof barEn;

const INLINE_TABLES = { 'pt-BR': barPtBR, en: barEn } as const;
const ToggleAuxPaneResult = z.object({ isError: z.boolean().optional() }).loose();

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

/** Applies Antigravity light/dark theme and CSS style variables to the inline document. */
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

/** Resolves a plan-relative file via `pr_resolve_file` and opens it in Antigravity's auxiliary pane when supported. */
export async function openPlanFileViaHost(app: App, planDir: string, file: string): Promise<void> {
  try {
    const resolved = await app.callServerTool({
      name: 'pr_resolve_file',
      arguments: { plan: planDir, file },
    });
    const uri = (resolved.structuredContent as { uri?: string } | undefined)?.uri;
    if (!uri) return;
    await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      } as unknown as Parameters<typeof app.request>[0],
      ToggleAuxPaneResult,
    );
  } catch {
    // Host surface does not support toggle-aux-pane or file resolution.
  }
}
