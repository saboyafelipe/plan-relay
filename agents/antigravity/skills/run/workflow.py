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
        "contract_break": {"type": "string"},
        "outside_owns": {
            "type": "array",
            "items": {"type": "string"},
        },
        "waiting_on_owner": {"type": "string"},
        "next_step": {"type": "string"},
        "report": {"type": "string"},
    },
    "required": ["result", "task", "done", "next_step"],
}

_EMPTY_REPORT_VALUES = ("", "—", "-", "--", "none")


def _read_contract_fields(payload: Dict[str, Any]) -> Tuple[Optional[Dict[str, Any]], List[str]]:
    """The contract break and the requests outside Owns of a worker report.

    contract_break is "<fix ID> — affects: <IDs>" (or "—"): it comes back as {"fix", "affects"},
    or None. outside_owns is one "<path> — <what needs to change>" per item (or "—"): it comes
    back as the list of the non-empty items. Reading only: what the run does with them is
    elsewhere. Scanned with string operations, without regex.
    """
    raw_break = str(payload.get("contract_break") or "").strip()
    contract_break: Optional[Dict[str, Any]] = None
    if raw_break.lower() not in _EMPTY_REPORT_VALUES:
        at = raw_break.lower().find("affects:")
        head = raw_break if at < 0 else raw_break[:at]
        tail = "" if at < 0 else raw_break[at + len("affects:"):]
        words = head.split()
        fix = words[0] if words else ""
        affects = [x.strip() for x in tail.split(",") if x.strip()]
        if fix and fix not in ("—", "-"):
            contract_break = {"fix": fix, "affects": affects}
    raw_outside = payload.get("outside_owns")
    if isinstance(raw_outside, str):
        raw_outside = raw_outside.split("\n")
    outside: List[str] = []
    for item in raw_outside if isinstance(raw_outside, list) else []:
        text = str(item).strip()
        if text.startswith("- "):
            text = text[2:].strip()
        if text.lower() not in _EMPTY_REPORT_VALUES:
            outside.append(text)
    return contract_break, outside

REVIEWER_RESULT_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "properties": {
        "approved": {"type": "boolean"},
        "summary": {"type": "string"},
        "issues": {
            "type": "array",
            "items": {"type": "string"},
        },
        "fix_instructions": {"type": "string"},
    },
    "required": ["approved", "summary"],
}

JOURNAL_STRINGS = {
    "pt-BR": {
        "title": "Piloto",
        "preflight": "## Preflight",
        "tasks": "## Tasks",
        "parallel": "Paralelo",
        "workspace": "Workspace",
        "decisions_mode": "Decisões",
        "review_mode": "Revisão",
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
        "review": "Revisão",
        "visual": "Verificação visual",
        "escalated_from": "escalou de {tier}: {reason}",
        "session_heading": "### {date} — sessão {num} (piloto)",
        "session_started": "Iniciada pelo piloto determinístico (`run_workflow`).",
        "session_next": "Executar {tid} via run_workflow.",
        "resume_text": (
            "Esta é uma retomada: o `## Log` já tem sessões; "
            "continue pelo último `Next step:` dele."
        ),
        "pause_contract": "O contrato mudou no commit {hash} (fix {fix}): releia {files} antes de seguir o `Next step:`.",
        "pause_outside": "A mudança pedida fora do seu `Owns:` entrou no commit {hash} ({fix}): releia {files} antes de seguir o `Next step:`.",
        "pause_heading": "#### {hhmm} Pausa ({fix})",
        "pause_end_heading": "#### {hhmm} Fim da pausa ({fix})",
        "paused": "Pausadas",
        "reverify": "Reverificar",
        "outside_heading": "#### {hhmm} Pedidos fora do Owns ({tid})",
        "waiting_conflict": "resolver conflito e integrar {ref}",
        "waiting_regression": "investigar regressão após integrar {shas}",
        "waiting_review": "revisar pendências apontadas pelo revisor em {tid}: {issues}",
        "waiting_phase_review": "revisar pendências da fase {phase}: {issues}",
        "review_approved": "aprovado ({summary})",
        "review_approved_after_fix": "aprovado após {rounds} rodada(s) de correção ({summary})",
        "review_rejected": "rejeitado após {rounds} rodada(s): {summary}",
        "review_error": "erro do revisor: {error}",
        "phase_review_heading": "#### {hhmm} Revisão de fase ({phase})",
        "smoke_note_heading": "#### {hhmm} Regressão nos testes de fumaça",
        "failure_heading": "## Contexto cirúrgico de falhas anteriores",
    },
    "en": {
        "title": "Autopilot",
        "preflight": "## Preflight",
        "tasks": "## Tasks",
        "parallel": "Parallel",
        "workspace": "Workspace",
        "decisions_mode": "Decisions",
        "review_mode": "Review",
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
        "review": "Review",
        "visual": "Visual verification",
        "escalated_from": "escalated from {tier}: {reason}",
        "session_heading": "### {date} — session {num} (autopilot)",
        "session_started": "Started by deterministic autopilot (`run_workflow`).",
        "session_next": "Execute {tid} via run_workflow.",
        "resume_text": (
            "This is a resume: the `## Log` already has sessions; "
            "continue from its last `Next step:`."
        ),
        "pause_contract": "The contract changed in commit {hash} (fix {fix}): reread {files} before following the `Next step:`.",
        "pause_outside": "The change asked outside your `Owns:` landed in commit {hash} ({fix}): reread {files} before following the `Next step:`.",
        "pause_heading": "#### {hhmm} Pause ({fix})",
        "pause_end_heading": "#### {hhmm} Pause ended ({fix})",
        "paused": "Paused",
        "reverify": "Reverify",
        "outside_heading": "#### {hhmm} Requests outside Owns ({tid})",
        "waiting_conflict": "resolve conflict and integrate {ref}",
        "waiting_regression": "investigate regression after integrating {shas}",
        "waiting_review": "resolve reviewer findings on {tid}: {issues}",
        "waiting_phase_review": "resolve phase {phase} review findings: {issues}",
        "review_approved": "approved ({summary})",
        "review_approved_after_fix": "approved after {rounds} fix round(s) ({summary})",
        "review_rejected": "rejected after {rounds} round(s): {summary}",
        "review_error": "reviewer error: {error}",
        "phase_review_heading": "#### {hhmm} Phase review ({phase})",
        "smoke_note_heading": "#### {hhmm} Smoke test regression",
        "failure_heading": "## Surgical failure context",
    },
}

HEX_SHA_RE = re.compile(r"\b([0-9a-fA-F]{7,40})\b")
NON_ZERO_EXIT_RE = re.compile(r"Command exited with code ([1-9]\d*)")
VISUAL_URL_RE = re.compile(r"https?://[^\s`\"'<>)\]]+", re.IGNORECASE)
VISUAL_LOCAL_HOST_RE = re.compile(
    r"^https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::\d+)?(?:/|\?|#|$)",
    re.IGNORECASE,
)
VISUAL_MARKER_RE = re.compile(r"(?:\[browser\]|\bbrowser\s*:)", re.IGNORECASE)
VISUAL_HINT_RE = re.compile(r"\b(?:browser|navegador|visual|screenshot|captura)\b", re.IGNORECASE)
SCREENSHOT_PATH_RE = re.compile(r"[^\s`\"'<>()\[\]]+\.(?:png|jpe?g|webp)", re.IGNORECASE)
REVIEW_MODE_ALIASES = {
    "off": "off",
    "none": "off",
    "disabled": "off",
    "phase": "phase",
    "por fase": "phase",
    "por_fase": "phase",
    "per-phase": "phase",
    "per phase": "phase",
    "task": "task",
    "por task": "task",
    "por_task": "task",
    "per-task": "task",
    "per task": "task",
}


def _resolve_placeholder(value: str, fallback: str) -> str:
    if not value or value.startswith("{{"):
        return fallback
    return value


def _normalize_locale_candidate(value: Optional[str]) -> Optional[str]:
    raw = (value or "").strip().lower()
    if not raw or raw in {"c", "posix"} or raw.startswith("c."):
        return None
    if raw == "pt" or raw.startswith("pt-") or raw.startswith("pt_"):
        return "pt-BR"
    return "en"


def _normalize_lang(lang: Optional[str], env: Optional[Dict[str, str]] = None) -> str:
    raw = (lang or "").strip().lower()
    if raw:
        if raw == "pt" or raw.startswith("pt-") or raw.startswith("pt_"):
            return "pt-BR"
        return "en"
    pkg_lang = _resolve_placeholder(PACKAGE_LANGUAGE, "pt-BR").strip().lower()
    if pkg_lang == "auto":
        source_env = os.environ if env is None else env
        for key in ("PLAN_RELAY_LANG", "LC_ALL", "LC_MESSAGES", "LANG"):
            detected = _normalize_locale_candidate(source_env.get(key))
            if detected is not None:
                return detected
        return "en"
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


def _resolve_review_mode(raw_mode: Any, profile: Any) -> str:
    """Resolve review_mode ('off' | 'phase' | 'task') with profile-based default."""
    raw = str(raw_mode or "").strip().lower()
    if not raw:
        prof = str(profile or "full").strip().lower()
        return "off" if prof == "lean" else "phase"
    normalized = REVIEW_MODE_ALIASES.get(raw)
    if normalized:
        return normalized
    raise ValueError(f"Unsupported review_mode: {raw_mode}")


def _resolve_max_review_rounds(raw_rounds: Any) -> int:
    """Resolve bounded Fix rounds per review (default 1, capped at 2)."""
    if raw_rounds is None or str(raw_rounds).strip() == "":
        return 1
    try:
        val = int(raw_rounds)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid max_review_rounds: {raw_rounds}") from exc
    return max(0, min(2, val))


def _parse_workflow_args(
    wf_args: Dict[str, Any],
    plan_meta: Dict[str, Any],
    summary: Dict[str, Any],
) -> Dict[str, Any]:
    """Parse and validate pure workflow arguments without runtime dependencies."""
    parallel_limit = max(1, int(wf_args.get("parallel_limit", 2)))
    workspace_mode = str(wf_args.get("workspace_mode", "inherit")).strip() or "inherit"
    if workspace_mode not in ("inherit", "share"):
        raise ValueError(f"Unsupported workspace_mode: {workspace_mode}")
    decision_mode = str(wf_args.get("decision_mode", "prepare")).strip() or "prepare"
    if decision_mode not in ("prepare", "decide"):
        raise ValueError(f"Unsupported decision_mode: {decision_mode}")
    profile = str(summary.get("profile") or plan_meta.get("profile") or "full").strip().lower() or "full"
    review_mode = _resolve_review_mode(wf_args.get("review_mode"), profile)
    max_review_rounds = _resolve_max_review_rounds(wf_args.get("max_review_rounds"))
    max_waves = max(1, int(wf_args.get("max_waves", 50)))
    max_empty_waves = max(1, int(wf_args.get("max_empty_waves", 1)))
    explicit_journal = wf_args.get("journal_path")
    transcript_path = str(wf_args.get("transcript_path") or "").strip()
    return {
        "parallel_limit": parallel_limit,
        "workspace_mode": workspace_mode,
        "decision_mode": decision_mode,
        "profile": profile,
        "review_mode": review_mode,
        "max_review_rounds": max_review_rounds,
        "max_waves": max_waves,
        "max_empty_waves": max_empty_waves,
        "smoke_command": wf_args.get("smoke_command"),
        "explicit_journal": str(explicit_journal) if explicit_journal else None,
        "transcript_path": transcript_path,
    }


def _read_task_header_from_text(text: str) -> Dict[str, str]:
    header: Dict[str, str] = {}
    for raw_line in text.splitlines():
        line = raw_line.rstrip("\r\n")
        if line.startswith("# "):
            break
        if ":" not in line:
            continue
        key, val = line.split(":", 1)
        header[key.strip()] = val.strip()
    return header


def _read_task_header(task_path: str) -> Dict[str, str]:
    with open(task_path, "r", encoding="utf-8") as fh:
        return _read_task_header_from_text(fh.read())


def _read_task_text_at_rev(repo_root: str, rev: str, rel_path: str) -> str:
    if not repo_root or not rev or not rel_path:
        return ""
    git_rel = rel_path.replace(os.sep, "/")
    rc, out, _ = _run_cmd(["git", "-C", repo_root, "show", f"{rev}:{git_rel}"])
    return out if rc == 0 else ""


def _extract_done_when_section(task_text: str, max_lines: int = 25) -> str:
    lines: List[str] = []
    in_section = False
    for raw in task_text.splitlines():
        line = raw.rstrip("\r")
        if line.strip() == "## Done when":
            in_section = True
            continue
        if in_section and line.startswith("## "):
            break
        if in_section and line.strip():
            lines.append(line)
            if len(lines) >= max_lines:
                break
    return "\n".join(lines)


def _extract_visual_verification_items(done_when_text: str) -> List[Dict[str, str]]:
    """Detect optional browser visual verification items from a task's ## Done when section."""
    items: List[Dict[str, str]] = []
    for raw in done_when_text.splitlines():
        line = raw.strip()
        if not line:
            continue
        m_chk = re.match(r"^(?:[-*]\s+\[[ xX]\]|[-*])\s+(.*)$", line)
        body = m_chk.group(1).strip() if m_chk else line
        if not body:
            continue
        url_match = VISUAL_URL_RE.search(body)
        url = url_match.group(0).rstrip(".,;:") if url_match else ""
        has_marker = bool(VISUAL_MARKER_RE.search(body))
        has_local_url = bool(url and VISUAL_LOCAL_HOST_RE.match(url))
        has_hinted_url = bool(url and VISUAL_HINT_RE.search(body))
        if has_marker or has_local_url or has_hinted_url:
            items.append({"item": body, "url": url})
    return items


def _extract_log_section(task_text: str) -> str:
    lines: List[str] = []
    in_section = False
    for raw in task_text.splitlines():
        line = raw.rstrip("\r")
        if line.strip() == "## Log":
            in_section = True
            continue
        if in_section and line.startswith("## "):
            break
        if in_section:
            lines.append(line)
    return "\n".join(lines)


