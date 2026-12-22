---
status: accepted
date: 2026-12-01
---

# Nightly builds publish signed prereleases that Self-update takes on the Nightly channel

ADR 0036 assumed two things about each release: Self-update takes only a release that is not a prerelease, and a release stays a draft until the maintainer publishes it. Nightly builds (#4849) break both.

The release workflow builds `develop` each night that it moved, tags the commit as `vX.Y.0-nightly.YYYYMMDD` with the next minor after the latest stable release, and signs it with the key of the newest release, prereleases included. The release starts as a draft that GoReleaser fills. After the build and the images, a job adds any valid Breaking changes and Highlights and publishes the release. Nobody approves it. Nightlies use `.github/release-notes/nightly-brief.md`. Stable releases keep `.github/release-notes/highlights-brief.md`.

Self-update in the web UI takes a prerelease only on the Nightly Update channel. On Stable it refuses one, also when a person asks for that tag. `qui update` in a shell opens no database, so it follows the channel of its build. The update mirror serves each channel on its own (`?channel=nightly`). The channel defaults to the channel of the running build.

The tag of a nightly comes from a GitHub App token, because the ruleset "Release tags: admins only" stops the workflow token. The App must be a bypass actor of that ruleset. The workflow keeps the three newest nightlies and deletes the older releases, their tags, and their images.

## Consequences

- A nightly can carry a database migration that the stable release before it lacks. A nightly install on the Stable channel stays on its build until a newer stable release ships, and never downgrades.
- A published nightly is immutable like any release. A broken nightly gets fixed by the next one.
- The nightly Highlights are public text that nobody reviews. The workflow checks the format and source PR numbers. It cannot verify every claim in the text.
- A stable tag goes on the commit of the latest nightly, so the GoReleaser changelog and the release notes of a stable release compare with the previous stable tag, not with a nightly.

## Considered options

- **Unsigned nightlies outside Self-update.** Rejected: nightly users would update by hand, and the point of Nightly is that testers run the next release the way stable users run theirs.
- **A draft that the maintainer publishes each night.** Rejected: a nightly that waits for a person stops being nightly.

## Amendment 2026-12-12: the workflow formats optional nightly notes

A sentence before the Highlights stopped a nightly even though GoReleaser already had a changelog for it. The workflow now takes only the structured output of a successful Claude Agent SDK run. The SDK gets three attempts to match the schema. Assistant messages, tool calls and the ordinary text result stay out of the notes.

The workflow records eligible PR numbers separately from PR text. Each item must cite eligible PRs for its section, and the Breaking changes must cover every breaking PR. Before upload and again before publication, the script checks the fields and references, escapes the text and renders the Markdown in a fixed order.

If generation, transfer or validation fails, the workflow warns and keeps the original changelog and footer. The release still requires the tests, signed build and Docker images.

## Amendment 2026-12-14: a Nightly saves the update channel

When no channel is set, starting a Nightly saves Nightly so that a later stable release still offers the next Nightly. A stable build leaves an unset channel empty, so a first manual Nightly install can set it. A saved choice always wins. The shell command `qui update` still follows the running build.
