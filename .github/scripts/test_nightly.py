import io
import json
import tempfile
import unittest
from argparse import Namespace
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from nightly import check_sections, cmd_publish, compose_body, nightly_key, plan, previous_stable, stale_nightlies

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
    def test_only_valid_sections_replace_the_plain_draft(self):
        cases = [
            ("valid.md", SECTIONS, compose_body(SECTIONS, GORELEASER_BODY), False),
            (None, None, GORELEASER_BODY, False),
            ("missing.md", None, GORELEASER_BODY, True),
            ("blank.md", "  \n", GORELEASER_BODY, True),
            ("malformed.md", SECTIONS + "Rejected text", GORELEASER_BODY, True),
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
