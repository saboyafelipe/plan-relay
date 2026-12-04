import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SIDECAR_DASHBOARD_URI = 'sidecar://dashboard';

export type SidecarPreset = 'digest' | 'overnight' | 'custom';
export type SidecarEnabledState = 'enabled' | 'disabled' | 'unknown';

export interface PlanRelaySidecarInfo {
  id: string;
  displayName: string;
  description?: string;
  builtin: string;
  restartPolicy?: string;
  preset: SidecarPreset;
  plan?: string;
  cron?: string;
  timezone?: string;
  rawSchedule?: string;
  state: SidecarEnabledState;
  enabled?: boolean;
  grantCount: number;
  workspaceUris: string[];
  valid: boolean;
  error?: string;
}

export interface SidecarsSnapshot {
  [key: string]: unknown;
  dashboardUri: typeof SIDECAR_DASHBOARD_URI;
  sidecarsDir: string;
  available: boolean;
  userConfigFound: boolean;
  items: PlanRelaySidecarInfo[];
}

export interface ReadSidecarsOptions {
  configDir?: string | undefined;
  sidecarsDir?: string | undefined;
  userConfigPath?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
}

export interface ParsedCronSchedule {
  rawSchedule: string;
  timezone?: string;
  cron: string;
  validCron: boolean;
}

type UserSidecarState = { state: SidecarEnabledState; enabled?: boolean };

