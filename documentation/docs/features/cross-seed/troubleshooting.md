---
sidebar_position: 8
title: Cross-seed troubleshooting
sidebar_label: Troubleshooting
description: Why a cross-seed was not added, why rechecks happen, and how to fix missing files, rate limits, and hardlink failures.
---

# Cross-Seed Troubleshooting

## Why was my cross-seed not added?

### Rate limiting (HTTP 429)

Indexers limit request frequency. If you see an error such as `indexer TorrentLeech query rate-limited until ...`, qui uses the Retry-After value from the response, or 1 minute if the indexer sends none. It skips that indexer until the cooldown ends. qui tracks search (`query`) and download (`grab`) cooldowns separately. The **Scheduler Activity** panel on the Indexers page shows which indexers are in cooldown and when they become ready.

If Prowlarr turned the indexer off after failures, the error reads `indexer ... is Unavailable in Prowlarr until ...`. Fix the indexer in Prowlarr and press **Test** there, and qui uses it again within a minute.

### Release didn't match

qui uses strict matching to ensure that cross-seeds have identical files. Both releases must match on:
- Title, year, and release group
- Resolution (1080p, 2160p)
- Source (WEB-DL, BluRay) and collection (AMZN, NF). qui ignores a `UHD` before the source, so `UHD.WEB-DL` matches `WEB-DL`.
- Codec (x264, x265) and HDR format. A bare `HDR` counts as `HDR10`.
- Audio format and channels
- Language, edition, cut, and version (v2, v3)
- Variants like IMAX, HYBRID, REPACK, PROPER, RERIP

Search has one exception for a HYBRID tag on only one name. If HYBRID is the only difference and the reported sizes are within the size tolerance, search keeps the result. The file comparison after the download then decides. RSS uses this rule too, but only for feed items with the exact size of a local torrent. If the sizes are outside the tolerance, the rejection reason shows the size gap, for example `HYBRID (size differs by 7.20%)`.

The Cross-Seed tab of a torrent and the autobrr webhook keep HYBRID strict. Their exception is an exact size when both names have a group tag. Then the exact-size rule below can match the pair.

If strict release matching rejects an approved metadata difference, some discovery methods use an exact reported byte count.

Interactive Torznab search, Library Scan, and completion search share this rule. RSS uses the title and byte count from the feed before its single download.

An exact reported size is evidence, not byte verification. qui still checks the downloaded torrent metadata, files, layout, and piece boundaries.