def _extract_visual_evidence(
    task_text: str,
    worker_payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Extract browser verification notes and screenshot paths from ## Log and worker payload."""
    log_text = _extract_log_section(task_text)
    extra_texts: List[str] = []
    if isinstance(worker_payload, dict):
        for key in ("done", "report"):
            val = str(worker_payload.get(key) or "").strip()
            if val and val != "—":
                extra_texts.append(val)

    screenshots: List[str] = []
    seen_shots: Set[str] = set()
    for source in [log_text] + extra_texts:
        for match in SCREENSHOT_PATH_RE.findall(source):
            cleaned = match.rstrip(".,;:")
            if cleaned and cleaned not in seen_shots:
                seen_shots.add(cleaned)
                screenshots.append(cleaned)

    notes: List[str] = []
    seen_notes: Set[str] = set()
    for raw in log_text.splitlines():
        line = raw.strip()
        if not line or line.startswith("<!--") or line.startswith("### "):
            continue
        if (
            SCREENSHOT_PATH_RE.search(line)
            or "BROWSER_HOST_FACTS" in line
            or VISUAL_HINT_RE.search(line)
        ):
            if line not in seen_notes:
                seen_notes.add(line)
                notes.append(line)
                if len(notes) >= 5:
                    break

    return {
        "screenshots": screenshots,
        "notes": notes,
        "has_evidence": bool(screenshots or notes),
    }


def _build_visual_checklist_block(
    visual_items: List[Dict[str, str]],
    evidence: Optional[Dict[str, Any]] = None,
    *,
    lang: str = "pt-BR",
    for_worker: bool = False,
) -> str:
    """Render visual verification instructions for workers or evidence checklist for reviewers."""
    if not visual_items:
        return ""
    if for_worker:
        if lang == "pt-BR":
            lines = [
                "## Verificação visual obrigatória (subagente browser)",
                "Os itens abaixo em `## Done when` exigem validação visual no navegador:",
            ]
            for it in visual_items:
                suffix = f" (URL: {it['url']})" if it.get("url") else ""
                lines.append(f"- {it['item']}{suffix}")
            lines.extend(
                [
                    "- Se necessário, inicie o servidor local (`IsDaemon: true`, comando literal único), execute `invoke_subagent` com `TypeName: \"browser\"` e `Model: \"flash\"`, confirme URL e screenshot em `BROWSER_HOST_FACTS`, pare o daemon após validar e registre resultado + caminho do screenshot no `## Log` antes de marcar `- [x]`.",
                ]
            )
            return "\n".join(lines)
        lines = [
            "## Required visual verification (browser subagent)",
            "The following `## Done when` items require browser visual validation:",
        ]
        for it in visual_items:
            suffix = f" (URL: {it['url']})" if it.get("url") else ""
            lines.append(f"- {it['item']}{suffix}")
        lines.extend(
            [
                "- If needed, start the local server (`IsDaemon: true`, single literal command), run `invoke_subagent` with `TypeName: \"browser\"` and `Model: \"flash\"`, verify URL and screenshot in `BROWSER_HOST_FACTS`, stop the daemon afterwards, and record result + screenshot path in `## Log` before checking `- [x]`.",
            ]
        )
        return "\n".join(lines)

    ev = evidence or {"screenshots": [], "notes": [], "has_evidence": False}
    shots = ev.get("screenshots") or []
    notes = ev.get("notes") or []
    if lang == "pt-BR":
        lines = ["## Checklist de verificação visual (browser)"]
        for it in visual_items:
            suffix = f" [URL: {it['url']}]" if it.get("url") else ""
            lines.append(f"- Item: {it['item']}{suffix}")
        lines.append(
            f"- Screenshots registrados: {', '.join(shots)}"
            if shots
            else "- Screenshots registrados: — (nenhum caminho de screenshot encontrado no `## Log`)"
        )
        if notes:
            lines.append(f"- Evidências no `## Log`: {' | '.join(notes)}")
        else:
            lines.append("- Evidências no `## Log`: — (nenhuma nota de validação `browser`/`BROWSER_HOST_FACTS` encontrada)")
        return "\n".join(lines)

    lines = ["## Visual verification checklist (browser)"]
    for it in visual_items:
        suffix = f" [URL: {it['url']}]" if it.get("url") else ""
        lines.append(f"- Item: {it['item']}{suffix}")
    lines.append(
        f"- Recorded screenshots: {', '.join(shots)}"
        if shots
        else "- Recorded screenshots: — (no screenshot path found in `## Log`)"
    )
    if notes:
        lines.append(f"- Evidence in `## Log`: {' | '.join(notes)}")
    else:
        lines.append("- Evidence in `## Log`: — (no `browser`/`BROWSER_HOST_FACTS` validation note found)")
    return "\n".join(lines)


def _format_visual_journal_note(
    visual_items: List[Dict[str, str]],
    evidence: Dict[str, Any],
    lang: str,
) -> str:
    if not visual_items:
        return "—"
    shots = evidence.get("screenshots") or []
    notes = evidence.get("notes") or []
    count = len(visual_items)
    if lang == "pt-BR":
        if shots:
            return f"{count} item(ns); screenshots: {', '.join(shots)}"
        if notes:
            return f"{count} item(ns); log: {notes[0]}"
        return f"{count} item(ns); sem evidência registrada no ## Log"
    if shots:
        return f"{count} item(s); screenshots: {', '.join(shots)}"
    if notes:
        return f"{count} item(s); log: {notes[0]}"
    return f"{count} item(s); no evidence recorded in ## Log"


def _task_phase_dir(task_obj: Dict[str, Any]) -> str:
    rel_file = str(task_obj.get("file") or "").replace("\\", "/")
    if "/" in rel_file:
        return rel_file.split("/", 1)[0]
    return "default"


def _phase_title(summary: Dict[str, Any], phase_dir: str) -> str:
    for ph in summary.get("phases", []):
        if isinstance(ph, dict) and ph.get("dir") == phase_dir:
            return str(ph.get("title") or phase_dir)
    return phase_dir


def _is_phase_runnable(
    summary: Dict[str, Any],
    phase_dir: str,
    *,
    decision_mode: str,
    skipped_ids: Set[str],
    pending_escalations: Dict[str, Dict[str, Any]],
) -> bool:
    for task in summary.get("tasks", []):
        if not isinstance(task, dict) or _task_phase_dir(task) != phase_dir:
            continue
        tid = str(task.get("id") or "")
        if tid in pending_escalations:
            return True
        if tid in skipped_ids:
            continue
        grp = task.get("group")
        if grp in ("available", "in-progress"):
            return True
        if decision_mode == "decide" and grp == "owner" and task.get("type") == "decision":
            return True
    return False


def _step_get(step: Any, key: str, default: Any = None) -> Any:
    if isinstance(step, dict):
        return step.get(key, default)
    return getattr(step, key, default)


def _tail_lines(text: str, max_lines: int = 12, max_chars: int = 800) -> str:
    cleaned = [ln.rstrip() for ln in text.strip().splitlines() if ln.strip()]
    if not cleaned:
        return ""
    snippet = "\n".join(cleaned[-max_lines:])
    if len(snippet) > max_chars:
        snippet = "...\n" + snippet[-(max_chars - 4) :]
    return snippet


def _extract_trajectory_errors(
    steps: Any,
    max_items: int = 3,
    max_lines: int = 12,
) -> Dict[str, Any]:
    """Extract failed run_command steps and cleared indicators from trajectory()."""
    errors: List[Dict[str, Any]] = []
    cleared_indices: List[Any] = []
    if not isinstance(steps, (list, tuple)):
        return {"errors": [], "has_cleared": False, "cleared_indices": []}

    for step in steps:
        tool_name = str(_step_get(step, "tool") or "").strip()
        if tool_name and tool_name != "run_command":
            continue
        status = str(_step_get(step, "status") or "").strip().upper()
        idx = _step_get(step, "index")
        args_obj = _step_get(step, "args")
        cmd = ""
        if isinstance(args_obj, dict):
            cmd = str(args_obj.get("CommandLine") or args_obj.get("command") or "").strip()
        output = str(_step_get(step, "output") or "").strip()

        if status == "CLEARED" and not output:
            cleared_indices.append(idx)
            continue

        is_nonzero = bool(output and NON_ZERO_EXIT_RE.search(output))
        if status == "ERROR" or is_nonzero:
            snippet = _tail_lines(output, max_lines=max_lines)
            if not snippet and not cmd:
                continue
            errors.append(
                {
                    "index": idx,
                    "command": cmd,
                    "status": status or "ERROR",
                    "snippet": snippet,
                }
            )

    if max_items > 0 and len(errors) > max_items:
        errors = errors[-max_items:]
    return {
        "errors": errors,
        "has_cleared": bool(cleared_indices),
        "cleared_indices": cleared_indices,
    }


def _resolve_transcript_candidates(explicit_path: str, conv_id: str) -> List[str]:
    candidates: List[str] = []
    if explicit_path:
        candidates.append(explicit_path)
    env_path = os.environ.get("ANTIGRAVITY_TRANSCRIPT_PATH", "").strip()
    if env_path:
        candidates.append(env_path)
    if conv_id:
        logs_dir = os.path.join(
            os.path.expanduser("~"),
            ".gemini",
            "antigravity",
            "brain",
            conv_id,
            ".system_generated",
            "logs",
        )
        candidates.append(os.path.join(logs_dir, "transcript.jsonl"))
        candidates.append(os.path.join(logs_dir, "transcript_full.jsonl"))
    seen: Set[str] = set()
    existing: List[str] = []
    for path in candidates:
        norm = os.path.abspath(path)
        if norm not in seen and os.path.isfile(norm):
            seen.add(norm)
            existing.append(norm)
    return existing


def _extract_transcript_errors(
    transcript_path: str,
    max_items: int = 3,
    max_lines: int = 12,
) -> List[Dict[str, Any]]:
    """Extract failed run_command records from a transcript JSONL file defensively."""
    if not transcript_path or not os.path.isfile(transcript_path):
        return []
    errors: List[Dict[str, Any]] = []
    try:
        with open(transcript_path, "r", encoding="utf-8", errors="replace") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except Exception:
                    continue
                if not isinstance(entry, dict):
                    continue
                tool = str(
                    entry.get("tool")
                    or entry.get("toolName")
                    or entry.get("name")
                    or ""
                ).strip()
                if tool and tool != "run_command":
                    continue
                status = str(entry.get("status") or "").strip().upper()
                err_field = str(entry.get("error") or "").strip()
                out_raw = entry.get("output")
                if out_raw is None:
                    out_raw = entry.get("result")
                if out_raw is None and isinstance(entry.get("content"), str):
                    out_raw = entry.get("content")
                output = str(out_raw or err_field or "").strip()
                if not tool and status != "ERROR" and not err_field and not NON_ZERO_EXIT_RE.search(output):
                    continue
                is_err = (
                    status == "ERROR"
                    or bool(err_field)
                    or bool(output and NON_ZERO_EXIT_RE.search(output))
                )
                if not is_err:
                    continue
                args_obj = entry.get("args")
                cmd = ""
                if isinstance(args_obj, dict):
                    cmd = str(args_obj.get("CommandLine") or args_obj.get("command") or "").strip()
                snippet = _tail_lines(output, max_lines=max_lines)
                if not snippet and not cmd:
                    continue
                errors.append(
                    {
                        "index": entry.get("step_index", entry.get("index")),
                        "command": cmd,
                        "status": status or "ERROR",
                        "snippet": snippet,
                    }
                )
    except OSError:
        return []
    if max_items > 0 and len(errors) > max_items:
        errors = errors[-max_items:]
    return errors


def _format_failure_context(
    *,
    trajectory_errors: List[Dict[str, Any]],
    transcript_errors: List[Dict[str, Any]],
    runtime_error: str = "",
    smoke_error: str = "",
    lang: str = "pt-BR",
    max_chars: int = 2400,
) -> str:
    """Format mined errors into a bounded prompt block for escalation or smoke diagnosis."""
    heading = JOURNAL_STRINGS.get(lang, JOURNAL_STRINGS["en"])["failure_heading"]
    sections: List[str] = []
    if runtime_error.strip():
        label = "Erro do agente/execução:" if lang == "pt-BR" else "Runtime/worker error:"
        sections.append(f"{label}\n{_tail_lines(runtime_error, max_lines=10, max_chars=700)}")
    if smoke_error.strip() and smoke_error.strip() != runtime_error.strip():
        label = "Saída do teste de fumaça:" if lang == "pt-BR" else "Smoke test output:"
        sections.append(f"{label}\n{_tail_lines(smoke_error, max_lines=10, max_chars=700)}")

    def _fmt_items(title: str, items: List[Dict[str, Any]]) -> None:
        if not items:
            return
        lines = [title]
        for item in items:
            cmd = item.get("command") or "(run_command)"
            idx = item.get("index")
            prefix = f"[step {idx}] " if idx is not None else ""
            lines.append(f"- {prefix}`{cmd}`")
            if item.get("snippet"):
                lines.append(item["snippet"])
        sections.append("\n".join(lines))

    _fmt_items(
        "Falhas prévias de `run_command` via `trajectory()`:"
        if lang == "pt-BR"
        else "Prior `run_command` failures from `trajectory()`:",
        trajectory_errors,
    )
    _fmt_items(
        "Falhas registradas em `transcript.jsonl`:"
        if lang == "pt-BR"
        else "Failures recorded in `transcript.jsonl`:",
        transcript_errors,
    )
    if not sections:
        return ""
    body = heading + "\n" + "\n\n".join(sections)
    if len(body) > max_chars:
        body = body[: max_chars - 16].rstrip() + "\n... (truncated)"
    return body


def _summarize_failure_for_journal(
    *,
    trajectory_errors: List[Dict[str, Any]],
    transcript_errors: List[Dict[str, Any]],
    runtime_error: str = "",
) -> str:
    parts: List[str] = []
    if runtime_error.strip():
        parts.append(" ".join(runtime_error.strip().splitlines()[:2])[:180])
    if trajectory_errors:
        cmds = [item.get("command") or "run_command" for item in trajectory_errors]
        parts.append(f"trajectory({len(trajectory_errors)}): {', '.join(cmds[:2])}")
    if transcript_errors:
        cmds = [item.get("command") or "run_command" for item in transcript_errors]
        parts.append(f"transcript({len(transcript_errors)}): {', '.join(cmds[:2])}")
    return "; ".join(parts)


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


# ---- pause: a contract break or a request outside the Owns of a task ----

PAUSE_MARKER = ".pause"
_EMPTY_LIST_ITEMS = ("", "—", "-")


def _mother_of(task_id: str) -> str:
    """The task a subtask belongs to (F1-03 for F1-03.1); a top-level ID has none."""
    at = task_id.rfind(".")
    return task_id[:at] if at > 0 else ""


def _phase_dirs(plan_dir: str) -> List[str]:
    try:
        names = sorted(os.listdir(plan_dir))
    except OSError:
        return []
    return [os.path.join(plan_dir, n) for n in names if n.startswith("phase-") and os.path.isdir(os.path.join(plan_dir, n))]


def _find_task_file(plan_dir: str, task_id: str) -> Optional[str]:
    """The file `<ID>-<slug>.md` of a task, in any phase folder."""
    prefix = f"{task_id}-"
    for ph in _phase_dirs(plan_dir):
        for name in sorted(os.listdir(ph)):
            if name.startswith(prefix) and name.endswith(".md"):
                return os.path.join(ph, name)
    return None


def _list_tasks(plan_dir: str) -> List[Tuple[str, str, Dict[str, str]]]:
    """(ID, path, header) of every task file of the plan, the ID read from its title."""
    found: List[Tuple[str, str, Dict[str, str]]] = []
    for ph in _phase_dirs(plan_dir):
        for name in sorted(os.listdir(ph)):
            if not name.endswith(".md"):
                continue
            path = os.path.join(ph, name)
            try:
                with open(path, "r", encoding="utf-8") as fh:
                    text = fh.read()
            except OSError:
                continue
            header = _read_task_header_from_text(text)
            if "Status" not in header:
                continue
            title = next((ln for ln in text.splitlines() if ln.startswith("# ")), "")
            words = title[2:].split()
            if words:
                found.append((words[0], path, header))
    return found


def _split_list(value: str) -> List[str]:
    return [x.strip() for x in str(value or "").split(",") if x.strip() not in _EMPTY_LIST_ITEMS]


def _dependents_of(plan_dir: str, task_id: str) -> List[str]:
    """The tasks whose `Blocked by:` lists task_id as a whole item."""
    if not task_id:
        return []
    return [tid for tid, _, hdr in _list_tasks(plan_dir) if task_id in _split_list(hdr.get("Blocked by", ""))]


def _add_blocked_by(task_path: str, task_id: str) -> bool:
    """Adds task_id to the `Blocked by:` line of the header (the line is created when missing).
    Returns whether the file changed."""
    with open(task_path, "r", encoding="utf-8") as fh:
        content = fh.read()
    eol = "\r\n" if "\r\n" in content else "\n"
    lines = content.split(eol)
    title_idx = next((i for i, ln in enumerate(lines) if ln.startswith("# ")), len(lines))
    at = next((i for i in range(title_idx) if lines[i].startswith("Blocked by:")), -1)
    if at >= 0:
        items = _split_list(lines[at][len("Blocked by:"):])
        if task_id in items:
            return False
        lines[at] = "Blocked by: " + ", ".join(items + [task_id])
    else:
        last = title_idx
        while last > 0 and not lines[last - 1].strip():
            last -= 1
        lines.insert(last, f"Blocked by: {task_id}")
    with open(task_path, "w", encoding="utf-8") as fh:
        fh.write(eol.join(lines))
    return True


def _next_subtask_id(plan_dir: str, task_id: str) -> str:
    prefix = f"{task_id}."
    top = 0
    for ph in _phase_dirs(plan_dir):
        for name in os.listdir(ph):
            if not name.startswith(prefix):
                continue
            rest = name[len(prefix):]
            digits = ""
            for ch in rest:
                if not ch.isdigit():
                    break
                digits += ch
            if digits and rest[len(digits):len(digits) + 1] in ("-", "."):
                top = max(top, int(digits))
    return f"{task_id}.{top + 1}"


def _read_pause_lines(plan_dir: str) -> List[str]:
    try:
        with open(os.path.join(plan_dir, PAUSE_MARKER), "r", encoding="utf-8") as fh:
            return [ln.strip() for ln in fh.read().splitlines() if ln.strip()]
    except OSError:
        return []


def _write_pause_line(plan_dir: str, fix: str, ids: List[str], commit: str = "-") -> None:
    """One line per pause in `<plan>/.pause`: `<fix> <IDs by comma> <fix commit or ->`."""
    lines = [ln for ln in _read_pause_lines(plan_dir) if ln.split()[0] != fix]
    lines.append(f"{fix} {','.join(ids)} {commit or '-'}")
    with open(os.path.join(plan_dir, PAUSE_MARKER), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def _remove_pause_line(plan_dir: str, fix: str) -> bool:
    """Drops the lines of fix; the file goes away when none is left. Returns whether one was dropped."""
    old = _read_pause_lines(plan_dir)
    lines = [ln for ln in old if ln.split()[0] != fix]
    if len(lines) == len(old):
        return False
    path = os.path.join(plan_dir, PAUSE_MARKER)
    if lines:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    else:
        os.remove(path)
    return True


def _segment_matches(pattern: str, text: str) -> bool:
    """`*` and `?` inside one path segment, scanned from the start (no regex)."""
    p = t = 0
    star = -1
    mark = 0
    while t < len(text):
        if p < len(pattern) and (pattern[p] == "?" or pattern[p] == text[t]):
            p += 1
            t += 1
        elif p < len(pattern) and pattern[p] == "*":
            star = p
            mark = t
            p += 1
        elif star >= 0:
            p = star + 1
            mark += 1
            t = mark
        else:
            return False
    while p < len(pattern) and pattern[p] == "*":
        p += 1
    return p == len(pattern)


def _owns_glob_matches(glob: str, path: str) -> bool:
    """A glob of `Owns:` against a path, both relative to the root: segments by `/`, `**` a whole
    segment (zero or more segments), letters without case."""
    glob = glob.strip().lower()
    path = path.strip().lower()
    if not glob or not path:
        return False
    g = glob.split("/")
    p = path.split("/")

    def walk(i: int, j: int) -> bool:
        if i == len(g):
            return j == len(p)
        if g[i] == "**":
            return any(walk(i + 1, k) for k in range(j, len(p) + 1))
        return j < len(p) and _segment_matches(g[i], p[j]) and walk(i + 1, j + 1)

    return walk(0, 0)


def _glob_valid(glob: str) -> bool:
    """The validity of an `Owns:` glob by the contract: relative, no empty or dot segment, no
    `[`, `]`, `{`, `}` or backslash, and `**` only as a whole segment."""
    if not glob or glob.startswith("/"):
        return False
    for seg in glob.split("/"):
        if seg in ("", ".", ".."):
            return False
        if seg == "**":
            continue
        for k, c in enumerate(seg):
            if c in "[]{}\\" or (c == "*" and seg[k + 1:k + 2] == "*"):
                return False
    return True


def _segments_meet(a: str, b: str) -> bool:
    """Some single segment matches both segment patterns (neither is `**`): a table of reachable
    states over the characters, as the overlap rule of the contract."""
    reached = {(0, 0)}
    for i in range(len(a) + 1):
        for j in range(len(b) + 1):
            if (i, j) not in reached:
                continue
            ca = a[i] if i < len(a) else ""
            cb = b[j] if j < len(b) else ""
            if ca == "*":
                reached.add((i + 1, j))
            if cb == "*":
                reached.add((i, j + 1))
            if not ca or not cb or (ca == "*" and cb == "*"):
                continue
            if ca not in "*?" and cb not in "*?" and ca.lower() != cb.lower():
                continue
            reached.add((i if ca == "*" else i + 1, j if cb == "*" else j + 1))
    return (len(a), len(b)) in reached


def _globs_overlap(g: str, h: str) -> bool:
    """Some path matches both valid globs (the «Overlap» rule of the contract)."""
    A = g.split("/")
    B = h.split("/")
    reached = {(0, 0)}
    for i in range(len(A) + 1):
        for j in range(len(B) + 1):
            if (i, j) not in reached:
                continue
            sa = A[i] if i < len(A) else ""
            sb = B[j] if j < len(B) else ""
            if sa == "**":
                reached.add((i + 1, j))
            if sb == "**":
                reached.add((i, j + 1))
            if not sa or not sb or (sa == "**" and sb == "**"):
                continue
            if sa == "**":
                reached.add((i, j + 1))
            elif sb == "**":
                reached.add((i + 1, j))
            elif _segments_meet(sa, sb):
                reached.add((i + 1, j + 1))
    return (len(A), len(B)) in reached


def _valid_owns(value: str) -> List[str]:
    """The globs of an `Owns:` line when every one is valid; none otherwise, as map.sh reads it."""
    items = _split_list(value)
    return items if items and all(_glob_valid(g) for g in items) else []


def _fit_reverify_owns(
    plan_dir: str, tid: str, owns: List[str], blocked_by: List[str]
) -> Tuple[List[str], List[str]]:
    """The reverify subtask of tid takes its `Owns:`; map.sh refuses two overlapping tasks with no
    path of `Blocked by:` between them. Another task that overlaps with no path from the new
    subtask joins its `Blocked by:` when it is done (it waits for nothing); otherwise the globs that
    overlap it leave the subtask's `Owns:`. Returns (owns, blocked_by)."""
    owns = list(owns)
    blocked = list(blocked_by)
    tasks = [t for t in _list_tasks(plan_dir) if t[2].get("Status") not in ("cancelled", "abandoned")]
    edges = {t[0]: _split_list(t[2].get("Blocked by", "")) for t in tasks}

    def reach() -> Set[str]:
        seen: Set[str] = set()
        todo = list(blocked)
        while todo:
            x = todo.pop()
            if x in seen:
                continue
            seen.add(x)
            todo.extend(edges.get(x, []))
        return seen

    for other_id, _, other_hdr in tasks:
        if other_id == tid or not owns:
            continue
        theirs = _valid_owns(other_hdr.get("Owns", ""))
        if not any(_globs_overlap(g, h) for g in owns for h in theirs) or other_id in reach():
            continue
        if other_hdr.get("Status") == "done":
            blocked.append(other_id)
        else:
            owns = [g for g in owns if not any(_globs_overlap(g, h) for h in theirs)]
    return owns, blocked


SUBTASK_TEXT = {
    "pt-BR": {
        "goal": "## Objetivo",
        "read": "## Ler antes",
        "done_when": "## Done when",
        "log_comment": "<!-- A sessão que executa escreve aqui, uma entrada por sessão (formato no README.md do plano). -->",
        "log_item": "- [ ] `## Log` preenchido; subtasks criadas aparecem no `MAP.md` (`sh {folder}/map.sh`).",
        "reverify_title": "reverificar {id} contra o fix {fix}",
        "reverify_goal": (
            "{id} fechou em cima do contrato que o fix {fix} corrigiu (quebra de contrato relatada por {reporter}). "
            "Conferir de novo o que {id} entregou contra o fix e dar a cada achado um destino: correção dentro do escopo ou subtask."
        ),
        "reverify_read_fix": "- `{fix_file}` — o fix e o `## Log` dele: o que mudou no contrato.",
        "reverify_read_task": "- `{task_file}` — o que {id} entregou.",
        "reverify_done": "- [ ] Cada entregável de {id} conferido contra o fix {fix}, com o resultado no `## Log`.",
        "outside_title": "mudar {path} para {asker}",
        "outside_goal": (
            "{asker} precisa de uma mudança em `{path}`, fora do próprio `Owns:`: {what}. "
            "O caminho é de {owner}, por isso a mudança se faz aqui."
        ),
        "outside_done": "- [ ] `{path}` tem a mudança pedida por {asker}: {what}.",
    },
    "en": {
        "goal": "## Goal",
        "read": "## Read first",
        "done_when": "## Done when",
        "log_comment": "<!-- The session that executes writes here, one entry per session (format in the plan's README.md). -->",
        "log_item": "- [ ] `## Log` filled in; created subtasks show up in `MAP.md` (`sh {folder}/map.sh`).",
        "reverify_title": "reverify {id} against the fix {fix}",
        "reverify_goal": (
            "{id} closed on top of the contract the fix {fix} corrected (contract break reported by {reporter}). "
            "Check again what {id} delivered against the fix, and give each finding a destination: a correction within scope or a subtask."
        ),
        "reverify_read_fix": "- `{fix_file}` — the fix and its `## Log`: what changed in the contract.",
        "reverify_read_task": "- `{task_file}` — what {id} delivered.",
        "reverify_done": "- [ ] Each deliverable of {id} checked against the fix {fix}, with the result in the `## Log`.",
        "outside_title": "change {path} for {asker}",
        "outside_goal": (
            "{asker} needs a change in `{path}`, outside its `Owns:`: {what}. "
            "The path belongs to {owner}, so the change is made here."
        ),
        "outside_done": "- [ ] `{path}` has the change {asker} asked for: {what}.",
    },
}


def _slug(text: str) -> str:
    out = ""
    for ch in text.lower():
        out += ch if ch.isalnum() else "-"
    while "--" in out:
        out = out.replace("--", "-")
    return out.strip("-")


def _write_subtask(
    path: str,
    *,
    header: List[str],
    sub_id: str,
    title: str,
    lang: str,
    folder: str,
    goal: str,
    read_first: List[str],
    done_items: List[str],
) -> None:
    s = SUBTASK_TEXT.get(lang) or SUBTASK_TEXT["en"]
    lines = list(header) + ["", f"# {sub_id} - {title}", "", s["goal"], "", goal, ""]
    if read_first:
        lines.extend([s["read"], ""] + read_first + [""])
    lines.extend([s["done_when"], ""] + done_items + [s["log_item"].format(folder=folder), "", "## Log", "", s["log_comment"], ""])
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def _subtask_header(source: Dict[str, str], *, sub_type: str, role: str, owns: str, blocked_by: List[str]) -> List[str]:
    header = ["Status: ready", f"Type: {sub_type}"]
    if source.get("Track"):
        header.append(f"Track: {source['Track']}")
    header.append(f"Tier: {source.get('Tier') or 'senior'}")
    if role:
        header.append(f"Role: {role}")
    if owns:
        header.append(f"Owns: {owns}")
    if blocked_by:
        header.append(f"Blocked by: {', '.join(blocked_by)}")
    return header


def _pause_for_break(plan_dir: str, reporter: str, brk: Dict[str, Any], *, stopped: bool = False) -> Dict[str, Any]:
    """The conductor's side of `CONTRACT-BREAK:`. The affected are the IDs the worker named united
    with the dependents of the mother of the fix (the edges). An affected task in progress gets the
    fix in its `Blocked by:` and goes into the line of `.pause`; ready or draft gets the fix in its
    `Blocked by:`; a done one is returned for its reverify subtask. A reporter that stopped without
    completing waits for the fix too: the fix goes into its `Blocked by:`, with no line in `.pause`
    because its worker already stopped."""
    fix = str(brk.get("fix") or "").strip()
    mother = _mother_of(fix)
    fix_path = _find_task_file(plan_dir, fix)
    affected: List[str] = []
    for tid in list(brk.get("affects") or []) + _dependents_of(plan_dir, mother):
        tid = str(tid).strip()
        if tid and tid not in (fix, mother) and tid not in affected:
            affected.append(tid)
    paused: List[str] = []
    done: List[str] = []
    touched: List[str] = []
    for tid in affected:
        path = _find_task_file(plan_dir, tid)
        if not path:
            continue
        status = _read_task_header(path).get("Status", "")
        if status == "done":
            done.append(tid)
            continue
        if status not in ("in-progress", "ready", "draft"):
            continue
        if _add_blocked_by(path, fix):
            touched.append(path)
        if status == "in-progress":
            paused.append(tid)
    if paused:
        _write_pause_line(plan_dir, fix, paused)
    waiting: List[str] = []
    if stopped and reporter and reporter != fix and reporter not in paused:
        reporter_path = _find_task_file(plan_dir, reporter)
        if reporter_path and _read_task_header(reporter_path).get("Status", "") == "in-progress":
            if _add_blocked_by(reporter_path, fix) and reporter_path not in touched:
                touched.append(reporter_path)
            waiting.append(reporter)
    return {
        "fix": fix,
        "fix_file": os.path.relpath(fix_path, plan_dir).replace(os.sep, "/") if fix_path else "",
        "reporter": reporter,
        "affected": affected,
        "paused": paused,
        "waiting": waiting,
        "done": done,
        "touched": touched,
        "marker": bool(paused),
    }


def _create_reverify_subtasks(
    plan_dir: str, pause: Dict[str, Any], *, lang: str, folder: str
) -> Tuple[List[str], List[str]]:
    """Each done task the break affects gets `<ID>.n`, type review, blocked by the fix and by the
    task itself, with the task's `Owns:`: the reverify may fix what it finds, never collides with a
    task that is done, and the `Blocked by:` edge lets map.sh accept the shared globs. The `Owns:`
    is fitted to the other tasks that overlap it (`_fit_reverify_owns`)."""
    s = SUBTASK_TEXT.get(lang) or SUBTASK_TEXT["en"]
    fix = pause["fix"]
    fix_file = f"{folder}/{pause['fix_file']}" if pause.get("fix_file") else fix
    created: List[str] = []
    paths: List[str] = []
    for tid in pause.get("done") or []:
        path = _find_task_file(plan_dir, tid)
        if not path:
            continue
        hdr = _read_task_header(path)
        sub_id = _next_subtask_id(plan_dir, tid)
        sub_path = os.path.join(os.path.dirname(path), f"{sub_id}-{_slug('reverify ' + fix)}.md")
        owns, blocked = _fit_reverify_owns(plan_dir, tid, _valid_owns(hdr.get("Owns", "")), [fix, tid])
        _write_subtask(
            sub_path,
            header=_subtask_header(
                hdr, sub_type="review", role="verify" if hdr.get("Role") else "", owns=", ".join(owns), blocked_by=blocked
            ),
            sub_id=sub_id,
            title=s["reverify_title"].format(id=tid, fix=fix),
            lang=lang,
            folder=folder,
            goal=s["reverify_goal"].format(id=tid, fix=fix, reporter=pause.get("reporter") or "?"),
            read_first=[
                s["reverify_read_fix"].format(fix_file=fix_file),
                s["reverify_read_task"].format(task_file=f"{folder}/{os.path.relpath(path, plan_dir).replace(os.sep, '/')}", id=tid),
            ],
            done_items=[s["reverify_done"].format(id=tid, fix=fix)],
        )
        created.append(sub_id)
        paths.append(sub_path)
    return created, paths


def _give_outside_requests(
    plan_dir: str, asker: str, asks: List[str], *, stopped: bool, lang: str, folder: str
) -> Tuple[List[Dict[str, str]], List[str]]:
    """Each request `<path> — <what>` becomes a subtask of the task whose `Owns:` matches the path,
    or of the assembly task (`Role: assembly`, the first not done). When the asker did not
    complete, each subtask goes into its `Blocked by:`. Returns the records and the files written."""
    s = SUBTASK_TEXT.get(lang) or SUBTASK_TEXT["en"]
    records: List[Dict[str, str]] = []
    touched: List[str] = []
    asker_path = _find_task_file(plan_dir, asker)
    for ask in asks:
        cut = ask.find(" — ")
        path_asked = (ask[:cut] if cut >= 0 else ask).strip().strip("`")
        what = ask[cut + 3:].strip() if cut >= 0 else ask.strip()
        if " " in path_asked:
            path_asked = path_asked.split()[0]
        tasks = [t for t in _list_tasks(plan_dir) if t[0] != asker and t[2].get("Status") not in ("cancelled", "abandoned")]
        owner = next(
            (t for t in tasks if any(_owns_glob_matches(g, path_asked) for g in _split_list(t[2].get("Owns", "")))),
            None,
        )
        if owner is None:
            assembly = [t for t in tasks if t[2].get("Role") == "assembly"]
            owner = next((t for t in assembly if t[2].get("Status") != "done"), assembly[0] if assembly else None)
        if owner is None:
            records.append({"id": asker, "request": ask, "owner": "", "subtask": "", "why": "no task owns the path and the plan has no assembly task"})
            continue
        owner_id, owner_path, owner_hdr = owner
        sub_id = _next_subtask_id(plan_dir, owner_id)
        sub_path = os.path.join(os.path.dirname(owner_path), f"{sub_id}-{_slug('outside owns ' + asker)}.md")
        blocked = [owner_id] if owner_hdr.get("Status") != "done" else []
        _write_subtask(
            sub_path,
            header=_subtask_header(owner_hdr, sub_type="code", role=owner_hdr.get("Role", ""), owns=path_asked, blocked_by=blocked),
            sub_id=sub_id,
            title=s["outside_title"].format(path=path_asked, asker=asker),
            lang=lang,
            folder=folder,
            goal=s["outside_goal"].format(asker=asker, path=path_asked, what=what, owner=owner_id),
            read_first=[],
            done_items=[s["outside_done"].format(path=path_asked, asker=asker, what=what)],
        )
        touched.append(sub_path)
        if stopped and asker_path and _add_blocked_by(asker_path, sub_id) and asker_path not in touched:
            touched.append(asker_path)
        records.append({
            "id": asker,
            "request": ask,
            "owner": owner_id,
            "subtask": sub_id,
            "file": os.path.relpath(sub_path, plan_dir).replace(os.sep, "/"),
            "why": "",
        })
    return records, touched


def _rebase_paused_worktree(repo_root: str, branch: str) -> Tuple[bool, str]:
    """share: the worktree a paused worker left on `branch` (if any) is rebased onto the plan
    branch, which now has the fix. A conflict is aborted and named."""
    if not branch:
        return True, ""
    rc_wt, out_wt, _ = _run_cmd(["git", "-C", repo_root, "worktree", "list", "--porcelain"])
    if rc_wt != 0:
        return True, ""
    wt_path = ""
    cur_wt = ""
    for line in out_wt.splitlines() + [""]:
        if line.startswith("worktree "):
            cur_wt = line[len("worktree "):].strip()
        elif line.strip() == f"branch refs/heads/{branch}" and os.path.realpath(cur_wt) != os.path.realpath(repo_root):
            wt_path = cur_wt
    if not wt_path:
        return True, ""
    _, head, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "HEAD"])
    rc, out, err = _run_cmd(["git", "-C", wt_path, "rebase", "--autostash", head.strip()])
    if rc == 0:
        return True, ""
    _, conf_out, _ = _run_cmd(["git", "-C", wt_path, "diff", "--name-only", "--diff-filter=U"])
    conflicted = [ln.strip() for ln in conf_out.splitlines() if ln.strip()]
    _run_cmd(["git", "-C", wt_path, "rebase", "--abort"])
    return False, ", ".join(conflicted) or (err or out).strip() or f"rebase of {branch} failed"


