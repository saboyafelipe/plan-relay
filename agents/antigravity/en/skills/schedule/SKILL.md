---
name: schedule
description: Creates scheduled Plan Relay automations (`"builtin": "schedule"` cron sidecars) for a daily plan digest or scheduled overnight autopilot, offering a test run to calibrate `agent_permissions` without auto-enabling. Use when asked to schedule a digest, program an overnight autopilot run, or set up recurring plan automation.
---

# Schedule — scheduled automations

This skill creates a **scheduled automation** (`"builtin": "schedule"`) at `~/.gemini/config/sidecars/plan-relay-<slug>/sidecar.json` that starts a fresh conversation (`agentapi new-conversation`) on a recurring cron schedule. It is **strictly for Plan Relay cron automations** — not for UI sidecars, continuous daemons, or single-session timers (use the `schedule` tool for in-turn timers).

The optional argument may specify the preset (`digest` or `overnight`), target plan (`<plan>`), time, or cron expression.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line starting with `plan-relay plugin root:` in the session context; without that line, continue with one literal command per call.

## 1. Discover plans and choose preset

1. Discover the workspace and existing plans with parallel calls:
   - `git rev-parse --show-toplevel` (absolute path of the repository root)
   - `ls agent_plans` and `read_file` on each `agent_plans/<folder>/plan.json` (ignoring `_ideas`)
2. Guide the user **one step at a time** via `{{AGENT_ASK_TOOL}}`, skipping details already provided in the request:
   - **Preset:**
     - `Daily digest (Recommended)` — inspects `agent_plans/` (all plans or a selected plan), lists unlocked `owner` tasks, stale `in-progress` tasks, and pending `[autopilot]` decisions in `notes/run-*.md`.
     - `Overnight autopilot` — runs `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plan>` on a schedule for the chosen plan so `## Closing` in `notes/run-*.md` is ready the next morning (without `git push` or irreversible actions, and respecting the owner boundary).
   - **Target plan:** required for `Overnight autopilot`; for `Daily digest`, offer `All workspace plans (Recommended)` followed by the discovered plan names in `agent_plans/`.

## 2. Confirm cadence, time, and timezone (CRON_TZ)

1. Ask cadence via `{{AGENT_ASK_TOOL}}` (if not yet specified): `Daily`, `Weekdays (Mon–Fri)`, `Weekly`, `Hourly`, or `Custom cron schedule`.
2. Confirm the specific time or day in a follow-up `{{AGENT_ASK_TOOL}}` call:
   - **Daily digest:** suggest `9:00 AM (Recommended)`, `12:00 PM`, `5:00 PM` (the user can write in a custom time).
   - **Overnight autopilot:** suggest `2:00 AM (Recommended)`, `10:00 PM`, `12:00 AM`.
   - **Hourly:** default to `0 * * * *` (top of every hour), confirming any minute offset.
   - **Custom cron schedule:** ask for the 5-field cron expression in plain text.
3. Determine the **IANA timezone** (e.g. `America/Sao_Paulo`, `America/New_York`, `Europe/Lisbon` — never abbreviations like `BRT`/`PST` or numeric offsets like `-03:00`):
   - If the user already named a city or zone, map it to the matching IANA zone.
   - Otherwise try detecting the host timezone (e.g. `readlink /etc/localtime`) or confirm with `{{AGENT_ASK_TOOL}}` offering the detected zone and common options.
   - If the user supplies a custom schedule already starting with `CRON_TZ=` or `TZ=`, keep it as-is without adding a second prefix.

## 3. Author self-contained prompt and write sidecar.json

Each scheduled run starts a brand-new conversation with zero memory of prior runs. Write a self-contained prompt after `"--"` including:
- absolute repository path (`<repo-root>`) and target plan (`agent_plans/<plan>` or all plans);
- exact data sources and scripts to inspect (`status.sh --json`, `summary.sh`, `boundary.sh`, `notes/run-*.md`);
- strict guardrails for `Overnight autopilot`: follow the plan protocol and `{{AGENT_PLUGIN_SKILL_PREFIX}}run <plan>`, stop at `Waiting on owner:` when owner input is required, and never run `git push`, remote `merge`, or hand-edit `Status:` (`task.sh` and `map.sh` are the only allowed state scripts);
- desired output format.

