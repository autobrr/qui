---
sidebar_position: 15.6
title: Move torrents and their files to another qBittorrent instance
sidebar_label: Transfers
description: "Transfer to Instance moves a torrent, its cross-seeds, and their files from one qBittorrent instance to another. qui copies the files, checks every piece or confirms both instances use the same files, adds the torrents on the target, and then removes, stops, or keeps them on the source. The Transfers page shows each Transfer."
---

# Transfers

A Transfer moves a torrent and its files from one qBittorrent instance to another instance in qui. For example, you can move a torrent from a seedbox to a home server after 90 days. qui copies the files that the target does not have, checks every piece or confirms both instances use the same files, and adds the torrent on the target. Then qui removes the torrent from the source, stops it there, or keeps it seeding, as you select.

A Transfer also moves each torrent on the source instance that reads the same files, for example a cross-seed. A cross-seed that reads the files through hardlinks stays on the source in two cases. The first is a [Transfer torrent](#transfer-torrent). The second is a source whose files qui reaches [over SSH](#cross-seeds-on-hardlinks). The source is the instance that has the torrent now. The target is the instance that gets it. To leave cross-seeds on the source, turn off **Move its cross-seeds too**. See [Leave the cross-seeds on the source](#leave-the-cross-seeds-on-the-source).

If the target already has the files, or both instances read the same disk, a Transfer moves the torrent and copies nothing. See [Keep the files where they are](#keep-the-files-where-they-are). For qBittorrent older than 5.1, use [Export to Instance](./automations.md#export-to-instance).

## Requirements

- Transfer needs qBittorrent 5.1 or newer on the source and on the target. qui refuses an older instance with the message `Transfer needs qBittorrent 5.1 or newer. Update qBittorrent on <instance>.` Export to Instance continues to work with older versions.
- The torrent must be complete. qui does not move a torrent with skipped files, or a v2 or hybrid torrent.
- The target must not have the torrent. If the target has it, the Transfer stops with "already on the target".

## Start a Transfer

You can start a Transfer in two ways:

- In the torrent list, right-click one torrent and click **Transfer to instance…**, or tick several torrents (see [Start many Transfers](#start-many-transfers)). On a phone, press and hold one torrent to select it. Then tap **More** in the bar at the bottom, and tap **Transfer to instance…**. The dialog shows a summary before the start: the torrents of the group, their size, the way that qui uses, and the free space on the target. If the target has less free space than the Transfer needs, a warning shows next to **Start Transfer**. A warning also shows there if qui cannot see the files on the target.
- In an automation, add the action **Transfer to Instance**. Each torrent that matches the rule starts one Transfer. A [Transfer torrent](#transfer-torrent) has one exception, for cross-seeds on hardlinks. A dry run lists the Transfers that the rule starts in a live run. See [Automations](./automations.md#transfer-to-instance).

The dialog and the action have the same fields:

| Field | Description |
| --- | --- |
| **Target instance** | The instance that gets the torrent. It cannot be the source. |
| **Save path** | The folder on the target. qui keeps the folders of the torrent and its cross-seeds below it. If you leave it empty, qui uses the save path that the target uses for the category. If you also leave the category empty, qui uses the default save path of the target. If you leave the save path empty and Automatic Torrent Management is the default mode of the target, qui turns it on for the torrent. If a cross-seed is in a folder below that save path, each torrent of the Transfer stays on manual management. If the way is **No copy** and the source keeps the torrent, seeding or stopped, the torrent also stays on manual management. The two instances then read the same files, and the target must not move them. The action accepts the [save path templates](./automations.md#save-path-templates) of Export to Instance. With **Keep the save path of the source** on, each torrent and each cross-seed lands at the save path that it has on the source, and stays on manual management. A cross-seed that lands on the target's Cross-seed instance gets the save path that your cross-seed settings give it. qui refuses the Transfer when such a save path is not an absolute path on the target, or when the save paths of the torrents have no common folder below the root of the filesystem. Without file access to the target, qui guesses the path style of the target from the save path, so it does not refuse a Linux path such as `/data` for a Windows target. |
| **Category** | The category on the target, or **Same as on the source** (the [factory default](#transfer-defaults)). With **Same as on the source**, each torrent and each cross-seed in the Transfer keeps its source category, including subcategories such as `tv/4k`, and a torrent with no category lands without one. If the target does not have a category, qBittorrent on the target creates it when qui adds the torrent, and the dialog summary names each one. With an empty **Save path**, the files land in the folder the target uses for the category of the torrent that you picked. If the folder the target uses for the category of any torrent in the Transfer differs from the folder where it lands, every torrent in the Transfer stays on manual management instead of Automatic Torrent Management, so qBittorrent does not move shared files away from the other torrents. A torrent that lands on the target's Cross-seed instance does not take its source category, and gets the category that your cross-seed settings give it. |
| **Tags** | The tags on the target. With **Keep the tags of the source** on (the [factory default](#transfer-defaults)), each torrent and each cross-seed in the Transfer keeps its own source tags, and qui adds any tags from **Extra tags** without duplicates. A torrent that lands on the target's Cross-seed instance gets no tags. |
| **Move its cross-seeds too** | On by default. Turn it off to move only the torrent you pick. Its cross-seeds stay on the source as they are, seeding or stopped. The files stay on the source while a cross-seed reads them. See [Leave the cross-seeds on the source](#leave-the-cross-seeds-on-the-source). |
| **After the Transfer** | What qui does with the torrent on the source when the target seeds it. See [After the Transfer](#after-the-transfer). |
| **Leave the torrent stopped on the target** | qui adds the torrent on the target and does not start it. |
| **Way** | How the files go to the target. See [Ways](#ways). |

qui runs three Transfers at a time for each source instance. The other Transfers of that source wait. If two Transfers write at the same path on the target, they run one after the other, and the second Transfer uses the files of the first. Before a Transfer starts, qui checks the free space on the target, and reserves the space for each running Transfer to the same target.

When the source changed while a Transfer waited, for example one of its torrents moved, changed its category, or left, or a cross-seed of it arrived, the Transfer plans again by itself when its turn comes, and its log says what changed. A new cross-seed moves with its torrent when **Move its cross-seeds too** is on, and a new cross-seed that qui cannot take, for example one that qBittorrent still checks, stays on the source and does not stop the Transfer.

On qBittorrent 5.1 and 5.2 with no file access to the target, qBittorrent reports the free space only at its default save path. For another save path, the summary shows "Free space unknown".

## Start many Transfers

Tick two or more torrents of one instance in the torrent list, right-click one, and click **Transfer to instance…**. On a phone, press and hold to select, tick more, tap **More** in the bottom bar, then **Transfer to instance…**. The item does not show for torrents from more than one instance.

**Select all** works too, also for the rows on other pages. The summary counts each torrent of the filter, and qui takes the torrents that are in the filter when you click **Start Transfer**. qui skips each torrent that it added for a Transfer or a Share.

The dialog has the same fields as for one torrent, applied to every ticked torrent. The summary shows the count, the way, the Unique size, and the free space on the target. The size shows once qui knows which torrents share files, so shared files count once. The free space is that of the save path that you give, or else of the default save path of the target. When torrents can land in other folders, from their category or their save path on the source, the summary names the folder of the free space. At its turn, each Transfer checks the free space at the top folder that its torrents share. A disk mounted below that folder is not checked, so check its space yourself. On qBittorrent 5.1 and 5.2 with no file access to the target, qui cannot read the free space of a folder other than the default save path: that Transfer starts without the check and says so in its log, so check the space of that folder yourself. qui does not plan before the start, so the summary lists no groups or cross-seeds. It does count the ticked torrents that qui remembers as cross-seeds left by an earlier Transfer to that target, because their Transfers link the files that are still there where they can and copy the rest. That count shows only for **Link or copy on qui's disk** and **Copy over SFTP**. See [Move a cross-seed that stayed](#move-a-cross-seed-that-stayed).

After you click **Start Transfer**, the dialog closes. qui plans the ticked torrents one at a time, with the same checks as for one torrent. It starts one Transfer for each torrent or group that shares files. A ticked cross-seed of a torrent in a started Transfer joins it, with no second Transfer.

A message at the bottom of every page shows "Planned X of Y" and **Stop**. On a phone or a tablet, it sits above the bars at the bottom. **Stop** ends planning: started Transfers continue, and unplanned torrents do not start. When planning ends, the message shows the following until you close it:

- How many torrents started, in how many Transfers.
- How many qui skipped and why, such as "Another Transfer holds the torrent.", "The torrent is not complete.", or a refusal from [Requirements](#requirements).
- How many torrents qui did not plan because you stopped.

**Show Transfers** opens [The Transfers page](#the-transfers-page), where started Transfers show and run three at a time for each source instance.

One instance plans one batch at a time. While one plans, qui refuses another from that source with `qui still starts the Transfers of another batch from this instance. Wait until it ends, or stop it.`

## Transfer defaults

In **Settings → Transfers**, you can set defaults for every field of the Transfer dialog, stored on the server so every browser and device uses the same values. The Transfer dialog opens with these values for one or many torrents, and a new **Transfer to Instance** action in an automation starts with them too. A saved rule keeps its own values when you change the defaults.

In the dialog, the badge on **More options** counts the fields that differ from the defaults. If the default target was deleted or is the source instance, the dialog starts with no target, and you pick one. The factory defaults leave the target, save path, and extra tags empty, keep the source category and tags, move cross-seeds, remove the torrent and its files from the source, start the torrent on the target, and set **Way** to **Auto**.

## Keep the files where they are

You can move a torrent from one qBittorrent instance to another while its files stay where they are. This works when both instances read the same disk, or when the target already has the files. Use a Transfer:

- Set **Save path** to the folder where the target sees the torrent's files now. With Docker, the path inside the target container can differ from the path on the source.
- If the target sees the files at the same path as the source, turn on **Keep the save path of the source** instead. Each torrent and each cross-seed then keeps its own save path, also when they are in different folders.
- Set **After the Transfer** to **Remove the torrent from the source and keep its files**. The default, **Remove the torrent and its files from the source**, is also safe because qui keeps files that it did not copy. See [Files that stay on the source](#files-that-stay-on-the-source). The keep-files value says what you want.

qui checks the files at that path against the `.torrent` and copies nothing. With **No copy**, qui skips that check when both instances use the same files and qBittorrent shows the torrent complete on the source. If qui has [file access](./instance-settings.md#local-filesystem-access) to the target and a file has the same name but other content, qui stops the Transfer and names the file. Without file access to the target, qBittorrent can replace such a file. With both Remove values and with **Stop the torrent on the source and keep it**, qui stops the torrent on the source before it starts the torrent on the target, so the tracker does not see two seeding locations.

When qui reaches the files of both instances on its own disk and both point to the same files, the Transfers page shows the way as **No copy**. In other cases, the Transfers page shows another way, such as **Copy over SFTP** or **BitTorrent**, but no bytes move for files that are already there.

The [Requirements](#requirements) still apply. Both instances need qBittorrent 5.1 or newer, the torrent must be complete, and the target must not have the torrent.

For qBittorrent older than 5.1, use the automation action [Export to Instance](./automations.md#export-to-instance). Set the save path to `{{ .CurrentSavePath }}` and leave **Skip checking** on, which is the default. `.CurrentSavePath` is the torrent's save path on the source, so it works only when the target sees the files at that same path. Export to Instance does not stop or remove the torrent on the source. Turn on **Paused**, so the torrent stays stopped on the target. Then remove the torrent from the source and keep its files, and start the torrent on the target.

## Leave the cross-seeds on the source

When you turn off **Move its cross-seeds too**, a Transfer moves only the torrent you pick. Each other torrent on the source that reads the same files stays there as it is, seeding or stopped. The dialog summary and the Transfer log count the cross-seeds that stay.

With **Remove the torrent and its files from the source**, a hardlinked cross-seed in another folder keeps its own files, and qui removes the files of the moved torrent. The files stay on the source while a cross-seed reads them at the same path. They stay even if you select **Remove the torrent and its files from the source**. qui does not remove them later when that cross-seed leaves. Cross-seeding with hardlinks or reflinks avoids this. See [Files that stay on the source](#files-that-stay-on-the-source). If the way is **No copy**, the torrent on the target stays on manual management while a cross-seed on the source reads the same files. That stops qBittorrent on the target from moving the files away from the cross-seeds.

In an automation rule, only torrents that the rule matches in that run join a Transfer. An unmatched cross-seed stays on the source. An unmatched torrent never links two matched torrents into one Transfer. If the rule matches a torrent and all its cross-seeds, they move together. The source loses the files only with **Remove the torrent and its files from the source**. Even then, a cross-seed on hardlinks stays with its files when the way is a [Transfer torrent](#transfer-torrent), or when qui reaches the source [over SSH](#cross-seeds-on-hardlinks). A dry run lists the same Transfers as the live run.

**Retry** takes the same torrents as the first start. It does not include cross-seeds that stayed on the source.

A cross-seed that qui does not remember, such as one at the same path as the moved torrent, can move later, to the same target, in a Transfer of its own. qui can then copy its files a second time. The files that qui kept on the source for it can also stay there after it leaves, with no torrent that reads them. [Orphan Scan](./orphan-scan.md) finds those files only while it scans their folder. If no torrent is left in that folder, turn on **Scan Default Save Path** when the folder is below the default save path, or keep a torrent in it. See [Directories no torrent points at](./orphan-scan.md#directories-no-torrent-points-at).

### Move a cross-seed that stayed

When a Transfer moves a torrent, a hardlinked cross-seed in another folder can stay on the source. qui remembers that cross-seed together with the moved torrent and the target. qui does this for every value of **After the Transfer**. It happens only when the files of the source are on qui's own disk. qui does not remember a cross-seed at the same path as the moved torrent. A cross-seed added while the Transfer waits in the queue is remembered too, but one added while it runs only with **Remove the torrent and its files from the source**, when qui checks every reader of the files again before it removes them. Otherwise the later Transfer of that cross-seed copies its files.

Later, when that cross-seed moves to the same target, alone, with other torrents, or in a Transfer batch, qui makes its files there as hardlinks to the files of the moved torrent. qui copies nothing for the files it links. It copies the files that the moved torrent does not have, such as an .nfo, and a file whose link fails. The dialog summary says, for example: "2 files are already on homelab from an earlier Transfer. qui links them there, or copies a file whose link fails." The Transfer log and the dry run of a rule say the same.

- qui links only when all of these hold: qui has file access to the target (on qui's own disk or over SSH); the folder where the cross-seed lands and the files of the moved torrent are on one filesystem; and the moved torrent is still on the target.
- In a Transfer of several torrents, qui copies the files of a torrent that it does not remember, as before. A Transfer torrent cannot make hardlinks, so it sends every file, and the log says why. Whenever qui cannot link a file, it copies the file, and the log says why.
- qui checks each linked file against the `.torrent` of the cross-seed before it goes on. If a linked file fails the check, qui removes the link and copies that file. qui removes nothing on the source before that check.
- With **Remove the torrent and its files from the source**, qui removes the files of the cross-seed on the source only when the earlier Transfer made its own copy of the data on the target. If the earlier Transfer did not, for example when its way was **No copy** or the target had the files before, the source files that qui linked stay, and the log says why. qui still removes the files that it copied.
- qui forgets a remembered cross-seed when the cross-seed leaves the source or the moved torrent leaves the target. It checks this once an hour. Deleting either instance also forgets it.

## Ways

The way is how the files go from the source to the target. The **Way** field has three values:

- **Auto** (default): qui selects the way. The table below shows the selection.
- **Copy through qui**: qui copies the files. qui must reach the files of both instances, on its own disk or over [SSH](./ssh-access.md).
- **Transfer torrent**: the two qBittorrent clients pass the files to each other with a Transfer torrent.

With **Auto**, qui selects the way from the [file access](./instance-settings.md#local-filesystem-access) of each instance:

| Source | Target | Way |
| --- | --- | --- |
| qui's own disk | qui's own disk | **Link or copy on qui's disk**. qui makes hardlinks when both folders are on one filesystem. |
| qui's own disk or SSH | SSH or qui's own disk | **Copy over SFTP**. qui uses four SSH connections. |
| SSH | SSH | **BitTorrent**, with a copy over SFTP as the fallback. |
| No file access on one side | Any | **BitTorrent**. |

When the files of both instances are on qui's own disk and the target path holds the same files as the source, no bytes move. The Transfers page shows the way as **No copy** only in that case. In other cases, qui checks the files already on the target and copies only the missing ones. See [Keep the files where they are](#keep-the-files-where-they-are).

### Copy through qui

qui reads the files from the source and writes them on the target. A big file goes in four parts at the same time, and small files go many at a time. If the SSH server refuses an extra connection, qui continues with fewer connections, down to one. Other features that use SSH continue to work.

qui writes each new file under a temporary name, and renames it when the file is complete. qui does not replace a file that is already on the target.

#### Cross-seeds on hardlinks

If the files of the source are on qui's own disk, qui finds the cross-seeds that read the files through hardlinks. They move in the same Transfer. qui copies each file one time and links the other names to that copy on the target. If the target cannot make a hardlink, the file gets a copy of its own.

If such a cross-seed stays on the source, for example because **Move its cross-seeds too** is off, it keeps its own files there. With **Remove the torrent and its files from the source**, qui removes the files of the moved torrent. See [Files that stay on the source](#files-that-stay-on-the-source).

qui finds hardlinks only on its own disk. If qui reaches the files of the source over SSH, a cross-seed on hardlinks is not part of the Transfer:

- The summary of the dialog and the log of the Transfer do not count it.
- It stays on the source and continues to seed.
- With **Remove the torrent and its files from the source**, qui removes only the files of the moved torrent. The data stays on the source while one of these cross-seeds uses it.

To move such a cross-seed, start a Transfer for it. If its files have the same names and the same save path as files that are already on the target, qui copies nothing. If the names are different, the target gets a full copy of the data for each cross-seed.

### Transfer torrent

A Transfer torrent is a temporary private copy of the torrent, with a new infohash and the same pieces. The trackers of the real torrent do not see it. The source client seeds it from its files, and the target client downloads it. qui removes the Transfer torrent from both clients at the end.

The target connects to the [public peer address](./instance-settings.md#public-peer-address) of the source. If no bytes arrive in 2 minutes, qui asks the source to connect to the target. If that also fails and qui can reach the files of both instances over SSH, qui copies the files over SFTP. Otherwise, the Transfer fails and tries again later.

If an instance uses the default "TCP and μTP" peer connection protocol of qBittorrent, the Transfers page shows a hint. In qui's tests, "TCP only" was about three times faster. qui does not change this setting.

A Transfer torrent cannot make hardlinks on the target. Thus only the torrent that you selected moves, with the torrents that read its files at the same path. A cross-seed that reads the files through hardlinks stays on the source and continues to seed. If the files of the source are on qui's own disk, the summary and the log of the Transfer show how many cross-seeds stay. With **Remove the torrent and its files from the source**, qui removes the files of the moved torrent when the staying cross-seeds are in another folder. Each hardlinked cross-seed keeps its own files. The data stays on the source while a cross-seed uses it.

An automation can match several cross-seeds that have the same files through hardlinks. The rule then starts a Transfer for one of them. It skips the others while that Transfer is not complete, and while the target has one of them. A file such as an .nfo or a subtitle does not make two cross-seeds different. A cross-seed that has one more video file, for example a longer season pack, gets a Transfer of its own. The activity log of the rule does not show the torrents that the rule skips.

With **Keep seeding on the source** or **Stop the torrent on the source and keep it**, the torrent stays on the source and the files go to the target one time. With the other two values of **After the Transfer**, the moved torrent leaves the source. The next run of the rule then moves the next of these cross-seeds.

To move these cross-seeds too, give qui file access to the target, on qui's own disk or over SSH. You can also cross-seed again on the target.

## The proof

qui does not remove anything from the source before it proves the copy on the target:

1. While qui copies, it checks each piece against the hash in the `.torrent`. A bad byte from the source stops the Transfer.
2. qui asks the target to confirm that the bytes are on its disk. A piece that passed the check and that the target confirmed is a proven piece.
3. If the SFTP server of the target cannot confirm writes, qui adds a temporary torrent on the target that only checks the files. The check must pass for every piece.
4. qui adds the real torrent on the target with "Skip hash check", stopped. The private tracker never sees a download.
5. qui stops the torrent on the source, and then starts the torrent on the target.

With a Transfer torrent, qBittorrent on the target checks each piece that it downloads.

qui skips the check of a torrent when each of its files on the target is the same file as on the source, through a hardlink or with **No copy**, and qBittorrent shows the torrent complete on the source. The log of the Transfer says so. Skipping the check proves only that the files are the same and relies on qBittorrent showing the torrent complete on the source. If a file changed after qBittorrent last checked it on the source, qui does not catch any bad pieces, and the target holds exactly what the source holds.

If you renamed a file of the torrent on the source, qui gives the file the same name on the target. qBittorrent on the target then checks the files again. The Transfer continues only when every piece passes.

Files that are already on the target, for example from rclone, are a head start. qui checks them and copies only the files that are missing. If a file on the target has the same name but other content, the Transfer stops and names the file. qui does not overwrite it, because another torrent or your library can use it. qui judges a file only by the pieces that are fully inside the file.

If qui cannot see the files on the target, the summary warns that a file with other content at the same path can be replaced.

## Resume after a stop

A Transfer continues after a restart of qui or after a lost connection. The Transfer keeps its proven pieces, and qui copies only the pieces that are not proven. The progress on the Transfers page continues from the proven pieces, so it can show a lower value than before the stop. qui copies again each piece that the target did not confirm before the stop.

If the target cannot confirm writes, qui first checks the partial files on the target, and then copies the pieces that failed. qui never starts a file again from its beginning.

## After the Transfer

The field **After the Transfer** has four values:

- **Remove the torrent and its files from the source** (default).
- **Remove the torrent from the source and keep its files**.
- **Keep seeding on the source**. The torrent seeds on both instances.
- **Stop the torrent on the source and keep it**. The torrent stays stopped in the torrent list of the source instance, with all its files. qui removes no torrent and no file on the source. The target seeds it unless **Leave the torrent stopped on the target** is on. You can start the torrent on the source again or remove it by hand later.

With every value except **Keep seeding on the source**, qui stops the torrent on the source before it starts the torrent on the target. Thus, the private tracker does not see two seeding locations at the same time.

To keep seeding on the source until a rule removes the torrent, see [Hand over seeding to another instance](#hand-over-seeding-to-another-instance).

Seeding time and ratio start at zero on the target.

## Hand over seeding to another instance

Some trackers allow only one seeding location at a time. You can copy the files to the target now while the source keeps seeding. When a ratio or seeding-time rule removes the torrent from the source, an automation rule starts it on the target.

1. Start a Transfer from the source to the target with these values:
   - **After the Transfer**: **Keep seeding on the source**.
   - **Leave the torrent stopped on the target**: on.
   - **Tags**: `handover`.
2. On the target, create an [automation](./automations.md) rule with these values:
   - **Tracker**: `*`, or the tracker domain that allows one seeding location.
   - **Condition**: **Tags** equals `handover` AND **Exists on Other Instance** is `False`.
   - **Action**: **Resume**.
3. Optional: to remove `handover` after the torrent starts, create a second automation rule on the target with these values:
   - **Tracker**: `*`, or the same tracker domain.
   - **Condition**: **Tags** equals `handover` AND **State** is `Running`.
   - **Action**: **Tag** in **Remove only** mode for `handover`.

Putting tag removal in a second rule keeps `handover` on the torrent if **Resume** fails. The second rule removes the tag on a later run after the torrent is running. Once the tag is gone, the first rule does not restart the torrent if you stop it later.

When the Transfer finishes, the source keeps seeding and the target holds the stopped torrent with the `handover` tag.

- While any matching torrent exists on another active instance, **Exists on Other Instance** is `True`, and the target stays stopped. This includes a stopped torrent, cross-seeds on the source, a torrent that restarts or moves, and a matching torrent on a third instance. It also works when qui has no local filesystem access to the source.
- A rule on the source that only stops the torrent without removing it leaves the target stopped, because the torrent still exists on the source.
- When no matching torrent exists on any other active instance, **Exists on Other Instance** becomes `False`. On the next run of the rule, qui starts the torrent on the target. Every other active instance must answer. If any other active instance is offline or unreachable, qui marks **Exists on Other Instance** as unknown and skips the rule.
- Cross-instance checks read the last synced state of each instance. A change on the source takes one sync interval to appear. If a slow instance times out during sync, qui keeps its last synced snapshot until it answers or fails a health check.
- Do not re-add a removed torrent on the source while the hand-over rule is on or after the target starts. Both instances can then seed at the same time. To seed on the source again, disable the hand-over rule and stop or remove the torrent on the target first.
- Keep the source active in qui during the hand-over. If you disable the source in qui, cross-instance checks skip it, and the rule starts the torrent on the target.

## Files that stay on the source

With **Remove the torrent and its files from the source**, qui removes the torrent from the source. qui keeps some files on the source, and the Transfer says why and how much space stays in use. qui keeps the files in these cases:

- The target reads the same files, and the way is **No copy**.
- qui did not copy the file in this Transfer, for example a file that was already on the target. The file on the target can be the same file as on the source, for example on a NAS that both instances mount. A delete would then remove your only copy. qui removes such a file only when both instances are on qui's own disk and qui can prove that two separate copies exist.
- Another torrent in the same folder reads the file, for example a cross-seed at the same path, also on another instance. qui also keeps the files when a cross-seed in another folder reaches the same file, or when qui cannot read the identity of a folder.
- Another instance in qui uses the same SSH server as the source, with the same host and port or the same host key. The other instance can use the files.
- qui cannot reach the files of the source to remove only the files that it copied.
- With a Transfer torrent, fewer bytes arrived on the target than the files have. The target can then read some files from the disk of the source.

When each torrent that stays and shares the data is saved in another folder, qui removes the files of the moved torrent. A hardlinked cross-seed has its own files in its own folder, so it keeps them and keeps seeding. Deleting one hardlink leaves the other hardlink and the data in place.

qui compares folders by their identity on the disk, not by the text of the path. A symlink or a second mount of the same folder counts as the same folder. A cross-seed whose save path is the folder of a file of the moved torrent, or a folder above one, counts as in the same folder. If a cross-seed in another folder reaches the very same file through a symlink or a mount below its save path, qui keeps every file. If qui cannot read the identity of a folder, the cross-seed counts as in the same folder, and every file stays.

Cross-seeds on a [Cross-seed instance](./cross-seed/overview.md) at the source stay, and their files also stay.

If the target has a Cross-seed instance, the cross-seeds of a group go to that Cross-seed instance on links. The main torrent goes to the target. A group with different files, such as a season pack and one of its episodes, goes whole to the target.

## While a Transfer runs

- The torrent on the source continues to seed during the copy.
- qui and its automations refuse to delete, move, rename, recategorize, change the Auto TMM of, or change the file priority of a torrent that a Transfer holds. **Edit category** with a new save path is refused while a held torrent with Auto TMM on is in that category or a subcategory, and **Delete category** is refused while a held torrent is in that category or a subcategory. An automation skips that torrent and acts on the rest. While a torrent that a Transfer holds uses Auto TMM, qui also refuses a new default save path or download path in the instance settings or through the Client proxy, because qBittorrent would move the torrent or turn off its Auto TMM. The [Client proxy](./reverse-proxy.md#torrents-that-a-transfer-or-a-share-holds) refuses the same torrent writes from other apps.
- If the source torrent changes during the copy, for example a move or a rename, the Transfer fails. If qBittorrent checks a torrent of the Transfer again, for example with **Recheck torrents on completion**, the Transfer waits for the check to end. It fails when the check of the source finds missing pieces. A check that runs for more than an hour is a temporary failure.
- In one automation run, a Delete action wins over a Transfer. A Move action in the same run makes the Transfer wait.
- If an instance is off, its Transfers wait. If you delete an instance, its Transfers fail.
- If you change the URL, the SSH user, the host key, or the file access of an instance, qui stops its Transfers. You decide what happens next.

A temporary failure, for example a lost connection, tries again 1 hour later or after. A permanent failure, for example a conflict or a format that qui does not support, waits for you.

Copied files get the permissions 775 for folders and 664 for files where the target allows it. Thus, qBittorrent can delete them later.

## The Transfers page

To open the page, click **Transfers** in the sidebar. On a phone, tap **More** in the bottom bar, and then tap **Transfers**. The number beside **Transfers** in the sidebar counts the Transfers that run or wait for their turn, and the Shares that run.

The **Transfers** tab has one row for each Transfer and for each run of an Export to Instance rule. A row shows the torrents, the size of the torrent, the source and the target, the way, the progress, the speed, the time left, the state, and who started it. On a phone, a row does not show the way. **Details** shows it. The chips **Active**, **Waiting**, **Finished**, and **Failed** filter the rows. The list opens on the last filter that you picked, in each browser and on each device. The list shows 50 rows on each page. To see the other rows, use **Previous** and **Next** below the list.

The states are **Waiting**, **Copying**, **Checking**, **Finishing**, **Done**, **Failed**, and **Cancelled**.

Each row has these actions:

- **Details** opens a dialog with four tabs: an overview with the reason of a failure, the torrents, the steps, and the log.
- **Retry** starts a failed or cancelled Transfer again.
- **Cancel** stops the Transfer. qui removes the files that it wrote and the torrents that it added on the target, and starts the torrent on the source again. After the removal from the source starts, a cancel does not roll back.
- **Remove** removes the row of a Transfer that ended.

If the log says "Cleanup timed out", check both instances for files or torrents that qui left behind. Check that the source torrent is running if qui paused it.

Before you downgrade qui, wait until **Details** shows a **Finished** time for each Transfer you cancelled. An older version can mark a cancellation as finished without cleaning up the files or restarting the source torrent.

On a phone, the actions of a row are in one menu.

To act on many rows at once, select the box at the start of each row. To select a range of rows, hold Shift when you select the box of the last row. The box in the header selects all the rows of the page. After you select all the rows of the page, **Select all** selects each row of the chip, also the rows on the other pages. When you confirm an action after **Select all**, qui acts on the rows that are in the chip at that time. These can include rows that an automation added after the selection.

A bar at the bottom of the list shows **Retry**, **Cancel**, and **Remove** for the selected rows. An action changes only the rows where it is possible, and qui skips the other rows. For example, **Cancel** skips a Transfer that ended. **Retry** acts only on rows of the page that you select. After **Select all**, the bar does not show **Retry**, because qui plans each Transfer again. qui asks before it cancels or removes rows. The message after the action tells you how many rows changed and how many qui skipped. If qui refused a row, the message gives the reason.

Finished rows stay for 30 days. The row of a permanent failure stays longer, because it stops an automation from a new start of the same Transfer. qui removes that row after 30 days only if a later Transfer of the same torrents exists. To let the automation start the Transfer again, remove the row.

The notification events **Transfer failed** and **Transfer finished** tell you about the result. See [Notifications](./notifications.md).

## Helper torrents

A helper torrent is a torrent that qui adds for a Transfer or a [Share](./shares.md). The Transfer torrent is a helper torrent. A torrent that only checks files on the target is also a helper torrent.

- A helper torrent is private. It has no passkey, comment, web seed, "created by" line, or source tag.
- The torrent list shows a badge on a helper torrent. qui refuses "delete with files" on it. Only the Transfer or the Share that added it can delete, move, rename, recategorize, or change the Auto TMM or file priority of it.
- qBittorrent's share limits do not apply to a helper torrent.
- Automations, cross-seed, Dir Scan, orphan scan, Statistics, notifications, backups, reannounce, and External Programs ignore helper torrents. Orphan scan does not touch the folders of a running Transfer.

qBittorrent's own "Run external program on torrent added" and "Run external program on torrent finished" still run for helper torrents. qui adds each helper torrent of a Transfer with the tag `qui-transfer`, and each Share torrent with the tag `qui-share`. A script can read the tags with `%G` and skip these torrents.
