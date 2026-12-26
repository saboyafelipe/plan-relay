---
name: map
description: Turns a plan document or idea into a task map in agent_plans/<name>/: phases, self-contained tasks with blocking edges, state scripts and plan.json. Use when asked to map a document or idea into a plan.
---

# Map — map a plan

Turn a plan or idea into a **task map**: a folder `agent_plans/<name>/` in the project where the plan becomes phases, each phase becomes tasks that fit in one or two agent sessions, and the state lives in each task's header. Three scripts read and change that state (`status.sh`, `task.sh`, `map.sh`), `plan.json` identifies the plan, and `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` opens each session with the progress and the choice of the next task.

The template is in `<plugin>/template/` (pt-BR) and `<plugin>/template/en/` (English).

**The contract.** File and folder names, the header keys (`Status:`, `Type:`, `Track:`, `Tier:`, `Size:`, `Repos:`, `Role:`, `Owns:`, `Blocked by:`), the values (`ready`, `draft`, `code`, `decision`…), the markers (`## Done when`, `## Log`, `Next step:`) and the `plan.json` keys stay always in English. The rest follows the language of the plan.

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
- **Tasks:** fit in 1–2 sessions, with `Type:` (`code`, `research`, `prototype`, `decision`, `human`, `review`), `Track:`, `Tier:` (`junior`, `mid`, `senior`, except `human`), `Size:` (`small`, `medium`, `large`, except `human`; `draft` and `decision` included), both by the criteria in the "Tiers" and "Sizes" sections of the plan's `README.md`, `Repos:` when crossing repos, and `Blocked by:` only for genuine blockers.
- **Profile (`full` or `lean`):** propose `lean` when there are up to 2 phases, up to 10 tasks and no `research`/`prototype`; otherwise `full`.
- **Shape (`shape`: `wide` or `narrow`):** the answer to the question «time or cost» of step 3, independent of the profile: time gives `wide`, cost gives `narrow`. Propose `wide` when the plan puts time first (a deadline, many agents at once) and the design has leaves that run together (two or more tasks of one phase with no edge and with disjoint `Owns:`); otherwise `narrow`.
- **Structural phases** (only in `wide`): foundation (`Role: contract`: contracts, contract tests in red, slots, test levels) → leaves (`Role: leaf`, in parallel, turn the contract tests green and write the unit tests) → assembly (`Role: assembly`, owner of what cannot be split) → verification (`Role: verify`, `Type: review`: integration, screen capture against the mockup when there is a UI, a destination for each finding, the detailing of the next phase's `draft` with the `Tier:` and the `Size:` checked, in place of the closing `review`). Every task has `Role:` (`contract`, `leaf`, `assembly` or `verify`); every task that changes files has `Owns:` (comma-separated globs, dialect of the "Header" section of the plan's `README.md`), and two tasks with no `Blocked by:` path between them never have overlapping `Owns:` (`map.sh` refuses). Edges to the next phase by real dependency, not by the whole verification.
- **Slots** (only in `wide`): each file that 3 or more leaves would change becomes pieces in the foundation when the build accepts pieces (CSS per module with a prefix or `@layer`, i18n per namespace, CHANGELOG per fragment, registries and routes per file loaded by a glob); otherwise, or with fewer than 3, it stays with the assembly. `package.json` and the lockfile: the foundation installs the dependencies, or the assembly owns them.
- **Test pyramid** (only in `wide`): levels contract, unit, integration and load/e2e, with command and cadence. In an existing project, discover instead of imposing: the test scripts of `package.json` (or `Makefile`, `pyproject.toml`…), test folders and tags, by reading files and listing folders. With a single suite, a task runs the tests of the files it changed and the verification runs the whole suite; a slow command never goes into a leaf's `## Done when`.
- **Language:** `pt-BR` for Portuguese, `en` for English or other languages.

## 3. Submit the design

