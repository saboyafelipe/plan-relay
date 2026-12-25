// The alert as a notification of the operating system, for when the VS Code window is away. The extension API has no
// such notification, so it comes from the system's own tool, with a fixed script and no shell: the alert text holds
// the task's ID and title, which come from the workspace, so it only ever travels as a data argument (the `argv` of a
// fixed AppleScript, a positional argument of `notify-send` after `--`, an environment variable the fixed PowerShell
// script reads). It is never pasted into a script. A tool that is missing or fails becomes a line in the log.
import type { Strings } from '@plan-relay/i18n';
import type { ProcessError, ProcessOutput } from '../process';
import { errorMessage } from '../util';

/** The title of every system notification; the text is the alert itself. */
export const SYSTEM_TITLE = 'Plan Relay';

export interface NotifyCommand {
  command: string;
  args: string[];
  /** Variables added to the process environment (the Windows script reads the title and text from them). */
  env?: Record<string, string>;
}

/** Runs a process without a shell, with optional extra environment variables; the host passes its `runProcess`. */
export type RunNotifyCommand = (command: string, args: string[], env?: Record<string, string>) => Promise<ProcessOutput | ProcessError>;

/** The AppleScript: shows `item 2 of argv` with the title `item 1 of argv`. */
const MAC_SCRIPT = ['on run argv', 'display notification (item 2 of argv) with title (item 1 of argv)', 'end run'];

/**
 * The toast through the Windows Runtime, with the AppUserModelID of Windows PowerShell, which every Windows already
 * has registered: no module to install and no ID of our own to register. The text nodes are created from the
 * environment, so no text is parsed as XML or as script.
 */
const WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
  "$texts = $xml.GetElementsByTagName('text')",
  '$texts.Item(0).AppendChild($xml.CreateTextNode($env:PLAN_RELAY_TITLE)) | Out-Null',
  '$texts.Item(1).AppendChild($xml.CreateTextNode($env:PLAN_RELAY_TEXT)) | Out-Null',
  "$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))',
].join('; ');

/** The platform's tools, in the order they are tried, with the title and text as data; empty where none is known. */
export function systemCommands(platform: NodeJS.Platform, title: string, text: string): NotifyCommand[] {
  switch (platform) {
    case 'darwin':
      return [{ command: '/usr/bin/osascript', args: [...MAC_SCRIPT.flatMap((line) => ['-e', line]), title, text] }];
    case 'linux':
      // `--` keeps a text that starts with `-` from being read as an option.
      return [{ command: 'notify-send', args: [`--app-name=${SYSTEM_TITLE}`, '--', title, text] }];
    case 'win32':
      return [
        {
          command: 'powershell',
          args: ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_SCRIPT],
          env: { PLAN_RELAY_TITLE: title, PLAN_RELAY_TEXT: text },
        },
      ];
    default:
      return [];
  }
}

/**
 * Shows the alert as a system notification: tries each tool until one works. With none, writes a line to `register`
 * and moves on, without falling back to the VS Code alert (one event, one alert); never rejects.
 */
export async function notifySystem(
  platform: NodeJS.Platform,
  text: string,
  runCommand: RunNotifyCommand,
  register: (line: string) => void,
  { t }: Strings,
): Promise<void> {
  const commandList = systemCommands(platform, SYSTEM_TITLE, text);
  if (commandList.length === 0) {
    register(t('log.systemNotifyNoTool', platform));
    return;
  }
  let lastOne = '';
  for (const { command, args, env } of commandList) {
    try {
      const r = await runCommand(command, args, env);
      if (!('error' in r)) return;
      lastOne = r.error;
    } catch (e) {
      lastOne = errorMessage(e);
    }
  }
  register(t('log.systemNotifyFailed', lastOne));
}
