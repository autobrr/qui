---
status: accepted
date: 2026-12-19
---

# A preserve delete removes the files with the last torrent of a group that the run removes whole

In the Delete mode that preserves cross-seeds, each Delete trigger kept its files when another torrent shared them, also when the same run removed that other torrent. A group that one run removed whole left its files on disk with no torrent (discussion #3873, issue #5479). The Deletion selection now marks a group whose torrents are all Delete triggers of preserve rules in one run.

The last torrent must contain every path that two or more torrents in the group share. Of the torrents that qualify, the run chooses the one with the most bytes selected for download, breaking ties in selection order. If none qualifies, the run skips the entire group. For example, two pairs may share the same movie but have a different subtitle file per pair. Removing any one torrent with files would leave the other subtitle file on disk. Removing two with files could leave a torrent without its movie if the second removal failed.

The live run removes the other torrents of the group without files first. It removes the last torrent with files only when every other torrent of the group left qBittorrent in that run. Before that removal it reads the torrent list of the instance again. It keeps the files when a torrent of the group is still there, when qBittorrent is moving a torrent of the instance, when the last torrent moved or was added again during the run, when a torrent that arrived, moved, or was added again during the run has a content path that equals, holds, or lies inside the content path of the last torrent, or when the read fails. If the last torrent is missing from the new list, the run omits it from the request and from Activity. Otherwise, when the files must stay, the run removes the last torrent without files.

A FREE_SPACE rule counts the wanted files of the last torrent once in its Projected freed bytes, at the claim that completes the group. A skipped file adds no bytes. A file that only another torrent of the group has stays on disk, so the rule does not count it. The group starts the cooldown only when a FREE_SPACE rule counted bytes and the last removal with files succeeded.

## Considered options

- **Keep the files and leave them to orphan scan.** This was the behavior before. Rejected: the mode says that it removes files, no torrent needs these files, and a FREE_SPACE rule frees nothing.
- **Send every torrent of the group with files in one request, as include mode does.** Rejected: a Hold or a failed batch leaves a torrent in qBittorrent without its data.
- **Delete the files from disk in qui after the torrents are gone.** Rejected: it needs local file access, and it is a second way to delete files beside qBittorrent and orphan scan.
- **Decide in the live run only.** Rejected: the Dry run and the preview would read another selection than the run, the drift that ADR 0027 removed.

## Consequences

- A failed or skipped removal gives the earlier result: the files stay, and the torrent that stayed keeps its data.
- A run that removes the files of a whole group sends one more torrent list request to qBittorrent.
- qBittorrent reports the old paths of a torrent until its move ends, so the run cannot tell where a moving torrent lands. A move of a torrent that has no part in the group also keeps the files of the groups of that run, and orphan scan finds them.
- A cross-seed that arrives after that second read and before qBittorrent removes the files still loses its data. So does a torrent that another instance adds on the same files after the run read the other instances. The same gaps exist for every delete with files.
- A file that only one torrent of the group has stays on disk when that torrent is not the last one.
- A group that a preserve rule and another kind of delete remove together keeps its files: a keep-files rule or a Scheduled delete decides the files of its own torrent.
- Preview and Dry run show the file decision for each selected torrent. Dry run groups Activity entries by that decision.
- The preview of one rule counts nothing for a group that two rules remove together, because it passes only the rule that the user edits.
- Include mode still sends a whole group with files in one step. The same order would also make it safer. That is a separate change.