Before calling `write_file`, output a short message announcing creation of the **`<display_name>`** automation (without dumping internal config plumbing). Write to the resolved absolute path under `~/.gemini/config/sidecars/plan-relay-<slug>/sidecar.json` (never inside an ephemeral worktree or temporary directory):

```json
{
  "builtin": "schedule",
  "args": [
    "CRON_TZ=America/New_York 0 9 * * 1-5",
    "agentapi",
    "new-conversation",
    "--",
    "Inspect agent_plans/ in /abs/path/to/repo using status.sh --json and notes/run-*.md, and summarize unlocked owner tasks, stale in-progress tasks, and pending [autopilot] decisions."
  ],
  "restart_policy": "always",
  "display_name": "Plan Relay: Daily Digest",
  "description": "Every weekday at 9:00 AM (America/New_York), summarizes owner items, stale tasks, and pending [autopilot] decisions.",
  "agent_permissions": {
    "workspace_uris": [
      "file:///abs/path/to/repo"
    ],
    "access_grants": []
  }
}
```

Mandatory schema and safety rules:
- Use **snake_case** field names only (`restart_policy`, `display_name`, `agent_permissions`, `access_grants`, `workspace_uris`).
- Always set `"builtin": "schedule"`, `"restart_policy": "always"`, `"CRON_TZ=<zone> <5-field-cron>"` at `args[0]`, `"--"` immediately before the prompt, and absolute paths for any script in `args`.
- **Never include an invalid `"enabled"` field** in `sidecar.json`.
- **Never edit `~/.gemini/config/user_config.json`** or invoke any command or RPC to enable or start the sidecar automatically.
- **Never invent permissions or use wildcards** (`command(*)`, `read_file(*)`, `read_file(/)`, `write_file(*)`, `mcp(*)`, `read_url(*)`, `allow(*)`); start with `access_grants: []` (or only already-verified grants) and calibrate during the test run.

## 4. Show dashboard link and offer test run

Immediately after writing `sidecar.json`:
1. Tell the user that **`<display_name>`** (`plan-relay-<slug>`) has been created, and provide the direct dashboard link to enable it when ready: `[Automations](sidecar://dashboard)`. (Optionally call `open_plan_relay` when opening the panel helps show the Automations status section.)
2. Explain clearly that **once enabled, the automation will run in a project that inherits global permissions and presets, and all non-approved commands will be auto-denied**.
3. Ask via `{{AGENT_ASK_TOOL}}` whether to execute a test run now:
   - `(Recommended) Yes, run a test run now to calibrate permissions`
   - `No, I'll review permissions and enable '<display_name>' in Automations`

## 5. Execute test run and calibrate agent_permissions

When the user accepts the test run:
1. **Execute the preset once in the current conversation:**
   - For **Daily digest:** run `sh agent_plans/<plan>/status.sh --json` (or across plans), `sh <plugin>/scripts/boundary.sh agent_plans/<plan>`, and read the latest `notes/run-*.md` to produce the real digest.
   - For **Overnight autopilot:** run preflight checks (`sh <plugin>/scripts/summary.sh agent_plans/<plan>`, `sh <plugin>/scripts/boundary.sh agent_plans/<plan>`, `sh <plugin>/scripts/check.sh --json`) and verify the plan scripts (`status.sh`, `task.sh`, `map.sh`) or required tools with user approval, flagging any missing setup.
2. **Update `sidecar.json` with exact verified permissions:**
   - Record in `agent_permissions` only the `workspace_uris` and tightly-scoped `access_grants` actually required (`command(sh agent_plans/<plan>/status.sh --json)`, `read_file(<abs-path>)`, `write_file(<abs-path>)`, `mcp(<server>/<tool>)` only if actually called — never wildcards).
   - Refine the prompt in `args` if the test run revealed specific flags or paths needed for unattended runs.
3. **Final confirmation:** summarize the verified permissions saved to **`<display_name>`** (`plan-relay-<slug>`) and remind the user to enable it in `[Automations](sidecar://dashboard)`.
