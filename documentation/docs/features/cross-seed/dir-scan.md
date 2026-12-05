---
sidebar_position: 4
title: Cross-seed from a directory scan
sidebar_label: Directory Scanner
description: Scan folders for content already on disk and cross-seed it to your trackers, without a torrent in qBittorrent.
---

# Directory Scanner

Directory Scanner (Dir Scan) scans folders to find cross-seed opportunities for content already on disk. The folders are on the machine that holds the files of the target instance. Library Scan queries the qBittorrent torrent list. Dir Scan works directly with files on the filesystem.

Configure it in **Cross-Seed > Directories**.

## Requirements

- At least one qBittorrent instance with filesystem access. Enable **Local file access** in Instance Settings, or set up SSH access for a [remote instance](../ssh-access.md).
- With local filesystem access, qui must have direct read access to files on the same host or through shared mounts with the target qBittorrent instance. For a remote instance, see [Remote instances](#remote-instances).
- Configure at least one enabled Torznab indexer in **Settings > Indexers** (from Prowlarr, Jackett, or a native tracker endpoint).
- Optional: Configure Sonarr/Radarr in **Settings > Integrations** for external ID lookups (IMDb, TMDb, TVDb, TVMaze).

## How to Choose Your Scan Path

Dir Scan treats each **immediate child** of your configured path as one "searchee." It does not treat the path itself as a single searchee. It does not recurse into subfolders to create additional searchees.

**Example:** If you configure `/data/media/movies`:

```plaintext
/data/media/movies/
├── Movie.2024.1080p.BluRay/   <- searchee 1
│   ├── movie.mkv
│   └── movie.nfo
├── Another.Movie.2023.2160p/  <- searchee 2
│   └── movie.mkv
└── standalone.mkv             <- searchee 3
```

Each immediate child (folder or file) becomes one searchee. Files within `Movie.2024.1080p.BluRay/` group together as part of that searchee.

### Correct path choices

A directory path must be unique for each target instance. Two instances can use the same path, for example two seedboxes that both keep media at `/home/user/media`. A webhook then needs `instanceId` to pick one. See [Same path on two instances](#same-path-on-two-instances).

When qui runs on Windows, Dir Scan rejects two paths of one local instance that differ only in case, including on case-sensitive volumes and before a directory exists. Windows webhook routing cannot distinguish those spellings. A path on a remote instance keeps its case. On Unix-like hosts, distinct directories on a case-sensitive filesystem remain configurable. If an older configuration contains duplicate entries, remove the extra entry so webhooks can select one scan configuration.

| Content type | Recommended path | Why |
|-------------|------------------|-----|
| Movies | `/data/media/movies` | Each movie folder is one searchee |
| TV Shows | `/data/media/tv` | Each show folder is one searchee |
| Music | `/data/media/music` | Each album folder is one searchee |

### Incorrect path choices

| Path | Problem |
|------|---------|
| `/data/media` containing `movies/` + `tv/` + `music/` | Only 3 searchees total (the category folders themselves) |
| `/data/media/movies/Movie.2024.1080p.BluRay` | Only 1 searchee. Scans that specific movie only |

:::tip
Create one Dir Scan entry per category folder. Do not point at a parent folder that contains multiple category subfolders.
:::

## Docker and Path Mapping

If qui and qBittorrent run in separate containers or use different mount points, you must configure path mapping.

### "Local file access" explained

When you enable **Local file access** on a qBittorrent instance, it instructs qui:

1. qui can read files directly from the filesystem (same paths or mapped paths).
2. qui must use file-based matching (inode checks, size checks) instead of the qBittorrent API alone.

qui requires direct read access to the files, either on the same host or through shared network or volume mounts.

### Remote instances

Dir Scan also works when the target is a remote instance. qui then reads the directory over SSH.

- The **Directory Path** is a path on the remote machine, and it must be absolute.
- You can add a directory path one time for each instance. Two instances can use the same path. See [Same path on two instances](#same-path-on-two-instances).
- Hardlink mode and regular adds work. Reflink mode needs local filesystem access.
- On a remote instance where qui only has SFTP, Dir Scan cannot detect files that already seed. Dir Scan searches each such file one time. Files that an earlier scan marked as already seeding keep that status until you click **Reset Scan Progress**.
- qBittorrent can run in a container where a save path differs from the path that the SSH user sees. Dir Scan then cannot detect the already-seeding files of the torrents in that save path.
- If qui cannot read a folder with commands during a scan, it reads that folder over SFTP, and gets no file identity for the files in it. The log gives the number of files.

A lost connection has these results:

- If the connection drops while qui reads the directory or the torrents of the instance, the run fails before qui searches or removes anything.
- If the connection drops during an add in hardlink mode, qui refuses that add, also with **Fallback to regular mode** on. The next run tries the item again.

Do not change the SSH settings of the instance during a run. A change of the host, port, username, key, or host key fails the scan or refuses each later add. Run the scan again. If you rename a file after such a change and before the next scan, Dir Scan searches that file one more time.

### Recommended: Use the same volume paths

The simplest configuration mounts volumes at the same path in both containers:

```yaml title="docker-compose.yml"
services:
  qui:
    volumes:
      - /mnt/storage:/mnt/storage

  qbittorrent:
    volumes:
      - /mnt/storage:/mnt/storage
```

If both containers see `/data/media/movies`, you do not need path mapping. Leave **qBittorrent Path Prefix** empty.

### Path mapping example (different mount points)

Container mounts:

- qui container mounts: `-v /mnt/storage:/data`
- qBittorrent container mounts: `-v /mnt/storage:/downloads`

qui sees files at `/data/media/movies/Movie.2024/movie.mkv`.
qBittorrent sees the same file at `/downloads/media/movies/Movie.2024/movie.mkv`.

Configure Dir Scan:

- **Directory Path**: `/data/media/movies`
- **qBittorrent Path Prefix**: `/downloads/media/movies`

When qui finds a match, it tells qBittorrent to add the torrent at `/downloads/media/movies/Movie.2024/` instead of `/data/media/movies/Movie.2024/`.

## How It Works

For each configured scan directory, qui:

1. Enumerates immediate children of the directory path.
2. Recursively collects all files within each child (folder or file).
3. Groups files into a "searchee" with parsed release info.
4. Uses configured *arr instances to resolve external IDs when possible.
5. Searches enabled indexers via Torznab.
6. Downloads torrent files and matches their file lists against the files on disk.
7. If it finds a match, adds the torrent to the target qBittorrent instance.

:::note Categories + AutoTMM
Dir Scan adds torrents with an explicit `savepath` to point qBittorrent at the existing files on disk. That forces **AutoTMM off** for Dir Scan injections.

Dir Scan categories come only from **Dir Scan → Default Category** and per-directory **Category override**. Cross-Seed → Categories and tags category modes (affix / indexer / custom) do not apply to Dir Scan.

If you later enable AutoTMM on an injected torrent, qBittorrent can relocate files based on its default save path and category rules.
:::

:::info
Torznab searches run through the shared scheduler at background priority. They queue behind interactive, RSS, and completion cross-seed work.

A full scan is a manual or scheduled scan of the whole directory. Full scans run one at a time. A new full scan shows as `queued` until the full scan before it ends. A webhook scan does not wait for a full scan. See [Webhook scans during a full scan](#webhook-scans-during-a-full-scan).

Dir Scan waits between searches. See [Search pacing](#search-pacing).

Dir Scan also pauses between torrent-file downloads from a native indexer. A native indexer is an indexer that qui reaches at the tracker's own Torznab endpoint. Dir Scan does not pause between downloads from an indexer behind Prowlarr or Jackett. Only Dir Scan pauses between torrent-file downloads. Library Scan does not pause between them.

A Dir Scan download from a native indexer waits while a search to that indexer is open. It goes 60 seconds after the indexer answers that search. If a download fails, each retry also waits 60 seconds, so a download that fails can take about 3 minutes before Dir Scan goes to the next item.
:::

### Search pacing

Dir Scan searches for one item at a time. An item is a movie, a season, an episode, or another folder or file. A TV folder can give one season item and one item for each episode file.

Before Dir Scan searches for an item, it waits until 60 seconds have passed since the search for the previous item ended. Library Scan uses the same minimum interval between two torrents. The wait applies to all indexers, including indexers behind Prowlarr or Jackett. It applies to manual, scheduled, and webhook scans.

- A search counts even when the [search cache](#search-cache) answered it.
- An item that sends no search does not wait. For example, an item that is already seeding, or an item that has no enabled indexer.
- If an indexer returns no result in the size range, Dir Scan can search that indexer again for the same item. A retry search can add the year for a TV item. It can also use an alternate title, or "&" in place of "and". If the folder or file name gives an ID, Dir Scan also searches by title. If no indexer returns a result in the size range for a movie, Dir Scan searches again without the year. A retry search does not wait for the interval between items. A retry search to a native indexer can still wait. It goes 60 seconds after that indexer answered the previous search, unless the search cache answers it.
- The wait continues across runs. A webhook scan that starts 20 seconds after the last search of the previous run waits 40 seconds. A restart of qui resets the time.
- Dir Scan does not wait after the last item of a run.
- If you cancel a scan during the wait, the scan stops at once.
- If an item of a webhook scan and an item of a full scan both wait, the webhook item searches first. The 60-second wait also applies between the two items.

:::warning First scan of a large library
At one item per minute, the first scan of a large library takes hours. A TV library with 3,000 episode files can take more than two days. Webhook scans do not wait for this scan. A webhook scan searches between the items of the full scan. See [Webhook scans during a full scan](#webhook-scans-during-a-full-scan).

To keep scans short:

- Set **Only process items changed within the last (days)**. See [the explanation](#only-process-items-changed-within-the-last-days-explained).
- Set **Max searchees per run**. See [the explanation](#max-searchees-per-run-explained).
- Turn on [Skip individual episodes](#skip-individual-episodes) for TV directories. Dir Scan then sends one search for a season, not one search for each episode.
:::

### Already-seeding detection

Dir Scan maintains a FileID index (inode + device on Unix) to track files present in qBittorrent. It skips:

- Files that are already part of a seeding torrent
- Torrents whose infohash already exists in qBittorrent
- Torrents whose infohash is on the target instance's [cross-seed blocklist](./overview.md#blocklist)

This prevents redundant searches and duplicate additions.

On a remote instance where qui only has SFTP, Dir Scan has no FileID index. See [Remote instances](#remote-instances).

If you remove a torrent from qBittorrent, its files leave the index. For example, an automation rule can remove torrents with missing files. The next scan of the directory treats those files as new searchees and searches indexers for them again. Sometimes qui cannot read the torrents of the instance, the file list of a torrent, or a file of a torrent during a scan. Then the files that an earlier scan marked as already seeding keep that status. This happens when qBittorrent does not answer, when qui has not synced with the instance since it started, or when qui has no permission on a save path. It also happens when a file of a completed torrent is missing, for example because a save path is not mapped into qui's container. A missing file that qBittorrent skips does not count, because qBittorrent may not have written it. When a file of a torrent or the file list of a torrent is the reason, qui logs one of them at the Info level for each scan.

### Recheck Behavior

- **Full matches**: qui adds the torrent with "skip hash check" enabled. Seeding starts immediately unless **Start torrents paused** is enabled.
- **Partial matches** (when enabled): qui adds the torrent without a skipped hash check. qBittorrent verifies existing data and downloads missing files.

## What Gets Scanned

### Included file types

**Video:** `.mkv`, `.mp4`, `.avi`, `.m4v`, `.wmv`, `.mov`, `.ts`, `.m2ts`, `.vob`, `.mpg`, `.mpeg`, `.webm`, `.flv`

**Audio:** `.flac`, `.mp3`, `.wav`, `.aac`, `.ogg`, `.m4a`, `.wma`, `.ape`, `.alac`, `.dsd`, `.dsf`, `.dff`

**Extras:** `.nfo`, `.sfv`, `.srt`, `.sub`, `.idx`, `.ass`, `.ssa`

Extras belong to releases and affect partial-match behavior. If a torrent includes an `.nfo` file that does not exist on disk, the result is a partial match, not a full match.

### Disc layouts

qui treats folders that contain `BDMV/`, `VIDEO_TS/`, or `AUDIO_TS/` structures as disc-based media. It includes all files within these structures, regardless of extension.

### Skipped items

- **Hidden files and folders** (names starting with `.`)
- **Symlinks inside a searchee folder** (skipped to avoid loops and permission issues). qui follows a symlinked media file placed directly in the scan root and scans its target. qui does not enter a symlinked folder in the scan root.
- **Special entries on every platform**, including sockets, FIFOs (named pipes) and devices.
- **Windows junctions**. A junction is not scanned as a media file even when its name ends in a media extension such as `.mkv`.
- **Files with permission errors** (qui continues the scan and skips the file)
- **Non-media files** outside disc layouts

On Windows, recognized cloud-placeholder files and Windows Overlay Filter (WOF) data files remain eligible when their metadata is accessible. Other files with unknown reparse tags remain excluded. [Orphan Scan](../orphan-scan.md#abandoned-directories) explains these Windows terms.

## Settings (Global)

Open **Dir Scan > Scanner settings**:

| Setting | Description |
|---------|-------------|
| Match Mode | `Strict` matches by filename + exact file size. `Flexible` ignores filenames for primary matching, but matched files must still have the same exact file size. |
| Size Tolerance (%) (under **Advanced**) | Allows small differences in total torrent size when qui filters candidates before file matching. |
| Minimum Piece Ratio (%) | Sets the minimum percentage of torrent data that must exist on disk for partial matches. |
| Max searchees per run (under **Advanced**) | Limits how many eligible searchees each run processes. Set `0` for unlimited. Useful for progress across restarts. |
| Only process items changed within the last (days) | Excludes stale work items before search. Uses video/audio mtimes only for manual and scheduled scans. Webhook scans ignore this cutoff. Set `0` to disable. |
| Allow partial matches | Adds torrents even if they have extra or missing files compared to disk. |
| Download missing files | Downloads files missing from disk for partial matches. Hardlink and reflink modes require this setting for season packs and partial releases. Enabled by default. |
| Skip piece boundary safety check | Allows partial matches where missing-file downloads can modify pieces that contain existing content. |
| Start torrents paused | Adds injected torrents in a paused state. |
| Default Category / Tags | Applies categories and tags to all injected torrents. Directory settings add to these values. |

In practice:

- **Strict** works best when filenames on disk match the release layout.
- **Flexible** works best for renamed libraries, but it still requires exact file-size matches for paired files.
- **Size Tolerance** affects only candidate filtering based on **total torrent size**. It does **not** allow per-file size mismatches.
- If a candidate lacks corroborating title or external ID evidence, qui rejects flexible single-file matches. This prevents false positives when an indexer falls back from ID-based search to plain title search.

### "Max searchees per run" explained

This setting limits how many **top-level folders/files** Dir Scan processes in a single run.

- If your directory is a TV root like `/mnt/storage/media/tv`, each **show folder** is one searchee (for example `Show.Name/`, `Another.Show/`).
- If your directory is a movies root like `/mnt/storage/media/movies`, each **movie folder** is one searchee (for example `Movie.Title (2024)/`, `Another.Movie (2023)/`).

If you configure **Max searchees per run = 5**, Dir Scan processes up to **5 show folders** (TV) or **5 movie folders** (movies) per run. It stops and saves per-file progress for the next run. The next run rechecks the directory, skips finalized files, and retries unfinished work. See [Incremental progress and resets](#incremental-progress-and-resets).

The setting counts top-level folders, not episodes. It does **not** cap the total number of indexer searches. A TV folder can send one search for each season and one for each episode, but it counts as one searchee. Each of these searches waits for the [search pacing](#search-pacing) interval.

### "Only process items changed within the last (days)" explained

This setting reduces tracker and API load. It excludes stale content before searches start.

- If you scan movies or music, items stay in scope only when their newest video or audio file falls within the cutoff.
- For TV, qui evaluates work items at the season and episode level. A single fresh episode does not pull an entire older show into scope.
- If all episode files in a season work item fall within the cutoff, qui keeps the season-pack search. Otherwise, qui falls back to fresh episode-level work only. If you enable [Skip individual episodes](#skip-individual-episodes), no episode-level fallback occurs. The season pack stays in scope as long as its newest episode falls within the cutoff.
- qui computes the cutoff as `now - N days` (for example, `7` means "older than 7 days").
- The timestamp is the filesystem **modified time (mtime)** from video and audio files only. It ignores subtitle and extra mtimes, release dates, and qBittorrent add times.
- Webhook scans ignore the cutoff and use the webhook path as the freshness signal.
- `0` disables age filtering.

Example with `7` days:

- If `Movie.2024/` has only an `.srt` updated yesterday while the `.mkv` is old, qui skips the folder.
- If `Show.Name/Season 01/` has one fresh episode and nine old ones, only the fresh episode stays in scope.
- If `Old.Show.S01/` has all episode files older than 7 days, qui skips the folder.

## Directories

Each scan directory has its own configuration:

| Setting | Description |
|---------|-------------|
| Directory Path | The path qui scans (immediate children become searchees). |
| qBittorrent Path Prefix (under **Advanced**) | Path mapping for container configurations. See [Docker and Path Mapping](#docker-and-path-mapping). |
| Target qBittorrent Instance | Where qui adds matched torrents. Must have Local file access enabled, or be a [remote instance](../ssh-access.md). |
| Category override | Overrides the global Default Category for this directory. |
| Additional tags | Added on top of the global Dir Scan tags. |
| Scan Interval (minutes) | How often qui rescans (minimum 60 minutes, default 1440 = 24 hours). |
| Skip individual episodes | The scan does not search single TV episodes. See [Skip individual episodes](#skip-individual-episodes). |
| Enabled | Enable or disable the directory without deleting the configuration. |

### Skip individual episodes

This option is off by default. When enabled, Dir Scan does not search for single TV episodes. It searches for a season pack containing the episodes instead. This setting does not affect movies, music, or other content.

A season pack search requires two or more episodes of the same show and season. Dir Scan groups these episodes across the entire searchee, not per subfolder. If a folder contains episodes from multiple seasons, Dir Scan creates no pack for those seasons. Dir Scan skips any episode that cannot form a season pack.

This option does not affect specials (season 0) or absolute episode numbers.

## Operational Behavior

### Concurrent scans

A directory has at most one full scan, in progress or queued. If the schedule starts a scan while a full scan of the directory runs or waits in the queue, qui does not start a second full scan. A webhook scan can run at the same time as a full scan. See [Webhook scans during a full scan](#webhook-scans-during-a-full-scan).

### Incremental progress and resets

Dir Scan persists per-file progress. It skips unchanged searchees whose files are already in a final state (matched, no match, already seeding, or in qBittorrent).

This is **not** an exact checkpoint resume. If you start a new run after a cancellation or qui restart, Dir Scan:

- Rechecks the directory from the top.
- Skips unchanged finished files.
- Retries unfinished or failed files.

This behavior functions as a **restart with preserved progress** rather than continuing from the exact stoppage point.

### Deleted files leave the file list

When a file disappears from disk, its entry stays in the file list until three scans in a row have run without finding it. Dir Scan then drops the entry.

Only full scans that finish count. A scan that fails partway, and a scan that cannot reach the directory at all, both leave every entry in place. A webhook or manual scan of a single subfolder does not count either, because it only looks at part of the directory and cannot tell you anything about the rest. Dir Scan also skips the cleanup when a scan finds far fewer of its tracked files than previous scans did, so an unmounted or half-mounted network share does not empty the list.

Because the cleanup needs three completed full scans, a deleted file stays listed for roughly three scan intervals. At the default of one scan per day, that is about three days.

### New indexers reopen "no match" files

Each "no match" file records which indexers were enabled when the search ran. If you enable an indexer missing from that record, the next scan searches the file again. You do not need to reset anything. An indexer present in the record does not trigger a retry, because qui already searched it.

Dir Scan marks a file as "no match" only when every queried indexer responds. If any indexers are down or rate-limited, the file remains pending and the next scan retries it.

Files marked "no match" on older qui versions lack a recorded indexer set. They remain skipped until you requeue them.

### Retry Unmatched vs Reset Scan Progress

Both buttons sit on the directory details card, next to the run history.

- **Retry Unmatched** resets only "no match" files to pending. Matched and already-seeding files keep their state. Use this button after you add an indexer to search old "no match" files again.
- **Reset Scan Progress** deletes all tracked file state for the directory. The next scan reprocesses all files, including previous matches. Use this button only for a complete reset.

Neither button starts a scan. Trigger a scan with **Scan now**, or wait for the next scheduled run.

### Search cache

Dir Scan reuses cached indexer results from the [search cache](../search.md#search-cache). A cached result stays for the cache TTL, which is 24 hours at minimum. Dir Scan has no setting that bypasses the cache, so a scan after a reset can still get the same results.

To clear the cached results of one indexer, open **Settings > Indexers**, edit the indexer, and save it. qui deletes the cached searches of an indexer when you save it.

### Scheduled vs manual scans

- **Scheduled scans** run at the configured interval (minimum 60 minutes).
- **Manual scans** start from the UI at any time with the **Scan now** button.

You can cancel both types from the UI while they run.

The UI displays the **last 10 run entries** per directory. qui prunes older run rows automatically.

### Webhook trigger

You can trigger a scan automatically when Sonarr, Radarr, Lidarr, or Readarr imports content. The webhook endpoint natively understands *arr webhook payloads without custom scripts.

```http
POST /api/dir-scan/webhook/scan?apikey=YOUR_API_KEY
```

qui extracts the path from the *arr payload (`series.path`, `movie.folderPath`, `artist.path`, or `author.path`). It matches the path against the Dir Scan **Directory Path** values configured in qui and uses the payload path as the scan root. It does not use qBittorrent path prefixes for this lookup. On success, the response includes `runId`, `directoryId`, `directoryPath`, and `scanRoot`.

Each Dir Scan directory can also define **Allowed Download Clients**. If configured, native *arr webhook scans run only when the payload `downloadClient` matches one of those names. Leave the list empty to accept all clients. Matching is case-insensitive and trims surrounding whitespace. Direct simple-mode `{"path": ...}` callers bypass the download client filter.

#### Configuration in Sonarr / Radarr

1. Go to **Settings → Connect → Add → Webhook**.
2. Set **Name** to a value like `qui Dir Scan`.
3. Under **Notification Triggers**, enable **On File Import**. If you want scans after upgrades, enable **On File Upgrade**. In Sonarr, **On Import Complete** also works.
4. Set **Webhook URL** to:
   ```text
   http://your-qui-host:7476/api/dir-scan/webhook/scan?apikey=YOUR_API_KEY
   ```
5. Set **Method** to `POST`.
6. Leave **Username** and **Password** empty. The API key in the URL handles authentication.
7. Click **Test** or **Save**. qui accepts the built-in **Test** action as a no-op health check and does not start a scan.

The same steps apply to Lidarr and Readarr.

:::tip
The webhook uses query-param API key authentication (`?apikey=...`), matching the cross-seed webhook format. You can also use the `X-API-Key` header instead.

The key needs **Dir Scan: run** and no Instance limit. See [API key permissions](../../api/permissions.md).
:::

#### How path matching works

qui uses longest-prefix matching against the configured Dir Scan **Directory Path** values to choose which directory settings apply. The actual scan root is the path from the webhook payload. For example, you configure directories for `/data/media/movies` and `/data/media/tv`. If Sonarr sends `series.path: "/data/media/tv/Show Name"`, qui matches `/data/media/tv` and scans `/data/media/tv/Show Name`.

In split-mount configurations, the *arr app must send the same library path that qui sees on disk. If Sonarr or Radarr uses a different mount path than qui, the webhook does not find a matching directory.

#### Same path on two instances

Add `instanceId` to the webhook URL to match only the directories of one instance:

```
POST /api/dir-scan/webhook/scan?apikey=YOUR_API_KEY&instanceId=2
```

- It works for the Sonarr, Radarr, Lidarr, and Readarr payloads and for the plain `{"path": ...}` body.
- Without `instanceId`, a webhook returns `409` when its best match is the same directory path on two instances. The message lists the instance IDs.
- A longer directory path still wins. If one instance has `/data/media` and another has `/data/media/tv`, a webhook for `/data/media/tv/Show Name` without `instanceId` scans the second one.
- With `instanceId`, the **Test** button in the *arr app returns `404` when that instance has no enabled Dir Scan directory.
- The instance ID is the number in the address of the instance page, for example `2` in `/instances/2`.

#### Response codes

| Status Code | Meaning |
|-------------|---------|
| `200` | Webhook accepted but skipped by directory filters. Example: `{"skipped": true, "reason": "download client not allowed"}` |
| `202` | Scan accepted. If no webhook scan runs for that directory, qui starts the run immediately. This is also true when a full scan runs. If a webhook scan already runs for that directory, qui keeps one queued follow-up run and merges the paths of later webhooks into it. Example: `{"runId": 42, "directoryId": 3, "directoryPath": "/data/media/tv", "scanRoot": "/data/media/tv/Show Name"}` |
| `204` | Test webhook accepted. No scan started |
| `400` | Invalid JSON payload, no supported path field in the request body, or an `instanceId` that is not a positive number |
| `404` | No enabled directory matches the path in the payload. With `instanceId`, no enabled directory of that instance matches |
| `409` | Request conflicts with directory state, such as multiple matching directories. If the directories belong to different instances, add `instanceId` |
| `500` | Internal server error. qui failed to start the scan because of an internal failure |

If a second webhook arrives while a webhook scan of the same directory runs, qui returns `202` again. It does not reject the request, and the client does not have to try again. qui updates one queued follow-up webhook scan for that directory. If necessary, it changes the queued `scanRoot` to the nearest common parent folder of the two paths. A webhook never merges into a queued full scan.

#### Webhook scans during a full scan

A webhook scan is a scan that an import in Sonarr, Radarr, Lidarr, or Readarr starts. A webhook scan does not wait for a full scan of the same directory or of a different directory. Its first search starts within about 60 seconds. If a webhook item waits, it searches before the next item of the full scan. If no webhook item waits, the full scan continues.

- Each scan in progress has its own status line on the directory card. The status line of a webhook scan starts with "Webhook scan".
- **Scan now** shows when the directory has no full scan in progress or queued. **Cancel scan** shows when a scan is in progress. The card can show the two buttons at the same time.
- **Cancel scan** asks first, then stops all scans of the directory, in progress and queued.
- Before the full scan searches an item, it reads the status of the item again. If the webhook scan already finished the item, the full scan skips it.

Webhook-triggered scans also ignore the global age cutoff. This avoids false skips when Sonarr/Radarr imports files that keep old filesystem mtimes.

#### Allowed download clients

Use **Allowed Download Clients** (under **Advanced** in the directory dialog) on a Dir Scan directory when you want only specific Sonarr/Radarr clients to trigger scans for that path.

- Leave it empty to allow all webhook clients.
- Add exact client names as shown in Sonarr or Radarr, such as `SABnzbd`, `NZBGet`, or `qBittorrent`.
- Matching is case-insensitive and ignores surrounding whitespace.
- If the webhook is otherwise valid but the client is missing or not allowed, qui returns `200` and does not start a scan.
- Direct simple-mode callers with `{"path": ...}` bypass this filter because they provide no *arr download client metadata.

#### Simple mode

You can also call the webhook directly with a plain path. This is useful for scripts and other tools:

```bash
curl -X POST "http://localhost:7476/api/dir-scan/webhook/scan?apikey=YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"path": "/data/media/movies/Movie Name (2024)"}'
```

### Scan phases

Each scan moves through these phases:

1. **Scanning**: qui reads the directory contents and builds the searchee list
2. **Searching**: qui queries indexers for each searchee. qui waits 60 seconds between the searches for two items, so this phase is usually the longest. See [Search pacing](#search-pacing)
3. **Injecting**: qui adds matched torrents to qBittorrent
4. **Final state**: Success, Failed, or Canceled

The UI shows the current phase and progress during active scans.

## Hardlink/Reflink Modes

You configure each instance under **Cross-Seed > After injection > [Hardlink / Reflink Mode](./hardlink-mode.md#how-to-enable)**.

If the target qBittorrent instance has hardlink or reflink mode enabled, Dir Scan uses the same behavior as other cross-seed methods. A remote instance supports hardlink mode only.

- Builds a link tree that matches the incoming torrent's layout.
- Adds the torrent pointing at that tree (`contentLayout=Original`). Full matches use `skip_checking=true`. For partial matches, qBittorrent verifies existing data and downloads missing files into the link tree.

:::note
Partial matches in link tree mode (hardlink or reflink) require **Download missing files** in Dir Scan settings. Without it, qui rejects partial link tree injections.
:::

See:

- [Hardlink Mode](./hardlink-mode.md)
- [Link Directories](./link-directories.md)

### Fallback to regular mode

If link-tree creation fails (such as across filesystems or on permission errors) and the instance enables **Fallback to regular mode**, Dir Scan falls back to regular add behavior. Otherwise, the candidate fails.

Filesystem fallback adds the torrent against the matched source files instead of the link-tree directory. If the torrent file names differ from the on-disk names, qui adds the torrent paused, renames the paths, rechecks it, and resumes it. Partial matches and disc layouts get a recheck after the add and resume when the check completes. The cross-seed **Skip recheck** rule does not apply to Dir Scan.

Dir Scan runs the piece-boundary check once, before it adds a partial match. If you enable **Skip piece boundary safety check**, Dir Scan skips the check for link-tree adds and fallback adds alike.

## Scanning Your *arr Library

Dir Scan can scan Sonarr/Radarr library folders. Use caution with partial matches:

:::warning
If you enable **Allow partial matches**, qBittorrent can download missing files (extras like `.nfo`, subtitles) directly into your *arr-managed library folder. This creates unexpected files next to your media.
:::

For a "read-only" scan of your library:

1. Disable **Allow partial matches** (full matches only).
2. Disable **Fallback to regular mode** on the target instance. Hardlink failures then do not add torrents directly against your library path.

The safer configuration is usually:

- Scan your completed downloads or staging folder instead of the final library.
- Use hardlink or reflink mode, so cross-seeds live under your configured link-tree base directory.

## Troubleshooting

### Recent scan runs

Click **Show runs** on a directory card to open its **Recent scan runs** panel. The panel shows:

- Start time, status, file count, match count, added count, and duration
- An error icon next to the status of a failed run

Expand a run to see each added or failed torrent and its failure reason.

### Common issues

**No results found:**

- Make sure that at least one indexer is enabled and not rate-limited.
- Make sure that the scan path contains valid media files.
- Make sure that the target instance has **Local file access** enabled, or that its [SSH access](../ssh-access.md) is set up and the connection test passes.

**Permissions errors:**

- qui must have read access to the scan path.
- If you run in Docker, check container volume mounts.

**Wrong path mapping:**

- Make sure that **qBittorrent Path Prefix** matches how qBittorrent sees the same files.
- Test with a torrent's save path in the qBittorrent UI.

**Rate limiting (HTTP 429):**

When an indexer answers 429 (Too Many Requests), qui blocks the indexer for the time that the answer gives. The scan continues without that indexer, so it can miss matches from that tracker. The files stay pending, and the next scan searches them again.

- Open **Scheduler Activity** on the Indexers page to see which indexers are blocked and until when.
- The 429 can come from Prowlarr, not from the tracker. Prowlarr sends its own 429 when an indexer reaches its **Query Limit** in Prowlarr, or when Prowlarr disabled the indexer after failures. Open the indexer in Prowlarr and look at its limits and its status.
- Dir Scan has no indexer selection. It searches every enabled indexer that supports the content type. To remove an indexer from Dir Scan, disable it in **Settings > Indexers**. This also removes it from all other searches in qui.
- To send fewer searches, keep scans short. See [Search pacing](#search-pacing).

For cross-seed-wide issues (matching behavior, hardlink failures, recheck problems), see [Troubleshooting](./troubleshooting.md).
