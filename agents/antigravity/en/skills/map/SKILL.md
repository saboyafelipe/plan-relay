---
name: map
description: Turns a plan document or idea into a task map in agent_plans/<name>/: phases, self-contained tasks with blocking edges, state scripts and plan.json. Use when asked to map a document or idea into a plan.
---

# Map — map a plan

Turn a plan or idea into a **task map**: a folder `agent_plans/<name>/` in the project where the plan becomes phases, each phase becomes tasks that fit in one or two agent sessions, and the state lives in each task's header. Three scripts read and change that state (`status.sh`, `task.sh`, `map.sh`), `plan.json` identifies the plan, and `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` opens each session with the progress and the choice of the next task.

The template is in `<plugin>/template/` (pt-BR) and `<plugin>/template/en/` (English).

**The contract.** File and folder names, the header keys (`Status:`, `Type:`, `Track:`, `Tier:`, `Repos:`, `Blocked by:`), the values (`ready`, `draft`, `code`, `decision`…), the markers (`## Done when`, `## Log`, `Next step:`) and the `plan.json` keys stay always in English. The rest follows the language of the plan.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and tell the user that the plugin's `SessionStart` hook did not run.

## 0. Check that the plan is not mapped yet

With an argument (path relative to the root): read each `agent_plans/*/plan.json` with `read_file` and compare `source`. If a match already exists, stop and warn "This plan is already mapped in `agent_plans/<name>/`". Never delete or overwrite an existing plan.

**A source that is an idea (`agent_plans/_ideas/<slug>.md`):** read the header:
- `Status: mapped` → stop and give the plan on the `Plan:` line.
- `open`, `refining` or `ready` → go on, keeping `Open questions:` for step 3.
- Outside the contract → warn and stop.

## 1. Read the plan and the repository

Start `update_steps` with the workflow stages (Discovery → Design → Approval → Generation → Validation) marking discovery `in_progress`, and update `update_focus` at each stage. Read the whole document with `read_file` (or use the conversation). Read `AGENTS.md`, `GEMINI.md` or `CLAUDE.md` when they exist: the conventions go into the plan's protocol. Check each file or command that the plan cites; a false premise becomes an open decision.

## 2. Design the map

Advance `update_steps` (discovery `done`, design `in_progress`) and `update_focus` when starting map design:
- **Folder name:** lowercase ASCII with hyphens, without colliding with `agent_plans/<name>/`.
- **Phases:** in order of priority; phase 0 is foundation (decisions, research, dependencies).
- **Tasks:** fit in 1–2 sessions, with `Type:` (`code`, `research`, `prototype`, `decision`, `human`, `review`), `Track:`, `Tier:` (`junior`, `mid`, `senior`, except `human`), `Repos:` when crossing repos, and `Blocked by:` only for genuine blockers.
- **Profile (`full` or `lean`):** propose `lean` when there are up to 2 phases, up to 10 tasks and no `research`/`prototype`; otherwise `full`.
- **Language:** `pt-BR` for Portuguese, `en` for English or other languages.

## 3. Submit the design

Mark design `done` and approval `in_progress` in `update_steps` and update `update_focus`. When `<Artifact Directory Path>` is present in the session context, create an Artifact at `<Artifact Directory Path>/plan-map-<name>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Proposed plan map for <name> with phases, critical path, and DAG diagram" }`) containing:
- target folder (`agent_plans/<name>/`), language, proposed profile, and remaining open questions (if from an idea);
- table of phases and deliverables, plus the task list per phase (ID, title, type, tier, `Blocked by:`, and drafts);
- critical path and a Mermaid `flowchart LR` diagram of the `Blocked by:` dependencies (quoting node labels that contain parentheses or brackets, with no HTML tags).

Keep the chat reply concise pointing to the Artifact, highlighting only items that need input (proposed profile, drafts, or open questions), and ask for approval via the **"Proceed"** button or an explicit reply (without `<Artifact Directory Path>`, present those details directly in chat). **Stop here until explicit approval.**

## 4. Write the folder

Once approved, mark approval `done` and generation `in_progress` in `update_steps` and update `update_focus` before generating files. `<language>` is `pt-BR` or `en`; `<template>` is `<plugin>/template` (`pt-BR`) or `<plugin>/template/en` (`en`).

1. Copy scripts, `_template.md` and the plan's `.gitignore` (line `.pause`: the autopilot's pause marker stays out of git):
   `sh <plugin>/template/copy.sh --lang <language> agent_plans/<name>`
   Then resolve the blocks of `_template.md` in the file itself:
   `sh <plugin>/template/profile.sh <profile> agent_plans/<name>/_template.md agent_plans/<name>/_template.md`
2. Generate `README.md` with the confirmed profile (`full` or `lean`):
   `sh <plugin>/template/profile.sh <profile> <template>/README.md agent_plans/<name>/README.md`
   Replace `{{PLAN_NAME}}`, `{{PLAN_PATH}}` and `{{CONVENTIONS}}` with `edit_file`.
3. Write `PLAN.md` (link to the source, principles, table of phases, critical path, out of scope; in `lean`, also "Decisions").
4. Only in `full`: `spec/decisions.md` + `spec/`, `research/README.md`, `prototypes/README.md`. In both: `notes/README.md`.
5. Per phase: `mkdir -p agent_plans/<name>/phase-<N>-<slug>`, generate `PHASE.md` with `sh <plugin>/template/profile.sh <profile> <template>/PHASE.md agent_plans/<name>/phase-<N>-<slug>/PHASE.md`, fill in and create the `<ID>-<slug>.md` files with `write_file`.
6. Create `plan.json` (using `date -u +%Y-%m-%dT%H:%MZ` and the `# scripts_version:` from the copied `status.sh`):
   ```json
   {
     "contract": 1,
     "name": "<name>",
     "source": "<relative path or null>",
     "created": "<YYYY-MM-DDTHH:MMZ>",
     "language": "<pt-BR or en>",
     "profile": "<full or lean>",
     "scripts_version": 1
   }
   ```
7. Run `sh agent_plans/<name>/map.sh`.

## 5. Prove it on a copy

Mark generation `done` and validation `in_progress` in `update_steps` with `update_focus` on validation. Run `sh <plugin>/template/selftest.sh agent_plans/<name>`. If it fails, fix the map before delivering.
If the source was an idea: mark as `mapped` with `sh <plugin>/scripts/idea.sh map <idea-file> agent_plans/<name>`.

Once `selftest.sh` passes, mark all `update_steps` items `done`, show `sh agent_plans/<name>/status.sh`, optionally focus the panel with `open_plan_relay` (`focusPlan: "<name>"`, `tab: "plans"`) when it helps the owner inspect the new map, and guide the next commands: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` or `{{AGENT_PLUGIN_SKILL_PREFIX}}run <name>`.
