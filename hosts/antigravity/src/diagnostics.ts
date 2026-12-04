import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { findOnPath } from '../../../core/reader/src/index.ts';
import { nodeEnvironment } from '../../../core/reader/src/node.ts';
import type { ConversationFailureReason, ConversationServiceStatus } from './conversation-service.ts';

export const CUSTOMIZATION_URI = 'customization://plan-relay';
export const MIN_PYTHON_MAJOR = 3;
export const MIN_PYTHON_MINOR = 10;
const DEFAULT_PROBE_TIMEOUT_MS = 1500;
const MAX_PROBE_BUFFER_BYTES = 64 * 1024;

export type DependencyId = 'jq' | 'git' | 'python3';
export type DependencyStatus = 'ok' | 'missing' | 'outdated';
export type BridgeDiagnosticState = 'connected' | 'waiting' | 'unreachable' | 'disconnected';

export interface DependencyDiagnostic {
  id: DependencyId;
  available: boolean;
  status: DependencyStatus;
  required: boolean;
  path?: string;
  version?: string;
  minVersion?: string;
  meetsMinVersion?: boolean;
  error?: string;
}

export interface BridgeDiagnostic {
  connected: boolean;
  listening: boolean;
  state: BridgeDiagnosticState;
  pipePath?: string;
  hasAddress: boolean;
  hasToken: boolean;
  hasProjectId: boolean;
  reason?: ConversationFailureReason;
  error?: string;
}

export interface DiagnosticsPayload {
  [key: string]: unknown;
  bridgeConnected: boolean;
  bridge: BridgeDiagnostic;
  dependencies: {
    jq: DependencyDiagnostic;
    git: DependencyDiagnostic;
    python3: DependencyDiagnostic;
  };
  pluginVersion: string;
  customizationUri: typeof CUSTOMIZATION_URI;
  platform: NodeJS.Platform;
  ok: boolean;
}

export type ExecProbe = (
  binPath: string,
  args: readonly string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
) => Promise<{ stdout: string; stderr: string }>;

export interface CollectDiagnosticsOptions {
  scriptDir: string;
  env?: NodeJS.ProcessEnv | undefined;
  platform?: NodeJS.Platform | undefined;
  bridgeListening: boolean;
  bridgePipePath?: string | undefined;
  conversationService: ConversationServiceStatus;
  pluginVersion?: string | undefined;
  pluginManifestPath?: string | undefined;
  timeoutMs?: number | undefined;
  execProbe?: ExecProbe | undefined;
}

