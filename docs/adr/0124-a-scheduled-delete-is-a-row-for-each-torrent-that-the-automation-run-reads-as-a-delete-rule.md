---
status: accepted
date: 2026-12-09
---

# A Scheduled delete is a row for each torrent that the automation run reads as a delete rule

A Scheduled delete is stored in its own table, one row for each torrent of an instance, and the automation run builds delete rules from those rows in memory each time it runs. The rules are not rows of the automations table, so the workflow list, the Rule file, and the MCP rule tools never show them, and a user who schedules nothing sees nothing new. The run puts them before the stored rules, so a Scheduled delete that is due takes the torrent in that run, and stored rules act on the torrent as on any other until then. The delete goes through the same Deletion selection, change gate, Activity entry, and notification as a workflow delete. A schedule that deletes the files removes them with no check for cross-seeds, as a delete by hand does. The Source gate refuses a torrent with a Scheduled delete on the same instance, so no new cross-seed comes to depend on files that are about to go. A row holds the time that qBittorrent added the torrent and applies only to that torrent, so a torrent that is added again with the same hash starts with no schedule.

## Considered options

- **A stored Automation rule for each torrent, hidden from the list.** Rejected: each reader of rules (the list, export, import, MCP, sort order) would need the same filter, and a reader that misses it shows the rule.
- **The share limit action of qBittorrent, which removes a torrent at a ratio or a seeding time.** Rejected: it needs qBittorrent 5.2, and qBittorrent deletes without the change gate, so a Hold does not stop it and Recent Activity does not show it.
- **A check of its own outside the automation run.** Rejected: it would repeat the Activity entry, the notification, and the handling of held torrents.

## Consequences

- The rules built in memory have reserved IDs that no stored rule can have.
- Run now, preview, and dry run of a workflow do not include a Scheduled delete.
- The block of new cross-seeds is per instance: the same torrent on another instance still backs cross-seeds.