def _commit_plan_files(repo_root: str, paths: List[str], message: str) -> bool:
    """share: the plan files the conductor wrote go into a commit of their own, by path."""
    if not paths:
        return True
    rc_add, _, _ = _run_cmd(["git", "-C", repo_root, "add", "--", *paths])
    if rc_add != 0:
        return False
    rc_cm, _, _ = _run_cmd(["git", "-C", repo_root, "commit", "-m", message, "--", *paths])
    return rc_cm == 0


def _fix_hashes_and_files(repo_root: str, known: List[str], fix_text: str) -> Tuple[List[str], List[str]]:
    """The commits of a fix (known from this run, or cited on the `Commits:` lines of its `## Log`)
    and the files they changed."""
    shas = list(known)
    if not shas and fix_text:
        cited = [ln for ln in _extract_log_section(fix_text).splitlines() if "Commits:" in ln]
        shas = _extract_commit_hashes(cited, "", repo_root, "")
    files: List[str] = []
    for sha in shas:
        rc, out, _ = _run_cmd(["git", "-C", repo_root, "show", "--name-only", "--format=", sha])
        if rc != 0:
            continue
        for ln in out.splitlines():
            if ln.strip() and ln.strip() not in files:
                files.append(ln.strip())
    return [sha[:7] for sha in shas], files


