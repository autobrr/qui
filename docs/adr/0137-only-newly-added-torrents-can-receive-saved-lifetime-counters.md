---
status: accepted
date: 2026-12-25
---

# Only newly added torrents can receive saved lifetime counters

A torrent that had uploaded 500 GiB at the time of a backup can have uploaded 800 GiB by the time of a Complete restore. To write the saved 500 GiB over it would erase real history.

Only the operation that adds a missing torrent may supply saved lifetime counters. An update of a torrent that is already on the instance always keeps its live counters, in every restore mode, also when the restore changes its category or its tags. Issue #5560.

## Consequences

- No released qBittorrent takes the counters on an add. Until one does, qui only saves them, and the restore preview says that added torrents start at zero.
- Overwrite and Complete match the categories, the tags, and the set of torrents to the backup, but not the counters. A difference in the counters is not a change in the restore plan.
