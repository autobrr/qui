---
sidebar_position: 7
title: Cross-seed season packs from episodes
sidebar_label: Season Packs
description: Assemble a season pack torrent from episodes you already seed, from autobrr announces or automatic cross-seed searches.
---

# Season Packs

qui assembles season-pack torrents from individual episodes that you already seed. When autobrr announces a season pack, qui checks your qBittorrent instances for completed, release-compatible episodes. If enough local data exists, qui builds a linked directory tree, adds the torrent, and lets qBittorrent download any missing files.

The webhook flow below is one of two triggers. The second trigger is [Automatic Assembly](#automatic-assembly), which requires no autobrr filter.

## How it works

1. autobrr sees a season pack release.
2. autobrr sends the torrent name to `/api/cross-seed/webhook/check` through your main cross-seed filter (or to `/api/cross-seed/season-pack/check`, optionally with the torrent file, if you use a separate filter). On `/api/cross-seed/webhook/check`, a direct match always wins; qui checks season-pack assembly when no direct match exists and **Enable season pack matching** is on.
3. If autobrr sends the torrent file to `/api/cross-seed/season-pack/check`, qui parses its file list to determine the playable episode files. `/api/cross-seed/webhook/check` takes no torrent file, so there qui queries metadata providers for episode counts.
4. qui scans your qBittorrent instances for completed individual episodes that match the release details of the season pack.
5. qui computes coverage from completed, matching local episodes:
   - If the request includes torrent data, the playable episode files in the pack torrent define the expected pack layout.
   - If Sonarr can resolve the show, qui asks Sonarr for the season total first.
   - If Sonarr cannot resolve the show, qui falls back to metadata providers: TVDB when configured, then TVMaze.
   - If the request includes torrent data, qui never uses a total lower than the playable episode count inside the pack torrent.
6. qui responds with:
   - `200 OK`: ready to apply. Coverage meets the threshold, or neither a provider nor the torrent file gives an episode total, so qui skips the threshold and sets `thresholdSkipped`. On `/api/cross-seed/webhook/check`, a response from season-pack assembly includes a `seasonPack` object (`instanceId`, `matchedEpisodes`, `totalEpisodes`, `coverage`, `thresholdSkipped`, `belowThreshold`). A direct match of the pack name skips assembly: a complete match answers `200` and a match that is still downloading answers `202`, both without a coverage check and without a `seasonPack` object.
   - `404 Not Found`: local coverage is too low, the release is not a season pack, or the feature is disabled. When coverage is too low, `/api/cross-seed/webhook/check` still includes the `seasonPack` object with `belowThreshold` set to `true`. Only a `200` means that qui builds the pack.
7. If qui returns `200 OK`, autobrr sends the torrent file to `/api/cross-seed/apply` (or `/api/cross-seed/season-pack/apply` with a separate filter).
8. qui links the matched episodes, applies your configured season-pack tags, and adds the season pack torrent. qui never links a local episode file if its size or release details differ from the pack file. qui treats that episode as missing and downloads it instead. If these demotions drop coverage below the threshold, the apply fails as `drifted`.
9. If episodes or extras are missing, qui adds the torrent paused, attempts an automatic recheck, and queues automatic resume. After the recheck, qui resumes the torrent when qBittorrent confirms the linked bytes. qBittorrent then downloads the missing files. If the recheck reports far fewer bytes than the linked bytes, some links are invalid, and qui leaves the torrent paused for manual review. In hardlink mode, qui also leaves the torrent paused when a linked file fails its recheck on a piece it does not share with a pending file, because a download into that file would change the local episode. See [Hardlink mode](./hardlink-mode.md#linked-files-that-fail-a-recheck). qui reports best-effort fallbacks by name, including `automatic recheck failed`, `automatic resume is unavailable`, and `automatic resume queue is full`.

## Automatic Assembly

qui also assembles season packs without autobrr webhooks. To turn this on, enable **Assemble season packs automatically** in **Cross-Seed > Season packs**. The switch is off by default and operates independently of the webhook feature.

If the switch is on, qui diverts a season pack into the assembly pipeline when all of these conditions are true:

- RSS automation, an autobrr cross-seed action, or a manual apply sends the season pack to cross-seed
- You seed at least one episode of that season that matches the pack under the matching settings, such as the same resolution and group, and that the webhook source filters allow
- No direct cross-seed match applies

The diverted pack then goes through the same steps as a webhook apply: qui computes coverage, links the matched episodes, and lets qBittorrent download the rest.

Automatic assembly uses the same settings as the webhook flow: the coverage threshold, the matching settings, category routing, tags, and metadata providers. qui records each attempt in the [Activity](#activity) panel.

When an automatic attempt fails, RSS, library search runs, and completion skip that pack for 12 hours, or until you seed more of its episodes, and record no new run. A pack with no playable episode files is skipped for good, while autobrr and a manual apply can still try it.

When **Skip recheck** stops a pack because it needs a recheck, RSS, library search runs, and completion skip that pack for 12 hours, or until you seed more of its episodes or turn **Skip recheck** off. This wait applies only to the instance that stopped the pack, so another instance can still add it.

:::note
Automatic assembly also extends library search runs. If a show has three or more seeded episodes of one season and no seeded pack, the search run queries your Torznab indexers for the season pack and assembles a match through the same pipeline. A run that picks only OPS/RED sites skips this search, because it asks no Torznab indexer. If you want to search for season packs without single-episode searches, enable **Skip individual episodes** in the Library Scan form.
:::

## Coverage model

qui uses a provider-first episode total with the pack torrent as the layout source.

For `/check` without torrent data:

- qui asks Sonarr for the season episode total first
- If Sonarr fails or cannot resolve the show, qui asks TVDB when configured, or TVMaze
- If no provider returns a total, qui skips threshold enforcement and only verifies that matching episodes exist

For `/check` or `/apply` with torrent data:

- The torrent file is the source of truth for the pack layout and playable episode files
- qui still asks Sonarr, then TVDB or TVMaze, for a season total
- If the provider total is lower than the playable episode count in the torrent, qui uses the playable file count instead

The apply endpoint always requires the torrent file and enforces the threshold.

If qui falls back to the pack torrent, it:

- Counts only playable video files (mkv, mp4, avi, and more)
- Ignores subtitles, NFOs, samples, and other extras
- Deduplicates episodes that appear more than once
- Rejects packs with zero usable episode files

Coverage is then: `matchedLocalEpisodes / coverageTotalEpisodes`

For an episode to count toward coverage, it must:

- Be fully downloaded (`100%` progress)
- Pass the same release-compatibility checks used by normal cross-seeding
- Belong to the same episode in the season pack

A plain `WEB` source matches both `WEB-DL` and `WEBRip`. If the check has the torrent data, a `WEB-DL` episode also matches a `WEBRip` pack, and the reverse, when the size of the episode torrent is within 5% of the episode file in the pack. Trackers often give the same web release a different label. At apply, qui compares the exact file sizes.

Mixed variants do **not** count toward coverage. For example, `720p WEB` episodes do not satisfy a `1080p BluRay` season pack.

The default threshold is **75%**. Change it in **Cross-Seed > Season packs** in the qui UI.

## Matching settings

These settings affect only season-pack checks and applies. They do not change normal cross-seed matching in Matching rules.

The defaults match common seasonpackarr expectations.

| Setting | Default | Effect | Example |
| --- | --- | --- | --- |
| Ignore REPACK/PROPER differences | On | Treat REPACK and PROPER episodes as compatible with the season pack. | `Show.S01E01.REPACK` matches `Show.S01E01.PROPER` |
| Simplify HDR matching | Off | Treat HDR10, HDR10+, and HDR+ as HDR for season-pack matching. | `HDR10+` matches `HDR10` |
| Simplify WEB source matching | Off | Treat WEB-DL as WEB for season-pack matching. A WEB-DL episode then also matches a WEBRip pack at any size. | `WEB-DL` matches `WEBRip` |
| Ignore year differences | Off | Allow matches when release dates differ or when one side omits the year. | `Show.2024.S01E01` matches `Show.2025.S01E01` |

:::note
**Ignore REPACK/PROPER differences** still lets a REPACK or PROPER episode count toward a season pack, but when any linked episode differs from the pack on a `REPACK`, `PROPER`, `RERIP`, or version tag, qui adds the pack paused and rechecks it even at 100% coverage. The run message then states that a linked episode has a different REPACK, PROPER, RERIP, or version tag than the season pack. With **Skip recheck** on, qui skips the run with that reason rather than as an incomplete pack, though a manual season-pack assembly is still added and rechecked.
:::

### Alternate titles

If Sonarr resolves the show, qui pulls its series-wide alternate titles and uses them during season-pack matching. This allows a pack and a local episode to match when they use different title forms, such as a romaji pack against English-titled episodes, or an abbreviated title against the full title. Season-scoped alternate titles apply only to their own season, so they cannot bridge one season's episodes onto another season's pack. If the pack title uses an alias that Sonarr maps to a different season than the pack labels (for example, a `Show 2nd Season` pack labeled `S01`), qui skips alias expansion for that pack. Its numbering follows the alias rather than the canonical series. If Sonarr does not recognize the show, qui compares only the literal parsed titles.

### Anime absolute numbering

If both sides use the same absolute numbering, qui matches absolute-numbered anime episodes (for example `Show - 1140`, with no season number) against a season pack. qui keys the local episode to the pack season and uses the absolute episode number to identify it.

If a pack file has no season in its name, qui reads its number as an absolute episode, with one exception. If the pack is season 2 or later and the lowest episode number of these files is 1, the files use season numbering. For example, in a `Show S02` pack, the files `Show - 01` to `Show - 12` are `S02E01` to `S02E12`. In the same pack, the files `Show - 13` to `Show - 24` are absolute episodes 13 to 24.

Some pack names have no season number, but the title ends with a Roman numeral from II to X, such as `Show II [Batch]`. qui reads the numeral as the season of the pack, so `Show II [Batch]` is season 2 of `Show`.

Season-pack matching does not translate between numbering schemes. A pack that uses `SxxExx` numbering does not match local episodes numbered with absolute numbers, and the reverse also holds. Translation needs per-episode data for every file in the pack. Single episodes are different: with Sonarr linked, qui maps one episode between schemes. See [Manual Search](./overview.md#manual-search) in the overview.

A `/check` call without torrent data has no file list to determine the pack's numbering scheme. The check remains optimistic and reports ready against local episodes that use the other scheme. The `/apply` endpoint verifies the real file list of the pack and acts as the authority. A false ready result from the light check costs only one wasted `.torrent` download, and qui injects nothing.

## Apply model

Passing the threshold does **not** require 100% local coverage.

When `/apply` runs, qui:

- Links every matched episode file that it verifies locally
- Leaves unmatched episodes and extras for qBittorrent to download
- Adds the torrent paused if any files are missing
- Attempts an automatic recheck so qBittorrent discovers the linked bytes
- Queues automatic resume after the recheck. After the recheck, qui resumes the torrent when qBittorrent confirms the linked bytes, which allows qBittorrent to download the remaining files or pieces. If the recheck reports far fewer bytes than the linked bytes, some links are invalid, and qui leaves the torrent paused for manual review. In hardlink mode, a linked file that fails its recheck on a piece it does not share with a pending file also leaves the torrent paused. See [Hardlink mode](./hardlink-mode.md#linked-files-that-fail-a-recheck).

If automatic recheck or resume queueing cannot start, qui reports `automatic recheck failed`, `automatic resume is unavailable`, or `automatic resume queue is full`.

If **Skip Recheck** is enabled and the pack is incomplete, qui skips the apply instead of adding a broken torrent.

In hardlink mode, qui can also apply piece-boundary protection to incomplete packs. If pending files share torrent pieces with linked episode files and the **Piece boundary safety check** in **Cross-Seed > Matching rules > Safety & validation** is enabled, qui blocks the apply. This check is off by default. Reflink mode avoids that hardlink corruption risk because qBittorrent writes to cloned files instead of the original seeded files.

## Prerequisites

- The target instance must have **Local file access** enabled, or be a [remote instance](../ssh-access.md)
- You must enable **Hardlink or reflink mode** on the target instance. Season packs always use linked trees. A remote instance supports hardlink mode only; reflink mode needs local access.
- You must configure a writable link-mode base directory for the instance. In the current UI/API, this is the same base directory field used by hardlink/reflink mode.

During eligibility checks, qui skips instances that lack filesystem access or a link mode.

See [Hardlink Mode](./hardlink-mode.md) for setup instructions.

## Setup

### 1. Enable season packs in qui

- Go to **Cross-Seed > Season packs**
- Turn on **Enable season pack matching**
- Set the coverage threshold (default 75%)
- Optionally, add a TVDB API key for better episode count accuracy. qui uses TVMaze as a free fallback without any configuration.
- Optionally, configure **Category routing** for season pack injects. Add rules that map a resolution (and optionally a source) to a qBittorrent category. Then set an **Anything else** fallback category for packs that match no rule. If you run multiple Sonarr instances, point each rule to the category that Sonarr monitors on its qBittorrent download client (for example, route `1080p` to `tv-hd` and `2160p` to `tv-uhd`). Sonarr picks up the assembled pack and imports it. If Sonarr uses hardlinks and the library sits on the same filesystem, the same on-disk bytes back both the library and every seeded episode. If a category does not exist yet, qui creates it on demand. qui leaves existing categories untouched. If no rule matches and you set no fallback, season packs use the global Category Mode configured under **Cross-Seed > Categories and tags > Categories**.

#### Category routing

Each routing rule matches on a resolution and an optional source:

| Field | Values | Effect |
| --- | --- | --- |
| Resolution | `2160p`, `1080p`, `720p`, `576p`, `480p` | Required. The pack resolution that the rule targets. |
| Source | Any, `WEB`, `BluRay`, `Remux`, `HDTV` | Optional. Restricts the rule to a single source. Leave as **Any** to match every source at that resolution. |
| Category | A qBittorrent category | The destination category for matching packs. qui creates the category on demand if it does not exist. |

If multiple rules match a pack, the most specific rule wins. An explicit-source rule takes precedence over an **Any**-source rule at the same resolution. If no rule matches, qui uses the **Anything else** fallback category.

:::tip
qui detects **Remux** from the release tags, not from the source field. A BluRay remux carries the remux tag, so qui routes it under the **Remux** option rather than the **BluRay** option. If you want to separate remuxes from regular BluRay packs, add a dedicated `Remux` rule.
:::

### 2. Create an API key

If you do not already have an API key for autobrr:

- Go to **Settings > API keys**
- Click **Create API Key**
- Under **Customize access**, tick **Run** for **Cross-seed** for check and apply. To read the run list with this key, also tick **Read** for **Cross-seed**.
- Leave **Limit to some instances** off, because the cross-seed routes refuse a key with an Instance limit. See [API key permissions](../../api/permissions.md).
- Copy the generated key

### 3. Configure the autobrr external filter

:::note
A separate season-pack filter is optional. The recommended setup is the single cross-seed filter in [autobrr Integration](./autobrr.md), which handles episodes, movies, and season packs when **Enable season pack matching** is on.

The dedicated `/api/cross-seed/season-pack/check` and `/api/cross-seed/season-pack/apply` endpoints keep working unchanged. Use the steps below only if you still want a separate filter.
:::

#### Retiring a separate season-pack filter

If you already run a separate season-pack filter and want to move to the single cross-seed filter:

1. Turn on **Enable season pack matching** in **Cross-Seed > Season packs** if it is not already on (it is already on if your season-pack filter works).
2. Check your main qui cross-seed filter in autobrr: make sure it does not exclude season packs (remove any **Seasons** or **Episodes** restriction that drops packs), and confirm its `/apply` payload includes `"torrentName": {{ toRawJson .TorrentName }}` (filters set up before qui v1.27.0 omit it).
3. Disable or delete the season-pack filter in autobrr.

While both filters run, a season pack that both send at the same moment is added once.

#### Separate filter setup (optional)

If you still want a separate season-pack filter, set the filter priorities in this order:

1. Your regular [qui cross-seed filter](https://autobrr.com/filters/cross-seed-qui#create-the-filter)
2. The season-pack filter from this guide
3. Your normal TV or Sonarr grab filters

autobrr stops after the first successful matching filter. This order lets a direct whole-pack cross-seed win first. If qui rejects the season-pack check, autobrr can continue to a normal grab filter.

In the **Movies and TV** tab, use the [season-pack matcher](https://autobrr.com/filters/examples#only-season-packs):

| Field    | Value  |
| -------- | ------ |
| Seasons  | `1-99` |
| Episodes | `0`    |

This includes ordinary `S01` through `S99` packs and excludes specials (`S00`), seasonless packs, and individual episodes.

:::tip
**Docker Compose:** Use your qui container hostname instead of `localhost` (often the Compose service name), for example: `http://qui:7476/api/cross-seed/season-pack/check`.
:::

In your new autobrr filter, go to **External** tab > **Add new**:

| Field                     | Value                                                     |
| ------------------------- | --------------------------------------------------------- |
| Type                      | `Webhook`                                                 |
| Name                      | `qui season pack`                                         |
| On Error                  | `Reject`                                                  |
| Endpoint                  | `http://localhost:7476/api/cross-seed/season-pack/check`  |
| HTTP Method               | `POST`                                                    |
| HTTP Request Headers      | `X-API-Key=YOUR_QUI_API_KEY`                              |
| Expected HTTP Status Code | `200`                                                     |

Leave every field under **Retry** blank. The grey `10` and `1` values are placeholders, not active defaults. A blank retry section makes one check request. The endpoint uses `404` as a normal "not eligible" result, so retrying it does not help.

**Data (JSON):**

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "instanceIds": [1],
  "indexer": {{ toRawJson .Indexer }}
}
```

If you want to search all instances, omit `instanceIds`:

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "indexer": {{ toRawJson .Indexer }}
}
```

:::tip
The check endpoint does not require the torrent file. Sending only the release name avoids downloading the `.torrent` for every season pack announce. qui uses Sonarr, TVDB, or TVMaze to determine the episode count for threshold enforcement. If you want to include the torrent file in the check request, add `"torrentData": "{{ .TorrentDataRawBytes | toString | b64enc }}"` to the payload.
:::

**Field descriptions:**

- `torrentName` (required): the release name as announced
- `torrentData` (optional): Base64-encoded torrent file. If you provide this field, qui parses the file to determine the playable pack files. If you omit it, qui uses metadata providers for episode counts.
- `instanceIds` (optional): qBittorrent instance IDs to scan. Omit this field to search all eligible instances.
- `indexer` (optional): autobrr indexer identifier. qui uses this when you enable **Use indexer name as category**.

### 4. Configure the apply action

If `/check` returns `200 OK`, send the torrent to `/api/cross-seed/season-pack/apply`:

**Action setup in autobrr:**

| Field       | Value                                                                            |
| ----------- | -------------------------------------------------------------------------------- |
| Action Type | `Webhook`                                                                        |
| Name        | `qui season pack apply`                                                          |
| Endpoint    | `http://localhost:7476/api/cross-seed/season-pack/apply?apikey=YOUR_QUI_API_KEY` |

**Payload (JSON):**

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "torrentData": "{{ .TorrentDataRawBytes | toString | b64enc }}",
  "instanceIds": [1],
  "indexer": {{ toRawJson .Indexer }}
}
```

**Field descriptions:**

- `torrentName` (required): the release name
- `torrentData` (required): Base64-encoded torrent file
- `instanceIds` (optional): target instances (omit to apply to any matching instance)
- `indexer` (optional): autobrr indexer identifier. qui uses this when you enable **Use indexer name as category**.

## API endpoints

| Method | Path                                  | Description                |
| ------ | ------------------------------------- | -------------------------- |
| POST   | `/api/cross-seed/season-pack/check`   | Check if a pack can be assembled |
| POST   | `/api/cross-seed/season-pack/apply`   | Assemble and add the pack  |
| GET    | `/api/cross-seed/season-pack/runs`    | List recent activity       |

The `/runs` endpoint accepts an optional `limit` query parameter (default 20, max 400). qui keeps the newest 200 applied runs. Runs with another status share a second limit of 200. qui deletes older runs when it records a new run.

`/check` returns `404 Not Found` for expected skips, such as below-threshold coverage, disabled season packs, non-season-pack releases, or missing eligible instances. `/apply` returns `500 Internal Server Error` if qui cannot apply the pack. Reasons include skipped recheck-required packs, layout mismatches, torrent add failures, or operational errors while qui reads qBittorrent state.

## Added torrent behavior

When qui applies a season pack, it:

- Always adds the torrent with an explicit `savepath` that points to the linked tree
- Puts the linked tree in its folder with the same rule as every other add, so two packs with the same name never share a folder. See [Isolation folders](./link-directories.md#isolation-folders).
- Applies the **Cross-seed tags** configured in **Cross-Seed > Season packs**
- Adds incomplete packs in a paused state, attempts an automatic recheck, and queues automatic resume on a best-effort basis. After the recheck, qui resumes the torrent when qBittorrent confirms the linked bytes. If the recheck reports far fewer bytes, or a hardlinked file fails the recheck on a piece it does not share with a pending file, the torrent remains paused for manual review.
- Resolves the category in this order:
  - The category from the matching **Category routing** rule under **Cross-Seed > Season packs**. If multiple rules apply, the most specific rule wins (an explicit-source rule beats an Any-source rule at the same resolution). This configuration integrates with Sonarr so that the pack lands in Sonarr's download-client category and uses hardlink-aware imports.
  - The **Anything else** fallback category, if set.
  - The global cross-seed category rules (custom category if enabled, otherwise category affix mode if enabled, otherwise indexer-name category if enabled, otherwise the category of the matched episode).
- Creates the resolved category on the target instance if the category does not exist.

## Episode torrents after the pack

qui does not remove or change the episode torrents when it adds a season pack. The pack has its own linked tree, so it does not use the paths of the episode torrents. If the tracker removes the episodes after the pack arrives, qBittorrent reports them as unregistered.

To remove these episode torrents automatically, make an [automation](../automations.md) with these conditions and this action:

- Condition: `Unregistered` is `true`. This condition needs qBittorrent 5.1 or newer.
- Condition: `Season pack status` is `packed`. This matches only when a pack of the same release is in the client. See [Season pack status](../automations.md#season-pack-status).
- Action: Remove with files (preserve cross-seeds).

The rule removes an episode once its [Unregistered wait](../automations.md#unregistered-wait) is over, 2 days by default after qui first saw it as unregistered. Set **Unregistered for at least** to 0 to remove it on the first match.

The action deletes only the files of the episode torrent. The pack keeps its data. qui makes the hardlinks or reflinks of the pack before it adds the pack, and a pack that you downloaded has its own copy. With hardlinks or reflinks, the rule frees little or no disk space.

:::warning
Keep the `Season pack status` condition in the rule. It limits the rule to episodes that a pack already covers. Without it, the rule removes every torrent that the tracker reports as unregistered. That happens to all torrents of a tracker during an outage or after a passkey change. The Unregistered wait holds these deletes for 2 days by default. A rule with a wait of 0 or a rule on the raw tracker message removes them on its next run, and a manual delete removes them at once. The delete dialog warns when the selection holds torrents that qui first saw as unregistered less than 2 days ago, but it does not stop the delete.
:::

## Instance selection

If `instanceIds` is omitted or contains multiple instances:

1. qui filters the list to instances with a link mode qui can use: local filesystem access with hardlink or reflink mode, or a remote instance with hardlink mode
2. Inside each instance, qui counts only the episode torrents that pass the webhook source filters (categories and tags)
3. qui selects the instance with the highest coverage
4. qui breaks ties by highest matched episode count, then lowest instance ID

## Activity

Each check request, apply request, and automatic assembly attempt records a season-pack run. `/api/cross-seed/webhook/preview` answers like `/api/cross-seed/webhook/check` but records no run, and needs only **Cross-seed: read**. qui keeps the newest 200 applied runs, and the newest 200 runs with another status. Recent runs appear in **Cross-Seed > Season packs**. The list shows only applied runs by default. To show other runs, turn on the **Ready**, **Skipped**, or **Failed** chip. Each chip shows the number of runs with that status. The panel displays the torrent name, phase (`check` or `apply`), status, reason, message, selected instance, matched episodes, total episodes, coverage, link mode, and timestamp.

You can also query recent runs directly:

```bash
curl -H "X-API-Key: YOUR_QUI_API_KEY" "http://localhost:7476/api/cross-seed/season-pack/runs?limit=20"
```

## Debugging

Start with autobrr:

- A rejected check usually appears as `[external webhook status code] not matching: got 404 want: 200`
- This status means qui processed the season-pack check, but the release was not ready to apply.
- If you use the single cross-seed filter, verify that it does not exclude season packs and that **Enable season pack matching** is on. If you still use the separate season-pack filter, verify that the release matched it.

Then check qui:

- Open **Cross-Seed > Season packs**, turn on all status chips, and find the row for the torrent name.
- Check the phase (`check` or `apply`), status, reason, message, coverage, matched episodes, total episodes, selected instance, and link mode.
- If the row is missing, qui may have answered without a season-pack check. Both endpoints answer `404` without a row when your instances hold no episode of that season. `/api/cross-seed/webhook/check` also writes no row when it finds a direct match, when **Enable season pack matching** is off or the name is not a season pack, while qui builds its list of held titles after a start, an instance reconnect, or new category mapping rules, when none of the requested instances exists or is active (qui logs `Webhook check skipped because no instances were available`), and when no requested instance can link files: it needs filesystem write access, and hardlinks or reflinks with a hardlink base directory. `/api/cross-seed/season-pack/check` reads the full torrent list during that build and writes its row. If none of these applies, autobrr failed to reach qui or used the wrong endpoint or API key. Confirm this with `/api/cross-seed/season-pack/runs?limit=20`.

For deeper logs, set:

```toml
loglevel = 'DEBUG'
```

Look for log messages that contain the torrent name and these phrases:

- `season pack: failed to resolve Sonarr season total`: The Sonarr lookup failed, so qui fell back to metadata providers or skipped threshold enforcement.
- `season pack: metadata provider lookup failed`: The TVDB or TVMaze lookup failed.
- `load cached torrents for instance`: The qBittorrent cache lookup failed, causing the check or apply operation to fail.
- `unsafe piece boundary with pending files`: Hardlink mode blocked an incomplete pack for safety.
- `torrent added paused; recheck queued`: qui added the pack and queued automatic resume.
- `Recheck completed below threshold, torrent left paused for manual review`: The recheck reported fewer bytes than qui linked, indicating bad links.
- `Linked file <name> does not match the torrent, left paused to protect the source`: A hardlinked episode failed its recheck. qui did not resume the torrent, because the download would change that local file. See [Hardlink mode](./hardlink-mode.md#linked-files-that-fail-a-recheck).

qui logs field-level matching details at `DEBUG`, which is the default level. If you upgraded from an older version, open `config.toml`. If `logLevel` holds another value, set it to `DEBUG`. Then look for `[CROSSSEED-MATCH] Release filtered` entries. Each entry names the release field that did not match.
