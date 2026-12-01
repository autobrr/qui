/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { groupChanges, parseReleaseNotes, type Change } from "./release-notes"

const body = `## Changelog

## Highlights

- **Faster Transfers.** Up to 3 Transfers run at once.

  ![Transfers page](https://example.invalid/transfers.png)
- **One Search table:** filter buttons on every screen.

## Breaking changes

Rename \`QUI__OLD\` to \`QUI__NEW\`.

### Breaking Changes

* ci(release)!: rotate the signing key (#10) (@alice)

### New Features

* feat(search): add filter buttons (#11) (@alice and @erin)
* feat(bench): check benchmark drift weekly (#12) (@bob)

### Bug Fixes

* fix: keep the window open (#13) (@dependabot[bot])
* fix(web): show the page name in the tab (abc1234) (@carol)

### Other Changes

* chore(deps): bump a library (#14) (@dave)
* perf(torrents): read the list in half the time (#15) (@erin)
* perf(bench): time the sync loop (#16) (@bob)
* security(api): hide the proxy password (#17) (@frank)

**Full Changelog**: https://example.invalid/compare/v1.0.0...v1.1.0

## Docker images

- \`ghcr.io/autobrr/qui:v1.1.0\`

## What to do next?

- Read the docs.
`

describe("parseReleaseNotes", () => {
  it("keeps the written sections and the changes that users see", () => {
    expect(parseReleaseNotes(body)).toEqual({
      sections: [
        {
          title: "Highlights",
          tone: "plain",
          markdown: expect.any(String),
          highlights: [
            { title: "Faster Transfers", markdown: "Up to 3 Transfers run at once.\n\n![Transfers page](https://example.invalid/transfers.png)" },
            { title: "One Search table", markdown: "filter buttons on every screen." },
          ],
        },
        { title: "Breaking changes", tone: "notice", markdown: "Rename `QUI__OLD` to `QUI__NEW`.", highlights: undefined },
      ],
      groups: [
        { kind: "breaking", changes: [{ scope: "release", summary: "Rotate the signing key", pr: 10, authors: ["alice"] }] },
        { kind: "features", changes: [{ scope: "search", summary: "Add filter buttons", pr: 11, authors: ["alice", "erin"] }] },
        {
          kind: "fixes",
          changes: [
            { scope: "", summary: "Keep the window open", pr: 13, authors: ["dependabot[bot]"] },
            { scope: "web", summary: "Show the page name in the tab", pr: undefined, authors: ["carol"] },
          ],
        },
        {
          kind: "improvements",
          changes: [
            { scope: "torrents", summary: "Read the list in half the time", pr: 15, authors: ["erin"] },
            { scope: "api", summary: "Hide the proxy password", pr: 17, authors: ["frank"] },
          ],
        },
      ],
      contributors: ["alice", "erin", "carol", "frank"],
    })
  })

  it("drops a group whose every change is internal, in any case", () => {
    expect(parseReleaseNotes("### Bug Fixes\n\n* fix(triage): read discussions again (#21) (@alice)\n* fix(CI): cache the module download (#22) (@bob)\n").groups).toEqual([])
  })

  it("shows highlights as written when a list item has no bold lead", () => {
    const notes = "## Highlights\n\n- **Faster Transfers.** Up to 3 at once.\n- Smaller fixes.\n"
    const [section] = parseReleaseNotes(notes).sections
    expect(section.highlights).toBeUndefined()
    expect(section.markdown).toBe(notes.replace("## Highlights", "").trim())
  })

  it("reads a nightly: the fix count below the highlights, and the changes in a folded section", () => {
    const nightly = `## Highlights

- **Faster Transfers.** Up to 3 at once.

Plus 2 more fixes.

<details>
<summary>All changes</summary>

## Changelog
### Bug Fixes
* fix(web): keep the window open (#13) (@carol)
* fix: show the page name in the tab (#14) (@carol)

</details>

**Full Changelog**: https://example.invalid/compare/v1.1.0-nightly.20261130...v1.1.0-nightly.20261201
`
    const notes = parseReleaseNotes(nightly)
    expect(notes.sections).toEqual([{
      title: "Highlights",
      tone: "plain",
      markdown: "- **Faster Transfers.** Up to 3 at once.\n\nPlus 2 more fixes.",
      highlights: [{ title: "Faster Transfers", markdown: "Up to 3 at once." }],
      afterHighlights: "Plus 2 more fixes.",
    }])
    expect(notes.groups).toEqual([{
      kind: "fixes",
      changes: [
        { scope: "web", summary: "Keep the window open", pr: 13, authors: ["carol"] },
        { scope: "", summary: "Show the page name in the tab", pr: 14, authors: ["carol"] },
      ],
    }])
  })
})

describe("groupChanges", () => {
  it("sorts areas by name and puts the changes without one last", () => {
    const changes: Change[] = [
      { scope: "web", summary: "A", authors: [] },
      { scope: "", summary: "B", authors: [] },
      { scope: "api", summary: "C", authors: [] },
      { scope: "web", summary: "D", authors: [] },
    ]
    const areaOf = (scope: string) => scope ? scope.toUpperCase() : "General"
    expect(groupChanges(changes, areaOf, "General")).toEqual([
      ["API", [changes[2]]],
      ["WEB", [changes[0], changes[3]]],
      ["General", [changes[1]]],
    ])
  })
})
