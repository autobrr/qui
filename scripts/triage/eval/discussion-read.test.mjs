import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "../../../.github/scripts/discussion-read.sh");
const dir = mkdtempSync(join(tmpdir(), "discussion-read-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\ncat "${dir}/pages"\n`);
chmodSync(join(dir, "gh"), 0o755);

const post = (login, body, isMinimized = false) => ({ author: { login }, authorAssociation: "NONE", createdAt: "2026-01-01T00:00:00Z", url: "u", isMinimized, body });
const comment = (p, replies = [], totalCount = replies.length) => ({ ...p, replies: { totalCount, nodes: replies } });
const page = (nodes) => JSON.stringify({ data: { repository: { discussion: { number: 7, title: "T", body: "B", closed: false, author: null, category: { slug: "issue-triage" }, labels: { nodes: [{ name: "bug" }] }, comments: { nodes } } } } });

function read(pages, args = ["7"]) {
  writeFileSync(join(dir, "pages"), pages.join("\n"));
  return spawnSync(script, args, { encoding: "utf8", env: { PATH: `${dir}:/usr/bin:/bin`, GITHUB_REPOSITORY: "autobrr/qui" } });
}

test("discussion-read leaves out hidden comments and replies on every page", () => {
  const r = read([
    page([comment(post("evil", "SECRET1", true)), comment(post("reporter", "answer"), [post("evil", "SECRET2", true), post("other", "me too")])]),
    page([comment(post("evil", "SECRET3", true), [post("reporter", "kept")]), comment(post("other", "long"), [post("other", "newest")], 101)]),
  ]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /SECRET/);
  const d = JSON.parse(r.stdout);
  assert.deepEqual(d.labels, ["bug"]);
  assert.equal(d.author, "ghost");
  assert.deepEqual(d.comments.map((c) => [c.body, c.replies.map((x) => x.body), c.olderRepliesNotShown]), [
    ["answer", ["me too"], undefined],
    ["(hidden by a maintainer)", ["kept"], undefined],
    ["long", ["newest"], 100],
  ]);
});

test("discussion-read takes one number and nothing else", () => {
  for (const args of [[], ["7", "8"], ["autobrr/autobrr#7"], ["--help"]]) assert.equal(read([], args).status, 1);
});
