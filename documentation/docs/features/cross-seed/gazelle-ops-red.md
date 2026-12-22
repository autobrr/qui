---
sidebar_position: 9
title: Cross-seed between OPS and RED
sidebar_label: OPS/RED (Gazelle)
description: Cross-seed music between Orpheus and Redacted with their Gazelle JSON APIs, with or without Torznab.
---

# OPS/RED (Gazelle)

qui cross-seeds between Orpheus (OPS) and Redacted (RED) using the trackers' Gazelle JSON APIs. For the general flow, start with the [cross-seed overview](./overview.md).

:::tip TL;DR
- For the best OPS/RED cross-seed coverage, enable Gazelle and set **both** API keys.
- If you set **only one** key, Gazelle matching still works, but coverage is **partial**:
  - OPS-sourced torrents need the **RED** key because qui queries the opposite site
  - RED-sourced torrents need the **OPS** key because qui queries the opposite site
- Library Scan (Seeded Torrent Search) asks only OPS/RED when you pick only OPS/RED sites in its **Indexers** field. Such a run has no interval: the Request slot of each site sets its pace.
- **Search Cross-Seeds** in the torrent list also works without Torznab indexers. It then asks only the Gazelle sites that have a key.
:::

## What it does

If you enable Gazelle matching:

- If a torrent comes from OPS or RED, qui queries **only the opposite site** (RED -> OPS, OPS -> RED).
- If a torrent comes from another source, qui checks it against the Gazelle sites you configured.
- qui asks the Torznab indexers and the Gazelle sites of the site pick at the same time. When you pick no site, a search asks every site. A pick of Torznab indexers alone asks no Gazelle site, and a pick of OPS/RED sites alone asks no Torznab indexer.
- qui removes the Torznab indexer of each OPS/RED site that has an API key from per-torrent searches (manual, completion, library scan). qui asks that site through its API instead, and a pick of that Torznab indexer counts as a pick of the site. If you set only the RED key, qui keeps the OPS Torznab indexer, and the other way around.
- qui asks the two Gazelle sites at the same time. In each search, qui waits 45 seconds at most for them. When a site does not answer in that time, qui returns the other results, and the site shows "failed: the site didn't answer and may be down". When the 45 seconds end before the search gets its turn at the site, the site shows "failed: timed out". A Library Scan adds one failed row for that site and asks it again at the next run.
- If qui cannot load the Torznab indexers, it still asks the picked OPS/RED sites that have a key. The search dialog then shows a note that Torznab failed. The Library Scan run history shows the error, and a completion search writes a warning to the log.
- If Torznab is unavailable, qui still returns a successful empty result for a torrent that Gazelle handled. If a local prefilter proves the target tracker content is already present, qui sends no remote Gazelle request.

Gazelle support gives qui music-specific handling for OPS/RED. The tracker-native APIs search by Gazelle release metadata and source-specific infohashes. Direct Gazelle API use lets Gazelle-only scans run without a Torznab backend. qui paces API requests and tracks key coverage separately from Torznab indexer rules.

### Content gate for non-OPS/RED torrents

Before qui spends an API call on a non-OPS/RED torrent, it reads the torrent's file extensions. If most of the torrent's bytes are not audio, e-book, or comic files, qui skips the Gazelle query for that torrent. If a torrent is already on OPS or RED, it skips this gate because the source tracker proves that the content fits.

In a Library Scan, qui searches one copy of each group of duplicate copies. If any copy of the group is from OPS or RED, qui skips the gate for the group. qui asks only the Gazelle sites where no copy of the group seeds.

## What each search shows

Each search for one torrent reports one RED/OPS lookup for each site that has an API key: a match, no match, not asked with the reason, or failed with the reason. A site with no API key gets no lookup, and neither site gets one when Gazelle matching is off. qui then shows nothing about that site.

### Search dialog

The **Indexers** section of the **Search Cross-Seeds** dialog names the indexers that the next search asks. A RED or OPS site that has an API key shows as **Redacted (API)** or **Orpheus (API)**. When a site has an API key, the dialog does not show the Torznab indexer of that site, because qui asks the site through its API.

To leave an indexer out of one search, select **Change** and clear its check box. If you select only Torznab indexers, the search asks no Gazelle site. If you select only Gazelle sites, the search asks no Torznab indexer.

