---
sidebar_position: 6
title: Cross-seed autobrr announces with qui
sidebar_label: autobrr Integration
description: Point autobrr at the qui webhook so every announce is checked for a cross-seed match in real time.
---

# autobrr Integration

qui integrates with autobrr through webhook endpoints. When autobrr announces a new release, qui checks for a cross-seed match in real time.

## How It Works

1. autobrr sees a new release from a tracker
2. autobrr sends the torrent name, reported size, and indexer to `/api/cross-seed/webhook/check`
3. qui looks the announce up in an in-memory list of every title and exact size that your qBittorrent instances hold, without downloading a torrent file
4. qui responds with:
   - `200 OK`: a matching torrent is complete and ready to cross-seed, or (when **Enable season pack matching** is on) qui can assemble a season pack from local episodes
   - `202 Accepted`: a matching torrent exists, but it is not complete yet, or qBittorrent is moving or checking it. Retry later.
   - `404 Not Found`: no matching torrent exists. When nothing matches, qui answers in about a millisecond. By default, a matching torrent in an error state or a missing-files state also counts as no match. To make qui try to recover those torrents instead, set `crossSeedRecoverErroredTorrents = true` in `config.toml` (or `QUI__CROSS_SEED_RECOVER_ERRORED_TORRENTS=true`). See the [configuration reference](../../configuration/reference.md).
5. On `200 OK`, autobrr sends the torrent file and original announcement name to `/api/cross-seed/apply`
6. qui reads the actual size from the torrent file and repeats the match against the current local torrents

:::note
Right after qui starts, an instance reconnects, or you change your category mapping rules, qui rebuilds this in-memory list. That takes a few seconds on a large library. A check during that window answers `404`. RSS automation can still pick up a missed release later, if it watches that indexer and the release is still in the feed at its next run.
:::

## Setup

### 1. Create an API Key in qui

- Go to **Settings → API keys**
- Click **Create API Key**
- Name it (for example "autobrr webhook")
- Under **Template**, pick **autobrr**. It ticks **Run** for **Cross-seed** under **Customize access**. Leave **Limit to some instances** off, because the cross-seed routes refuse a key with an Instance limit. See [API key permissions](../../api/permissions.md).
- Copy the generated key

### 2. Configure autobrr External Filter

:::warning
Create a **new autobrr filter dedicated to qui**.
:::

One filter handles episodes, movies, and season packs. Turn on **Enable season pack matching** in **Cross-Seed > Season packs** to include season packs.

Do not put a title list in front of this filter (no Sonarr or Radarr list, and no **Match releases** title list). qui checks every announce against its in-memory list of titles and exact sizes and answers `404` in about a millisecond with no Sonarr or Radarr call, so let qui be the gate. A title list only approximates what qui holds: a torrent that qui holds but the list does not name never reaches qui, so its cross-seeds are lost.

The endpoint, request body, and `200`/`202`/`404` responses are unchanged, so existing filters keep working without edits.

:::note
The **External** webhook (`/api/cross-seed/webhook/check`) only answers: "is this ready to cross-seed?" It does **not** add a torrent to qBittorrent.

