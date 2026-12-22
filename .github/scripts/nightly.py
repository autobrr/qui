import argparse
import html
import json
import os
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from check_pr_body import sections as pr_sections

STABLE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
RELEASE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)")
NIGHTLY = re.compile(r"^v(\d+)\.(\d+)\.(\d+)-nightly\.(\d{8})(?:\.(\d+))?$")
KEEP = 3

SECTION_LINE = re.compile(r"^(## (Breaking changes|Highlights)|- \*\*.+|\s*)$")
UNSAFE = re.compile(
    r"https?://|www\.|\]\(|</?[a-z]+[\s>/]|<[a-z][a-z0-9.+-]*:|[\w.+-]@[a-z0-9-]+\.[a-z]|—",
    re.IGNORECASE,
)
PR_SUBJECT = re.compile(r"\(#(\d+)\)$")
HIDDEN_TYPE = re.compile(r"^(ci|test|docs|refactor)[:(]")
BREAKING_SUBJECT = re.compile(r"^\w+(\([^)]*\))?!:")
DEPS_SUBJECT = re.compile(r"^chore\(deps\)[:(!]")
NOTE_SECTIONS = {"breaking_changes": ("Breaking changes", 10), "highlights": ("Highlights", 6)}
PLAIN_TEXT = re.compile(r"""[\w .,'’"!?;:()+/%=&-]+""")


def stable_key(tag):
    match = STABLE.match(tag)
    return tuple(int(part) for part in match.groups()) if match else None


def release_key(tag):
    return tuple(int(part) for part in RELEASE.match(tag).groups())


def nightly_key(tag):
    match = NIGHTLY.match(tag)
    if not match:
        return None
    major, minor, patch, date, count = match.groups()
    return (int(major), int(minor), int(patch), int(date), int(count or 1))


def nightlies(tags):
    return sorted((tag for tag in tags if nightly_key(tag)), key=nightly_key, reverse=True)


def stables(tags):
    return sorted((tag for tag in tags if stable_key(tag)), key=stable_key, reverse=True)


def plan(tags, commit_of, head, today):
    latest = next(iter(nightlies(tags)), None)
    if latest and commit_of.get(latest) == head:
        return {"build": False}
    major, minor, _ = stable_key(stables(tags)[0])
    tag = f"v{major}.{minor + 1}.0-nightly.{today}"
    if latest and nightly_key(latest)[:4] == nightly_key(tag)[:4]:
        tag = f"{tag}.{nightly_key(latest)[4] + 1}"
    return {"build": True, "tag": tag, "previous": latest or stables(tags)[0]}


def previous_stable(tags, current):
    older = [tag for tag in stables(tags) if stable_key(tag) < release_key(current)]
    return older[0] if older else ""


def stale_nightlies(published, drafts):
    return nightlies(published)[KEEP:] + nightlies(drafts)


def check_sections(text):
    if not text.strip():
        return ["the sections are empty"]
    errors = [f"not a heading or a bold bullet: {line}" for line in text.splitlines() if not SECTION_LINE.match(line)]
    errors += [f"a link, HTML, an email address, or an em dash: {line}" for line in text.splitlines() if UNSAFE.search(line)]
    return errors


def plain_text(value, limit):
    if not isinstance(value, str) or len(value) > limit or not any(c.isalnum() for c in value):
        return ""
    if not PLAIN_TEXT.fullmatch(value) or "://" in value or UNSAFE.search(value):
        return ""
    return html.escape(value.strip(), quote=False).replace("_", r"\_")


