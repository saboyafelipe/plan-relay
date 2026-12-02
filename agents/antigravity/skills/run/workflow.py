"""Deterministic autopilot orchestrator for Antigravity run_workflow."""

import datetime
import json
import os
import re
import shlex
import subprocess
from typing import Any, Dict, List, Optional, Set, Tuple

PACKAGE_LANGUAGE = "{{PACKAGE_LANGUAGE}}"
PROJECT_SKILLS_DIR = "{{AGENT_PROJECT_SKILLS_DIR}}"
RAW_TIER_MODELS = {
    "junior": "{{AGENT_TIER_JUNIOR}}",
    "mid": "{{AGENT_TIER_MID}}",
    "senior": "{{AGENT_TIER_SENIOR}}",
}
DEFAULT_TIER_MODELS = {
    "junior": "flash_lite",
    "mid": "flash",
    "senior": "pro",
}

WORKER_RESULT_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "result": {
            "type": "string",
            "enum": ["COMPLETED", "INTERRUPTED", "BLOCKED", "WAITING-ON-OWNER"],
        },
        "task": {"type": "string"},
        "done": {"type": "string"},
        "autopilot_decisions": {
            "type": "array",
            "items": {"type": "string"},
        },
        "surprises": {"type": "string"},
        "commits": {
            "type": "array",
            "items": {"type": "string"},
        },
        "branch": {"type": "string"},
        "subtasks": {
            "type": "array",
            "items": {"type": "string"},
        },
        "cancelled": {
            "type": "array",
            "items": {"type": "string"},
        },
        "waiting_on_owner": {"type": "string"},
        "next_step": {"type": "string"},
        "report": {"type": "string"},
    },
    "required": ["result", "task", "done", "next_step"],
}

JOURNAL_STRINGS = {
    "pt-BR": {
        "title": "Piloto",
        "preflight": "## Preflight",
        "tasks": "## Tasks",
        "parallel": "Paralelo",
        "workspace": "Workspace",
        "decisions_mode": "Decisões",
        "progress_start": "Progresso no início",
        "progress_fmt": "{done} de {total} ({pct} %)",
        "owner_boundary": "Fronteira do dono",
        "resolved_preflight": "Resolvidas no pré-voo",
        "tier": "Nível",
        "done": "Feito",
        "decisions": "Decisões [autopilot]",
        "waiting": "Espera do dono",
        "commits": "Commits",
        "cancelled": "Canceladas",
        "surprises": "Imprevistos",
        "escalation": "Escalada",
        "escalated_from": "escalou de {tier}: {reason}",
        "session_heading": "### {date} — sessão {num} (piloto)",
        "session_started": "Iniciada pelo piloto determinístico (`run_workflow`).",
        "session_next": "Executar {tid} via run_workflow.",
        "resume_text": (
            "Esta é uma retomada: o `## Log` já tem sessões; "
            "continue pelo último `Next step:` dele."
        ),
        "waiting_conflict": "resolver conflito e integrar {ref}",
        "waiting_regression": "investigar regressão após integrar {shas}",
    },
    "en": {
        "title": "Autopilot",
        "preflight": "## Preflight",
        "tasks": "## Tasks",
        "parallel": "Parallel",
        "workspace": "Workspace",
        "decisions_mode": "Decisions",
        "progress_start": "Starting progress",
        "progress_fmt": "{done} of {total} ({pct} %)",
        "owner_boundary": "Owner boundary",
        "resolved_preflight": "Settled in preflight",
        "tier": "Tier",
        "done": "Done",
        "decisions": "Decisions [autopilot]",
        "waiting": "Waiting on owner",
        "commits": "Commits",
        "cancelled": "Cancelled",
        "surprises": "Surprises",
        "escalation": "Escalation",
        "escalated_from": "escalated from {tier}: {reason}",
        "session_heading": "### {date} — session {num} (autopilot)",
        "session_started": "Started by deterministic autopilot (`run_workflow`).",
        "session_next": "Execute {tid} via run_workflow.",
        "resume_text": (
            "This is a resume: the `## Log` already has sessions; "
            "continue from its last `Next step:`."
        ),
        "waiting_conflict": "resolve conflict and integrate {ref}",
        "waiting_regression": "investigate regression after integrating {shas}",
    },
}

HEX_SHA_RE = re.compile(r"\b([0-9a-fA-F]{7,40})\b")


def _resolve_placeholder(value: str, fallback: str) -> str:
    if not value or value.startswith("{{"):
        return fallback
    return value


def _normalize_lang(lang: Optional[str]) -> str:
    raw = (lang or "").strip().lower()
    if raw == "pt-br" or raw == "pt" or raw.startswith("pt-"):
        return "pt-BR"
    if raw:
        return "en"
    pkg_lang = _resolve_placeholder(PACKAGE_LANGUAGE, "pt-BR").lower()
    return "pt-BR" if pkg_lang.startswith("pt") else "en"


def _tier_model(tier: Optional[str]) -> str:
    key = tier if tier in DEFAULT_TIER_MODELS else "senior"
    return _resolve_placeholder(RAW_TIER_MODELS.get(key, ""), DEFAULT_TIER_MODELS[key])


def _run_cmd(argv: List[str], cwd: Optional[str] = None) -> Tuple[int, str, str]:
    proc = subprocess.run(argv, cwd=cwd, capture_output=True, text=True)
    return proc.returncode, proc.stdout, proc.stderr