You must also configure the **Action** in [Apply Endpoint](#apply-endpoint).
:::

:::tip
**Docker Compose:** if autobrr and qui are both containers, `localhost` inside autobrr is the autobrr container, not qui.

Use your qui container hostname instead (often the Compose service name), for example: `http://qui:7476/api/cross-seed/webhook/check`.
:::

In your new autobrr filter, go to **External** tab → **Add new**:

| Field                     | Value                                                |
| ------------------------- | ---------------------------------------------------- |
| Type                      | `Webhook`                                            |
| Name                      | `qui`                                                |
| On Error                  | `Reject`                                             |
| Endpoint                  | `http://localhost:7476/api/cross-seed/webhook/check` |
| HTTP Method               | `POST`                                               |
| HTTP Request Headers      | `X-API-Key=YOUR_QUI_API_KEY`                         |
| Expected HTTP Status Code | `200`                                                |

If the autobrr **Test** button shows `404` with `"canCrossSeed":false` in the body, autobrr connected to qui and qui accepted the API key. See [Test the External filter](#test-the-external-filter).

**Data (JSON):**

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "size": {{ .Size }},
  "instanceIds": [1],
  "indexer": {{ toRawJson .Indexer }}
}
```

To search all instances, omit `instanceIds`:

```json
{
  "torrentName": {{ toRawJson .TorrentName }},
  "size": {{ .Size }},
  "indexer": {{ toRawJson .Indexer }}
}
```

**Field descriptions:**

- `torrentName` (required): The release name as announced
- `size` (optional): The size that autobrr already knows, in bytes. A missing value or `0` means that no size is available.
- `instanceIds` (optional): qBittorrent instance IDs to scan. Omit to search all instances.
- `indexer` (optional): The autobrr indexer identifier (for example `hdb`). On `/check`, qui only writes it to the debug log. On `/apply`, qui uses it for the **Use indexer name as category** mode.
- `findIndividualEpisodes` (optional): Override the global episode matching setting

### How the size check works

The `.Size` value comes from the announcement or feed data that autobrr already has. This template does not download the torrent file.

The value can be exact, rounded, or `0`. If a positive value equals the local torrent size, qui considers approved metadata differences.

If the value is rounded or unequal, qui cannot approve that fallback. It only passes the normal strict match within the configured size tolerance.

If the value is `0`, qui uses a narrow name-only preflight. This preflight can approve the action download, but it cannot approve an add.

For music, the preflight also rejects a format that differs from your torrent's name: FLAC against MP3, a different MP3 bitrate such as 320 against V0, or 16-bit against 24-bit FLAC when your torrent's name states the bit depth. If your torrent's name has no artist and no format, a matching album title alone is not enough.

If you enable **Skip recheck**, `/check` rejects title, season, episode, and split release-group fallbacks before autobrr downloads the torrent file.

### 3. Configure Retry Handling

Use autobrr's **Retry** block to handle `202 Accepted` responses:

- **Retry HTTP status code(s):** `202`
- **Maximum retry attempts:** `10`
- **Retry delay in seconds:** `4`

### Connect autobrr through the reverse proxy

Add autobrr's qBittorrent download client through [qui's reverse proxy](../reverse-proxy.md#autobrr) instead of connecting straight to qBittorrent.

A torrent added through qui's proxy shows up in qui within about 2 seconds. qui syncs the instance 200 ms after the add, but at most once every 2 seconds. If another tracker announces the same release after that, qui sees the torrent, returns `202 Accepted` while it finishes, and then matches it. qui sees a torrent added straight to qBittorrent only at its next sync of that instance. A check that finds the data of an instance older than 2 seconds starts a sync, but answers from the data it has. With the web UI closed and no recent check, the next sync can be up to a minute away, so an announce of that release in that time gets `404`.

### Test the External filter

The autobrr **Test** button sends a sample release, `Best.Show.Ever.S18E21.1080p.AMZN.WEB-DL.DDP2.0.H.264-GROUP`. You do not seed this release, so qui finds no match. autobrr then shows a result that starts with `Webhook responded with status 404 (expected 200)`, with this body:

```json
{"canCrossSeed":false,"matches":null,"recommendation":"skip"}
```

This result is correct. qui sent the body, so autobrr connected to qui and qui accepted the API key.

qui sends the same `404` when it has no active qBittorrent instance to scan. qui skips each ID in `instanceIds` that does not exist or that is disabled. Make sure that each ID in `instanceIds` is an active instance in qui, or remove `instanceIds` to scan all instances.

Other problems give a different result:

- `401`, or `403` with the body `Unauthorized`: qui did not get a valid API key. Make sure that the `X-API-Key` header has a key from **Settings → API keys**.
- `403` with another body: the key cannot use this route, and the body names the reason. For `API key needs Cross-seed: run`, add this Permission to the key in **Settings → API keys**. See [API key permissions](../../api/permissions.md).
- `400` with an `error` body: the request is not valid, and the `error` text gives the cause. Make sure that **Data (JSON)** is the same as the template above.
- A connection error or a timeout: autobrr cannot connect to qui. Make sure that the host and port in **Endpoint** are correct. If you use Docker Compose, read the Docker Compose tip above.

To make sure that the full setup works:

1. Make sure that you added the `/api/cross-seed/apply` Action from [Apply Endpoint](#apply-endpoint).
2. Wait for a tracker to announce a release that you already seed.
3. Make sure that the filter accepted the release in autobrr.
4. Make sure that the torrent is in qBittorrent. qui often adds cross-seeds paused.

## Apply Endpoint

When `/check` returns `200 OK`, send the torrent to `/api/cross-seed/apply`:

**Action setup in autobrr:**

| Field                | Value                                                                |
| -------------------- | -------------------------------------------------------------------- |
| Action Type          | `Webhook`                                                            |
| Name                 | `qui cross-seed`                                                     |
| Endpoint             | `http://localhost:7476/api/cross-seed/apply?apikey=YOUR_QUI_API_KEY` |
| Expected HTTP status | `200`                                                                |

The **Expected HTTP status** field needs an autobrr release with [autobrr/autobrr#2494](https://github.com/autobrr/autobrr/pull/2494). Without it, autobrr marks the action as done for every status.

**Payload (JSON):**

```json
{
  "torrentData": "{{ .TorrentDataRawBytes | toString | b64enc }}",
  "torrentName": {{ toRawJson .TorrentName }},
  "instanceIds": [1],
  "indexer": {{ toRawJson .Indexer }}
}
```

:::note
If you set up your filter before qui v1.27.0, your apply payload does not send `torrentName`. Add `"torrentName": {{ toRawJson .TorrentName }}` to the payload so `/apply` counts the same episodes as `/check` for a season pack.
:::

**Field descriptions:**

- `torrentData` (required): Base64-encoded torrent file bytes
- `torrentName` (optional): The original announced name. Include it to use reported-size matching, detect metadata changes, and count the same episodes as `/check` for season packs.
- `instanceIds` (optional): Target instances (omit to apply to any matching instance)
- `indexer` (optional): The autobrr indexer identifier (for example `hdb`). If you enable "Use indexer name as category", qui uses this value as the category. Otherwise qui ignores it.
- `tags` (optional): Override the webhook tags from settings
- `category` (optional): The category for the added torrent. qui uses the first category that applies, in this order:
  1. The **Custom category** mode
  2. The `category` field
  3. The `indexer` field, in **Use indexer name as category** mode
  4. The category of the matched torrent

  A season pack that qui builds from local episodes ignores the `category` field.
- `startPaused` (optional): Set to `false` to add the torrent unpaused. When you omit it, qui adds the torrent paused and resumes it after verification, unless **Auto-resume after injection** is off on the **Webhook** tab.
- `findIndividualEpisodes` (optional): Override the global episode matching setting

The action performs the first torrent-file download in this flow. qui calculates the actual total from the torrent metadata.

qui then repeats the match against the current local sources. The original `torrentName` prevents downloaded metadata from gaining new matching authority.

If a client omits `torrentName`, it keeps the legacy strict apply behavior. These clients cannot use the new reported-size fallback.

When qui adds a torrent, it can set `skip_checking=true`. This option skips only qBittorrent's automatic add-time check.

Title, season, episode, and split release-group fallbacks still require an explicit full piece check. qui keeps these torrents paused, starts the check, and resumes them only at 100%.

Soft differences, such as codec, source, HDR, or edition, keep the normal fast path after all file and layout checks.

On the normal fast path, qui applies the [Max auto-start download](./rules.md#max-auto-start-download) rule.

If only ignorable files are missing, the normal rule includes a 200 MiB exception. Torrents above the permitted limit stay paused for review.

This flow needs no autobrr source change and no extra scrape.

### Troubleshooting: autobrr matches, but qBittorrent shows no new torrent

If autobrr shows that the filter accepted the release, or your autobrr notification fires, but qBittorrent shows no new torrent, use these steps:

1. **Make sure that you added the `/apply` Action**
   - The External webhook (`/check`) does not add torrents.
   - You need an autobrr **Action** (Webhook) that calls `/api/cross-seed/apply` (above).
2. **Fix Docker networking if you use containers**
   - If you use containers, `http://localhost:7476/...` works only when autobrr can reach qui on its own `localhost`.
   - If you use Docker Compose, use the qui service hostname, for example `http://qui:7476/api/cross-seed/apply?apikey=...`.
3. **Check the authentication**
   - `/check`: header `X-API-Key=...`
   - `/apply`: query string `?apikey=...` (as shown in this guide)
4. **Make sure that qui can reach qBittorrent**
   - qui UI: **Settings → Instances**, then **Test connection** on the instance
5. **Check paused torrents**
   - qui often adds cross-seeds **paused**. Look in qBittorrent's paused list and in any cross-seed tag or category you configured.

If the cause is still not clear, see [Cross-Seed Troubleshooting](./troubleshooting.md).

### Troubleshooting: Test shows status 404 (expected 200)

If the autobrr **Test** button shows `status 404 (expected 200)` and the body has `"canCrossSeed":false`, autobrr connected to qui and qui accepted the API key. See [Test the External filter](#test-the-external-filter).

## Webhook Source Filters

By default, qui matches against **all** local torrents on your instances when autobrr calls `/check` and `/apply`. Source filters do not filter the announced release. They choose which of your own local torrents qui matches:

- **Exclude categories:** Skip torrents in specific categories (for example `cross-seed-link`)
- **Exclude tags:** Skip torrents with specific tags (for example `no-cross-seed`)
- **Include categories:** Match only torrents in these categories (leave empty for all)
- **Include tags:** Match only torrents with these tags (leave empty for all)

The same filters also decide which of your local episode torrents count when qui builds a season pack from local episodes. This holds for season packs from autobrr and for season packs that RSS automation finds.

:::warning
Do not exclude the tag or category of your single episodes to stop single-episode cross-seeds. That also stops those episodes from counting toward season packs.
:::

**Cross-seed only season packs**

To skip single-episode announces, configure your autobrr filter dedicated to qui:

1. Open the **Movies and TV** section and set **Episodes** to `0`. autobrr then passes only releases with no episode number: season packs and movies. It drops `S02E05`, `1x05`, anime episodes such as `Show - 81`, and episode ranges such as `S02E01-E03`.
2. Leave **Seasons** empty. Any value there drops every movie, because a movie has no season. autobrr's docs example for "only season packs" also sets **Seasons** to `1-99`. That example is for a TV-only filter, so do not copy it into your qui filter.

Use these filters when:

- You have a legacy cross-seed category that qui must not match again
- qui must never consider certain content types for cross-seeding
- You want to exclude torrents with specific metadata tags

:::note
Exclude filters take precedence over include filters. Tag matching is case-sensitive. If you configure both category and tag include filters, a torrent must pass both checks. It must match at least one allowed category and at least one allowed tag.
:::

If qui cannot read its settings, `/check` and `/apply` fail instead of ignoring these filters. A failed `/check` rejects the release. For a failed `/apply`, qui sends a webhook failure notification, and autobrr shows the action as failed when **Expected HTTP status** is set.

Configure in qui UI: **Cross-Seed > Webhook**

## Season Pack Webhook

Your main cross-seed filter handles episodes, movies, and season packs when **Enable season pack matching** is on in **Cross-Seed > Season packs**.

When autobrr announces a season pack and no direct match exists, `/api/cross-seed/webhook/check` checks your instances for matching local episodes. A direct match always wins. When coverage meets the threshold, `/check` responds with `200 OK` and a `seasonPack` object (`instanceId`, `matchedEpisodes`, `totalEpisodes`, `coverage`, `thresholdSkipped`, `belowThreshold`). `/api/cross-seed/apply` then links the local episodes, adds the pack, and lets qBittorrent fetch the remainder after a recheck. When coverage is below the threshold, `/check` responds with `404` and can still include the `seasonPack` object, with `belowThreshold` set to `true`. Only a `200` means that qui builds the pack. To check a release without recording a season-pack run, use `/api/cross-seed/webhook/preview`, which answers like `/check` and needs only **Cross-seed: read**.

Pack assembly requires an instance with hardlink or reflink mode. The separate `/api/cross-seed/season-pack/check` and `/api/cross-seed/season-pack/apply` endpoints still work unchanged, though a separate autobrr filter is no longer needed.

See [Season Packs](./season-packs.md) for prerequisites, matching settings, and how to retire a separate filter.