def render_sections(data, sources):
    if not isinstance(data, dict) or data.keys() != NOTE_SECTIONS.keys():
        return ""
    if not isinstance(sources, dict) or sources.keys() != NOTE_SECTIONS.keys():
        return ""
    sections = []
    for key, (heading, limit) in NOTE_SECTIONS.items():
        items, eligible = data[key], sources[key]
        if not isinstance(items, list) or len(items) > limit:
            return ""
        if not isinstance(eligible, list) or any(type(n) is not int or n < 1 for n in eligible):
            return ""
        allowed = set(eligible)
        cited = set()
        bullets = []
        for item in items:
            if not isinstance(item, dict) or item.keys() != {"title", "description", "source_prs"}:
                return ""
            title = plain_text(item["title"], 80)
            description = plain_text(item["description"], 300)
            refs = item["source_prs"]
            if not title or not description or not isinstance(refs, list) or not 1 <= len(refs) <= 20:
                return ""
            if any(type(n) is not int or n not in allowed for n in refs) or len(set(refs)) != len(refs):
                return ""
            cited.update(refs)
            bullets.append(f"- **{title.removesuffix('.')}.** {description}")
        if key == "breaking_changes" and cited != allowed:
            return ""
        if bullets:
            sections.append("\n".join([f"## {heading}", *bullets]))
    text = "\n\n".join(sections)
    return "" if check_sections(text) else text + "\n"


def compose_body(sections, body):
    if not sections.strip():
        return body
    changelog, marker, footer = body.partition("**Full Changelog**")
    parts = [sections.strip() + "\n"]
    parts.append("<details>\n<summary>All changes</summary>\n\n" + changelog.rstrip("\n") + "\n\n</details>\n")
    return "\n".join(parts) + ("\n" + marker + footer if marker else "")


def run(*args, token=None):
    env = {**os.environ, "GH_TOKEN": token} if token else None
    return subprocess.run(args, check=True, capture_output=True, text=True, env=env).stdout


def git_tags():
    return run("git", "tag", "--list", "v*").split()


def write_outputs(values):
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        for key, value in values.items():
            out.write(f"{key}={str(value).lower() if isinstance(value, bool) else value}\n")


def cmd_plan(_):
    tags = git_tags()
    latest = next(iter(nightlies(tags)), None)
    commit_of = {latest: run("git", "rev-list", "-n", "1", latest).strip()} if latest else {}
    head = run("git", "rev-parse", "HEAD").strip()
    result = plan(tags, commit_of, head, datetime.now(timezone.utc).strftime("%Y%m%d"))
    if result["build"]:
        print(f"Build {result['tag']}, with the changes since {result['previous']}.")
    else:
        print(f"develop has not moved since {latest}. No nightly tonight.")
    write_outputs(result)


def cmd_previous(args):
    previous = previous_stable(git_tags(), args.tag)
    print(f"{args.tag} compares with {previous or 'nothing'}.")
    write_outputs({"previous": previous})


def pull_request(repo, number):
    return json.loads(run("gh", "pr", "view", number, "-R", repo, "--json", "number,title,labels,body,author"))


def describes_breaking_change(body):
    return any(
        name.lower() in ("breaking change", "breaking changes")
        and text.lower().rstrip(".") not in ("", "no breaking change", "no breaking changes", "none", "n/a")
        for name, text in pr_sections(body).items()
    )


def cmd_sweep(args):
    repo = os.environ["GITHUB_REPOSITORY"]
    subjects = run(
        "gh", "api", "--paginate", f"repos/{repo}/compare/{args.previous}...{args.head}",
        "--jq", '.commits[].commit.message | split("\n")[0]',
    ).splitlines()
    out = [f"# Pull requests since {args.previous}"]
    sources = {"breaking_changes": [], "highlights": []}
    count = 0
    for subject in subjects:
        match = PR_SUBJECT.search(subject)
        if not match:
            continue
        pr = pull_request(repo, match[1])
        labels = [label["name"] for label in pr["labels"]]
        breaking = "BREAKING CHANGE" in labels or BREAKING_SUBJECT.match(subject)
        hidden = "no-ui-yet" in labels or HIDDEN_TYPE.match(subject)
        if not breaking and hidden:
            continue
        body = pr.get("body") or ""
        if pr["author"].get("is_bot") and ("dependencies" in labels or DEPS_SUBJECT.match(subject)):
            body = ""
        if breaking or describes_breaking_change(body):
            sources["breaking_changes"].append(pr["number"])
        if not hidden:
            sources["highlights"].append(pr["number"])
        count += 1
        out.append(f"\n## PR #{pr['number']}: {pr['title']}\n\nCommit subject: {subject}\nLabels: {', '.join(labels)}\n")
        if body:
            out.append(f"\n{body}\n")
    Path(args.out).write_text("\n".join(out) + "\n")
    print(f"{count} pull requests for users since {args.previous}.")
    write_outputs({"prs": count, "sources": json.dumps(sources)})


