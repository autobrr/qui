---
status: accepted
date: 2026-12-22
---

# Orphan scan checks a link base directory row against every instance and keeps it when it cannot know

Orphan scan lists files in a Link base directory that no torrent uses (#5500). A torrent can reach such a file under a different path, through a bind mount or a symbolic link. The scan compares path text between instances, so it does not see a torrent of another instance that does this.

A deletion that holds rows from a Link base directory reads the torrents of the scanned instance and of every other active instance on the same filesystem, Helper torrents included, and compares file identity. It keeps a row that a torrent uses, a row that it could not check, a row that became a symbolic link, and a folder that holds one. It keeps all of these rows while one of the instances has a torrent without a file list, runs a Transfer, has a torrent path that qui may not look up, or does not give qui its torrent files. In each of these cases a torrent can use a listed file, and qui cannot tell which one.

The rule does not apply to rows that a Scan path finds. Orphan scan already deleted those before it listed Link base directories, and a stricter rule for them is a separate decision.

## Considered options

- **Read every instance at the scan, and protect the rows of every Scan path with it.** Rejected: an instance elsewhere on the filesystem that qui cannot read would then stop the cleanup of Scan paths that it does not share.
- **Compare path text only, as for a Scan path.** Rejected: a Link base directory is often mounted under different names in different containers, and a deletion then removes a file that a torrent seeds.
- **Keep only the rows below the folder of a torrent without a file list.** Rejected for now: the folder can be a second mount, so this needs the file identity of every parent folder of each row. It is the next step if a magnet that never gets its metadata turns out to be a common reason for kept rows.

## Consequences

- A magnet that never gets its metadata, on any of these instances, keeps the Link base directory rows until the user removes it. The rows from Scan paths are still deleted.
- An instance that shares only a Link base directory with the scanned one never makes orphan scan delete more from Scan paths. It does not stop their cleanup either, as long as qui can reach it. When qui cannot, the scan and the deletion fail, as before. Orphan scan can keep a file on a Scan path that the instance uses under another path.
- A deletion that holds such rows reads the file lists of every one of these instances.
