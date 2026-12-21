"""Unit and behavioral tests for agents/antigravity/skills/run/workflow.py."""

import ast
import asyncio
import json
import os
import py_compile
import re
import shutil
import subprocess
import tempfile
import unittest
from typing import Any, Dict, List


REPO_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "..")
)
WORKFLOW_PY = os.path.join(
    REPO_ROOT, "agents", "antigravity", "skills", "run", "workflow.py"
)


def load_workflow_module(extra_globals: Dict[str, Any] = None) -> Dict[str, Any]:
    with open(WORKFLOW_PY, "r", encoding="utf-8") as fh:
        src = fh.read()
    lines = src.splitlines()
    while lines and not lines[-1].strip():
        lines.pop()
    if not lines or not lines[-1].strip().startswith("await "):
        raise AssertionError(f"Expected trailing await entrypoint, got: {lines[-1] if lines else None}")
    body_src = "\n".join(lines[:-1]) + "\n"
    ns: Dict[str, Any] = dict(extra_globals or {})
    ns["__file__"] = WORKFLOW_PY
    exec(compile(body_src, WORKFLOW_PY, "exec"), ns)
    return ns


def make_plugin_dir(base_dir: str) -> str:
    pdir = os.path.join(base_dir, "plugin")
    os.makedirs(os.path.join(pdir, "scripts"), exist_ok=True)
    os.makedirs(os.path.join(pdir, "skills", "run"), exist_ok=True)
    shutil.copy2(os.path.join(REPO_ROOT, "core", "scripts", "summary.sh"), os.path.join(pdir, "scripts", "summary.sh"))
    shutil.copy2(os.path.join(REPO_ROOT, "core", "scripts", "boundary.sh"), os.path.join(pdir, "scripts", "boundary.sh"))
    for name in ("WORKER.md", "JOURNAL.md"):
        shutil.copy2(
            os.path.join(REPO_ROOT, "agents", "antigravity", "skills", "run", name),
            os.path.join(pdir, "skills", "run", name),
        )
    return pdir


def make_plan(ws_dir: str, *, plan_name: str = "demo", lang: str = "pt-BR", profile: str = "full"):
    pdir = os.path.join(ws_dir, "agent_plans", plan_name)
    phdir = os.path.join(pdir, "phase-1-core")
    os.makedirs(phdir, exist_ok=True)
    os.makedirs(os.path.join(pdir, "notes"), exist_ok=True)
    with open(os.path.join(pdir, "plan.json"), "w", encoding="utf-8") as fh:
        json.dump({"contract": 1, "name": plan_name, "language": lang, "profile": profile}, fh)
    for name in ("status.sh", "task.sh", "map.sh"):
        shutil.copy2(os.path.join(REPO_ROOT, "core", "template", name), os.path.join(pdir, name))
    with open(os.path.join(phdir, "PHASE.md"), "w", encoding="utf-8") as fh:
        fh.write("# Phase 1 - Core\n")
    return pdir, phdir


