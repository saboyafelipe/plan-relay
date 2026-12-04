// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asAutomationsData, createAutomationsManager, type AutomationsSnapshot, type AutomationsSnapshotData } from './automations.ts';
import barEn from '../../../mcp-app/src/webview/i18n/en.json';
import barPtBR from '../../../mcp-app/src/webview/i18n/pt-BR.json';

function makeAutomations(overrides: Partial<AutomationsSnapshotData> = {}): AutomationsSnapshotData {
  return {
    dashboardUri: 'sidecar://dashboard',
    sidecarsDir: '/home/user/.gemini/config/sidecars',
    available: true,
    userConfigFound: true,
    items: [
      {
        id: 'plan-relay-daily-digest',
        displayName: 'Plan Relay: Daily Digest',
        description: 'Checks unlocked owner tasks every morning.',
        builtin: 'schedule',
        restartPolicy: 'always',
        preset: 'digest',
        cron: '0 9 * * 1-5',
        timezone: 'America/Sao_Paulo',
        rawSchedule: 'CRON_TZ=America/Sao_Paulo 0 9 * * 1-5',
        state: 'enabled',
        enabled: true,
        grantCount: 2,
        workspaceUris: ['file:///ws/repo'],
        valid: true,
      },
      {
        id: 'plan-relay-overnight-alpha',
        displayName: 'Overnight Alpha',
        builtin: 'schedule',
        restartPolicy: 'always',
        preset: 'overnight',
        plan: 'alpha',
        cron: '0 2 * * *',
        timezone: 'UTC',
        rawSchedule: 'CRON_TZ=UTC 0 2 * * *',
        state: 'disabled',
        enabled: false,
        grantCount: 0,
        workspaceUris: [],
        valid: true,
      },
    ],
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('automations panel section', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('narrows valid sidecar status payloads with asAutomationsData', () => {
    expect(asAutomationsData(undefined)).toBeUndefined();
    expect(asAutomationsData({ available: true })).toBeUndefined();
    const valid = makeAutomations();
    expect(asAutomationsData(valid)).toEqual(valid);
  });

  it('stays hidden until snapshot automations arrive, then renders empty state with sidecar://dashboard link', () => {
    const bar = document.createElement('section');
    document.body.appendChild(bar);
    const holder: { snap?: AutomationsSnapshot } = {};

    const manager = createAutomationsManager({
      automationsBar: bar,
      getSnapshot: () => holder.snap,
      getStrings: () => barEn,
    });

    expect(bar.hidden).toBe(true);

    holder.snap = {
      language: 'en',
      automations: makeAutomations({ available: false, userConfigFound: false, items: [] }),
    };
    manager.sync();

    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain(barEn['auto.title']);
    expect(bar.textContent).toContain('/plan-relay:schedule');
    const link = bar.querySelector<HTMLAnchorElement>('a[data-ag-action="sidecar-dashboard"]');
    expect(link?.getAttribute('href')).toBe('sidecar://dashboard');
    manager.dispose();
  });

  it('renders Plan Relay sidecars with preset, cron, timezone, state badges, and localized pt-BR labels', () => {
    const bar = document.createElement('section');
    document.body.appendChild(bar);
    const snap = {
      language: 'pt-BR',
      automations: makeAutomations({
        items: [
          ...makeAutomations().items,
          {
            id: 'plan-relay-broken',
            displayName: 'Broken Automation',
            builtin: 'schedule',
            preset: 'custom',
            state: 'unknown',
            grantCount: 0,
            workspaceUris: [],
            valid: false,
            error: 'Missing or invalid cron schedule in args[0]',
          },
        ],
      }),
    };

    const manager = createAutomationsManager({
      automationsBar: bar,
      getSnapshot: () => snap,
      getStrings: () => barPtBR,
    });

    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain('Plan Relay: Daily Digest');
    expect(bar.textContent).toContain('0 9 * * 1-5');
    expect(bar.textContent).toContain('America/Sao_Paulo');
    expect(bar.textContent).toContain(barPtBR['auto.presetDigest']);
    expect(bar.textContent).toContain(barPtBR['auto.stateEnabled']);
    expect(bar.textContent).toContain(barPtBR['auto.presetOvernight']);
    expect(bar.textContent).toContain(barPtBR['auto.stateDisabled']);
    expect(bar.textContent).toContain(barPtBR['auto.stateUnknown']);
    expect(bar.textContent).toContain(barPtBR['auto.invalidBadge']);
    expect(bar.textContent).toContain('Plano: alpha');

    // Toggle collapse/expand hides and restores the list cleanly.
    const toggleBtn = bar.querySelector<HTMLButtonElement>('[data-ag-action="toggle-automations"]');
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');
    toggleBtn?.click();
    expect(bar.querySelector('.ag-auto-list')).toBeNull();
    expect(bar.querySelector('[data-ag-action="toggle-automations"]')?.getAttribute('aria-expanded')).toBe('false');
    bar.querySelector<HTMLButtonElement>('[data-ag-action="toggle-automations"]')?.click();
    expect(bar.querySelectorAll('.ag-auto-item')).toHaveLength(3);

    manager.dispose();
  });

  it('refreshes automations via loadAutomations and shows inline error when refresh fails', async () => {
    const bar = document.createElement('section');
    document.body.appendChild(bar);
    const snap = {
      language: 'en',
      automations: makeAutomations({ items: [] }),
    };

    const refreshed = makeAutomations();
    const loadAutomations = vi.fn().mockRejectedValueOnce(new Error('Read failed')).mockResolvedValueOnce(refreshed);

    const manager = createAutomationsManager({
      automationsBar: bar,
      getSnapshot: () => snap,
      getStrings: () => barEn,
      loadAutomations,
    });

    bar.querySelector<HTMLButtonElement>('[data-ag-action="refresh-automations"]')?.click();
    await flushMicrotasks();
    expect(bar.querySelector('.ag-auto-error')?.textContent).toBe('Read failed');

    bar.querySelector<HTMLButtonElement>('[data-ag-action="refresh-automations"]')?.click();
    await flushMicrotasks();
    expect(bar.querySelector('.ag-auto-error')).toBeNull();
    expect(bar.querySelectorAll('.ag-auto-item')).toHaveLength(2);
    manager.dispose();
  });
});
