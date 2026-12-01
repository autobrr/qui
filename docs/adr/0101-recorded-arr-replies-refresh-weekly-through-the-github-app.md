---
status: accepted
date: 2026-11-28
---

# Recorded *arr replies refresh weekly through the GitHub App

qui's replay tests decode real Sonarr, Radarr, and Prowlarr replies, saved by a capture command from linuxserver images, for the stable, develop, and nightly channels. A weekly workflow captures each new build and opens a pull request that saves it. It pushes as the `qui-rabbit` GitHub App, because GitHub runs no CI on a pull request made with `GITHUB_TOKEN`, and the replay tests on that pull request are the point (ADR 0020). As with the ratchet, the job that runs third-party images never gets the app token: it saves a patch, and a second job that runs no code from it pushes. Sonarr and Radarr run on the default Docker network, so they can reach the internet. They get no indexer and no download client, and their analytics and update checks are off, so their only outbound calls are the metadata lookups. Prowlarr reaches only a fake Torznab indexer. The tests themselves reach no network.

The capture command is `scripts/arrcapture`, in its own Go module, so its Docker code adds nothing to the build or the dependencies of qui. It saves each build in `testdata/captures/<app>/<channel>/<version>/` beside the tests of `internal/services/arr` and `internal/services/jackett`. A stable channel keeps a folder for each release, so a user on an older release stays covered. A develop or nightly channel keeps only its newest build. A replay test fails when an app has no saved build.

At most one capture pull request is open. Its branch starts with `arr-captures/`. A later run starts from that branch, so the builds that it already saved stay. The run adds the builds that it captures, merges `develop` into the branch, and pushes again.
