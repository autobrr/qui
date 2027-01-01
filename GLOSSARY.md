# qui

qui manages torrent-client state and workflows for a self-hosted installation.

## External programs

- **External Program**: A user-configured executable that qui may invoke with data about one torrent. _Avoid_: Hook, script.
- **Execution Request**: A request to run an External Program for one torrent. _Avoid_: Job, task.
- **Admitted Execution**: An Execution Request accepted for future execution. It does not mean the program started. _Avoid_: Successful execution, started execution.
- **Running Execution**: An Admitted Execution whose External Program has started and has not exited. _Avoid_: Queued execution.

## API access

- **API key**: A key that scripts and integrations use to reach the qui API, with the Permissions it holds. _Avoid_: token, scope.
- **Permission**: One area and one level (read, run, or write) on an API key. Write includes read and run. Run does not include read. _Avoid_: scope.
- **Instance limit**: The optional list of instances that an API key can reach. No list means every instance, also the ones added later. _Avoid_: instance scope.
- **Client Proxy API key**: A key bound to one instance that reaches only the qBittorrent proxy. _Avoid_: client key, proxy token.
- **Browser-only route**: A route that refuses every API key and accepts only a signed-in browser, or any request when authentication is disabled. _Avoid_: session-only route.
- **Secret kind**: A class of secret that one Permission shows to an API key. qui has two: a tracker passkey, shown with `Torrents: write`, and a notification token, shown with `Notifications: write`. _Avoid_: sensitive field, credential type.
- **Audience**: The Secret kinds that the reader of a response may see. A browser session sees each kind, and an API key sees the kinds that its Permission allows. A reader with no Audience sees none. _Avoid_: passkey access, access level.
- **Hidden form**: What a reader gets in place of a secret that its Audience does not include: the scheme and host of a link, its scheme alone, an empty value, or a Stand-in. _Avoid_: masked value, redacted value. `<redacted>` is the placeholder of a stored credential, which no Audience sees.
- **Stand-in**: A Hidden form that a client can send back, and that qui turns into the full value again. It is the scheme and host of a link with a short hash, a hash alone, or a Hash stand-in. _Avoid_: short form, token, alias.
- **Secret shape**: The declaration, in the package that owns a type, that the type holds a secret of one Secret kind, with its Hidden form. _Avoid_: mask, redactor, serializer.

## Operation shapes

- **Operation shape**: What one Operation takes and answers on the wire: its path parameters, its query parameters, its body and its answers, or the frames of a stream. _Avoid_: schema, contract, DTO, payload type.
- **API description**: The machine-readable description of every documented Operation. The API reference page shows it, and the Operation tools read it. _Avoid_: swagger, schema file.
- **Incognito kind**: The class of identifying value that Incognito mode masks, such as a torrent name, a tracker address or a save path. _Avoid_: sensitive field, brand.

## Torrent filtering

- **Sidebar filters**: Torrent conditions shown in the filter sidebar, including status, category, tag, tracker, and Expression filters. _Avoid_: All filters when referring only to sidebar filters.
- **Filter view**: A saved preset of Sidebar filters that the user can reapply with one click; distinct from Torrent view (the live query). _Avoid_: saved view, filter preset.
- **Expression filter**: A custom query expression in the sidebar that filters torrents using fields, operators, and logic beyond the fixed sidebar buckets. _Avoid_: raw filter, query string.
- **Column filters**: Torrent conditions set through table column controls, such as a ratio below 1. _Avoid_: Column sorting.
- **Torrent search**: A query entered in the torrent search box to select matching torrents. _Avoid_: Global filter.
- **Excluded term**: A word in a Torrent search that starts with `-` or `!`. It hides matches on names, categories, and tags unless the full query matches the entire torrent name regardless of case. _Avoid_: Exclusion (a torrent unticked in Select all mode), negative search, NOT term.

## Torrent list

