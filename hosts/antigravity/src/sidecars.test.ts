import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifySidecarPreset, parseCronSchedule, readPlanRelaySidecars, SIDECAR_DASHBOARD_URI } from './sidecars.ts';

describe('sidecars reader helpers', () => {
  it('parses CRON_TZ and TZ prefixes cleanly from args[0]', () => {
    expect(parseCronSchedule('CRON_TZ=America/Sao_Paulo 0 9 * * 1-5')).toEqual({
      rawSchedule: 'CRON_TZ=America/Sao_Paulo 0 9 * * 1-5',
      timezone: 'America/Sao_Paulo',
      cron: '0 9 * * 1-5',
      validCron: true,
    });

    expect(parseCronSchedule('TZ=Europe/Lisbon 30 2 * * *')).toEqual({
      rawSchedule: 'TZ=Europe/Lisbon 30 2 * * *',
      timezone: 'Europe/Lisbon',
      cron: '30 2 * * *',
      validCron: true,
    });

    expect(parseCronSchedule('0 * * * *')).toEqual({
      rawSchedule: '0 * * * *',
      cron: '0 * * * *',
      validCron: true,
    });

    expect(parseCronSchedule('not a cron')).toEqual({
      rawSchedule: 'not a cron',
      cron: 'not a cron',
      validCron: false,
    });
  });

  it('classifies digest, overnight, and custom presets accurately', () => {
    expect(
      classifySidecarPreset({
        id: 'plan-relay-daily-digest',
        displayName: 'Plan Relay: Daily Digest',
        prompt: 'Inspect agent_plans/ and report pending items.',
      }),
    ).toBe('digest');

    expect(
      classifySidecarPreset({
        id: 'plan-relay-overnight-alpha',
        displayName: 'Plan Relay: Overnight alpha',
        prompt: 'Run /plan-relay:run alpha in unattended mode.',
      }),
    ).toBe('overnight');

    expect(
      classifySidecarPreset({
        id: 'plan-relay-custom-sync',
        displayName: 'Custom Plan Reminder',
        prompt: 'Check workspace status.',
      }),
    ).toBe('custom');
  });
});

