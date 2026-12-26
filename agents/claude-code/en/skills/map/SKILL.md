---
name: map
description: Turns a plan document into a task map in agent_plans/<name>/: phases, self-contained tasks with blocking edges, state scripts and plan.json. Only the user calls it, with {{AGENT_PLUGIN_SKILL_PREFIX}}map <path of the .md>.
disable-model-invocation: true
argument-hint: "path of the plan (or nothing, to use the conversation)"
---

# Map — map a plan

Turn a plan — a large document, with several phases — into a **task map**: a folder `agent_plans/<name>/` in the project where the plan becomes phases, each phase becomes tasks that fit in one or two agent sessions, and the state lives in the header of each task. Three scripts read and change that state, `plan.json` identifies the plan, and the plugin's `plan` skill, `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>`, opens each session with the progress and the choice of the next task. Map creates no skill.

The template is in `<plugin>/template/`: `README.md` (the protocol, with `{{…}}` markers), `_template.md` (the shape of a task, called `_template.md` in the plan), `PHASE.md` (which becomes the `PHASE.md` of each phase in the plan) and the scripts `status.sh`, `task.sh` and `map.sh`. The scripts and `_template.md` are copied byte for byte by the template's `copy.sh`; `README.md` and `PHASE.md` come out through `profile.sh` and get filled in. `README.md` and `PHASE.md` have blocks per profile (`{{#full}}…{{/full}}`, `{{#lean}}…{{/lean}}`) that the template's `profile.sh` resolves when copying, so the plan gets a text without dead branches. `selftest.sh` stays in the template: it proves a plan's scripts without touching it. The template text exists in both languages: Portuguese in `<plugin>/template/`, English in `<plugin>/template/en/`, with the same file names; the scripts of `template/en/` are those of `template/` with only the English table, and `copy.sh --lang` picks them.

**The contract.** File and folder names, the header keys (`Status:`, `Type:`, `Track:`, `Tier:`, `Size:`, `Repos:`, `Role:`, `Owns:`, `Blocked by:`), the values (`ready`, `draft`, `code`, `decision`…), the markers (`## Done when`, `## Log`, `Next step:`) and the `plan.json` keys are what the scripts, the extension and the skills look up by name: they are written in English, exactly as in the template. The rest of the text — titles, goals, steps, the free sections of the task — follows the language of the plan.

**The project root** is the one defined in `<plugin>/COMMANDS.md`, which the "Commands" section below says to read. If that root is the user's home directory, stop and ask where the project is. All paths below are relative to it; the "Commands" section says how they are written.

## Commands

The first call of this skill is a `Read` of `<plugin>/COMMANDS.md`, alone, before any `Bash`, and it holds for every command of this skill. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop before any command and tell the user: "The `plan-relay plugin root:` line is not in this session's context: the plugin's `SessionStart` hook did not run. Check that the plugin is installed and enabled, and open a new session."

The reads of the `plan.json` files are independent: parallel calls.

## 0. Check that the plan is not mapped yet

With an argument: the path of the plan relative to the root (without `./`). Read each `agent_plans/*/plan.json` and compare the `source` field with that path.

If one matches, **stop here**: say "This plan is already mapped in `agent_plans/<name>/`", and that, to map it again, the user first deletes that plan: through the Plan Relay extension or, without it, by deleting the `agent_plans/<name>/` folder after checking that nothing in it still needs keeping. This skill never deletes or rewrites an existing plan.

**A source that is an idea.** When the argument is in `agent_plans/_ideas/` (`agent_plans/_ideas/<slug>.md`), the source is an idea (in the shape of the template `<plugin>/template/en/idea.md`): read its header, the lines before the first `# `.

- With `Status: mapped`, **stop here** and give the plan on the `Plan:` line ("This idea already became the plan `agent_plans/<name>/`"): `mapped` is final, and changes from here on go to that plan. Mapping again makes another plan, with a new name, and only if the person asks for that in those words; in that case, go on as with a new idea, without touching the old plan.
- With `open`, `refining` or `ready`, go on. Keep `Open questions:` for step 3: an integer, or unknown when the line is missing or the value is not a number.
- Without `Status:` or with another value: say the header is outside the contract and stop.

The `source` of `plan.json` is the path of the idea, and the idea stays where it is.

**Ready when**: no `plan.json` has this `source` (or there is no `agent_plans/`) and, for an idea, `Status:` is not `mapped`; or the skill stopped with the name of the existing plan. Without an argument, the step does not apply.