def _load_worker_template(plugin_root: str, lang: str = "en") -> str:
    candidates: List[str] = []
    if plugin_root:
        if lang == "pt-BR":
            candidates.append(os.path.join(plugin_root, "locales", "pt-BR", "skills", "run", "WORKER.md"))
        candidates.append(os.path.join(plugin_root, "skills", "run", "WORKER.md"))
    for worker_md in candidates:
        if os.path.isfile(worker_md):
            with open(worker_md, "r", encoding="utf-8") as fh:
                raw = fh.read()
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
    failure_context: str = "",
    visual_items: Optional[List[Dict[str, str]]] = None,
    pause: Optional[Dict[str, Any]] = None,
) -> str:
    resume_text = JOURNAL_STRINGS[lang]["resume_text"] if resume else ""
    if resume and pause:
        hashes = [str(h).strip() for h in (pause.get("hashes") or []) if str(h).strip()]
        files = [str(f).strip() for f in (pause.get("files") or []) if str(f).strip()]
        key = "pause_outside" if pause.get("kind") == "outside" else "pause_contract"
        resume_text += " " + JOURNAL_STRINGS[lang][key].format(
            hash=", ".join(hashes) if hashes else "?",
            fix=pause.get("fix") or "?",
            files=", ".join(files) if files else (pause.get("fix") or "?"),
        )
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
        "- You MUST return your final structured report using the `finish` tool matching the JSON schema (`result`, `task`, `done`, `autopilot_decisions`, `surprises`, `commits`, `branch`, `subtasks`, `cancelled`, `contract_break` (`<fix ID> — affects: <IDs>` or `—`), `outside_owns` (one `<path> — <what needs to change>` per item, or an empty list), `waiting_on_owner`, `next_step`).",
    ]
    if workspace_mode == "share":
        extra_lines.append(
            "- In `share` mode, commit your deliverables and plan files (without `MAP.md`, `notes/run-*.md`, `git add -A`, or `git push`), include `branch` (`git rev-parse --abbrev-ref HEAD`) and chronological commit hashes in `commits`."
        )
    visual_blk = _build_visual_checklist_block(visual_items or [], lang=lang, for_worker=True)
    if visual_blk:
        extra_lines.extend(["", visual_blk])
    if failure_context.strip():
        extra_lines.extend(["", failure_context.strip()])
    return rendered + "\n" + "\n".join(extra_lines) + "\n"


def _collect_git_diff_summary(
    repo_root: str,
    *,
    workspace_mode: str,
    commit_shas: List[str],
    base_rev: str,
    max_chars: int = 5000,
) -> str:
    if not repo_root:
        return ""
    if workspace_mode == "share":
        if not commit_shas:
            return ""
        chunks: List[str] = []
        for sha in commit_shas:
            rc_s, out_s, _ = _run_cmd(["git", "-C", repo_root, "show", "--stat", "--oneline", sha])
            if rc_s == 0 and out_s.strip():
                chunks.append(out_s.strip())
        if base_rev:
            rc_d, out_d, _ = _run_cmd(["git", "-C", repo_root, "diff", f"{base_rev}..{commit_shas[-1]}"])
        else:
            rc_d, out_d, _ = _run_cmd(["git", "-C", repo_root, "show", "--format=medium", commit_shas[-1]])
        if rc_d == 0 and out_d.strip():
            chunks.append(out_d.strip())
        combined = "\n\n".join(chunks)
    else:
        rc_git, out_git, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "--is-inside-work-tree"])
        if rc_git != 0 or out_git.strip() != "true":
            return ""
        chunks = []
        rc_st, out_st, _ = _run_cmd(["git", "-C", repo_root, "status", "--short"])
        if rc_st == 0 and out_st.strip():
            chunks.append("git status --short:\n" + out_st.strip())
        rc_ds, out_ds, _ = _run_cmd(["git", "-C", repo_root, "diff", "--stat"])
        if rc_ds == 0 and out_ds.strip():
            chunks.append("git diff --stat:\n" + out_ds.strip())
        rc_df, out_df, _ = _run_cmd(["git", "-C", repo_root, "diff"])
        if rc_df == 0 and out_df.strip():
            chunks.append(out_df.strip())
        combined = "\n\n".join(chunks)

    if len(combined) > max_chars:
        combined = combined[: max_chars - 16].rstrip() + "\n... (truncated)"
    return combined


def _merge_worker_and_fix_commits(
    commit_shas: List[str],
    fix_shas: List[str],
    repo_root: str,
    base_rev: str,
) -> List[str]:
    """Combine worker and fix commits chronologically without duplicate replays."""
    if not fix_shas:
        return list(commit_shas)
    if not commit_shas:
        return list(fix_shas)
    last_worker = commit_shas[-1]
    if last_worker in fix_shas:
        merged = list(commit_shas)
        for sha in fix_shas:
            if sha not in merged:
                merged.append(sha)
        return merged

    if repo_root:
        rc_anc, _, _ = _run_cmd(
            ["git", "-C", repo_root, "merge-base", "--is-ancestor", last_worker, fix_shas[0]]
        )
        if rc_anc == 0:
            merged = list(commit_shas)
            for sha in fix_shas:
                if sha not in merged:
                    merged.append(sha)
            return merged
        if base_rev:
            rc_rev, out_rev, _ = _run_cmd(
                ["git", "-C", repo_root, "rev-list", "--reverse", f"{base_rev}..{fix_shas[-1]}"]
            )
            if rc_rev == 0:
                chain = [ln.strip() for ln in out_rev.splitlines() if ln.strip()]
                if len(chain) > len(fix_shas):
                    return chain

    merged = list(commit_shas)
    for sha in fix_shas:
        if sha not in merged:
            merged.append(sha)
    return merged


def _build_reviewer_system_prompt(
    *,
    plan_name: str,
    folder_for_worker: str,
    phase_dir: str,
    phase_title: str,
    lang: str,
) -> str:
    if lang == "pt-BR":
        return (
            f"Você é o revisor persistente da fase `{phase_dir}` ({phase_title}) do plano `{plan_name}` "
            f"(pasta `{folder_for_worker}`).\n"
            "Seu papel é revisar código, testes e aderência à especificação sem editar arquivos nem fazer commit.\n"
            "Em cada rodada de revisão:\n"
            f"1. Leia `{folder_for_worker}/README.md` (convenções e arquitetura) e confira os critérios `## Done when`.\n"
            "2. Verifique qualidade de código, isolamento entre camadas, casos de borda, ausência de regressões e provas de testes rodados.\n"
            "3. Quando a task possuir itens de verificação visual no navegador (`browser`), confira o checklist de evidências (resultado e caminho de screenshot no `## Log`).\n"
            "4. No modo `share`, inspecione os commits citados com comandos somente-leitura (`git show <sha>`).\n"
            "5. Retorne via ferramenta `finish` o JSON do schema: `approved` (boolean), `summary` (resumo curto), "
            "`issues` (lista objetiva de problemas encontrados quando `approved: false`) e `fix_instructions` (instruções diretas de correção)."
        )
    return (
        f"You are the persistent reviewer for phase `{phase_dir}` ({phase_title}) of plan `{plan_name}` "
        f"(folder `{folder_for_worker}`).\n"
        "Your role is to review code, tests, and spec adherence in read-only mode without editing files or committing.\n"
        "On each review turn:\n"
        f"1. Read `{folder_for_worker}/README.md` (conventions and architecture) and check the `## Done when` criteria.\n"
        "2. Verify code quality, layer boundaries, edge cases, absence of regressions, and evidence of executed tests.\n"
        "3. When a task includes browser visual verification items, check the evidence checklist (result and screenshot path in `## Log`).\n"
        "4. In `share` mode, inspect cited commits with read-only git commands (`git show <sha>`).\n"
        "5. Return via `finish` matching the schema: `approved` (boolean), `summary` (concise summary), "
        "`issues` (actionable list when `approved: false`), and `fix_instructions` (targeted fix guidance)."
    )


def _build_task_review_prompt(
    *,
    task_id: str,
    task_title: str,
    task_file_rel: str,
    folder_for_worker: str,
    done_when: str,
    worker_payload: Dict[str, Any],
    workspace_mode: str,
    commit_shas: List[str],
    branch_name: str,
    diff_summary: str,
    lang: str,
    visual_checklist: str = "",
) -> str:
    done_txt = str(worker_payload.get("done") or "—").strip()
    surprises_txt = str(worker_payload.get("surprises") or "—").strip()
    decisions = worker_payload.get("autopilot_decisions") or []
    dec_txt = "; ".join(str(x) for x in decisions if str(x).strip()) or "—"
    commits_txt = ", ".join(commit_shas) if commit_shas else "—"
    if lang == "pt-BR":
        lines = [
            f"Revise a task `{task_id}` — {task_title} (`{folder_for_worker}/{task_file_rel}`).",
            f"- Modo de workspace: `{workspace_mode}`"
            + (" (commits ainda NÃO integrados ao branch principal)" if workspace_mode == "share" else ""),
            f"- Resumo do worker (`done`): {done_txt}",
            f"- Decisões `[autopilot]`: {dec_txt}",
            f"- Imprevistos: {surprises_txt}",
            f"- Commits: {commits_txt}" + (f" (branch `{branch_name}`)" if branch_name else ""),
        ]
        if done_when.strip():
            lines.extend(["", "## Done when da task", done_when.strip()])
        if visual_checklist.strip():
            lines.extend(["", visual_checklist.strip()])
        if diff_summary.strip():
            lines.extend(["", "## Diff / Estatísticas", diff_summary.strip()])
        lines.append("\nAprove apenas se os critérios e as convenções do plano estiverem atendidos.")
        return "\n".join(lines)
    lines = [
        f"Review task `{task_id}` — {task_title} (`{folder_for_worker}/{task_file_rel}`).",
        f"- Workspace mode: `{workspace_mode}`"
        + (" (commits are NOT integrated into the main branch yet)" if workspace_mode == "share" else ""),
        f"- Worker summary (`done`): {done_txt}",
        f"- `[autopilot]` decisions: {dec_txt}",
        f"- Surprises: {surprises_txt}",
        f"- Commits: {commits_txt}" + (f" (branch `{branch_name}`)" if branch_name else ""),
    ]
    if done_when.strip():
        lines.extend(["", "## Task Done when", done_when.strip()])
    if visual_checklist.strip():
        lines.extend(["", visual_checklist.strip()])
    if diff_summary.strip():
        lines.extend(["", "## Diff / Stats", diff_summary.strip()])
    lines.append("\nApprove only if the task criteria and plan conventions are met.")
    return "\n".join(lines)