def write_task(
    phdir: str, tid: str, slug: str, *, tier: str = "senior", blocked_by: str = "",
    status: str = "ready", extra: List[str] = None,
) -> None:
    lines = [f"Status: {status}", "Type: code", "Track: core", f"Tier: {tier}"]
    lines.extend(extra or [])
    if blocked_by:
        lines.append(f"Blocked by: {blocked_by}")
    lines.extend(["", f"# {tid} - Task {tid}", "", "## Done when", f"- [ ] Verify {tid}", "", "## Log", ""])
    with open(os.path.join(phdir, f"{tid}-{slug}.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))


def mark_done_and_close(plan_dir: str, tid: str) -> None:
    for root_d, _, files in os.walk(plan_dir):
        for fn in files:
            if fn.startswith(tid + "-") and fn.endswith(".md"):
                fp = os.path.join(root_d, fn)
                with open(fp, "r", encoding="utf-8") as fh:
                    txt = fh.read().replace("- [ ] ", "- [x] ")
                with open(fp, "w", encoding="utf-8") as fh:
                    fh.write(txt)
    res = subprocess.run(["sh", os.path.join(plan_dir, "task.sh"), "close", tid], capture_output=True, text=True)
    if res.returncode != 0:
        raise AssertionError(res.stderr)


def read_text(path: str) -> str:
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read()


def git_init_repo(ws_dir: str) -> None:
    with open(os.path.join(ws_dir, "app.txt"), "w", encoding="utf-8") as fh:
        fh.write("base\n")
    subprocess.run(["git", "-C", ws_dir, "init", "-q"], check=True)
    subprocess.run(["git", "-C", ws_dir, "config", "user.email", "test@example.com"], check=True)
    subprocess.run(["git", "-C", ws_dir, "config", "user.name", "Test"], check=True)
    subprocess.run(["git", "-C", ws_dir, "add", "."], check=True)
    subprocess.run(["git", "-C", ws_dir, "commit", "-q", "-m", "init"], check=True)


def make_runtime_primitives(ws_dir: str, worker_handler, reviewer_handler=None, trajectory_steps=None):
    worker_calls: List[Dict[str, Any]] = []
    reviewer_turns: List[Dict[str, Any]] = []
    trajectory_calls: List[Dict[str, Any]] = []
    logs: List[str] = []
    phases: List[str] = []

    class FakeAgent:
        def __init__(self, prompt=None, schema=None, role=None, type_name="self", workspace="inherit", model=None):
            self.prompt = prompt
            self.schema = schema
            self.role = role
            self.type_name = type_name
            self.workspace = workspace
            self.model = model
            self.history: List[str] = []

        def __await__(self):
            worker_calls.append(
                {
                    "role": self.role,
                    "type_name": self.type_name,
                    "workspace": self.workspace,
                    "model": self.model,
                    "schema": self.schema,
                    "prompt": self.prompt,
                }
            )
            return worker_handler(self).__await__()

        async def __call__(self, prompt, schema=None):
            turn_num = len(self.history) + 1
            self.history.append(prompt)
            record = {
                "role": self.role,
                "model": self.model,
                "workspace": self.workspace,
                "turn": turn_num,
                "prompt": prompt,
                "system_prompt": self.prompt,
                "schema": schema or self.schema,
            }
            reviewer_turns.append(record)
            if reviewer_handler is not None:
                return await reviewer_handler(self, prompt, turn_num)
            return {"approved": True, "summary": "LGTM", "issues": []}

    async def fake_parallel(items, fn):
        return list(await asyncio.gather(*[fn(item) for item in items]))

    async def fake_trajectory(last=None, types=None, tools=None, min_index=None, max_index=None):
        trajectory_calls.append({"last": last, "types": types, "tools": tools})
        return list(trajectory_steps or [])

    return (
        {
            "agent": FakeAgent,
            "parallel": fake_parallel,
            "pipeline": None,
            "phase": lambda name: phases.append(name),
            "log": lambda *a: logs.append(" ".join(str(x) for x in a)),
            "trajectory": fake_trajectory,
            "WORKSPACES": (ws_dir,),
            "CONVERSATION_ID": "conv-unit-test",
            "STEP_INDEX": 1,
            "args": {},
        },
        worker_calls,
        reviewer_turns,
        trajectory_calls,
    )


class WorkflowUnitTest(unittest.TestCase):
    def setUp(self):
        self.ns = load_workflow_module()

    def test_python_syntax_and_compatibility(self):
        with open(WORKFLOW_PY, "r", encoding="utf-8") as fh:
            src = fh.read()
        tree = compile(src, WORKFLOW_PY, "exec", ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
        self.assertIsNotNone(tree)

        lines = src.splitlines()
        while lines and not lines[-1].strip():
            lines.pop()
        body_src = "\n".join(lines[:-1]) + "\n"
        with tempfile.TemporaryDirectory() as td:
            stripped_path = os.path.join(td, "workflow_body.py")
            with open(stripped_path, "w", encoding="utf-8") as fh:
                fh.write(body_src)
            py_compile.compile(stripped_path, doraise=True)

        # Keep Python 3.10+ compatibility while avoiding 3.10-only union operators on 3.9 runners.
        parsed = ast.parse(body_src)
        bitor_in_annotations = [
            node
            for node in ast.walk(parsed)
            if isinstance(node, ast.FunctionDef)
            and any(isinstance(sub, ast.BinOp) and isinstance(sub.op, ast.BitOr) for sub in ast.walk(node))
        ]
        # Verify none of the BinOp(BitOr) nodes live inside type annotations.
        for fn in bitor_in_annotations:
            for ann in [fn.returns] + [a.annotation for a in fn.args.args if a.annotation]:
                if ann is not None:
                    self.assertFalse(
                        any(isinstance(sub, ast.BitOr) for sub in ast.walk(ann)),
                        f"Found PEP 604 `|` union in annotation of {fn.name}",
                    )

    def test_read_contract_fields_of_the_worker_report(self):
        read = self.ns["_read_contract_fields"]
        self.assertEqual(
            read({"contract_break": "F1-03.1 — affects: F1-04, F1-05", "outside_owns": "—"}),
            ({"fix": "F1-03.1", "affects": ["F1-04", "F1-05"]}, []),
        )
        self.assertEqual(read({"contract_break": "F1-03.1 - affects: F1-04,F1-05"})[0]["affects"], ["F1-04", "F1-05"])
        self.assertEqual(read({"contract_break": "—", "outside_owns": []}), (None, []))
        self.assertEqual(read({}), (None, []))
        self.assertEqual(read({"contract_break": "F2-01.1"}), ({"fix": "F2-01.1", "affects": []}, []))
        self.assertEqual(
            read({"outside_owns": ["src/a.ts — add x", " ", "—", "src/b.css — add y"]})[1],
            ["src/a.ts — add x", "src/b.css — add y"],
        )
        schema = self.ns["WORKER_RESULT_SCHEMA"]["properties"]
        self.assertEqual(schema["contract_break"]["type"], "string")
        self.assertEqual(schema["outside_owns"]["type"], "array")
        prompt = self.ns["_build_worker_prompt"](
            "Worker {{ID}}", plan_name="demo", folder_for_worker="agent_plans/demo", plugin_root="/p",
            task_id="F1-01", task_file_rel="phase-1/F1-01-a.md", decision_mode="prepare",
            workspace_mode="inherit", resume=False, lang="en",
        )
        self.assertIn("`contract_break`", prompt)
        self.assertIn("`outside_owns`", prompt)

    def test_owns_glob_matches_by_segment(self):
        match = self.ns["_owns_glob_matches"]
        self.assertTrue(match("src/api/**", "src/api/routes.ts"))
        self.assertTrue(match("src/api/**", "src/api/v1/routes.ts"))
        self.assertTrue(match("src/**/routes.ts", "src/routes.ts"))
        self.assertTrue(match("src/*.ts", "SRC/Main.TS"))
        self.assertTrue(match("src/?.ts", "src/a.ts"))
        self.assertTrue(match("README.md", "readme.md"))
        self.assertFalse(match("src/*.ts", "src/api/main.ts"))
        self.assertFalse(match("src/?.ts", "src/ab.ts"))
        self.assertFalse(match("docs/**", "src/a.ts"))
        self.assertFalse(match("", "src/a.ts"))

    def test_pause_marker_lines_and_blocked_by_edit(self):
        with tempfile.TemporaryDirectory() as td:
            plan, ph = make_plan(td)
            write_task(ph, "F1-02", "b", blocked_by="F1-00")
            write_task(ph, "F1-03", "c")
            write_task(ph, "F1-02.1", "sub")
            path_b = os.path.join(ph, "F1-02-b.md")
            path_c = os.path.join(ph, "F1-03-c.md")
            self.assertEqual(self.ns["_find_task_file"](plan, "F1-02"), path_b)
            self.assertIsNone(self.ns["_find_task_file"](plan, "F1-09"))
            self.assertTrue(self.ns["_add_blocked_by"](path_b, "F1-01.1"))
            self.assertFalse(self.ns["_add_blocked_by"](path_b, "F1-01.1"))
            self.assertEqual(self.ns["_read_task_header"](path_b)["Blocked by"], "F1-00, F1-01.1")
            self.assertTrue(self.ns["_add_blocked_by"](path_c, "F1-01.1"))
            self.assertEqual(self.ns["_read_task_header"](path_c)["Blocked by"], "F1-01.1")
            self.assertIn("# F1-03 - Task F1-03", read_text(path_c))
            self.assertEqual(self.ns["_next_subtask_id"](plan, "F1-02"), "F1-02.2")
            self.assertEqual(self.ns["_next_subtask_id"](plan, "F1-03"), "F1-03.1")
            self.assertEqual(self.ns["_mother_of"]("F1-01.1"), "F1-01")
            self.assertEqual(self.ns["_mother_of"]("F1-01"), "")
            write_task(ph, "F1-04", "d", blocked_by="F1-02, F1-020")
            self.assertEqual(self.ns["_dependents_of"](plan, "F1-02"), ["F1-04"])

            marker = os.path.join(plan, ".pause")
            self.ns["_write_pause_line"](plan, "F1-01.1", ["F1-02", "F1-03"])
            self.ns["_write_pause_line"](plan, "F2-05.1", ["F2-06"])
            self.ns["_write_pause_line"](plan, "F1-01.1", ["F1-02"])
            self.assertEqual(read_text(marker), "F2-05.1 F2-06 -\nF1-01.1 F1-02 -\n")
            self.assertTrue(self.ns["_remove_pause_line"](plan, "F1-01.1"))
            self.assertEqual(read_text(marker), "F2-05.1 F2-06 -\n")
            self.assertTrue(self.ns["_remove_pause_line"](plan, "F2-05.1"))
            self.assertFalse(os.path.exists(marker))
            self.assertFalse(self.ns["_remove_pause_line"](plan, "F2-05.1"))

    def test_resume_text_names_the_commit_the_fix_and_the_files(self):
        prompt = self.ns["_build_worker_prompt"](
            "Worker {{ID}} {{RESUME}}", plan_name="demo", folder_for_worker="agent_plans/demo", plugin_root="/p",
            task_id="F1-02", task_file_rel="phase-1/F1-02-b.md", decision_mode="prepare",
            workspace_mode="inherit", resume=True, lang="en",
            pause={"kind": "contract", "fix": "F1-01.1", "hashes": ["abc1234"], "files": ["src/a.ts"]},
        )
        self.assertIn(
            "The contract changed in commit abc1234 (fix F1-01.1): reread src/a.ts before following the `Next step:`.",
            prompt,
        )
        pt = self.ns["_build_worker_prompt"](
            "Worker {{ID}} {{RESUME}}", plan_name="demo", folder_for_worker="agent_plans/demo", plugin_root="/p",
            task_id="F1-02", task_file_rel="phase-1/F1-02-b.md", decision_mode="prepare",
            workspace_mode="inherit", resume=True, lang="pt-BR",
            pause={"kind": "outside", "fix": "F1-01.1", "hashes": [], "files": []},
        )
        self.assertIn("A mudança pedida fora do seu `Owns:` entrou no commit ? (F1-01.1): releia F1-01.1", pt)

    def test_rebase_paused_worktree_onto_the_plan_branch(self):
        with tempfile.TemporaryDirectory() as td:
            ws = os.path.join(td, "ws")
            os.makedirs(ws)
            git_init_repo(ws)
            wt = os.path.join(td, "wt")
            subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", "wf-F1-02", wt, "HEAD"], check=True)
            with open(os.path.join(wt, "b.txt"), "w", encoding="utf-8") as fh:
                fh.write("b\n")
            with open(os.path.join(ws, "fix.txt"), "w", encoding="utf-8") as fh:
                fh.write("fix\n")
            subprocess.run(["git", "-C", ws, "add", "fix.txt"], check=True)
            subprocess.run(["git", "-C", ws, "commit", "-q", "-m", "fix"], check=True)
            ok, detail = self.ns["_rebase_paused_worktree"](ws, "wf-F1-02")
            self.assertTrue(ok, detail)
            self.assertTrue(os.path.exists(os.path.join(wt, "fix.txt")))
            self.assertTrue(os.path.exists(os.path.join(wt, "b.txt")))
            # No worktree for the branch: nothing to rebase.
            self.assertEqual(self.ns["_rebase_paused_worktree"](ws, "wf-none"), (True, ""))
            # A conflict is aborted and reported.
            with open(os.path.join(wt, "app.txt"), "w", encoding="utf-8") as fh:
                fh.write("worker\n")
            subprocess.run(["git", "-C", wt, "commit", "-q", "-am", "worker"], check=True)
            with open(os.path.join(ws, "app.txt"), "w", encoding="utf-8") as fh:
                fh.write("fix\n")
            subprocess.run(["git", "-C", ws, "commit", "-q", "-am", "fix app"], check=True)
            ok, detail = self.ns["_rebase_paused_worktree"](ws, "wf-F1-02")
            self.assertFalse(ok)
            self.assertIn("app.txt", detail)
            st = subprocess.run(["git", "-C", wt, "status", "--porcelain"], capture_output=True, text=True).stdout
            self.assertNotIn("UU", st)

    def test_resolve_review_mode_and_rounds(self):
        resolve_mode = self.ns["_resolve_review_mode"]
        resolve_rounds = self.ns["_resolve_max_review_rounds"]
        parse_args = self.ns["_parse_workflow_args"]

        self.assertEqual(resolve_mode(None, "full"), "phase")
        self.assertEqual(resolve_mode("", "full"), "phase")
        self.assertEqual(resolve_mode(None, "lean"), "off")
        self.assertEqual(resolve_mode("off", "full"), "off")
        self.assertEqual(resolve_mode("por fase", "lean"), "phase")
        self.assertEqual(resolve_mode("por task", "lean"), "task")
        self.assertEqual(resolve_mode("TASK", "full"), "task")
        with self.assertRaises(ValueError):
            resolve_mode("invalid_mode", "full")

        self.assertEqual(resolve_rounds(None), 1)
        self.assertEqual(resolve_rounds(0), 0)
        self.assertEqual(resolve_rounds(2), 2)
        self.assertEqual(resolve_rounds(9), 2)
        with self.assertRaises(ValueError):
            resolve_rounds("bad")

        parsed = parse_args(
            {"parallel_limit": 3, "workspace_mode": "share", "decision_mode": "decide"},
            {"profile": "full"},
            {"profile": "lean"},
        )
        self.assertEqual(parsed["review_mode"], "off")
        self.assertEqual(parsed["max_review_rounds"], 1)
        self.assertEqual(parsed["parallel_limit"], 3)

    def test_extract_trajectory_and_transcript_errors(self):
        extract_traj = self.ns["_extract_trajectory_errors"]
        extract_tr = self.ns["_extract_transcript_errors"]
        format_ctx = self.ns["_format_failure_context"]
        summarize_j = self.ns["_summarize_failure_for_journal"]

        class StepObj:
            def __init__(self, index, tool, status, args=None, output=None):
                self.index = index
                self.tool = tool
                self.status = status
                self.args = args
                self.output = output

        steps = [
            {"index": 1, "tool": "read_file", "status": "ERROR", "output": "ignore non run_command"},
            StepObj(2, "run_command", "CLEARED", {"CommandLine": "npm test"}, None),
            {"index": 3, "tool": "run_command", "status": "DONE", "args": {"CommandLine": "npm run lint"}, "output": "ok"},
            {
                "index": 4,
                "tool": "run_command",
                "status": "DONE",
                "args": {"CommandLine": "npm test"},
                "output": "Command exited with code 1.\nFAIL src/foo.test.ts\nAssertionError: expected 1 to equal 2",
            },
            StepObj(5, "run_command", "ERROR", {"CommandLine": "sh tools/gates.sh"}, "Permission denied"),
        ]
        res = extract_traj(steps, max_items=3, max_lines=5)
        self.assertTrue(res["has_cleared"])
        self.assertEqual(res["cleared_indices"], [2])
        self.assertEqual(len(res["errors"]), 2)
        self.assertEqual(res["errors"][0]["command"], "npm test")
        self.assertIn("AssertionError", res["errors"][0]["snippet"])
        self.assertEqual(res["errors"][1]["command"], "sh tools/gates.sh")

        with tempfile.TemporaryDirectory() as td:
            tr_file = os.path.join(td, "transcript.jsonl")
            with open(tr_file, "w", encoding="utf-8") as fh:
                fh.write("not-valid-json\n")
                fh.write(json.dumps({"step_index": 2, "tool": "run_command", "status": "ERROR", "args": {"CommandLine": "npm run typecheck"}, "output": "TS2322: Type mismatch"}) + "\n")
            tr_errs = extract_tr(tr_file)
            self.assertEqual(len(tr_errs), 1)
            self.assertEqual(tr_errs[0]["command"], "npm run typecheck")
            self.assertEqual(extract_tr(os.path.join(td, "missing.jsonl")), [])

        ctx_pt = format_ctx(
            trajectory_errors=res["errors"],
            transcript_errors=tr_errs,
            runtime_error="RuntimeError: worker failed",
            lang="pt-BR",
            max_chars=1200,
        )
        self.assertIn("Contexto cirúrgico", ctx_pt)
        self.assertIn("npm test", ctx_pt)
        self.assertIn("TS2322", ctx_pt)

        j_note = summarize_j(
            trajectory_errors=res["errors"],
            transcript_errors=tr_errs,
            runtime_error="RuntimeError: boom",
        )
        self.assertIn("trajectory(2)", j_note)
        self.assertIn("transcript(1)", j_note)

    def test_merge_worker_and_fix_commits(self):
        merge_fn = self.ns["_merge_worker_and_fix_commits"]
        with tempfile.TemporaryDirectory() as td:
            subprocess.run(["git", "-C", td, "init", "-q"], check=True)
            subprocess.run(["git", "-C", td, "config", "user.email", "t@e.com"], check=True)
            subprocess.run(["git", "-C", td, "config", "user.name", "T"], check=True)
            with open(os.path.join(td, "a.txt"), "w", encoding="utf-8") as fh:
                fh.write("0\n")
            subprocess.run(["git", "-C", td, "add", "a.txt"], check=True)
            subprocess.run(["git", "-C", td, "commit", "-q", "-m", "base"], check=True)
            base_rev = subprocess.run(["git", "-C", td, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()

            with open(os.path.join(td, "a.txt"), "w", encoding="utf-8") as fh:
                fh.write("1\n")
            subprocess.run(["git", "-C", td, "add", "a.txt"], check=True)
            subprocess.run(["git", "-C", td, "commit", "-q", "-m", "worker"], check=True)
            c1 = subprocess.run(["git", "-C", td, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()

            with open(os.path.join(td, "a.txt"), "w", encoding="utf-8") as fh:
                fh.write("2\n")
            subprocess.run(["git", "-C", td, "add", "a.txt"], check=True)
            subprocess.run(["git", "-C", td, "commit", "-q", "-m", "fix"], check=True)
            c2 = subprocess.run(["git", "-C", td, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()

            self.assertEqual(merge_fn([c1], [c2], td, base_rev), [c1, c2])
            self.assertEqual(merge_fn([c1], [c1, c2], td, base_rev), [c1, c2])

    def test_extract_visual_verification_items_and_evidence(self):
        extract_items = self.ns["_extract_visual_verification_items"]
        extract_evidence = self.ns["_extract_visual_evidence"]
        build_checklist = self.ns["_build_visual_checklist_block"]

        done_when = "\n".join(
            [
                "- [ ] Run unit tests (`npm test`)",
                "- [ ] `WORKER.md` supports `browser` subagent in `## Done when`",
                "- [ ] [browser] Verify dashboard layout at http://localhost:3000/dashboard",
                "- [ ] Check login flow on http://127.0.0.1:4173/login.",
                "- [ ] browser: Inspect empty state in panel",
                "- [x] Visual check on https://preview.example.com/app in browser",
            ]
        )
        items = extract_items(done_when)
        self.assertEqual(len(items), 4)
        self.assertEqual(items[0]["url"], "http://localhost:3000/dashboard")
        self.assertEqual(items[1]["url"], "http://127.0.0.1:4173/login")
        self.assertEqual(items[2]["url"], "")
        self.assertEqual(items[3]["url"], "https://preview.example.com/app")

        task_with_ev = "\n".join(
            [
                "# F1-01 - UI task",
                "",
                "## Done when",
                "- [x] [browser] http://localhost:3000/dashboard",
                "",
                "## Log",
                "",
                "### 2026-12-03 — sessão 1 (piloto)",
                "- Feito: Validado via subagente `browser` (BROWSER_HOST_FACTS ok); screenshot: `/tmp/browser/shot-1.png`.",
            ]
        )
        ev = extract_evidence(task_with_ev, {"done": "Verified UI; screenshot /tmp/browser/shot-2.png"})
        self.assertTrue(ev["has_evidence"])
        self.assertEqual(ev["screenshots"], ["/tmp/browser/shot-1.png", "/tmp/browser/shot-2.png"])
        self.assertTrue(ev["notes"])

        ev_empty = extract_evidence("# F1-01 - UI\n\n## Log\n\n- Feito: implemented component\n")
        self.assertFalse(ev_empty["has_evidence"])
        self.assertEqual(ev_empty["screenshots"], [])

        worker_blk = build_checklist(items[:1], lang="en", for_worker=True)
        self.assertIn("browser", worker_blk)
        self.assertIn("http://localhost:3000/dashboard", worker_blk)

        reviewer_blk = build_checklist(items[:1], ev, lang="pt-BR", for_worker=False)
        self.assertIn("/tmp/browser/shot-1.png", reviewer_blk)

    def test_auto_language_resolution_and_locale_worker_template(self):
        normalize_lang = self.ns["_normalize_lang"]
        load_worker = self.ns["_load_worker_template"]

        orig_pkg = self.ns.get("PACKAGE_LANGUAGE")
        try:
            self.ns["PACKAGE_LANGUAGE"] = "auto"
            self.assertEqual(normalize_lang("pt-BR", {"LANG": "en_US.UTF-8"}), "pt-BR")
            self.assertEqual(normalize_lang("en", {"PLAN_RELAY_LANG": "pt-BR"}), "en")
            self.assertEqual(normalize_lang(None, {"PLAN_RELAY_LANG": "pt-BR", "LANG": "en_US.UTF-8"}), "pt-BR")
            self.assertEqual(normalize_lang(None, {"LC_ALL": "C.UTF-8", "LANG": "pt_BR.UTF-8"}), "pt-BR")
            self.assertEqual(normalize_lang(None, {"LANG": "en_US.UTF-8"}), "en")
            self.assertEqual(normalize_lang(None, {}), "en")
        finally:
            self.ns["PACKAGE_LANGUAGE"] = orig_pkg

        with tempfile.TemporaryDirectory() as td:
            en_worker = os.path.join(td, "skills", "run", "WORKER.md")
            pt_worker = os.path.join(td, "locales", "pt-BR", "skills", "run", "WORKER.md")
            os.makedirs(os.path.dirname(en_worker), exist_ok=True)
            os.makedirs(os.path.dirname(pt_worker), exist_ok=True)
            with open(en_worker, "w", encoding="utf-8") as fh:
                fh.write("---\nname: worker\n---\nEN worker prompt {{ID}}\n")
            with open(pt_worker, "w", encoding="utf-8") as fh:
                fh.write("---\nname: worker\n---\nPT-BR worker prompt {{ID}}\n")

            self.assertEqual(load_worker(td, "en"), "EN worker prompt {{ID}}")
            self.assertEqual(load_worker(td, "pt-BR"), "PT-BR worker prompt {{ID}}")

    def test_journal_entry_marks_each_decision_for_the_reader(self):
        append_entry = self.ns["_append_journal_entry"]
        decisions = [
            "kept the old flag; the new one breaks the hook — smaller change",
            "[autopilot] chose A — simpler",
            "—",
        ]
        for lang in ("en", "pt-BR"):
            with tempfile.TemporaryDirectory() as td:
                journal = os.path.join(td, "run-2026-01-02.md")
                with open(journal, "w", encoding="utf-8") as fh:
                    fh.write("# Autopilot — agent_plans/demo — 2026-01-02\n\n## Preflight\n- Parallelism: 1\n")
                append_entry(
                    journal, lang, task_id="F1-01", result_code="COMPLETED", tier="mid", model="m",
                    done="did it", decisions=decisions, waiting="", commits=["abc1234"], cancelled=[],
                    surprises="", escalation="",
                )
                text = read_text(journal)
                label = self.ns["JOURNAL_STRINGS"][lang]["decisions"]
                self.assertIn(
                    f"- {label}: [autopilot] kept the old flag; the new one breaks the hook — smaller change;"
                    " [autopilot] chose A — simpler\n",
                    text,
                )
                node = shutil.which("node")
                if node is None:
                    continue
                # The entry read back by the journal reader of core/reader: one decision per marker.
                reader = os.path.join(REPO_ROOT, "core", "reader", "src", "journal.ts")
                script = (
                    "import { registerHooks } from 'node:module';\n"
                    "import { readFileSync } from 'node:fs';\n"
                    "import { pathToFileURL } from 'node:url';\n"
                    "registerHooks({ resolve(s, c, next) {\n"
                    "  const rel = s.startsWith('./') || s.startsWith('../');\n"
                    "  return rel && c.parentURL?.endsWith('.ts') && !s.endsWith('.ts') ? next(s + '.ts', c) : next(s, c);\n"
                    "} });\n"
                    "const { parseRunJournal } = await import(pathToFileURL(process.argv[1]).href);\n"
                    "const parsed = parseRunJournal(readFileSync(process.argv[2], 'utf8'), 'run-2026-01-02.md');\n"
                    "console.log(JSON.stringify(parsed.decisions.map((d) => [d.taskId, d.text])));\n"
                )
                out = subprocess.run(
                    [node, "--input-type=module", "-e", script, reader, journal],
                    capture_output=True, text=True,
                )
                self.assertEqual(out.returncode, 0, out.stderr)
                self.assertEqual(
                    json.loads(out.stdout.strip().splitlines()[-1]),
                    [
                        ["F1-01", "kept the old flag; the new one breaks the hook — smaller change"],
                        ["F1-01", "chose A — simpler"],
                    ],
                )


class WorkflowOrchestrationTest(unittest.TestCase):
    def test_lean_defaults_to_off_and_full_defaults_to_phase(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)

                # Lean plan defaults review_mode to "off" -> zero reviewer turns.
                ws_lean = os.path.join(td, "ws-lean")
                plan_lean, ph_lean = make_plan(ws_lean, profile="lean")
                write_task(ph_lean, "F1-01", "a", tier="junior")

                async def h_lean(ag):
                    mark_done_and_close(plan_lean, "F1-01")
                    return {"result": "COMPLETED", "task": "F1-01", "done": "done", "next_step": "—"}

                g_lean, _, rev_lean, _ = make_runtime_primitives(ws_lean, h_lean)
                g_lean["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                res_lean = await load_workflow_module(g_lean)["main"]()
                self.assertEqual(res_lean["review_mode"], "off")
                self.assertEqual(len(rev_lean), 0)

                # Full plan defaults review_mode to "phase" -> persistent phase reviewer invoked once.
                ws_full = os.path.join(td, "ws-full")
                plan_full, ph_full = make_plan(ws_full, profile="full")
                write_task(ph_full, "F1-01", "a", tier="junior")
                write_task(ph_full, "F1-02", "b", tier="mid", blocked_by="F1-01")

                async def h_full(ag):
                    tid = re.search(r"(F\d+-\d+)", ag.role).group(1)
                    mark_done_and_close(plan_full, tid)
                    return {"result": "COMPLETED", "task": tid, "done": f"done {tid}", "next_step": "—"}

                g_full, _, rev_full, _ = make_runtime_primitives(ws_full, h_full)
                g_full["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                res_full = await load_workflow_module(g_full)["main"]()
                self.assertEqual(res_full["review_mode"], "phase")
                self.assertEqual(len(rev_full), 1)
                self.assertEqual(rev_full[0]["role"], "Reviewer phase-1-core")
                self.assertEqual(len(res_full["reviews"]), 1)
                self.assertTrue(res_full["reviews"][0]["approved"])

        asyncio.run(run())

    def test_claim_marks_the_run_and_an_older_plan_falls_back_to_a_plain_claim(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)

                # Current scripts: the claim carries --run, so the task log shows the pending worker.
                ws_new = os.path.join(td, "ws-new")
                plan_new, ph_new = make_plan(ws_new, profile="lean")
                write_task(ph_new, "F1-01", "a", tier="junior")
                seen_new: List[str] = []

                async def h_new(ag):
                    seen_new.append(read_text(os.path.join(ph_new, "F1-01-a.md")))
                    mark_done_and_close(plan_new, "F1-01")
                    return {"result": "COMPLETED", "task": "F1-01", "done": "done", "next_step": "—"}

                g_new, calls_new, _, _ = make_runtime_primitives(ws_new, h_new)
                g_new["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                await load_workflow_module(g_new)["main"]()
                self.assertEqual(len(calls_new), 1)
                self.assertIn("Status: in-progress", seen_new[0])
                self.assertIn("Worker: pending", seen_new[0])

                # Older scripts refuse --run with the usage line: the claim is retried without it.
                ws_old = os.path.join(td, "ws-old")
                plan_old, ph_old = make_plan(ws_old, profile="lean")
                os.rename(os.path.join(plan_old, "task.sh"), os.path.join(plan_old, "task-real.sh"))
                with open(os.path.join(plan_old, "task.sh"), "w", encoding="utf-8") as fh:
                    fh.write(
                        "#!/bin/sh\n"
                        "for a in \"$@\"; do\n"
                        "  if [ \"$a\" = --run ]; then echo 'Usage: task.sh claim <ID>' >&2; exit 2; fi\n"
                        "done\n"
                        "exec sh \"$(dirname \"$0\")/task-real.sh\" \"$@\"\n"
                    )
                write_task(ph_old, "F1-01", "a", tier="junior")
                seen_old: List[str] = []

                async def h_old(ag):
                    seen_old.append(read_text(os.path.join(ph_old, "F1-01-a.md")))
                    mark_done_and_close(plan_old, "F1-01")
                    return {"result": "COMPLETED", "task": "F1-01", "done": "done", "next_step": "—"}

                g_old, calls_old, _, _ = make_runtime_primitives(ws_old, h_old)
                g_old["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                await load_workflow_module(g_old)["main"]()
                self.assertEqual(len(calls_old), 1)
                self.assertIn("Status: in-progress", seen_old[0])
                self.assertNotIn("Worker: pending", seen_old[0])

        asyncio.run(run())

    def test_worker_report_contract_break_and_outside_owns_are_read(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, profile="lean")
                write_task(ph, "F1-01", "a", tier="junior")
                write_task(ph, "F1-02", "b", tier="junior")

                async def handler(ag):
                    tid = re.search(r"(F\d+-\d+)", ag.role).group(1)
                    if tid == "F1-01":
                        mark_done_and_close(plan, tid)
                        return {
                            "result": "COMPLETED", "task": tid, "done": "done", "next_step": "—",
                            "contract_break": "F1-01.1 — affects: F1-04, F1-05",
                            "outside_owns": ["src/routes.ts — register the new route", "—"],
                        }
                    mark_done_and_close(plan, tid)
                    return {
                        "result": "COMPLETED", "task": tid, "done": "done", "next_step": "—",
                        "contract_break": "—", "outside_owns": [],
                    }

                g, _, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                res = await load_workflow_module(g)["main"]()
                by_id = {r["id"]: r for r in res["launched"]}
                self.assertEqual(by_id["F1-01"]["contract_break"], {"fix": "F1-01.1", "affects": ["F1-04", "F1-05"]})
                self.assertEqual(by_id["F1-01"]["outside_owns"], ["src/routes.ts — register the new route"])
                self.assertNotIn("contract_break", by_id["F1-02"])
                self.assertNotIn("outside_owns", by_id["F1-02"])

        asyncio.run(run())

    def test_contract_break_pauses_resumes_after_the_fix_and_reverifies_the_done(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-00", "old", tier="junior", status="done", extra=["Owns: src/old/**, tests/old.test.js"])
                write_task(ph, "F1-01", "contract", tier="junior")
                write_task(ph, "F1-02", "leaf", tier="junior")
                write_task(ph, "F1-03", "later", tier="junior", blocked_by="F1-01")
                marker = os.path.join(plan, ".pause")
                seen_marker: List[str] = []
                calls: Dict[str, int] = {}

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    calls[tid] = calls.get(tid, 0) + 1
                    if tid == "F1-01":
                        write_task(ph, "F1-01.1", "fix", tier="junior")
                        mark_done_and_close(plan, tid)
                        return {
                            "result": "COMPLETED", "task": tid, "done": "contract", "next_step": "—",
                            "contract_break": "F1-01.1 — affects: F1-02, F1-00",
                        }
                    if tid == "F1-02" and calls[tid] == 1:
                        # The hook reads the marker while this worker still runs.
                        for _ in range(20):
                            await asyncio.sleep(0.01)
                            if os.path.exists(marker):
                                break
                        seen_marker.append(read_text(marker) if os.path.exists(marker) else "")
                        return {"result": "INTERRUPTED", "task": tid, "done": "half", "next_step": "finish the leaf"}
                    mark_done_and_close(plan, tid)
                    return {"result": "COMPLETED", "task": tid, "done": f"done {tid}", "next_step": "—"}

                g, w_calls, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2}
                res = await load_workflow_module(g)["main"]()

                self.assertEqual(seen_marker, ["F1-01.1 F1-02 -\n"])
                self.assertFalse(os.path.exists(marker))
                hdr_b = load_workflow_module()["_read_task_header"](os.path.join(ph, "F1-02-leaf.md"))
                self.assertEqual(hdr_b["Status"], "done")
                self.assertEqual(hdr_b["Blocked by"], "F1-01.1")
                hdr_c = load_workflow_module()["_read_task_header"](os.path.join(ph, "F1-03-later.md"))
                self.assertEqual(hdr_c["Blocked by"], "F1-01, F1-01.1")
                # The done task got its reverify subtask, blocked by the fix and by the task itself
                # (the path that lets map.sh accept the same Owns), with the Owns of the task.
                sub = os.path.join(ph, "F1-00.1-reverify-f1-01-1.md")
                self.assertTrue(os.path.exists(sub), os.listdir(ph))
                hdr_s = load_workflow_module()["_read_task_header"](sub)
                self.assertEqual(hdr_s["Type"], "review")
                self.assertEqual(hdr_s["Blocked by"], "F1-01.1, F1-00")
                self.assertEqual(hdr_s["Owns"], "src/old/**, tests/old.test.js")
                self.assertIn("reverify F1-00 against the fix F1-01.1", read_text(sub))
                # The paused task came back from its Next step, with the commit sentence, on its own tier.
                leaf_calls = [c for c in w_calls if (c["role"] or "").startswith("F1-02 ")]
                self.assertEqual(len(leaf_calls), 2)
                self.assertEqual(leaf_calls[0]["model"], leaf_calls[1]["model"])
                self.assertIn("(fix F1-01.1)", leaf_calls[1]["prompt"])
                self.assertIn("continue from its last `Next step:`", leaf_calls[1]["prompt"])
                order = [(c["role"] or "").split(" ")[0] for c in w_calls]
                self.assertLess(order.index("F1-01.1"), order.index("F1-03"))
                self.assertLess(order.index("F1-01.1"), len(order) - 1 - order[::-1].index("F1-02"))
                self.assertEqual(res["progress"]["done"], res["progress"]["total"])
                self.assertEqual(len(res["pauses"]), 1)
                p = res["pauses"][0]
                self.assertEqual((p["fix"], p["paused"], p["reverify"], p["state"]), ("F1-01.1", ["F1-02"], ["F1-00.1"], "resumed"))
                self.assertEqual(res["waiting_on_owner"], [])
                journal = read_text(os.path.join(plan, res["journal"]))
                self.assertIn("paused until F1-01.1 closes", journal)

        asyncio.run(run())

    def test_reverify_owns_fits_the_other_tasks_so_map_sh_accepts_it(self):
        with tempfile.TemporaryDirectory() as td:
            plan, ph = make_plan(os.path.join(td, "ws"), lang="en", profile="lean")
            with open(os.path.join(plan, "plan.json"), "w", encoding="utf-8") as fh:
                json.dump({"contract": 1, "name": "demo", "language": "en", "profile": "lean", "shape": "wide"}, fh)
            write_task(ph, "F1-01", "contract", status="done", extra=["Role: contract", "Owns: src/contract.ts"])
            write_task(ph, "F1-02", "leaf", status="done", blocked_by="F1-01", extra=["Role: leaf", "Owns: src/a/**, docs/a.md"])
            # Built on F1-02 and owning its files: done, then still to run.
            write_task(ph, "F1-03", "page", status="done", blocked_by="F1-02", extra=["Role: leaf", "Owns: src/a/page.ts"])
            write_task(ph, "F1-04", "assembly", blocked_by="F1-02", extra=["Role: assembly", "Owns: src/a/index.ts"])
            write_task(ph, "F1-05", "other", blocked_by="F1-01", extra=["Role: leaf", "Owns: src/b/**"])
            write_task(ph, "F1-01.1", "fix", blocked_by="F1-01", extra=["Role: contract", "Owns: src/contract.ts, tests/contract/**"])
            mod = load_workflow_module()
            pause = {"fix": "F1-01.1", "fix_file": "phase-1-core/F1-01.1-fix.md", "reporter": "F1-05", "done": ["F1-02"]}
            created, _ = mod["_create_reverify_subtasks"](plan, pause, lang="en", folder="agent_plans/demo")
            self.assertEqual(created, ["F1-02.1"])
            hdr = mod["_read_task_header"](os.path.join(ph, "F1-02.1-reverify-f1-01-1.md"))
            # The done F1-03 joins the Blocked by; src/a/** overlaps F1-04, still to run, and leaves.
            self.assertEqual((hdr["Blocked by"], hdr["Owns"], hdr["Role"]), ("F1-01.1, F1-02, F1-03", "docs/a.md", "verify"))
            res = subprocess.run(["sh", os.path.join(plan, "map.sh")], capture_output=True, text=True)
            self.assertEqual((res.returncode, res.stderr), (0, ""))
            self.assertTrue(mod["_globs_overlap"]("**/*.test.ts", "core/reader/**"))
            self.assertTrue(mod["_globs_overlap"]("core/reader/**", "core/reader"))
            self.assertFalse(mod["_globs_overlap"]("src/a/*.ts", "src/a/b/c.ts"))

    def test_paused_task_that_completes_gets_its_reverify_subtask(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-01", "contract", tier="junior")
                write_task(ph, "F1-02", "leaf", tier="junior", extra=["Owns: src/leaf/**"])
                marker = os.path.join(plan, ".pause")

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    if tid == "F1-01":
                        write_task(ph, "F1-01.1", "fix", tier="junior")
                        mark_done_and_close(plan, tid)
                        return {
                            "result": "COMPLETED", "task": tid, "done": "contract", "next_step": "—",
                            "contract_break": "F1-01.1 — affects: F1-02",
                        }
                    if tid == "F1-02":
                        # Paused while it runs, it still closes on the old contract.
                        for _ in range(20):
                            await asyncio.sleep(0.01)
                            if os.path.exists(marker):
                                break
                    mark_done_and_close(plan, tid)
                    return {"result": "COMPLETED", "task": tid, "done": f"done {tid}", "next_step": "—"}

                g, w_calls, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2}
                mod = load_workflow_module(g)
                res = await mod["main"]()

                sub = os.path.join(ph, "F1-02.1-reverify-f1-01-1.md")
                self.assertTrue(os.path.exists(sub), os.listdir(ph))
                hdr_s = mod["_read_task_header"](sub)
                self.assertEqual((hdr_s["Type"], hdr_s["Blocked by"], hdr_s["Owns"]), ("review", "F1-01.1, F1-02", "src/leaf/**"))
                self.assertIn("reverify F1-02 against the fix F1-01.1", read_text(sub))
                order = [(c["role"] or "").split(" ")[0] for c in w_calls]
                self.assertEqual(order.count("F1-02"), 1)
                self.assertIn("F1-02.1", order)
                p = res["pauses"][0]
                self.assertEqual((p["fix"], p["reverify"]), ("F1-01.1", ["F1-02.1"]))
                journal = read_text(os.path.join(plan, res["journal"]))
                self.assertIn("completed while paused by F1-01.1: reverify F1-02.1", journal)

        asyncio.run(run())

    def test_reporter_that_stops_on_its_own_break_waits_for_the_fix_without_escalation(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-05", "page", tier="mid")
                calls: Dict[str, int] = {}

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    calls[tid] = calls.get(tid, 0) + 1
                    if tid == "F1-05" and calls[tid] == 1:
                        # The worker creates its fix and stops; it does not edit its own Blocked by.
                        write_task(ph, "F1-05.1", "fix", tier="mid")
                        return {
                            "result": "INTERRUPTED", "task": tid, "done": "half", "next_step": "resume after the fix",
                            "contract_break": "F1-05.1 — affects: F1-05",
                        }
                    mark_done_and_close(plan, tid)
                    return {"result": "COMPLETED", "task": tid, "done": f"done {tid}", "next_step": "—"}

                g, w_calls, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir, "parallel_limit": 2}
                mod = load_workflow_module(g)
                res = await mod["main"]()

                order = [(c["role"] or "").split(" ")[0] for c in w_calls]
                self.assertEqual(order, ["F1-05", "F1-05.1", "F1-05"])
                mid = mod["_tier_model"]("mid")
                self.assertEqual([c["model"] for c in w_calls], [mid, mid, mid])
                self.assertIn("(fix F1-05.1)", w_calls[2]["prompt"])
                self.assertIn("continue from its last `Next step:`", w_calls[2]["prompt"])
                hdr = mod["_read_task_header"](os.path.join(ph, "F1-05-page.md"))
                self.assertEqual((hdr["Status"], hdr["Blocked by"]), ("done", "F1-05.1"))
                self.assertFalse(os.path.exists(os.path.join(plan, ".pause")))
                p = res["pauses"][0]
                self.assertEqual((p["fix"], p["reporter"], p["paused"], p["state"]), ("F1-05.1", "F1-05", ["F1-05"], "resumed"))
                self.assertEqual(res["waiting_on_owner"], [])
                journal = read_text(os.path.join(plan, res["journal"]))
                self.assertIn("paused until F1-05.1 closes", journal)
                self.assertNotIn("escalated from", journal)

        asyncio.run(run())

    def test_outside_owns_gives_a_subtask_to_the_owner_and_the_asker_waits_for_it(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-01", "api", tier="mid", status="done", extra=["Owns: src/api/**"])
                write_task(ph, "F1-02", "page", tier="junior", extra=["Owns: src/page/**"])
                calls: Dict[str, int] = {}

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    calls[tid] = calls.get(tid, 0) + 1
                    if tid == "F1-02" and calls[tid] == 1:
                        return {
                            "result": "BLOCKED", "task": tid, "done": "page without route", "next_step": "wait for the route",
                            "outside_owns": ["src/api/routes.ts — register the page route", "docs/guide.md — mention the page"],
                        }
                    mark_done_and_close(plan, tid)
                    return {"result": "COMPLETED", "task": tid, "done": f"done {tid}", "next_step": "—"}

                g, w_calls, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                res = await load_workflow_module(g)["main"]()

                sub = os.path.join(ph, "F1-01.1-outside-owns-f1-02.md")
                self.assertTrue(os.path.exists(sub), os.listdir(ph))
                hdr_s = load_workflow_module()["_read_task_header"](sub)
                self.assertEqual((hdr_s["Owns"], hdr_s["Type"], hdr_s["Tier"]), ("src/api/routes.ts", "code", "mid"))
                self.assertIn("register the page route", read_text(sub))
                hdr_b = load_workflow_module()["_read_task_header"](os.path.join(ph, "F1-02-page.md"))
                self.assertEqual((hdr_b["Status"], hdr_b["Blocked by"]), ("done", "F1-01.1"))
                self.assertFalse(os.path.exists(os.path.join(plan, ".pause")))
                order = [(c["role"] or "").split(" ")[0] for c in w_calls]
                self.assertEqual(order, ["F1-02", "F1-01.1", "F1-02"])
                self.assertEqual(w_calls[0]["model"], w_calls[2]["model"])
                self.assertIn("The change asked outside your `Owns:` landed", w_calls[2]["prompt"])
                outs = {o["request"]: o for o in res["outside_owns"]}
                self.assertEqual(outs["src/api/routes.ts — register the page route"]["subtask"], "F1-01.1")
                self.assertEqual(outs["docs/guide.md — mention the page"]["subtask"], "")
                self.assertEqual([w["id"] for w in res["waiting_on_owner"]], ["F1-02"])
                self.assertIn("docs/guide.md", res["waiting_on_owner"][0]["action"])

        asyncio.run(run())

    def test_without_contract_break_nothing_pauses(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws")
                plan, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-01", "a", tier="junior")
                write_task(ph, "F1-02", "b", tier="junior", blocked_by="F1-01")
                before = sorted(os.listdir(ph))

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    mark_done_and_close(plan, tid)
                    return {"result": "COMPLETED", "task": tid, "done": "done", "next_step": "—", "contract_break": "—", "outside_owns": []}

                g, w_calls, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {"plan_folder": "agent_plans/demo", "plugin_root": plugin_dir}
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(sorted(os.listdir(ph)), before)
                self.assertFalse(os.path.exists(os.path.join(plan, ".pause")))
                self.assertEqual((res["pauses"], res["outside_owns"]), ([], []))
                self.assertEqual(len(w_calls), 2)
                hdr_b = load_workflow_module()["_read_task_header"](os.path.join(ph, "F1-02-b.md"))
                self.assertEqual(hdr_b["Blocked by"], "F1-01")

        asyncio.run(run())

    def test_task_review_worker_reviewer_fix_before_share_cherry_pick(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws-share-task")
                _, ph = make_plan(ws, lang="en", profile="full")
                write_task(ph, "F1-01", "feature", tier="mid")
                git_init_repo(ws)

                wt_root = os.path.join(td, "wts")
                os.makedirs(wt_root, exist_ok=True)
                events: List[str] = []

                async def handler(ag):
                    if "Fix" in (ag.role or ""):
                        events.append("fix_worker")
                        # Confirm commits were NOT cherry-picked to main yet!
                        self.assertFalse(os.path.exists(os.path.join(ws, "feature.txt")))
                        wt = os.path.join(wt_root, "wt-fix")
                        br = "wf-F1-01-fix"
                        subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                        # Fast-forward unintegrated commit mentioned in prompt
                        shas = re.findall(r"\b[0-9a-f]{40}\b", ag.prompt)
                        self.assertTrue(shas, f"Fix prompt should include unintegrated commit SHA: {ag.prompt}")
                        subprocess.run(["git", "-C", wt, "merge", "--ff-only", shas[-1]], check=True)
                        with open(os.path.join(wt, "feature.txt"), "w", encoding="utf-8") as fh:
                            fh.write("fixed\n")
                        subprocess.run(["git", "-C", wt, "add", "feature.txt"], check=True)
                        subprocess.run(["git", "-C", wt, "commit", "-q", "-m", "fix feature"], check=True)
                        h_fix = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                        return {"result": "COMPLETED", "task": "F1-01", "done": "Added missing edge case fix", "commits": [h_fix], "branch": br, "next_step": "—"}

                    events.append("worker")
                    wt = os.path.join(wt_root, "wt-w")
                    br = "wf-F1-01"
                    subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                    with open(os.path.join(wt, "feature.txt"), "w", encoding="utf-8") as fh:
                        fh.write("buggy\n")
                    subprocess.run(["git", "-C", wt, "add", "feature.txt"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", "add feature"], check=True)
                    h1 = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                    mark_done_and_close(os.path.join(wt, "agent_plans", "demo"), "F1-01")
                    subprocess.run(["git", "-C", wt, "add", "agent_plans/demo/phase-1-core/F1-01-feature.md"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", "close F1-01"], check=True)
                    h2 = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                    return {"result": "COMPLETED", "task": "F1-01", "done": "Implemented feature", "commits": [h1, h2], "branch": br, "next_step": "—"}

                async def reviewer_handler(ag, prompt, turn_num):
                    events.append(f"reviewer_turn_{turn_num}")
                    # Main working tree must NOT contain feature.txt while under pre-merge review!
                    self.assertFalse(os.path.exists(os.path.join(ws, "feature.txt")))
                    if turn_num == 1:
                        return {
                            "approved": False,
                            "summary": "Needs fix in feature.txt",
                            "issues": ["feature.txt says buggy instead of fixed"],
                            "fix_instructions": "Update feature.txt to fixed",
                        }
                    return {"approved": True, "summary": "All issues resolved", "issues": []}

                g, w_calls, r_turns, _ = make_runtime_primitives(ws, handler, reviewer_handler)
                g["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "workspace_mode": "share",
                    "review_mode": "task",
                    "max_review_rounds": 1,
                }
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(events, ["worker", "reviewer_turn_1", "fix_worker", "reviewer_turn_2"])
                self.assertEqual(len(w_calls), 2)
                self.assertEqual(len(r_turns), 2)
                self.assertEqual(res["progress"]["done"], 1)
                self.assertEqual(read_text(os.path.join(ws, "feature.txt")), "fixed\n")
                self.assertEqual(len(res["integrated_commits"]), 3)
                self.assertTrue(res["reviews"][0]["approved"])
                self.assertEqual(res["reviews"][0]["rounds"], 1)

        asyncio.run(run())

    def test_share_integration_makes_the_log_and_the_result_cite_the_plan_branch(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws-share-hashes")
                pdir, ph = make_plan(ws, lang="en", profile="lean")
                write_task(ph, "F1-01", "alpha", tier="mid")
                write_task(ph, "F1-02", "beta", tier="mid")
                git_init_repo(ws)
                wt_root = os.path.join(td, "wts")
                os.makedirs(wt_root, exist_ok=True)
                old_hashes: Dict[str, str] = {}

                def git_out(*argv: str) -> str:
                    return subprocess.run(["git", *argv], capture_output=True, text=True, check=True).stdout.strip()

                async def handler(ag):
                    tid = (ag.role or "").split(" ")[0]
                    slug = "alpha" if tid == "F1-01" else "beta"
                    wt = os.path.join(wt_root, f"wt-{tid}")
                    br = f"wf-{tid}"
                    subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                    with open(os.path.join(wt, f"{slug}.txt"), "w", encoding="utf-8") as fh:
                        fh.write(f"{slug}\n")
                    subprocess.run(["git", "-C", wt, "add", f"{slug}.txt"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", f"add {slug}"], check=True)
                    h1 = git_out("-C", wt, "rev-parse", "HEAD")
                    old_hashes[tid] = h1
                    task_rel = f"agent_plans/demo/phase-1-core/{tid}-{slug}.md"
                    with open(os.path.join(wt, task_rel), "a", encoding="utf-8") as fh:
                        fh.write(f"- Commits: demo {h1[:7]} — add {slug} (also `{h1[:12]}`)\n")
                    mark_done_and_close(os.path.join(wt, "agent_plans", "demo"), tid)
                    subprocess.run(["git", "-C", wt, "add", task_rel], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", f"close {tid}"], check=True)
                    h2 = git_out("-C", wt, "rev-parse", "HEAD")
                    return {"result": "COMPLETED", "task": tid, "done": f"Added {slug}", "commits": [h1, h2], "branch": br, "next_step": "—"}

                g, _, _, _ = make_runtime_primitives(ws, handler)
                g["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "workspace_mode": "share",
                    "review_mode": "off",
                    "parallel_limit": 2,
                }
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(res["progress"]["done"], 2)

                def on_branch(sha: str) -> bool:
                    return subprocess.run(["git", "-C", ws, "merge-base", "--is-ancestor", sha, "HEAD"], capture_output=True).returncode == 0

                # The two workers started from the same commit, so at least the second pick got a new hash.
                moved = [tid for tid, h in old_hashes.items() if not on_branch(h)]
                self.assertTrue(moved, "expected at least one cherry-pick to change the commit hash")
                self.assertEqual([sha for sha in res["integrated_commits"] if not on_branch(sha)], [])
                for tid, slug in (("F1-01", "alpha"), ("F1-02", "beta")):
                    log_line = [ln for ln in read_text(os.path.join(ph, f"{tid}-{slug}.md")).splitlines() if ln.startswith("- Commits: demo ")][-1]
                    cited = re.findall(r"[0-9a-f]{7,40}", log_line)
                    self.assertEqual(len(cited), 2, log_line)
                    self.assertEqual([len(c) for c in cited], [7, 12])
                    for c in cited:
                        self.assertTrue(on_branch(c), f"{tid} log cites {c}, which is not on the plan branch: {log_line}")
                self.assertEqual(git_out("-C", ws, "status", "--porcelain", "--", "agent_plans/demo/phase-1-core"), "")
                journal = "".join(read_text(os.path.join(pdir, "notes", fn)) for fn in os.listdir(os.path.join(pdir, "notes")))
                for tid in moved:
                    self.assertNotIn(old_hashes[tid][:7], journal)

        asyncio.run(run())

    def test_rewrite_log_hashes_only_under_the_log_and_only_whole_abbreviations(self):
        mod = load_workflow_module()
        old = "c38a66d0f1e2d3c4b5a697887766554433221100"
        new = "76475f79db0a1b2c3d4e5f60718293a4b5c6d7e8"
        text = "\n".join(
            [
                "# F1-01 - x",
                f"The goal cites {old[:7]} too.",
                "## Log",
                f"- Commits: demo {old[:7]} — add; demo {old[:10]} again (`{old}`); x{old[:7]}y; abcdef0; {old[:6]}",
            ]
        )
        out, count = mod["_rewrite_log_hashes"](text, [(old, new)])
        self.assertEqual(count, 3)
        self.assertEqual(out.splitlines()[1], f"The goal cites {old[:7]} too.")
        self.assertEqual(out.splitlines()[3], f"- Commits: demo {new[:7]} — add; demo {new[:10]} again (`{new}`); x{old[:7]}y; abcdef0; {old[:6]}")
        self.assertEqual(mod["_rewrite_log_hashes"]("no log here " + old[:7], [(old, new)]), ("no log here " + old[:7], 0))

    def test_phase_review_with_fix_round_and_share_integration(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws-phase-fix")
                plan_dir, ph = make_plan(ws, lang="pt-BR", profile="full")
                write_task(ph, "F1-01", "core", tier="mid")
                write_task(ph, "F1-02", "wire", tier="mid", blocked_by="F1-01")
                git_init_repo(ws)
                wt_root = os.path.join(td, "wts-ph")
                os.makedirs(wt_root, exist_ok=True)

                async def handler(ag):
                    if "Fix" in (ag.role or ""):
                        wt = os.path.join(wt_root, "wt-ph-fix")
                        br = "wf-phase-fix"
                        subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                        with open(os.path.join(wt, "phase_fix.txt"), "w", encoding="utf-8") as fh:
                            fh.write("resolved\n")
                        subprocess.run(["git", "-C", wt, "add", "phase_fix.txt"], check=True)
                        subprocess.run(["git", "-C", wt, "commit", "-q", "-m", "phase fix"], check=True)
                        h_f = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                        return {"result": "COMPLETED", "task": "F1-02", "done": "Applied phase fix", "commits": [h_f], "branch": br, "next_step": "—"}

                    tid = re.search(r"(F\d+-\d+)", ag.role).group(1)
                    wt = os.path.join(wt_root, f"wt-{tid}")
                    br = f"wf-ph-{tid}"
                    subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                    with open(os.path.join(wt, f"{tid}.txt"), "w", encoding="utf-8") as fh:
                        fh.write(tid + "\n")
                    subprocess.run(["git", "-C", wt, "add", f"{tid}.txt"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", tid], check=True)
                    mark_done_and_close(os.path.join(wt, "agent_plans", "demo"), tid)
                    slug = "core" if tid == "F1-01" else "wire"
                    subprocess.run(["git", "-C", wt, "add", f"agent_plans/demo/phase-1-core/{tid}-{slug}.md"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", f"close {tid}"], check=True)
                    h = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                    return {"result": "COMPLETED", "task": tid, "done": f"Done {tid}", "commits": [h], "branch": br, "next_step": "—"}

                async def reviewer_handler(ag, prompt, turn_num):
                    if turn_num == 1:
                        self.assertIn("F1-01", prompt)
                        self.assertIn("F1-02", prompt)
                        return {"approved": False, "summary": "Missing integration file", "issues": ["Need phase_fix.txt"]}
                    return {"approved": True, "summary": "Phase verified", "issues": []}

                g, w_calls, r_turns, _ = make_runtime_primitives(ws, handler, reviewer_handler)
                g["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "workspace_mode": "share",
                    "review_mode": "phase",
                }
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(len(w_calls), 3)
                self.assertEqual(len(r_turns), 2)
                self.assertTrue(res["reviews"][0]["approved"])
                self.assertEqual(res["reviews"][0]["rounds"], 1)
                self.assertEqual(read_text(os.path.join(ws, "phase_fix.txt")), "resolved\n")
                journal_txt = read_text(os.path.join(plan_dir, res["journal"]))
                self.assertIn("#### ", journal_txt)

        asyncio.run(run())

    def test_task_review_rejection_bounds_loop_and_blocks_cherry_pick(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws-reject")
                _, ph = make_plan(ws, lang="pt-BR", profile="full")
                write_task(ph, "F1-01", "bad", tier="senior")
                git_init_repo(ws)
                wt_root = os.path.join(td, "wts")
                os.makedirs(wt_root, exist_ok=True)

                async def handler(ag):
                    suffix = "fix" if "Fix" in (ag.role or "") else "init"
                    wt = os.path.join(wt_root, f"wt-{suffix}")
                    br = f"wf-F1-01-{suffix}"
                    subprocess.run(["git", "-C", ws, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                    with open(os.path.join(wt, f"{suffix}.txt"), "w", encoding="utf-8") as fh:
                        fh.write("still broken\n")
                    subprocess.run(["git", "-C", wt, "add", f"{suffix}.txt"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", suffix], check=True)
                    if suffix == "init":
                        mark_done_and_close(os.path.join(wt, "agent_plans", "demo"), "F1-01")
                        subprocess.run(["git", "-C", wt, "add", "agent_plans/demo/phase-1-core/F1-01-bad.md"], check=True)
                        subprocess.run(["git", "-C", wt, "commit", "-q", "-m", "close"], check=True)
                    h = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                    return {"result": "COMPLETED", "task": "F1-01", "done": suffix, "commits": [h], "branch": br, "next_step": "—"}

                async def reviewer_handler(ag, prompt, turn_num):
                    return {"approved": False, "summary": "Still failing", "issues": ["Broken invariant"]}

                g, w_calls, r_turns, _ = make_runtime_primitives(ws, handler, reviewer_handler)
                g["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "workspace_mode": "share",
                    "review_mode": "task",
                    "max_review_rounds": 1,
                }
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(len(w_calls), 2)
                self.assertEqual(len(r_turns), 2)
                self.assertEqual(res["progress"]["done"], 0)
                self.assertEqual(res["integrated_commits"], [])
                self.assertFalse(os.path.exists(os.path.join(ws, "init.txt")))
                self.assertFalse(res["reviews"][0]["approved"])
                self.assertTrue(res["waiting_on_owner"])
                task_txt = read_text(os.path.join(ph, "F1-01-bad.md"))
                self.assertIn("Status: in-progress", task_txt)
                self.assertIn("Next step: Waiting on owner:", task_txt)

        asyncio.run(run())

    def test_trajectory_and_transcript_mining_on_escalation_and_smoke_regression(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)

                # Part A: pro escalation injects mined trajectory + transcript errors
                ws_esc = os.path.join(td, "ws-esc")
                plan_esc, ph_esc = make_plan(ws_esc, lang="pt-BR", profile="lean")
                write_task(ph_esc, "F1-01", "flaky", tier="junior")
                tr_file = os.path.join(td, "conv.jsonl")
                with open(tr_file, "w", encoding="utf-8") as fh:
                    fh.write(
                        json.dumps(
                            {
                                "step_index": 2,
                                "tool": "run_command",
                                "status": "ERROR",
                                "args": {"CommandLine": "npm run typecheck"},
                                "output": "TS2345: Argument of type string is not assignable",
                            }
                        )
                        + "\n"
                    )
                traj_steps = [
                    {"index": 2, "tool": "run_command", "status": "CLEARED", "args": {"CommandLine": "npm run typecheck"}, "output": None},
                    {
                        "index": 4,
                        "tool": "run_command",
                        "status": "ERROR",
                        "args": {"CommandLine": "npm test"},
                        "output": "Command exited with code 1.\nFAIL src/foo.test.ts\nExpected true got false",
                    },
                ]
                attempts = {"count": 0}

                async def h_esc(ag):
                    attempts["count"] += 1
                    if attempts["count"] == 1:
                        return {"result": "INTERRUPTED", "task": "F1-01", "done": "partial", "surprises": "unit test failed", "next_step": "fix test"}
                    self.assertEqual(ag.model, "pro")
                    self.assertIn("Expected true got false", ag.prompt)
                    self.assertIn("TS2345", ag.prompt)
                    mark_done_and_close(plan_esc, "F1-01")
                    return {"result": "COMPLETED", "task": "F1-01", "done": "fixed on pro", "next_step": "—"}

                g_esc, _, _, traj_calls = make_runtime_primitives(ws_esc, h_esc, trajectory_steps=traj_steps)
                g_esc["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "transcript_path": tr_file,
                }
                res_esc = await load_workflow_module(g_esc)["main"]()
                self.assertEqual(res_esc["progress"]["done"], 1)
                self.assertEqual(len(traj_calls), 1)
                self.assertEqual(traj_calls[0]["tools"], ["run_command"])
                journal_txt = read_text(os.path.join(plan_esc, res_esc["journal"]))
                self.assertIn("trajectory(1)", journal_txt)

                # Part B: smoke regression mines trajectory error context
                ws_smk = os.path.join(td, "ws-smk")
                _, ph_smk = make_plan(ws_smk, lang="pt-BR", profile="full")
                write_task(ph_smk, "F1-01", "s1", tier="junior")
                write_task(ph_smk, "F1-02", "s2", tier="junior")
                git_init_repo(ws_smk)
                wt_root = os.path.join(td, "wts-smk")
                os.makedirs(wt_root, exist_ok=True)

                async def h_smk(ag):
                    tid = re.search(r"(F\d+-\d+)", ag.role).group(1)
                    wt = os.path.join(wt_root, f"wt-{tid}")
                    br = f"wf-smk-{tid}"
                    subprocess.run(["git", "-C", ws_smk, "worktree", "add", "-q", "-b", br, wt, "HEAD"], check=True)
                    with open(os.path.join(wt, f"{tid}.txt"), "w", encoding="utf-8") as fh:
                        fh.write(tid + "\n")
                    subprocess.run(["git", "-C", wt, "add", f"{tid}.txt"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", tid], check=True)
                    mark_done_and_close(os.path.join(wt, "agent_plans", "demo"), tid)
                    slug = "s1" if tid == "F1-01" else "s2"
                    subprocess.run(["git", "-C", wt, "add", f"agent_plans/demo/phase-1-core/{tid}-{slug}.md"], check=True)
                    subprocess.run(["git", "-C", wt, "commit", "-q", "-m", f"close {tid}"], check=True)
                    h = subprocess.run(["git", "-C", wt, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
                    return {"result": "COMPLETED", "task": tid, "done": tid, "commits": [h], "branch": br, "next_step": "—"}

                g_smk, _, _, traj_smk_calls = make_runtime_primitives(ws_smk, h_smk, trajectory_steps=traj_steps)
                g_smk["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "workspace_mode": "share",
                    "smoke_command": ["sh", "-c", "echo smoke_boom >&2; exit 1"],
                }
                res_smk = await load_workflow_module(g_smk)["main"]()
                self.assertEqual(res_smk["status"], "stopped_smoke_regression")
                self.assertEqual(len(traj_smk_calls), 1)
                self.assertTrue(res_smk["regressions"])
                self.assertEqual(len(res_smk["regressions"][0]["trajectory_errors"]), 1)
                self.assertIn("Expected true got false", res_smk["regressions"][0]["context"])

        asyncio.run(run())

    def test_visual_verification_in_worker_reviewer_and_report(self):
        async def run():
            with tempfile.TemporaryDirectory() as td:
                plugin_dir = make_plugin_dir(td)
                ws = os.path.join(td, "ws-visual")
                plan_dir, ph = make_plan(ws, lang="pt-BR", profile="full")

                ui_task_path = os.path.join(ph, "F1-01-ui.md")
                with open(ui_task_path, "w", encoding="utf-8") as fh:
                    fh.write(
                        "\n".join(
                            [
                                "Status: ready",
                                "Type: code",
                                "Track: ui",
                                "Tier: mid",
                                "",
                                "# F1-01 - Render panel cards",
                                "",
                                "## Done when",
                                "- [ ] [browser] http://localhost:5173/panel — Verify cards render cleanly",
                                "",
                                "## Log",
                                "",
                            ]
                        )
                    )
                write_task(ph, "F1-02", "backend", tier="junior")

                async def worker_handler(ag):
                    tid = re.search(r"(F\d+-\d+)", ag.role).group(1)
                    if tid == "F1-01":
                        self.assertIn("http://localhost:5173/panel", ag.prompt)
                        self.assertIn("browser", ag.prompt)
                        txt = read_text(ui_task_path)
                        txt = txt.rstrip() + "\n- Evidência browser (BROWSER_HOST_FACTS): `/tmp/shots/f1-01.png`\n"
                        with open(ui_task_path, "w", encoding="utf-8") as fh:
                            fh.write(txt)
                        mark_done_and_close(plan_dir, "F1-01")
                        return {"result": "COMPLETED", "task": "F1-01", "done": "UI verified at /tmp/shots/f1-01.png", "next_step": "—"}
                    self.assertNotIn("Verificação visual obrigatória", ag.prompt)
                    mark_done_and_close(plan_dir, "F1-02")
                    return {"result": "COMPLETED", "task": "F1-02", "done": "Backend ok", "next_step": "—"}

                async def reviewer_handler(ag, prompt, turn_num):
                    self.assertIn("http://localhost:5173/panel", prompt)
                    self.assertIn("/tmp/shots/f1-01.png", prompt)
                    return {"approved": True, "summary": "Visual evidence verified", "issues": []}

                g, _, r_turns, _ = make_runtime_primitives(ws, worker_handler, reviewer_handler)
                g["args"] = {
                    "plan_folder": "agent_plans/demo",
                    "plugin_root": plugin_dir,
                    "review_mode": "phase",
                }
                res = await load_workflow_module(g)["main"]()
                self.assertEqual(res["progress"]["done"], 2)
                self.assertEqual(len(r_turns), 1)
                self.assertEqual(len(res["visual_verifications"]), 1)
                vv = res["visual_verifications"][0]
                self.assertEqual(vv["task"], "F1-01")
                self.assertTrue(vv["has_evidence"])
                self.assertEqual(vv["screenshots"], ["/tmp/shots/f1-01.png"])
                journal_txt = read_text(os.path.join(plan_dir, res["journal"]))
                self.assertIn("Verificação visual", journal_txt)
                self.assertIn("/tmp/shots/f1-01.png", journal_txt)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main(verbosity=2)
