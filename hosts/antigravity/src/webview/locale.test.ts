import { describe, expect, it } from 'vitest';
import { resolveActionLocale, resolveDisplayLocale, resolveRequestLocale } from './locale.ts';

describe('webview dynamic locale resolution', () => {
  it('prefers explicit tool locale, then host context locale, then snapshot language, then navigator, then en', () => {
    expect(
      resolveDisplayLocale({
        explicitToolLocale: 'pt-BR',
        hostLocale: 'en-US',
        snapshotLanguage: 'en',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('pt-BR');

    expect(
      resolveDisplayLocale({
        hostLocale: 'pt-BR',
        snapshotLanguage: 'en',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('pt-BR');

    expect(
      resolveDisplayLocale({
        snapshotLanguage: 'pt-BR',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('pt-BR');

    expect(
      resolveDisplayLocale({
        navigatorLanguage: 'pt-BR',
      }),
    ).toBe('pt-BR');

    expect(resolveDisplayLocale({})).toBe('en');
  });

  it('omits request locale when neither explicit tool locale nor host locale is set so server follows workspace plan language', () => {
    expect(
      resolveRequestLocale({
        snapshotLanguage: 'pt-BR',
        navigatorLanguage: 'en-US',
      }),
    ).toBeUndefined();

    expect(
      resolveRequestLocale({
        hostLocale: 'en-US',
        snapshotLanguage: 'pt-BR',
      }),
    ).toBe('en-US');

    expect(
      resolveRequestLocale({
        explicitToolLocale: 'pt-BR',
        hostLocale: 'en-US',
      }),
    ).toBe('pt-BR');
  });

  it('resolves action locale with full fallback chain', () => {
    expect(resolveActionLocale({ snapshotLanguage: 'pt-BR', navigatorLanguage: 'en-US' })).toBe('pt-BR');
    expect(resolveActionLocale({ navigatorLanguage: 'en-US' })).toBe('en-US');
    expect(resolveActionLocale({})).toBe('en');
  });
});