const CRON_MACRO_RE = /^@(?:yearly|annually|monthly|weekly|daily|hourly|reboot)$/;
const CRON_FIELD_RE = /^[A-Za-z0-9*,/?#-]+$/;
const ENV_TZ_RE = /^(?:CRON_TZ|TZ)=([^\s]+)\s+(.+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveDefaultConfigDir(env?: NodeJS.ProcessEnv): string {
  const home = asNonEmptyString(env?.HOME) ?? asNonEmptyString(env?.USERPROFILE) ?? homedir();
  return join(home, '.gemini', 'config');
}

/** Parses an Antigravity schedule string (`CRON_TZ=<zone> <5-field cron>` or bare cron). */
export function parseCronSchedule(rawValue: unknown): ParsedCronSchedule | undefined {
  const rawSchedule = asNonEmptyString(rawValue);
  if (!rawSchedule) return undefined;

  const tzMatch = ENV_TZ_RE.exec(rawSchedule);
  const timezone = tzMatch?.[1]?.trim();
  const cron = (tzMatch?.[2] ?? rawSchedule).trim();
  const fields = cron.split(/\s+/);
  const validCron =
    CRON_MACRO_RE.test(cron) || (fields.length === 5 && fields.every((field) => field.length > 0 && CRON_FIELD_RE.test(field)));

  return {
    rawSchedule,
    ...(timezone ? { timezone } : {}),
    cron,
    validCron,
  };
}

function extractPromptFromArgs(args: unknown): string | undefined {
  if (!Array.isArray(args)) return undefined;
  const items: readonly unknown[] = args;
  const sepIndex = items.indexOf('--');
  if (sepIndex >= 0) {
    return asNonEmptyString(items[sepIndex + 1]);
  }
  const last = items[items.length - 1];
  const text = asNonEmptyString(last);
  if (!text || text === 'agentapi' || text === 'new-conversation') return undefined;
  return text;
}

function extractTargetPlan(prompt: string | undefined): string | undefined {
  if (!prompt) return undefined;
  const skillMatch = /\/plan-relay:[a-z-]+\s+(?:agent_plans\/)?([a-z0-9][a-z0-9._-]*)/i.exec(prompt);
  const candidate = skillMatch?.[1] ?? /agent_plans\/([a-z0-9][a-z0-9._-]*)/i.exec(prompt)?.[1];
  if (!candidate || candidate.startsWith('_') || candidate.startsWith('.')) return undefined;
  return candidate;
}

/** Classifies a Plan Relay scheduled sidecar into `digest`, `overnight`, or `custom`. */
export function classifySidecarPreset(input: {
  id: string;
  displayName?: string | undefined;
  description?: string | undefined;
  tags?: readonly string[] | undefined;
  prompt?: string | undefined;
}): SidecarPreset {
  const idAndTitle = [input.id, input.displayName ?? '', ...(input.tags ?? [])].join(' ').toLowerCase();
  const prompt = (input.prompt ?? '').toLowerCase();
  const description = (input.description ?? '').toLowerCase();

  if (/\/plan-relay:run\b/.test(prompt) || /\b(overnight|noturno|nightly|autopilot|piloto)\b/.test(idAndTitle)) {
    return 'overnight';
  }
  if (/\b(digest|resumo)\b/.test(`${idAndTitle} ${description} ${prompt}`)) {
    return 'digest';
  }
  return 'custom';
}

function extractTags(parsed: Record<string, unknown>): string[] {
  if (!Array.isArray(parsed.tags)) return [];
  return parsed.tags.map((item) => asNonEmptyString(item)).filter((item): item is string => Boolean(item));
}

function isPlanRelaySidecar(id: string, parsed: Record<string, unknown>, tags: readonly string[]): boolean {
  if (id === 'plan-relay' || id.startsWith('plan-relay-')) return true;
  if (tags.some((tag) => tag.toLowerCase() === 'plan-relay')) return true;
  if (asNonEmptyString(parsed.source)?.toLowerCase() === 'plan-relay') return true;
  if (isRecord(parsed.metadata) && asNonEmptyString(parsed.metadata.source)?.toLowerCase() === 'plan-relay') {
    return true;
  }
  if (Array.isArray(parsed.args)) {
    return parsed.args.some((arg) => typeof arg === 'string' && /\/plan-relay:[a-z-]+/i.test(arg));
  }
  return false;
}

function readUserSidecarMapEntry(collection: unknown, sidecarId: string): UserSidecarState | undefined {
  if (isRecord(collection)) {
    const entry = collection[sidecarId];
    if (typeof entry === 'boolean') {
      return { state: entry ? 'enabled' : 'disabled', enabled: entry };
    }
    if (isRecord(entry) && typeof entry.enabled === 'boolean') {
      return { state: entry.enabled ? 'enabled' : 'disabled', enabled: entry.enabled };
    }
    return undefined;
  }
  if (Array.isArray(collection)) {
    for (const item of collection) {
      if (!isRecord(item)) continue;
      const itemId = asNonEmptyString(item.id) ?? asNonEmptyString(item.sidecar_id) ?? asNonEmptyString(item.name);
      if (itemId === sidecarId && typeof item.enabled === 'boolean') {
        return { state: item.enabled ? 'enabled' : 'disabled', enabled: item.enabled };
      }
    }
  }
  return undefined;
}

function stringArrayContains(value: unknown, needle: string): boolean {
  return Array.isArray(value) && value.some((item) => typeof item === 'string' && item === needle);
}

async function readUserConfigStateLookup(
  userConfigPath: string,
): Promise<{ found: boolean; resolveState: (sidecarId: string) => UserSidecarState }> {
  let raw: string;
  try {
    raw = await readFile(userConfigPath, 'utf8');
  } catch {
    return { found: false, resolveState: () => ({ state: 'unknown' }) };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { found: false, resolveState: () => ({ state: 'unknown' }) };
  }

  if (!isRecord(parsed)) {
    return { found: false, resolveState: () => ({ state: 'unknown' }) };
  }

  const mapKeys = ['sidecars', 'sidecar_configs', 'sidecarConfigs', 'automations'] as const;
  const enabledListKeys = ['enabled_sidecars', 'enabledSidecars'] as const;
  const disabledListKeys = ['disabled_sidecars', 'disabledSidecars'] as const;

  const hasRecognizedSidecarSection =
    mapKeys.some((key) => isRecord(parsed[key]) || Array.isArray(parsed[key])) ||
    enabledListKeys.some((key) => Array.isArray(parsed[key])) ||
    disabledListKeys.some((key) => Array.isArray(parsed[key]));

  return {
    found: true,
    resolveState(sidecarId: string): UserSidecarState {
      for (const key of enabledListKeys) {
        if (stringArrayContains(parsed[key], sidecarId)) {
          return { state: 'enabled', enabled: true };
        }
      }
      for (const key of disabledListKeys) {
        if (stringArrayContains(parsed[key], sidecarId)) {
          return { state: 'disabled', enabled: false };
        }
      }
      for (const key of mapKeys) {
        const hit = readUserSidecarMapEntry(parsed[key], sidecarId);
        if (hit) return hit;
      }
      return hasRecognizedSidecarSection ? { state: 'disabled', enabled: false } : { state: 'unknown' };
    },
  };
}

function extractPermissions(parsed: Record<string, unknown>): { grantCount: number; workspaceUris: string[] } {
  if (!isRecord(parsed.agent_permissions)) {
    return { grantCount: 0, workspaceUris: [] };
  }
  const perms = parsed.agent_permissions;
  const grants = Array.isArray(perms.access_grants)
    ? perms.access_grants.map((g) => asNonEmptyString(g)).filter((g): g is string => Boolean(g))
    : [];
  const workspaceUris = Array.isArray(perms.workspace_uris)
    ? perms.workspace_uris.map((u) => asNonEmptyString(u)).filter((u): u is string => Boolean(u))
    : [];
  return { grantCount: grants.length, workspaceUris };
}

function buildSidecarInfo(
  id: string,
  parsed: Record<string, unknown>,
  tags: readonly string[],
  userState: UserSidecarState,
): PlanRelaySidecarInfo {
  const builtin = asNonEmptyString(parsed.builtin) ?? 'unknown';
  const displayName = asNonEmptyString(parsed.display_name) ?? id;
  const description = asNonEmptyString(parsed.description);
  const restartPolicy = asNonEmptyString(parsed.restart_policy);
  const prompt = extractPromptFromArgs(parsed.args);
  const schedule = Array.isArray(parsed.args) ? parseCronSchedule(parsed.args[0]) : undefined;
  const plan = extractTargetPlan(prompt);
  const preset = classifySidecarPreset({ id, displayName, description, tags, prompt });
  const { grantCount, workspaceUris } = extractPermissions(parsed);

  let valid = true;
  let error: string | undefined;
  if (builtin === 'schedule') {
    if (!schedule || !schedule.validCron) {
      valid = false;
      error = 'Missing or invalid cron schedule in args[0]';
    }
  } else if (builtin === 'unknown') {
    valid = false;
    error = 'Missing builtin field in sidecar.json';
  }

  return {
    id,
    displayName,
    ...(description ? { description } : {}),
    builtin,
    ...(restartPolicy ? { restartPolicy } : {}),
    preset,
    ...(plan ? { plan } : {}),
    ...(schedule ? { cron: schedule.cron, rawSchedule: schedule.rawSchedule } : {}),
    ...(schedule?.timezone ? { timezone: schedule.timezone } : {}),
    state: userState.state,
    ...(userState.enabled !== undefined ? { enabled: userState.enabled } : {}),
    grantCount,
    workspaceUris,
    valid,
    ...(error ? { error } : {}),
  };
}

/**
 * Reads Plan Relay sidecar definitions from `~/.gemini/config/sidecars/` and optional enablement
 * state from `user_config.json` in strictly read-only mode, tolerating missing or corrupt files.
 */
export async function readPlanRelaySidecars(options: ReadSidecarsOptions = {}): Promise<SidecarsSnapshot> {
  const configDir = options.configDir ?? resolveDefaultConfigDir(options.env);
  const sidecarsDir = options.sidecarsDir ?? join(configDir, 'sidecars');
  const userConfigPath = options.userConfigPath ?? join(configDir, 'user_config.json');

  const userConfig = await readUserConfigStateLookup(userConfigPath);

  let dirEntries;
  try {
    dirEntries = await readdir(sidecarsDir, { withFileTypes: true });
  } catch {
    return {
      dashboardUri: SIDECAR_DASHBOARD_URI,
      sidecarsDir,
      available: false,
      userConfigFound: userConfig.found,
      items: [],
    };
  }

  const items: PlanRelaySidecarInfo[] = [];

  for (const entry of dirEntries) {
    if (entry.name.startsWith('.')) continue;
    const folderPath = join(sidecarsDir, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir) {
      try {
        isDir = (await stat(folderPath)).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (!isDir) continue;

    let rawJson: string;
    try {
      rawJson = await readFile(join(folderPath, 'sidecar.json'), 'utf8');
    } catch {
      continue;
    }

    const userState = userConfig.resolveState(entry.name);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      if (entry.name === 'plan-relay' || entry.name.startsWith('plan-relay-')) {
        items.push({
          id: entry.name,
          displayName: entry.name,
          builtin: 'unknown',
          preset: 'custom',
          state: userState.state,
          ...(userState.enabled !== undefined ? { enabled: userState.enabled } : {}),
          grantCount: 0,
          workspaceUris: [],
          valid: false,
          error: 'Invalid sidecar.json',
        });
      }
      continue;
    }

    if (!isRecord(parsed)) {
      if (entry.name === 'plan-relay' || entry.name.startsWith('plan-relay-')) {
        items.push({
          id: entry.name,
          displayName: entry.name,
          builtin: 'unknown',
          preset: 'custom',
          state: userState.state,
          ...(userState.enabled !== undefined ? { enabled: userState.enabled } : {}),
          grantCount: 0,
          workspaceUris: [],
          valid: false,
          error: 'sidecar.json must be a JSON object',
        });
      }
      continue;
    }

    const tags = extractTags(parsed);
    if (!isPlanRelaySidecar(entry.name, parsed, tags)) {
      continue;
    }

    items.push(buildSidecarInfo(entry.name, parsed, tags, userState));
  }

  items.sort((a, b) => a.id.localeCompare(b.id));

  return {
    dashboardUri: SIDECAR_DASHBOARD_URI,
    sidecarsDir,
    available: true,
    userConfigFound: userConfig.found,
    items,
  };
}