The indexer pickers of the **Completion** and **Library** tabs list the sites the same way, and a pick there follows the same rules.

Below the check boxes, the dialog lists each site that the search does not ask, with the reason:

| Text | Meaning |
| --- | --- |
| not asked: the torrent comes from Redacted | The torrent comes from that site. qui asks only the other site. |
| not asked: you already seed it there | A copy of the release already seeds on that site, or the instance already holds its content. |

A site that is not asked because most of the bytes of the torrent are not audio, e-book, or comic files is in the line of indexers that do not support the content type.

If the site rejected the API key on the last search, its entry shows "will ask: the site rejected the API key last time". When Gazelle matching is on and no site has an API key, the dialog shows "RED/OPS is on, but no API key is set" with a link to the settings. The dialog also shows both when the list of check boxes is closed.

After the search, a site with a match shows the number of matches. A match from a Gazelle site shows **Redacted (API)** or **Orpheus (API)** as its indexer. If a lookup fails, the dialog shows the name of the site above the results, with "failed: the site rejected the API key", "failed: the site didn't answer and may be down", "failed: the site returned a server error" and the HTTP status code, "failed: timed out", "failed: rate limited until" and the time (with the date when the cooldown ends on another day), or "failed:" and the error.

The search report that you copy from the dialog has a `RED/OPS:` section with one line for each site that has an API key. When Gazelle matching is off or no site has an API key, the report has no `RED/OPS:` section. The report is there also when the search asked no Torznab indexer.

### Library Scan

Open a run in **Recent Library Scan runs** to see one RED/OPS line for the sites that have an API key, for example "RED/OPS: Redacted: 180 asked, 12 matched, 3 failed, 20 not asked (20 not music)". The run dialog shows no RED/OPS line when Gazelle matching is off or no site has an API key. The run adds a result for each Gazelle match and for each failed lookup, with the name of the site as the indexer. A site that found no match, or that the run did not ask, adds no result.

### Completion search

A completion search writes one log line for each Gazelle site that has an API key. The line is at Debug level, at Info for a match, and at Warn for a failure. When the completion search sends a notification, the notification has one RED/OPS line that names only those sites, for example "RED/OPS: Redacted not asked (the torrent comes from Redacted), Orpheus no match". When Gazelle matching is off or no site has an API key, the notification has no RED/OPS line.

## When it applies

qui detects OPS and RED sources by reading the announce URL:

- RED announce host: `flacsfor.me`
- OPS announce host: `home.opsfet.ch`

These map to the Gazelle API sites:

- RED API host: `redacted.sh`
- OPS API host: `orpheus.network`

## Keys and coverage

You can configure one key or both. What qui queries depends on what you seed.

- If a torrent is sourced from **OPS**, qui searches for it on **RED**. That requires a **RED key**.
- If a torrent is sourced from **RED**, qui searches for it on **OPS**. That requires an **OPS key**.

If you set only one key, expect this behavior:

- Mixed OPS+RED libraries: some torrents return "no match" because qui cannot query the needed opposite site.
- Non-OPS/RED torrents: qui queries whichever Gazelle sites you configured, one or both.

## What happens if Gazelle is not configured

If you disable Gazelle or set no API keys:

- qui falls back to Torznab (Jackett/Prowlarr) where available
- A Library Scan that picks only OPS/RED sites cannot run

## How it matches

In order:

