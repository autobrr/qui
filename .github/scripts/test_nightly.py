import io
import json
import os
import subprocess
import tempfile
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from nightly import (
    check_sections, cmd_publish, cmd_sweep, compose_body, nightly_key, plan, previous_stable,
    read_sections, render_sections, stale_nightlies,
)

GORELEASER_BODY = """## Changelog
### New Features
* feat(web): add a filter (#10) (@a)
### Bug Fixes
* fix(api): keep the sort (#11) (@b)
* fix(sync): stop a stall (#12) (@c)
### Other Changes
* chore(deps): bump a module (#13) (@d)
**Full Changelog**: https://github.com/autobrr/qui/compare/v1.38.0-nightly.20261130...v1.38.0-nightly.20261201

## Docker images

- `docker pull ghcr.io/autobrr/qui:v1.38.0-nightly.20261201`
"""

SECTIONS = "## Highlights\n- **Faster sync.** Big instances stop stalling.\n"
NOTE = {"title": "Faster sync", "description": "Big instances stop stalling.", "source_prs": [12]}
NOTES = {"breaking_changes": [], "highlights": [NOTE]}
SOURCES = {"breaking_changes": [], "highlights": [12]}


class TestPlan(unittest.TestCase):
    def test_the_next_minor_with_the_date_of_the_night(self):
        tags = ["v1.36.0", "v1.37.0", "v1.37.2", "v1.10.0"]
        self.assertEqual(
            plan(tags, {}, "abc", "20261201"),
            {"build": True, "tag": "v1.38.0-nightly.20261201", "previous": "v1.37.2"},
        )

    def test_no_build_when_develop_has_not_moved(self):
        tags = ["v1.37.2", "v1.38.0-nightly.20261130"]
        commits = {"v1.38.0-nightly.20261130": "same"}
        self.assertEqual(plan(tags, commits, "same", "20261201"), {"build": False})

    def test_after_the_prune_of_the_bare_date_tag_the_count_goes_on(self):
        tags = ["v1.37.2", "v1.38.0-nightly.20261201.2", "v1.38.0-nightly.20261201.3", "v1.38.0-nightly.20261201.4"]
        commits = {"v1.38.0-nightly.20261201.4": "old"}
        self.assertEqual(
            plan(tags, commits, "new", "20261201"),
            {"build": True, "tag": "v1.38.0-nightly.20261201.5", "previous": "v1.38.0-nightly.20261201.4"},
        )

    def test_each_build_of_a_busy_day_sorts_last_and_survives_its_prune(self):
        tags = ["v1.37.2"]
        for run in range(8):
            tag = plan(tags, {}, f"commit{run}", "20261201")["tag"]
            self.assertTrue(all(nightly_key(tag) > nightly_key(old) for old in tags if nightly_key(old)))
            tags.append(tag)
            stale = stale_nightlies(tags, [])
            self.assertNotIn(tag, stale)
            tags = [old for old in tags if old not in stale]

    def test_a_nightly_after_a_stable_release_moves_to_the_next_minor(self):
        tags = ["v1.37.2", "v1.38.0-nightly.20261201", "v1.38.0"]
        commits = {"v1.38.0-nightly.20261201": "old"}
        self.assertEqual(
            plan(tags, commits, "new", "20261202"),
            {"build": True, "tag": "v1.39.0-nightly.20261202", "previous": "v1.38.0-nightly.20261201"},
        )


class TestPreviousStable(unittest.TestCase):
    def test_skips_nightlies_and_the_tag_itself(self):
        tags = ["v1.37.1", "v1.37.2", "v1.38.0-nightly.20261201", "v1.38.0", "v1.4.0"]
        self.assertEqual(previous_stable(tags, "v1.38.0"), "v1.37.2")

    def test_a_release_candidate_compares_with_the_stable_release_before_it(self):
        tags = ["v1.37.1", "v1.37.2", "v1.38.0-nightly.20261201", "v1.38.0-rc.1"]
        self.assertEqual(previous_stable(tags, "v1.38.0-rc.1"), "v1.37.2")