If your [autobrr filter](./autobrr.md#2-configure-autobrr-external-filter) sends `size`, remove that field from **External** → **Data (JSON)**. An inaccurate size in an IRC announce can cause qui to reject a valid match.

Without `size`, `/check` skips [**Rescue title mismatches**](./rules.md#matching) even if you enable it. It also cannot use an exact size to match different episode numbers or packs with different season numbers. `/check` uses the announced name and `/apply` checks the actual size from the torrent file.

### Season pack vs episodes

By default, season packs only match other season packs. If you enable **Cross-seed episodes from packs** under Cross-Seed > Matching rules, season packs match individual episode releases. [A tracker is missing from the search](#a-tracker-is-missing-from-the-search) explains how season packs and episodes affect which trackers qui searches.

### A tracker is missing from the search

qui does not search a tracker when you already seed the same release from that tracker. That release can be the torrent that you search for, or another torrent of the same release that holds all files of the torrent that you search for. A single episode that you seed from a tracker does not stop qui from searching that tracker for the season pack. A season pack that you seed from a tracker does not stop qui from searching that tracker for one of its episodes. The search dialog lists the skipped trackers under **Smart Filtering Active**.

### Prowlarr filters remove expected results

qui searches the selected Prowlarr indexer directly. If that indexer has a search filter enabled, such as freeleech only, the filter also applies to cross-seed searches. The tracker can return no results even when matching cross-seed candidates exist.

Prowlarr does not support per-search filter overrides. Add a second entry for the tracker in Prowlarr with the filter disabled, then select that second entry in qui.

## Cross-seed search run statuses

Library scan and completion search rows use **added**, **skipped**, or **failed** as the top-level outcome. In Library Scan, **No site to search** explains why qui skipped each site, and **No match** explains why a search found no usable copy. Select a row to read the full reason.

| Status or message | Outcome | What it usually means | What to check |
| --- | --- | --- | --- |
| `exists` | Skipped | The exact torrent infohash is already in the target qBittorrent instance. | This is normally harmless. If you expected a new tracker result, check the source and target indexers in [Cross-Seed Overview](./overview.md#discovery-methods). |
| `no_match` | Skipped | qui searched but did not find an existing local torrent with the required files. | Review [release matching](#release-didnt-match), source filters, and the discovery method in [Library Scan](./overview.md#library-scan) or [Auto-Search on Completion](./overview.md#auto-search-on-completion). |
| `blocked` | Skipped | The candidate infohash is on the cross-seed blocklist. | If you want qui to try it again, remove it from **Cross-Seed > Blocklist**. See [Blocklist](./overview.md#blocklist). |
| `skipped_recheck` | Skipped | The match requires a recheck, but **Skip recheck** is enabled. | See [When Rechecks Are Required](#when-rechecks-are-required-reuse-mode) and [Matching rules](./rules.md#matching). |
| `skipped_recheck_fix_tag` | Skipped | The match differs on a REPACK, PROPER, RERIP, or version tag and requires a recheck, but **Skip recheck** is enabled. | See [REPACK, PROPER, RERIP, or version differences](#6-repack-proper-rerip-or-version-differences) and [Matching rules](./rules.md#matching). |
| `skipped_unsafe_pieces` | Skipped | The incoming torrent has missing or extra files whose pieces overlap existing content, or a link-mode fallback leaves unsafe unmaterialized pieces. qui skips the match before adding to protect existing data. | See [Cross-seed skipped: "extra files share pieces with content"](#cross-seed-skipped-extra-files-share-pieces-with-content) and [Reflink Mode](./hardlink-mode.md#reflink-mode-alternative). |
| `below_threshold` | Skipped | The matched local files cover less than 95% of the release in hardlink or reflink mode. qui skips the match before it adds the torrent. | See [release matching](#release-didnt-match) and [Hardlink Mode](./hardlink-mode.md). This limit is fixed and is not a setting. |
| `requires_hardlink_reflink` | Skipped | The torrent layout scatters rootless or extra files in regular reuse mode. | Enable [Hardlink Mode](./hardlink-mode.md) or [Reflink Mode](./hardlink-mode.md#reflink-mode-alternative), or download the torrent normally. |
| `size_mismatch` | Failed | A search result already exists by infohash, but the earlier content prefilter rejected it because the torrent file list did not match the source sizes. | Compare the torrent files on the trackers. This protects you from treating different content as a valid cross-seed. See [release matching](#release-didnt-match). |
| `content_mismatch` | Skipped | A search result already exists by infohash, but the earlier content prefilter rejected it for a non-size file-level reason. | Review the row message. See [How do I see why a release was filtered?](#how-do-i-see-why-a-release-was-filtered). |
| `path_conflict` | Skipped | In hardlink or reflink mode, two files of the torrent end on the same path, so qui does not link the torrent. Examples are `Cover.jpg` and `cover.jpg` in one folder, or two old file names that repair to the same name. | Nothing in qui. The row message names the path. See [Hardlink Mode](./hardlink-mode.md). |
| `hardlink_error` | Failed | You enabled hardlink mode, but qui failed to create or use the hardlink tree. | See [Hardlink mode failed](#hardlink-mode-failed) and [Hardlink Mode requirements](./hardlink-mode.md#requirements). |
| `partial_pool_registration_error` | Failed | qBittorrent added the torrent, but qui could not add it to the pool for [pooled partial completion](./hardlink-mode.md#pooled-partial-completion). qui keeps the torrent stopped. | Do not start the torrent in qBittorrent. In hardlink mode, a start skips the resume check of qui, and a failed piece can change the files of the source torrent. Remove the torrent, then read the qui log for the pool error. |
| `reflink_error` | Failed | You enabled reflink mode, but qui failed to create or use the reflink tree. | See [Reflink mode failed](#reflink-mode-failed) and [Reflink Requirements](./hardlink-mode.md#reflink-requirements). |
| `no_save_path` | Failed | qui did not find a valid target save path for the cross-seed. The matched torrent has no usable SavePath and the category does not provide an explicit SavePath. | Check the matched torrent's save path and category save path in qBittorrent, then review [category behavior](./rules.md#category-behavior-details). |
| `error`, `alignment_failed`, or `pause_failed` | Failed | qBittorrent rejected the add (`error`), a required file or folder rename failed or qui could not confirm it in qBittorrent (`alignment_failed`), or qui failed to pause a misaligned torrent after an alignment failure (`pause_failed`). | Check the instance connection, qBittorrent logs, and save path/category behavior in [Categories and tags](./rules.md#category-behavior-details). |
| `skipped` | Skipped | RSS found a season pack that waits out its [Season pack cooldown](./season-packs.md). | Nothing. RSS tries the pack again after the cooldown. |
| `dry-run` | Skipped | A dry run of RSS found a match. A real run would add it. | Turn off **Dry run** and run RSS again to add it. |
| `no_result` | Skipped | RSS found a match, but no target instance could take the release. | Check the target instances of RSS and the row message. |
| `lookup_failed`, `download_failed`, or `request_failed` | Failed | RSS could not search for local matches (`lookup_failed`), download the torrent from the indexer (`download_failed`), or send the add (`request_failed`). | Read the row message, then check the indexer and the qui log. |
| `canceled` | Failed | The RSS run stopped before it finished this release. | Run RSS again. |

Failed search or completion runs can trigger notification events. See [Notifications](../notifications.md#event-types) for the event keys.

:::tip
`size_mismatch` comes from the file sizes in torrent metadata. qui found a size difference between the source and candidate file lists. A different encode or layout can produce this status. The check does not compare piece hashes.

Compare both torrents' metadata and file lists before reporting bad data to a tracker. The `debug` log entry `[CROSSSEED-ASYNC] Starting async torrent analysis` includes the source torrent hash.
:::

:::tip
Use [piece boundary protection](./rules.md#matching) to protect content against bad hash torrents.
:::

## Why did my season-pack check return 404?

The season-pack check webhook returns `404 Not Found` whenever the pack is not ready to apply. In autobrr, this status appears as `[external webhook status code] not matching: got 404 want: 200`.

Common reasons:

- **Coverage is below your threshold**: qui did not find enough matching episodes
- **Episodes are still downloading**: only fully completed episode torrents count toward coverage
- **Release details do not match**: the episodes must match the pack's title, season, and normal release details such as source, resolution, and release group
- **No eligible instance was scanned**: an eligible instance has a link base directory, and either local filesystem access with hardlink or reflink mode, or [SSH access](../ssh-access.md) with hardlink mode
- **Webhook source filters excluded your episodes**: include/exclude category or tag filters removed them from the scan
- **The release is not a season pack** or **season-pack matching is disabled**

If the pack matches except for REPACK, HDR, WEB, or year differences, check **Cross-Seed > Season packs > Matching settings**.

Open **Cross-Seed > Season packs** to review recent season-pack activity. The page displays the check/apply phase, status, reason, message, coverage, matched episodes, total episodes, selected instance, and link mode. The list shows only applied runs by default. To show other runs, turn on the **Ready**, **Skipped**, or **Failed** chip. You can also query `/api/cross-seed/season-pack/runs?limit=20` directly.

See [Season Packs](./season-packs.md) for the full flow, setup requirements, and season-pack-specific debugging steps.

## How do I see why a release was filtered?

For a manual search, open the **Search breakdown** section in the search dialog. If qui searched Torznab indexers, this breakdown appears under the results. A Gazelle-only search does not show it. It shows:

- One row for each indexer with its outcome: searched, incomplete, error, or excluded
- The count for each rejection reason
- The first rejected candidates for each reason, with the indexer, title, and size

Use **Copy report** to copy a plain-text summary for a bug report. The report contains the source torrent name and the rejected candidate titles.

The sections below cover the same decisions in the logs. If you run automatic tasks or need fully parsed release fields, use the logs.

qui logs rejection reasons at `DEBUG`, which is the default level:

```toml
logLevel = 'DEBUG'
```

If you upgraded from an older version, open `config.toml`. If `logLevel` holds another value, set it to `DEBUG`.

For **season-pack** checks, look for `[CROSSSEED-MATCH] Release filtered` entries. Each entry carries the `pack`, `season`, and `candidate` that qui compared. Each entry also has a `reason` field for the mismatch (for example `group mismatch`, `resolution mismatch`, `hdr mismatch`, `source mismatch`, or `episode numbering mismatch`).

qui does not log a candidate that it rejects because it is another show, or because the pack does not contain its episode. These torrents are most of a library.

For regular cross-seed search, look for `[CROSSSEED-SEARCH] Candidate rejected` entries. Each entry names the indexer, the rejected candidate, the two sizes, and the reason. The entry `[CROSSSEED-SEARCH] Release filtering rejection summary` reports the count for each reason and the parsed fields of the source release.

For the **autobrr webhook check**, look for `Webhook check: rejected near miss` entries. A near miss is a rejected torrent that has the same release group as the announce. For a fansub release, such as `[SubsPlease] Show - 01`, the tag in brackets counts as the group. Each entry names the announced release (`incomingName`), the torrent in qBittorrent (`existingName`), and the reason (`rejectReason`). When a webhook source filter skips a torrent of the same group, qui writes `Webhook check: source filter skipped near miss` instead, with the `category` and `tags` of the torrent. qui writes the first 5 near misses of each check, at `DEBUG` and at `TRACE`. The `Webhook check completed` entry gives the number of all near misses in `nearMisses`. qui does not log the rejected torrents of other groups, because most torrents in a library have no relation to the announce.

For content-prefilter decisions, `DEBUG` is enough. Look for messages such as:

- `crossseed: rejected existing content prefilter candidate after file-level matching`
- `[CROSSSEED-SEARCH] Late content filter exclusion`
- `[CROSSSEED-APPLY] Failed cached search selection already present after content prefilter rejection`
- `[CROSSSEED-SEARCH-AUTO] Existing search result failed due to prior content prefilter rejection`

For season-pack checks, `DEBUG` is often enough. Look for the torrent name and messages such as:

- `season pack: failed to resolve Sonarr season total`
- `season pack: metadata provider lookup failed`
- `load cached torrents for instance`
- `unsafe piece boundary with pending files`
- `torrent added paused; recheck queued`
- `Recheck completed below threshold, torrent left paused for manual review`
- `Linked file <name> does not match the torrent, left paused to protect the source`

## When Rechecks Are Required (Reuse Mode)

In reuse mode (the default), qui adds most cross-seeds with hash verification skipped (`skip_checking=true`) and resumes them immediately. Some scenarios require a recheck:

### 1. Name or folder alignment needed

If the cross-seed torrent has a different display name or root folder, qui renames them to match. qBittorrent must run a recheck to verify the files at the new paths. If **Skip recheck** is on, qui adds a [byte-complete match](./rules.md#skip-cross-seeds-with-extra-files) without a recheck.

### 2. Extra files in source torrent

If the source torrent contains files that do not exist on disk (NFO, SRT, or samples that match no allowed extra-file pattern), a recheck determines the actual progress.

### 3. Hardlink/reflink filesystem fallback

If the source files and the link-tree base reside on different filesystems, or if the filesystem does not support the requested link type, link-tree creation fails. If you enable **Fallback to regular mode on error**, qui falls back to regular mode and adds the torrent against the matched source files instead of the link-tree directory.

qui treats these fallback torrents like disc-based content: it adds them paused, rechecks them, and auto-resumes only after qBittorrent reports 100% complete. If you enable **Skip recheck**, qui adds only [byte-complete matches](./rules.md#skip-cross-seeds-with-extra-files) after a fallback, and it adds them without a recheck. qui skips every other match that falls back. Keep **Fallback to regular mode** on to keep those byte-complete adds.

If matches are partial-in-pack, size-based, renamed, or otherwise non-perfect, qui also runs piece-boundary protection before the fallback add. qui always enforces this check for link-mode fallback, even if the **Piece boundary safety check** switch in Matching rules is off. If the check fails, qui skips the torrent before adding it to qBittorrent.

### 4. Exact-size identity fallback

Sometimes two names describe the same bytes differently. One name uses a different codec, source, season, or episode number.

A fansub name also splits its release-group identity across two parsed fields. Exact positive reported sizes let qui consider these approved differences.

Title, season, episode, and split release-group differences require verification. qui adds these torrents paused and resumes them only after a 100% recheck.

Soft differences, such as codec, source, HDR, edition, or a year that only one name has, keep the normal fast path after all safety checks.

If you enable **Skip recheck**, qui skips only decisions that require verification. RSS and autobrr reject these decisions before their planned download.

### 5. Size-only RED/OPS music album matches

When qui matches an album from RED or OPS by size alone (exact total size, or audio tracks with nothing to download), it adds the torrent paused without skipping the hash check and resumes it only after a recheck reaches 100%, in both regular and Link modes. **Skip recheck** does not skip these album checks. Albums matched by infohash still skip the hash check and start right away, and matches with files still to download still obey **Skip recheck**.

### 6. REPACK, PROPER, RERIP, or version differences

When a local torrent or file and the torrent qui would add differ on `REPACK` (including `REREPACK` and `REPACK2` through `REPACK10`), `PROPER`, `RERIP`, or a version tag (`v2`, `v3`, and higher; `v1` counts as no tag), qui does not skip the hash check, even when every file has the same size. Same-size files can still hold different bytes, for example after an MKV header edit, so qui adds the torrent paused in regular, hardlink, and reflink modes across normal cross-seeds, season packs, and Dir Scan. qui resumes it only after the recheck runs and passes. Normal cross-seeds and full Dir Scan matches must reach 100%. Season packs resume at their usual threshold. Dir Scan trees with files still to download resume after the recheck, however much is left to download. Both resume only when no linked file fails a piece that it does not share with a pending file, in hardlink and reflink mode alike (see [Linked files that fail a recheck](./hardlink-mode.md#linked-files-that-fail-a-recheck)). If the check fails, the torrent stays paused for manual review, and existing files are not changed. With **Skip recheck** on, normal cross-seeds and season packs skip these matches instead of adding them unchecked (`skipped_recheck_fix_tag`), except for manual season-pack assemblies and size-only RED/OPS album matches, which always recheck. Dir Scan does not use **Skip recheck**, so it always rechecks these matches.

### Auto-resume behavior

- If missing data is at or below **Max auto-start download** (default: 50 MiB), qui auto-resumes after the recheck
- If only ignorable files are missing (samples, `.nfo`, subtitles), qui auto-resumes up to 200 MiB
- Torrents that miss more data stay paused for manual investigation
- Filesystem fallback, disc-layout, title-rescue, exact-size identity matches, REPACK/PROPER/RERIP/version matches (except season packs and Dir Scan trees with files to download, described in [section 6](#6-repack-proper-rerip-or-version-differences)), and size-only RED/OPS music album matches with nothing to download require 100% completion before auto-resume. With **Skip recheck** and **Auto-resume after injection** on, a byte-complete filesystem fallback resumes without a recheck; size-only RED/OPS album matches still recheck to 100%
- Configure this limit with **Max auto-start download** in Cross-Seed > After injection
- In hardlink mode, a linked file that fails its recheck on a piece it does not share with a pending file blocks the auto-resume regardless of the limit. See [Linked files that fail a recheck](./hardlink-mode.md#linked-files-that-fail-a-recheck).

## Hardlink mode failed

Common causes:
- **Filesystem mismatch**: the hardlink base directory resides on a different filesystem or volume than the download paths. Hardlinks cannot cross filesystems.
- **Missing filesystem access**: the target instance has no "Local file access" in Instance Settings and no [SSH access](../ssh-access.md). For a remote instance, do not turn on "Local file access". Set up SSH access.
- **No hardlinks on the SSH server**: the server of a remote instance cannot create hardlinks. The SSH tab of the instance shows "No hardlinks" in its list of limits.
- **Permissions**: qui cannot read the instance content paths or write to the hardlink base directory.
- **Invalid base directory**: the hardlink base directory path does not exist and qui failed to create it.

## Directory permissions and umask

qui creates directories in your hardlink/reflink base (and cross-seed and dir-scan link trees) with mode `0777` and lets the process **umask** decide the final permissions. This follows the standard Unix pattern. It never makes anything world-writable by default. It only lets your umask control the group and other bits:

- umask `022` produces `0755` directories (`rwxr-xr-x`), the traditional default.
- umask `002` produces `0775` directories (`rwxrwxr-x`), which preserves group-write.

If qBittorrent and qui run as **different users that share a group** (a common hardlink/reflink setup), or if a tool like `fclones` deduplicates across the tree, those processes need group-write permissions on directories that qui creates. Set the umask to match, such as `UMASK=002`.

qui honors the `UMASK` environment variable (octal, for example `002`) and applies it at startup. It works on the official Docker image and on hotio or LinuxServer base images:

```bash
docker run -e UMASK=002 ... ghcr.io/autobrr/qui
```

:::note
If `UMASK` is unset, qui leaves the inherited umask unchanged. The official Docker image runs as root with default umask `022`. Without `UMASK`, it produces `0755` directories, the same as previous releases. `UMASK` is a no-op on Windows, where directory permissions follow inherited ACLs.
:::

The umask applies only to directories that qui creates moving forward. Existing directories keep their current permissions. If old permissions block access after you set `UMASK`, apply a one-time `chmod` to the existing tree, such as `chmod -R g+w /path/to/base`.

## Hardlink/reflink cross-seed shows "missing files"

If hardlink or reflink mode creates every file that the incoming torrent needs, qui usually adds the torrent with hash checking skipped and starts it immediately. Title rescue and exact-size season, episode, or release-group matches are exceptions. qui adds those torrents paused and requires a full recheck, because their names do not prove identical releases.

If qBittorrent still marks the torrent as `missing files`, the new torrent file most likely does not fully match the existing source and candidate files, even though qui matched them by name and size. Review the matching torrent group on the trackers before you resume or recheck the torrent, because one copy has corrupted hashes.
- **Hardlink mode**: If you resume the torrent, qBittorrent overwrites the data and corrupts other torrents that share those piece hashes.
- **Reflink mode**: If you resume the torrent, copy-on-write protects other torrents from data corruption.

:::tip
Report torrents with bad hashes at their relevant sites.
:::

:::warning
If you ignore the bad hashes in hardlink mode and resume, the torrents in the matching group repeat full rechecks and download bad pieces. This happens every time a peer requests the mismatched hashes and forces qBittorrent to validate.
:::

## "Files not found" after cross-seed (default mode)

In default mode, this error usually means the save path does not match the file location on disk:
- Ensure the cross-seed save path matches where the files exist
- Check the matched torrent save path in qBittorrent
- Ensure the matched torrent reached 100% download progress

## Reflink mode failed

Common causes:
- **Filesystem does not support reflinks**: the filesystem at the base directory does not support copy-on-write clones. On Linux, use BTRFS or XFS (with reflink enabled). On macOS, use APFS.
- **Pooled/virtual mount**: the base directory resides on a pooled or virtual filesystem (such as `mergerfs`, other FUSE mounts, or `overlayfs`) that does not implement reflink cloning. Use a direct disk mount for both your seeded data and the reflink base directory.
- **Filesystem mismatch**: the base directory resides on a different filesystem than the download paths.
- **Missing local filesystem access**: the target instance does not have "Local file access" enabled.
- **Skip recheck enabled**: if reflink mode requires a recheck (extra files), qui skips the cross-seed.

## Cross-seed skipped: "extra files share pieces with content"

In regular reuse mode, this occurs if the **Piece boundary safety check** switch in Cross-Seed > Matching rules > Safety & validation is on (it is off by default). Link-mode fallback is stricter: for partial or otherwise non-perfect matches, qui always runs the check before adding the torrent to qBittorrent.

The incoming torrent contains files absent from your matched torrent, and those files share torrent pieces with your existing content. Downloading them can overwrite parts of your existing files.

**Solutions:**
- **Use reflink mode** (recommended): enable reflink mode for the instance. It clones the files, so qBittorrent modifies the clone without affecting the originals.
- **Disable the safety check**: turn off the **Piece boundary safety check** switch in Cross-Seed > Matching rules > Safety & validation (the default). If the content differs, the match proceeds, but it **can corrupt your existing seeded files**.
- If reflinks are unavailable and you want to avoid risk, download the torrent normally.

## Cross-seed stuck at low percentage after recheck

- Check if the source torrent contains extra files (NFO, samples) that do not exist on disk
- Check the "Max auto-start download" setting in Cross-Seed > After injection
- Torrents that miss more data than the limit stay paused for manual review

## Linked file does not match the torrent

The season pack history or the log shows `Linked file <name> does not match the torrent, left paused to protect the source`. A hardlinked file failed its recheck, and the missing pieces are not on a boundary with a pending file. The local file differs from the file in the torrent, even though the name and size matched.

Do not resume the torrent. A resume downloads into the linked file, and the torrent that seeds the source file then carries wrong data. Remove the torrent and its link tree, then download the torrent normally. See [Linked files that fail a recheck](./hardlink-mode.md#linked-files-that-fail-a-recheck).

## Blu-ray or DVD cross-seed left paused

qui always adds torrents that contain disc-based media (Blu-ray `BDMV` or DVD `VIDEO_TS` folder structures) in a paused state.

**Why?** Disc layout torrents are sensitive to file alignment. Even minor path differences can cause qBittorrent to redownload large video segments and can corrupt your seeded content. Pausing these torrents lets you verify that the recheck reached 100% before you resume.

**What to do:**
1. If you enable **Skip recheck** in Cross-Seed > Matching rules, qui skips disc-layout matches.
2. Otherwise, qui triggers a recheck automatically and auto-resumes only after the recheck reaches **100%**.
3. If auto-resume is disabled, resume the torrent manually after the recheck reaches 100%.

The result message states when this policy applies, for example: `"disc layout detected (BDMV), full recheck required"`

## Webhook returns HTTP 400 "invalid character" error

This error indicates that the torrent name contains special characters (such as double quotes `"`) that break JSON encoding. The error looks like:

```json
{"level":"error","error":"invalid character 'V' after object key:value pair","time":"...","message":"Failed to decode webhook check request"}
```

**Solution:** In your autobrr webhook configuration, use `toRawJson` instead of quoting the template variable directly:

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "instanceIds": [1]
}
```

**Not:**
```json
{
  "torrentName": "{{ .TorrentName }}",
  "instanceIds": [1]
}
```

The `toRawJson` function (from Sprig) escapes special characters and outputs a valid JSON string, including quotes.

## Cross-seed in wrong category

- Check your cross-seed configuration in qui
- Ensure the matched torrent has the expected category
- For Dir Scan injections, Cross-Seed > Categories and tags category modes do not apply. Dir Scan uses its own Default Category / Category override. If you leave it blank, the torrent receives no category.

## autoTMM unexpectedly enabled/disabled

- In reuse/affix mode (regular mode), autoTMM mirrors the setting of the matched torrent. This behavior is intentional.
- In affix mode, qui inherits autoTMM only when the cross-seed category and the matched torrent share a save path. Otherwise qui turns autoTMM off and sets an explicit `savepath`.
- In indexer name or custom category mode, qui always disables autoTMM.
- In hardlink/reflink mode, qui always disables autoTMM (explicit `savepath`).
- Dir Scan injections always disable autoTMM (explicit `savepath`).
- Check the autoTMM status of the original torrent in qBittorrent.
