**English** | [Português](claude-code-pane.pt-BR.md)

# The pane in Claude Code

The "Plan Relay" pane shows the plans of the project inside Claude Code, in the terminal and in the Code tab of the Desktop app. It has the same tabs as the [VS Code panel](../hosts/vscode/README.md) (Now, Plans, Ideas), the same filters and the same rules, because both read the plans with the same code. The keys 1, 2 and 3 switch between them. At the top of Now come the cards of the pane alone: the `decision` and `human` tasks of every plan that wait on you, with the options of each decision (the recommended one said in words) and the steps and checklist of each `human` task. A decision's card takes your answer (one of its options or your own words, and an optional reason) and a `human` task's card has "Mark as done…"; each shows the exact command before sending it, and the agent records the answer by the plan's rules and closes the task, once the session is free. The pane itself writes no plan file. An open plan card in Plans also has a "Last run" section, read from the plan's newest autopilot journal: the result of each task, the `[autopilot]` decisions with their review state, the escalations, the share conflicts and the commits waiting for a push, again read only. What changes is what the Claude Code interface can draw and do. For where the pane appears and the minimum version, see the [README](../README.md).

## How it refreshes

After each turn and each tool call, a few seconds after a file of `agent_plans/` changes (even by a worker or an editor outside the session), and with the "Refresh" button. The plugin's `FileChanged` hook leaves a stamp in `agent_plans/.plan-relay/`, a folder kept out of git, and the pane checks it every two seconds. Until a stamp arrives in the session, the pane checks the plan files every minute instead, and reads only when one changed. The tab and the filters you chose are kept for any project you open next.

## What differs from the VS Code panel

- **Deleting a plan:** VS Code sends it to the system trash; the pane moves it to `agent_plans/_trash/`. Either way you can recover it.
- **No file opening:** there is no "Open" for a plan, an idea or the ideas folder, because Claude Code cannot open a file in an editor.
- **Actions only in the detail and on the card:** run or resume, refine and create tasks are in the footer of the task or idea detail, not on each row, so the tree does not gain one more Tab stop per row.
- **Graph and run summary in the conversation:** in the Code tab of the Desktop app, an open plan card also has "View graph" and, for a plan with an autopilot journal, "View run summary". They ask the agent, as a message sent once the session is free, to show that screen of the plugin's read-only MCP server, which draws in the conversation. The terminal and VS Code do not draw those screens, so the buttons are not there.
- **Confirmations inside the pane:** what VS Code asks in a dialog (give up, reopen, delete, run the plan with a run already open) is a block that opens in place of the buttons it was asked from, with the same texts, while the rest of the pane stays in view. Giving up and deleting get the error border. The Confirm button is dimmed, not disabled, while the reason is not valid; pressed, it says so and runs nothing.
- **Notices as text:** the success of copying, giving up, reopening or deleting, and the refusals, appear as a line in the pane, not as a notification.
- **Search without highlight:** the list narrows to the matches, but the matching text is not highlighted.
- **Progress in text:** the stacked bar of a card is a line such as "40% · 4/10 · ● 4 done…", and the progress ring of a phase is a glyph (● done, ⌀ given up, ◐ in progress, ◌ drafts only, ○ not started) with "done/total".
- **No hover hints:** what VS Code says in a tooltip is in the text or is not shown.
- **Links as text:** "→ replacement" and the root of a give-up are text on the row; the buttons that go to them are in the detail.
- **Fixed refresh:** a stamp checked every two seconds, or every minute without the hook, only while the pane is open. VS Code has a setting for the interval and pauses while the view is hidden.

## Known limits

- **Screens only in the Desktop app:** "View graph" and "View run summary" are in the pane of the Code tab of the Desktop app. The terminal and VS Code do not draw the plugin's screens, so the buttons are not there.
- **"Last run" is a short review:** it has no telemetry per model, no approve/review of an autopilot decision (that stays in the Antigravity panel), no `git` state of the commits waiting for a push and no button to open the journal. The run summary screen has the telemetry and the `git` state.
- **Answers on those cards cost a turn:** the pane does not write the answer itself. It sends the command to the agent, which costs one turn and waits until the session is free.
- **Workflow mode of the run:** the worktrees are in `<project>-worktrees/<plan>`, outside the project folder. The run integrates and checks finished work by itself: a check that only runs in the project folder (the worktree has no installed dependencies) runs there after the cherry-pick, and a failure gets one fix round before the task waits for you. A cherry-pick that conflicts gets a worker that rebases the task's branch onto the plan branch and joins the two sides, and the task is integrated again. Only when the two sides cannot both stand does the task stay `in-progress`, with its commits on the branch `wf/<plan>/<ID>` and the choice for you to make. The journal of an interrupted run, resumed in a new session, is only in the `## Log` of each task. The conductor removes the worktrees, and only the integrated ones.
- **Run without Workflow mode:** the conductor drives the workers from the session's own context. In the Code tab of the Desktop app, the app itself takes about 86k tokens of that context before the run reads the plan (system prompt, tools, connectors and the list of skills), and the context warning comes near 150k (`PLAN_RELAY_CONTEXT_LIMIT`). The session reaches the warning sooner than the size of the plan suggests and hands off; the next session resumes from the journal. Each worker report also reaches the conductor twice, as the agent's message and as the task notification, which the app decides. Workflow mode runs the loop outside the session's context and does not have this limit.
- **A read permission in manual mode:** in the manual permission mode, the first skill of a session that reads a file of the plugin folder (outside the project) stops at the "Read outside the working directories" dialog, and a background autopilot worker has that read refused. Auto mode does not ask. A plugin cannot declare the read for itself: save the allow rule that `/plan-relay:check` prints, with the plugin folder written out, in `~/.claude/settings.json`. The README's "Reading the plugin folder" section shows its shape.
- **Not confirmed yet:** whether the Desktop app asks for a confirmation before running a Workflow in manual permission mode, and whether the screens can read the data a tool result carries outside its structured content. The plugin works without either.

## Install one package

Install `plan-relay` or `plan-relay-pt-br`, not both. With both, Claude Code would show two panes, one per language.
