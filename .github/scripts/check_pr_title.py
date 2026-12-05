import json
import os
import re
import sys
from pathlib import Path

CONVENTIONAL = re.compile(
    r"^(build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(\([^()\s]+\))?!?: \S"
)
MAX_SUBJECT = 72


def check_title(title, number):
    errors = []
    if not CONVENTIONAL.match(title):
        errors.append(
            "Write the title as a Conventional Commit, for example "
            "\"fix(crossseed): keep the feed key out of the log\"."
        )
    subject = f"{title} (#{number})"
    if len(subject) > MAX_SUBJECT:
        errors.append(
            f"The squash commit subject \"{subject}\" has {len(subject)} characters. "
            f"Shorten the title so that it and \" (#{number})\" fit in {MAX_SUBJECT}."
        )
    return errors


if __name__ == "__main__":
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    pull_request = event["pull_request"]
    errors = check_title(pull_request["title"], pull_request["number"])
    for error in errors:
        print(f"::error::{error}")
    if not errors:
        print("PR title is a Conventional Commit that fits the squash subject.")
    sys.exit(bool(errors))