1. Infohash match with the Gazelle-style `info["source"]` swap logic (see [nemorosa](https://github.com/KyokoMiki/nemorosa)). qui asks with the current source flag (`RED` or `OPS`).
2. Filename search plus exact total size. qui treats punctuation as spaces and, if a music search returns no results, tries the next filename up to a limit of five searches per site.
3. For music albums only, when a filename search returns 20 release groups or fewer and no exact total size matches: a per-track audio check. qui narrows the search results to same-format near-size candidates, ranks them by closest total size (then closest file count), and fetches torrent details for at most 2 candidates through the site's Request slot without downloading any `.torrent` file. A candidate matches only when every audio track matches 1:1 by exact byte size on both sides and every difference is a non-audio, non-video, non-archive sidecar (such as cover art, `.log`, `.cue`, `.txt`, `.nfo`, or `.pdf`). Books stay exact-total-size only and stop after the first search that returns 20 release groups or fewer.
4. Infohash match with the flag the site used before its rename (`PTH` or `APL`), which uploads from before the rename still carry. qui asks it only when the filename search cannot decide: no filename gives a usable search, or no decisive search comes back with 20 release groups or fewer.

When a music album matches with differing sidecars:

- **Link mode (Hardlink or Reflink):** qui links every matched audio track and every exact-size matching sidecar into a new Link tree, leaves missing or differing same-named sidecars (such as a different-sized `cover.jpg`) pending to download fresh without touching your existing files, runs a qBittorrent recheck, and obeys the 95% linked-bytes floor, **Max Auto-Resume Download**, **Skip recheck**, **Piece boundary safety check**, and Partial Pool (when enabled).
- **Regular mode:** qui allows zero-download matches where your local torrent has spare extras that the target omits, as well as brand-new extras that do not collide with any existing file (such as an added `album.log`). If a differing sidecar would collide with an existing torrent's filename (such as a different-sized `cover.jpg`), qui refuses the add and recommends Link mode so your existing torrent is never overwritten.

How qui verifies an album match depends on how it matched:

- **Infohash match** (current or previous source flag): qui skips the hash check and starts the torrent right away, as usual.
- **Size-only match with nothing to download** (exact total size, or audio-track match with no files to download): qui adds the torrent paused without skipping the hash check and resumes it only after the recheck reaches 100%, in both regular and Link modes. If the recheck stops below 100%, the torrent stays paused instead of downloading into your files. **Skip recheck** does not skip these album checks.
- **Audio-track match with files still to download**: qui follows the normal partial-match rules, including **Skip recheck** and **Max Auto-Resume Download**.

If the target tracker is down or returns an error, qui logs a warning, does not stamp the torrent's Gazelle cooldown, and continues the run. The torrent stays eligible for the next run.

## Configuration

UI: **Settings > Indexers > Gazelle (OPS/RED)**, below the Torznab indexers

- Enable Gazelle matching
- Set one or both API keys
- qui encrypts the keys at rest and redacts them in API and UI responses

## Common issues

### "the pick asks only RED/OPS sites, and none of them has a usable API key"

You picked only OPS/RED sites for a search, but qui has no usable API key for them.

Fix:

- Enable Gazelle
- Set at least one API key
- If you changed `sessionSecret` (or `QUI__SESSION_SECRET`), qui cannot decrypt the stored keys, and the key fields show as empty. Put the old `sessionSecret` back to use the stored keys again, or enter the keys again.
- For the best OPS/RED coverage, set **both** keys

### "OPS rejected the API key or this IP" or "RED rejected the API key or this IP"

The tracker refused a request. The API key is wrong, or the tracker banned the IP address of qui. The text after the colon comes from the tracker.

qui checks a new key when you save it. It sends one request to the tracker. If the tracker refuses the key, qui does not save the settings and shows this message. If the check fails for another reason, for example the tracker does not answer or is rate limiting, qui saves the key and shows a warning that it could not check the key. qui does not check a key while Gazelle matching is off.

A ban can also start after you saved the key. When the tracker refuses a request during a search, qui sends no more requests to that tracker for the rest of the search. It keeps searching the other Gazelle site and Torznab. It does not stamp the Gazelle cooldown for the torrents it could not check, so they stay eligible for the next run. The run history shows the message. If that tracker was the only source of the run, the run ends as failed.

qui also opens a System notice for that site, for example "Orpheus rejected the API key". Each kind of search can open the notice: the search dialog, a Library Scan, and a completion search. Each site has its own notice. The **Open Gazelle (OPS/RED) settings** button of the notice opens the **Gazelle (OPS/RED)** card in the settings. The notice closes when one of these occurs:

- You save a new key for that site, and the site accepts it.
- A later lookup on that site gets an answer.
- You clear the key of that site.
- You turn Gazelle matching off.

Fix:

- Check the API key for that tracker, and enter it again if necessary.
- If the tracker banned your IP, contact the tracker staff. qui does not retry.

### Only one key set

This configuration works, but coverage is partial.

For example, if you set only the RED key:

- qui can check OPS-sourced torrents against RED
- qui cannot check RED-sourced torrents against OPS

## Rate limiting

Each RED and OPS site has one Request slot shared across the whole qui process. Every request to that site takes it: searches, `.torrent` downloads, and API key checks, across every trigger (completion search, manual search in the dialog, Library Scan) and every qBittorrent instance. Multiple instances do not multiply API pressure. Requests take turns in the order they arrive.

The slot opens at each site's pace. Redacted gets 10 requests in 10 seconds (one a second). Orpheus counts each kind of request with a different weight against a 60-second budget, so qui spaces the next request by what it just sent:

| Orpheus request | Wait before the next request |
| --- | --- |
| Filename search | About 10.9 seconds |
| `.torrent` download | About 3.3 seconds |
| Hash lookup, torrent details, or API key check | 2 seconds |

qui never sends Orpheus two requests less than 2 seconds apart (at most 5 requests in 10 seconds). It also keeps the total weight of every 60 seconds under Orpheus's budget, so a run of filename searches gets 5 of them a minute.

When a site refuses a request for its rate limit (HTTP 429, or a response with the error "Rate limit exceeded"), qui puts the site in a Rate-limit cooldown at once and sends it nothing until the cooldown ends. The cooldown lasts as long as the site's response says (the `Retry-After` header, or Orpheus's `ttl`), or 1 minute when the response gives no time. The cooldown lives in memory only, so after a restart qui learns it again from the next refusal. For each refusal, qui writes a warning to its log with the site, the kind of request, the cooldown length, and the limiter numbers Orpheus sends (`ttl`, `balance`, `total`, `overshoot`), with no API key and no torrent name. On a refusal or during a cooldown:

- **Searches (completion search, manual search, Library Scan):** Each search has 45 seconds for its RED/OPS lookup. When a cooldown ends within those 45 seconds, a waiting lookup waits it out and asks, and a refused request waits it out and sends the same request one more time. If the site refuses that second try too, the lookup fails. If the cooldown runs past those 45 seconds, the lookup fails at once, and the search reports it as failed with the time the cooldown ends. A Library Scan first waits until no site that the next torrent asks is in a cooldown, so only a cooldown that starts during a lookup can fail it.
- **Match downloads (completion search, Library Scan):** When a completion search or Library Scan finds a match, downloading the `.torrent` waits out a cooldown of 60 seconds or less. A refused download with a cooldown of 60 seconds or less waits it out and sends the same request one more time. A second refusal or a longer cooldown fails the add.
- **Search dialog Add button and settings API key check:** Neither waits out a cooldown or tries again, so a refusal fails at once. During a cooldown, **Add** fails at once, and the API key check sends nothing and shows the "could not check the key" warning instead of a rejected key. Both still wait for their turn at the site's pace: 2 to 11 seconds on Orpheus for each request ahead of them, depending on the kind of request.

Gazelle and Torznab also differ in how qui applies time-based search constraints:

- If a Library Scan asks Torznab indexers, it keeps the per-torrent interval floor of 60 seconds used for indexer searches.
- If a Library Scan picks only OPS/RED sites, it has no interval between torrents. One hash lookup and one filename search take about 13 seconds on Orpheus.
- Before a Library Scan searches its next torrent, it waits until no OPS/RED site that the torrent asks is in a Rate-limit cooldown.
- qui stamps the Gazelle cooldown for a torrent when a Gazelle lookup completes, with or without a match. It also stamps it when Gazelle was enabled for the run but had nothing to look up for that torrent. Causes: the torrent failed the content gate, the local prefilter found the content, the target hash is already present, or a copy of the group seeds on each Gazelle site. A lookup that fails (tracker down, rate limited) does not stamp it, so the torrent stays eligible next run.
- qui does not stamp the Gazelle cooldown when the API key for the target site is missing. If you add the key later, the next run searches the torrent on that site.
- qui stamps Torznab cooldowns per indexer, and only for indexers that completed the search. An indexer that was rate limited or failed stays eligible on the next run.
- After each search attempt, qui copies the representative torrent's Gazelle and per-indexer cooldown stamps to its duplicate torrents.

### Library Scan without Torznab

If you configure Gazelle, Seeded Torrent Search (Library Scan) can run with **no enabled Torznab indexers**, or with a pick of only OPS/RED sites.

In that mode:

- qui still processes all source torrents
- Matches come only from the configured Gazelle sites (RED/OPS)
- If you pick only OPS/RED sites, the run has no interval, and the **Library** tab hides the field. The shared OPS/RED Request slots set the pace. qui keeps the saved interval for when you pick a Torznab indexer again.
