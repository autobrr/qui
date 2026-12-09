---
status: accepted
date: 2026-12-09
---

# qui remembers the linked cross-seeds that a Transfer leaves

A hardlinked cross-seed can stay on the Transfer source when its torrent moves. When the user transferred it later to the same target, qui copied its files again, although the earlier Transfer had put the same data there. Nothing tied the two torrents together after the first Transfer: its row goes after 30 days, and the files of the moved torrent are gone from the source (the ADR "A Transfer keeps its source files only for a torrent in the same folder"). Issue #5139.

For each hardlinked cross-seed that stays, qui now keeps an entry with the two instances, the two hashes, and whether the Transfer made a separate copy. A later Transfer of that cross-seed to the same target makes its files as links to the files of the moved torrent, and proves each piece before it removes anything on the source. An entry goes when one of its two torrents is gone.

## Considered options

- **Remember through the row of the earlier Transfer.** Rejected: rows go after 30 days, and many trackers ask for 30 days of seeding.
- **Store the paths or the pairs of files in the entry.** Rejected: a path goes out of date when a torrent moves. The size pairs the files, and the piece check proves the pair.
- **Find the files by a match of names on the target, with no entry.** Rejected: it needs the file list of many torrents of the target, and it cannot tell a copy that qui made from a file that the source also reads.
- **Add the cross-seed through the cross-seed add of the target.** Rejected: it does not copy a file that the moved torrent lacks, so the Transfer could not finish a cross-seed with one extra file.
- **Entries and links for reflinked cross-seeds too.** Dropped by the maintainer: qui finds a reflinked cross-seed only on Windows with ReFS.

## Consequences

- An entry holds no path, so only "does it still exist" goes out of date. The hourly pass removes such an entry.
- qui removes the source files of a cross-seed whose files on the target are links only when the entry says that the earlier Transfer made a separate copy.
- A cross-seed at the same path gets no entry, and its later Transfer copies as before.
- qui takes the cross-seeds that stay from the plan of the Transfer, and again from the plan check when the Transfer is next up. A cross-seed added while the Transfer runs gets an entry only with Remove the torrent and its files from the source, when qui checks every reader of the files again. Otherwise its later Transfer copies as before.