class TestStaleNightlies(unittest.TestCase):
    def test_keeps_the_last_three(self):
        tags = [
            "v1.38.0",
            "v1.38.0-nightly.20261128",
            "v1.39.0-nightly.20261202",
            "v1.38.0-nightly.20261130",
            "v1.38.0-nightly.20261201",
            "v1.38.0-nightly.20261201.2",
        ]
        self.assertEqual(stale_nightlies(tags, []), ["v1.38.0-nightly.20261130", "v1.38.0-nightly.20261128"])

    def test_a_draft_counts_as_none_of_the_three_and_goes(self):
        published = ["v1.38.0-nightly.20261127", "v1.38.0-nightly.20261128", "v1.38.0-nightly.20261130", "v1.38.0-nightly.20261201"]
        drafts = ["v1.38.0-nightly.20261129", "v1.37.2"]
        self.assertEqual(stale_nightlies(published, drafts), ["v1.38.0-nightly.20261127", "v1.38.0-nightly.20261129"])


class TestCheckSections(unittest.TestCase):
    def test_headings_and_bold_bullets_pass(self):
        self.assertEqual(check_sections("## Breaking changes\n- **Gone.** Do this.\n\n" + SECTIONS), [])

    def test_rejects(self):
        cases = {
            "empty": "  \n",
            "plain line": SECTIONS + "Some text.\n",
            "other heading": "## Notes\n- **A.** B.\n",
            "link": "## Highlights\n- **A.** See https://example.invalid.\n",
            "markdown link": "## Highlights\n- **A.** See [x](y).\n",
            "html": "## Highlights\n- **A.** <img src=x>\n",
            "autolink": "## Highlights\n- **A.** <mailto:x>\n",
            "email": "## Highlights\n- **A.** Mail a@b.invalid.\n",
            "em dash": "## Highlights\n- **A.** One — two.\n",
        }
        for name, text in cases.items():
            with self.subTest(name):
                self.assertNotEqual(check_sections(text), [])


class TestNightlyNotes(unittest.TestCase):
    def test_sweep_uses_pr_metadata_for_sources(self):
        subjects = [
            "fix: sync faster (#12)", "ci: change a job (#13)", "feat: hidden (#14)",
            "feat!: remove option (#15)", "fix: change API (#16)", "feat: rename option (#17)",
        ]
        labels = {14: ["no-ui-yet"], 15: ["no-ui-yet"], 16: ["BREAKING CHANGE"]}
        bodies = {12: "## Breaking change\nNo breaking change.\n## PR #99: invented", 17: "## Breaking change\nUse the new name."}

        def pr(repo, number):
            n = int(number)
            return dict(number=n, title="Change", author={}, labels=[{"name": s} for s in labels.get(n, [])], body=bodies.get(n))

        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, GITHUB_REPOSITORY="test/repo"):
            out = Path(directory) / "prs.md"
            with (
                patch("nightly.run", return_value="\n".join(subjects)),
                patch("nightly.pull_request", pr),
                patch("nightly.write_outputs") as write,
            ):
                cmd_sweep(Namespace(previous="old", head="new", out=out))
            sources = json.loads(write.call_args.args[0]["sources"])
            self.assertEqual(sources, {"breaking_changes": [15, 16, 17], "highlights": [12, 16, 17]})
            self.assertIn("PR #99", out.read_text())
            self.assertNotIn("PR #14", out.read_text())

    def test_renders_in_order_and_escapes_plain_text(self):
        change = {"title": "New option.", "description": "Set A_B to R&D.", "source_prs": [15]}
        sources = {**SOURCES, "breaking_changes": [15]}
        notes = {"highlights": [NOTE], "breaking_changes": [change]}
        self.assertEqual(render_sections(notes, sources), "## Breaking changes\n- **New option.** Set A\\_B to R&amp;D.\n\n" + SECTIONS)
        self.assertEqual(render_sections(NOTES, sources), "")
        self.assertEqual(render_sections({**notes, "highlights": [change]}, sources), "")

    def test_rejects_the_whole_report(self):
        cases = [
            {"highlights": [NOTE]}, {**NOTES, "extra": 1}, {**NOTES, "highlights": [NOTE] * 7},
            {**NOTES, "breaking_changes": [NOTE]}, {**NOTES, "highlights": "prose"},
            {**NOTES, "highlights": [{"title": "Missing fields"}]},
        ]
        for field, values in {
            "title": [" ", "x" * 81, "**bold**", "A\nB", "A\u202eB", "A — B"],
            "description": [1, "x" * 301, "<a>", "[link](x)", "ftp://example.invalid", "@user", "#99", "`code`"],
            "source_prs": [[], [99], [12, 12], ["12"], [True], [12, 99]],
            "extra": ["text"],
        }.items():
            cases.extend({**NOTES, "highlights": [NOTE, {**NOTE, field: value}]} for value in values)
        for data in cases:
            with self.subTest(data=data):
                self.assertEqual(render_sections(data, SOURCES), "")

    def test_only_integer_references_within_the_limit(self):
        numbers = list(range(1, 22))
        sources = {**SOURCES, "highlights": numbers}
        for refs, expected in ((numbers[:20], SECTIONS), (numbers, ""), ([True], ""), ([1.0], "")):
            with self.subTest(refs=refs):
                notes = {**NOTES, "highlights": [{**NOTE, "source_prs": refs}]}
                self.assertEqual(render_sections(notes, sources), expected)


