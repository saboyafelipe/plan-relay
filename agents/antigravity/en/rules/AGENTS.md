# Plan Relay Rules (`agent_plans/`)

When the workspace has `agent_plans/` (or a `Plan Relay:` summary in the session context):

- Use `{{AGENT_PLUGIN_SKILL_PREFIX}}plan` to inspect, resume, or manage plan tasks (or `{{AGENT_PLUGIN_SKILL_PREFIX}}run` for autopilot).
- Never edit the `Status:` line of a task (`F*.md`) manually: change states only with `sh agent_plans/<plan>/task.sh` (`claim`, `close`, `release`, `cancel`, `giveup`, `reopen`). The only exception is promoting a `draft` task to `ready` during a phase-closing review.
- When pausing or interrupting an `in-progress` task, leave the last `## Log` entry ending with `- Next step: <concrete next step>` before ending the turn.
- Never edit `MAP.md` or the `status.sh`, `task.sh`, and `map.sh` scripts by hand; run `sh agent_plans/<plan>/map.sh` after creating or renaming tasks.
- For shell commands, run one literal command per `run_command` call (no variables, `$(…)`, `;`, `&&`, or pipes; see the plugin's `COMMANDS.md`).
