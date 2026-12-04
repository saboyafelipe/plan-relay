export interface WebviewLocaleInputs {
  explicitToolLocale?: string | undefined;
  hostLocale?: string | undefined;
  snapshotLanguage?: string | undefined;
  navigatorLanguage?: string | undefined;
}

function cleanLocale(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

/** Resolves the UI display locale from tool arguments, host context, snapshot plan language, or browser navigator. */
export function resolveDisplayLocale(inputs: WebviewLocaleInputs): string {
  return (
    cleanLocale(inputs.explicitToolLocale) ??
    cleanLocale(inputs.hostLocale) ??
    cleanLocale(inputs.snapshotLanguage) ??
    cleanLocale(inputs.navigatorLanguage) ??
    'en'
  );
}

/**
 * Resolves the optional `locale` argument sent on snapshot polling / workspace switches.
 * Returns `undefined` when neither tool input nor host context pins a locale so the server
 * can auto-detect from the active workspace's plans.
 */
export function resolveRequestLocale(inputs: WebviewLocaleInputs): string | undefined {
  return cleanLocale(inputs.explicitToolLocale) ?? cleanLocale(inputs.hostLocale);
}

/** Resolves the locale passed to explicit user action tools (modals, inbox edits, diagnostics). */
export function resolveActionLocale(inputs: WebviewLocaleInputs): string {
  return resolveDisplayLocale(inputs);
}