class TestAgent(unittest.TestCase):
    preamble = ("I've read all seven PRs and I'm writing the sections now. No PR breaks anything, "
                "so the Breaking changes section is left out.\n\n" + SECTIONS)

    def run_agent(self, profile="release-notes", throws=False, **result):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        for name in ("run.mjs", "flagged.mjs"):
            (root / name).write_bytes((Path(__file__).parents[2] / "scripts" / "triage" / name).read_bytes())
        sdk = root / "node_modules" / "@anthropic-ai" / "claude-agent-sdk"
        sdk.mkdir(parents=True)
        (sdk / "index.js").write_text("""
exports.query = async function* ({prompt, options}) {
  const {tools, allowedTools, permissionMode, outputFormat, env} = options;
  require("node:fs").writeFileSync("request.json", JSON.stringify({
    prompt, tools, allowedTools, permissionMode, outputFormat, attempts: env.MAX_STRUCTURED_OUTPUT_RETRIES,
  }));
  const result = JSON.parse(env.RESPONSE);
  yield {type: "assistant", message: {content: [
    {type: "text", text: result.result}, {type: "tool_use", name: "StructuredOutput", input: "raw tool input"},
  ]}};
  yield result;
  if (env.THROWS) throw new Error("raw SDK error");
};
""")
        response = dict(type="result", subtype="success", is_error=False, result=self.preamble,
                        num_turns=2, total_cost_usd=0, structured_output=NOTES)
        response.update(result)
        if response["structured_output"] is None:
            del response["structured_output"]
        report = root / "report"
        proc = subprocess.run(
            ["node", "run.mjs"], cwd=root, capture_output=True, text=True, timeout=10,
            env=dict(PATH=os.environ["PATH"], HOME=str(root), RUNNER_TEMP=str(root), GITHUB_OUTPUT=str(root / "output"),
                     CLAUDE_CODE_OAUTH_TOKEN="offline", AGENT_PROFILE=profile, REPORT_FILE=str(report),
                     RELEASE_NOTES_PROMPT="nightly", RESPONSE=json.dumps(response), THROWS="yes" if throws else ""),
        )
        if profile == "release-notes":
            for raw in (self.preamble, "raw tool input", "raw SDK error"):
                self.assertNotIn(raw, proc.stdout + proc.stderr)
        return proc, json.loads((root / "request.json").read_text()), report

    @patch.dict(os.environ, NIGHTLY_SOURCES=json.dumps(SOURCES))
    def test_only_the_structured_answer_reaches_the_release(self):
        proc, request, report = self.run_agent()
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(request["prompt"], "nightly")
        self.assertEqual(request["permissionMode"], "dontAsk")
        self.assertEqual(request["tools"], ["Read"])
        self.assertEqual(request["allowedTools"], ["Read", "StructuredOutput"])
        self.assertEqual(request["attempts"], "3")
        self.assertEqual(request["outputFormat"]["type"], "json_schema")
        schema = request["outputFormat"]["schema"]
        self.assertEqual(set(schema["required"]), NOTES.keys())
        for section in NOTES:
            self.assertEqual(set(schema["properties"][section]["items"]["required"]), NOTE.keys())
        self.assertEqual(json.loads(report.read_text()), NOTES)
        self.assertEqual(read_sections(report), SECTIONS)

    def test_no_report_on_failure_even_after_a_result(self):
        for failure in ({"structured_output": None}, {"is_error": True}, {"throws": True},
                        {"subtype": "error_max_structured_output_retries"}):
            with self.subTest(failure=failure):
                proc, _, report = self.run_agent(**failure)
                self.assertNotEqual(proc.returncode, 0)
                self.assertFalse(report.exists())

    def test_other_profiles_keep_text_reports(self):
        for profile in ("triage", "ratchet"):
            with self.subTest(profile=profile):
                proc, request, report = self.run_agent(profile, result="ordinary report")
                self.assertEqual(proc.returncode, 0, proc.stderr)
                self.assertNotIn("outputFormat", request)
                self.assertNotIn("attempts", request)
                self.assertEqual(report.read_text(), "ordinary report")