def _resolve_repo_root() -> str:
    if "WORKSPACES" in globals() and WORKSPACES:
        return os.path.abspath(WORKSPACES[0])
    return os.getcwd()


def _resolve_plugin_root(raw_plugin_root: str) -> str:
    if raw_plugin_root:
        return os.path.abspath(raw_plugin_root)
    if "__file__" in globals() and __file__:
        # <plugin>/skills/run/workflow.py -> <plugin>
        return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    return ""


def _resolve_plan_dir(plan_folder: str, repo_root: str) -> str:
    if not plan_folder:
        raise ValueError("args.plan_folder is required")
    if os.path.isabs(plan_folder):
        return os.path.abspath(plan_folder)
    return os.path.abspath(os.path.join(repo_root, plan_folder))


def _find_summary_script(plugin_root: str, repo_root: str) -> str:
    candidates = []
    if plugin_root:
        candidates.append(os.path.join(plugin_root, "scripts", "summary.sh"))
    candidates.append(os.path.join(repo_root, "core", "scripts", "summary.sh"))
    for path in candidates:
        if os.path.isfile(path):
            return path
    raise FileNotFoundError(f"summary.sh not found in: {', '.join(candidates)}")


def _read_plan_meta(plan_dir: str) -> Dict[str, Any]:
    plan_json_path = os.path.join(plan_dir, "plan.json")
    if not os.path.isfile(plan_json_path):
        raise FileNotFoundError(f"Missing plan.json in {plan_dir}")
    with open(plan_json_path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise ValueError(f"Invalid plan.json object in {plan_dir}")
    return data


def _read_summary(summary_script: str, plan_dir: str) -> Dict[str, Any]:
    rc, out, err = _run_cmd(["sh", summary_script, plan_dir])
    if rc != 0:
        raise RuntimeError(f"summary.sh failed (exit {rc}): {err.strip()}")
    return json.loads(out)


def _read_task_header(task_path: str) -> Dict[str, str]:
    header: Dict[str, str] = {}
    with open(task_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.rstrip("\r\n")
            if line.startswith("# "):
                break
            if ":" not in line:
                continue
            key, val = line.split(":", 1)
            header[key.strip()] = val.strip()
    return header


def _read_last_next_step(task_path: str) -> Optional[str]:
    in_body = False
    last_val: Optional[str] = None
    with open(task_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.rstrip("\r\n")
            if not in_body:
                if line.startswith("# "):
                    in_body = True
                continue
            m = re.match(r"^[ \t]*(?:[-*][ \t]+)?Next step:[ \t]*(.*)$", line)
            if m:
                last_val = m.group(1).strip()
    return last_val


def _has_open_log_next_step(content: str) -> bool:
    lines = content.splitlines()
    in_log = False
    seen_entry = False
    next_val = ""
    for raw in lines:
        line = raw.rstrip("\r")
        if line == "## Log":
            in_log = True
            continue
        if in_log and line.startswith("## "):
            in_log = False
            continue
        if not in_log:
            continue
        if line.startswith("### "):
            seen_entry = True
            next_val = ""
        elif seen_entry:
            m = re.match(r"^[ \t]*(?:[-*][ \t]+)?Next step:[ \t]*(.*)$", line)
            if m:
                val = m.group(1).strip()
                if val and val not in ("...", "…"):
                    next_val = val
    return seen_entry and bool(next_val)


def _count_log_sessions(content: str) -> int:
    in_log = False
    count = 0
    for raw in content.splitlines():
        line = raw.rstrip("\r")
        if line == "## Log":
            in_log = True
            continue
        if in_log and line.startswith("## "):
            in_log = False
            continue
        if in_log and line.startswith("### "):
            count += 1
    return count


def _append_to_log_section(content: str, block: str) -> str:
    eol = "\r\n" if "\r\n" in content.splitlines(True)[0] else "\n"
    lines = [ln.rstrip("\r") for ln in content.splitlines()]
    log_idx = -1
    for idx, line in enumerate(lines):
        if line == "## Log":
            log_idx = idx
            break
    if log_idx == -1:
        while lines and not lines[-1].strip():
            lines.pop()
        lines.extend(["", "## Log", "", block])
        return eol.join(lines) + eol

    end_idx = len(lines)
    for idx in range(log_idx + 1, len(lines)):
        if lines[idx].startswith("# ") or lines[idx].startswith("## "):
            end_idx = idx
            break
    insert_at = log_idx + 1
    while end_idx > insert_at and not lines[end_idx - 1].strip():
        end_idx -= 1
    new_lines = lines[:end_idx]
    if end_idx == log_idx + 1 or block.lstrip().startswith("### "):
        new_lines.append("")
    new_lines.extend(block.splitlines())
    new_lines.extend(lines[end_idx:])
    return eol.join(new_lines) + eol


def _seed_log_entry(task_path: str, lang: str, task_id: str) -> None:
    with open(task_path, "r", encoding="utf-8") as fh:
        content = fh.read()
    if _has_open_log_next_step(content):
        return
    strings = JOURNAL_STRINGS[lang]
    today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    session_num = _count_log_sessions(content) + 1
    heading = strings["session_heading"].format(date=today, num=session_num)
    if lang == "pt-BR":
        block = "\n".join(
            [
                heading,
                f"- Feito: {strings['session_started']}",
                "- Decisões: —",
                "- Imprevistos: —",
                "- Commits: —",
                "- Subtasks criadas: —",
                f"- Next step: {strings['session_next'].format(tid=task_id)}",
            ]
        )
    else:
        block = "\n".join(
            [
                heading,
                f"- Done: {strings['session_started']}",
                "- Decisions: —",
                "- Surprises: —",
                "- Commits: —",
                "- Subtasks created: —",
                f"- Next step: {strings['session_next'].format(tid=task_id)}",
            ]
        )
    updated = _append_to_log_section(content, block)
    with open(task_path, "w", encoding="utf-8") as fh:
        fh.write(updated)


def _append_waiting_on_owner(task_path: str, lang: str, reason: str) -> None:
    with open(task_path, "r", encoding="utf-8") as fh:
        content = fh.read()
    clean_reason = " ".join(reason.split()) or "manual review required"
    waiting_line = f"- Next step: Waiting on owner: {clean_reason}"
    if _count_log_sessions(content) == 0:
        strings = JOURNAL_STRINGS[lang]
        today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
        heading = strings["session_heading"].format(date=today, num=1)
        block = f"{heading}\n{waiting_line}"
    else:
        block = waiting_line
    updated = _append_to_log_section(content, block)
    with open(task_path, "w", encoding="utf-8") as fh:
        fh.write(updated)


def _load_worker_template(plugin_root: str) -> str:
    worker_md = os.path.join(plugin_root, "skills", "run", "WORKER.md") if plugin_root else ""
    if worker_md and os.path.isfile(worker_md):
        raw = open(worker_md, "r", encoding="utf-8").read()
        parts = raw.split("\n---\n", 1)
        if len(parts) == 2:
            return parts[1].strip()
        return raw.strip()
    return (
        "You are an autopilot worker for plan `{{PLAN}}` (folder `{{FOLDER}}`, relative to repo root).\n"
        "Execute task `{{ID}}` (`Status: in-progress`). Do NOT run `task.sh claim` or `release`. {{RESUME}}\n"
        "Read `{{FOLDER}}/README.md` and task `{{ID}}`, follow `{{PLUGIN}}/COMMANDS.md` "
        "(literal single commands only), run `sh {{FOLDER}}/task.sh close {{ID}}` when done, "
        "and never run `task.sh giveup --yes` or `reopen`.\n"
        "Workspace mode: {{WORKSPACE_MODE}}. Decision mode: {{DECISION_MODE}}."
    )


def _build_worker_prompt(
    template: str,
    *,
    plan_name: str,
    folder_for_worker: str,
    plugin_root: str,
    task_id: str,
    task_file_rel: str,
    decision_mode: str,
    workspace_mode: str,
    resume: bool,
    lang: str,
) -> str:
    resume_text = JOURNAL_STRINGS[lang]["resume_text"] if resume else ""
    rendered = template
    replacements = {
        "{{PLAN}}": plan_name,
        "{{FOLDER}}": folder_for_worker,
        "{{PLUGIN}}": plugin_root or folder_for_worker,
        "{{ID}}": task_id,
        "{{DECISION_MODE}}": decision_mode,
        "{{WORKSPACE_MODE}}": workspace_mode,
        "{{RESUME}}": resume_text,
    }
    for key, val in replacements.items():
        rendered = rendered.replace(key, val)

    extra_lines = [
        "",
        "## run_workflow Execution Contract",
        f"- Task file path: `{folder_for_worker}/{task_file_rel}`.",
        "- The orchestrator already claimed the task (`Status: in-progress`) and seeded an initial `## Log` session entry; update it with your work before closing or stopping.",
        "- You MUST return your final structured report using the `finish` tool matching the JSON schema (`result`, `task`, `done`, `autopilot_decisions`, `surprises`, `commits`, `branch`, `subtasks`, `cancelled`, `waiting_on_owner`, `next_step`).",
    ]
    if workspace_mode == "share":
        extra_lines.append(
            "- In `share` mode, commit your deliverables and plan files (without `MAP.md`, `notes/run-*.md`, `git add -A`, or `git push`), include `branch` (`git rev-parse --abbrev-ref HEAD`) and chronological commit hashes in `commits`."
        )
    return rendered + "\n" + "\n".join(extra_lines) + "\n"


def _resolve_journal_path(
    plan_dir: str,
    plan_rel: str,
    summary: Dict[str, Any],
    lang: str,
    parallel_limit: int,
    workspace_mode: str,
    decision_mode: str,
    explicit_journal: Optional[str],
) -> str:
    if explicit_journal:
        path = explicit_journal if os.path.isabs(explicit_journal) else os.path.join(plan_dir, explicit_journal)
    else:
        run_info = summary.get("run") or {}
        if isinstance(run_info, dict) and run_info.get("open") and run_info.get("log"):
            return os.path.join(plan_dir, str(run_info["log"]))
        notes_dir = os.path.join(plan_dir, "notes")
        os.makedirs(notes_dir, exist_ok=True)
        today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
        candidate = os.path.join(notes_dir, f"run-{today}.md")
        suffix = 2
        while os.path.exists(candidate):
            existing = open(candidate, "r", encoding="utf-8").read()
            if "## Closing" not in existing:
                return candidate
            candidate = os.path.join(notes_dir, f"run-{today}-{suffix}.md")
            suffix += 1
        path = candidate

    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        s = JOURNAL_STRINGS[lang]
        prog = summary.get("progress") or {"done": 0, "total": 0, "pct": 0}
        today = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
        prog_str = s["progress_fmt"].format(
            done=prog.get("done", 0),
            total=prog.get("total", 0),
            pct=prog.get("pct", 0),
        )
        owner_tasks = [
            f"{t['id']} — {t.get('title', '')}"
            for t in summary.get("tasks", [])
            if t.get("group") == "owner"
        ]
        owner_block = "\n".join(f"  - {item}" for item in owner_tasks) if owner_tasks else "—"
        if owner_tasks:
            owner_line = f"- {s['owner_boundary']}:\n{owner_block}"
        else:
            owner_line = f"- {s['owner_boundary']}: —"
        header = "\n".join(
            [
                f"# {s['title']} — {plan_rel} — {today}",
                "",
                s["preflight"],
                f"- {s['parallel']}: {parallel_limit} · {s['workspace']}: {workspace_mode} · {s['decisions_mode']}: {decision_mode}",
                f"- {s['progress_start']}: {prog_str}",
                owner_line,
                f"- {s['resolved_preflight']}: —",
                "",
                s["tasks"],
                "",
            ]
        )
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(header)
    return path


def _append_journal_entry(
    journal_path: str,
    lang: str,
    *,
    task_id: str,
    result_code: str,
    tier: str,
    model: str,
    done: str,
    decisions: List[str],
    waiting: str,
    commits: List[str],
    cancelled: List[str],
    surprises: str,
    escalation: str,
) -> None:
    s = JOURNAL_STRINGS[lang]
    hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
    cleaned_decisions = [re.sub(r"^\[autopilot\]\s*", "", d).strip() for d in decisions]
    dec_text = "; ".join(d for d in cleaned_decisions if d) if cleaned_decisions else "—"
    commits_text = ", ".join(commits) if commits else "—"
    canc_text = "; ".join(cancelled) if cancelled else "—"
    entry = "\n".join(
        [
            "",
            f"### {hhmm} {task_id} - {result_code}",
            f"- {s['tier']}: {tier} ({model})",
            f"- {s['done']}: {done or '—'}",
            f"- {s['decisions']}: {dec_text}",
            f"- {s['waiting']}: {waiting or '—'}",
            f"- {s['commits']}: {commits_text}",
            f"- {s['cancelled']}: {canc_text}",
            f"- {s['surprises']}: {surprises or '—'}",
            f"- {s['escalation']}: {escalation or '—'}",
            "",
        ]
    )
    content = open(journal_path, "r", encoding="utf-8").read()
    if s["tasks"] not in content:
        content = content.rstrip("\n") + "\n\n" + s["tasks"]
    else:
        content = content.rstrip("\n")
    with open(journal_path, "w", encoding="utf-8") as fh:
        fh.write(content + entry)


def _check_share_preconditions(
    repo_root: str,
    plan_rel: str,
) -> Tuple[bool, Optional[str], List[str]]:
    rc, out, err = _run_cmd(["git", "-C", repo_root, "rev-parse", "--is-inside-work-tree"])
    if rc != 0 or out.strip() != "true":
        return False, f"share mode requires a git repository ({err.strip() or 'not a git tree'})", []
    rc_ign, _, _ = _run_cmd(["git", "-C", repo_root, "check-ignore", "-q", plan_rel])
    if rc_ign == 0:
        return False, f"share mode requires plan folder outside .gitignore ({plan_rel})", []
    rc_st, out_st, _ = _run_cmd(["git", "-C", repo_root, "status", "--porcelain", "-uall"])
    if rc_st != 0:
        return False, "git status --porcelain failed", []
    dirty: List[str] = []
    notes_prefix = f"{plan_rel.rstrip('/')}/notes/run-"
    for raw_line in out_st.splitlines():
        if not raw_line.strip():
            continue
        path_part = raw_line[3:].strip()
        if " -> " in path_part:
            path_part = path_part.split(" -> ", 1)[1].strip()
        if path_part.startswith(notes_prefix):
            continue
        dirty.append(raw_line.strip())
    if dirty:
        return False, "working tree has uncommitted changes before share run", dirty
    return True, None, []


def _extract_commit_hashes(
    commits_field: Any,
    branch: str,
    repo_root: str,
    base_rev: str,
) -> List[str]:
    candidates: List[str] = []
    if isinstance(commits_field, list):
        items = [str(item) for item in commits_field]
    elif isinstance(commits_field, str) and commits_field.strip() not in ("", "—"):
        items = commits_field.splitlines()
    else:
        items = []

    for item in items:
        cleaned = re.sub(r"branch:[^\s,;]+", " ", item)
        for match in HEX_SHA_RE.findall(cleaned):
            candidates.append(match)

    resolved: List[str] = []
    seen: Set[str] = set()
    for sha in candidates:
        rc, out, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "--verify", f"{sha}^{{commit}}"])
        if rc == 0:
            full_sha = out.strip()
            if full_sha not in seen:
                seen.add(full_sha)
                resolved.append(full_sha)

    if not resolved and branch:
        rc_b, _, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "--verify", f"{branch}^{{commit}}"])
        if rc_b == 0:
            rc_rev, out_rev, _ = _run_cmd(
                ["git", "-C", repo_root, "rev-list", "--reverse", f"{base_rev}..{branch}"]
            )
            if rc_rev == 0:
                for line in out_rev.splitlines():
                    full_sha = line.strip()
                    if full_sha and full_sha not in seen:
                        seen.add(full_sha)
                        resolved.append(full_sha)
    return resolved


