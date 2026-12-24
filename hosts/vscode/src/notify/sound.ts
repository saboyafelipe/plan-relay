// The optional alert sound. The VS Code extension API does not play sound and the accessibility signals are not
// exposed to extensions; playing through the webview depends on the panel being open. So the sound comes from the
// system player, with fixed arguments and no shell: nothing from the workspace runs. On macOS the player has a fixed
// path; on Linux and Windows it is looked up in the `PATH`. Off by default.
import type { Strings } from '@plan-relay/i18n';
import type { ProcessError, ProcessOutput } from '../process';
import { errorMessage } from '../util';
import type { AlertSettings } from './alert';
import type { EventType } from './events';

/** `planRelay.notifications.sound`: `attention` plays only on the alerts that need you. */
export type SoundLevel = 'off' | 'attention' | 'all';
export const SOUND_LEVELS: readonly SoundLevel[] = ['off', 'attention', 'all'];

export interface SoundCommand {
  command: string;
  args: string[];
}

/** Runs a process without a shell; the host passes its `runProcess`. */
export type RunCommand = (command: string, args: string[]) => Promise<ProcessOutput | ProcessError>;

/**
 * The sounds a user can pick, per platform: the setting that holds the choice, the fixed list of names and the default
 * (the sound used before the choice existed). The name only selects a row; it is never put in a command as typed.
 */
export const SOUND_CHOICES = {
  darwin: {
    setting: 'soundMacOS',
    names: ['Basso', 'Blow', 'Bottle', 'Frog', 'Funk', 'Glass', 'Hero', 'Morse', 'Ping', 'Pop', 'Purr', 'Sosumi', 'Submarine', 'Tink'],
    fallback: 'Glass',
  },
  linux: {
    setting: 'soundLinux',
    names: [
      'complete',
      'bell',
      'message',
      'message-new-instant',
      'dialog-information',
      'dialog-warning',
      'window-attention',
      'alarm-clock-elapsed',
    ],
    fallback: 'complete',
  },
  win32: {
    setting: 'soundWindows',
    names: ['Asterisk', 'Beep', 'Exclamation', 'Hand', 'Question'],
    fallback: 'Asterisk',
  },
} as const;

type ChoicePlatform = keyof typeof SOUND_CHOICES;

function isChoicePlatform(platform: NodeJS.Platform): platform is ChoicePlatform {
  return platform === 'darwin' || platform === 'linux' || platform === 'win32';
}

/** The listed name for the platform; anything else (another type, a path, a name of another platform) is the default. */
function pick(platform: ChoicePlatform, name: unknown): string {
  const { names, fallback } = SOUND_CHOICES[platform];
  return (names as readonly string[]).find((n) => n === name) ?? fallback;
}

/** The configured sound of the current platform; `undefined` where no player is known. */
export function soundChoice(platform: NodeJS.Platform, config: AlertSettings): string | undefined {
  if (!isChoicePlatform(platform)) return undefined;
  return pick(platform, config.get<unknown>(SOUND_CHOICES[platform].setting, SOUND_CHOICES[platform].fallback));
}

/** The platform's players, in the order they are tried, for the chosen sound; empty where none is known. */
export function soundCommands(platform: NodeJS.Platform, name?: unknown): SoundCommand[] {
  if (!isChoicePlatform(platform)) return [];
  const sound = pick(platform, name);
  switch (platform) {
    case 'darwin':
      return [{ command: '/usr/bin/afplay', args: [`/System/Library/Sounds/${sound}.aiff`] }];
    case 'linux':
      return [
        { command: 'paplay', args: [`/usr/share/sounds/freedesktop/stereo/${sound}.oga`] },
        { command: 'canberra-gtk-play', args: ['-i', sound] },
      ];
    case 'win32':
      return [
        { command: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', `[System.Media.SystemSounds]::${sound}.Play()`] },
      ];
  }
}

/** The configured level; any value outside the list counts as `off`. */
export function soundLevel(config: AlertSettings): SoundLevel {
  const v = config.get<unknown>('sound', 'off');
  return SOUND_LEVELS.find((n) => n === v) ?? 'off';
}

/** Whether the alert of this type plays at the given level (the alert must already be enabled). */
export function playsOnEvent(type: EventType, tier: SoundLevel): boolean {
  if (tier === 'all') return true;
  if (tier === 'attention') return type === 'handoff' || type === 'taskWaitingOnOwner';
  return false;
}

/**
 * Plays the platform sound: tries each player until one works. With none, writes a line to `register`
 * and moves on; never rejects.
 */
export async function playSound(
  platform: NodeJS.Platform,
  runCommand: RunCommand,
  register: (line: string) => void,
  { t }: Strings,
  name?: string,
): Promise<void> {
  const commandList = soundCommands(platform, name);
  if (commandList.length === 0) {
    register(t('log.soundNoPlayer', platform));
    return;
  }
  let lastOne = '';
  for (const { command, args } of commandList) {
    try {
      const r = await runCommand(command, args);
      if (!('error' in r)) return;
      lastOne = r.error;
    } catch (e) {
      lastOne = errorMessage(e);
    }
  }
  register(t('log.soundFailed', lastOne));
}