Mark design `done` and approval `in_progress` in `update_steps` and update `update_focus`. When `<Artifact Directory Path>` is present in the session context, create an Artifact at `<Artifact Directory Path>/plan-map-<name>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Proposed plan map for <name> with phases, critical path, and DAG diagram" }`) containing:
- target folder (`agent_plans/<name>/`), language, proposed profile, the question «time or cost» with the proposed shape and the reason, and remaining open questions (if from an idea);
- table of phases and deliverables, plus the task list per phase (ID, title, type, tier, `Size:`, `Blocked by:`, and drafts; in `wide`, also `Role:` and `Owns:`), and, in `wide`, the slots and the test levels found;
- critical path and a Mermaid `flowchart LR` diagram of the `Blocked by:` dependencies (quoting node labels that contain parentheses or brackets, with no HTML tags).

Keep the chat reply concise pointing to the Artifact, highlighting only items that need input (proposed profile, «time or cost», drafts, or open questions), and ask for approval via the **"Proceed"** button or an explicit reply (without `<Artifact Directory Path>`, present those details directly in chat). **Stop here until explicit approval.**

## 4. Write the folder

Once approved, mark approval `done` and generation `in_progress` in `update_steps` and update `update_focus` before generating files. `<language>` is `pt-BR` or `en`; `<template>` is `<plugin>/template` (`pt-BR`) or `<plugin>/template/en` (`en`).

1. Copy scripts, `_template.md` and the plan's `.gitignore` (line `.pause`: the autopilot's pause marker stays out of git):
   `sh <plugin>/template/copy.sh --lang <language> agent_plans/<name>`
   Then resolve the blocks of `_template.md` in the file itself:
   `sh <plugin>/template/profile.sh <profile> --shape <shape> agent_plans/<name>/_template.md agent_plans/<name>/_template.md`
2. Generate `README.md` with the confirmed profile (`full` or `lean`) and shape (`wide` or `narrow`):
   `sh <plugin>/template/profile.sh <profile> --shape <shape> <template>/README.md agent_plans/<name>/README.md`
   Replace `{{PLAN_NAME}}`, `{{PLAN_PATH}}` and `{{CONVENTIONS}}` with `edit_file`; in `wide`, also `{{TEST_CONTRACT}}`, `{{TEST_UNIT}}`, `{{TEST_INTEGRATION}}` and `{{TEST_LOAD}}`, by the command of each level in backticks, or `—`.
3. Write `PLAN.md` (link to the source, principles, table of phases, critical path, out of scope; in `lean`, also "Decisions").
4. Only in `full`: `spec/decisions.md` + `spec/`, `research/README.md`, `prototypes/README.md`. In both: `notes/README.md`.
5. Per phase: `mkdir -p agent_plans/<name>/phase-<N>-<slug>`, generate `PHASE.md` with `sh <plugin>/template/profile.sh <profile> --shape <shape> <template>/PHASE.md agent_plans/<name>/phase-<N>-<slug>/PHASE.md`, fill in and create the `<ID>-<slug>.md` files with `write_file`.
6. Create `plan.json` (using `date -u +%Y-%m-%dT%H:%MZ` and the `# scripts_version:` from the copied `status.sh`):
   ```json
   {
     "contract": 1,
     "name": "<name>",
     "source": "<relative path or null>",
     "created": "<YYYY-MM-DDTHH:MMZ>",
     "language": "<pt-BR or en>",
     "profile": "<full or lean>",
     "shape": "<wide or narrow>",
     "scripts_version": 1
   }
   ```
   `shape` always goes in, `narrow` included.
7. Run `sh agent_plans/<name>/map.sh`: no refusal — in a `wide` plan, no `Owns:` overlap without an edge nor a missing `Role:`.

## 5. Prove it on a copy

Mark generation `done` and validation `in_progress` in `update_steps` with `update_focus` on validation. Run `sh <plugin>/template/selftest.sh agent_plans/<name>`. If it fails, fix the map before delivering.
If the source was an idea: mark as `mapped` with `sh <plugin>/scripts/idea.sh map <idea-file> agent_plans/<name>`.

Once `selftest.sh` passes, mark all `update_steps` items `done`, show `sh agent_plans/<name>/status.sh`, optionally focus the panel with `open_plan_relay` (`focusPlan: "<name>"`, `tab: "plans"`) when it helps the owner inspect the new map, and guide the next commands: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` or `{{AGENT_PLUGIN_SKILL_PREFIX}}run <name>`.
