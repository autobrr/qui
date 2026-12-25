---
sidebar_position: 1
title: "qBittorrent Backup, Restore, and Export a Snapshot"
sidebar_label: Backups
description: Schedule qBittorrent backups of torrents, categories, and tags. Export a snapshot and restore incrementally or in full when you migrate or recover an instance.
---

# Backups and restore

qui creates scheduled and manual snapshots of a [qBittorrent instance](./instance-settings.md). Each snapshot includes the torrent archive, lifetime counters for each torrent, tags, categories with their save paths, and cached `.torrent` files. You can restore the torrents, categories, and tags from a snapshot at any time.

Scheduled backups pause while an instance is disabled. They resume after you enable the instance. You do not need to change the backup settings.

If you manage multiple instances, the Backups page provides **Save changes to all instances**. This action copies the current backup schedule and settings to every compatible instance in one step.

## Lifetime counters and limits

qui automatically saves each torrent's lifetime counters in every manual and scheduled backup. Backups made with earlier versions of qui have no lifetime counters.

This version of qui cannot restore the saved counters. Torrents that a restore adds start at zero. Torrents already on the instance keep their current counters in all three restore modes (**Incremental**, **Overwrite**, and **Complete**).

To keep the counters in qBittorrent, back up the qBittorrent data directory. It holds the fastresume files in `BT_backup`. A restore does not change your ratio or seed time on the tracker. The tracker keeps its own counts.

The counters reflect the values qBittorrent reported when qui read the torrent list. For each torrent, qui saves the number of bytes uploaded and downloaded, active time, and seeding time. It also saves when the torrent was added, completed, last seen complete, and last active. qBittorrent calculates the ratio from the upload and download totals. The backup does not store the ratio, share limits, or speed limits.

qui stores the counters in one compressed file per backup under `lifetime-counters` in the backup directory. qui removes the file when you delete the backup or when it expires under your retention settings.

If qui cannot save or read the counters, you can still restore the torrents. A warning appears in the backup details and in the restore preview.

## Backup storage

qui writes backup snapshots to `<dataDir>/backups` by default. If you want to store snapshots in a different location, set `backupDir` in [`config.toml`](../configuration/reference.md) or set the `QUI__BACKUP_DIR` [environment variable](../configuration/environment.md). A backup on the same drive as the live database does not protect against drive failure. Point `backupDir` to separate storage, such as a redundant array or a network share.

If you change `backupDir` on an existing install, stop qui and move the contents of `<dataDir>/backups` into the new directory. If you do not move the files, you cannot restore old backup runs and their downloads remain incomplete.

## Restore modes

If you enable backups for an instance, each run in the **Backup history** list has a restore icon button (tooltip: **Restore torrents from this backup**). The header also has a **Restore from latest** button. Restores support three modes:

### Incremental

This mode is the safest option. It creates categories, tags, and torrents that are missing from the live instance. It never modifies or deletes existing data. If you want to add missing items to an active qBittorrent instance without a change to existing data, use this mode.

### Overwrite

This mode performs the incremental restore **and** updates existing resources to match the snapshot. For example, it adjusts category save paths and rewrites per-torrent categories and tags. It does not delete any data. If your live instance has drifted and you do not want to delete items, use this mode.

### Complete

This mode performs full reconciliation. It runs the overwrite steps and deletes categories, tags, and torrents absent from the snapshot. If you want to roll an instance back to an earlier point in time and the snapshot is authoritative, use this mode.

## Preview before restore

Every restore starts with a dry-run preview so you can inspect planned changes. qui displays unsupported differences, such as mismatched infohashes or file sizes, as warnings. These warnings require manual follow-up in all modes.

## Importing backups

If you need to migrate to a new server or recover after data loss, you can import a downloaded backup into any qui instance. Click **Import backup** on the Backups page and select the backup file. qui supports all export formats.

When you import a downloaded zip or tar archive into another qui instance, it keeps any lifetime counters saved in the backup. Importing `manifest.json` alone gives you only the metadata, without torrent files or lifetime counters.