class TestComposeBody(unittest.TestCase):
    def test_sections_then_the_folded_changelog(self):
        body = compose_body(SECTIONS, GORELEASER_BODY)
        self.assertEqual(
            body,
            SECTIONS
            + "\n<details>\n<summary>All changes</summary>\n\n"
            + GORELEASER_BODY.split("**Full Changelog**")[0]
            + "\n</details>\n\n**Full Changelog**"
            + GORELEASER_BODY.split("**Full Changelog**")[1],
        )


class TestPublish(unittest.TestCase):
    @patch.dict(os.environ, NIGHTLY_SOURCES=json.dumps(SOURCES))
    def test_only_valid_sections_replace_the_plain_draft(self):
        cases = [
            ("valid.json", json.dumps(NOTES), compose_body(SECTIONS, GORELEASER_BODY), False),
            (None, None, GORELEASER_BODY, False),
            ("missing.json", None, GORELEASER_BODY, True),
            ("blank.json", "  \n", GORELEASER_BODY, True),
            ("text.json", SECTIONS, GORELEASER_BODY, True),
            ("unsafe.json", json.dumps({**NOTES, "highlights": [{**NOTE, "description": "**Rejected text**"}]}), GORELEASER_BODY, True),
            ("wrong-pr.json", json.dumps({**NOTES, "highlights": [{**NOTE, "source_prs": [99]}]}), GORELEASER_BODY, True),
        ]
        for name, sections, expected, warning in cases:
            with self.subTest(file=name), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / name if name else None
                if sections is not None:
                    path.write_text(sections)
                published = []

                def gh(*args):
                    if args[:3] == ("gh", "release", "view"):
                        return json.dumps({"isDraft": True, "body": GORELEASER_BODY})
                    self.assertEqual(args[:3], ("gh", "release", "edit"))
                    self.assertIn("--draft=false", args)
                    published.append(Path(args[args.index("--notes-file") + 1]).read_text())

                log = io.StringIO()
                with patch("nightly.run", gh), redirect_stdout(log):
                    cmd_publish(Namespace(tag="v1.38.0-nightly.20261201", sections=path))
                self.assertEqual(published, [expected])
                self.assertEqual("::warning::" in log.getvalue(), warning)
                self.assertNotIn("Rejected text", log.getvalue())


if __name__ == "__main__":
    unittest.main()
