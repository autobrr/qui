import unittest

from check_pr_title import check_title


class TestCheckPRTitle(unittest.TestCase):
    def test_titles(self):
        long_title = "fix(crossseed): " + "a" * 48
        cases = [
            ("scoped", "fix(crossseed): keep the feed key out of the log", 4845, 0),
            ("unscoped", "docs: trim the agent docs", 1, 0),
            ("breaking", "feat(api)!: drop the v1 routes", 12, 0),
            ("exactly 72 with the number", long_title, 4845, 0),
            ("73 with the number", long_title + "b", 4845, 1),
            ("no type", "Keep the feed key out of the log", 4845, 1),
            ("unknown type", "feature(api): add routes", 4845, 1),
            ("capital type", "Fix(api): add routes", 4845, 1),
            ("no space after the colon", "fix(api):add routes", 4845, 1),
            ("empty scope", "fix(): add routes", 4845, 1),
            ("both wrong", "Update " + "x" * 80, 4845, 2),
        ]
        for name, title, number, errors in cases:
            with self.subTest(name):
                self.assertEqual(len(check_title(title, number)), errors, check_title(title, number))


if __name__ == "__main__":
    unittest.main()
