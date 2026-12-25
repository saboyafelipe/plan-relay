import { describe, expect, it } from 'vitest';
import { createStrings } from '@plan-relay/i18n';
import xTest from '@plan-relay/i18n/x-test.json';
import { SYSTEM_TITLE, notifySystem, systemCommands, type RunNotifyCommand } from './system';

const strings = createStrings('x-test', xTest);

const OSASCRIPT_SCRIPT = ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run'];

/** A title and a text that would break out of any script they were pasted into. */
const HOSTILE = `F1-03 "quoted" 'single' $(rm -rf ~) \`id\` -e x\nsecond line`;

describe('systemCommands', () => {
  it('macOS: osascript with a fixed script, the title and text only as argv', () => {
    expect(systemCommands('darwin', 'T', 'body')).toEqual([{ command: '/usr/bin/osascript', args: [...OSASCRIPT_SCRIPT, 'T', 'body'] }]);
  });

  it('Linux: notify-send with a fixed app name, the title and text after --', () => {
    expect(systemCommands('linux', 'T', 'body')).toEqual([
      { command: 'notify-send', args: [`--app-name=${SYSTEM_TITLE}`, '--', 'T', 'body'] },
    ]);
  });

  it('Windows: powershell with a fixed script that reads the title and text from the environment', () => {
    const [win, ...rest] = systemCommands('win32', 'T', 'body');
    expect(rest).toEqual([]);
    expect(win?.command).toBe('powershell');
    expect(win?.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(win?.args).toHaveLength(4);
    expect(win?.env).toEqual({ PLAN_RELAY_TITLE: 'T', PLAN_RELAY_TEXT: 'body' });
    expect(win?.args[3]).toContain('$env:PLAN_RELAY_TITLE');
    expect(win?.args[3]).toContain('$env:PLAN_RELAY_TEXT');
  });

  it('other platform: no command', () => {
    expect(systemCommands('aix', 'T', 'body')).toEqual([]);
  });

  it('a hostile title and text reach the tool intact as their own arguments and never change the script', () => {
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const plain = systemCommands(platform, 'T', 'body');
      const hostile = systemCommands(platform, HOSTILE, HOSTILE);
      expect(hostile.map((c) => c.command)).toEqual(plain.map((c) => c.command));
      for (const [i, c] of hostile.entries()) {
        const fixed = plain[i]!;
        if (platform === 'win32') {
          // Same script, the text only in the environment.
          expect(c.args).toEqual(fixed.args);
          expect(c.env).toEqual({ PLAN_RELAY_TITLE: HOSTILE, PLAN_RELAY_TEXT: HOSTILE });
        } else {
          // Same arguments up to the last two, which are the title and the text, untouched.
          expect(c.args.slice(0, -2)).toEqual(fixed.args.slice(0, -2));
          expect(c.args.slice(-2)).toEqual([HOSTILE, HOSTILE]);
          expect(c.env).toBeUndefined();
        }
        for (const arg of c.args.slice(0, -2)) expect(arg).not.toContain('rm -rf');
      }
    }
  });
});

describe('notifySystem', () => {
  function runCommand(answers: Record<string, 'ok' | 'error' | 'throws'>) {
    const calls: { command: string; args: string[]; env?: Record<string, string> }[] = [];
    const r: RunNotifyCommand = (command, args, env) => {
      calls.push(env ? { command, args, env } : { command, args });
      const answer = answers[command] ?? 'error';
      if (answer === 'throws') return Promise.reject(new Error('broke'));
      return Promise.resolve(answer === 'ok' ? { stdout: '', stderr: '' } : { error: `${command} did not start` });
    };
    return { calls, r };
  }

  it('runs the platform command with the brand as title and logs nothing when it works', async () => {
    const { calls, r } = runCommand({ '/usr/bin/osascript': 'ok' });
    const lines: string[] = [];
    await notifySystem('darwin', 'F1-03 finished', r, (l) => void lines.push(l), strings);
    expect(calls).toEqual([{ command: '/usr/bin/osascript', args: [...OSASCRIPT_SCRIPT, SYSTEM_TITLE, 'F1-03 finished'] }]);
    expect(lines).toEqual([]);
  });

  it('on Windows passes the text through the environment', async () => {
    const { calls, r } = runCommand({ powershell: 'ok' });
    await notifySystem('win32', 'F1-03 finished', r, () => undefined, strings);
    expect(calls[0]?.env).toEqual({ PLAN_RELAY_TITLE: SYSTEM_TITLE, PLAN_RELAY_TEXT: 'F1-03 finished' });
  });

  it('a tool that fails: one output channel line with its error, without throwing', async () => {
    const { r } = runCommand({});
    const lines: string[] = [];
    await expect(notifySystem('linux', 'x', r, (l) => void lines.push(l), strings)).resolves.toBeUndefined();
    expect(lines).toEqual(['x-test:log.systemNotifyFailed notify-send did not start']);
  });

  it('a process that rejects also becomes just one line', async () => {
    const { r } = runCommand({ '/usr/bin/osascript': 'throws' });
    const lines: string[] = [];
    await expect(notifySystem('darwin', 'x', r, (l) => void lines.push(l), strings)).resolves.toBeUndefined();
    expect(lines).toEqual(['x-test:log.systemNotifyFailed broke']);
  });

  it('platform without a tool: one line, running nothing', async () => {
    const { calls, r } = runCommand({});
    const lines: string[] = [];
    await notifySystem('aix', 'x', r, (l) => void lines.push(l), strings);
    expect(calls).toEqual([]);
    expect(lines).toEqual(['x-test:log.systemNotifyNoTool aix']);
  });
});
