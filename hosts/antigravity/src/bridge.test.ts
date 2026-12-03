import { execFileSync } from 'node:child_process';
import { constants, lstatSync, mkdirSync, openSync, closeSync, realpathSync, writeSync } from 'node:fs';
import { access, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createConversationBridge } from './bridge.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const registerScript = join(repoRoot, 'agents', 'antigravity', 'agent-scripts', 'bridge-register.mjs');

async function exists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

async function sendPipeLine(pipePath: string, payload: string): Promise<void> {
  const fd = openSync(pipePath, constants.O_WRONLY | constants.O_NONBLOCK);
  const buf = Buffer.from(payload, 'utf8');
  let offset = 0;
  try {
    while (offset < buf.length) {
      try {
        offset += writeSync(fd, buf, offset, Math.min(4096, buf.length - offset));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EAGAIN') {
          await new Promise((r) => setTimeout(r, 5));
          continue;
        }
        throw err;
      }
    }
  } finally {
    closeSync(fd);
  }
}

describe('createConversationBridge', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'plan-relay-bridge-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('creates a 0700 directory and 0600 FIFO pipe, stores credentials only in RAM, and cleans up on close', async () => {
    const bridgeDir = join(tempRoot, 'runtime');
    const projectsStorePath = join(tempRoot, 'data', 'projects.json');
    const wsAlpha = join(tempRoot, 'ws-alpha');
    const wsBeta = join(tempRoot, 'ws-beta');
    mkdirSync(wsAlpha, { recursive: true });
    mkdirSync(wsBeta, { recursive: true });

    const bridge = createConversationBridge({ bridgeDir, projectsStorePath, pid: 41001 });
    try {
      expect(bridge.listening).toBe(true);
      expect(bridge.pipePath).toBe(join(bridgeDir, 'bridge-41001.pipe'));
      expect(bridge.getCredentials(wsAlpha)).toEqual({});

      const dirStat = lstatSync(bridgeDir);
      expect(dirStat.isDirectory()).toBe(true);
      expect(dirStat.isSymbolicLink()).toBe(false);
      expect(dirStat.mode & 0o777).toBe(0o700);

      const pipeStat = lstatSync(bridge.pipePath!);
      expect(pipeStat.isFIFO()).toBe(true);
      expect(pipeStat.isSymbolicLink()).toBe(false);
      expect(pipeStat.mode & 0o777).toBe(0o600);

      await sendPipeLine(
        bridge.pipePath!,
        JSON.stringify({
          address: 'localhost:52961',
          token: 'secret-csrf-token-1',
          projectId: 'proj-alpha',
          workspaceDir: wsAlpha,
        }) + '\n',
      );

      await waitFor(() => Boolean(bridge.getCredentials(wsAlpha).token));

      expect(bridge.getCredentials(wsAlpha)).toEqual({
        address: 'localhost:52961',
        token: 'secret-csrf-token-1',
        projectId: 'proj-alpha',
      });
      // Unmapped workspace keeps address/token without borrowing another project's projectId.
      expect(bridge.getCredentials(wsBeta)).toEqual({
        address: 'localhost:52961',
        token: 'secret-csrf-token-1',
      });

      // Only non-sensitive workspace -> projectId metadata is written to disk; never token or address.
      const savedProjects = await readFile(projectsStorePath, 'utf8');
      expect(savedProjects).not.toContain('secret-csrf-token-1');
      expect(savedProjects).not.toContain('localhost:52961');
      expect(JSON.parse(savedProjects)).toEqual({
        [realpathSync(wsAlpha)]: 'proj-alpha',
      });
    } finally {
      await bridge.close();
    }

    expect(await exists(join(bridgeDir, 'bridge-41001.pipe'))).toBe(false);
    expect(bridge.getCredentials(wsAlpha)).toEqual({});
  });

  it('refuses symlinked bridge directory and degrades gracefully without listening', async () => {
    const realTarget = join(tempRoot, 'real-target');
    const symlinkDir = join(tempRoot, 'sym-runtime');
    mkdirSync(realTarget, { recursive: true });
    await symlink(realTarget, symlinkDir);

    const bridge = createConversationBridge({ bridgeDir: symlinkDir, pid: 41002 });
    try {
      expect(bridge.listening).toBe(false);
      expect(bridge.pipePath).toBeUndefined();
    } finally {
      await bridge.close();
    }
  });

  it('sweeps stale dead-PID pipes on startup and ignores malformed or oversized lines', async () => {
    const bridgeDir = join(tempRoot, 'runtime');
    mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
    const stalePipe = join(bridgeDir, 'bridge-999999.pipe');
    execFileSync('mkfifo', ['-m', '0600', stalePipe]);

    const bridge = createConversationBridge({ bridgeDir, pid: 41003 });
    try {
      expect(bridge.listening).toBe(true);
      expect(await exists(stalePipe)).toBe(false);

      // Send garbage, oversized line, and then a valid registration.
      await sendPipeLine(bridge.pipePath!, 'not-json\n{"token":"missing-address"}\n');
      await sendPipeLine(bridge.pipePath!, 'x'.repeat(20_000) + '\n');
      await sendPipeLine(
        bridge.pipePath!,
        JSON.stringify({
          address: '127.0.0.1:52961',
          token: 'valid-token-after-noise',
          projectId: 'proj-9',
        }) + '\n',
      );

      await waitFor(() => bridge.getCredentials().token === 'valid-token-after-noise');
      expect(bridge.getCredentials()).toEqual({
        address: '127.0.0.1:52961',
        token: 'valid-token-after-noise',
        projectId: 'proj-9',
      });
    } finally {
      await bridge.close();
    }
  });

  it('receives registrations from bridge-register.mjs and resolves canonical workspace projectId across restarts', async () => {
    const bridgeDir = join(tempRoot, 'runtime');
    const projectsStorePath = join(tempRoot, 'data', 'projects.json');
    const realWs = join(tempRoot, 'real-ws');
    const aliasWs = join(tempRoot, 'alias-ws');
    mkdirSync(realWs, { recursive: true });
    await symlink(realWs, aliasWs);

    const firstBridge = createConversationBridge({ bridgeDir, projectsStorePath, pid: process.pid });
    try {
      execFileSync(process.execPath, [registerScript, '--workspace', aliasWs], {
        env: {
          ...process.env,
          PLAN_RELAY_BRIDGE_DIR: bridgeDir,
          ANTIGRAVITY_LS_ADDRESS: 'localhost:53111',
          ANTIGRAVITY_CSRF_TOKEN: 'bridge-csrf-secret',
          ANTIGRAVITY_PROJECT_ID: 'proj-mapped-1',
        },
        stdio: 'ignore',
      });

      await waitFor(() => firstBridge.getCredentials(realWs).token === 'bridge-csrf-secret');
      expect(firstBridge.getCredentials(realWs)).toEqual({
        address: 'localhost:53111',
        token: 'bridge-csrf-secret',
        projectId: 'proj-mapped-1',
      });
      expect(firstBridge.getCredentials(aliasWs)).toEqual({
        address: 'localhost:53111',
        token: 'bridge-csrf-secret',
        projectId: 'proj-mapped-1',
      });
    } finally {
      await firstBridge.close();
    }

    // New server process loads non-sensitive projects.json mapping without retaining old token.
    const secondBridge = createConversationBridge({ bridgeDir, projectsStorePath, pid: process.pid });
    try {
      expect(secondBridge.getCredentials(realWs)).toEqual({});
      // Even when token arrives later from a different workspace without overwriting realWs mapping, realWs keeps its projectId.
      await sendPipeLine(
        secondBridge.pipePath!,
        JSON.stringify({
          address: 'localhost:53112',
          token: 'refreshed-token',
        }) + '\n',
      );
      await waitFor(() => secondBridge.getCredentials(realWs).token === 'refreshed-token');
      expect(secondBridge.getCredentials(realWs)).toEqual({
        address: 'localhost:53112',
        token: 'refreshed-token',
        projectId: 'proj-mapped-1',
      });
    } finally {
      await secondBridge.close();
    }

    // Ensure disk file never contains tokens.
    const diskText = await readFile(projectsStorePath, 'utf8');
    expect(diskText).not.toContain('bridge-csrf-secret');
    expect(diskText).not.toContain('refreshed-token');
  });

  it('refuses writing secret tokens into a regular file disguised as a pipe in bridge-register.mjs', async () => {
    const bridgeDir = join(tempRoot, 'runtime');
    mkdirSync(bridgeDir, { recursive: true, mode: 0o700 });
    const fakePipe = join(bridgeDir, 'bridge-12345.pipe');
    await writeFile(fakePipe, '', { mode: 0o600 });

    execFileSync(process.execPath, [registerScript, '--workspace', tempRoot], {
      env: {
        ...process.env,
        PLAN_RELAY_BRIDGE_DIR: bridgeDir,
        ANTIGRAVITY_LS_ADDRESS: 'localhost:53111',
        ANTIGRAVITY_CSRF_TOKEN: 'never-write-to-disk-token',
        ANTIGRAVITY_PROJECT_ID: 'proj-x',
      },
      stdio: 'ignore',
    });

    expect(await readFile(fakePipe, 'utf8')).toBe('');
  });
});