def _build_followup_review_prompt(
    *,
    scope_label: str,
    round_num: int,
    fix_payload: Dict[str, Any],
    commit_shas: List[str],
    diff_summary: str,
    lang: str,
    visual_checklist: str = "",
) -> str:
    done_txt = str(fix_payload.get("done") or "—").strip()
    surprises_txt = str(fix_payload.get("surprises") or "—").strip()
    commits_txt = ", ".join(commit_shas) if commit_shas else "—"
    if lang == "pt-BR":
        lines = [
            f"Rodada {round_num} de correção concluída para {scope_label}.",
            f"- O que foi corrigido: {done_txt}",
            f"- Imprevistos: {surprises_txt}",
            f"- Commits atuais: {commits_txt}",
        ]
        if visual_checklist.strip():
            lines.extend(["", visual_checklist.strip()])
        if diff_summary.strip():
            lines.extend(["", "## Diff atualizado", diff_summary.strip()])
        lines.append("\nTodas as pendências que você apontou anteriormente foram resolvidas? Responda via `finish`.")
        return "\n".join(lines)
    lines = [
        f"Fix round {round_num} completed for {scope_label}.",
        f"- Changes made: {done_txt}",
        f"- Surprises: {surprises_txt}",
        f"- Current commits: {commits_txt}",
    ]
    if visual_checklist.strip():
        lines.extend(["", visual_checklist.strip()])
    if diff_summary.strip():
        lines.extend(["", "## Updated diff", diff_summary.strip()])
    lines.append("\nAre all your previously reported issues resolved? Return your verdict via `finish`.")
    return "\n".join(lines)


def _build_phase_review_prompt(
    *,
    phase_dir: str,
    phase_title: str,
    completed_items: List[Dict[str, Any]],
    workspace_mode: str,
    diff_summary: str,
    lang: str,
) -> str:
    if lang == "pt-BR":
        lines = [
            f"Revise o conjunto da fase `{phase_dir}` ({phase_title}) antes de avançar.",
            f"- Modo de workspace: `{workspace_mode}`",
            "- Tasks concluídas nesta fase:",
        ]
        for item in completed_items:
            shas = ", ".join(item.get("commits") or []) or "—"
            lines.append(f"  - `{item['id']}` ({item.get('title', '')}): {item.get('done', '—')} [commits: {shas}]")
        visual_blocks = [
            f"### {it['id']}\n{it['visual_checklist']}"
            for it in completed_items
            if str(it.get("visual_checklist") or "").strip()
        ]
        if visual_blocks:
            lines.extend(["", "## Checklist de verificação visual (browser)", *visual_blocks])
        if diff_summary.strip():
            lines.extend(["", "## Resumo de alterações da fase", diff_summary.strip()])
        lines.append("\nVerifique coerência entre as tasks, testes/gates e aderência às convenções do plano.")
        return "\n".join(lines)
    lines = [
        f"Review the completed work for phase `{phase_dir}` ({phase_title}) before advancing.",
        f"- Workspace mode: `{workspace_mode}`",
        "- Completed tasks in this phase:",
    ]
    for item in completed_items:
        shas = ", ".join(item.get("commits") or []) or "—"
        lines.append(f"  - `{item['id']}` ({item.get('title', '')}): {item.get('done', '—')} [commits: {shas}]")
    visual_blocks = [
        f"### {it['id']}\n{it['visual_checklist']}"
        for it in completed_items
        if str(it.get("visual_checklist") or "").strip()
    ]
    if visual_blocks:
        lines.extend(["", "## Visual verification checklist (browser)", *visual_blocks])
    if diff_summary.strip():
        lines.extend(["", "## Phase diff summary", diff_summary.strip()])
    lines.append("\nCheck cross-task coherence, tests/gates, and adherence to plan conventions.")
    return "\n".join(lines)


def _build_fix_prompt(
    *,
    plan_name: str,
    folder_for_worker: str,
    plugin_root: str,
    scope_label: str,
    task_id: str,
    task_file_rel: str,
    workspace_mode: str,
    round_num: int,
    max_rounds: int,
    issues: List[str],
    fix_instructions: str,
    unintegrated_commits: List[str],
    lang: str,
) -> str:
    issue_lines = "\n".join(f"- {it}" for it in issues) if issues else "- (see summary)"
    if lang == "pt-BR":
        pt_commands = os.path.join(plugin_root, "locales", "pt-BR", "COMMANDS.md") if plugin_root else ""
        commands_doc = pt_commands if pt_commands and os.path.isfile(pt_commands) else f"{plugin_root}/COMMANDS.md"
        lines = [
            f"Você está executando uma correção direcionada (rodada {round_num} de {max_rounds}) no plano `{plan_name}` (`{folder_for_worker}`).",
            f"Alvo: {scope_label}" + (f" (`{folder_for_worker}/{task_file_rel}`)" if task_file_rel else ""),
            "",
            "## Pendências apontadas pelo revisor",
            issue_lines,
        ]
        if fix_instructions.strip():
            lines.extend(["", "## Instruções do revisor", fix_instructions.strip()])
        lines.extend(
            [
                "",
                "## Regras de execução",
                f"- Leia `{folder_for_worker}/README.md` e `{commands_doc}` antes de rodar comandos literais.",
                "- Aplique apenas as correções necessárias, rode os testes/gates afetados e atualize o `## Log` da task.",
                "- Nunca execute `git push`, `git add -A`, `task.sh giveup` ou `task.sh reopen`.",
            ]
        )
        if workspace_mode == "share":
            if unintegrated_commits:
                lines.append(
                    f"- Em modo `share` (commits ainda não integrados no principal: {', '.join(unintegrated_commits)}), "
                    f"aplique primeiro esses commits no seu worktree (`git merge --ff-only {unintegrated_commits[-1]}` ou `git cherry-pick`), "
                    "faça a correção, faça commit com caminhos explícitos (`git add <arquivo>` e `git commit`), "
                    "e devolva `branch` e todos os hashes em `commits` (sem editar `MAP.md` nem `notes/run-*.md`)."
                )
            else:
                lines.append(
                    "- Em modo `share`, faça commit da correção com caminhos explícitos (`git add <arquivo>` e `git commit`), "
                    "sem `MAP.md` nem `notes/run-*.md`, devolvendo `branch` e os novos hashes em `commits`."
                )
        lines.append(
            f"- Retorne o resultado via ferramenta `finish` (schema `WORKER_RESULT_SCHEMA`, `task`: `{task_id}`)."
        )
        return "\n".join(lines) + "\n"

    lines = [
        f"You are executing a targeted fix pass (round {round_num} of {max_rounds}) on plan `{plan_name}` (`{folder_for_worker}`).",
        f"Target: {scope_label}" + (f" (`{folder_for_worker}/{task_file_rel}`)" if task_file_rel else ""),
        "",
        "## Reviewer issues",
        issue_lines,
    ]
    if fix_instructions.strip():
        lines.extend(["", "## Reviewer instructions", fix_instructions.strip()])
    lines.extend(
        [
            "",
            "## Execution rules",
            f"- Read `{folder_for_worker}/README.md` and `{plugin_root}/COMMANDS.md` before running literal commands.",
            "- Apply only the required fixes, run the affected tests/gates, and update the task `## Log`.",
            "- Never run `git push`, `git add -A`, `task.sh giveup`, or `task.sh reopen`.",
        ]
    )
    if workspace_mode == "share":
        if unintegrated_commits:
            lines.append(
                f"- In `share` mode (unintegrated commits: {', '.join(unintegrated_commits)}), "
                f"bring those commits into your worktree first (`git merge --ff-only {unintegrated_commits[-1]}` or `git cherry-pick`), "
                "apply the fix, commit with explicit paths (`git add <file>` and `git commit`), "
                "and return `branch` and chronological hashes in `commits` (do not touch `MAP.md` or `notes/run-*.md`)."
            )
        else:
            lines.append(
                "- In `share` mode, commit the fix using explicit paths (`git add <file>` and `git commit`), "
                "excluding `MAP.md` and `notes/run-*.md`, and return `branch` and the new hashes in `commits`."
            )
    lines.append(
        f"- Return your result via the `finish` tool (`WORKER_RESULT_SCHEMA`, `task`: `{task_id}`)."
    )
    return "\n".join(lines) + "\n"


def _resolve_journal_path(
    plan_dir: str,
    plan_rel: str,
    summary: Dict[str, Any],
    lang: str,
    parallel_limit: int,
    workspace_mode: str,
    decision_mode: str,
    explicit_journal: Optional[str],
    review_mode: str = "phase",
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
            with open(candidate, "r", encoding="utf-8") as fh:
                existing = fh.read()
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
                f"- {s['parallel']}: {parallel_limit} · {s['workspace']}: {workspace_mode} · {s['decisions_mode']}: {decision_mode} · {s['review_mode']}: {review_mode}",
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


def _append_journal_block(journal_path: str, lang: str, block: str) -> None:
    s = JOURNAL_STRINGS[lang]
    with open(journal_path, "r", encoding="utf-8") as fh:
        content = fh.read()
    if s["tasks"] not in content:
        content = content.rstrip("\n") + "\n\n" + s["tasks"]
    else:
        content = content.rstrip("\n")
    with open(journal_path, "w", encoding="utf-8") as fh:
        fh.write(content + "\n" + block.strip("\n") + "\n")


DECISION_MARKER = "[autopilot]"


def _mark_decision(decision: Any) -> str:
    """The decision with the [autopilot] marker in front: the journal reader splits a line at each marker."""
    text = str(decision).strip()
    if text in ("", "-", "—"):
        return ""
    if text.lower().startswith(DECISION_MARKER):
        return text
    return f"{DECISION_MARKER} {text}"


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
    review: str = "—",
    visual_note: str = "—",
) -> None:
    s = JOURNAL_STRINGS[lang]
    hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
    marked_decisions = [_mark_decision(d) for d in decisions]
    dec_text = "; ".join(d for d in marked_decisions if d) or "—"
    commits_text = ", ".join(commits) if commits else "—"
    canc_text = "; ".join(cancelled) if cancelled else "—"
    lines = [
        f"### {hhmm} {task_id} - {result_code}",
        f"- {s['tier']}: {tier} ({model})",
        f"- {s['done']}: {done or '—'}",
        f"- {s['decisions']}: {dec_text}",
        f"- {s['waiting']}: {waiting or '—'}",
        f"- {s['commits']}: {commits_text}",
        f"- {s['cancelled']}: {canc_text}",
        f"- {s['surprises']}: {surprises or '—'}",
        f"- {s['escalation']}: {escalation or '—'}",
    ]
    if review and review != "—":
        lines.append(f"- {s['review']}: {review}")
    if visual_note and visual_note != "—":
        lines.append(f"- {s['visual']}: {visual_note}")
    _append_journal_block(journal_path, lang, "\n".join(lines))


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


LOG_HASH_RE = re.compile(r"(?<![0-9A-Za-z])[0-9a-f]{7,40}(?![0-9A-Za-z])")


def _rewrite_log_hashes(text: str, pairs: List[Tuple[str, str]]) -> Tuple[str, int]:
    """Under `## Log`, every abbreviation (7+ characters) of an old hash becomes the same-length
    abbreviation of the new one. Returns the text and how many citations changed."""
    lines = text.split("\n")
    start = next((i for i, ln in enumerate(lines) if ln.rstrip() == "## Log"), -1)
    if start < 0 or not pairs:
        return text, 0
    count = 0

    def swap(match: "re.Match[str]") -> str:
        nonlocal count
        token = match.group(0)
        for old, new in pairs:
            if old != new and old.startswith(token):
                count += 1
                return new[: len(token)]
        return token

    for i in range(start + 1, len(lines)):
        lines[i] = LOG_HASH_RE.sub(swap, lines[i])
    return "\n".join(lines), count


