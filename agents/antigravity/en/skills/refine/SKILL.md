---
name: refine
description: Refines an idea from agent_plans/_ideas/ by grilling: questions in rounds, with options and a recommendation; records the answers as decisions and proposes the idea as ready when no question is left. Use when asked to refine an idea, to grill the owner on it, or to answer its open questions.
---

# Refine

An idea (`agent_plans/_ideas/<slug>.md`, in the shape of the template `<plugin>/template/en/idea.md`) holds what is wanted, what has been decided and what still needs an answer. This skill does the grilling: in each round, it asks everything that can already be answered, records each answer as a decision and each new question the answer opened, until no question is left. Then it proposes the idea as ready (`ready`), and only the person confirms.

The argument, if any, is the path or the slug of the idea.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and tell the user that the plan-relay plugin is not loaded in this session.

**The header only changes through `idea.sh`.** `Status:` and `Open questions:` are never written with `edit_file`; the body (title, text, decisions, the questions section) is. In the commands below, `<file>` is the path of the idea from the root, `agent_plans/_ideas/<slug>.md`.

## 1. Find the idea

Start `update_steps` (Locate idea → Refinement rounds → Record and sync → Confirm ready) marking the first step `in_progress`, and update `update_focus` at each stage.
- With an argument: the cited file, or `agent_plans/_ideas/<slug>.md`.
- Without an argument: the idea of this conversation, if any; otherwise, the only one in `agent_plans/_ideas/` that is not `mapped` (files starting with `_` or `.` are not ideas). With more than one, ask which; with none, say there is no idea to refine and that `{{AGENT_PLUGIN_SKILL_PREFIX}}idea` creates one.

Read the whole file with `read_file`. By `Status:`:

- **`mapped`:** refuse. The idea already became the plan on the `Plan:` line; say which and that changes from here on go to the plan (`{{AGENT_PLUGIN_SKILL_PREFIX}}plan`), or to a new idea.
- **`open`:** `sh <plugin>/scripts/idea.sh status <file> refining`.
- **`refining`:** go on.
- **`ready`:** say the idea is already ready and ask whether the person wants to reopen it. Only if they do, go on; the first new question recorded returns it to `refining`.
- Without `Status:` or with another value: say the header is outside the contract and stop.

**The language** of the questions and of everything recorded is the idea's, not this skill's.

## 2. Build the round

Update `update_focus` for the current round and advance `update_steps` (refinement rounds `in_progress`). The **frontier** is the questions that can be answered now: those in the marked section whose answer does not depend on another question still open, plus the gaps the reading reveals.

For each question of the frontier:
- rewrite it so it can be answered without rereading the idea, in one sentence;
- when there are any, two to four concrete options, each with its consequence in a few words, and a **recommendation** (the option first, with `(Recommended)` or `(Recomendada)`, and the why). A truly open question goes in text.

Ask the whole round at once with `{{AGENT_ASK_TOOL}}` for the questions with options (2 to 4 options each); the open questions go in text in the same answer. The person may answer "I don't know yet" or skip: the question stays open.

## 3. Record

Update `update_focus` and mark the recording step `in_progress` in `update_steps`. With `edit_file`, in the body of the idea:

1. **Each answer becomes a decision:** an item in the decisions section with what, why and who decided (the person). The answered question leaves the marked section.
2. **New questions** the answers opened go into the marked section, one `- ` item per question.
3. An answer that changes what the idea's text says corrects the text too.

Then, always: `sh <plugin>/scripts/idea.sh sync <file>`. If the idea was `ready` and the round recorded a new question: `sh <plugin>/scripts/idea.sh status <file> refining`.

To know how many are left, `sh <plugin>/scripts/idea.sh count <file>`; do not count by eye.

## 4. Repeat or close

- **A question is left:** a new round (step 2, returning `update_steps` to refinement rounds `in_progress`), unless the person wants to stop.
- **Zero questions:** when `<Artifact Directory Path>` is present in the session context, emit an Artifact at `<Artifact Directory Path>/idea-ready-<slug>.md` via `write_file` (`Overwrite: true`, `ArtifactMetadata: { UserFacing: true, RequestFeedback: true, Summary: "Idea <slug> ready for review: closed decisions and next steps" }`) summarizing the closed decisions (what, why, and who decided) and next steps (`{{AGENT_PLUGIN_SKILL_PREFIX}}map <file>`). Keep the chat reply concise pointing to the Artifact (or summarizing this session's decisions if `<Artifact Directory Path>` is unavailable) and ask with `{{AGENT_ASK_TOOL}}` whether they confirm marking the idea as ready (or approve via **"Proceed"**). Only with the yes: `sh <plugin>/scripts/idea.sh status <file> ready` and mark all `update_steps` items `done`. Without the yes, the idea stays `refining`; ask what is missing and go back to step 2.

## 5. Stop halfway

When the person stops before the questions reach zero, finish the recording in progress (step 3, with the `sync`) and write the handoff in the `## Handoff` section of the idea's own file, by the `{{AGENT_PLUGIN_SKILL_PREFIX}}handoff` procedure. `Status:` stays `refining`.

This skill makes no commit: `agent_plans/` may be outside git, and the user decides.

## 6. Tell the user

In a few lines: the path of the idea, the state (`refining` or `ready`), how many questions are left (output of `idea.sh count`) and what comes next: with `ready`, map with `{{AGENT_PLUGIN_SKILL_PREFIX}}map <file>`; with questions, run `{{AGENT_PLUGIN_SKILL_PREFIX}}refine <file>` again. When it helps the owner track the idea in the panel, call `open_plan_relay` with `tab: "ideas"`.

**Ready when** each answer is in the decisions section, each open question is in the marked section, `Open questions:` is the output of `idea.sh count`, and `Status:` only moved to `ready` with the person's confirmation.
