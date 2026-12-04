"""Offline unittest suite for hosts/antigravity/examples/headless-runner.py."""

import asyncio
import importlib.util
import io
import json
import os
import py_compile
import shutil
import stat
import subprocess
import sys
import tempfile
import types
import unittest
from typing import Any, Dict, List


REPO_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "..")
)
RUNNER_PY = os.path.join(REPO_ROOT, "hosts", "antigravity", "examples", "headless-runner.py")


def load_runner_module() -> Any:
    if not os.path.isfile(RUNNER_PY):
        raise FileNotFoundError(f"Missing headless runner script: {RUNNER_PY}")
    spec = importlib.util.spec_from_file_location("headless_runner", RUNNER_PY)
    if spec is None or spec.loader is None:
        raise ImportError(f"Unable to load module spec from {RUNNER_PY}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def make_plugin_dir(base_dir: str, *, include_scripts: bool = True) -> str:
    pdir = os.path.join(base_dir, "plugin")
    os.makedirs(os.path.join(pdir, "scripts"), exist_ok=True)
    os.makedirs(os.path.join(pdir, "skills", "run"), exist_ok=True)
    if include_scripts:
        for name in ("summary.sh", "boundary.sh"):
            shutil.copy2(
                os.path.join(REPO_ROOT, "core", "scripts", name),
                os.path.join(pdir, "scripts", name),
            )
    for name in ("WORKER.md", "JOURNAL.md"):
        shutil.copy2(
            os.path.join(REPO_ROOT, "agents", "antigravity", "skills", "run", name),
            os.path.join(pdir, "skills", "run", name),
        )
    shutil.copy2(
        os.path.join(REPO_ROOT, "agents", "antigravity", "COMMANDS.md"),
        os.path.join(pdir, "COMMANDS.md"),
    )
    return pdir


def make_plan(
    ws_dir: str,
    *,
    plan_name: str = "demo",
    lang: str = "en",
    profile: str = "full",
) -> tuple[str, str]:
    pdir = os.path.join(ws_dir, "agent_plans", plan_name)
    phdir = os.path.join(pdir, "phase-1-core")
    os.makedirs(phdir, exist_ok=True)
    os.makedirs(os.path.join(pdir, "notes"), exist_ok=True)
    with open(os.path.join(pdir, "plan.json"), "w", encoding="utf-8") as fh:
        json.dump(
            {"contract": 1, "name": plan_name, "language": lang, "profile": profile},
            fh,
        )
    for name in ("status.sh", "task.sh", "map.sh"):
        shutil.copy2(os.path.join(REPO_ROOT, "core", "template", name), os.path.join(pdir, name))
    with open(os.path.join(phdir, "PHASE.md"), "w", encoding="utf-8") as fh:
        fh.write("# Phase 1 - Core\n")
    return pdir, phdir


def write_task(
    phdir: str,
    tid: str,
    slug: str,
    *,
    status: str = "ready",
    ttype: str = "code",
    tier: str = "mid",
    blocked_by: str = "",
) -> str:
    lines = [
        f"Status: {status}",
        f"Type: {ttype}",
        "Track: core",
    ]
    if ttype != "human" and tier:
        lines.append(f"Tier: {tier}")
    if blocked_by:
        lines.append(f"Blocked by: {blocked_by}")
    lines.extend(
        [
            "",
            f"# {tid} - Task {tid}",
            "",
            "## Done when",
            f"- [ ] Verify {tid}",
            "",
            "## Log",
            "",
        ]
    )
    if status == "in-progress":
        lines.extend(
            [
                "### 2026-12-03 - session 1",
                "- Done: partial progress",
                "- Next step: resume work",
                "",
            ]
        )
    path = os.path.join(phdir, f"{tid}-{slug}.md")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    return path


class FakeToolCall:
    def __init__(self, name: str, args: Dict[str, Any]) -> None:
        self.name = name
        self.args = args


class FakeAsyncStream:
    def __init__(self, items: List[Any]) -> None:
        self._items = list(items)

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for item in self._items:
            await asyncio.sleep(0)
            yield item


class FakeResponse:
    def __init__(
        self,
        tokens: List[str],
        thoughts: List[str],
        tool_calls: List[FakeToolCall],
    ) -> None:
        self._tokens = list(tokens)
        self.thoughts = FakeAsyncStream(thoughts)
        self.tool_calls = FakeAsyncStream(tool_calls)

    def __aiter__(self):
        return self._gen()

    async def _gen(self):
        for tok in self._tokens:
            await asyncio.sleep(0)
            yield tok


class HeadlessRunnerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = tempfile.mkdtemp(prefix="pr-headless-test-")

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_py_compile_clean(self) -> None:
        py_compile.compile(RUNNER_PY, doraise=True)

    def test_help_succeeds_without_sdk_or_agy(self) -> None:
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self.tmp_dir}
        proc = subprocess.run(
            [sys.executable, "-B", RUNNER_PY, "--help"],
            capture_output=True,
            text=True,
            env=env,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        for flag in (
            "--plan",
            "--plugin-root",
            "--mode",
            "--dry-run",
            "--max-tasks",
            "--decision-mode",
            "--stream-thoughts",
            "--json",
        ):
            self.assertIn(flag, proc.stdout)

    def test_cli_arg_parsing_defaults_and_validation(self) -> None:
        mod = load_runner_module()
        args = mod.parse_args(["--plan", "demo"])
        self.assertEqual(args.plan, "demo")
        self.assertEqual(args.mode, "dry-run")
        self.assertEqual(args.decision_mode, "prepare")
        self.assertFalse(args.dry_run)
        self.assertFalse(args.stream_thoughts)
        self.assertFalse(args.json)
        self.assertIsNone(args.max_tasks)

        custom = mod.parse_args(
            [
                "--plan",
                "agent_plans/demo",
                "--plugin-root",
                "/tmp/pr",
                "--mode",
                "sdk",
                "--max-tasks",
                "3",
                "--decision-mode",
                "decide",
                "--stream-thoughts",
                "--json",
            ]
        )
        self.assertEqual(custom.mode, "sdk")
        self.assertEqual(custom.max_tasks, 3)
        self.assertEqual(custom.decision_mode, "decide")
        self.assertTrue(custom.stream_thoughts)
        self.assertTrue(custom.json)

        with self.assertRaises(SystemExit):
            mod.parse_args(["--plan", "demo", "--max-tasks", "0"])

    def test_plan_resolution_by_name_and_path(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-resolve")
        plan_dir, _ = make_plan(ws, plan_name="alpha")
        self.assertEqual(mod.resolve_plan_dir("alpha", ws), os.path.abspath(plan_dir))
        self.assertEqual(mod.resolve_plan_dir(plan_dir, ws), os.path.abspath(plan_dir))
        with self.assertRaises(FileNotFoundError):
            mod.resolve_plan_dir("missing-plan", ws)

    def test_owner_boundary_prepare_vs_decide_and_max_tasks(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-boundary")
        plugin_dir = make_plugin_dir(self.tmp_dir)
        plan_dir, phdir = make_plan(ws, plan_name="demo")
        write_task(phdir, "F1-01", "first", ttype="code", tier="junior")
        write_task(phdir, "F1-02", "second", ttype="code", tier="mid")
        write_task(phdir, "F1-03", "decision", ttype="decision", tier="senior")
        write_task(phdir, "F1-04", "human", ttype="human")
        write_task(phdir, "F1-05", "running", status="in-progress", ttype="code", tier="mid")
        write_task(phdir, "F1-06", "blocked", ttype="code", tier="junior", blocked_by="F1-01")

        state = mod.inspect_plan_state(plan_dir, plugin_dir, ws)
        self.assertIn("F1-03", state["boundary_output"])
        self.assertIn("F1-04", state["boundary_output"])

        prep = mod.select_headless_tasks(state["summary"], decision_mode="prepare", max_tasks=None)
        self.assertEqual([t["id"] for t in prep["selected"]], ["F1-01", "F1-02"])
        owner_ids_prep = [t["id"] for t in prep["owner_boundary"]]
        self.assertIn("F1-03", owner_ids_prep)
        self.assertIn("F1-04", owner_ids_prep)
        self.assertEqual([t["id"] for t in prep["in_progress"]], ["F1-05"])

        dec = mod.select_headless_tasks(state["summary"], decision_mode="decide", max_tasks=None)
        self.assertEqual([t["id"] for t in dec["selected"]], ["F1-01", "F1-02", "F1-03"])
        self.assertEqual([t["id"] for t in dec["owner_boundary"]], ["F1-04"])

        capped = mod.select_headless_tasks(state["summary"], decision_mode="prepare", max_tasks=1)
        self.assertEqual([t["id"] for t in capped["selected"]], ["F1-01"])
        self.assertEqual([t["id"] for t in capped["deferred"]], ["F1-02"])

    def test_dry_run_json_without_dependencies_is_read_only(self) -> None:
        ws = os.path.join(self.tmp_dir, "ws-dry")
        plugin_dir = make_plugin_dir(self.tmp_dir)
        plan_dir, phdir = make_plan(ws, plan_name="demo")
        write_task(phdir, "F1-01", "impl", ttype="code", tier="mid")
        write_task(phdir, "F1-02", "decide", ttype="decision", tier="senior")
        write_task(phdir, "F1-03", "manual", ttype="human")

        proc = subprocess.run(
            [
                sys.executable,
                "-B",
                RUNNER_PY,
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "dry-run",
                "--decision-mode",
                "prepare",
                "--json",
            ],
            cwd=ws,
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        data = json.loads(proc.stdout)
        self.assertEqual(data["mode"], "dry-run")
        self.assertEqual(data["status"], "dry_run")
        self.assertEqual(data["decision_mode"], "prepare")
        self.assertEqual([t["id"] for t in data["selected_tasks"]], ["F1-01"])
        self.assertEqual({t["id"] for t in data["owner_boundary_tasks"]}, {"F1-02", "F1-03"})
        self.assertIn("F1-01", data["prompt"])
        self.assertIn("agy", data["cli_command"])
        self.assertEqual(os.listdir(os.path.join(plan_dir, "notes")), [])

    def test_friendly_fallback_when_scripts_or_jq_missing(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-fallback")
        empty_plugin = make_plugin_dir(os.path.join(self.tmp_dir, "empty-plug"), include_scripts=False)
        plan_dir, phdir = make_plan(ws, plan_name="demo")
        write_task(phdir, "F1-01", "impl", ttype="code", tier="mid")
        write_task(phdir, "F1-02", "manual", ttype="human")

        orig_which = mod.shutil.which
        orig_repo_fallback = mod._repo_script_fallback
        try:
            mod.shutil.which = lambda name: None if name == "jq" else orig_which(name)
            mod._repo_script_fallback = lambda name, repo_root: ""
            state = mod.inspect_plan_state(plan_dir, empty_plugin, ws)
        finally:
            mod.shutil.which = orig_which
            mod._repo_script_fallback = orig_repo_fallback

        self.assertTrue(state["warnings"])
        self.assertIn("status.sh", " ".join(state["warnings"]))
        self.assertEqual([t["id"] for t in state["summary"]["tasks"] if t["group"] == "available"], ["F1-01"])
        self.assertIn("F1-02", state["boundary_output"])

    def test_cli_command_construction_dry_run_and_execution(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-cli")
        plugin_dir = make_plugin_dir(self.tmp_dir)
        plan_dir, phdir = make_plan(ws, plan_name="demo")
        write_task(phdir, "F1-01", "impl", ttype="code", tier="mid")

        argv = mod.build_cli_command(
            agy_bin="agy",
            prompt="hello plan",
            output_format="stream-json",
            skip_permissions=True,
        )
        self.assertEqual(
            argv,
            ["agy", "--output-format", "stream-json", "--dangerously-skip-permissions", "-p", "hello plan"],
        )

        # Missing agy binary fails cleanly with actionable message.
        args_missing = mod.parse_args(
            [
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "cli",
                "--agy-bin",
                "definitely-missing-agy-binary",
                "--json",
            ]
        )
        out_buf = io.StringIO()
        err_buf = io.StringIO()
        rc_missing, payload_missing = mod.execute_runner(args_missing, repo_root=ws, out_stream=out_buf, err_stream=err_buf)
        self.assertNotEqual(rc_missing, 0)
        self.assertIn("agy", payload_missing["error"])

        # CLI dry-run succeeds without agy binary and prints command + prompt.
        args_dry = mod.parse_args(
            [
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "cli",
                "--dry-run",
                "--agy-bin",
                "definitely-missing-agy-binary",
            ]
        )
        out_dry = io.StringIO()
        rc_dry, payload_dry = mod.execute_runner(args_dry, repo_root=ws, out_stream=out_dry, err_stream=io.StringIO())
        self.assertEqual(rc_dry, 0)
        self.assertEqual(payload_dry["status"], "dry_run")
        self.assertIn("definitely-missing-agy-binary", out_dry.getvalue())
        self.assertIn("F1-01", out_dry.getvalue())

        # Fake executable agy script records invocation and writes journal.
        fake_agy = os.path.join(self.tmp_dir, "fake-agy")
        args_log = os.path.join(self.tmp_dir, "agy-argv.json")
        with open(fake_agy, "w", encoding="utf-8") as fh:
            fh.write(
                f"#!{sys.executable}\n"
                "import json, sys\n"
                f"with open({args_log!r}, 'w', encoding='utf-8') as f:\n"
                "    json.dump(sys.argv[1:], f)\n"
                "print(json.dumps({'result': 'ok'}))\n"
            )
        os.chmod(fake_agy, os.stat(fake_agy).st_mode | stat.S_IXUSR)

        args_run = mod.parse_args(
            [
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "cli",
                "--agy-bin",
                fake_agy,
                "--json",
            ]
        )
        out_run = io.StringIO()
        rc_run, payload_run = mod.execute_runner(args_run, repo_root=ws, out_stream=out_run, err_stream=io.StringIO())
        self.assertEqual(rc_run, 0)
        self.assertEqual(payload_run["status"], "completed")
        with open(args_log, "r", encoding="utf-8") as fh:
            recorded_argv = json.load(fh)
        self.assertEqual(recorded_argv[:2], ["--output-format", "json"])
        self.assertEqual(recorded_argv[2], "-p")
        self.assertIn("F1-01", recorded_argv[3])
        notes_files = os.listdir(os.path.join(plan_dir, "notes"))
        self.assertTrue(any(fn.startswith("run-") and fn.endswith(".md") for fn in notes_files))

    def test_sdk_missing_package_and_owner_short_circuit(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-sdk-miss")
        plugin_dir = make_plugin_dir(self.tmp_dir)
        plan_dir, phdir = make_plan(ws, plan_name="demo")
        write_task(phdir, "F1-01", "manual", ttype="human")
        write_task(phdir, "F1-02", "decide", ttype="decision", tier="senior")

        # Only owner tasks remain under prepare -> stops cleanly without loading SDK.
        args_owner = mod.parse_args(
            [
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "sdk",
                "--decision-mode",
                "prepare",
                "--json",
            ]
        )
        rc_owner, payload_owner = mod.execute_runner(
            args_owner, repo_root=ws, out_stream=io.StringIO(), err_stream=io.StringIO()
        )
        self.assertEqual(rc_owner, 0)
        self.assertEqual(payload_owner["status"], "owner_boundary_only")
        self.assertEqual(payload_owner["selected_tasks"], [])

        # With an eligible task and missing google.antigravity -> clear error.
        write_task(phdir, "F1-03", "code", ttype="code", tier="mid")
        args_sdk = mod.parse_args(
            [
                "--plan",
                plan_dir,
                "--plugin-root",
                plugin_dir,
                "--mode",
                "sdk",
                "--json",
            ]
        )
        orig_loader = mod.load_antigravity_sdk

        def raise_missing():
            raise ImportError("No module named 'google.antigravity'")

        try:
            mod.load_antigravity_sdk = raise_missing
            rc_err, payload_err = mod.execute_runner(
                args_sdk, repo_root=ws, out_stream=io.StringIO(), err_stream=io.StringIO()
            )
        finally:
            mod.load_antigravity_sdk = orig_loader
        self.assertNotEqual(rc_err, 0)
        self.assertIn("pip install google-antigravity", payload_err["error"])

    def test_sdk_streaming_tokens_thoughts_and_tool_calls(self) -> None:
        mod = load_runner_module()
        ws = os.path.join(self.tmp_dir, "ws-sdk-ok")
        plugin_dir = make_plugin_dir(self.tmp_dir)
        plan_dir, phdir = make_plan(ws, plan_name="demo", lang="en")
        write_task(phdir, "F1-01", "build", ttype="code", tier="mid")
        write_task(phdir, "F1-02", "manual", ttype="human")

        captured: Dict[str, Any] = {}

        class FakeCapabilitiesConfig:
            def __init__(self, **kwargs: Any) -> None:
                self.kwargs = kwargs

        class FakeLocalAgentConfig:
            def __init__(self, *, system_instructions: str = "", capabilities: Any = None, **kwargs: Any) -> None:
                self.system_instructions = system_instructions
                self.capabilities = capabilities
                self.kwargs = kwargs

        class FakeAgent:
            def __init__(self, config: FakeLocalAgentConfig) -> None:
                captured["config"] = config

            async def __aenter__(self):
                return self

            async def __aexit__(self, exc_type, exc, tb):
                return False

            async def chat(self, prompt: str) -> FakeResponse:
                captured["prompt"] = prompt
                return FakeResponse(
                    tokens=["Completed ", "F1-01."],
                    thoughts=["Checking F1-01 boundary.", "Running tests."],
                    tool_calls=[
                        FakeToolCall("run_command", {"CommandLine": "sh agent_plans/demo/task.sh claim F1-01"}),
                        FakeToolCall("run_command", {"CommandLine": "sh agent_plans/demo/task.sh close F1-01"}),
                    ],
                )

        fake_sdk = types.SimpleNamespace(
            Agent=FakeAgent,
            LocalAgentConfig=FakeLocalAgentConfig,
            CapabilitiesConfig=FakeCapabilitiesConfig,
        )

        orig_loader = mod.load_antigravity_sdk
        try:
            mod.load_antigravity_sdk = lambda: fake_sdk
            args = mod.parse_args(
                [
                    "--plan",
                    plan_dir,
                    "--plugin-root",
                    plugin_dir,
                    "--mode",
                    "sdk",
                    "--stream-thoughts",
                ]
            )
            out_buf = io.StringIO()
            err_buf = io.StringIO()
            rc, payload = mod.execute_runner(args, repo_root=ws, out_stream=out_buf, err_stream=err_buf)
        finally:
            mod.load_antigravity_sdk = orig_loader

        self.assertEqual(rc, 0)
        self.assertEqual(payload["status"], "completed")
        self.assertEqual(payload["response_text"], "Completed F1-01.")
        self.assertEqual(payload["thoughts"], ["Checking F1-01 boundary.", "Running tests."])
        self.assertEqual(len(payload["tool_calls"]), 2)
        self.assertEqual(payload["tool_calls"][0]["name"], "run_command")
        self.assertIsInstance(captured["config"], FakeLocalAgentConfig)
        self.assertIsInstance(captured["config"].capabilities, FakeCapabilitiesConfig)
        self.assertIn("F1-01", captured["prompt"])
        self.assertIn("Do not execute", captured["prompt"])
        self.assertEqual(out_buf.getvalue().strip(), "Completed F1-01.")
        self.assertIn("[Thinking] Checking F1-01 boundary.", err_buf.getvalue())
        self.assertIn("[Executing Tool] run_command", err_buf.getvalue())

        journal_files = [
            fn for fn in os.listdir(os.path.join(plan_dir, "notes")) if fn.startswith("run-") and fn.endswith(".md")
        ]
        self.assertEqual(len(journal_files), 1)
        with open(os.path.join(plan_dir, "notes", journal_files[0]), "r", encoding="utf-8") as fh:
            journal_txt = fh.read()
        self.assertIn("## Preflight", journal_txt)
        self.assertIn("## Tasks", journal_txt)
        self.assertIn("## Closing", journal_txt)
        self.assertIn("F1-02", journal_txt)


if __name__ == "__main__":
    unittest.main()
