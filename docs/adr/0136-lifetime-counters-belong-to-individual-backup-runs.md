---
status: accepted
date: 2026-12-25
---

# Lifetime counters belong to individual backup runs

The seeding time of a torrent can change on every backup while its metadata stays the same. The backup store keeps the metadata of a torrent once for all the runs that share it. If the lifetime counters were in that metadata, every run would write a new row for each seeding torrent, and the sharing would save nothing. Issue #5560.

Each backup run therefore owns one counter file. The file is compressed, states its version, and has one record for each torrent of the run, by Infohash. It travels in the archive of the run and goes away with the run. The run stores only the state, the compressed size, and the path of the file.

## Considered options

- **Columns on the shared torrent metadata.** Rejected: they defeat the sharing, as above.
- **The counters inside `manifest.json`.** Rejected: qui builds the manifest of a run from the shared metadata, so the counters would need their own store anyway, and each read of the manifest would carry them.
- **The request format of the proposed qBittorrent API.** Rejected: it is not released and can still change. The format of the file must not change with it.

## Consequences

- The manifest says that the archive has a counter file. An import can so tell an archive that never had counters from one that lost them. A standalone manifest stays metadata only.
- qui checks the version of the file, and that its records match the torrents of the run one to one, before it uses the file. A file that fails the check counts as unavailable. qui never fills the gap with the current counters of an instance.
- A failure of the counter step does not fail the backup, the import, the download, or the restore. The user gets a warning.
- The startup cleanup deletes a counter file that no run names and that is older than one day.