def _cherry_pick_commits(
    repo_root: str,
    shas: List[str],
) -> Tuple[bool, List[str], List[str], str]:
    integrated: List[str] = []
    for sha in shas:
        rc, _, err = _run_cmd(["git", "-C", repo_root, "cherry-pick", sha])
        if rc == 0:
            integrated.append(sha)
            continue
        _, conf_out, _ = _run_cmd(["git", "-C", repo_root, "diff", "--name-only", "--diff-filter=U"])
        conflicted = [ln.strip() for ln in conf_out.splitlines() if ln.strip()]
        _run_cmd(["git", "-C", repo_root, "cherry-pick", "--abort"])
        return False, integrated, conflicted, err.strip() or f"cherry-pick failed on {sha}"
    return True, integrated, [], ""


def _cleanup_worktree(repo_root: str, branch: str) -> None:
    if not branch or branch in ("HEAD", "main", "master"):
        return
    rc_wt, out_wt, _ = _run_cmd(["git", "-C", repo_root, "worktree", "list", "--porcelain"])
    if rc_wt == 0:
        cur_wt = ""
        cur_br = ""
        for line in out_wt.splitlines() + [""]:
            if not line.strip():
                if cur_wt and cur_br == f"refs/heads/{branch}" and os.path.abspath(cur_wt) != repo_root:
                    _run_cmd(["git", "-C", repo_root, "worktree", "remove", "--force", cur_wt])
                cur_wt = ""
                cur_br = ""
            elif line.startswith("worktree "):
                cur_wt = line[len("worktree ") :].strip()
            elif line.startswith("branch "):
                cur_br = line[len("branch ") :].strip()
    _run_cmd(["git", "-C", repo_root, "worktree", "prune"])
    _, cur_head, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "--abbrev-ref", "HEAD"])
    if cur_head.strip() != branch:
        del_flag = "-D" if branch.startswith(("workflow-", "wf-")) else "-d"
        _run_cmd(["git", "-C", repo_root, "branch", del_flag, branch])