function defaultExecProbe(
  binPath: string,
  args: readonly string[],
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    execFile(
      binPath,
      [...args],
      {
        timeout: timeoutMs,
        maxBuffer: MAX_PROBE_BUFFER_BYTES,
        encoding: 'utf8',
        windowsHide: true,
        env,
      },
      (err, stdout, stderr) => {
        if (err) {
          rejectPromise(err instanceof Error ? err : new Error('Command probe failed'));
          return;
        }
        resolvePromise({ stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

/** Parses a version number from `--version` output for jq, git, or python3. */
export function parseToolVersion(id: DependencyId, output: string): string | undefined {
  const trimmed = output.trim();
  if (!trimmed) return undefined;
  if (id === 'jq') {
    const jqMatch = /jq-?(\d+(?:\.\d+)*)/i.exec(trimmed);
    if (jqMatch?.[1]) return jqMatch[1];
  } else if (id === 'python3') {
    const pyMatch = /Python\s+(\d+(?:\.\d+)*)/i.exec(trimmed);
    if (pyMatch?.[1]) return pyMatch[1];
  }
  const generic = /(\d+\.\d+(?:\.\d+)*)/.exec(trimmed);
  return generic?.[1];
}

/** Checks whether a parsed Python version satisfies `>= 3.10`. */
export function meetsPythonVersion(version: string | undefined): boolean {
  if (!version) return false;
  const parts = version.split('.');
  const major = Number(parts[0]);
  const minor = Number(parts[1] ?? '0');
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major > MIN_PYTHON_MAJOR || (major === MIN_PYTHON_MAJOR && minor >= MIN_PYTHON_MINOR);
}

/** Reads the installed plugin version from `plugin.json` or `package.json`, falling back to `0.1.0`. */
export async function resolvePluginVersion(
  scriptDir: string,
  options: { pluginVersion?: string | undefined; pluginManifestPath?: string | undefined } = {},
): Promise<string> {
  if (options.pluginVersion && options.pluginVersion.trim().length > 0) {
    return options.pluginVersion.trim();
  }

  const rootDir = resolve(scriptDir, '..');
  const candidates = options.pluginManifestPath
    ? [resolve(options.pluginManifestPath)]
    : [join(rootDir, 'plugin.json'), join(rootDir, 'package.json'), join(dirname(rootDir), 'package.json')];

  for (const candidate of candidates) {
    try {
      const raw = await readFile(candidate, 'utf8');
      const parsed = JSON.parse(raw) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim().length > 0) {
        return parsed.version.trim();
      }
    } catch {
      // Try next manifest candidate.
    }
  }

  return '0.1.0';
}

async function probeDependency(params: {
  id: DependencyId;
  required: boolean;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  timeoutMs: number;
  execProbe: ExecProbe;
}): Promise<DependencyDiagnostic> {
  const { id, required, env, platform, timeoutMs, execProbe } = params;
  const envDeps = { ...nodeEnvironment(env), platform };
  let binPath = findOnPath(id, envDeps);
  if (!binPath && id === 'python3' && platform === 'win32') {
    binPath = findOnPath('python', envDeps);
  }

  if (!binPath) {
    return {
      id,
      available: false,
      status: 'missing',
      required,
      ...(id === 'python3' ? { minVersion: `${MIN_PYTHON_MAJOR}.${MIN_PYTHON_MINOR}`, meetsMinVersion: false } : {}),
    };
  }

  try {
    const { stdout, stderr } = await execProbe(binPath, ['--version'], timeoutMs, env);
    const combined = `${stdout}\n${stderr}`;
    const version = parseToolVersion(id, combined);

    if (id === 'python3') {
      if (!version || (platform === 'win32' && !/Python\s+3\./i.test(combined))) {
        return {
          id,
          available: false,
          status: 'missing',
          required,
          path: binPath,
          minVersion: `${MIN_PYTHON_MAJOR}.${MIN_PYTHON_MINOR}`,
          meetsMinVersion: false,
        };
      }
      const meetsMinVersion = meetsPythonVersion(version);
      return {
        id,
        available: true,
        status: meetsMinVersion ? 'ok' : 'outdated',
        required,
        path: binPath,
        version,
        minVersion: `${MIN_PYTHON_MAJOR}.${MIN_PYTHON_MINOR}`,
        meetsMinVersion,
      };
    }

    return {
      id,
      available: true,
      status: 'ok',
      required,
      path: binPath,
      ...(version ? { version } : {}),
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return {
      id,
      available: false,
      status: 'missing',
      required,
      path: binPath,
      error,
      ...(id === 'python3' ? { minVersion: `${MIN_PYTHON_MAJOR}.${MIN_PYTHON_MINOR}`, meetsMinVersion: false } : {}),
    };
  }
}

function deriveBridgeDiagnostic(
  listening: boolean,
  pipePath: string | undefined,
  conversationService: ConversationServiceStatus,
): BridgeDiagnostic {
  let state: BridgeDiagnosticState;
  if (conversationService.available) {
    state = 'connected';
  } else if (conversationService.reason === 'unreachable' || conversationService.reason === 'http_error') {
    state = 'unreachable';
  } else if (listening) {
    state = 'waiting';
  } else {
    state = 'disconnected';
  }

  return {
    connected: conversationService.available,
    listening,
    state,
    ...(pipePath ? { pipePath } : {}),
    hasAddress: conversationService.hasAddress,
    hasToken: conversationService.hasToken,
    hasProjectId: conversationService.hasProjectId,
    ...(conversationService.reason ? { reason: conversationService.reason } : {}),
    ...(conversationService.error ? { error: conversationService.error } : {}),
  };
}

/** Collects bridge status, local CLI dependencies, plugin version, and customization URI safely with short timeouts. */
export async function collectDiagnostics(options: CollectDiagnosticsOptions): Promise<DiagnosticsPayload> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const execProbe = options.execProbe ?? defaultExecProbe;

  const [jq, git, python3, pluginVersion] = await Promise.all([
    probeDependency({ id: 'jq', required: true, env, platform, timeoutMs, execProbe }),
    probeDependency({ id: 'git', required: false, env, platform, timeoutMs, execProbe }),
    probeDependency({ id: 'python3', required: false, env, platform, timeoutMs, execProbe }),
    resolvePluginVersion(options.scriptDir, {
      pluginVersion: options.pluginVersion,
      pluginManifestPath: options.pluginManifestPath,
    }),
  ]);

  const bridge = deriveBridgeDiagnostic(options.bridgeListening, options.bridgePipePath, options.conversationService);
  const ok = bridge.connected && jq.status === 'ok' && git.status === 'ok' && python3.status === 'ok';

  return {
    bridgeConnected: bridge.connected,
    bridge,
    dependencies: { jq, git, python3 },
    pluginVersion,
    customizationUri: CUSTOMIZATION_URI,
    platform,
    ok,
  };
}

/** Formats a concise plain-text summary for the `pr_diagnostics` MCP tool result. */
export function formatDiagnosticsSummary(diag: DiagnosticsPayload): string {
  const depText = (dep: DependencyDiagnostic) => `${dep.id}=${dep.status}${dep.version ? `(${dep.version})` : ''}`;
  return [
    `Plan Relay v${diag.pluginVersion}`,
    `Bridge: ${diag.bridge.state} (connected=${diag.bridgeConnected})`,
    `Dependencies: ${depText(diag.dependencies.jq)}, ${depText(diag.dependencies.git)}, ${depText(diag.dependencies.python3)}`,
    `Customization: ${diag.customizationUri}`,
  ].join(' | ');
}
