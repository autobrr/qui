---
status: accepted
date: 2026-12-02
---

# The new version copies the SQLite database at startup before it migrates, not the updater

Before qui applies pending migrations to a SQLite database that holds data, the starting version saves a Pre-migration copy next to `qui.db`. The updater cannot take the copy: it runs in the old version, which cannot see whether the new release migrates, and Docker, package managers and manual downloads never run it. Taking the copy where migrations run covers every install and copies only when a migration follows. qui keeps the newest copy and the newest copy that a stable release can open, so that a Nightly user can return to the stable release they came from with at most two copies on disk.

## Considered options

- The updater copies the database before it replaces the binary. It would copy on every update, also with no migration, and Docker, package and manual installs would get nothing.
- No copy, and the docs tell users to back up the config folder by hand. Few users do it, and Nightly makes migrations frequent.

## Consequences

- A failed copy logs a warning and raises a system notice, and qui migrates anyway, so that a full disk does not stop qui or loop a container.
- A copy is written to a temporary file and renamed, so a file under a copy name is always complete.
- Each unfinished Transfer is failed for good in the copy, so that a restore never resumes a stale Transfer.
- Postgres gets no copy. Users back it up with `pg_dump`.
- A qui that finds a migration from a newer build refuses to start and names the copy.
