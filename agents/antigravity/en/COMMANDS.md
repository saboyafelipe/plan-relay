# Commands (Antigravity)

The plan-relay skills (`map`, `plan`, `run`, `check`, `handoff`, `idea`, `refine`, `archive`) and the `run` workers read this file before the first shell command. It applies to every command they say to run.

Each `run_command` call is a single command, with its arguments written out: `sh agent_plans/recipe-site/status.sh --json`, `ls agent_plans`, `git check-ignore -q agent_plans`. Reading a file is `read_file`, not `cat`; editing is `edit_file` or `write_file`. Nothing that joins or computes steps: no `$VAR`, `$(…)`, backticks, `;`, `&&`, `||`, `for`, pipes, `2>&1` or any other redirection.

Why: in Antigravity, the permission system approves commands by binary and subcommand prefix (`sh agent_plans/...`). A compound command, with variables or `$(…)`, disables prefix matching and requires exact approval every time — on autopilot or in a background worker, nobody is there to approve.

- **`<plugin>`** is the absolute path on the line that starts with `plan-relay plugin root:` in the session context (injected by the `SessionStart` hook). Write it out in full in each command, never in a variable. Do not search the disk for the plugin or guess a path.
- **The project root** comes from `git rev-parse --show-toplevel`, alone in a call, and the output is then used as text; outside a git repository, it is the session directory itself. The paths the skills give are relative to it. Never `cd` before a command.
- **Independent commands** go in parallel calls in the same response, not on one line. Read the whole output, without `| head` or `| grep`; to read less, limit it with the command's own options (`grep -l`, `-c` or `-m`, `sed -n` on a short range, `read_file` with `StartLine` and `EndLine`).
- **Logic that needs a variable, a loop or a pipe** goes into a script, run with `sh <path>`.
- **Files** are written with `write_file` / `edit_file`, or by the script the step says to run; never by redirection.
- **A command refused with nobody there to approve** (the autopilot after the preflight, one of its workers): when the tool refuses because of permissions or sandbox, what refused it was the **permission system**, not the owner. Write "refused by the permission system", with the command, never "you declined" or "the owner declined". Do not repeat the same command hoping for another result: record it in the journal/report for the owner to adjust the execution policy or the allowed command list in Antigravity.
