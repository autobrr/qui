/*
 * Copyright (c) 2025-2026, s0up and the autobrr contributors.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import { describe, expect, it } from "vitest"

import { groupChanges, parseReleaseNotes, releaseImageUrls, type Change } from "./release-notes"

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
      ],
      contributors: ["alice", "erin", "carol"],
    })
  })

  it("keeps a development change when it breaks something", () => {
    const notes = parseReleaseNotes("### Breaking Changes\n\n* build(ci)!: need Go 1.27 to build (#20) (@alice)\n")
    expect(notes.groups).toEqual([{ kind: "breaking", changes: [{ scope: "ci", summary: "Need Go 1.27 to build", pr: 20, authors: ["alice"] }] }])
  })

  it("drops a group whose every change is internal, in any case", () => {
    expect(parseReleaseNotes("### Bug Fixes\n\n* fix(triage): read discussions again (#21) (@alice)\n* fix(CI): cache the module download (#22) (@bob)\n").groups).toEqual([])
  })

  it.each([
    ["a paragraph", "## Highlights\n\nOne big release.\n"],
    ["a list item without a bold lead", "## Highlights\n\n- **Faster Transfers.** Up to 3 at once.\n- Smaller fixes.\n"],
  ])("shows highlights as written when they are %s", (_, notes) => {
    const [section] = parseReleaseNotes(notes).sections
    expect(section.highlights).toBeUndefined()
    expect(section.markdown).toBe(notes.replace("## Highlights", "").trim())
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

describe("releaseImageUrls", () => {
  it("finds images inside lists", () => {
    expect(releaseImageUrls(body)).toEqual(["https://example.invalid/transfers.png"])
  })
})
