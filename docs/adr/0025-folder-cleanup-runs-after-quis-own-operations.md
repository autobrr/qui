---
status: accepted
date: 2026-10-07
---

# Folder cleanup runs after qui's own operations, not after any torrent removal

Folder cleanup starts only from a delete or a move that qui makes or proxies: a delete with files, Set Location, a category change, turning on Automatic Torrent Management, or an edit of a category's save path, from the UI, an automation, or a proxied client. Each of these snapshots the torrents before it sends the request and hands the snapshots over once qBittorrent accepts it. Folder cleanup does not start when a torrent disappears from qBittorrent's torrent list. Issue #2947.

## Considered options

- **Watch the sync data for removed torrents.** It would also catch deletes made in the qBittorrent WebUI. Rejected: go-qbittorrent drops a removed torrent before qui sees the update, and qui keeps no earlier copy of the torrent data. qui would have to keep a second copy of every torrent's paths, and it still could not tell a delete from a move.

## Consequences

- Deletes made in the qBittorrent WebUI, by qBittorrent's share-limit actions, or by a client that talks to qBittorrent directly leave their folders to orphan scan's abandoned directories.
- A new qui operation that deletes or moves content must call `PrepareFolderCleanup` before its request, or `PrepareProxiedFolderCleanup` for a request a client proxies, and `Queue` after qBittorrent accepts it, or its folders stay behind.
- The prepare waits at most 30 seconds for qui's own operations and 5 seconds for a proxied request, even on a hung mount, and content it has not checked by then is left to orphan scan.

## Amendment 2026-12-19: the write path takes and queues the snapshot

A new operation that deletes or moves content names its Change and goes through the write path of the Sync manager, which takes the snapshot before the request and queues it once qBittorrent accepts. The operation no longer calls the two prepare functions or the queue itself. The decision and the budgets stay: 30 seconds for qui's own operations, 5 seconds for a proxied request. A proxied request gets the Folder cleanup whatever the form of its body.
