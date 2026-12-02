---
name: idea
description: Creates an idea, a plan not yet mapped, in agent_plans/_ideas/<slug>.md, from the conversation or from a cited document, with the questions left open. Use when asked to note, save or create an idea.
---

# Idea

An idea is what comes before a plan: what is wanted, what has already been decided and what still needs an answer. This skill saves one in `agent_plans/_ideas/<slug>.md`, in the shape of the template `<plugin>/template/en/idea.md`, so that it can be refined and mapped later without this conversation.

The argument, if any, is the subject or the path of a document. Without an argument, the idea is the one in this conversation.

## Commands

Before the first command, read `<plugin>/COMMANDS.md` with `read_file` and follow it in every `run_command` call. `<plugin>` is the absolute path on the line that starts with `plan-relay plugin root:` in the session context. Without that line, stop and tell the user that the plan-relay plugin is not loaded in this session.

## 1. Gather

- **The source.** With a cited document, read it with `read_file`; otherwise, the conversation. Do not invent: what was not said does not go in as decided.
- **The title:** one line saying what is wanted.
- **The text:** what is wanted and why, the problem, what already exists. Short and concrete.
- **Decisions:** what the source already settled, one item per decision, with the why and who decided when known.
- **Open questions:** what the source left unanswered and needs an answer before becoming a plan. One question per item, answerable without rereading the conversation.

**The language** of the idea is the conversation's. The header keys and the `<!-- open-questions -->` marker stay as they are, in any language.

## 2. Choose the slug

Lowercase ASCII with hyphens, short, taken from the title (`export-csv`). No accents, spaces or other symbols; it does not start with `_` or `.`. Whether `agent_plans/_ideas/<slug>.md` already exists is told by the `copy.sh` of step 3 (exits 1 without copying). If it exists, do not overwrite: ask the user whether the conversation is about that idea or which other slug to use.

## 3. Write

1. Copy the template in the idea's language: `sh <plugin>/template/copy.sh --lang <language> idea.md agent_plans/_ideas/<slug>.md`, with `pt-BR` for a conversation in Portuguese and `en` for one in English. Exits 1 without copying when the destination exists: go back to step 2.
2. The time: `date -u +%Y-%m-%dT%H:%MZ`, alone in a `run_command` call, and the output goes into `Created:`.
3. Fill in with `edit_file`: the title on the `# ` line, the text in place of the first paragraph, the decisions in the decisions section, the questions in the section marked by `<!-- open-questions -->`, one `- ` item per question. Do not write `Open questions:` by hand.
4. Count: `sh <plugin>/scripts/idea.sh sync agent_plans/_ideas/<slug>.md`. It writes in the header the number of items in the marked section.

`Status:` stays `open`. This skill makes no commit: `agent_plans/` may be outside git, and the user decides.

## 4. Tell the user

In a few lines: the file path, how many questions were left open (the output of `sh <plugin>/scripts/idea.sh count agent_plans/_ideas/<slug>.md`) and what comes next: refine the idea with `{{AGENT_PLUGIN_SKILL_PREFIX}}refine agent_plans/_ideas/<slug>.md` and, when none is left, map it with `{{AGENT_PLUGIN_SKILL_PREFIX}}map agent_plans/_ideas/<slug>.md`. To continue in another session, `{{AGENT_PLUGIN_SKILL_PREFIX}}handoff`.

**Ready when** `agent_plans/_ideas/<slug>.md` exists with a title, `Created:` filled in, `Status: open` and `Open questions:` equal to the count from `idea.sh count`.