- **Torrent view**: One live reading of the torrent list—its instances, page, sort, search, filters, Audience, and resulting rows, Sidebar counts, Copy groups, and Unique size. The main table, Dashboard cards, and details panel each hold one. _Avoid_: list request, list query.
- **Unified view**: One torrent list built from every active instance, or from the instances the user picks. A subset of instances is still the Unified view. Its totals add up torrents, so a torrent cross-seeded on two instances counts twice. _Avoid_: Cross-instance view, all-instances view.
- **View parity**: The guarantee that the Unified view matches an instance's own rows, order, fields, and totals when scoped to one instance, and keeps per-instance order across multiple instances except where a Copy group moves to its first-sorted member. _Avoid_: Consistency, sync.
- **Copy group**: Torrents that the Batch matcher links and that have equal file sizes. The torrent list shows them as one entry, and the Unique size counts them one time. _Avoid_: parent and children, Shared-file group, Duplicate group.
- **Unique size**: The size of a set of torrents with each Copy group and each Shared part counted one time inside an instance. Torrents with the same content path also count one time. Instances add together. _Avoid_: true size, deduplicated size.
- **Shared part**: Files held by two or more torrents on one instance that the Batch matcher links when their file sets only partially overlap (such as an episode shared with a season pack). Matching-size files count as the same data. _Avoid_: overlap, shared files.
- **Group representative**: The member of a group that stands for the group: the oldest by added time, with the infohash as the tie-break, then the instance. _Avoid_: parent, canonical copy, primary copy.
- **Select all mode**: A selection of every torrent that matches the current filter, including torrents on pages that are not loaded, minus the torrents that the user excluded. _Avoid_: Select-all, all selected.
- **Exclusion**: A torrent that the user unticked in Select all mode. It stays out of the selection until the user ticks it again or the selection clears. _Avoid_: Deselected torrent.
- **Action target**: What one bulk action reaches: the ticked torrents, or the torrents in Select all mode minus the Exclusions, with the count that the user sees. While no torrent is ticked, it is the mobile card that shows its swipe buttons. _Avoid_: Action scope, selection payload.
- **Bulk action**: One action that the user applies to the Action target, for example Pause, Set category, or Delete.
- **Action surface**: A place in the torrent list where the user picks a Bulk action: the context menu, the header bar, the mobile action bar, and the swipe buttons of a mobile card. _Avoid_: host.
- **Share limits**: The ratio limit, seeding time limit, and inactive seeding time limit of a torrent, with the action when a limit is reached and the matching mode. Each limit is "use global", unlimited, or a custom value.
- **Mixed value**: A dialog field whose value is different across the selected torrents.
- **Sidebar count**: The number beside a sidebar filter. It equals the rows that filter shows with no other filter or search. A merged tracker shows the largest count of its domains. _Avoid_: Filter total.
- **Completed**: A torrent whose state says it has all its wanted data, also during a recheck. An automation rule with State `completed` uses 100% progress instead. _Avoid_: 100% progress, outside automations.
- **Stopped**: A torrent in a paused or stopped state. Running is the opposite. _Avoid_: Paused, as a separate meaning.
- **Seeding**: A torrent in an upload state, whether or not it sends data. Dashboard "active" counts only those that send data. _Avoid_: Uploading, in user text.
- **Trackers**: The tracker domains that a torrent belongs to. A torrent with none is in No tracker. _Avoid_: Tracker membership, and the Tracker column for the full set.
- **Tracker customization**: A user-defined display name that renames one tracker domain or merges multiple domains into a single sidebar filter and Tracker group. _Avoid_: tracker alias, merged tracker (when referring to the saved rule).
- **Tracker group**: The one tracker that the bytes of a torrent count toward: a Tracker customization, one tracker domain, Public, or No tracker. Public holds every torrent that is not private. _Avoid_: tracker bucket.
- **Stalled view**: A torrent view on an open stream that got no data for 2 minutes. It polls qui until data comes again. The other views on the same connection are not affected. A server error is not a stall. _Avoid_: dead stream, stale connection (that is when the whole connection stops, and the browser reconnects).
- **Sync snapshot**: The torrents of one instance as one sync left them. Every reader of that sync shares it, and no reader changes it. _Avoid_: copy, sync cache, snapshot alone (a backup run is also a snapshot).
- **Infohash**: The BitTorrent hash that identifies a torrent: 40 hex characters for v1, 64 for v2, or both for a hybrid. qui finds a torrent by any of its hashes, in any case. _Avoid_: Torrent hash (when the v1 or v2 form matters).
- **Torrent hash**: The 40-character key qBittorrent uses for a torrent, either the v1 Infohash or the first 40 hex characters of the v2 Infohash for v2-only torrents and hybrids on libtorrent 2. qui calls it **Torrent ID (qBittorrent)** in the interface. _Avoid_: unqualified torrent ID (a tracker's numeric ID for a torrent).

## Torrent details

- **Files cache**: The copy of each torrent's file list that qui keeps, so that a read does not always ask qBittorrent. A read takes a copy up to five minutes old, unless it must see the current list, as the Files tab does after the torrent changes. _Avoid_: file list cache.
- **Piece bar**: The bar in the General tab of a torrent that is not complete. It shows where the finished and downloading pieces are. When one column holds more than one piece, the column fills from the bottom to the share of finished pieces, with the share of downloading pieces on top. _Avoid_: progress bar (that is the progress column in the torrent list).

## Statistics

- **Statistics**: The page that shows Transfer history. _Avoid_: stats page, history page.
- **Transfer history**: The upload and download bytes that qui recorded, for each period, torrent, tracker, and category. It keeps the bytes of deleted torrents. _Avoid_: bandwidth (that is a speed), tracker history.
- **Baseline**: The upload and download bytes that a torrent already had when qui first recorded its instance. It has no date. All-time numbers include it, and charts do not. _Avoid_: backfill, opening balance.
- **Recording gap**: A time when qui did not observe an instance. The bytes of the gap land on the first hour after it, with a mark. _Avoid_: missing data, downtime.
- **Live sample**: One reading of the upload and download speed of an instance, which qui keeps in memory for the **Live** view of the Dashboard chart. qui takes it from the reads of the instance that it makes anyway, and keeps the last 3 minutes. A restart of qui clears it. _Avoid_: speed history, live history.
- **Detail retention**: The time that qui keeps the hourly totals, the hourly state of each instance, and the daily bytes of each torrent: 90 days, 400 days, or forever. After it, hours become days, the hourly state is deleted, and the days of a torrent become one row for each year.
- **Statistics cross-seed**: In Statistics, a torrent that completed with less than 1% of its size downloaded. It gets this role when it completes, and it keeps the role until the user deletes the torrent. A torrent that the user created, or added again with its data on disk, also has this role. _Avoid_: copy (that is a member of a Copy group).

## Peers

- **Peer client**: The BitTorrent program that a connected peer says it runs, for example Transmission or rTorrent. _Avoid_: client, torrent client.

## Tracker health

- **Tracker health**: qui's verdict on the trackers of one torrent: healthy, unregistered, tracker down, or tracker error. _Avoid_: tracker status.
- **Tracker status**: The status that qBittorrent reports for one tracker of a torrent, such as working, not working, or updating. _Avoid_: tracker health.
- **Grace hour**: The first hour after a torrent is added. During it, qui shows no unregistered label, but it can still show tracker down. _Avoid_: grace period.
- **Unregistered since**: The time from which qui has seen a torrent as unregistered with no working tracker, stop, or tracker edit in between. A tracker that is down, a restart of qui, and a restart of qBittorrent do not move it. _Avoid_: first seen, unregistered age.

## Themes

- **Layout**: The form of the UI that qui shows for the current viewport width: the *mobile layout* when the viewport is less than 768 px wide, or the *desktop layout*. It is not the device type. _Avoid_: device, platform.
- **Quick drawer**: A short bottom drawer that the user swipes down, shown on a phone (less than 640 px wide, or a phone turned sideways) for an action, a picker, a question, or one field. Distinct from the **Layout**, which changes at 768 px. _Avoid_: bottom sheet, action sheet.
- **Form sheet**: A tall sheet that does not swipe, shown on a phone for a form with several fields. Its top stays put, and it fits the part of the screen above the keyboard, so the field in use and the buttons at its foot stay in view. _Avoid_: full-screen dialog, modal page.
- **List filter**: The bar above one list that shows one value of one field (a status, an outcome, or a kind) or All, with a count on each. _Avoid_: filter pills, chips, status tabs, segmented control.
- **Theme slot**: One stored theme selection (theme, mode, variation) on the server. There is a default slot and an optional mobile slot. A theme that a browser keeps local is not a slot, because it never reaches the server.
- **Free theme**: A theme that qui ships built in and that needs no license.
- **Community theme**: A theme that a member of the community contributed to qui. qui ships it built in, and it needs the license. _Avoid_: premium theme, user theme.
- **Custom theme**: A theme that comes from a `.css` file in the custom themes folder on the server. The user puts the file there by hand, or saves it from Settings → Themes or through the API. It needs the license. _Avoid_: sideloaded theme.
- **Theme area**: A part of the UI with a fixed name that a custom theme can style, for example the torrent table. qui keeps the name across releases. _Avoid_: hook, selector.
- **Theme preview**: A custom theme that one browser shows before the user saves it. It reaches no theme slot and no other browser, and a page reload ends it.
- **Default theme visit**: A page visit that opens with `?theme=default` in the address. qui shows the default theme until the next page load without the parameter, and it reads and writes no theme slot and no theme cache in the browser. A theme selection in a picker ends it. _Avoid_: safe mode.
- **Hidden theme**: A theme that the quick theme pickers do not show. A community theme starts hidden, unless qui showed it before it became a community theme. The user shows or hides a theme in Settings → Themes. _Avoid_: disabled theme.
- **Status color**: One of the theme colors for success, warning, and info, with one value in light and one in dark. Each built-in theme sets its own. A theme whose error color is gray uses grays. A custom theme without them gets the standard ones. _Avoid_: semantic color, state color.

## Client settings

- **Client setting**: A UI preference stored on the server so it follows the user across browsers and tabs (such as language or date format). Display settings follow the browser's Display profile instead. _Avoid_: local setting.
- **Display settings**: The per-screen Client settings kept by each Display profile, such as Column setup, row density, sidebar state, and collapsed sections. _Avoid_: device settings, layout settings.
- **Display profile**: A named set of Display settings stored on the server; each browser uses one (Default until another is picked) and can optionally keep its own Sort and filters. _Avoid_: device profile, layout, workspace.
- **Column setup**: Which torrent table columns show, their order and widths, and Name stretch, kept per instance or shared across all instances in a Display profile. _Avoid_: column layout.
- **Sort and filters**: The Client settings shared across Display profiles unless a profile keeps its own, covering sort order, filters, Unified view instances, and open tabs. _Avoid_: view state.
- **Incognito mode**: A Client setting that replaces identifying torrent, tracker, path, and peer data on screen (including toasts) with consistent fake values for safe screenshots; copied values, exports, instance names, and speeds stay real. _Avoid_: privacy mode, screenshot mode, streamer mode.

## Notices

- **System notice**: A notice in the update-notice area about a fault in qui that requires user action, explaining the impact and fix; an available update is not a System notice. _Avoid_: banner, alert.
- **Feature notice**: A one-time callout pointing at a control to introduce a feature, dismissed permanently once closed or used. _Avoid_: banner, tip, tour, announcement.

## Orphan scan

- **Disc unit**: The folder that holds `BDMV` or `VIDEO_TS`. Orphan scan keeps it whole or reports it whole. A Disc unit with any file in a torrent hides nothing beside it. _Avoid_: Disc (that is the Blu-ray a BDInfo scan reads).
- **Protected path**: A path that orphan scan never reports and never deletes: a file in a torrent, a folder that holds a file in a torrent, a path that an ignore path covers, or a folder that holds an ignore path. Folder cleanup uses the ignore path half of this rule. _Avoid_: Owned path, in-use path, safe path.
- **Partial scan**: An orphan scan that completed at least one selected scan path but could not complete every selected scan path. A Link base directory never makes a scan partial. _Avoid_: Clean scan, failed scan.
- **Scan path**: A folder that one orphan scan run walks. It is a torrent's save or content folder, or an Instance folder that the settings select. Orphan scan also walks each Link base directory, but a Link base directory is not a scan path. _Avoid_: scan root.

## Folder cleanup

- **Leftover folder**: A folder that held a torrent's content and is empty after qui deleted or moved that torrent. A folder that holds only junk files counts as empty. _Avoid_: orphan folder. An abandoned directory is a different thing: orphan scan finds it with a scan.
- **Stop folder**: A folder that the folder cleanup never removes and never climbs past: the default save path, the download path, a category folder in either of them, a category's download folder, or a Link base directory. A category's download folder is the folder that qBittorrent downloads the category into, and it can be outside both paths. A folder qBittorrent monitors for `.torrent` files, and the save path set for it, is never removed either, but is not a stop folder: it sets no climb limit of its own. _Avoid_: base dir, root, ceiling.
- **Instance folders**: The folders that qBittorrent saves and downloads into for one instance: the default save path, the download path, the save folder and download folder of each category, and each monitored folder with its save path. Folder cleanup and orphan scan read the same Instance folders. _Avoid_: folder layout, category paths.
- **Folder cleanup**: The step that removes leftover folders after qui deletes or moves a torrent. _Avoid_: prune, managed delete cleanup.

## Release classification

- **Content type**: The kind of media a release name describes: movie, TV, music, audiobook, book, comic, game, app, adult, or unknown. Automations decide it from the name alone; cross-seed also corrects it with the torrent's file sizes. Magazines are books. Courses are unknown: rls gives video courses and book publishers the same type, so no category filter fits them all. When the caller passes no categories, an indexer search picks them from the query and IDs, which is not a content type. _Avoid_: category (a qBittorrent category is a different thing), media type (the disc format read from a RIAJ code).

## Cross-seed search

- **Qualified result**: A search hit that survives filtering for its search type (release/size filters, single-season pack, or Dir Scan size band) and counts as a candidate; retry passes gate on Qualified results, not raw hits. _Avoid_: usable result, hit, raw result.
- **Mixed mode**: One search fan-out where ID-capable indexers receive an ID-only query and the rest receive the title query. An ID-only query carries no year. Lives in the jackett layer; callers opt in with the `OmitQueryForIDs` flag on an ID-carrying movie or TV request. _Avoid_: Hybrid search, dual query.
- **Arr IDs**: External IDs (imdb/tvdb/tmdb/tvmaze) supplied by a Sonarr/Radarr lookup or its cache. The highest-trust ID source.
- **Tag-sourced IDs**: External IDs read from the source itself rather than from a resolver: Matroska tags on the source file, or a TRaSH-style ID in a Dir Scan folder or file name. The searcher queries with them without pre-validation, and result filtering catches wrong IDs. _Avoid_: MediaInfo IDs (ambiguous with the library name), embedded IDs.
- **Per-indexer retry**: A retry pass that re-queries only the indexers holding no Qualified result, leaving satisfied indexers untouched. Success is per tracker, so one indexer's match never blocks another's retry. _Avoid_: Fallback search, retry-all, rescue pass.
- **Yearless retry**: A whole-search retry. When no indexer returns a Qualified result, the indexers that searched by title are searched again without the year. An indexer that searched by ID takes no part, because its query carries no year. _Avoid_: Year fallback, per-indexer yearless retry.
- **Year retry**: A per-indexer retry of a TV search. It re-queries each indexer that searched by title without the year and holds no Qualified result, adding the source year. An indexer that searched by ID takes no part. _Avoid_: Year fallback.
- **Title rescue**: A matching rule, not a search pass. A candidate whose title differs from the source is still accepted when the reported total size is exactly equal and every other release attribute matches. A search applies it only when the setting is on, and Skip recheck turns it off. The Batch matcher always applies it. _Avoid_: Rescue pass, fuzzy match.
- **Query degradation**: A per-search flag telling the frontend the search ran at lower precision than intended (title-only when IDs were wanted). An ID-quality primary, arr- or tag-sourced, is not degraded.
- **Trigger**: How a cross-seed was found: RSS, webhook, Library Scan, completion, or interactive apply. Tags, auto-resume, and Cross-seed filter scope are set per Trigger. _Avoid_: source, request source, mode.
- **Existing torrent**: An already-seeded torrent in qBittorrent whose files back a cross-seed add. _Avoid_: source torrent, base torrent, parent torrent.
- **Cross-seed filter scope**: Per-Trigger include and exclude rules for categories and tags that decide which Existing torrents can match. _Avoid_: source filter, eligibility filter, trigger filter.
- **Settled source**: An Existing torrent that is complete and that qBittorrent is not moving or checking. Only a Settled source can give files to a cross-seed. Every Trigger reads the same rule. _Avoid_: ready, idle.
- **Source gate**: The one rule that says if a torrent can give files now. It joins the Cross-seed filter scope, the errored rule, Settled source, and the Scheduled delete of the torrent. _Avoid_: eligibility check, source check.
- **Manual match**: A cross-seed apply where the user chooses the target torrent. Candidate discovery and the category and content-type gates are bypassed; the Source gate still applies without Cross-seed filter scope, and the recheck is the arbiter of a wrong pick. _Avoid_: forced match, pinned match.
- **Injection**: The pipeline that turns a `.torrent` file into a torrent in qBittorrent: local candidates, Match verdict, Add verdict, adding, Alignment, and Settle. _Avoid_: apply, apply step (apply is the user action that starts an Injection).
- **Numbering scheme**: How a TV release names its episode: seasoned (`S04E15`) or absolute (`- 81`, no season). A pair of releases that use the same scheme compare episode numbers directly. _Avoid_: anime numbering, episode format.
- **Absolute episode map**: A Sonarr-sourced `(season, episode, absolute)` triple that lets a seasoned release (`S04E15`) match an absolute-numbered release (`- 81`). _Avoid_: episode map, Sonarr mapping, episode translation, absolute lookup.
- **Site scope**: The resolved Torznab indexers and RED/OPS sites a search will query for an Existing torrent, plus the skip reason for any site left out. _Avoid_: search scope, allowed indexers, indexer set.
- **Site pick**: The user's configured Torznab indexers and RED/OPS sites for a Trigger (leaving both empty allows every available site); resolved per torrent into a Site scope. _Avoid_: indexer selection, indexer IDs.
- **Seeded tracker**: A tracker from which the instance already seeds the full release of an Existing torrent; searches skip it. Partial coverage (an episode for a pack, or a pack for an episode) does not count. _Avoid_: excluded indexer, smart filtering, content prefilter.
- **RED/OPS lookup**: The request that one search sends to one RED/OPS site through its API, and its outcome: a match, no match, not asked with a reason, or failed with a reason. Only a site with an API key gets a lookup, and no site gets one when RED/OPS is off. Every Trigger reports the lookups of its search. _Avoid_: Gazelle search, pre-search.
- **Gazelle hash/size match**: Matching music or book torrents on Gazelle trackers (RED/OPS) by exact infohash, exact total file sizes, or—for music albums—1:1 exact audio-track sizes when only non-audio sidecars differ, instead of release-name parsing. _Avoid_: catalog match, Gazelle file match.
- **Search breakdown**: The panel of a manual cross-seed search that shows how many results each filter rejected, up to 5 rejected names for each reason, what each indexer did, and the RED/OPS lookups. qui never saves it. "Copy report" and "Report this search" send it. _Avoid_: trace, search log.
- **Gazelle-only run**: A Library Scan whose resolved Site scope queries only the RED/OPS APIs, with no Torznab indexers. _Avoid_: Torznab-disabled run, forced Gazelle-only, Torznab switch.
- **Roman season numeral**: A trailing Roman numeral in a title that means a season (like `Show III` for season 3) rather than a sequel, matched both with and without the numeral. _Avoid_: season numeral, roman suffix, sequel number.
- **Read release**: The Title keys, Numbering scheme, season, and absolute episode that qui gets from a release name. For a season folder, a seasonless batch, or a title that can also name a season, qui also reads the files. Every Match path compares Read releases, never raw names. _Avoid_: release view, parsed release (that is the raw parser output).
- **Title key**: One normalized form of a release title that matching compares, such as the main title, an alternate or AKA title, one side of a slash title, or the title without its Roman season numeral. Two releases share a title when any of their Title keys are equal. _Avoid_: normalized title, match title.
- **Held titles**: The live per-instance lookup mapping each Title key and exact total size to the Existing torrents that hold it, kept current with every sync. _Avoid_: title index, title cache, held list.
- **Alternate-title source**: An external service (such as Sonarr or Radarr) that supplies alternate titles added as Title keys for a held release. _Avoid_: alias provider, metadata provider.
- **Listing**: The name that a tracker shows for one search result. It can differ from the `info.name` of the torrent that the result downloads: a tracker retitles a release, adds a group tag, or drops one. _Avoid_: search result title, indexer title.
- **Match path**: One place in qui that decides whether two release names are the same release, such as the webhook check, apply, the season pack check, the Batch matcher, or dedup. Every match path must give the same verdict for a pair unless the corpus lists the difference with a reason. _Avoid_: entry point, matcher (the matcher is the shared rules, not the path).
- **Batch matcher**: The Match path that finds the cross-seeds of torrents already in qBittorrent. The Cross-Seed tab, Filter Cross-Seeds, the delete check, automations, and Copy groups read it. Copy groups narrow it (ADR 0041). _Avoid_: Local matches, cross-match sets.
- **Match verdict**: The decision of one Match path on a pair of Read releases: no match, or a Match basis (strict, web source relabel, exact size, title rescue) with the fields that differ. A CRC tag on one name only is never a difference. Two CRC tags that differ are. _Avoid_: Verdict (alone), decision.
- **Match basis**: The rule and evidence strength that made a Match verdict accept two releases, from strict (all fields match) down to relaxed fallbacks (web source relabel, exact size, Title rescue). _Avoid_: match class, match type, match tier.
- **Match policy**: The switches a Match path sets when asking for a Match verdict, such as Title rescue, individual episodes, size tolerance, missing candidate group, a web source relabel with no sizes (only the count of Usable episodes sets it), and season pack options. _Avoid_: Trigger settings.
- **Match evidence**: What a Match path knows about a pair beyond the two Read releases: sizes, file lists, alternate titles from an Alternate-title source, and the Absolute episode map. A Match path that lacks one gives the Match verdict less to work with. It does not change the rules. _Avoid_: Evidence (alone), context.
- **Shared file**: One file on disk that two torrents read through the same folder entry, on one instance or on two. A delete with files of one torrent removes it for the other. _Avoid_: same content path (that is path text), content match.
- **Content files**: A torrent's non-ignored media files (excluding sidecars like `.nfo` or `.srt` and ignored patterns) compared when checking whether two torrents hold the same data. _Avoid_: payload files, video files.
- **Generic HDR tag**: An `HDR` tag in a release name that does not say `HDR10`, `HDR10+`, or `HLG`. Cross-seed matching reads it as `HDR10`, so `DV HDR` matches `DV HDR10`. It stays distinct from `HDR10+` and `HLG`. Release fields and Season pack status keep the tag as written. _Avoid_: plain HDR.
- **UHD source prefix**: A `UHD.` before a release source, as in `UHD.WEB` or `UHD.BluRay`. Cross-seed matching ignores it, so `UHD.WEB-DL` matches `WEB-DL`. Release fields and Season pack status keep it as written. _Avoid_: UHD source (it names no source of its own).
- **Season pack run**: One record of a season pack check or apply. A check run is Ready, Ready (no threshold), or Skipped. A check that answers from Held titles alone, because nothing is held, writes no run. A Webhook check preview writes no run. An apply run is Applied, Failed, or Skipped. A hardlink apply whose resume finds a changed linked file writes a Failed resume run. A pack that waits out its Season pack cooldown writes no run. _Avoid_: season pack activity, attempt.
- **Season pack add outcome**: How one season pack add ended, from a fixed list, for example applied, too few Usable episodes, or layout mismatch. Each outcome has a reason code, the status of its Season pack run, the Result reason of the webhook answer, the Season pack cooldown that it starts, and whether a qBittorrent client failed. Two outcomes can share one reason code. It is not a Result class. _Avoid_: apply reason, apply status.
- **Webhook check preview**: A webhook check that saves nothing, such as the page check of the qui extension. It answers like any webhook check, and it needs only `Cross-seed: read`. _Avoid_: dry run, lookup, check preview.
- **Season pack cooldown**: The wait after a season pack add that failed or that Skip recheck refused, before RSS, Library Scan, or completion try the same pack again. A failure from the held episodes holds the release as qui reads it on every instance for 12 hours, or until its Usable episodes grow on the instances that Skip recheck does not hold. It also ends when Skip recheck refuses the pack, or when the Skip recheck hold of an instance ends. A Skip recheck refusal holds the release on the instance that refused for 12 hours, or until its Usable episodes grow or Skip recheck is turned off. A failure from the torrent's own files holds only that torrent: a layout mismatch or a torrent already in qBittorrent for 12 hours, a torrent with no playable episode files for good. autobrr's check and apply and an interactive apply do not wait. A skip writes no Season pack run. _Avoid_: packfail, failure cooldown, Cooldown (alone), attempt.
- **Usable episodes**: The episodes of a season pack that one instance holds in a torrent that the season pack episode match accepts: the webhook source filters pass it, the Match verdict under the season pack Match policy matches it, the episode is in the season, and its source is settled. The gate, the apply, and the Season pack cooldown count them the same way, with one exception: while no file sizes are known, a WEB-DL episode counts for a WEBRip pack of the same group, and a WEBRip episode for a WEB-DL pack. The apply compares the sizes. _Avoid_: matched episodes, coverage (coverage is Usable episodes divided by the season total).
- **Legacy season pack endpoints**: The frozen check and apply routes kept for older autobrr season pack filters; they delegate to the standard webhook check and apply. _Avoid_: season pack endpoints (alone), old webhook.
- **Season pack assembly**: Building one season pack cross-seed from individual episode torrents already on the instance, either automatically or manually. _Avoid_: pack building, episode merging.

## Indexers

- **Native indexer**: An indexer that qui reaches at the tracker's own Torznab endpoint, with no Prowlarr or Jackett between them. _Avoid_: Direct indexer.
- **Request slot**: The right to send one request to one indexer or one RED/OPS site now. Each indexer and each RED/OPS site has one. qui refuses it during a Rate-limit cooldown, except to a RED/OPS request that may wait the cooldown out, and while the indexer is Unavailable in Prowlarr. On a Native indexer, a search and a Dir Scan download wait for it. On a RED/OPS site, every request waits for it, and it opens at the pace that the site allows. _Avoid_: rate limiter, pacing, queue.
- **Request gap**: The 60 seconds that qui waits after a Native indexer answers a search or a Dir Scan download. Then qui sends the next search or Dir Scan download to that indexer. An indexer behind Prowlarr or Jackett has no Request gap. It is not the interval between two items of a Library Scan or a Dir Scan. _Avoid_: minimum interval, pacing.
- **Rate-limit cooldown**: The time qui blocks an indexer or a RED/OPS site after the site says that qui is over its rate limit. It lasts as long as the site's answer says, or 1 minute when the answer gives no time. On an indexer, searches and capabilities requests share one cooldown, and torrent downloads have their own, so a 429 on a search does not block a download. On a RED/OPS site, searches, torrent downloads, and API key checks share one cooldown. An indexer that is Unavailable in Prowlarr has no Rate-limit cooldown. _Avoid_: Cooldown (alone), rate limit, block.
- **Unavailable in Prowlarr**: The state of an indexer behind Prowlarr that Prowlarr has turned off after failures, until a time that Prowlarr sets. qui sends it no search, capabilities request, or download until Prowlarr turns it back on. _Avoid_: Disabled, rate-limited, backoff.

## Cross-seed scans

- **Dir Scan**: The cross-seed search that reads content from folders on disk and searches indexers for releases that match it. It needs no torrent in qBittorrent. _Avoid_: Directory scan (outside UI copy), dirscan.
- **Library Scan**: Searches indexers for cross-seeds of torrents already seeded on one or more selected qBittorrent instances. _Avoid_: Seeded search, search run.
- **Library Scan schedule**: Starts Library Scan runs at a shared interval using the saved Library settings. It limits the age of eligible torrents and shares one search budget across the selected instances. Torrents that an indexer never searched go first, and each group goes newest first. _Avoid_: auto search, daily search, seeded search.
- **Library Scan run**: One manual or scheduled pass over the Search candidates of the selected instances, with one outcome and results by source. _Avoid_: search run, seeded search run.
- **RSS run**: One pass of RSS over the feeds of the enabled indexers, started by the schedule or by Run now. _Avoid_: automation run, feed run.
- **Feed item**: One release in the RSS feed of an indexer. _Avoid_: item (alone), announce.
- **Run result**: One release that an RSS run or a Library Scan run added, found already there, skipped, or failed on, or one Feed item or Search candidate that gave no release to try. It has a Result class and a Result reason. One Feed item or Search candidate can give several. _Avoid_: item, log line, run item.
- **Result reason**: Why a Run result has its Result class, from a fixed list, for example no match or needs a recheck. Each reason belongs to one Result class. _Avoid_: message, status.
- **Run history**: Contains RSS runs and Library Scan runs with their Run results. qui keeps a run for 7 days or while it is among the 10 newest, and the skipped Run results of the 10 newest runs. A combined Library Scan run remains whole while any participating instance would retain it. _Avoid_: run log, recent runs (outside UI copy).
- **Quiet run**: An RSS run or a Library Scan run with no added, stranded, or failed Run result and no warning requiring attention. _Avoid_: empty run, no-op run.
- **Scheduled run**: An RSS run or a Library Scan run that its schedule starts, also from "Run schedule now". _Avoid_: automatic run.
- **Manual run**: An RSS run that the user starts with Run now, or a Library Scan run that the user starts with Start, with the values on the card. _Avoid_: on-demand run.
- **Search candidate**: The unit of work in a Library Scan run: an Existing torrent, or a season group formed by season pack automation, on one instance. The same content on another instance is a separate candidate. A run counts candidates, not torrents. _Avoid_: Torrent (when the count is meant), item.
- **Due candidate**: A Search candidate that still needs a search. _Avoid_: Total torrents, pending, remaining.
- **Cross-seed added**: One successful apply into the client. One Search candidate can produce several. _Avoid_: Match, torrent added.
- **Searchee**: A top-level folder or file in a Dir Scan directory that Dir Scan tries to match to a release.
- **Searchee outcome**: The status that one Dir Scan run gives each file of a Searchee, with the indexers that count as searched for that file. _Avoid_: final status, file result.
- **Work item**: One search that Dir Scan runs for a Searchee: the whole Searchee, one season of a TV folder, or one episode. _Avoid_: sub-searchee, search unit.
- **Webhook scan**: A Dir Scan run that an import webhook starts. The webhook comes from Sonarr, Radarr, Lidarr, or Readarr, or from a script that sends a path. The run scans only the imported folder and ignores the age cutoff. It is not the autobrr webhook that calls `/check` and `/apply`. That webhook is a Trigger. _Avoid_: webhook run, triggered scan.
- **Full scan**: A Dir Scan run of the whole directory, started by hand or by the schedule. _Avoid_: long scan.

## Cross-seed link tree

- **Link mode**: Seeding a cross-seed from its own isolated Link tree of hardlinks or copy-on-write reflinks pointing to existing local files, rather than sharing the Existing torrent's save path. Hardlinks share mutable blocks; reflinks copy on write. _Avoid_: hardlink mode (when reflinks are also meant).
- **Regular mode**: Adding a cross-seed directly against the Existing torrent's save path without building a Link tree. _Avoid_: in-place mode, direct mode.
- **Link tree**: The folder tree of hardlinks or reflinks that qui builds before a link mode add, in the layout of the incoming torrent. _Avoid_: hardlink tree (when a reflink tree is also meant), materialized tree.
- **Link base directory**: A folder from the instance configuration under which qui builds Link trees. An instance can have several. _Avoid_: base dir alone, hardlink base dir.
- **Directory preset**: The Directory organization choice of an instance: Flat, By Tracker, or By Instance. _Avoid_: directory mode, layout (a qBittorrent term).
- **Preset directory**: The folder that the Directory preset gives inside a Link base directory. A Link tree adds one folder to it. _Avoid_: link directory, tracker folder (when the preset is not By Tracker).
- **Isolation folder**: A folder that qui adds in the Preset directory so that the files of one torrent do not mix with the files of other torrents. _Avoid_: hash folder.
- **Linked file**: A file in an added torrent that qui materialized from local data (hardlink or reflink) before the add. _Avoid_: Matched file, existing file.
- **Pending file**: A file in an added torrent that was absent at add time. _Avoid_: Missing file, extra file (when the download is meant).
- **Settle**: The steps after an add that needs a recheck, from the recheck to the resume or the decision to stay paused. _Avoid_: Post-add flow.
- **Alignment**: The renames after an add that make the file and folder names of a torrent match the files that are already on disk. _Avoid_: content path alignment, rename alignment.
- **Add plan**: The chosen Existing torrent, file mapping, and Alignment needed to satisfy an incoming cross-seed. _Avoid_: Add verdict (that decides whether and how to add it).
- **Add verdict**: The decision for one cross-seed add. It is one of these: refuse with a status, add running, or add paused for Settle. _Avoid_: Add plan (the chosen match), add policy.
- **Skip recheck**: An option that refuses adds requiring a qBittorrent recheck and disables Title rescue, allowing only exact in-place, rename-only, or complete Link tree adds that cross no Fix tag. Manual Season pack assembly and Gazelle hash/size matches of music albums by size or audio tracks with no Pending files are exempt and still recheck. _Avoid_: no-recheck, fast add.
- **Fix tag**: A release tag that marks fixed bytes under the same name: REPACK and its numbered forms up to REPACK10, PROPER, RERIP, or a version such as v2. When the two sides of a match carry different Fix tags, the add omits skip hash check and resumes only after an observed recheck, even when every file has the same size. _Avoid_: variant, repack difference.
- **Disc layout**: A torrent containing `BDMV` or `VIDEO_TS` folders, which requires a full recheck and cannot use Skip recheck. _Avoid_: full disc, ISO layout.
- **Result class**: What one cross-seed result means for its reader: added, exists, skipped, stranded, or failed. _Avoid_: outcome, status.
- **Stranded**: The Result class of an add that qBittorrent holds but qui could not finish. _Avoid_: added_failed.
- **Pre-add check**: The Blocklist check and the check for an existing torrent by v1 and v2 hash. They run before qui builds a link tree for an add. A manual assembly from several episodes skips the Blocklist. _Avoid_: Admission (an External Program term).
- **Blocklist**: Saved infohashes per instance that qui refuses to cross-seed during the Pre-add check (skipped only by manual Season pack assembly). _Avoid_: ignore list, denylist.
- **Piece boundary check**: The check that refuses an add when a Pending file shares a torrent piece with a file on disk, because the download can change that file. A setting turns it off, but not after a link mode fallback. Reflink mode does not need it. _Avoid_: piece check, unsafe extras.
- **Partial pool**: Related partial cross-seeds that share one Existing torrent. qui lets one member download at a time and links each completed file into the other members. _Avoid_: Pooled group.
- **Pool member**: One torrent in a partial pool.
- **Pool reason**: Why a Pool member or one of its files is in its current status, from a fixed list, for example a requested recheck or a changed save path. A reason outside the list is kept as text and starts no action by itself. _Avoid_: last error, error text.
- **Pool admission**: The step that makes a new partial add a pool member, and the window after it during which more members can join. _Avoid_: Admission alone (see Admitted Execution and Pre-add check).

## Cross-seed instance

- **Cross-seed instance**: The instance that receives the cross-seeds found on another instance. Set on the Source instance. _Avoid_: target instance, destination instance.
- **Source instance**: An instance that names a Cross-seed instance and holds the matched torrents. _Avoid_: source (that is an Existing torrent), library instance.

## Automations

- **Automation rule**: One saved set of conditions and actions that qui runs on an interval for one instance or, for a Global rule, across its selected instances. The UI calls it a workflow. _Avoid_: workflow (outside UI copy), automation (for one rule).
- **Global rule**: An Automation rule that belongs to no instance and runs on the active instances in its Instance selection, subject to compatibility. An Instance rule takes precedence. The UI calls it a Global workflow. _Avoid_: shared rule, template, multi-instance rule.
- **Instance selection**: The choice of instances on which a Global rule can run. It covers all instances, only the ones listed, or all except the ones listed. _Avoid_: Instance limit (for API keys), Rule scope (for torrents).
- **Instance rule**: An Automation rule that belongs to one instance. _Avoid_: local rule.
- **Rule file**: A JSON file that Export writes, with the Automation rules of Global and of the instances that the user ticked, one part per row. Import also reads one rule or a list of rules. _Avoid_: workflow backup, backup (a backup holds torrents).
- **Dry run**: A rule mode that evaluates conditions and logs matches to Recent Activity without changing any torrents. _Avoid_: preview (a preview runs on demand without logging), test run.
- **Condition**: A test of a torrent field or of the instance evaluating the torrent. Conditions combine with AND and OR into the condition tree of a rule. _Avoid_: filter, criterion.
- **Instance condition**: A Condition that tests whether the instance evaluating a Global rule is one of a set of instances. It can be negated. _Avoid_: preview instance, Instance selection.
- **Sort value**: What a workflow sorts or scores torrents by for one field, a number or text. It can differ from what a Condition compares. ADDED_ON sorts by date added, while a Condition compares age. _Avoid_: sort key.
- **Score sort**: A rule sort mode that ranks torrents by a weighted sum of field multipliers and conditional bonuses so higher- or lower-priority torrents are processed first. _Avoid_: weighted sort, priority score.
- **Action**: What a rule does to each torrent that its conditions match, for example tag, delete, pause or move. A rule has one or more actions. Delete runs alone. _Avoid_: Effect, step.
- **Delete mode**: How a Delete action handles disk files and cross-seeds: keep files, delete with files, delete with files while preserving cross-seeds, or delete with files including cross-seeds. _Avoid_: delete type.
- **Export to Instance**: The Action that adds a torrent to another instance from its `.torrent` file and skips the hash check by default. It copies no files, so the target must already hold the data. _Avoid_: transfer, move (a move changes the save path on one instance).
- **Shared-file group**: Torrents connected by shared file paths, directly or through another member. _Avoid_: Duplicate group.
- **Rule group**: Torrents grouped by shared attributes (such as content path, release item, or hardlink signature) so a rule's conditions can test group size or compare peers; distinct from Shared-file group. _Avoid_: Shared-file group, torrent group.
- **Delete trigger**: A torrent whose own delete condition matched. This is different from a torrent that a Shared-file group or cross-seed expansion pulls in. _Avoid_: Direct match.
- **Deletion selection**: The torrents that the delete rules of a run choose to remove: the Delete triggers and the torrents that their expansion pulls in. The preview shows the Deletion selection of one rule. _Avoid_: Shared-file group (when referring to selected torrents).
- **Prepared run**: What one live run, Dry run, or preview has read and decided before it tests a torrent: the rules that run and their order, the rules that are skipped and why, the Rule scope, the free space at the start, and the session for the Shared-file groups. A Condition is tested only for a rule of one Prepared run. _Avoid_: evaluation context, run setup, run state.
- **Run kind**: Which of four uses a Prepared run has: live run, Dry run, delete preview, or category and tag preview. It decides each difference between them, such as the Skip window. _Avoid_: run mode, preview mode.
- **Run plan**: The actions one automation run chooses for each torrent, plus why any skipped rule did not apply. Live runs execute it, dry runs record it, and previews show one rule's plan. _Avoid_: Desired state, batches.
- **Preview action**: The single Action a rule preview displays (delete, category, or tag when neither delete nor category is set); rules with both delete and category have no preview. _Avoid_: Preview type, preview mode.
- **Preview view**: Which torrents a Free Space Delete preview shows. **Needed to reach target** shows the torrents needed to meet the free-space target now. **All eligible** shows all torrents the rule could remove while free space stays low. _Avoid_: Preview action, which names the Action the preview displays.
- **Rule scope**: The torrents that one Automation rule evaluates in one run: their Trackers match the tracker pattern, they are not in the Skip window, and they have a value for each field that the rule reads. A group or a cross-seed expansion can reach a torrent outside it. _Avoid_: Tracker scope, matched torrents.
- **Skip window**: The 2 minutes after a live run selected a torrent for a delete. No rule evaluates the torrent in that time. A dry run and a preview have none. _Avoid_: Cooldown, recently processed.
- **Free space source**: Where a rule reads available space for `FREE_SPACE` conditions and sorts: qBittorrent's reported free space, a local filesystem path, a qBittorrent-reported path, or a folder cap minus used bytes (allowance). _Avoid_: disk source.
- **Projected freed bytes**: The estimated space that the deletes of one rule recover in one run. A Shared file counts one time. Each rule counts only its own deletes, except when a preserve delete completes a group that the run removes whole: then the rule counts the files of the last torrent of that group (ADR 0131). _Avoid_: Actual freed space.
- **Projected free space**: The free space of a rule's Free space source at the start of the run, plus the Projected freed bytes of the rule. A FREE_SPACE Condition reads it. A sort on FREE_SPACE reads the free space at the start. _Avoid_: Current free space.
- **Season pack status**: What `SEASON_PACK_STATUS` reports for a torrent: `pack` for a season pack, `packed` for an episode covered by a matching-release season pack, `unpacked` for an uncovered episode, or empty outside single-season releases. _Avoid_: Packed status, pack coverage.
- **Unregistered wait**: How long a torrent must be unregistered before an Automation rule chooses it for the unregistered verdict. Each Delete action has one, 2 days when the rule sets none. _Avoid_: grace period (the Grace hour is a different thing), quarantine, Delete wait.
- **Pending delete**: A torrent whose Unregistered since matches a delete rule, held back until its Unregistered wait expires and a tracker confirms the verdict. It clears when Unregistered since is removed. _Avoid_: quarantined torrent, queued delete.
- **Scheduled delete**: A delete of one torrent that the user sets in the Delete dialog, or that an MCP client asks for through `delete_torrents`. qui carries it out when the torrent is complete and has reached the seeding time or the ratio of the schedule, whichever comes first. It is not an Automation rule, and no workflow list shows it. While it waits, the Source gate refuses the torrent on that instance. The UI calls the choice Delete later. _Avoid_: Pending delete (that waits out the Unregistered wait), delayed delete, delete rule.
- **Activity entry**: One line in Recent Activity: what one Automation rule or one Scheduled delete did, or what a rule would do in a dry run, in one run. qui keeps it for 7 days. _Avoid_: log line, run.
- **Activity torrents**: A snapshot of the torrents that one grouped Activity entry covers, taken when the entry was written. It is saved and deleted with its entry. _Avoid_: run details, run items.

## Disc reports

- **Disc**: A Blu-ray as one unit: the folder that holds `BDMV`, or one `.iso`. The unit a BDInfo scan reads. One torrent can hold several Discs. _Avoid_: Blu-ray folder, disc torrent.
- **Disc scan**: One queued or running BDInfo job on one Disc. _Avoid_: BDInfo job, bdinfo run.
- **Disc report**: The cached BDInfo text for one Disc on one instance. _Avoid_: disc info, BDInfo output.

## Licenses

- **Machine**: One qui config directory on one host. A license activation belongs to a Machine. A new database keeps the Machine but loses its activation record. _Avoid_: Instance (that is a qBittorrent instance), device.
- **Activation**: One license key in use on one Machine. Each key allows a fixed number of Activations. _Avoid_: Seat.
- **License portal**: The website at licenses.getqui.com where a buyer sees their license keys and deactivates a Machine. _Avoid_: Customer portal (that is the Dodo Payments portal).

## Instance configuration

- **Preferences**: qBittorrent's own application preferences, which qui reads and writes through the qBittorrent WebAPI. _Avoid_: Settings (when qBittorrent stores the value).
- **Settings**: Configuration that qui stores itself, for example the tracker reannounce and orphan scan configuration. _Avoid_: Preferences (when qui stores the value).
- **Preference catalog**: The qui list of qBittorrent preferences that says, for each key, where qui shows it and whether a user can change it. _Avoid_: Preference schema, field registry.
- **Network binding**: The network interface and the IP address that qBittorrent uses for peer connections. _Avoid_: Bind interface, outgoing interface.
- **Filesystem access**: How qui reaches the files of an instance: local, remote over SSH after the user confirms the host key, or none. The access mode decides which file operations qui may run on the instance, for example reading file contents or writing. _Avoid_: Capability (that comes from the qBittorrent version), remote instance (for an instance without SSH access).
- **Capability**: Something an instance can do or send because of its qBittorrent version, for example editing trackers or sending Popularity in the torrent list. A field that the instance does not send is unknown, not zero. _Avoid_: support flag, feature flag.

## Allowed Hosts

- **Allowed Hosts**: The optional list of hostnames and IP addresses a request may use to reach qui. Empty means every host. _Avoid_: Host allowlist, host filter.
- **Received Host**: The `Host` header, or the HTTP/2 `:authority`, as the main listener sees it. Never `X-Forwarded-Host`. _Avoid_: Forwarded host, original host.

## Authentication

- **Allowed OIDC user**: The one identity that can log in to qui through OIDC, named by its subject identifier or by its verified email. When it is not set, every identity that the provider authenticates for qui can log in. _Avoid_: OIDC allowlist, allowed users.

## Updating qui

- **Self-update**: qui replaces its own binary with a verified release, then restarts. _Avoid_: Upgrade, auto-update.
- **Pre-migration copy**: The copy of the SQLite database that qui saves just before it applies a migration, so that the older version can run again. _Avoid_: backup (that is the Backups feature for torrents and the `.bak` binary of a Self-update), snapshot (that is the Sync snapshot).
- **Update channel**: The releases that the update check and Self-update offer: Stable, the tagged releases, or Nightly, which adds the Nightly builds. The default is Stable. Starting a Nightly saves Nightly if no channel is set. _Avoid_: Release track, branch.
- **What's new**: The in-app view of the release notes of one release. _Avoid_: Changelog popup, release notes dialog.
- **What's new prompt**: The highlighted sidebar row that offers What's new for the running version, once after qui starts on a newer version than it ran before, or on the first start of a version with the prompt on a database that is not a Fresh install. Opening What's new for the running version from any place clears it. The version line at the bottom of the sidebar opens What's new for the running version whenever qui has its notes, and is not the prompt. _Avoid_: Update banner (that offers a newer release), changelog popup.
- **Fresh install**: A start of qui on a database that had no migrations applied before that start. _Avoid_: New database, first run.
- **Nightly**: A signed prerelease that the release workflow builds from `develop` each night that `develop` moved, versioned as the next minor with the date, such as `v1.38.0-nightly.20261201`. _Avoid_: Beta, develop build (that is the `:develop` image of each push).
- **Restart**: qui shuts down the same way it does on SIGTERM and starts again as the same process. _Avoid_: Reload (suggests a config re-read without a restart).
- **Install method**: How the qui binary got onto the host and who manages it: manual install, MSI, seedbox installer, swizzin, container image, or package manager. _Avoid_: Installation type, deployment.
- **MSI**: The Windows package that installs qui for one Windows account, with a Start Menu entry and an uninstall entry. Self-update keeps working after it. _Avoid_: Installer (that is the seedbox installer), setup.exe.
- **App container**: A container that runs qui as its application, such as Docker, Podman, or a Kubernetes pod. The image owns the binary, so an update means a new image. A system container with its own init, such as Proxmox LXC, is not an App container. _Avoid_: Container (when the difference matters), Docker install.

## Experimental features

- **Experimental feature**: A feature that is merged before it is finished. It stays off unless the user puts its name in `experimentalFeatures`. _Avoid_: feature flag, toggle, beta.

## MCP

- **MCP endpoint**: The address where qui serves MCP.
- **MCP client**: An application that reaches the MCP endpoint with an API key. _Avoid_: assistant, agent.
- **Operation**: One method on one API route, with the Permission it needs. _Avoid_: action.
- **Operation catalog**: The generated list of every Operation with its Reach. _Avoid_: map.
- **Reach**: How an MCP client gets to an Operation: Named tool, General, Destructive, or Off limits.
- **Named tool**: An MCP tool that does one job, such as `search_torrents`. _Avoid_: dedicated tool.
- **Operation tool**: One of the six MCP tools that find and run the Operations of the catalog. _Avoid_: generic tool.
- **Hash stand-in**: What an MCP client gets in place of an Infohash: `qui-` and 48 or 68 letters. A tool takes it back in hash fields, in `guid`, as the search text of a torrent filter or as a torrent group in Transfer history. It holds for one API key until qui restarts. _Avoid_: fake hash, session ID, torrent ID (that is a tracker's numeric ID for a torrent).
- **Cut link**: A link in an answer to an MCP client that qui cut after its host and ended with `/...`. No tool takes it back. _Avoid_: redacted link, masked link.
- **Guess**: A filter, a sort or an Automation rule that reads an Infohash, a torrent comment, a magnet link or the path of a tracker link. qui refuses a Guess from an MCP client, because what it matches gives the hidden value away. A search for a whole hash is no Guess. _Avoid_: probe, oracle, side channel.

## Problem reports

- **Problem report**: A message that a user sends to the qui maintainers from inside qui: the user's text, plus the facts that qui adds. qui's server sends it to brrbin, and it is never public. _Avoid_: feedback, bug report, ticket.
- **Sent reports**: The list in the report dialog of the Problem reports that this qui sent, each with its Report status, plus a draft that could not be sent. _Avoid_: history, inbox.
- **Report status**: Where a Problem report stands: Received, Became issue #N, Issue #N closed, Closed with a reason, or Not sent. qui reads it from brrbin when the user opens the report dialog or Sent reports while Problem reports are on, and shows the stored one while they are off. _Avoid_: state.
- **Install key**: The secret that tells brrbin which qui install sent a Problem report. qui makes it, stores it encrypted, and never shows it. _Avoid_: install ID, device ID, client token.
- **Submission id**: The identity of one send of a Problem report. A second send of the same draft, with nothing changed, keeps it, so the maintainers get one report. A change to the text or the logs gives the next send a new one. _Avoid_: report ID, request ID.
- **Sender**: Who a Problem report comes from: Anonymous, or a GitHub or Discord name after a sign-in. _Avoid_: author, account.

## Running on Windows

- **Tray**: The icon qui shows in the Windows notification area while it runs in a user's logon session. It replaces the console window as the user's handle on a running qui. _Avoid_: Systray, tray app, GUI mode (the GUI is the web UI).

## Logs

- **Log level**: The server setting, from config, env, or Settings, that decides which lines qui writes to stdout and to the log file. The live log view can only receive lines at or above it. _Avoid_: Log filter, verbosity.
- **Level filter**: A user's choice in the live log view of which received levels to show. It is remembered across visits and never changes what qui writes. _Avoid_: Log level (for the viewer choice).

## Page layout

- **Section**: One part of a sectioned page. The user picks it from the section nav of the page, and only one section shows at a time. _Avoid_: tab, panel.
- **Sectioned page**: A page with a section nav, for example Settings or Cross-Seed. _Avoid_: tabbed page.
- **Single page**: A page that stacks its cards and has no section nav, for example Search or Backups.

## UI primitives

- **UI primitive**: A component in the primitives folder of the frontend, such as Button, Badge, or Label. It owns its look, and a page picks a look by an option. _Avoid_: shared part (a Shared part is files that torrents share), base component.
- **Option** (of a UI primitive): A named look of a UI primitive that a page selects with a prop, a variant or a size. _Avoid_: style, preset.

## Transfer and Share

- **Transfer**: The move of a torrent and of its files from one instance to another, together with each torrent that shares its files, unless the user leaves the cross-seeds on the source. It copies the missing files, adds the torrents on the target, proves the copy, and then removes, stops, or keeps the torrents on the source. _Avoid_: Move (that changes the save path inside one instance), migration, export, transfer history (that is the bytes on the Statistics page).
- **Transfer to Instance**: The Action that starts a Transfer. _Avoid_: Export to Instance (that adds a torrent whose files are already on the target).
- **Transfer source** / **Transfer target**: The two instances of a Transfer. _Avoid_: Source instance and Cross-seed instance (cross-seed terms), destination.
- **Placement**: The save path, the category, and the tags that a torrent gets on the Transfer target. Each is the value on the Transfer source or a value that the user gives. With no save path, the torrent goes to the folder of its category on the target, or else to the default save path of the target. _Avoid_: destination, landing, mapping.
- **Transfer defaults**: The values in Settings that a new Transfer dialog and a new Transfer to Instance action start with. A saved rule keeps its own values. _Avoid_: presets, last used values.
- **Transfer batch**: One start of Transfers for many selected torrents. qui plans the torrents one after the other and reports how many started and how many it skipped. _Avoid_: bulk transfer (each torrent or group still gets its own Transfer), queue.
- **Left cross-seed**: A hardlinked cross-seed that stayed on the Transfer source when a Transfer moved the torrent whose data it shares. qui remembers it with the moved torrent until one of the two is gone. A later Transfer of it to the same target links to the files that the moved torrent has there. _Avoid_: orphan (that is a file that no torrent has), leftover.
- **Next up**: The moment at which a Transfer leaves the queue of its Transfer source and runs. qui checks the plan of the Transfer at this moment, and plans it again when the source changed. _Avoid_: start (that is the moment at which qui saves the Transfer).
- **Transfer preview**: The plan of a Transfer that a rule run makes before it starts the Transfer: the torrents that it takes, their Placement, and the way. The start takes it as it is. _Avoid_: dry run (that is a run of a rule that changes nothing), Run plan (that holds the Transfer previews of one rule run).
- **Proven piece**: A piece of a torrent in a Transfer that qui checked against the .torrent, and whose bytes the target confirmed on disk. A Transfer resumes from its Proven pieces. _Avoid_: resume point, offset, checkpoint.
- **Transfer torrent**: A temporary private copy of a torrent, with a new infohash and the same pieces, that two instances use to pass the files of a Transfer. No tracker of the real torrent sees it. _Avoid_: shadow torrent, clone.
- **Share**: Giving the files of one torrent to someone whose client qui does not manage. Only a click starts a Share. It ends when the recipient has the files, when it expires, or when the user stops it. _Avoid_: Transfer (that moves between two instances qui manages), send, share limit (that is qBittorrent's ratio and seeding-time limit).
- **Share torrent**: A private copy of a torrent, with a new infohash and the same pieces, that the user's client seeds for a Share. Only the Share tracker knows it. _Avoid_: Transfer torrent.
- **Helper torrent**: A torrent that qui adds to qBittorrent for a Transfer or a Share. Its files belong to another torrent. Transfer torrents and Share torrents are Helper torrents. _Avoid_: shadow torrent, temp torrent.
- **Hold**: What a Transfer has, until it ends, on its torrents and on each cross-seed that it leaves on the Transfer source, and what a Transfer or a Share has on its Helper torrents. qui refuses to delete, move, rename, recategorize, change the Auto TMM of, or change the file priority of a held torrent, unless the Transfer or the Share that holds it makes the change. _Avoid_: claim, lock.
- **Change**: One write that qui sends or proxies to qBittorrent, named by what it does (for example a delete, a move, a file rename, a tracker edit, or a stop) and by the torrents that it acts on. The change gate reads it before the write, except a stop, a tracker edit, and a preference save that names no default path. The steps after the write follow it. _Avoid_: operation, mutation.
- **Real torrent**: The user's own torrent whose files a Share gives, or whose files a Helper torrent uses. A change that can move, delete, or rename its files ends each Share of it first. _Avoid_: original torrent, parent torrent.
- **Share tracker**: The tracker that lets the client of a Share's recipient find the user's client. It is qui's own tracker or a URL from Settings, and it answers only for active Shares. _Avoid_: privtracker, embedded tracker (that is qBittorrent's open tracker).

## Keyboard shortcuts

- **Command**: A named thing that qui opens or does: a page, an instance, or a torrent action. A Shortcut, the command palette, and the torrent action entries of the right-click menu, the bar above the torrent list, and the phone action sheet run it. An entry built from user data, such as one category or one External Program, is not a Command. _Avoid_: hotkey target, operation.
- **Shortcut**: The key press that runs one Command. A Command can have several. _Avoid_: hotkey, keybinding.