describe('readPlanRelaySidecars', () => {
  let tempRoot: string;
  let configDir: string;
  let sidecarsDir: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-sidecars-'));
    configDir = join(tempRoot, '.gemini', 'config');
    sidecarsDir = join(configDir, 'sidecars');
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('tolerates missing sidecars and user_config.json directories gracefully', async () => {
    const res = await readPlanRelaySidecars({ configDir });
    expect(res).toEqual({
      dashboardUri: SIDECAR_DASHBOARD_URI,
      sidecarsDir,
      available: false,
      userConfigFound: false,
      items: [],
    });
  });

  it('filters Plan Relay sidecars by prefix, tag, or prompt while ignoring unrelated sidecars', async () => {
    await mkdir(join(sidecarsDir, 'plan-relay-daily-digest'), { recursive: true });
    await mkdir(join(sidecarsDir, 'nightly-pilot'), { recursive: true });
    await mkdir(join(sidecarsDir, 'tagged-digest'), { recursive: true });
    await mkdir(join(sidecarsDir, 'unrelated-email-check'), { recursive: true });
    await mkdir(join(sidecarsDir, 'plan-relay-corrupt'), { recursive: true });

    await writeFile(
      join(sidecarsDir, 'plan-relay-daily-digest', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: [
          'CRON_TZ=America/Sao_Paulo 0 9 * * 1-5',
          'agentapi',
          'new-conversation',
          '--',
          'Inspect agent_plans/ and summarize unlocked owner tasks.',
        ],
        restart_policy: 'always',
        display_name: 'Plan Relay: Digest diário',
        description: 'Weekdays at 9:00 AM',
        agent_permissions: {
          workspace_uris: ['file:///ws/repo'],
          access_grants: ['command(sh agent_plans/demo/status.sh --json)'],
        },
      }),
      'utf8',
    );

    await writeFile(
      join(sidecarsDir, 'nightly-pilot', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: ['CRON_TZ=UTC 0 2 * * *', 'agentapi', 'new-conversation', '--', 'Run /plan-relay:run antigravity-nativo overnight.'],
        restart_policy: 'always',
        display_name: 'Overnight Antigravity Nativo',
        agent_permissions: {
          workspace_uris: ['file:///ws/plan-relay'],
          access_grants: [],
        },
      }),
      'utf8',
    );

    await writeFile(
      join(sidecarsDir, 'tagged-digest', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        tags: ['plan-relay'],
        args: ['CRON_TZ=America/New_York 0 8 * * *', 'agentapi', 'new-conversation', '--', 'Summarize agent_plans/demo status.'],
        restart_policy: 'always',
        display_name: 'Tagged Plan Digest',
      }),
      'utf8',
    );

    await writeFile(
      join(sidecarsDir, 'unrelated-email-check', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: ['CRON_TZ=UTC 0 8 * * *', 'agentapi', 'new-conversation', '--', 'Summarize unread emails.'],
        restart_policy: 'always',
        display_name: 'Email Digest',
      }),
      'utf8',
    );

    await writeFile(join(sidecarsDir, 'plan-relay-corrupt', 'sidecar.json'), '{not-json', 'utf8');

    const userConfig = {
      sidecars: {
        'plan-relay-daily-digest': { enabled: true },
        'nightly-pilot': { enabled: false },
      },
    };
    const userConfigPath = join(configDir, 'user_config.json');
    await writeFile(userConfigPath, JSON.stringify(userConfig), 'utf8');
    await chmod(userConfigPath, 0o600);

    const res = await readPlanRelaySidecars({ configDir });
    expect(res.available).toBe(true);
    expect(res.userConfigFound).toBe(true);
    expect(res.dashboardUri).toBe('sidecar://dashboard');
    expect(res.items.map((item) => item.id)).toEqual(['nightly-pilot', 'plan-relay-corrupt', 'plan-relay-daily-digest', 'tagged-digest']);

    const nightly = res.items.find((i) => i.id === 'nightly-pilot');
    expect(nightly).toMatchObject({
      id: 'nightly-pilot',
      displayName: 'Overnight Antigravity Nativo',
      preset: 'overnight',
      plan: 'antigravity-nativo',
      cron: '0 2 * * *',
      timezone: 'UTC',
      state: 'disabled',
      enabled: false,
      grantCount: 0,
      workspaceUris: ['file:///ws/plan-relay'],
      valid: true,
    });

    const digest = res.items.find((i) => i.id === 'plan-relay-daily-digest');
    expect(digest).toMatchObject({
      id: 'plan-relay-daily-digest',
      displayName: 'Plan Relay: Digest diário',
      preset: 'digest',
      cron: '0 9 * * 1-5',
      timezone: 'America/Sao_Paulo',
      state: 'enabled',
      enabled: true,
      grantCount: 1,
      workspaceUris: ['file:///ws/repo'],
      valid: true,
    });

    const tagged = res.items.find((i) => i.id === 'tagged-digest');
    expect(tagged).toMatchObject({
      id: 'tagged-digest',
      preset: 'digest',
      plan: 'demo',
      state: 'disabled',
      enabled: false,
      valid: true,
    });

    const corrupt = res.items.find((i) => i.id === 'plan-relay-corrupt');
    expect(corrupt).toMatchObject({
      id: 'plan-relay-corrupt',
      valid: false,
      error: 'Invalid sidecar.json',
    });

    // Read-only guarantee: user_config.json content stays byte-for-byte unchanged.
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(userConfigPath, 'utf8')).toBe(JSON.stringify(userConfig));
  });

  it('supports user_config.json without sidecar entries as unknown state', async () => {
    await mkdir(join(sidecarsDir, 'plan-relay-digest'), { recursive: true });
    await writeFile(
      join(sidecarsDir, 'plan-relay-digest', 'sidecar.json'),
      JSON.stringify({
        builtin: 'schedule',
        args: ['CRON_TZ=UTC 0 9 * * *', 'agentapi', 'new-conversation', '--', 'Check agent_plans/.'],
        restart_policy: 'always',
        display_name: 'Digest',
      }),
      'utf8',
    );
    await writeFile(join(configDir, 'user_config.json'), JSON.stringify({ theme: 'dark' }), 'utf8');

    const res = await readPlanRelaySidecars({ configDir });
    expect(res.userConfigFound).toBe(true);
    expect(res.items[0]?.state).toBe('unknown');
    expect(res.items[0]?.enabled).toBeUndefined();
  });
});