def read_sections(path):
    try:
        data = json.loads(Path(path).read_text())
        sources = json.loads(os.environ.get("NIGHTLY_SOURCES", ""))
    except (OSError, ValueError, RecursionError):
        return ""
    return render_sections(data, sources)


def cmd_check(args):
    if not read_sections(args.sections):
        sys.exit("The nightly sections are missing, empty or invalid.")


def cmd_publish(args):
    release = json.loads(run("gh", "release", "view", args.tag, "--json", "body,isDraft"))
    if not release["isDraft"]:
        print(f"{args.tag} is already published.")
        return
    sections = read_sections(args.sections) if args.sections else ""
    if args.sections and not sections:
        print("::warning::The nightly sections are missing, empty or invalid. Using the GoReleaser changelog.")
    with tempfile.NamedTemporaryFile("w", suffix=".md") as notes:
        notes.write(compose_body(sections, release["body"]))
        notes.flush()
        run("gh", "release", "edit", args.tag, "--notes-file", notes.name, "--draft=false")
    print(f"Published {args.tag}.")


def package_version(repo, tag, token):
    owner, name = repo.split("/")
    for page in range(1, 31):
        versions = json.loads(run("gh", "api", f"orgs/{owner}/packages/container/{name}/versions?per_page=100&page={page}", token=token))
        if not versions:
            return None
        for version in versions:
            if tag in version["metadata"]["container"]["tags"]:
                return version
    return None


def cmd_prune(_):
    repo = os.environ["GITHUB_REPOSITORY"]
    owner, name = repo.split("/")
    packages_token = os.environ["PACKAGES_TOKEN"]
    releases = json.loads(run("gh", "release", "list", "--limit", "200", "--json", "tagName,isDraft"))
    published = [release["tagName"] for release in releases if not release["isDraft"]]
    drafts = [release["tagName"] for release in releases if release["isDraft"]]
    for tag in stale_nightlies(published, drafts):
        version = package_version(repo, tag, packages_token)
        if version and version["metadata"]["container"]["tags"] == [tag]:
            run("gh", "api", "--method", "DELETE", f"orgs/{owner}/packages/container/{name}/versions/{version['id']}", token=packages_token)
            print(f"Deleted the image {tag}.")
        elif version:
            print(f"::warning::The image {tag} also has the tags {version['metadata']['container']['tags']}, so it stays.")
        else:
            print(f"::warning::No image has the tag {tag}.")
        run("gh", "release", "delete", tag, "--yes")
        print(f"Deleted the release {tag}.")
        try:
            run("gh", "api", "--method", "DELETE", f"repos/{repo}/git/refs/tags/{tag}")
            print(f"Deleted the tag {tag}.")
        except subprocess.CalledProcessError as err:
            print(f"::warning::Could not delete the tag {tag}: {err.stderr.strip()}")


def main():
    parser = argparse.ArgumentParser(description="The steps of the nightly build in release.yml.")
    commands = parser.add_subparsers(required=True)
    commands.add_parser("plan", help="Print the tag of tonight's nightly, or that develop has not moved.").set_defaults(func=cmd_plan)
    previous = commands.add_parser("previous", help="Print the stable tag before a stable tag.")
    previous.add_argument("tag")
    previous.set_defaults(func=cmd_previous)
    sweep = commands.add_parser("sweep", help="Write the pull requests for users between two commits.")
    sweep.add_argument("previous")
    sweep.add_argument("head")
    sweep.add_argument("out")
    sweep.set_defaults(func=cmd_sweep)
    check = commands.add_parser("check", help="Validate the nightly notes and their source PRs before upload.")
    check.add_argument("sections")
    check.set_defaults(func=cmd_check)
    publish = commands.add_parser("publish", help="Put the sections and the folded changelog in the draft, and publish it.")
    publish.add_argument("tag")
    publish.add_argument("sections", nargs="?")
    publish.set_defaults(func=cmd_publish)
    commands.add_parser("prune", help=f"Delete every nightly but the last {KEEP}: the release, the tag, and the image.").set_defaults(func=cmd_prune)
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