## 1. Read the plan and the repository

Read the whole plan (the argument, or the conversation). Read the repository's `CLAUDE.md` or `AGENTS.md` and the project memory, when there are any: the conventions they set (language, commits, security rules, what is forbidden) go into the plan's protocol.

For each file, command or system the plan cites as existing, check that it exists. A plan states facts the code contradicts; a wrong premise becomes an open decision, never a task built on top of it.

**Ready when**: the plan is read, the conventions are listed, and each cited premise has been checked or is marked as open.

## 2. Design the map

- **Folder name:** lowercase ASCII with hyphens, refused if `agent_plans/<name>/` already exists. On a collision, pick another name and say why.
- **Phases:** in order, each with what it delivers and why it sits in that position. Phase 0 is the foundation: decisions, requests to other teams (the slow ones come here, so they run in parallel), research the others depend on. Validate on what already works before building on top of it.
- **Tasks:** each fits in one or two sessions and has `Type:` (`code`, `research`, `prototype`, `decision`, `human`, `review`), `Track:`, `Tier:` on those born `ready` that are not `human` (by the criteria in the "Tiers" section of the plan's `README.md`; a `draft` gets its own when it is detailed), `Size:` on every task that is not `human`, `draft` and `decision` included (by the criteria in the "Sizes" section of the same `README.md`), `Repos:` when the work crosses repositories, and `Blocked by:` edges only for what genuinely blocks it.
- **Profile:** `full` or `lean`; it goes into the `profile` of `plan.json`. `full` is the complete template: `spec/`, `research/`, `prototypes/`, a `review` closing every phase, later tasks in `draft` and test-first. `lean` is for the small plan: no `spec/`, `research/` or `prototypes/` (decisions live in a "Decisions" section of `PLAN.md`), a `review` closing a phase only when the delivery calls for it, every task written in full, and no imposed test-first. **The proposal rule:** `lean` when the design has up to two phases and up to ten tasks and none of them is `research` or `prototype`; otherwise, `full`. The proposal is only a proposal: whoever approves the design confirms or switches the profile.
- **Shape:** `narrow` or `wide`; it goes into the `shape` of `plan.json`, always written. It is a second axis, independent of the profile (a `lean` plan can be `wide`), and it is the answer to the question «time or cost» of step 3: time gives `wide`, cost gives `narrow`. `narrow` is the map the other items describe. `wide` arranges each phase so that many agents work at the same time, by the three items below. **The proposal rule:** `wide` when the plan (or the conversation) puts time first — a deadline, "fast", many agents at once — and the design has leaves that run together: two or more tasks of one phase with no edge between them and with `Owns:` that do not overlap; otherwise, `narrow`. As with the profile, whoever approves the design confirms or switches the shape.
- **Structural phases** (only in `wide`): each phase is a layer of the structure, not a product delivery, and the product milestones become checkpoints. The shape of the phase is foundation → leaves → assembly → verification: the foundation (`Role: contract`) writes the contracts (types, interfaces, stubs, fixtures), the contract tests in red, the slots and the test levels; the leaves (`Role: leaf`) run in parallel, turn the contract tests green, write the unit tests of their own module and deliver their piece in the slot; the assembly (`Role: assembly`, often `Tier: junior`) fits the pieces and owns what cannot be split; the verification (`Role: verify`, `Type: review`) runs the integration tests, checks the screens against the mockup by screen capture when the phase has a UI, gives each finding a destination and details the `draft` tasks of the next phase with their `Tier:`, checking the `Size:`. Every task of a `wide` plan has `Role:` (`contract`, `leaf`, `assembly` or `verify`, in lowercase, whatever its type), and every task that changes files has `Owns:`, comma-separated globs relative to the root, in the dialect of the "Header" section of the plan's `README.md`. Two tasks with no `Blocked by:` path between them, in either direction and across phases, never have overlapping `Owns:`: `map.sh` refuses the pair. The edges to the next phase follow real dependencies: a task lists the tasks whose result it uses, not the whole verification of the previous phase.
- **Slots** (only in `wide`): for each file that 3 or more leaves would change, the foundation splits it into pieces when the build accepts pieces, and each leaf owns its own piece; with fewer than 3, or when the build does not accept pieces, the file stays with the assembly, which has it in its `Owns:`. The pieces: CSS, one file per module with its own prefix or `@layer`; i18n, one namespace per module; CHANGELOG, one fragment per task; registries and routes, one file per feature, loaded by a glob; `package.json` and the lockfile, the foundation installs the dependencies, or the assembly owns them. In an existing project, whether the build accepts pieces comes from reading its configuration, not from a guess.
- **Test pyramid** (only in `wide`): the levels contract, unit, integration and load/e2e, each with its command and cadence, go into the "Test pyramid" section of the plan's `README.md` (step 4). In an existing project the map discovers them instead of imposing them: the test scripts of `package.json` (or of the `Makefile`, `pyproject.toml`, `Cargo.toml`…), the test folders (`tests/unit`, `tests/integration`, `e2e/`…) and the tags or markers the tests use, by reading files and listing folders. A level the project lacks becomes a foundation task that creates it, or `—` when the plan does not need it. With a single suite, a task runs the tests tied to the files it changed and the verification runs the whole suite. A slow command (integration, load, e2e) never goes into a leaf's `## Done when`: it stays in the verification.
- **Phase closing:** in `full`, every phase ends in a `review` task that checks what the phase learned and details the next phase; in `lean`, only the phase whose delivery calls for that check. In `wide`, the verification task closes every phase and takes the place of that `review`.
- **Draft:** in `full`, the first two phases have their tasks written in full and the later ones in `draft` (goal, edges, `Size:` and notes for the detailing), because what is learned first will change them; in `lean`, every task is written in full.
- **Language of the plan:** that of the source document or, without a document, that of the conversation. `language` in `plan.json` takes only `pt-BR` or `en`: for Portuguese, `pt-BR`; for English or any other language, `en`. In another language (Spanish, German…), the text that is not contract is written in that language, the template comes from `<plugin>/template/en` and `language` is `en`, so the scripts answer in English; the contract keys stay in English as always. The design says so when it happens.

**Ready when**: the name does not collide, every task has a type, a track and edges, no edge forms a cycle, the critical path is identified, the language is chosen, and the profile and the shape are proposed by their rules; in `wide`, every task has `Role:`, every task that changes files has `Owns:`, and no two tasks without an edge have overlapping `Owns:`.

## 3. Submit the design

Present: the folder name (`agent_plans/<name>/`), the phases with the delivery of each, the list of tasks per phase (ID, title, type, the `Size:`, blocked by), the critical path, what stays in `draft`, the language, the proposed profile and the proposed shape, each with the reason from its rule (for example: "proposed profile: `lean` — two phases, seven tasks, no `research` or `prototype`"; "proposed shape: `wide` — the plan has a deadline, and phase 1 has five leaves with disjoint `Owns:`"). In `wide`, the task list also gives the `Role:` and the `Owns:` of each task, and the design lists the slots (each file 3 or more leaves would change, and whether it becomes pieces or stays with the assembly) and the test levels found, with their commands. For an idea with `Open questions:` above 0 or unknown, the design says how many questions are left (or that the number is unknown) and suggests refining the idea first with `{{AGENT_PLUGIN_SKILL_PREFIX}}refine`, without refusing: the person may approve anyway, and the questions become open decisions in the map. The design takes one of two paths, depending on what the session has. The skill knows it has a tool when the tool's name is in the session's tool list, loaded or deferred (a deferred one loads through `ToolSearch`, for example `select:EnterPlanMode,ExitPlanMode`). Plan mode is used only here, with the design ready: steps 0 to 2 read and check outside it.

**With plan mode** (`EnterPlanMode` and `ExitPlanMode` in the session):

1. The profile first, in an `AskUserQuestion` card, because approving the plan is only yes or keep planning and does not switch the profile: one question with the two options, the proposed one first and marked as recommended, with the reason from the rule in the description. When the `AskUserQuestion` schema has the `preview` field per option, each option carries a short preview of what that profile creates (the folders, the phase close, what stays in `draft`). The card shows the previews one at a time, the one of the marked option, under it, and renders the markdown: the folder tree goes in a fenced code block, because in loose lines the indentation is lost, and each preview reads alone, without counting on the other option's. Without the field, the difference between the profiles goes in text before the card, one line per profile. Without `AskUserQuestion`, the profile goes in the design, as in the path without plan mode.
   The same `AskUserQuestion` card has a second question, «time or cost», for the same reason: time (the `wide` shape) and cost (the `narrow` shape), the proposed one first and marked as recommended, with the reason from the rule in the description; with the `preview` field, the preview of time shows the phases as foundation → leaves → assembly → verification, with the leaves together in one layer, and that of cost shows the phases by delivery, each in a fenced code block. If the card does not take a second question, a second card comes right after the first, with the same rule, and the final answer says so. An answer that switches the shape redoes the design of step 2 in the other shape before plan mode.
2. Say in text, before submitting, that the approval option chosen becomes this session's permission mode until the end: in auto mode, writing the folder and the commit of step 6 run without asking; with manual edits, each asks for the usual permission. Never a push: that stays with the owner.
3. `EnterPlanMode` and, right after, `ExitPlanMode` with the whole design as the plan, with the profile already answered in the card. The approval in `ExitPlanMode` counts as the explicit yes. Keep planning, with a request (another order of phases, another language, an edge), redoes the design and submits it again; a request to switch the profile or the shape goes back to the card.

**Without plan mode** (the tools are not in the session, or the call fails or is refused): say so in one line when the call failed, with no new attempt, and go on in this path in the same step. Present the design in text and ask whether the order of the phases is right, whether the granularity is right, whether the edges block only what they should, whether the language of the plan is the right one, whether the profile stays as proposed or switches to the other, and «time or cost»: whether the shape stays as proposed or switches to the other. End the answer there and wait.

**Ready when**: the user approved explicitly — in `ExitPlanMode` or in a message after the design in text; the profile and the shape are the ones they confirmed (the proposed ones, if they approved without switching). Until then no file or folder is created; a session with nobody to answer (`claude -p`, where plan mode is refused) ends with the design.

## 4. Write the folder

Everything lives in `agent_plans/<name>/`, unless stated otherwise. `{{PLAN_PATH}}` is `agent_plans/<name>`. `<language>` is that of the approved design (`pt-BR` or `en`), and `<template>` is the folder of the text in that language: `<plugin>/template` for a `pt-BR` plan, `<plugin>/template/en` for an `en` plan.

1. The three scripts, `_template.md` and `.gitignore`, byte for byte, in one call that also creates the folder:

   ```
   sh <plugin>/template/copy.sh --lang <language> agent_plans/<name>
   ```

   `copy.sh` puts `status.sh`, `task.sh` and `map.sh` unchanged, the language's `_template.md` as `_template.md` and the plan's `.gitignore`, with the line `.pause` (the autopilot's pause marker stays out of git). No `cp` and no rewriting of these files with the write tool: `<plugin>` is outside the project, and the permission refuses a `cp` from there. If it exits with 1, one of the files already exists: stop and say which, without overwriting. Then the blocks of `_template.md` are resolved in the file itself, in one call: `sh <plugin>/template/profile.sh <profile> --shape <shape> agent_plans/<name>/_template.md agent_plans/<name>/_template.md`.
2. `README.md` with the blocks of the confirmed profile and shape already resolved, in one call (`<profile>` is `full` or `lean`; `<shape>` is `wide` or `narrow`):

   ```
   sh <plugin>/template/profile.sh <profile> --shape <shape> <template>/README.md agent_plans/<name>/README.md
   ```

   Then, in the written file: `{{PLAN_NAME}}` by the folder name, `{{PLAN_PATH}}` by `agent_plans/<name>`, and `{{CONVENTIONS}}` by the conventions from step 1, one per item, each with its reason when it is not obvious. In `wide`, also the four markers of the "Test pyramid" table, `{{TEST_CONTRACT}}`, `{{TEST_UNIT}}`, `{{TEST_INTEGRATION}}` and `{{TEST_LOAD}}`, each by the command of its level from step 2, in backticks, or by `—` for a level the plan does not have.
3. `PLAN.md`: what it is (with a link to the source plan, which stays where it is), principles, the table of phases, the critical path, and what is out of scope and why. In `lean`, also the "Decisions" section, with the decisions the plan already took, one per entry, with date and reason.
4. Only in `full`: `spec/decisions.md` with the decisions the plan already took, one per entry, with date and reason; and in `spec/` what the plan describes as the target, in the present tense.
5. `notes/` with a two-line `README.md` about what lives there; in `full`, also `research/` and `prototypes/`, each with its own.
6. Per phase, `phase-<N>-<slug>/PHASE.md` generated from the template's `PHASE.md` by `profile.sh`, like `README.md` (`sh <plugin>/template/profile.sh <profile> --shape <shape> <template>/PHASE.md agent_plans/<name>/phase-<N>-<slug>/PHASE.md`, after `mkdir -p agent_plans/<name>/phase-<N>-<slug>` in its own call), and filled in (in `wide`, the IDs of each role); and one task per file, `<ID>-<slug>.md`, from `_template.md`, with the title `# <ID> - <title>`. IDs `F<phase>-<NN>`. Each "Read first" points to real files; each item of the `## Done when` is verifiable by a command or an artifact.
7. `plan.json`, with `created` from the output of `date -u +%Y-%m-%dT%H:%MZ`, `source` equal to the one from step 0 (`null` when the plan came from the conversation), `language`, `profile` and `shape` from the approved design (`shape` always, `narrow` included), and `scripts_version` equal to the number on the `# scripts_version: <N>` line at the top of the copied `status.sh` (the number, without quotes):

   ```json
   {
     "contract": 1,
     "name": "<name>",
     "source": "<path of the plan relative to the root>",
     "created": "<YYYY-MM-DDTHH:MMZ>",
     "language": "<pt-BR or en>",
     "profile": "<full or lean, the one confirmed in step 3>",
     "shape": "<wide or narrow, the one confirmed in step 3>",
     "scripts_version": <N>
   }
   ```

8. `sh agent_plans/<name>/map.sh`.

**Ready when**: `sh agent_plans/<name>/status.sh --json` has every task with a `group` other than `invalid` and no ID marked `(?)` in `waiting_on`, and at the top `language`, `profile`, `shape` and `scripts_version` equal to those of `plan.json`; `map.sh` refuses nothing — in a `wide` plan, no `Owns:` overlap without an edge, no invalid glob and no missing `Role:`; `MAP.md` reports no cycle, no `{{` is left in `README.md`, `plan.json` passes `jq .`, and each "Read first" path exists.

## 5. Prove it on a copy

`sh <plugin>/template/selftest.sh agent_plans/<name>` copies the folder to a temporary directory and proves it there, in a single call: `status.sh` without `(?)` or an invalid state, `status.sh --json` valid and consistent with the text, `map.sh` without a cycle, `claim` refused on a blocked task, `claim` on an available one writes `Started:` and `status.sh` shows the duration, `close` refused with the `## Done when` unticked, `release` returns it to `ready`, the `profile` of `--json` equal to that of `plan.json` and, in a `lean` plan, no `spec/`, `research/` or `prototypes/` folder. The copy is deleted at the end; the real folder does not change.

A failure is a defect of the map (edge, header, `Status:`) to fix before delivering — never a reason to prove it on the real folder.

Show the real `status.sh` (the text output, for the person to read) and say how to start: `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` for the briefing and the choice, `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name> <ID>` for a task.

**Ready when**: the selftest ends in "all good", and `{{AGENT_PLUGIN_SKILL_PREFIX}}plan <name>` is what the answer teaches for showing the briefing.

## 5a. Mark the idea

Only when the source is an idea. After the proof on the copy, its header moves to `mapped`, with the path of the plan in `Plan:`, through the script (never with the editing tools):

```
sh <plugin>/scripts/idea.sh status agent_plans/_ideas/<slug>.md mapped agent_plans/<name>
```

**Ready when**: the idea's header has `Status: mapped` and `Plan: agent_plans/<name>` (no trailing `/`), or the source is not an idea.

## 6. Commit the plan

Only when the root is a git repository (the `git rev-parse --show-toplevel` from the start answered) and the conventions from step 1 do not forbid it; otherwise, skip. First, `git check-ignore -q agent_plans/<name>`: exit 0 means the plan folder is in `.gitignore`, there is no commit, and the answer says why. The plan is versioned with the code (the "Version control" section of the plan's `README.md`), and the first commit is this one: only the plan folder, by path, each command in its own call:

```
git add agent_plans/<name>
git commit -m "<name>: task map"
```

For a source that is an idea, before the commit: `git check-ignore -q agent_plans/_ideas/<slug>.md`. Exit 1 (the project versions its ideas): `git add agent_plans/_ideas/<slug>.md`, by path, so the `mapped` mark goes in the same commit as the plan. Exit 0: the idea stays out of the commit.

No push: that belongs to the owner.

**Ready when**: `git status --short agent_plans/<name>` shows nothing, or the step does not apply and the final answer says why.
