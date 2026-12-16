// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asDiagnosticsData,
  diagnosticsIndicatorState,
  installCommandFor,
  openDiagnosticsModal,
  type DiagnosticsData,
} from './diagnostics.ts';
import barEn from '../../../mcp-app/src/webview/i18n/en.json';
import barPtBR from '../../../mcp-app/src/webview/i18n/pt-BR.json';

function makeDiagnostics(overrides: Partial<DiagnosticsData> = {}): DiagnosticsData {
  return {
    bridgeConnected: true,
    bridge: {
      connected: true,
      listening: true,
      state: 'connected',
      hasAddress: true,
      hasToken: true,
      hasProjectId: true,
    },
    dependencies: {
      jq: { id: 'jq', available: true, status: 'ok', required: true, version: '1.7.1' },
      git: { id: 'git', available: true, status: 'ok', required: false, version: '2.44.0' },
      python3: {
        id: 'python3',
        available: true,
        status: 'ok',
        required: false,
        version: '3.12.2',
        minVersion: '3.10',
        meetsMinVersion: true,
      },
    },
    pluginVersion: '0.1.0',
    customizationUri: 'customization://plan-relay',
    platform: 'darwin',
    ok: true,
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('diagnostics helpers and modal', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('narrows valid diagnostic payloads with asDiagnosticsData', () => {
    expect(asDiagnosticsData(undefined)).toBeUndefined();
    expect(asDiagnosticsData({ bridgeConnected: true })).toBeUndefined();
    const valid = makeDiagnostics();
    expect(asDiagnosticsData(valid)).toEqual(valid);
  });

  it('computes indicator states from snapshot hints and full diagnostics', () => {
    expect(diagnosticsIndicatorState(undefined)).toBe('unknown');
    expect(
      diagnosticsIndicatorState({
        environment: { ok: false, checks: [{ id: 'jq', status: 'missing', required: true, detail: 'missing' }] },
      }),
    ).toBe('warn');
    expect(
      diagnosticsIndicatorState({
        environment: { ok: true, checks: [{ id: 'jq', status: 'ok', required: true, detail: '/usr/bin/jq' }] },
        conversationService: { available: false, reason: 'missing_env', active: [] },
      }),
    ).toBe('waiting');
    expect(
      diagnosticsIndicatorState({
        environment: { ok: true, checks: [{ id: 'jq', status: 'ok', required: true, detail: '/usr/bin/jq' }] },
        conversationService: { available: true, active: [] },
      }),
    ).toBe('ok');

    expect(
      diagnosticsIndicatorState(
        undefined,
        makeDiagnostics({
          bridgeConnected: false,
          bridge: {
            connected: false,
            listening: true,
            state: 'waiting',
            hasAddress: false,
            hasToken: false,
            hasProjectId: false,
          },
          ok: false,
        }),
      ),
    ).toBe('waiting');

    expect(
      diagnosticsIndicatorState(
        undefined,
        makeDiagnostics({
          dependencies: {
            jq: { id: 'jq', available: true, status: 'ok', required: true, version: '1.7.1' },
            git: { id: 'git', available: true, status: 'ok', required: false, version: '2.44.0' },
            python3: {
              id: 'python3',
              available: true,
              status: 'outdated',
              required: false,
              version: '3.9.6',
              minVersion: '3.10',
              meetsMinVersion: false,
            },
          },
          ok: false,
        }),
      ),
    ).toBe('warn');
  });

  it('provides OS-appropriate install commands', () => {
    expect(installCommandFor('jq', 'darwin')).toBe('brew install jq');
    expect(installCommandFor('jq', 'linux')).toBe('sudo apt install jq');
    expect(installCommandFor('jq', 'win32')).toBe('winget install jqlang.jq');
    expect(installCommandFor('python3', 'darwin')).toBe('brew install python@3.12');
  });

  it('renders healthy diagnostics with plugin version, bridge OK, tool versions, and customization:// link', async () => {
    const trigger = document.createElement('button');
    trigger.id = 'ag-diagnostics-btn';
    document.body.appendChild(trigger);
    trigger.focus();

    const loadDiagnostics = vi.fn().mockResolvedValue(makeDiagnostics({ pluginVersion: '0.2.0' }));
    const writeClipboard = vi.fn().mockResolvedValue(undefined);

    const modalPromise = openDiagnosticsModal({
      strings: barEn,
      loadDiagnostics,
      writeClipboard,
      returnFocusTo: () => trigger,
    });

    await flushMicrotasks();

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal-diagnostics');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('0.2.0');
    expect(dialog?.textContent).toContain('1.7.1');
    expect(dialog?.textContent).toContain('2.44.0');
    expect(dialog?.textContent).toContain('3.12.2');

    const link = dialog?.querySelector<HTMLAnchorElement>('a[href="customization://plan-relay"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('Plan Relay');

    const copyBtn = dialog?.querySelector<HTMLButtonElement>('[data-ag-action="copy-customization-uri"]');
    copyBtn?.click();
    await flushMicrotasks();
    expect(writeClipboard).toHaveBeenCalledWith('customization://plan-relay');
    expect(copyBtn?.textContent).toBe(barEn['diag.copiedUri']);

    dialog?.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')?.click();
    await expect(modalPromise).resolves.toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('renders actionable install hints for missing jq, outdated python3, and waiting bridge in pt-BR', async () => {
    const diag = makeDiagnostics({
      bridgeConnected: false,
      bridge: {
        connected: false,
        listening: true,
        state: 'waiting',
        hasAddress: false,
        hasToken: false,
        hasProjectId: false,
      },
      dependencies: {
        jq: { id: 'jq', available: false, status: 'missing', required: true },
        git: { id: 'git', available: false, status: 'missing', required: false },
        python3: {
          id: 'python3',
          available: true,
          status: 'outdated',
          required: false,
          version: '3.9.6',
          minVersion: '3.10',
          meetsMinVersion: false,
        },
      },
      platform: 'darwin',
      ok: false,
    });

    const loadDiagnostics = vi.fn().mockResolvedValue(diag);
    const modalPromise = openDiagnosticsModal({
      strings: barPtBR,
      loadDiagnostics,
    });

    await flushMicrotasks();

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal-diagnostics');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(barPtBR['diag.badgeWaiting']);
    expect(dialog?.textContent).toContain(barPtBR['diag.badgeMissing']);
    expect(dialog?.textContent).toContain(barPtBR['diag.badgeOutdated']);
    expect(dialog?.textContent).toContain('brew install jq');
    expect(dialog?.textContent).toContain('xcode-select --install');
    expect(dialog?.textContent).toContain('brew install python@3.12');
    expect(dialog?.textContent).toContain('3.9.6');

    dialog?.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')?.click();
    await expect(modalPromise).resolves.toBe(false);
  });

  it('re-checks diagnostics in place and shows inline errors when loading fails', async () => {
    const initial = makeDiagnostics({
      bridgeConnected: false,
      bridge: {
        connected: false,
        listening: true,
        state: 'waiting',
        hasAddress: false,
        hasToken: false,
        hasProjectId: false,
      },
      ok: false,
    });

    const refreshed = makeDiagnostics();
    const onDiagnosticsLoaded = vi.fn();
    const loadDiagnostics = vi.fn().mockRejectedValueOnce(new Error('Bridge check failed')).mockResolvedValueOnce(refreshed);

    const modalPromise = openDiagnosticsModal({
      strings: barEn,
      initialData: initial,
      loadDiagnostics,
      onDiagnosticsLoaded,
    });

    await flushMicrotasks();

    const dialog = document.querySelector<HTMLDialogElement>('dialog.ag-modal-diagnostics');
    const errorEl = dialog?.querySelector<HTMLElement>('.ag-modal-error');
    expect(errorEl?.hidden).toBe(false);
    expect(errorEl?.textContent).toBe('Bridge check failed');

    dialog?.querySelector<HTMLButtonElement>('[data-ag-action="diagnostics-refresh"]')?.click();
    await flushMicrotasks();

    expect(errorEl?.hidden).toBe(true);
    expect(onDiagnosticsLoaded).toHaveBeenCalledWith(refreshed);
    expect(dialog?.textContent).toContain(barEn['diag.bridgeConnected']);

    dialog?.querySelector<HTMLButtonElement>('[data-modal-action="cancel"]')?.click();
    await expect(modalPromise).resolves.toBe(false);
  });
});