def _select_wave(
    summary: Dict[str, Any],
    *,
    parallel_limit: int,
    workspace_mode: str,
    decision_mode: str,
    skipped_ids: Set[str],
    pending_escalations: Dict[str, Dict[str, Any]],
) -> List[Tuple[Dict[str, Any], bool]]:
    tasks = summary.get("tasks", [])
    by_id = {t["id"]: t for t in tasks if isinstance(t, dict) and t.get("id")}
    selected: List[Tuple[Dict[str, Any], bool]] = []
    seen_ids: Set[str] = set()
    occupied_repos: Set[str] = set()

    for t in tasks:
        if t.get("group") == "in-progress":
            for repo in t.get("repos") or []:
                occupied_repos.add(repo)

    # First prioritize tasks scheduled for single escalation to model="pro".
    for tid in list(pending_escalations.keys()):
        if len(selected) >= parallel_limit:
            break
        task = by_id.get(tid) or pending_escalations[tid]["task"]
        if task.get("status") != "in-progress":
            pending_escalations.pop(tid, None)
            continue
        selected.append((task, True))
        seen_ids.add(tid)
        for repo in task.get("repos") or []:
            occupied_repos.add(repo)

    if len(selected) >= parallel_limit:
        return selected

    if workspace_mode == "inherit":
        for tid in summary.get("parallel", []):
            if len(selected) >= parallel_limit:
                break
            if tid in skipped_ids or tid in seen_ids:
                continue
            task = by_id.get(tid)
            if not task or task.get("group") != "available":
                continue
            repos = set(task.get("repos") or [])
            if repos & occupied_repos:
                continue
            selected.append((task, False))
            seen_ids.add(tid)
            occupied_repos.update(repos)

        if decision_mode == "decide" and len(selected) < parallel_limit:
            for task in tasks:
                if len(selected) >= parallel_limit:
                    break
                tid = task.get("id", "")
                if (
                    tid in skipped_ids
                    or tid in seen_ids
                    or task.get("group") != "owner"
                    or task.get("type") != "decision"
                ):
                    continue
                repos = set(task.get("repos") or [])
                if repos & occupied_repos:
                    continue
                selected.append((task, False))
                seen_ids.add(tid)
                occupied_repos.update(repos)
    else:
        eligible: List[Tuple[int, int, Dict[str, Any]]] = []
        for idx, task in enumerate(tasks):
            tid = task.get("id", "")
            if tid in skipped_ids or tid in seen_ids:
                continue
            grp = task.get("group")
            if grp == "available" or (
                decision_mode == "decide" and grp == "owner" and task.get("type") == "decision"
            ):
                eligible.append((-int(task.get("unblocks", 0)), idx, task))
        eligible.sort(key=lambda item: (item[0], item[1]))
        for _, _, task in eligible:
            if len(selected) >= parallel_limit:
                break
            selected.append((task, False))
            seen_ids.add(task["id"])

    return selected


