---
status: accepted
date: 2026-12-09
---

# A Transfer keeps its source files only for a torrent in the same folder

A Transfer that removes its torrents kept every file on the source while any other torrent shared one, by the check of the delete dialog. That check also counts a hardlinked and a reflinked cross-seed, which have their own files. So the files of the moved torrent stayed on the source with no torrent that had them, and only Orphan Scan found them. Issue #5139.

A Transfer now removes its files when it can show, for each torrent that stays and shares them, that the torrent is saved in another folder. It compares folders by their identity on the disk. For a file that such a torrent reads through a hardlink, the two must also be different entries on the disk. In each other case the Transfer keeps every file, as before.

## Considered options

- **For a cross-seed at the same path, keep only the files that it reads.** Rejected by the maintainer: it needs the fresh file list of each such cross-seed, one request each, and new code for a setup that hardlink and reflink mode replace.
- **Remove the files also when a cross-seed at the same path stays, and warn in the dialog.** Rejected: it breaks the cross-seeds that the user chose to leave, regular mode is the default mode, and a cross-seed that arrives while a Transfer waits gets no warning.
- **Decide by the match kind that the check for shared files reports.** Rejected: the kind comes from qui's cached file list, which a rename outside qui makes old. The save folder comes from the torrent list, which the removal reads fresh.

## Consequences

- The keep rule of a Transfer differs from the delete dialog on purpose. A change that makes a Transfer keep files for a torrent in another folder reverses this decision and needs a new ADR.
- Regular mode keeps its waste: files that stay for a cross-seed at the same path are not removed when that cross-seed leaves. The docs say so.
- With a source over SSH, qui finds no linked cross-seed, so the rule changes nothing there.