def _relink_picked(
    repo_root: str,
    plan_name: str,
    task_paths: List[str],
    picked: List[str],
    label: str,
) -> List[str]:
    """After `picked` (worktree hashes, oldest first) were cherry-picked onto the plan branch, one
    after the other: returns the hashes they got there, and makes the `## Log` of each task file
    cite them (the worktree branch is deleted after the integration). The change is committed."""
    if not picked:
        return []
    rc, out, _ = _run_cmd(["git", "-C", repo_root, "rev-list", "--reverse", "-n", str(len(picked)), "HEAD"])
    new_shas = [ln.strip() for ln in out.splitlines() if ln.strip()] if rc == 0 else []
    if len(new_shas) != len(picked):
        return list(picked)
    pairs = [(old, new) for old, new in zip(picked, new_shas) if old != new]
    changed: List[str] = []
    for path in task_paths:
        try:
            with open(path, "r", encoding="utf-8") as fh:
                text = fh.read()
        except OSError:
            continue
        rewritten, count = _rewrite_log_hashes(text, pairs)
        if count == 0:
            continue
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(rewritten)
        changed.append(path)
    if changed:
        rc_add, _, _ = _run_cmd(["git", "-C", repo_root, "add", "--", *changed])
        if rc_add == 0:
            _run_cmd(["git", "-C", repo_root, "commit", "-m", f"{plan_name}: log hashes {label}", "--", *changed])
    return new_shas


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
    pending_resumes: Optional[Dict[str, Dict[str, Any]]] = None,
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

    # The tasks a pause held come first, back from their Next step once the fix closed.
    resumes = pending_resumes if pending_resumes is not None else {}
    for tid in list(resumes.keys()):
        if len(selected) >= parallel_limit:
            break
        task = by_id.get(tid) or resumes[tid]["task"]
        if task.get("status") != "in-progress" or task.get("paused"):
            if task.get("status") != "in-progress":
                resumes.pop(tid, None)
            continue
        selected.append((task, True))
        seen_ids.add(tid)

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
    folder_for_worker = plan_dir if os.path.isabs(plan_folder_arg) else plan_rel

    plan_meta = _read_plan_meta(plan_dir)
    plan_name = str(plan_meta.get("name") or os.path.basename(plan_dir))
    lang = _normalize_lang(plan_meta.get("language"))
    summary_script = _find_summary_script(plugin_root, repo_root)
    task_sh = os.path.join(plan_dir, "task.sh")
    map_sh = os.path.join(plan_dir, "map.sh")
    worker_template = _load_worker_template(plugin_root, lang)

    summary = _read_summary(summary_script, plan_dir)
    cfg = _parse_workflow_args(wf_args, plan_meta, summary)
    parallel_limit = cfg["parallel_limit"]
    workspace_mode = cfg["workspace_mode"]
    decision_mode = cfg["decision_mode"]
    review_mode = cfg["review_mode"]
    max_review_rounds = cfg["max_review_rounds"]
    max_waves = cfg["max_waves"]
    max_empty_waves = cfg["max_empty_waves"]
    smoke_command = cfg["smoke_command"]
    explicit_journal = cfg["explicit_journal"]
    transcript_path = cfg["transcript_path"]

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
        explicit_journal,
        review_mode=review_mode,
    )

    conv_id = str(globals().get("CONVERSATION_ID") or "")
    trajectory_cache: Optional[Dict[str, Any]] = None

    async def mine_failure_context(
        runtime_error: str = "",
        smoke_error: str = "",
    ) -> Tuple[str, str, Dict[str, Any]]:
        nonlocal trajectory_cache
        if trajectory_cache is None:
            traj_fn = globals().get("trajectory")
            if callable(traj_fn):
                try:
                    steps = await traj_fn(tools=["run_command"], last=20)
                    trajectory_cache = _extract_trajectory_errors(steps)
                except Exception as exc:
                    log(f"trajectory() mining failed: {exc}")
                    trajectory_cache = {"errors": [], "has_cleared": False, "cleared_indices": []}
            else:
                trajectory_cache = {"errors": [], "has_cleared": False, "cleared_indices": []}

        traj_errors = list(trajectory_cache.get("errors") or [])
        transcript_errors: List[Dict[str, Any]] = []
        if trajectory_cache.get("has_cleared") or not traj_errors or transcript_path:
            for t_path in _resolve_transcript_candidates(transcript_path, conv_id):
                found = _extract_transcript_errors(t_path)
                if found:
                    transcript_errors.extend(found)
                    break

        ctx = _format_failure_context(
            trajectory_errors=traj_errors,
            transcript_errors=transcript_errors,
            runtime_error=runtime_error,
            smoke_error=smoke_error,
            lang=lang,
        )
        note = _summarize_failure_for_journal(
            trajectory_errors=traj_errors,
            transcript_errors=transcript_errors,
            runtime_error=runtime_error,
        )
        return ctx, note, {
            "trajectory_errors": traj_errors,
            "transcript_errors": transcript_errors,
            "has_cleared": bool(trajectory_cache.get("has_cleared")),
        }

    phase_reviewers: Dict[str, Any] = {}
    phase_base_rev: Dict[str, str] = {}
    pending_phase_reviews: Dict[str, List[Dict[str, Any]]] = {}
    review_records: List[Dict[str, Any]] = []

    def get_phase_reviewer(phase_dir: str, active_summary: Dict[str, Any]) -> Any:
        if phase_dir not in phase_reviewers:
            ph_title = _phase_title(active_summary, phase_dir)
            phase_reviewers[phase_dir] = agent(
                prompt=_build_reviewer_system_prompt(
                    plan_name=plan_name,
                    folder_for_worker=folder_for_worker,
                    phase_dir=phase_dir,
                    phase_title=ph_title,
                    lang=lang,
                ),
                schema=REVIEWER_RESULT_SCHEMA,
                role=f"Reviewer {phase_dir}",
                type_name="self",
                workspace="inherit",
                model=_tier_model("senior"),
            )
        return phase_reviewers[phase_dir]

    def close_phase_reviewer(phase_dir: str) -> None:
        rv = phase_reviewers.pop(phase_dir, None)
        if rv is not None:
            del rv

    def _normalize_review_result(raw: Any) -> Dict[str, Any]:
        if not isinstance(raw, dict):
            msg = str(raw or "invalid reviewer response")
            return {"approved": False, "summary": msg, "issues": [msg], "fix_instructions": ""}
        issues = [str(x).strip() for x in (raw.get("issues") or []) if str(x).strip()]
        summary_txt = str(raw.get("summary") or "").strip() or ("ok" if raw.get("approved") else "issues found")
        return {
            "approved": bool(raw.get("approved")),
            "summary": summary_txt,
            "issues": issues,
            "fix_instructions": str(raw.get("fix_instructions") or "").strip(),
        }

    async def run_task_review_cycle(
        *,
        task_obj: Dict[str, Any],
        worker_payload: Dict[str, Any],
        commit_shas: List[str],
        branch_name: str,
        model_used: str,
        base_rev: str,
        active_summary: Dict[str, Any],
    ) -> Dict[str, Any]:
        tid = task_obj["id"]
        task_rel = task_obj["file"]
        task_abs = os.path.join(plan_dir, task_rel)
        phase_dir = _task_phase_dir(task_obj)
        reviewer = get_phase_reviewer(phase_dir, active_summary)

        task_text = ""
        if workspace_mode == "share" and commit_shas:
            task_text = _read_task_text_at_rev(repo_root, commit_shas[-1], os.path.join(plan_rel, task_rel))
        if not task_text and os.path.isfile(task_abs):
            with open(task_abs, "r", encoding="utf-8") as fh:
                task_text = fh.read()
        done_when = _extract_done_when_section(task_text, max_lines=100)
        visual_items = _extract_visual_verification_items(done_when)
        visual_ev = _extract_visual_evidence(task_text, worker_payload)
        visual_checklist = _build_visual_checklist_block(
            visual_items, visual_ev, lang=lang, for_worker=False
        )
        diff_summary = _collect_git_diff_summary(
            repo_root,
            workspace_mode=workspace_mode,
            commit_shas=commit_shas,
            base_rev=base_rev,
        )
        review_prompt = _build_task_review_prompt(
            task_id=tid,
            task_title=str(task_obj.get("title") or tid),
            task_file_rel=task_rel,
            folder_for_worker=folder_for_worker,
            done_when=done_when,
            worker_payload=worker_payload,
            workspace_mode=workspace_mode,
            commit_shas=commit_shas,
            branch_name=branch_name,
            diff_summary=diff_summary,
            lang=lang,
            visual_checklist=visual_checklist,
        )
        fix_branches: List[str] = []
        current_shas = list(commit_shas)
        fix_round = 0

        try:
            rev = _normalize_review_result(await reviewer(review_prompt, REVIEWER_RESULT_SCHEMA))
        except Exception as exc:
            err_msg = f"{type(exc).__name__}: {exc}"
            return {
                "approved": False,
                "rounds": 0,
                "summary": err_msg,
                "issues": [err_msg],
                "commits": current_shas,
                "fix_branches": fix_branches,
                "error": err_msg,
            }

        while not rev["approved"] and fix_round < max_review_rounds:
            fix_round += 1
            issues_for_fix = rev["issues"] or [rev["summary"]]
            fix_prompt = _build_fix_prompt(
                plan_name=plan_name,
                folder_for_worker=folder_for_worker,
                plugin_root=plugin_root,
                scope_label=f"task `{tid}`",
                task_id=tid,
                task_file_rel=task_rel,
                workspace_mode=workspace_mode,
                round_num=fix_round,
                max_rounds=max_review_rounds,
                issues=issues_for_fix,
                fix_instructions=rev["fix_instructions"],
                unintegrated_commits=current_shas if workspace_mode == "share" else [],
                lang=lang,
            )
            fix_model = _tier_model("senior") if fix_round >= 2 else model_used
            try:
                fix_raw = await agent(
                    prompt=fix_prompt,
                    schema=WORKER_RESULT_SCHEMA,
                    role=f"{tid} Fix {fix_round}",
                    type_name="self",
                    workspace=workspace_mode,
                    model=fix_model,
                )
                fix_payload = fix_raw if isinstance(fix_raw, dict) else {}
            except Exception as exc:
                err_msg = f"fix round {fix_round} failed: {type(exc).__name__}: {exc}"
                rev = {
                    "approved": False,
                    "summary": err_msg,
                    "issues": rev["issues"] + [err_msg],
                    "fix_instructions": "",
                }
                break

            if workspace_mode == "share":
                fix_branch = str(fix_payload.get("branch") or "").strip()
                if fix_branch and fix_branch != branch_name and fix_branch not in fix_branches:
                    fix_branches.append(fix_branch)
                fix_shas = _extract_commit_hashes(fix_payload.get("commits"), fix_branch, repo_root, base_rev)
                if not fix_shas:
                    rev = {
                        "approved": False,
                        "summary": f"fix round {fix_round} produced no commits in share mode",
                        "issues": rev["issues"] + ["fix pass produced no commits in share mode"],
                        "fix_instructions": "",
                    }
                    break
                current_shas = _merge_worker_and_fix_commits(current_shas, fix_shas, repo_root, base_rev)
            elif str(fix_payload.get("result") or "") in ("INTERRUPTED", "BLOCKED", "WAITING-ON-OWNER"):
                rev = {
                    "approved": False,
                    "summary": f"fix round {fix_round} returned {fix_payload.get('result')}",
                    "issues": rev["issues"] + [str(fix_payload.get("surprises") or fix_payload.get("result"))],
                    "fix_instructions": "",
                }
                break

            updated_diff = _collect_git_diff_summary(
                repo_root,
                workspace_mode=workspace_mode,
                commit_shas=current_shas,
                base_rev=base_rev,
            )
            updated_visual = ""
            if visual_items:
                updated_task_text = ""
                if workspace_mode == "share" and current_shas:
                    updated_task_text = _read_task_text_at_rev(
                        repo_root, current_shas[-1], os.path.join(plan_rel, task_rel)
                    )
                if not updated_task_text and os.path.isfile(task_abs):
                    with open(task_abs, "r", encoding="utf-8") as fh:
                        updated_task_text = fh.read()
                updated_ev = _extract_visual_evidence(updated_task_text, fix_payload)
                updated_visual = _build_visual_checklist_block(
                    visual_items, updated_ev, lang=lang, for_worker=False
                )
            followup_prompt = _build_followup_review_prompt(
                scope_label=f"task `{tid}`",
                round_num=fix_round,
                fix_payload=fix_payload,
                commit_shas=current_shas,
                diff_summary=updated_diff,
                lang=lang,
                visual_checklist=updated_visual,
            )
            try:
                rev = _normalize_review_result(await reviewer(followup_prompt, REVIEWER_RESULT_SCHEMA))
            except Exception as exc:
                err_msg = f"{type(exc).__name__}: {exc}"
                return {
                    "approved": False,
                    "rounds": fix_round,
                    "summary": err_msg,
                    "issues": rev["issues"] + [err_msg],
                    "commits": current_shas,
                    "fix_branches": fix_branches,
                    "error": err_msg,
                }

        return {
            "approved": rev["approved"],
            "rounds": fix_round,
            "summary": rev["summary"],
            "issues": rev["issues"],
            "commits": current_shas,
            "fix_branches": fix_branches,
            "error": "",
        }

    skipped_ids: Set[str] = set()
    escalated_ids: Set[str] = set()
    pending_escalations: Dict[str, Dict[str, Any]] = {}
    launched_records: List[Dict[str, Any]] = []
    integrated_commits: List[str] = []
    conflicts: List[Dict[str, Any]] = []
    waiting_on_owner: List[Dict[str, str]] = []
    regressions: List[Dict[str, Any]] = []
    visual_verifications: List[Dict[str, Any]] = []
    empty_waves = 0
    stop_status = "completed_reachable"

    # pause: fix -> {fix, fix_file, kind, paused, ours, reverify, reporter, marker, state}
    pauses: Dict[str, Dict[str, Any]] = {}
    paused_by: Dict[str, Set[str]] = {}
    pending_resumes: Dict[str, Dict[str, Any]] = {}
    paused_branches: Dict[str, str] = {}
    completed_commits: Dict[str, List[str]] = {}
    launched_ids: Set[str] = set()
    outside_records: List[Dict[str, str]] = []
    wave_pause_info: Dict[str, Dict[str, Any]] = {}

    def pause_note(lines: List[str]) -> None:
        _append_journal_block(journal_path, lang, "\n".join([""] + lines))

    def register_pause(
        *, fix: str, fix_file: str, kind: str, ids: List[str], reporter: str, reverify: List[str], marker: bool
    ) -> Dict[str, Any]:
        """Only the tasks this run launched are relaunched; the others resume in their own session."""
        old = pauses.get(fix) or {}
        all_ids = list(dict.fromkeys(list(old.get("paused") or []) + ids))
        p = {
            "fix": fix,
            "fix_file": fix_file or old.get("fix_file", ""),
            "kind": old.get("kind") or kind,
            "paused": all_ids,
            "ours": [tid for tid in all_ids if tid in launched_ids],
            "reverify": list(dict.fromkeys(list(old.get("reverify") or []) + reverify)),
            "reporter": old.get("reporter") or reporter,
            "marker": bool(marker or old.get("marker")),
            "state": "open" if all_ids else "none",
        }
        pauses[fix] = p
        for tid in p["ours"]:
            paused_by.setdefault(tid, set()).add(fix)
            pending_resumes.pop(tid, None)
        return p

    def apply_break(reporter: str, brk: Dict[str, Any], stopped: bool) -> Dict[str, Any]:
        """Runs as soon as the worker that found the break ends, while the others still run: the
        hook reads `.pause` on their next step. A reporter that did not complete is paused by its
        fix: not relaunched as a failure, it comes back when the fix closes."""
        res = _pause_for_break(plan_dir, reporter, brk, stopped=stopped)
        if workspace_mode == "share" and res["touched"]:
            _commit_plan_files(repo_root, res["touched"], f"{plan_name}: pause for {res['fix']}")
        register_pause(
            fix=res["fix"], fix_file=res["fix_file"], kind="contract", ids=res["paused"] + res["waiting"],
            reporter=reporter, reverify=[], marker=res["marker"],
        )
        return res

    def finish_break(res: Dict[str, Any]) -> None:
        """After the reporter's commits are integrated: the reverify subtasks of the done tasks."""
        created, paths = _create_reverify_subtasks(plan_dir, res, lang=lang, folder=folder_for_worker)
        if workspace_mode == "share" and paths:
            _commit_plan_files(repo_root, paths, f"{plan_name}: reverify against {res['fix']}")
        p = pauses.get(res["fix"])
        if p is not None:
            p["reverify"] = list(dict.fromkeys(p["reverify"] + created))
        s_p = JOURNAL_STRINGS[lang]
        paused_ids = res["paused"] + res.get("waiting", [])
        others = [tid for tid in paused_ids if tid not in launched_ids]
        hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
        lines = [
            s_p["pause_heading"].format(hhmm=hhmm, fix=res["fix"]),
            f"- {s_p['paused']}: {', '.join(paused_ids) or '—'}",
            f"- {s_p['reverify']}: {', '.join(created) or '—'}",
        ]
        if others:
            lines.append(f"- {s_p['surprises']}: {', '.join(others)} not launched by this run: resumed by their own session")
        pause_note(lines)

    def reverify_completed(tid: str) -> str:
        """A paused task that completed on the contract before the fix gets the reverify subtask a
        done task gets. Returns the text for its surprises."""
        made: List[str] = []
        unchecked: List[str] = []
        for fix in sorted(paused_by.get(tid) or []):
            p = pauses.get(fix) or {}
            if p.get("kind") != "contract":
                continue
            created, paths = _create_reverify_subtasks(
                plan_dir, {"fix": fix, "fix_file": p.get("fix_file", ""), "reporter": p.get("reporter", ""), "done": [tid]},
                lang=lang, folder=folder_for_worker,
            )
            if workspace_mode == "share" and paths:
                _commit_plan_files(repo_root, paths, f"{plan_name}: reverify against {fix}")
            if created:
                p["reverify"] = list(dict.fromkeys(list(p.get("reverify") or []) + created))
                made.append(f"{fix}: reverify {', '.join(created)}")
            else:
                unchecked.append(fix)
        parts = [f"completed while paused by {m}" for m in made]
        if unchecked:
            parts.append(f"completed while paused: not checked against {', '.join(unchecked)}")
        return "; ".join(parts) or f"completed while paused: not checked against {', '.join(sorted(paused_by.get(tid) or []))}"

    def apply_outside(tid: str, asks: List[str], stopped: bool) -> None:
        records, touched = _give_outside_requests(
            plan_dir, tid, asks, stopped=stopped, lang=lang, folder=folder_for_worker
        )
        if workspace_mode == "share" and touched:
            _commit_plan_files(repo_root, touched, f"{plan_name}: requests outside the Owns of {tid}")
        s_o = JOURNAL_STRINGS[lang]
        hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
        lines = [s_o["outside_heading"].format(hhmm=hhmm, tid=tid)]
        for rec in records:
            outside_records.append(rec)
            if rec["subtask"]:
                lines.append(f"- {rec['request']} → {rec['subtask']} ({rec['owner']})")
                if stopped:
                    register_pause(
                        fix=rec["subtask"], fix_file=rec.get("file", ""), kind="outside", ids=[tid],
                        reporter=tid, reverify=[], marker=False,
                    )
            else:
                action = f"give the request outside the Owns of {tid} to a task: {rec['request']} ({rec['why']})"
                waiting_on_owner.append({"id": tid, "action": action})
                lines.append(f"- {rec['request']} → {s_o['waiting']}: {rec['why']}")
        pause_note(lines)

    def resume_pauses() -> None:
        """At the start of a wave: a pause whose fix is done ends; its paused tasks of this run come
        back from their Next step (share: their leftover worktree rebased onto the fix first)."""
        for p in pauses.values():
            if p["state"] != "open":
                continue
            fix_path = _find_task_file(plan_dir, p["fix"])
            if not fix_path or _read_task_header(fix_path).get("Status") != "done":
                continue
            with open(fix_path, "r", encoding="utf-8") as fh:
                fix_text = fh.read()
            hashes, files = _fix_hashes_and_files(repo_root, completed_commits.get(p["fix"], []), fix_text)
            if p["marker"]:
                _remove_pause_line(plan_dir, p["fix"])
            p["state"] = "resumed"
            info = {
                "kind": p["kind"],
                "fix": p["fix"],
                "hashes": hashes,
                "files": files or [f"{folder_for_worker}/{os.path.relpath(fix_path, plan_dir).replace(os.sep, '/')}"],
            }
            s_r = JOURNAL_STRINGS[lang]
            hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
            lines = [s_r["pause_end_heading"].format(hhmm=hhmm, fix=p["fix"])]
            for tid in p["ours"]:
                waits = paused_by.get(tid)
                if waits is None:
                    continue
                waits.discard(p["fix"])
                if waits:
                    continue
                paused_by.pop(tid, None)
                if workspace_mode == "share":
                    ok_rb, detail = _rebase_paused_worktree(repo_root, paused_branches.get(tid, ""))
                    if not ok_rb:
                        skipped_ids.add(tid)
                        action = (
                            f"rebase {paused_branches.get(tid)} onto the plan branch ({detail}), "
                            f"then relaunch {tid} from its Next step"
                        )
                        task_path = _find_task_file(plan_dir, tid)
                        if task_path:
                            _append_waiting_on_owner(task_path, lang, action)
                        waiting_on_owner.append({"id": tid, "action": action})
                        lines.append(f"- {tid}: {s_r['waiting']}: {action}")
                        continue
                task_obj = task_by_id.get(tid) or {"id": tid, "status": "in-progress"}
                pending_resumes[tid] = {"task": task_obj, "pause": info}
                lines.append(f"- {tid}: {s_r['session_next'].format(tid=tid)}")
            pause_note(lines)

    task_by_id: Dict[str, Dict[str, Any]] = {}

    def read_task_snapshot(task_rel_path: str, shas: List[str]) -> str:
        if workspace_mode == "share" and shas:
            committed = _read_task_text_at_rev(repo_root, shas[-1], os.path.join(plan_rel, task_rel_path))
            if committed:
                return committed
        abs_path = os.path.join(plan_dir, task_rel_path)
        if os.path.isfile(abs_path):
            with open(abs_path, "r", encoding="utf-8") as fh:
                return fh.read()
        return ""

    async def run_phase_review_cycle(
        phase_dir: str,
        items: List[Dict[str, Any]],
        active_summary: Dict[str, Any],
    ) -> None:
        if not items:
            return
        reviewer = get_phase_reviewer(phase_dir, active_summary)
        ph_title = _phase_title(active_summary, phase_dir)
        phase_shas = [sha for it in items for sha in (it.get("commits") or [])]
        ph_base = phase_base_rev.get(phase_dir, "")
        diff_summary = _collect_git_diff_summary(
            repo_root,
            workspace_mode=workspace_mode,
            commit_shas=phase_shas,
            base_rev=ph_base,
        )
        review_prompt = _build_phase_review_prompt(
            phase_dir=phase_dir,
            phase_title=ph_title,
            completed_items=items,
            workspace_mode=workspace_mode,
            diff_summary=diff_summary,
            lang=lang,
        )
        fix_round = 0
        fix_commits: List[str] = []
        rev_error = ""

        try:
            rev = _normalize_review_result(await reviewer(review_prompt, REVIEWER_RESULT_SCHEMA))
        except Exception as exc:
            rev_error = f"{type(exc).__name__}: {exc}"
            rev = {"approved": False, "summary": rev_error, "issues": [rev_error], "fix_instructions": ""}

        while not rev["approved"] and not rev_error and fix_round < max_review_rounds:
            fix_round += 1
            anchor_id = items[-1]["id"]
            anchor_file = items[-1]["file"]
            issues_for_fix = rev["issues"] or [rev["summary"]]
            fix_prompt = _build_fix_prompt(
                plan_name=plan_name,
                folder_for_worker=folder_for_worker,
                plugin_root=plugin_root,
                scope_label=f"phase `{phase_dir}` ({ph_title})",
                task_id=anchor_id,
                task_file_rel=anchor_file,
                workspace_mode=workspace_mode,
                round_num=fix_round,
                max_rounds=max_review_rounds,
                issues=issues_for_fix,
                fix_instructions=rev["fix_instructions"],
                unintegrated_commits=[],
                lang=lang,
            )
            fix_base_rev = ""
            if workspace_mode == "share":
                _, rev_out, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "HEAD"])
                fix_base_rev = rev_out.strip()
            try:
                fix_raw = await agent(
                    prompt=fix_prompt,
                    schema=WORKER_RESULT_SCHEMA,
                    role=f"Phase {phase_dir} Fix {fix_round}",
                    type_name="self",
                    workspace=workspace_mode,
                    model=_tier_model("senior"),
                )
                fix_payload = fix_raw if isinstance(fix_raw, dict) else {}
            except Exception as exc:
                rev_error = f"phase fix round {fix_round} failed: {type(exc).__name__}: {exc}"
                rev = {
                    "approved": False,
                    "summary": rev_error,
                    "issues": rev["issues"] + [rev_error],
                    "fix_instructions": "",
                }
                break

            if workspace_mode == "share":
                fix_branch = str(fix_payload.get("branch") or "").strip()
                new_shas = _extract_commit_hashes(fix_payload.get("commits"), fix_branch, repo_root, fix_base_rev)
                if not new_shas:
                    rev = {
                        "approved": False,
                        "summary": f"phase fix round {fix_round} produced no commits in share mode",
                        "issues": rev["issues"] + ["phase fix produced no commits in share mode"],
                        "fix_instructions": "",
                    }
                    break
                ok_cp, done_shas, conflicted_files, cp_err = _cherry_pick_commits(repo_root, new_shas)
                phase_abs = os.path.join(plan_dir, phase_dir)
                phase_tasks = sorted(
                    os.path.join(phase_abs, fn)
                    for fn in (os.listdir(phase_abs) if os.path.isdir(phase_abs) else [])
                    if fn.endswith(".md") and fn != "PHASE.md"
                )
                done_shas = _relink_picked(repo_root, plan_name, phase_tasks, done_shas, phase_dir)
                integrated_commits.extend(done_shas)
                fix_commits.extend(done_shas)
                if not ok_cp:
                    pending_ref = fix_branch or ", ".join(new_shas)
                    action = JOURNAL_STRINGS[lang]["waiting_conflict"].format(ref=pending_ref)
                    conflicts.append(
                        {
                            "id": f"phase:{phase_dir}",
                            "branch": fix_branch,
                            "commits": new_shas,
                            "conflicted_files": conflicted_files,
                            "error": cp_err,
                        }
                    )
                    waiting_on_owner.append({"id": phase_dir, "action": action})
                    rev = {
                        "approved": False,
                        "summary": action,
                        "issues": rev["issues"] + [action],
                        "fix_instructions": "",
                    }
                    break
                _cleanup_worktree(repo_root, fix_branch)
                phase_shas.extend(done_shas)

            updated_diff = _collect_git_diff_summary(
                repo_root,
                workspace_mode=workspace_mode,
                commit_shas=phase_shas,
                base_rev=ph_base,
            )
            followup_prompt = _build_followup_review_prompt(
                scope_label=f"phase `{phase_dir}`",
                round_num=fix_round,
                fix_payload=fix_payload,
                commit_shas=phase_shas,
                diff_summary=updated_diff,
                lang=lang,
            )
            try:
                rev = _normalize_review_result(await reviewer(followup_prompt, REVIEWER_RESULT_SCHEMA))
            except Exception as exc:
                rev_error = f"{type(exc).__name__}: {exc}"
                rev = {
                    "approved": False,
                    "summary": rev_error,
                    "issues": rev["issues"] + [rev_error],
                    "fix_instructions": "",
                }
                break

        s = JOURNAL_STRINGS[lang]
        hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
        if rev_error:
            verdict_txt = s["review_error"].format(error=rev_error)
        elif rev["approved"] and fix_round > 0:
            verdict_txt = s["review_approved_after_fix"].format(rounds=fix_round, summary=rev["summary"])
        elif rev["approved"]:
            verdict_txt = s["review_approved"].format(summary=rev["summary"])
        else:
            verdict_txt = s["review_rejected"].format(rounds=fix_round, summary=rev["summary"])

        note_lines = [
            "",
            s["phase_review_heading"].format(hhmm=hhmm, phase=phase_dir),
            f"- {s['review']}: {verdict_txt}",
            f"- {s['commits']}: {', '.join(fix_commits) if fix_commits else '—'}",
        ]
        if not rev["approved"]:
            issues_str = "; ".join(rev["issues"] or [rev["summary"]])
            action = s["waiting_phase_review"].format(phase=phase_dir, issues=issues_str)
            waiting_on_owner.append({"id": phase_dir, "action": action})
            note_lines.append(f"- {s['waiting']}: {action}")
        _append_journal_block(journal_path, lang, "\n".join(note_lines))

        review_records.append(
            {
                "scope": "phase",
                "phase": phase_dir,
                "tasks": [it["id"] for it in items],
                "approved": rev["approved"],
                "rounds": fix_round,
                "summary": rev["summary"],
                "issues": rev["issues"],
                "fix_commits": fix_commits,
            }
        )

    for wave_idx in range(1, max_waves + 1):
        summary = _read_summary(summary_script, plan_dir)
        for t_sum in summary.get("tasks", []):
            if isinstance(t_sum, dict) and t_sum.get("id"):
                task_by_id[t_sum["id"]] = t_sum
        # pause: a fix that closed lets its paused tasks resume in this wave.
        if any(p["state"] == "open" for p in pauses.values()):
            resume_pauses()
            summary = _read_summary(summary_script, plan_dir)
        wave_items = _select_wave(
            summary,
            parallel_limit=parallel_limit,
            workspace_mode=workspace_mode,
            decision_mode=decision_mode,
            skipped_ids=skipped_ids,
            pending_escalations=pending_escalations,
            pending_resumes=pending_resumes,
        )
        if not wave_items:
            empty_waves += 1
            if empty_waves >= max_empty_waves:
                break
            continue
        empty_waves = 0

        phase(f"Wave {wave_idx}: {', '.join(t['id'] for t, _ in wave_items)}")
        claimed_wave: List[Tuple[Dict[str, Any], bool, str, str, str, str]] = []

        for task, is_resume in wave_items:
            tid = task["id"]
            task_rel = task["file"]
            task_abs = os.path.join(plan_dir, task_rel)
            orig_tier = task.get("tier") or "senior"
            resume_info = pending_resumes.pop(tid, None) if is_resume else None
            esc_info = pending_escalations.pop(tid, None) if is_resume and resume_info is None else None
            wave_pause_info.pop(tid, None)

            if is_resume:
                if resume_info is not None:
                    # A relaunch after a pause keeps the model it had: it does not spend the escalation.
                    wave_pause_info[tid] = resume_info["pause"]
                    model = _tier_model("senior" if tid in escalated_ids else orig_tier)
                else:
                    model = _tier_model("senior")
                    escalated_ids.add(tid)
                if workspace_mode == "share":
                    rc_st, out_st, _ = _run_cmd(["git", "-C", repo_root, "status", "--porcelain", "--", os.path.join(plan_rel, task_rel)])
                    if rc_st == 0 and out_st.strip():
                        _run_cmd(["git", "-C", repo_root, "add", "--", os.path.join(plan_rel, task_rel)])
                        _run_cmd(["git", "-C", repo_root, "commit", "-m", f"{plan_name}: update next step {tid}", "--", os.path.join(plan_rel, task_rel)])
            else:
                # The conductor claims for a worker (--run). Scripts older than version 27 refuse
                # the option with the usage line and claim nothing, so the plain claim follows;
                # any other refusal is refused again by the plain claim.
                rc_claim, _, err_claim = _run_cmd(["sh", task_sh, "claim", tid, "--run"])
                if rc_claim != 0:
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
                launched_ids.add(tid)

            escalation_note = esc_info["reason"] if esc_info else ""
            failure_ctx = esc_info.get("failure_context", "") if esc_info else ""
            claimed_wave.append((task, is_resume, model, escalation_note, orig_tier, failure_ctx))

        if stop_status == "blocked_git_commit" or not claimed_wave:
            break

        base_rev = ""
        if workspace_mode == "share":
            _, rev_out, _ = _run_cmd(["git", "-C", repo_root, "rev-parse", "HEAD"])
            base_rev = rev_out.strip()
            for task_obj, *_ in claimed_wave:
                ph_dir = _task_phase_dir(task_obj)
                if ph_dir not in phase_base_rev:
                    phase_base_rev[ph_dir] = base_rev

        async def run_task_item(entry: Tuple[Dict[str, Any], bool, str, str, str, str]) -> Dict[str, Any]:
            task_obj, is_resume_flag, model_name, esc_reason, orig_tier_val, failure_ctx_val = entry
            tid_val = task_obj["id"]
            task_text_pre = read_task_snapshot(task_obj["file"], [])
            visual_items = _extract_visual_verification_items(
                _extract_done_when_section(task_text_pre, max_lines=100)
            )
            prompt = _build_worker_prompt(
                worker_template,
                plan_name=plan_name,
                folder_for_worker=folder_for_worker,
                plugin_root=plugin_root,
                task_id=tid_val,
                task_file_rel=task_obj["file"],
                decision_mode=decision_mode,
                workspace_mode=workspace_mode,
                resume=is_resume_flag,
                lang=lang,
                failure_context=failure_ctx_val,
                visual_items=visual_items,
                pause=wave_pause_info.get(tid_val),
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
                payload = payload if isinstance(payload, dict) else {}
                # pause: applied here, while the other workers of the wave still run.
                brk, _ = _read_contract_fields(payload)
                pause_res = None
                if brk:
                    try:
                        stopped = str(payload.get("result") or "").strip() != "COMPLETED"
                        pause_res = apply_break(tid_val, brk, stopped)
                    except Exception as pause_exc:  # the worker's result stands; the owner applies the pause
                        log(f"pause for {brk['fix']} not applied: {pause_exc}")
                        waiting_on_owner.append({
                            "id": brk["fix"],
                            "action": f"apply the pause of {brk['fix']} by hand: add it to the Blocked by of the tasks in progress among {', '.join(brk['affects']) or 'its dependents'}, and write the line \"{brk['fix']} <IDs> -\" in {folder_for_worker}/{PAUSE_MARKER}",
                        })
                return {
                    "task": task_obj,
                    "is_resume": is_resume_flag,
                    "model": model_name,
                    "orig_tier": orig_tier_val,
                    "esc_reason": esc_reason,
                    "visual_items": visual_items,
                    "ok": True,
                    "payload": payload,
                    "pause": pause_res,
                    "error": "",
                }
            except Exception as exc:
                return {
                    "task": task_obj,
                    "is_resume": is_resume_flag,
                    "model": model_name,
                    "orig_tier": orig_tier_val,
                    "esc_reason": esc_reason,
                    "visual_items": visual_items,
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
            phase_dir = _task_phase_dir(task_obj)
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
                if tid in paused_by:
                    # A paused worker that ended badly still waits for its fix: no escalation.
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
                        surprises=f"paused until {', '.join(sorted(paused_by[tid]))} closes; {err_txt}",
                        escalation=escalation_log,
                    )
                elif tid not in escalated_ids and orig_tier != "senior":
                    failure_ctx, failure_note, _ = await mine_failure_context(runtime_error=err_txt)
                    esc_reason = failure_note or err_txt
                    pending_escalations[tid] = {
                        "task": task_obj,
                        "reason": esc_reason,
                        "failure_context": failure_ctx,
                    }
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
                        surprises=esc_reason,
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
            contract_break, outside_owns = _read_contract_fields(payload)
            commit_shas: List[str] = []
            review_note = "—"

            if workspace_mode == "share":
                commit_shas = _extract_commit_hashes(payload.get("commits"), branch_name, repo_root, base_rev)
                if res_code == "COMPLETED" and not commit_shas:
                    res_code = "INTERRUPTED"
                    surprises_txt = (
                        f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                    ) + "COMPLETED in share mode without commits"
                elif res_code == "COMPLETED" and commit_shas and review_mode == "task":
                    rev_text = _read_task_text_at_rev(
                        repo_root,
                        commit_shas[-1],
                        os.path.join(plan_rel, task_obj["file"]),
                    )
                    if rev_text:
                        rev_status = _read_task_header_from_text(rev_text).get("Status", "")
                        if rev_status and rev_status != "done":
                            res_code = "INTERRUPTED"
                            surprises_txt = (
                                f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                            ) + f"worker returned COMPLETED but Status in commit is {rev_status}"

                if res_code == "COMPLETED" and commit_shas and review_mode == "task":
                    rev_outcome = await run_task_review_cycle(
                        task_obj=task_obj,
                        worker_payload=payload,
                        commit_shas=commit_shas,
                        branch_name=branch_name,
                        model_used=model_used,
                        base_rev=base_rev,
                        active_summary=summary,
                    )
                    commit_shas = rev_outcome["commits"]
                    review_records.append(
                        {
                            "scope": "task",
                            "phase": phase_dir,
                            "task": tid,
                            "approved": rev_outcome["approved"],
                            "rounds": rev_outcome["rounds"],
                            "summary": rev_outcome["summary"],
                            "issues": rev_outcome["issues"],
                            "commits": commit_shas,
                        }
                    )
                    s_msg = JOURNAL_STRINGS[lang]
                    if rev_outcome["error"]:
                        review_note = s_msg["review_error"].format(error=rev_outcome["error"])
                    elif rev_outcome["approved"] and rev_outcome["rounds"] > 0:
                        review_note = s_msg["review_approved_after_fix"].format(
                            rounds=rev_outcome["rounds"],
                            summary=rev_outcome["summary"],
                        )
                    elif rev_outcome["approved"]:
                        review_note = s_msg["review_approved"].format(summary=rev_outcome["summary"])
                    else:
                        review_note = s_msg["review_rejected"].format(
                            rounds=rev_outcome["rounds"],
                            summary=rev_outcome["summary"],
                        )

                    if not rev_outcome["approved"]:
                        skipped_ids.add(tid)
                        issues_str = "; ".join(rev_outcome["issues"] or [rev_outcome["summary"]])
                        action = s_msg["waiting_review"].format(tid=tid, issues=issues_str)
                        _append_waiting_on_owner(task_abs, lang, action)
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
                            commits=commit_shas,
                            cancelled=cancelled_list,
                            surprises=f"review rejected before integration: {issues_str}",
                            escalation=escalation_log,
                            review=review_note,
                        )
                        launched_records.append(
                            {
                                "id": tid,
                                "result": "REVIEW-REJECTED",
                                "model": model_used,
                                "commits": commit_shas,
                                "branch": branch_name,
                            }
                        )
                        continue

                    ok_cp, done_shas, conflicted_files, cp_err = _cherry_pick_commits(repo_root, commit_shas)
                    # The plan branch gave the commits new hashes: the log, the journal and the result cite those.
                    done_shas = _relink_picked(repo_root, plan_name, [task_abs], done_shas, tid)
                    integrated_commits.extend(done_shas)
                    if done_shas:
                        integrated_in_wave.append((tid, done_shas))
                    if not ok_cp:
                        skipped_ids.add(tid)
                        pending_ref = branch_name or ", ".join(commit_shas)
                        action = s_msg["waiting_conflict"].format(ref=pending_ref)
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
                            review=review_note,
                        )
                        launched_records.append({"id": tid, "result": "CONFLICT", "model": model_used})
                        continue
                    _cleanup_worktree(repo_root, branch_name)
                    for fix_br in rev_outcome["fix_branches"]:
                        _cleanup_worktree(repo_root, fix_br)
                    commit_shas = done_shas
                elif commit_shas:
                    ok_cp, done_shas, conflicted_files, cp_err = _cherry_pick_commits(repo_root, commit_shas)
                    # The plan branch gave the commits new hashes: the log, the journal and the result cite those.
                    done_shas = _relink_picked(repo_root, plan_name, [task_abs], done_shas, tid)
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
                    commit_shas = done_shas

            hdr = _read_task_header(task_abs)
            actual_status = hdr.get("Status", "")
            if res_code == "COMPLETED" and actual_status != "done":
                res_code = "INTERRUPTED"
                surprises_txt = (
                    f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                ) + f"worker returned COMPLETED but Status is {actual_status or 'unknown'}"

            # pause: the reverify subtasks need the reporter's work integrated (share); a request
            # outside the Owns becomes a subtask, and the asker that did not complete waits for it.
            if outcome.get("pause"):
                finish_break(outcome["pause"])
            if outside_owns:
                apply_outside(tid, outside_owns, stopped=res_code != "COMPLETED")
            paused_now = False
            if res_code == "COMPLETED":
                completed_commits[tid] = commit_shas or _extract_commit_hashes(payload.get("commits"), "", repo_root, "")
                if tid in paused_by:
                    surprises_txt = (
                        f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                    ) + reverify_completed(tid)
                    paused_by.pop(tid, None)
            elif tid in paused_by:
                paused_now = True
                paused_branches[tid] = branch_name
                surprises_txt = (
                    f"{surprises_txt}; " if surprises_txt not in ("", "—") else ""
                ) + f"paused until {', '.join(sorted(paused_by[tid]))} closes"

            if workspace_mode == "inherit" and res_code == "COMPLETED" and review_mode == "task":
                rev_outcome = await run_task_review_cycle(
                    task_obj=task_obj,
                    worker_payload=payload,
                    commit_shas=[],
                    branch_name="",
                    model_used=model_used,
                    base_rev="",
                    active_summary=summary,
                )
                review_records.append(
                    {
                        "scope": "task",
                        "phase": phase_dir,
                        "task": tid,
                        "approved": rev_outcome["approved"],
                        "rounds": rev_outcome["rounds"],
                        "summary": rev_outcome["summary"],
                        "issues": rev_outcome["issues"],
                        "commits": [],
                    }
                )
                s_msg = JOURNAL_STRINGS[lang]
                if rev_outcome["error"]:
                    review_note = s_msg["review_error"].format(error=rev_outcome["error"])
                elif rev_outcome["approved"] and rev_outcome["rounds"] > 0:
                    review_note = s_msg["review_approved_after_fix"].format(
                        rounds=rev_outcome["rounds"],
                        summary=rev_outcome["summary"],
                    )
                elif rev_outcome["approved"]:
                    review_note = s_msg["review_approved"].format(summary=rev_outcome["summary"])
                else:
                    review_note = s_msg["review_rejected"].format(
                        rounds=rev_outcome["rounds"],
                        summary=rev_outcome["summary"],
                    )
                if not rev_outcome["approved"]:
                    skipped_ids.add(tid)
                    issues_str = "; ".join(rev_outcome["issues"] or [rev_outcome["summary"]])
                    action = s_msg["waiting_review"].format(tid=tid, issues=issues_str)
                    _append_waiting_on_owner(task_abs, lang, action)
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
                        commits=[],
                        cancelled=cancelled_list,
                        surprises=f"review rejected: {issues_str}",
                        escalation=escalation_log,
                        review=review_note,
                    )
                    launched_records.append({"id": tid, "result": "REVIEW-REJECTED", "model": model_used})
                    continue

            visual_items = list(outcome.get("visual_items") or [])
            task_text_after = read_task_snapshot(task_obj["file"], commit_shas)
            if not visual_items and task_text_after:
                visual_items = _extract_visual_verification_items(
                    _extract_done_when_section(task_text_after, max_lines=100)
                )
            visual_ev = (
                _extract_visual_evidence(task_text_after, payload)
                if visual_items
                else {"screenshots": [], "notes": [], "has_evidence": False}
            )
            visual_checklist = (
                _build_visual_checklist_block(visual_items, visual_ev, lang=lang, for_worker=False)
                if visual_items
                else ""
            )
            visual_note = _format_visual_journal_note(visual_items, visual_ev, lang)
            if visual_items and res_code == "COMPLETED":
                visual_verifications.append(
                    {
                        "task": tid,
                        "items": visual_items,
                        "screenshots": visual_ev["screenshots"],
                        "notes": visual_ev["notes"],
                        "has_evidence": visual_ev["has_evidence"],
                    }
                )

            if res_code == "COMPLETED":
                skipped_ids.add(tid)
                if review_mode == "phase":
                    pending_phase_reviews.setdefault(phase_dir, []).append(
                        {
                            "id": tid,
                            "title": str(task_obj.get("title") or tid),
                            "file": task_obj["file"],
                            "done": done_txt,
                            "commits": list(commit_shas),
                            "visual_checklist": visual_checklist,
                        }
                    )
            elif paused_now:
                # Waits for its fix, not for the owner; relaunched from its Next step when the fix closes.
                waiting_txt = ""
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
                    raw_reason = f"{res_code}: {surprises_txt}"
                    failure_ctx, failure_note, _ = await mine_failure_context(runtime_error=raw_reason)
                    if failure_note:
                        surprises_txt = failure_note
                    pending_escalations[tid] = {
                        "task": task_obj,
                        "reason": failure_note or raw_reason,
                        "failure_context": failure_ctx,
                    }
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
                waiting=waiting_txt or ("—" if res_code == "COMPLETED" or paused_now else str(payload.get("next_step") or "—")),
                commits=commit_shas,
                cancelled=cancelled_list,
                surprises=surprises_txt,
                escalation=escalation_log,
                review=review_note,
                visual_note=visual_note,
            )
            record_item: Dict[str, Any] = {
                "id": tid,
                "result": res_code,
                "model": model_used,
                "commits": commit_shas,
                "branch": branch_name,
            }
            if contract_break:
                record_item["contract_break"] = contract_break
            if outside_owns:
                record_item["outside_owns"] = outside_owns
            if visual_items:
                record_item["visual_verification"] = {
                    "items": visual_items,
                    "screenshots": visual_ev["screenshots"],
                    "notes": visual_ev["notes"],
                    "has_evidence": visual_ev["has_evidence"],
                }
            launched_records.append(record_item)

        _run_cmd(["sh", map_sh])

        if workspace_mode == "share" and len(integrated_in_wave) >= 2 and smoke_command:
            ok_smoke, smoke_err = _run_smoke_command(smoke_command, repo_root)
            if not ok_smoke:
                all_shas = [sha for _, shas in integrated_in_wave for sha in shas]
                failure_ctx, failure_note, failure_meta = await mine_failure_context(
                    runtime_error=smoke_err,
                    smoke_error=smoke_err,
                )
                reg_action = JOURNAL_STRINGS[lang]["waiting_regression"].format(shas=", ".join(all_shas))
                file_by_id = {t["id"]: t["file"] for t, *_ in claimed_wave}
                for tid_reg, _ in integrated_in_wave:
                    rel_reg = file_by_id.get(tid_reg)
                    if rel_reg:
                        _append_waiting_on_owner(os.path.join(plan_dir, rel_reg), lang, reg_action)
                regressions.append(
                    {
                        "tasks": [t for t, _ in integrated_in_wave],
                        "commits": all_shas,
                        "error": smoke_err,
                        "trajectory_errors": failure_meta["trajectory_errors"],
                        "transcript_errors": failure_meta["transcript_errors"],
                        "context": failure_ctx,
                    }
                )
                waiting_on_owner.append({"id": ",".join(t for t, _ in integrated_in_wave), "action": reg_action})
                s_msg = JOURNAL_STRINGS[lang]
                hhmm = datetime.datetime.now(datetime.timezone.utc).strftime("%H:%M")
                smoke_lines = [
                    "",
                    s_msg["smoke_note_heading"].format(hhmm=hhmm),
                    f"- {s_msg['commits']}: {', '.join(all_shas)}",
                    f"- {s_msg['surprises']}: {failure_note or smoke_err}",
                    f"- {s_msg['waiting']}: {reg_action}",
                ]
                _append_journal_block(journal_path, lang, "\n".join(smoke_lines))
                stop_status = "stopped_smoke_regression"
                break

        if review_mode == "phase" and pending_phase_reviews:
            next_summary = _read_summary(summary_script, plan_dir)
            phase_meta_by_dir = {
                ph["dir"]: ph
                for ph in next_summary.get("phases", [])
                if isinstance(ph, dict) and ph.get("dir")
            }
            for ph_dir in list(pending_phase_reviews.keys()):
                if not _is_phase_runnable(
                    next_summary,
                    ph_dir,
                    decision_mode=decision_mode,
                    skipped_ids=skipped_ids,
                    pending_escalations=pending_escalations,
                ):
                    ph_items = pending_phase_reviews.pop(ph_dir, [])
                    await run_phase_review_cycle(ph_dir, ph_items, next_summary)
                    ph_info = phase_meta_by_dir.get(ph_dir) or {}
                    if int(ph_info.get("total") or 0) > 0 and int(ph_info.get("done") or 0) >= int(ph_info.get("total") or 0):
                        close_phase_reviewer(ph_dir)
        elif review_mode == "task" and phase_reviewers:
            next_summary = _read_summary(summary_script, plan_dir)
            for ph in next_summary.get("phases", []):
                if isinstance(ph, dict) and ph.get("dir"):
                    ph_dir = ph["dir"]
                    if int(ph.get("total") or 0) > 0 and int(ph.get("done") or 0) >= int(ph.get("total") or 0):
                        close_phase_reviewer(ph_dir)

    if review_mode == "phase" and stop_status == "completed_reachable" and pending_phase_reviews:
        end_summary = _read_summary(summary_script, plan_dir)
        for ph_dir in list(pending_phase_reviews.keys()):
            ph_items = pending_phase_reviews.pop(ph_dir, [])
            await run_phase_review_cycle(ph_dir, ph_items, end_summary)

    for ph_dir in list(phase_reviewers.keys()):
        close_phase_reviewer(ph_dir)

    # A pause still open at the stop goes to the owner.
    for p in pauses.values():
        if p["state"] != "open":
            continue
        marker_txt = f", remove its line from {folder_for_worker}/{PAUSE_MARKER}" if p["marker"] else ""
        waiting_on_owner.append({
            "id": p["fix"],
            "action": f"finish {p['fix']} (or replace it){marker_txt} and relaunch {', '.join(p['paused'])} from their Next step",
        })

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
        "review_mode": review_mode,
        "journal": os.path.relpath(journal_path, plan_dir),
        "progress": final_summary.get("progress"),
        "launched": launched_records,
        "integrated_commits": integrated_commits,
        "conflicts": conflicts,
        "regressions": regressions,
        "reviews": review_records,
        "visual_verifications": visual_verifications,
        "pauses": [
            {k: p[k] for k in ("fix", "kind", "reporter", "paused", "reverify", "state")}
            for p in pauses.values()
            if p["kind"] == "contract"
        ],
        "outside_owns": outside_records,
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