def _run_smoke_command(smoke_command: Any, repo_root: str) -> Tuple[bool, str]:
    if not smoke_command:
        return True, ""
    if isinstance(smoke_command, list):
        argv = [str(x) for x in smoke_command if str(x)]
    elif isinstance(smoke_command, str):
        argv = shlex.split(smoke_command)
    else:
        return True, ""
    if not argv:
        return True, ""
    rc, out, err = _run_cmd(argv, cwd=repo_root)
    if rc == 0:
        return True, ""
    snippet = (err or out).strip().splitlines()[-10:]
    return False, "\n".join(snippet)


async def main() -> Dict[str, Any]:
    """Run the deterministic wave loop until completion or owner boundary."""
    wf_args = args if "args" in globals() and isinstance(args, dict) else {}
    repo_root = _resolve_repo_root()
    plugin_root = _resolve_plugin_root(str(wf_args.get("plugin_root", "")).strip())
    plan_folder_arg = str(wf_args.get("plan_folder", "")).strip()
    plan_dir = _resolve_plan_dir(plan_folder_arg, repo_root)
    plan_rel = (
        os.path.relpath(plan_dir, repo_root).replace(os.sep, "/")
        if os.path.commonpath([repo_root, plan_dir]) == repo_root
        else plan_dir
    )

    parallel_limit = max(1, int(wf_args.get("parallel_limit", 2)))
    workspace_mode = str(wf_args.get("workspace_mode", "inherit")).strip() or "inherit"
    if workspace_mode not in ("inherit", "share"):
        raise ValueError(f"Unsupported workspace_mode: {workspace_mode}")
    decision_mode = str(wf_args.get("decision_mode", "prepare")).strip() or "prepare"
    if decision_mode not in ("prepare", "decide"):
        raise ValueError(f"Unsupported decision_mode: {decision_mode}")
    max_waves = max(1, int(wf_args.get("max_waves", 50)))
    max_empty_waves = max(1, int(wf_args.get("max_empty_waves", 1)))
    smoke_command = wf_args.get("smoke_command")
    explicit_journal = wf_args.get("journal_path")

    plan_meta = _read_plan_meta(plan_dir)
    plan_name = str(plan_meta.get("name") or os.path.basename(plan_dir))
    lang = _normalize_lang(plan_meta.get("language"))
    summary_script = _find_summary_script(plugin_root, repo_root)
    task_sh = os.path.join(plan_dir, "task.sh")
    map_sh = os.path.join(plan_dir, "map.sh")
    worker_template = _load_worker_template(plugin_root)

    summary = _read_summary(summary_script, plan_dir)
    if workspace_mode == "share":
        ok_git, err_msg, dirty_files = _check_share_preconditions(repo_root, plan_rel)
        if not ok_git:
            log(f"Share preconditions failed: {err_msg}")
            return {
                "status": "blocked_dirty_tree" if dirty_files else "blocked_git_precondition",
                "reason": err_msg,
                "dirty_files": dirty_files,
                "journal": None,
                "progress": summary.get("progress"),
            }

    journal_path = _resolve_journal_path(
        plan_dir,
        plan_rel,
        summary,
        lang,
        parallel_limit,
        workspace_mode,
        decision_mode,
        str(explicit_journal) if explicit_journal else None,
    )

    skipped_ids: Set[str] = set()
    escalated_ids: Set[str] = set()
    pending_escalations: Dict[str, Dict[str, Any]] = {}
    launched_records: List[Dict[str, Any]] = []
    integrated_commits: List[str] = []
    conflicts: List[Dict[str, Any]] = []
    waiting_on_owner: List[Dict[str, str]] = []
    regressions: List[Dict[str, Any]] = []
    empty_waves = 0
    stop_status = "completed_reachable"

    for wave_idx in range(1, max_waves + 1):
        summary = _read_summary(summary_script, plan_dir)
        wave_items = _select_wave(
            summary,
            parallel_limit=parallel_limit,
            workspace_mode=workspace_mode,
            decision_mode=decision_mode,
            skipped_ids=skipped_ids,
            pending_escalations=pending_escalations,
        )
        if not wave_items:
            empty_waves += 1
            if empty_waves >= max_empty_waves:
                break
            continue
        empty_waves = 0

        phase(f"Wave {wave_idx}: {', '.join(t['id'] for t, _ in wave_items)}")
        claimed_wave: List[Tuple[Dict[str, Any], bool, str, str, str]] = []

        for task, is_resume in wave_items:
            tid = task["id"]
            task_rel = task["file"]
            task_abs = os.path.join(plan_dir, task_rel)
            orig_tier = task.get("tier") or "senior"
            esc_info = pending_escalations.pop(tid, None) if is_resume else None

            if is_resume:
                model = _tier_model("senior")
                escalated_ids.add(tid)
                if workspace_mode == "share":
                    rc_st, out_st, _ = _run_cmd(["git", "-C", repo_root, "status", "--porcelain", "--", os.path.join(plan_rel, task_rel)])
                    if rc_st == 0 and out_st.strip():
                        _run_cmd(["git", "-C", repo_root, "add", "--", os.path.join(plan_rel, task_rel)])
                        _run_cmd(["git", "-C", repo_root, "commit", "-m", f"{plan_name}: update next step {tid}"])
            else:
                rc_claim, _, err_claim = _run_cmd(["sh", task_sh, "claim", tid])
                if rc_claim != 0:
                    log(f"claim refused for {tid}: {err_claim.strip()}")
                    skipped_ids.add(tid)
                    continue
                _seed_log_entry(task_abs, lang, tid)
                if workspace_mode == "share":
                    ok_c, err_c = True, ""
                    rc_add, _, err_add = _run_cmd(["git", "-C", repo_root, "add", "--", os.path.join(plan_rel, task_rel)])
                    if rc_add != 0:
                        ok_c, err_c = False, err_add.strip()
                    else:
                        rc_cm, _, err_cm = _run_cmd(["git", "-C", repo_root, "commit", "-m", f"{plan_name}: claim {tid}"])
                        if rc_cm != 0:
                            ok_c, err_c = False, err_cm.strip()
                    if not ok_c:
                        log(f"git commit claim failed for {tid}: {err_c}")
                        _run_cmd(["sh", task_sh, "release", tid])
                        stop_status = "blocked_git_commit"
                        waiting_on_owner.append({"id": tid, "action": f"commit claim failure: {err_c}"})
                        break
                model = _tier_model(orig_tier)

            escalation_note = esc_info["reason"] if esc_info else ""
            claimed_wave.append((task, is_resume, model, escalation_note, orig_tier))

        if stop_status == "blocked_git_commit" or not claimed_wave:
            break

        base_rev = ""
        if workspace_mode == "share":
            _, rev_out, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "HEAD"])
            base_rev = rev_out.strip()

        async def run_task_item(entry: Tuple[Dict[str, Any], bool, str, str, str]) -> Dict[str, Any]:
            task_obj, is_resume_flag, model_name, esc_reason, orig_tier_val = entry
            tid_val = task_obj["id"]
            prompt = _build_worker_prompt(
                worker_template,
                plan_name=plan_name,
                folder_for_worker=plan_dir if os.path.isabs(plan_folder_arg) else plan_rel,
                plugin_root=plugin_root,
                task_id=tid_val,
                task_file_rel=task_obj["file"],
                decision_mode=decision_mode,
                workspace_mode=workspace_mode,
                resume=is_resume_flag,
                lang=lang,
            )
            try:
                payload = await agent(
                    prompt=prompt,
                    schema=WORKER_RESULT_SCHEMA,
                    role=f"{tid_val} Worker",
                    type_name="self",
                    workspace=workspace_mode,
                    model=model_name,
                )
                return {
                    "task": task_obj,
                    "is_resume": is_resume_flag,
                    "model": model_name,
                    "orig_tier": orig_tier_val,
                    "esc_reason": esc_reason,
                    "ok": True,
                    "payload": payload if isinstance(payload, dict) else {},
                    "error": "",
                }
            except Exception as exc:
                return {
                    "task": task_obj,
                    "is_resume": is_resume_flag,
                    "model": model_name,
                    "orig_tier": orig_tier_val,
                    "esc_reason": esc_reason,
                    "ok": False,
                    "payload": {},
                    "error": f"{type(exc).__name__}: {exc}",
                }

        wave_outcomes = await parallel(claimed_wave, run_task_item)
        integrated_in_wave: List[Tuple[str, List[str]]] = []

        for outcome in wave_outcomes:
            task_obj = outcome["task"]
            tid = task_obj["id"]
            task_abs = os.path.join(plan_dir, task_obj["file"])
            model_used = outcome["model"]
            orig_tier = outcome["orig_tier"]
            esc_reason_used = outcome["esc_reason"]
            escalation_log = (
                JOURNAL_STRINGS[lang]["escalated_from"].format(tier=orig_tier, reason=esc_reason_used)
                if outcome["is_resume"] and esc_reason_used
                else "—"
            )

            if not outcome["ok"]:
                err_txt = outcome["error"]
                if tid not in escalated_ids and orig_tier != "senior":
                    pending_escalations[tid] = {"task": task_obj, "reason": err_txt}
                    _append_journal_entry(
                        journal_path,
                        lang,
                        task_id=tid,
                        result_code="INTERRUPTED",
                        tier=orig_tier,
                        model=model_used,
                        done="—",
                        decisions=[],
                        waiting="—",
                        commits=[],
                        cancelled=[],
                        surprises=err_txt,
                        escalation=escalation_log,
                    )
                else:
                    skipped_ids.add(tid)
                    action = f"investigate workflow error on {tid}: {err_txt}"
                    _append_waiting_on_owner(task_abs, lang, action)
                    waiting_on_owner.append({"id": tid, "action": action})
                    _append_journal_entry(
                        journal_path,
                        lang,
                        task_id=tid,
                        result_code="BLOCKED",
                        tier=orig_tier,
                        model=model_used,
                        done="—",
                        decisions=[],
                        waiting=action,
                        commits=[],
                        cancelled=[],
                        surprises=err_txt,
                        escalation=escalation_log,
                    )
                launched_records.append({"id": tid, "result": "ERROR", "model": model_used, "error": err_txt})
                continue

            payload = outcome["payload"]
            res_code = str(payload.get("result") or "INTERRUPTED").strip()
            done_txt = str(payload.get("done") or "—").strip()
            decisions_list = [str(x) for x in (payload.get("autopilot_decisions") or []) if str(x).strip()]
            surprises_txt = str(payload.get("surprises") or "—").strip()
            cancelled_list = [str(x) for x in (payload.get("cancelled") or []) if str(x).strip() and str(x).strip() != "—"]
            waiting_txt = str(payload.get("waiting_on_owner") or "").strip()
            if waiting_txt == "—":
                waiting_txt = ""
            branch_name = str(payload.get("branch") or "").strip()
            commit_shas: List[str] = []

            if workspace_mode == "share":
                commit_shas = _extract_commit_hashes(payload.get("commits"), branch_name, repo_root, base_rev)
                if res_code == "COMPLETED" and not commit_shas:
                    res_code = "INTERRUPTED"
                    surprises_txt = (
                        f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                    ) + "COMPLETED in share mode without commits"
                elif commit_shas:
                    ok_cp, done_shas, conflicted_files, cp_err = _cherry_pick_commits(repo_root, commit_shas)
                    integrated_commits.extend(done_shas)
                    if done_shas:
                        integrated_in_wave.append((tid, done_shas))
                    if not ok_cp:
                        skipped_ids.add(tid)
                        pending_ref = branch_name or ", ".join(commit_shas)
                        action = JOURNAL_STRINGS[lang]["waiting_conflict"].format(ref=pending_ref)
                        _append_waiting_on_owner(task_abs, lang, action)
                        conflicts.append(
                            {
                                "id": tid,
                                "branch": branch_name,
                                "commits": commit_shas,
                                "conflicted_files": conflicted_files,
                                "error": cp_err,
                            }
                        )
                        waiting_on_owner.append({"id": tid, "action": action})
                        _append_journal_entry(
                            journal_path,
                            lang,
                            task_id=tid,
                            result_code="BLOCKED",
                            tier=orig_tier,
                            model=model_used,
                            done=done_txt,
                            decisions=decisions_list,
                            waiting=action,
                            commits=done_shas,
                            cancelled=cancelled_list,
                            surprises=f"merge conflict in {conflicted_files or cp_err} (pending: {pending_ref})",
                            escalation=escalation_log,
                        )
                        launched_records.append({"id": tid, "result": "CONFLICT", "model": model_used})
                        continue
                    _cleanup_worktree(repo_root, branch_name)

            hdr = _read_task_header(task_abs)
            actual_status = hdr.get("Status", "")
            if res_code == "COMPLETED" and actual_status != "done":
                res_code = "INTERRUPTED"
                surprises_txt = (
                    f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                ) + f"worker returned COMPLETED but Status is {actual_status or 'unknown'}"

            if res_code == "COMPLETED":
                skipped_ids.add(tid)
            elif res_code in ("WAITING-ON-OWNER", "BLOCKED") and (waiting_txt or tid in escalated_ids or orig_tier == "senior"):
                skipped_ids.add(tid)
                action = waiting_txt or str(payload.get("next_step") or "").strip() or f"review blocked task {tid}"
                if action.lower().startswith("waiting on owner:"):
                    action = action.split(":", 1)[1].strip()
                last_ns = _read_last_next_step(task_abs) or ""
                if not last_ns.lower().startswith("waiting on owner:"):
                    _append_waiting_on_owner(task_abs, lang, action)
                waiting_on_owner.append({"id": tid, "action": action})
            else:
                # INTERRUPTED or non-owner BLOCKED below senior -> escalate once to model="pro"
                if tid not in escalated_ids and orig_tier != "senior":
                    pending_escalations[tid] = {"task": task_obj, "reason": f"{res_code}: {surprises_txt}"}
                else:
                    skipped_ids.add(tid)
                    action = f"resume or inspect interrupted task {tid}"
                    _append_waiting_on_owner(task_abs, lang, action)
                    waiting_on_owner.append({"id": tid, "action": action})

            _append_journal_entry(
                journal_path,
                lang,
                task_id=tid,
                result_code=res_code,
                tier=orig_tier,
                model=model_used,
                done=done_txt,
                decisions=decisions_list,
                waiting=waiting_txt or ("—" if res_code == "COMPLETED" else str(payload.get("next_step") or "—")),
                commits=commit_shas,
                cancelled=cancelled_list,
                surprises=surprises_txt,
                escalation=escalation_log,
            )
            launched_records.append(
                {
                    "id": tid,
                    "result": res_code,
                    "model": model_used,
                    "commits": commit_shas,
                    "branch": branch_name,
                }
            )

        _run_cmd(["sh", map_sh])

        if workspace_mode == "share" and len(integrated_in_wave) >= 2 and smoke_command:
            ok_smoke, smoke_err = _run_smoke_command(smoke_command, repo_root)
            if not ok_smoke:
                all_shas = [sha for _, shas in integrated_in_wave for sha in shas]
                reg_action = JOURNAL_STRINGS[lang]["waiting_regression"].format(shas=", ".join(all_shas))
                file_by_id = {t["id"]: t["file"] for t, *_ in claimed_wave}
                for tid_reg, _ in integrated_in_wave:
                    rel_reg = file_by_id.get(tid_reg)
                    if rel_reg:
                        _append_waiting_on_owner(os.path.join(plan_dir, rel_reg), lang, reg_action)
                regressions.append({"tasks": [t for t, _ in integrated_in_wave], "commits": all_shas, "error": smoke_err})
                waiting_on_owner.append({"id": ",".join(t for t, _ in integrated_in_wave), "action": reg_action})
                stop_status = "stopped_smoke_regression"
                break

    final_summary = _read_summary(summary_script, plan_dir)
    owner_free = [
        {"id": t["id"], "type": t.get("type"), "title": t.get("title")}
        for t in final_summary.get("tasks", [])
        if t.get("group") == "owner"
    ]
    return {
        "status": stop_status,
        "plan": plan_name,
        "workspace_mode": workspace_mode,
        "decision_mode": decision_mode,
        "journal": os.path.relpath(journal_path, plan_dir),
        "progress": final_summary.get("progress"),
        "launched": launched_records,
        "integrated_commits": integrated_commits,
        "conflicts": conflicts,
        "regressions": regressions,
        "waiting_on_owner": waiting_on_owner,
        "owner_boundary": owner_free,
    }


async def _entrypoint() -> None:
    result = await main()
    log(
        f"Finished {result['plan']} ({result['status']}): "
        f"{result['progress'].get('done', 0)}/{result['progress'].get('total', 0)} done"
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))


await _entrypoint()
