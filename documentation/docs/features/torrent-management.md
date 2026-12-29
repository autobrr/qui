---
sidebar_position: 14
title: Manage torrents in qui
sidebar_label: Torrent Management
description: Delete later, tags, categories, tracker URLs, leftover folders after deletes and moves, saved filter views, keyboard control, table columns, torrent creation, export, MediaInfo, and BDInfo reports.
---

# Torrent Management

qui provides tools to manage torrent lists: tags, categories, tracker URLs, saved filter views, keyboard control, table columns, a torrent creator, `.torrent` export, MediaInfo, and BDInfo Disc reports. For queue, speed, and share limits, see [qBittorrent Preferences](./instance-settings.md#qbittorrent-preferences).

## Deleting and moving torrents

When a delete reaches 10 torrents or more, or when Ctrl/Cmd + A selected all torrents, the delete dialog names the first three torrents and gives the number of the others. The **Delete** button shows the count, for example **Delete 7500 torrents**. After Ctrl/Cmd + A, the dialog also tells you that select all is on, and how many of the selected torrents are not loaded in the table.

qBittorrent removes a torrent's own folder when you delete it with its files, but not the folders above it, and a move leaves the old folder behind. On an instance with **Local file access**, and on a [remote instance](./ssh-access.md), qui removes these leftover folders after it deletes a torrent with its files, changes its location, changes its category, turns on Automatic Torrent Management, or changes a category's save path. This covers the qui UI, automations, and requests from Sonarr, Radarr, autobrr, and other clients that go through the [reverse proxy](./reverse-proxy.md). There is no setting.

qui removes a folder only when it is empty, or holds nothing but `Thumbs.db`, `desktop.ini`, `.directory`, `.DS_Store`, or files whose names end in `~`. It starts at the torrent's own folder and works up, one empty folder at a time. It stops at:

- the default save path, the download path, a category folder, a category's download folder, and the hardlink base directory. A category's download folder is the folder that qBittorrent downloads the category into. On qBittorrent 5.0 and later, a category with no download path setting takes the setting of its parent category. If that path is empty, the folder is named after the category, in the parent's download folder or in the download path. qui never removes these;
- a folder qBittorrent monitors for `.torrent` files, and the save path set for it. qui never removes these either;
- a folder that holds any other file, such as subtitles or an `.nfo` you added. A symlink, a Windows junction, or another special file counts as a file even when its name is on the list above;
- a folder under your [orphan scan ignore paths](./orphan-scan.md), even with orphan scan off;
- the save path or content path of a torrent still in the instance, or a folder above one;
- a symlink or a Windows junction.

When the save path is not inside a folder from the first item in this list, qui never goes above the torrent's save path, and never removes the save path itself. For an incomplete torrent in its own download path, the same holds for that download path. A monitored folder and the save path set for it are never removed, but they do not limit how far up qui goes. When qBittorrent adds a torrent from a subfolder of a monitored folder, it saves the torrent to a subfolder of the same name wherever that monitored folder saves, and qui can remove that subfolder once it is empty if it sits inside one of the folders from the first item, which is always the case with **Default save location**.

qui waits up to two minutes for qBittorrent to finish deleting or moving the files, and for the torrent to leave the instance after a delete or show its new content path after a move. When files are still there after two minutes, such as an `.nfo` you added in one of the torrent's subfolders, and the torrent has left the instance or moved, qui removes the torrent's folders that are empty and keeps the rest. This needs qBittorrent to answer a sync just before the two minutes are up. Otherwise the folders are left to orphan scan. A torrent that turns out not to be deleted or moved keeps its folder. Anything still there after a move to another disk that takes longer, or in a folder qui could not read, is left to [orphan scan](./orphan-scan.md#abandoned-directories). If the content was already missing before the delete or move, for example because a disk was not mounted, qui leaves the folder alone.

Before it sends a delete or move, qui checks the content for at most 5 seconds for a request that comes through the reverse proxy, and for at most 30 seconds for one from the qui UI or an automation, even when a disk or network mount stops answering. Content it has not checked by then is left to orphan scan.

qui does not clean up after a delete made in the qBittorrent WebUI, by qBittorrent's share limits, or by a client that talks to qBittorrent directly. Orphan scan's **Delete Abandoned Directories** covers those. On a remote instance where orphan scan cannot delete, a folder that this cleanup leaves stays in place. See [Remote instances](./orphan-scan.md#remote-instances).

## Delete later

Use **Delete later** to delete a torrent after it has seeded enough for its tracker, without coming back to it.

1. Open the delete dialog of one or more torrents.
2. Tick **Delete later**, under **Also delete files from disk**.
3. Enter a seeding time in days, a ratio, or both. A seeding time can have decimals: `0.5` is half a day. With both, the first one reached wins.
4. Click **Schedule delete**.

The dialog starts with 7 days and ratio 1, and after that with the last values that you used, in every browser. **Also delete files from disk** is saved with the schedule. When you tick **Also delete these cross-seeded torrents**, those torrents get the same schedule, and each one is deleted when it reaches the terms by itself. When you tick **Block cross-seed infohashes**, qui adds the hash to the cross-seed [Blocklist](./cross-seed/overview.md#blocklist) when it deletes the torrent, not when you schedule it.

When qui deletes a torrent:

- qui waits until the torrent is complete. A download that reaches the ratio before it finishes stays.
- qui checks schedules every 15 minutes, so a delete can come a little more than 15 minutes after the torrent reaches the terms.
- qBittorrent counts seeding time only while the torrent seeds. A stopped torrent does not get closer to its seeding time.
- A torrent with an infinite ratio never reaches a ratio. The dialog warns when you give only a ratio for such a torrent.
- With **Also delete files from disk**, qui deletes the files as a delete by hand does. It does not check whether a cross-seed uses the same files when the delete is due.
- A torrent that a Transfer or a Share holds stays, and qui tries again on its next check.
- The delete shows in the Recent Activity of the instance as **Scheduled delete**, and in the `automations_actions_applied` [notification](./notifications.md).

While a torrent waits:

- A clock icon shows before its name in the table and in the compact rows, and after its name on the phone cards. Its tooltip gives the terms, whether the files go, and the seeding time left.
- The **Scheduled delete** entry of the Status filter lists every torrent that waits. It hides with the other empty entries when no torrent waits.
- qui adds no new cross-seeds for the torrent on that instance. A manual cross-seed against it fails with a reason, and an autobrr webhook check finds no match in it. The same torrent on another instance still gets cross-seeds.
- Workflows act on it as on any other torrent. When a workflow and the schedule are both due in one run, the schedule deletes the torrent.

The schedule ends when the torrent leaves qBittorrent, whoever deletes it. A torrent that you add again later starts with no schedule. Restarting qui or qBittorrent keeps each schedule.

### Change or cancel a scheduled delete

- **Delete dialog:** open it on a scheduled torrent. **Delete later** is ticked with the saved values. Change them and click **Update schedule**, or click **Cancel scheduled delete**. When you schedule torrents that already have a schedule, the dialog says that their schedule is replaced.
- **Right-click menu:** click **Cancel scheduled delete**. With several torrents selected, it shows how many of them have a schedule.
- **Phone:** tap **Cancel scheduled delete** beside **Delete** in the action sheet.
- **Keyboard:** give **Cancel scheduled delete** a key in **Settings › Keyboard shortcuts**, then press it with the torrents selected.
- **Undo:** the message after scheduling has an **Undo** button that puts each torrent back to the schedule, or to no schedule, that it had before. It shows only when you ticked the torrents. It does not show after Ctrl/Cmd + A, or when the schedule also covers cross-seeds that you did not tick.

After a cancel, cross-seeds are allowed again at once.

### API

`POST /api/instances/{instanceID}/torrents/bulk-action` takes two actions, with the same selection as every bulk action:

- `scheduleDelete`, with `seedingTimeSeconds`, `ratio`, or both, each greater than 0, and `deleteFiles` and `blockCrossSeeds`. Select all schedules the torrents that match at that moment.
- `cancelScheduledDelete`.

Both need the `Torrents: write` [Permission](../api/permissions.md). Each torrent row of the torrent list carries a `scheduled_delete` field while the torrent has a schedule, and the status `scheduled_delete` filters the list to those torrents. Over [MCP](./mcp.md), `delete_torrents` schedules a delete when you give it a seeding time or a ratio, only while **Allow deletes** is on, and `change_torrents` cancels one with `cancelScheduledDelete`.

## Tags and categories

Manage tags and categories from the **Tags** and **Categories** sections in the filter sidebar. Click **Create tag** or **Create category** at the top of a section. Open the context menu on a tag or category for the other actions.

- **Create tag** adds one tag to the instance.
- **Delete Tag** removes a tag from the instance.
- **Delete unused tags** lists every tag with zero torrents and removes them in one step.
- **Create category** adds a category with an optional save path.
- **Create Subcategory** adds a child category. The dialog pre-fills the name with `parent/`.
- **Edit Category** changes the save path of a category. The name stays fixed.
- **Delete Category** removes one category.
- **Remove Empty Categories** lists every category with zero torrents and removes them in one step.

### Subcategories

qBittorrent stores a subcategory as a name with `/` separators, for example `media/movies`. qui shows the categories as a collapsible tree sorted by name when the instance supports subcategories (qBittorrent WebUI API 2.9.0 or newer). The qBittorrent preference **Enable Subcategories** (Instance Preferences > Files) must also be on. From WebUI API 2.15.0, subcategories are always on. In other cases, qui shows a flat list.

## Free space when you add a torrent

The Add Torrent dialog shows the free space at the destination it resolves for the torrent: the save path you enter, or, with automatic torrent management on, the assigned category's path. qBittorrent measures that path on its own host, so the value needs qBittorrent 5.3 (WebAPI 2.15.2) or later. Older instances show no line here. The value is informational and never blocks the add.

If qBittorrent cannot measure the path, the dialog shows the space as unavailable.

## Resize or collapse the filter sidebar

On desktop and tablet screens, drag the right edge of the filter sidebar to resize it between 168 px and 480 px, or double-click the edge to return to the default width. Below 240 px, the sidebar switches to a compact layout with tighter rows and quick search buttons that open a focused section flyout.

Drag further left to snap to the 56 px live rail (one-click status shortcuts plus section flyouts) or to hide the sidebar. You can also use the collapse and hide buttons at the top of the sidebar. While the sidebar is hidden, the filter button appears in the top bar with a dot when filters are active, and opens a floating filter flyout that you can pin open or dock as the live rail.

The sidebar width and mode follow the browser's [Display profile](./dashboard.md#display-profiles), and open or closed sections stay shared between full and compact layouts.

## Exclude a filter

Click a status, category, tag, or tracker in the filter sidebar to show only the torrents that match it. Ctrl+click the same item (Cmd+click on macOS) to exclude it instead. The list then shows the torrents that do not match. On a touch screen, press and hold the item for the same result. Click it again to clear the exclusion.

## Clear filters

Click **Clear filters** at the top of the filter sidebar to remove sidebar and column filters. The button appears when either group has active filters. Search text and sorting stay unchanged.

Open the arrow menu beside the button for these actions:

- **Clear sidebar filters** keeps column filters and search text.
- **Clear column filters** keeps sidebar filters and search text.
- **Clear filters and search** removes both filter groups and search text.

Each action keeps the current sort order. The table toolbar's clear button removes column filters only.

When filters or a search hide every torrent, the empty list shows one button that removes what hides them: **Clear filters**, **Clear search**, or **Clear filters and search**.

## Change a tracker URL

Use this when a tracker resets your passkey or changes its announce address.

1. In the **Trackers** section of the filter sidebar, open the context menu on the tracker.
2. Click **Edit tracker URL…**. If the entry groups more than one domain, select the domain.
3. Check **Current Full Tracker URL**. If qui finds one URL, the field is read-only. If it finds several, select the one to replace. If it finds none, enter the complete current URL.
4. Enter the complete new URL, with the new passkey, in **New Full Tracker URL**.
5. Click the update button. Its label includes the torrent count, for example **Update 12 torrents**. If the count is unavailable, it reads **Update Tracker**.

qui replaces only exact matches for the current URL. To change the URL of one torrent only, open the **Trackers** tab in its details panel and open the context menu on the tracker.

The menu entry is gray when the instance is read-only or qBittorrent is older than 4.1.5.

:::warning
If an automation removes unregistered torrents, disable it before you change the URL. Until the tracker accepts the new passkey, qBittorrent can report every torrent of that tracker as unregistered. A rule with the default [Unregistered wait](./automations.md#unregistered-wait) holds these deletes for 2 days. A rule with a wait of 0 or a rule on the raw tracker message removes all of them on its next run, and a manual delete removes them at once. The delete dialog warns when the selection holds torrents that qui first saw as unregistered less than 2 days ago, but it does not stop the delete. Enable the automation again when the torrents show a working tracker status.
:::

## Move a tracker from HTTP to HTTPS

1. In the filter sidebar, right-click the tracker under **Trackers** and choose **Edit tracker URL…**. Select the domain if prompted.
2. The dialog lists all URLs your torrents use for that domain. If any use HTTP, click **Convert all HTTP to HTTPS**. The button shows progress by URL, for example **Converting 2 of 3…**.

If qui finds an HTTPS URL with the same hostname and path, it uses that URL's port. Otherwise, it drops the HTTP port and uses the default HTTPS port.

A torrent that already has both versions of a URL keeps both. If the button is disabled in All Instances because qui couldn't load one instance's URLs, reopen the dialog to try again.

## Remove a tracker from one torrent

Open **View Details** on the torrent and select **Trackers**. Right-click the tracker or open its **…** menu. On a phone, tap the tracker. Choose **Remove Tracker…**, check the URL, then select **Remove tracker**.

qBittorrent removes only the URL you chose. The torrent keeps its other URLs, even those on the same host. Other torrents keep all their URLs. This requires qBittorrent 4.1.5 or newer.

## Saved filter views

The **Views** section in the filter sidebar saves the current filter selection as a named view.

1. Select filters in the sidebar.
2. Click **Save current filters**.
3. Enter a name and click **Save**.

Click a saved view to apply its filters. qui highlights the active view. Each view has a menu with three actions:

- **Update filters** overwrites the view with the current sidebar selection. The confirmation toast has an **Undo** action that restores the previous filters.
- **Rename** changes the name of the view.
- **Delete** removes the view.

A view stores the sidebar filter selection only. It does not include search text, sorting, or column filters. Names must be unique and have a limit of 100 characters.

## Selection and keyboard control

| Input | Action |
|-------|--------|
| Click | Selects only the row and opens the details panel. Other selected rows become unselected, also after Ctrl/Cmd + A. If the row is the only selected row and its details panel is open, the click closes the panel and clears the selection. |
| Right-click | Opens the context menu. If the row is selected, the menu acts on all selected rows. If the row is not selected, qui selects only that row, and the menu acts on that row. |
| Ctrl/Cmd + click | Toggles selection of the row |
| Shift + click | Selects the range from the last selected row |
| Ctrl/Cmd + A | Selects all torrents in the current view |
| Arrow Up / Arrow Down | Moves the selection one row |
| Shift + Arrow Up / Shift + Arrow Down | Extends or shrinks the selection one row at a time |
| Enter | Opens the details panel for the focused row |
| Escape | Closes the details panel and clears the selection. If no row is selected and the panel is closed, Escape clears the search text of the list. |
| Delete / Backspace | Opens the delete dialog for the selected torrents |
| F2 | Opens **Rename Torrent** when one torrent is selected. Unified has no Rename. |

Plain arrow keys replace the selection with the focused row, the same as a plain click. When the details panel is open, it follows the arrow keys. If you type in an input field or open a dialog, hotkeys are inactive.

To change Delete, Backspace, or F2, or to give a key to another torrent action such as **Pause**, open **Settings › Keyboard shortcuts**. See [Keyboard shortcuts](./keyboard-shortcuts.md).

On phones, swipe a card to the left to show two buttons for that torrent: **Pause** or **Resume**, and **Delete**. **Delete** opens the delete dialog. To hide the buttons, swipe the card to the right, or tap anywhere outside the buttons. A card does not swipe while torrents are selected.

## Copy a torrent ID or infohash

To look up a torrent in the qBittorrent Web API, right-click the torrent and choose **Copy** › **Copy Torrent ID (qBittorrent)**. Use that value for the API’s `hashes` filter. On a hybrid torrent, the ID can differ from both full infohashes.

For a tracker lookup, choose **Copy Info Hash v1** or **Copy Info Hash v2** to match the version the tracker uses. You can also copy each available value from **General** or from the action sheet on your phone.

When you select several torrents, qui copies one value per line and tells you how many torrents lack the requested hash. If none have it, your clipboard stays unchanged.

Existing **Copy Hash** shortcuts and pinned actions now run **Copy Info Hash v1**. You can assign a separate shortcut or pin to each action.

## Table columns

**Toggle columns** in the table toolbar shows or hides columns. Drag the handle next to a column in that menu to change its position, or drag a column header directly.

Drag the edge of a column header to change the width of that column. The button next to **Toggle columns** decides how the Name column gets its width.

Stretch mode is the default. In stretch mode, the Name column takes the width that the other columns leave, so the table fills the window. You cannot resize the Name column in stretch mode. In scroll mode, you set the width of the Name column, and the table scrolls sideways when the columns do not fit. If the visible columns leave no room for the Name column, qui scrolls anyway and the button turns gray until you hide a column.

qui keeps the column setup in the [Display profile](./dashboard.md#display-profiles) of the browser. The column setup is which columns show, their order, their widths, and the stretch or scroll mode. The profile chip in the status bar under the table shows the icon and the name of the profile. Click the chip to use a different profile, or to make a new profile from the current setup. When the status bar is narrow, the chip shows only the icon; put the pointer on the chip to see the name. Below 768 px, qui shows the mobile layout, which has no table and no chip.

The **Toggle columns** menu starts with a line that tells you where a change goes. Examples are **Columns in Laptop · every instance** and **Columns in Laptop · seedbox only**.

### Same columns on every instance

The switch **Same columns on every instance** decides if every instance uses one column setup. The switch is in the **Toggle columns** menu, under the first line, and in **Settings → Display profiles**. Each profile has its own switch.

When the switch is on, every instance and the Unified view use the same column setup. The Instance column shows only in the Unified view. When the switch is off, each instance has its own column setup. The sort and the column filters stay separate for each instance, also when the switch is on.

When you turn the switch on in the menu, every instance gets the column setup of the instance on the screen. In Settings, no instance is on the screen. There, qui uses the last instance that this browser showed, and the help line under the switch names it. When you turn the switch off, each instance starts with a copy of the shared column setup, so no table changes at that moment.

Until you set the switch, qui selects its position. If you changed the columns of an instance in this profile, the switch starts off, so each instance keeps its own column setup. If you never changed the columns, the switch starts on.

## Group copies

A copy is a torrent of the same release on another tracker or another instance. **Group copies** shows all copies of a release as one row. The switch is off by default. On a computer, it is the button next to the search bar. On phones, it is in the sort menu above the cards.

qui saves the switch with your other settings, so it applies in each browser that you sign in to. If a Display profile has [Own sort and filters](./dashboard.md#own-sort-and-filters) on, that profile keeps its own value of the switch.

Two torrents are copies when qui matches them as cross-seeds and their files have the same sizes. Equal sizes keep a season pack apart from its episodes. A torrent with no file list, for example a magnet without metadata, stays a row of its own.

Each group starts closed. The top row is the oldest copy, and a badge such as **+2** gives the number of hidden copies. A warning icon on the badge tells you that a hidden copy has a problem. The color of the badge shows the worst problem of the hidden copies. Red means that a copy has missing files, has an error, or is unregistered. Purple means a tracker error. Yellow means that the tracker of a copy is down. Click or tap the badge to open or close one group.

Grouping changes only how the list looks:

- Filters and the search apply to torrents before qui groups them. A group holds only the copies that match.
- A tick, a right-click, and Shift + click select only the rows that you see. To act on all copies, use Ctrl/Cmd + A, or the cross-seed option in the delete dialog.
- The torrent count in the status bar counts torrents, not rows.

qui finds the copies in the background from its start, also while the switch is off. The first time, it reads the file lists of the torrents that can have a copy. Until the first search after a start of qui finishes, the list stays flat, and the status bar shows **Grouping…**. On phones, the bar above the cards shows it. **Filter Cross-Seeds** always shows flat rows.

## Live updates paused

While the torrent table is open, qui asks qBittorrent for changes every 2 seconds. qBittorrent answers these requests on the same thread that runs its torrents. If that thread is busy, the answer waits.

If qBittorrent does not answer in time, the status bar under the table shows **Live updates paused**. qui keeps the last data on screen and tries again. To see the reason and the age of the data, put the pointer on the status.

If the reason is that qBittorrent did not answer in time, look for these causes:

- qBittorrent is not running, or its host does not answer. Make sure that the qBittorrent WebUI opens.
- qBittorrent checks or moves torrents. The live updates return when the check or the move ends.
- Other apps send many requests to the same qBittorrent, for example a second web UI or a tool that lists all torrents.
- The torrent data is on network storage (NFS, SMB, or an rclone mount) and qBittorrent uses libtorrent 2.0. qBittorrent issue reports show that qBittorrent can stop answering in this setup. In qBittorrent, set **Advanced > Disk IO type** to **Simple pread/pwrite**, or use a qBittorrent build with libtorrent 1.2.
- You run qBittorrent 5.2.x. An [open qBittorrent issue](https://github.com/qbittorrent/qBittorrent/issues/25068) reports that 5.2.x keeps one thread at 100% CPU and stops answering, and that 5.1.4 works with the same setup.

A large library makes the first update after qui connects slower. If none of the causes above applies, split the torrents over two or more qBittorrent instances. The [Export to Instance](./automations.md#export-to-instance) action adds torrents to the new instance. The torrent data must already be on the new instance. The action does not remove the torrents from the old instance. After the torrents seed on the new instance, remove them from the old instance. If both instances use the same files, keep the files when you remove the torrents. The new instance needs them.

## Torrent creator

The **Create torrent** button opens the creator dialog. On desktop it is in the header. On phones it is the **Create** button in the bottom bar. It creates a new `.torrent` file from a file or folder on the qBittorrent server. The button appears only when the instance supports torrent creation, which requires qBittorrent 5.0 or newer (WebUI API 2.11.2).

| Field | Description | Default |
|-------|-------------|---------|
| Source Path | Full path to a file or folder on the qBittorrent server. Folders and files appear as suggestions while you type. | Required |
| Private torrent | Disables DHT, PEX, and local peer discovery | On |
| Trackers | Pick from active trackers or enter one URL per line | - |
| Comment | Free-text comment stored in the torrent | - |
| Source | Source field stored in the torrent | - |
| Add to qBittorrent | Adds the created torrent and starts seeding. When off, qui only creates the file for download. | On |
| Torrent Format | `v1 (Compatible)`, `v2 (Modern)`, or `Hybrid (v1 + v2)` | v1 |
| Piece Size | Piece size for the torrent | Auto |
| Save .torrent to (optional) | Full file path on the server for the created file. A directory alone is invalid. | - |
| Web Seeds (HTTP/HTTPS) | URLs where clients download content, one per line | - |

The last four fields are under **Advanced Options**.

:::note
Hybrid and v2 formats require a qBittorrent build with libtorrent 2. On a libtorrent 1.x build, qui creates v1 torrents only.
:::

### Creation tasks

The **Torrent Creation Tasks** list in the header shows every creation job with its status: Queued, Running, Finished, or Failed. Running tasks show a progress bar. While tasks run, the list refreshes every 2 seconds. From a finished task, you can download the `.torrent` file or delete the task. If the download fails with the qBittorrent option **Delete .torrent files afterwards** enabled, see [Troubleshooting](../advanced/compatibility.md#download-of-a-created-torrent-fails-with-failed-to-download-torrent-file).

## Torrent export

**Export Torrent** in the torrent context menu downloads the `.torrent` file for the selected torrent. With multiple torrents selected, the action reads **Export Torrents (N)**. Export requires qBittorrent WebUI API 2.8.11 or newer.

Up to 10 torrents download as individual files. Larger selections download as one `qui-torrents.zip` archive. Inside the archive, qui groups files into folders by category. qui places torrents without a category into `Uncategorized`. When the selection spans multiple instances, each instance gets its own top-level folder.

If some torrents fail to export, the archive still downloads. An `export-errors.txt` file inside the archive lists the failures.

## Content tab sorting

The **Content** tab of the details panel shows the files of a torrent as a folder tree. Click a column header (**Name**, **Progress**, **Size**, or **Priority**) to sort the rows by that column. Click the same header again to reverse the direction. The narrow layout shows the same four choices as a row of buttons above the file list.

Folders always stay above files. A folder sorts by the total of its files. The **Priority** column appears only when the instance supports per-file priority. The sort resets to **Name** when you reload the page.

## MediaInfo

The **Content** tab of the details panel offers a **MediaInfo** action on each file. It analyzes the file on disk and opens a dialog with two tabs: **Summary** and **Raw JSON**. **Copy Summary** and **Copy JSON** copy the report to the clipboard.

Because qui reads the file from disk, MediaInfo requires the instance option **Local file access**. See [Instance Settings](./instance-settings.md#local-filesystem-access).

## BDInfo

The **Content** tab offers a **BDInfo** action on each Disc in a torrent. A Disc is a folder that holds a `BDMV` folder, or an `.iso` file. A box set gets one action per Disc. DVD folders (`VIDEO_TS`) are not supported.

The first click starts a scan with [go-bdinfo](https://github.com/autobrr/go-bdinfo) and opens a dialog. The scan runs in the background, so you can close the dialog or leave the page. qui shows a toast when the scan finishes. Scans run one at a time in the order you start them. The dialog shows the queue position of a waiting scan, the progress of a running scan, and a **Cancel scan** button for both.

A finished scan opens a dialog with two tabs: **Quick Summary** and **Forum**. The Forum tab holds the BBCode block for tracker upload forms. Each tab has a copy button. The report covers the main playlist only.

qui keeps the report, so a second visit to the same Disc opens it at once. Two torrents on one instance that point at the same Disc share one report. **Rescan** replaces the stored report with a new scan. A scan that was running when qui restarted shows as failed; use **Rescan** to run it again.

Because qui reads the Disc from disk, BDInfo requires the instance option **Local file access**. See [Instance Settings](./instance-settings.md#local-filesystem-access).
