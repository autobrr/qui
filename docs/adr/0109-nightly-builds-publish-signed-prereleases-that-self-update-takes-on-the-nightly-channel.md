---
status: accepted
date: 2026-12-01
---

# Nightly builds publish signed prereleases that Self-update takes on the Nightly channel

ADR 0036 assumed two things about each release: Self-update takes only a release that is not a prerelease, and a release stays a draft until the maintainer publishes it. Nightly builds (#4849) break both.

The release workflow builds `develop` each night that it moved, tags the commit as `vX.Y.0-nightly.YYYYMMDD` with the next minor after the latest stable release, and signs it with the key of the newest release, prereleases included. The release starts as a draft that GoReleaser fills. After the build and the images, a job publishes the release. It adds the Breaking changes and Highlights that Claude writes only if they pass the same format check as stable notes. Nobody approves it. The Highlights brief lives in `.github/release-notes/highlights-brief.md`, one file for nightly and stable notes.

Self-update in the web UI takes a prerelease only on the Nightly Update channel. On Stable it refuses one, also when a person asks for that tag. `qui update` in a shell opens no database, so it follows the channel of its build. The update mirror serves each channel on its own (`?channel=nightly`). The channel defaults to the channel of the running build.

The tag of a nightly comes from a GitHub App token, because the ruleset "Release tags: admins only" stops the workflow token. The App must be a bypass actor of that ruleset. The workflow keeps the three newest nightlies and deletes the older releases, their tags, and their images.

## Consequences

- A nightly can carry a database migration that the stable release before it lacks. A nightly install on the Stable channel stays on its build until a newer stable release ships, and never downgrades.
- A published nightly is immutable like any release. A broken nightly gets fixed by the next one.
- The nightly Highlights are public text that nobody reviews. The format check is the only gate.
- A stable tag goes on the commit of the latest nightly, so the GoReleaser changelog and the release notes of a stable release compare with the previous stable tag, not with a nightly.

## Considered options

- **Unsigned nightlies outside Self-update.** Rejected: nightly users would update by hand, and the point of Nightly is that testers run the next release the way stable users run theirs.
- **A draft that the maintainer publishes each night.** Rejected: a nightly that waits for a person stops being nightly.

## Amendment 2026-12-12: generated sections are optional

A format error stopped a nightly even though GoReleaser already had a changelog for it. If generation, transfer or validation fails, the workflow warns and keeps the original changelog and footer. It checks the sections before upload and again before publication. A failed generator can leave a partial file, so only a successful run can supply sections.
