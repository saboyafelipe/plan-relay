**English** | [Português](https://github.com/saboyafelipe/plan-relay/blob/main/hosts/vscode/README.pt-BR.md)

# Plan Relay

[![CI](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml/badge.svg)](https://github.com/saboyafelipe/plan-relay/actions/workflows/ci.yml) [![Visual Studio Marketplace version](https://img.shields.io/visual-studio-marketplace/v/saboyafelipe.plan-relay)](https://marketplace.visualstudio.com/items?itemName=saboyafelipe.plan-relay) [![License: MIT](https://img.shields.io/github/license/saboyafelipe/plan-relay)](https://github.com/saboyafelipe/plan-relay/blob/main/LICENSE)

A VS Code panel for the work plans that coding agents run task by task. The extension shows the plans in your workspace, the progress of each phase, what is in progress and what is free, and opens Claude Code with the prompt for each action: run or resume a task, drive the plan on autopilot, map a document into tasks.

![The Plan Relay panel in VS Code, showing a sample plan](https://raw.githubusercontent.com/saboyafelipe/plan-relay/main/docs/panel.png)

## Requirements

- **VS Code 1.146 or newer.**
- **Claude Code** with the `plan-relay` plugin. The panel offers to install the plugin when it is missing ("Plan Relay: Install the plugin" command).
- **`jq`** on the PATH. The panel footer warns you when it is missing.
- **On Windows,** Git Bash or WSL: the plan scripts are `sh`.

## First use

1. Open a project folder and trust it when VS Code asks (in restricted mode the panel does not appear). The extension activates when the workspace has an `agent_plans/` folder (with plans or ideas), even if it is in `.gitignore`, or through the "Plan Relay: Show panel" command.
2. No plan yet: right-click a `.md` document in the Explorer and choose "Create tasks from this plan". Claude Code opens with `/plan-relay:map <document>.md`; the skill designs the tasks and waits for your approval.
3. In the panel ("Plan Relay" icon in the secondary side bar), click "Run" on a free task, or "Run plan" for autopilot.

## The four tabs

- **Now, Plans and Ideas** list only the active plans and the ideas. A plan whose tasks are all `done`, `cancelled` or `abandoned` leaves Now and Plans.
- **History** lists the finished plans at the top, under "Done, to archive", each with an "Archive" button that opens Claude Code with the `archive` skill, and the archived plans below, most recent first. An archived plan's card shows its duration, tasks, phases in time, tokens and pull request link, and a click opens the summary screen. The archived folder is `agent_plans/_archive/<plan>/`, with a `SUMMARY.md`.
- A task's detail also shows its goal, its tokens and its timeline, and the panel draws a plan's dependency graph with the critical path.

## Settings

| Setting | What it does |
|---|---|
| `planRelay.refreshIntervalMinutes` | Minutes between automatic panel refreshes. `0` turns it off. Default: `5`. |
| `planRelay.claudePath` | Path to the Claude Code binary. Empty uses the official extension's or the one on the PATH. |
| `planRelay.marketplace` | Where to install the plugin from: a clone's folder, a GitHub `owner/repo` or a git URL. Empty picks one for you. |
| `planRelay.notifications.*` | VS Code notices, with the panel open or closed: a task started (`taskStarted`) or finished (`taskCompleted`), a run opened (`runOpened`, off by default) or closed (`runClosed`), which fade after `durationSeconds` (default `6`); and those that stay until you dismiss them, with a button: the baton passed by the run (`handoff`) and a task waiting on you (`taskWaitingOnOwner`). Also fading: a task cancelled (`taskCancelled`, with the one that replaces it) and a give-up (`taskAbandoned`, one notice per give-up with how many tasks fell with it). Each one switches on and off on its own. With the VS Code window in the background or minimized, each notice comes as a system notification instead, without buttons (see below). `sound`: `off` (default), `attention` (only the ones that need you) or `all`. `soundMacOS`, `soundLinux` and `soundWindows` pick which sound plays, from a fixed list per system (defaults `Glass`, `complete` and `Asterisk`, the sounds used before); only the one of your system is used. |

### System notifications

When the VS Code window is not focused (in the background, behind another window or minimized), the notices go out as notifications of the operating system, in place of the VS Code ones: one event, one notice, and nothing repeats when you come back. VS Code gives extensions no way to tell a minimized window from one behind another, so a notice may come from the system while you are looking at the screen. These notifications only inform: they have no button, and clicking one does not bring VS Code to the front.

- **macOS:** through `osascript`, so the notification comes from Script Editor. The first time, macOS asks whether Script Editor may send notifications. If you said no, turn it back on in System Settings › Notifications › Script Editor.
- **Linux:** through `notify-send` (package `libnotify-bin` or `libnotify`).
- **Windows:** as a toast of Windows PowerShell, which needs no module.

When the tool is missing or fails, the notice goes only to the "Plan Relay" output channel.

## Limits

- The panel only opens in trusted workspaces: it runs the Claude Code binary from the workspace folders.
- Today the agent is Claude Code. The plan format is open and any agent that reads Markdown and runs a command can follow a plan, but the panel buttons open Claude Code.
- The extension does not run anything on its own: it opens the agent with the prompt, and you send it.

## More

The plugin, the plan format and the documentation are in the repository: [github.com/saboyafelipe/plan-relay](https://github.com/saboyafelipe/plan-relay). Problems and suggestions: [issues](https://github.com/saboyafelipe/plan-relay/issues).

MIT license.

Plan Relay is an independent project, not affiliated with or endorsed by Anthropic or Microsoft. Claude Code and Visual Studio Code are trademarks of their respective owners.
