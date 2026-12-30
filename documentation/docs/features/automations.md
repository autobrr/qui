---
sidebar_position: 2
title: "qui Automations: qBittorrent Rules for Tags, Limits, and Cleanup"
title_no_suffix: true
sidebar_label: Automations
description: qui Automations apply rules to qBittorrent torrents that match your conditions — tag, move, limit, or delete. Dry-run a rule first, then run it on a schedule.
---

import AutomationsJsonReference from "../_partials/_automations-json-reference.mdx";

# Automations

Automations are rules that apply actions to torrents that match conditions. Use them to manage speed limits, delete old torrents, and organize torrents with tags and categories.

If you only need to retry stalled tracker announces automatically, see [what force reannounce does in qBittorrent](./reannounce.md).

## How automations work

qui evaluates automations in **sort order**. For exclusive actions such as delete, the first match wins. Each rule matches torrents with a query builder that supports nested conditions.

- **Automatic**: A background service scans torrents every 20 seconds.
- **Per-rule intervals**: Each rule can have its own interval (minimum 60 seconds, default 15 minutes).
- **Per-rule notifications**: If you configure notification targets, each rule can opt in or out of automation notifications.
- **Manual dry-run**: Run "Dry-run now" from the workflow dialog or "Run dry-run now" from the workflow menu.
- **Manual run**: Run "Run now" from the workflow dialog or the workflow menu. See [Run a workflow now](#run-a-workflow-now).
- **Debouncing**: qui does not process the same torrent again within 2 minutes.

## Query builder

The query builder supports complex nested conditions with AND/OR groups. Drag conditions to reorder them.

### Available condition fields

#### Identity fields

| Field | Description |
| --- | --- |
| Instance | Active instance evaluating the workflow (Global workflows only, see [Global rules](#global-rules)) |
| Name | Torrent display name (supports cross-category operators) |
| Hash | Info hash |
| Infohash v1 | BitTorrent v1 info hash |
| Infohash v2 | BitTorrent v2 info hash |
| Magnet URI | Magnet link for the torrent |
| Category | qBittorrent category |
| Tags | Set-based tag matching |
| State | Status filter (see State Values below) |
| Created By | Torrent creator metadata (requires qBittorrent 5.2+) |

#### Path fields

| Field | Description |
| --- | --- |
| Save Path | Download location |
| Content Path | Full path to content |
| Download Path | Session download path from qBittorrent |

#### Size fields (bytes)

| Field | Description |
| --- | --- |
| Size | Selected file size |
| Total Size | Total torrent size |
| Completed | Completed bytes |
| Downloaded | Bytes downloaded |
| Downloaded (Session) | Downloaded in current session |
| Uploaded | Bytes uploaded |
| Uploaded (Session) | Uploaded in current session |
| Amount Left | Remaining bytes |
| Free Space | Free space on disk (configurable source, see [Free Space source](#free-space-source)) |

#### Duration fields (seconds)

| Field | Description |
| --- | --- |
| Added Age | Time since added |
| Completed Age | Time since completed |
| Inactive Time | Time since last activity |
| Seen Complete Age | Time since torrent was last complete |
| ETA | Estimated time to completion |
| Reannounce In | Seconds until next announce (requires qBittorrent 5.0+) |
| Seeding Time | Time spent seeding |
| Time Active | Total active time |
| Max Seeding Time | Configured max seeding time |
| Max Inactive Seeding Time | Configured max inactive seeding time |
| Seeding Time Limit | Torrent seeding time limit |
| Inactive Seeding Time Limit | Torrent inactive seeding time limit |

#### System time fields

When qui evaluates a rule, these fields use qui's current system time. Use them for time windows, such as "only run at night" or "apply different actions on weekends".

| Field | Description |
| --- | --- |
| System Hour | Current hour (`0-23`) |
| System Minute | Current minute (`0-59`) |
| System Day of Week | Current weekday (`0=Sun` to `6=Sat`) |
| System Day | Current day of month (`1-31`) |
| System Month | Current month (`1-12`) |
| System Year | Current year |

##### Ranges that wrap

On System Hour, System Minute, System Day of Week and System Month, a **between** range whose minimum is above its maximum wraps past the end of the field. For example, System Hour between `20` and `6` is true from 20:00 through 05:59, and false from 06:00 through 19:59. The minimum is included and the maximum is not, so set the maximum to the hour the window must stop.

System Day and System Year do not wrap. A month boundary depends on the length of the month, and years only go up. On every other numeric field, a minimum above the maximum matches nothing.

#### Progress fields

| Field | Description |
| --- | --- |
| Ratio | Upload/download ratio |
| Ratio Limit | Configured ratio limit |
| Max Ratio | qBittorrent max ratio value |
| Uploaded / Size | Uploaded bytes divided by total torrent size. For cross-seeded torrents, use this instead of Ratio. |
| Progress | Download progress (0-100%) |
| Availability | Distributed copies available |
| Popularity | Swarm popularity metric (requires qBittorrent 5.0+) |

#### Speed fields (bytes/s)

| Field | Description |
| --- | --- |
| Download Speed | Current download speed |
| Upload Speed | Current upload speed |
| Download Limit | Configured download speed limit |
| Upload Limit | Configured upload speed limit |

#### Peer/queue fields

| Field | Description |
| --- | --- |
| Active Seeders | Currently connected seeders |
| Active Leechers | Currently connected leechers |
| Total Seeders | Tracker-reported seeders |
| Total Leechers | Tracker-reported leechers |
| Trackers Count | Number of trackers |
| Queue Priority | Torrent queue priority value |

#### Tracker/status fields

| Field | Description |
| --- | --- |
| Tracker | Any tracker of the torrent (URL, domain, or customization display name) |
| Private | Boolean: the torrent uses a private tracker (requires qBittorrent 5.0+) |
| Unregistered | Boolean: the tracker reports unregistered (requires qBittorrent 5.1+). A delete rule waits for its [Unregistered wait](#unregistered-wait) before it deletes for this condition. |
| Tracker status | Per-tracker announce status. See [Tracker status values](#tracker-status-values) (requires qBittorrent 5.1+). |
| Tracker message | Per-tracker status message. Use `nil` for an empty message (requires qBittorrent 5.1+). |
| Comment | Torrent comment field (requires qBittorrent 5.0+) |

A workflow does not run on an instance if it reads a field that the instance does not send. This applies to the conditions and to the sort of the workflow. qui writes one `rule_skipped` entry to the activity log with the field and the qBittorrent version that it needs. The dry-run and the previews show the same reason. qui keeps the workflow, and the workflow runs again after you upgrade qBittorrent.

A torrent without metadata, such as a new magnet link, has no Private value. It drops out of each workflow that reads Private until its metadata arrives. The workflow still runs for the other torrents. A grouped action of that workflow skips each group that has such a torrent.

**Tracker** matches every tracker the torrent announces to, including trackers that do not work. qui ignores the DHT, PeX, and LSD pseudo-trackers.

If you configured [Tracker Customizations](./tracker-customizations.md) (**Settings** → **Tracker customizations**), the condition can also match the display name in addition to the raw URL or domain. A merged tracker group matches by its group name.

On qBittorrent versions before 5.1, qui cannot read the full tracker list. **Tracker** then sees only the one tracker in the qBittorrent tracker field. That is the last tracker that answered, also when that tracker is down now. If no tracker answered yet, the field is empty. When qui finds no tracker at all, positive operators such as **is** and **contains** match nothing, and negative operators such as **is not** match every torrent.

:::note
Any tracker condition (**Tracker**, **Trackers (All)**, **Tracker status**, or **Tracker message**) makes qui read the tracker list of every torrent. qui sends one request for each instance and keeps the result for 5 minutes. Rules without a tracker condition, and rules that are turned off, send no extra request.

On a large library, or on an instance whose qBittorrent Web UI is already slow, that request adds a delay to the automation run.
:::

:::note
Older rules can use a second field named **Trackers (All)**. It now behaves the same as **Tracker**, so qui no longer offers it for new rules. Your existing rules keep working. To stop seeing it, change the condition to **Tracker**.
:::

#### Mode fields

| Field | Description |
| --- | --- |
| Auto-managed | Managed by automatic torrent management |
| First/Last Piece Priority | First and last pieces are prioritized |
| Force Start | Ignores queue limits and starts immediately |
| Sequential Download | Downloads pieces sequentially |
| Super Seeding | Super-seeding mode enabled |

#### Release/grouping fields

| Field | Description |
| --- | --- |
| Content Type | Derived from release name parsing (useful for grouping): `movie`, `tv`, `music`, `audiobook`, `book`, `comic`, `game`, `app`, `adult`, or `unknown`. `book` also covers magazines; courses are `unknown` |
| Effective Name | Normalized title derived from release parsing (useful for grouping, can be empty). Periods become spaces, so `S.W.A.T.` gives `s w a t` |
| Release Source | Parsed release specifier (for example `WEBDL`, `WEBRIP`, `BLURAY`, can be empty) |
| Release Resolution | Parsed release specifier (for example `1080p`, can be empty) |
| Release Codec | Parsed release specifier (for example `HEVC`, can be empty) |
| Release HDR | Parsed release specifier (for example `DV`, `HDR`, can be empty) |
| Release Audio | Parsed release specifier (for example `TrueHD`, can be empty) |
| Release Channels | Parsed release specifier (for example `5.1`, can be empty) |
| Release Group | Parsed release specifier (for example `NTb`, can be empty) |
| Release Year | Year parsed from the torrent name (for example `2021`). Numeric, best for movies and dated releases. Releases with no detectable year (including most TV episodes such as `S14E05`) never match any comparison operator, including `!=`. The condition's NOT toggle wraps the whole leaf, so `NOT (year = X)` still matches yearless releases |
| Group Size | Size of the selected group for this condition (requires grouping. See [Grouping](#grouping)). |
| Is Grouped | Boolean: true when selected group size > 1 (requires grouping. See [Grouping](#grouping)). |

#### Cross-seed fields

| Field | Description |
| --- | --- |
| Exists on Other Instance | Boolean: a matching torrent exists on at least one other active instance |
| Seeding on Other Instance | Boolean: a matching torrent is actively seeding on at least one other active instance |
| Cross-seed Exists on Same Instance | Boolean: another matching torrent exists on this instance |
| Cross-seed Seeding on Same Instance | Boolean: another matching torrent is actively seeding on this instance |
| Cross-seed Tags | String: the tags of this torrent and all of its same-instance cross-seeds as one set. NOT operators match only when no copy has the tag. Same matching rules as **Tags** (see [Tag conditions](#tag-conditions)). If there are no cross-seeds, qui checks only the torrent's own tags. |
| Season pack status | `pack`, `packed`, `unpacked`, or empty. Whether this torrent is a season pack, an episode covered by a season pack of the same release on this instance, or an episode with no such pack (see [Season pack status](#season-pack-status)) |
| Season pack status (any instance) | Same as **Season pack status**, but a season pack on any active instance counts |

#### Filesystem fields

| Field | Description |
| --- | --- |
| Hardlink Scope | `none`, `torrents_only`, `inside_qbittorrent`, or `outside_qbittorrent` (requires local filesystem access, see [Hardlink detection](#hardlink-detection)) |
| Hardlink Scope (Cross-Instance) | `none`, `torrents_only`, `inside_qbittorrent`, or `outside_qbittorrent` across all instances (requires local filesystem access) |
| Has Missing Files | Boolean: a completed torrent has files missing on disk (requires local filesystem access or [SSH access](./ssh-access.md)) |
| Has Skipped Files | Boolean: one or more files are set to `Do not download`. qui reads file priorities from its files cache, so a priority change made outside qui can take up to 5 minutes to reach this field |

### State values

The State field matches these status buckets:

| State | Description |
| --- | --- |
| `downloading` | Actively downloading |
| `uploading` | Actively uploading |
| `completed` | Progress is 100%. Sidebar Completed reads the state of the torrent instead, so the two differ for a torrent that rechecks, moves, or has an error. |
| `stopped` | Paused by user |
| `active` | Has transfer activity |
| `inactive` | No current activity |
| `running` | Not paused |
| `stalled` | No peers available |
| `stalled_uploading` | Stalled while uploading |
| `stalled_downloading` | Stalled while downloading |
| `errored` | Has errors |
| `tracker_down` | Tracker unreachable |
| `tracker_error` | A tracker returned an explicit error |
| `checking` | File check in progress |
| `checkingResumeData` | Checking resume data |
| `moving` | Moving files |
| `missingFiles` | Files not found |
| `unregistered` | Tracker reports unregistered (older form). New rules cannot pick it, and qui refuses saves that add it or change a rule that has it. Existing rules still run, and you can rename them or turn them on or off. Use the **Unregistered** condition instead. |

`tracker_down` and `tracker_error` require qBittorrent 5.1+ (Web API 2.11.4+). On older instances, the query builder disables these values.

### Tracker status values

If **any** of a torrent's real trackers reports the selected status, the **Tracker status** field matches. qui ignores qBittorrent's DHT/PeX/LSD pseudo-trackers. Pick a value from the dropdown:

| Status | Description |
| --- | --- |
| Not contacted | The client did not contact the tracker yet |
| Working | The client contacted the tracker and it works |
| Updating | A tracker update is in progress |
| Error | Announce failed (generic) |
| Tracker error | The tracker returned an explicit error |
| Unreachable | The client cannot connect to the tracker |

**Tracker message** matches the per-tracker status message with standard string operators. To match an empty or non-empty message, use the literal value `nil` with **is** or **is not**.

Both fields require **qBittorrent 5.1+** (Web API 2.11.4+). On older instances, the query builder disables them.

### Operators

**String:** equals, not equals, contains, not contains, starts with, ends with, matches regex

**Numeric:** `=`, `!=`, `>`, `>=`, `<`, `<=`, between

A **between** range includes both ends. The one exception is a range that wraps on a clock field, described in [Ranges that wrap](#ranges-that-wrap).

**Boolean:** is, is not

**State:** is, is not

**Instance** supports **is** and **is not** in Global workflows.

**Cross-Category (Name field only):**

- `EXISTS_IN`: exact name match in the target category
- `CONTAINS_IN`: partial name match in the target category. The comparison is case-insensitive and accent-insensitive, and treats `.`, `_` and `-` as spaces, so "Amélie.2001" matches "Amelie 2001".

### Regex support

There are two ways to use regex in filter conditions:

**The `matches regex` operator** treats the value as a regex pattern. If the pattern matches anywhere in the field value, the condition is true.

**The regex toggle (`.*` button)** appears next to the value input on the other string operators: `equals`, `contains`, `not contains`, `starts with`, and `ends with`. When you enable the toggle, qui treats the value as a regex pattern.

:::warning Regex toggle changes the selected operator

When the regex toggle is on, `equals`, `contains`, `starts with`, and `ends with` all behave as `matches regex`. Exact, containment, prefix, and suffix matching do not apply.

`not equals` and `not contains` invert the regex result. They are true only when the pattern does **not** match.

You can also negate a regex match with the **NOT toggle** (the `IF / IF NOT` button at the start of the condition row) together with the `matches regex` operator.
:::

qui supports full RE2 (Go regex) syntax. Patterns are case-insensitive by default. A regex is not anchored. Use `^` and `$` for a full-string match (example: `^BHD$`).

Field notes:

- **Tracker**: qui checks the pattern against multiple candidates for each tracker (raw URL, extracted domain, and the optional customization display name). If a regex is negative, it passes only when **none** of the candidates match.
- **Tags**: If you do not use regex, qui applies string operators per tag. If you turn regex on, qui matches the pattern against the full raw tags string.

The UI validates patterns and shows an error for invalid regex.

### Tag conditions

Each tag condition checks against a **single value**. The value field does not support comma-separated lists. If you enter `tag1, tag2, tag3` as the value, qui treats it as one literal string, not three tags.

If you do not use regex, tag operators (`equals`, `not equals`, `contains`, `not contains`) compare the condition value against each of the torrent's tags.

- `equals` / `not equals`: exact tag membership (case-insensitive)
- `contains` / `not contains`: substring match per tag (case-insensitive)

:::warning Tag operators: `contains` is substring matching
`Tags contains tag1` also matches torrents tagged `tag10`. For exact tag membership, use `equals` / `not equals` with one condition per tag and combine them with an **OR group**.
:::

#### Matching any of multiple tags

To check whether a torrent has **any one of** several tags, create an **OR group** with one condition per tag (exact match):

| # | Field | Operator | Value |
| --- | --- | --- | --- |
| 1 | Tags | equals | tag1 |
| 2 | Tags | equals | tag2 |
| 3 | Tags | equals | tag3 |

Group these conditions with **OR** logic. When at least one tag is present, the rule matches.

To **exclude** torrents that have any of several tags, create an **AND group** of `not equals` conditions (exact match):

| # | Field | Operator | Value |
| --- | --- | --- | --- |
| 1 | Tags | not equals | tag1 |
| 2 | Tags | not equals | tag2 |
| 3 | Tags | not equals | tag3 |

Group these conditions with **AND** logic. All three must be true, so none of those tags is present.

#### Using regex for tag matching

As an alternative to multiple conditions, you can use regex to match several tags in one condition. If you enable regex, the pattern matches against the **full raw tag string** (for example `cross-seed, noHL, racing`), not each tag on its own.

For example, to exclude torrents tagged with `tag1` or `tag2`, use a single condition:

- Field: `Tags`
- Toggle: `IF NOT` (negate the match)
- Operator: `matches regex`
- Value: `(^|,\s*)(tag1|tag2)(\s*,|$)`

qui evaluates the regex against the raw tags string. The delimiter-aware pattern prevents `tag1` from matching `tag10`. The `IF NOT` toggle negates the result. The condition evaluates to true only for torrents that have neither tag.

### Live impact preview and dry-run

When you edit workflows, qui provides immediate feedback for delete, category, and tag workflows:

- When conditions and actions change, the **Live impact preview** in the workflow dialog updates.
- It shows the current **impacted count** and a preview list of matching torrents.
- For category and tag rules, the preview summary splits direct matches and cross-seed expansions.
- For delete rules, the **Live impact preview** counts and lists only the torrents the rule deletes now. When torrents wait, it adds one sentence under the list, such as "2 torrents have not been unregistered long enough, so this rule does not delete them yet." It does not list the waiting torrents.
- The save or enable confirmation dialog for a delete rule shows both counts, and shows the waiting count instead of "No torrents currently match" when nothing deletes now. It lists the torrents that delete now first, then the waiting torrents, in one list. When torrents wait, a **Deletes** column shows **Now**, **After \<date and time\>**, or **When the tracker answers unregistered** (the wait is over, but the tracker does not answer unregistered now). Its CSV export holds every row and a **Deletes** column (`Now` or the ISO time).
- A delete dry run writes a "Waiting to delete" line with the waiting count to the activity log next to the delete line. "No match" appears only when nothing matches or waits.

When you save an enabled delete, category, or tag workflow in the workflow dialog, qui opens a confirmation dialog that loads the same preview. In the workflow list, this dialog opens when you flip the switch. While the preview loads, select **Save without preview** in the editor or **Enable without preview** in the workflow list. If the preview fails, you can still select **Save Rule** or **Enable Rule**. If **Dry run** is off, an enabled workflow acts on every matching torrent on its next run. If **Dry run** is on, the workflow writes the result to automation activity and does not change the torrents.

To run a dry-run immediately without waiting for interval execution:

- **Workflow dialog:** `Dry-run now`
- **Workflow list menu:** `Run dry-run now`

A dry-run executes the current workflow configuration as a simulation and writes results to automation activity.
A dry-run reports the same torrents as the live impact preview, because it deletes nothing.
Dry-run rules and live rules run in separate passes, so a dry run does not see what live rules do in the same cycle.

No-match behavior:

- If nothing matches, manual dry-runs log a `dry_run_no_match` summary row.
- To avoid event noise, scheduled dry-run rules do **not** log no-match rows.

### Run a workflow now

To apply the actions of one saved workflow without a wait for its interval, use one of these controls:

- **Workflow list menu:** `Run now`
- **Workflow dialog:** `Run now`. The button shows only for a saved workflow. It runs the saved version, not the unsaved changes in the dialog.

qui then shows a confirmation dialog with the name and the actions of the workflow. Nothing changes until you click **Run now** in that dialog.

- The run applies the actions to the torrents that match at that moment. It writes the same activity rows as a scheduled run.
- If you close the page or lose the connection during a live run, the run continues until it ends. A dry run stops.
- A disabled workflow also runs. It stays disabled after the run.
- If the workflow is set to dry-run, the run is a simulation and writes dry-run activity rows.
- After a delete rule with a Free Space condition deletes files, the same kind of rule waits 5 minutes before it deletes again. A manual run obeys this wait too.
- If at least one torrent matches the trackers of the workflow, the next scheduled run of the workflow comes one full interval after the manual run. If no torrent matches, the schedule of the workflow does not change.
- Only one run applies actions on an instance at a time. If a scheduled run is in progress, qui shows "A run is in progress. Try again in a moment." If a manual run is in progress, the scheduled run skips that instance until its next check.

## Torrent sorting and scoring

By default, qui processes matched torrents oldest first. Set the **Torrent Priority** to control which torrents qui processes first. This priority setting affects actions such as **Delete** combined with **Free Space**, where priority decides which torrents qui removes first to free space.

### Priority types

| Type | Description |
| --- | --- |
| **Default**| Standard oldest-first priority. |
| **Simple** | Prioritize by one numeric, duration, or string field (for example `Size`, `Added Age`, `Name`) in ascending or descending order. |
| **Score** | Rule-based priority. qui scores torrents with custom rules and sorts them by total score, ascending or descending. |

### Score-based priority

Score-based priority ranks torrents by combined factors. You define **Score Rules**. Each rule evaluates the torrent and adds to its total score.

Available score rule types:
- **Field Multiplier**: Extracts a numeric value from the torrent (such as `Size` or `Time Active`), multiplies it by a configured multiplier, and adds the result to the score.
- **Conditional**: Evaluates a standard query condition (see [Query builder](#query-builder)). If the condition is true, qui adds a static value to the score.

In a Global workflow, a **Conditional** score rule can also test **Instance** to give torrents different priority scores on different instances.

qui processes torrents by their final score. The **Live impact preview** shows the computed scores.

## Tracker matching

You can also scope trackers with a **Tracker** condition, but the tracker pattern field remains available.
On qBittorrent 5.1 and newer, qui matches the pattern against every tracker domain on the torrent.

| Pattern | Example | Matches |
| --- | --- | --- |
| All | `*` | Every tracker |
| Exact | `tracker.example.com` | Only that domain |
| Glob | `*.example.com` | Subdomains |
| Suffix | `.example.com` | Domain and subdomains |

Separate multiple patterns with commas, semicolons, or pipes. All matching is case-insensitive.

## Grouping

Grouping allows an automation to treat related torrents as one unit for:

- **Group-aware conditions**: `GROUP_SIZE`, `IS_GROUPED`
- **Group expansion**: Apply an action to every torrent in the group, not only the matched torrent.
- **Strict matching**: Grouped expansion runs only when all members satisfy the action conditions.

### Group-scoped condition fields

You can scope `GROUP_SIZE` and `IS_GROUPED` per condition row:

- If you want explicit per-row grouping, set `groupId` on each `GROUP_SIZE` / `IS_GROUPED` condition.
- If a grouped condition row has no `groupId`, qui uses `conditions.grouping.defaultGroupId`.
- If no default is configured, legacy unscoped grouped conditions fall back to `cross_seed_content_save_path`.

Multiple grouped conditions can then live in the same workflow, each with a different grouping strategy.

### Action expansion

Some actions accept a `groupId`. When you set `groupId` on an action, qui expands the action to all torrents in that group.

Group expansion uses strict semantics:

- Every member in the expanded group must satisfy the action condition checks for that rule.
- If any member fails or qui cannot resolve the group, qui skips the entire grouped action.
- If `groupId` is set, there is no "trigger-only fallback".
- qui leaves out a member that the same run deletes, and applies the action to the other members. The deleted member still counts for the strict check.

Built-in group IDs:

- `cross_seed_content_path`: Same Content Path (normalized)
- `cross_seed_content_save_path`: Same Content Path + Save Path (normalized)
- `release_item`: Same Content Type + Effective Name
- `tracker_release_item`: Same Tracker + Content Type + Effective Name
- `hardlink_signature`: Same physical file set signature (requires local filesystem access)

### Custom groups (advanced)

Rules can define custom groups via `conditions.grouping.groups[]` with:

- `id`: string
- `keys`: list of key names combined to form the group key

Supported keys:

- `contentPath`, `savePath`, `effectiveName`, `contentType`, `tracker`
- `rlsSource`, `rlsResolution`, `rlsCodec`, `rlsHDR`, `rlsAudio`, `rlsChannels`, `rlsGroup`
- `hardlinkSignature`

For content-path-based grouping where `Content Path == Save Path` (ambiguous), you can set the policy below. The delete, category, and move actions apply it when they expand to the group. The Group Size and Is Grouped conditions ignore it.

- `ambiguousPolicy: "verify_overlap"` (default for cross-seed groups) with `minFileOverlapPercent` (default `90`)
- `ambiguousPolicy: "skip"`

## Actions

You can combine actions, except Delete. Delete must be standalone.

All actions of a workflow use the same condition. qui does not save a workflow if two of its enabled actions have different conditions, and the error names the two actions. An Auto Management action counts as enabled also when it turns the mode off. To run an action on a different condition, make a second workflow.

A workflow that an earlier version of qui saved with different conditions continues to run as saved. You can still rename it, switch it on and off, reorder it, and run it. A change to its actions or conditions must leave one condition. When you open such a workflow in the editor, a warning shows below the conditions. If you save in the editor, every enabled action gets the condition that the editor shows. To keep the other conditions, make one workflow for each condition before you save.

The editor does not show a disabled action. When you save in the editor, qui keeps each disabled action as saved, with its own condition. If you add Delete in the editor, the save removes the disabled tag actions. qui does not save Delete together with a tag action, also when the tag action is disabled.

### Speed limits

Set upload or download limits. Each field supports these modes:

| Mode | Value | Description |
| --- | --- | --- |
| No change | - | Do not change this field |
| Unlimited | 0 | Remove speed limit (qBittorrent treats 0 as unlimited) |
| Custom | >0 | Specific limit in KiB/s or MiB/s |

qui applies limits in batches.

### Share limits

Set ratio limits or seeding time limits. Each field supports these modes:

| Mode | Value | Description |
| --- | --- | --- |
| No change | - | Do not change this field |
| Use global | -2 | Follow qBittorrent's global share settings |
| Unlimited | -1 | No limit for this field |
| Custom | >=0 | Specific value (ratio as decimal, time in minutes) |

When a torrent reaches any enabled limit, it stops seeding.

#### Share limit action (Web API 2.15.1+)

If the qBittorrent Web API is **2.15.1** or newer, the torrent share limit dialog and automation workflows show **When limits are reached**. When a torrent reaches its ratio, seeding time, or inactive seeding limit, this setting controls what happens. qui stores and sends the **string enum names** that qBittorrent expects for `setShareLimits` (Qt meta-object names, not numeric codes):

| Option | Value (`shareLimitAction`) | Description |
| --- | --- | --- |
| Default (use global) | omit or `default` | Follow qBittorrent's global setting |
| Stop torrent | `Stop` | Pause the torrent |
| Remove torrent | `Remove` | Remove from client, keep files |
| Remove with content | `RemoveWithContent` | Remove from client and delete files |
| Enable super seeding | `EnableSuperSeeding` | Switch to super seeding mode |

#### Share limits matching mode (Web API 2.16.0+)

**Limits matching mode** (match **any** limit or **all** limits) is a separate Web API capability and requires **2.16.0** or newer. If you run older 5.2 builds that expose only **2.15.1**, qui shows the action above but hides this control until you upgrade qBittorrent. Values use **string enum names** for `setShareLimits`:

| Option | Value (`shareLimitsMode`) | Description |
| --- | --- | --- |
| Default (use global) | omit or `default` | Follow qBittorrent's global setting |
| Match any limit | `MatchAny` | Trigger when any single limit is reached |
| Match all limits | `MatchAll` | Trigger only when all limits are reached |

If the instance does not report the required Web API version, qui hides these options (see [qBittorrent Version Compatibility](../advanced/compatibility.md)). Ratio and seeding time limits above still apply on older instances. qui gates only the extra controls.

If the connected qBittorrent instance supports these fields, they appear in the torrent share limit dialog and the automation workflow editor. On older instances, qui hides the fields and sends only the classic ratio and seeding time limits.

### Pause

Pause matching torrents. qui pauses only torrents that are not already stopped.

### Resume

Resume matching torrents. qui resumes only torrents that are not already running.

An enabled workflow cannot use Pause and Resume together, because each run would stop the running torrents and start the stopped ones. If you already have such a workflow, it keeps running until you edit it or turn it off.

### Force recheck

Force recheck matching torrents.

- Triggers a qBittorrent recheck for matched torrents.
- You can combine this action with other actions.

### Force reannounce

Force reannounce matching torrents.

- Triggers an immediate tracker reannounce for matched torrents.
- You can combine this action with other actions.

### Delete

Remove torrents from qBittorrent. **Delete must be standalone.** You cannot combine it with other actions.

| Mode | Description |
| --- | --- |
| `delete` | Remove from client, keep files |
| `deleteWithFiles` | Remove with files |
| `deleteWithFilesPreserveCrossSeeds` | Remove files when no other torrent shares them. For shared files, [the whole group must match and one torrent must cover every shared file](#how-preserve-cross-seeds-works). |
| `deleteWithFilesIncludeCrossSeeds` | Remove files and also delete all cross-seeded torrents sharing the same files |

Delete skips a torrent while qBittorrent checks it, because the progress of the torrent is not correct until the check ends. qui still deletes a checking torrent that another match pulls in, such as a cross-seed in `deleteWithFilesIncludeCrossSeeds` mode.

#### Unregistered wait

Delete rules reading `Unregistered` wait before deleting so a tracker mistake does not remove healthy torrents. The wait covers deletes only. Tag, pause, category, and other actions on `Unregistered is true` still run on the first match because you can undo them.

| **Unregistered for at least** (`unregisteredWaitSeconds`) | Behavior |
| --- | --- |
| Unset (default) | 2 days (`172800` whole seconds) |
| `0` | Off; deletes on the first match |
| Range | 0 to 365 days (`31536000`); qui refuses other values |

The editor shows **Unregistered for at least** (hours or days, set to 2 days) only for rules reading **Unregistered**, **State** with `unregistered` (an older stored form), or a conditional score rule using either. It locks **Unregistered for at least** at 2 days for rules using **State** with `unregistered`; change the condition to **Unregistered** to set another wait. Existing rules wait 2 days. Rules on other fields only (ratio, tags, raw Tracker message) do not wait.

A delete rule on **Tracker message** or **Tracker status** alone, for example `Tracker message contains unregistered`, reads the raw tracker answer and gets no wait: it deletes on the first match. When an `AND` joins such a condition with **Unregistered**, the rule waits for the Unregistered condition. The editor shows a hint under each such condition of a delete rule. To get the wait, use **Unregistered**.

- **Unregistered since:** qui stores in its database when it first sees a torrent as unregistered. Restarts of qui or qBittorrent and tracker downtime do not move it. It starts over when a tracker works again (DHT, PeX, and LSD do not count), the torrent stops, you edit its trackers in qui or through the [reverse proxy](./reverse-proxy.md), or it leaves the client. A stop in qui or through the reverse proxy counts at once. A stop in another app counts only when qui's tracker read, every 60 seconds, sees the torrent stopped: if the torrent starts again before that read, qui keeps the old time. To start the wait over for sure, stop the torrent in qui or through the reverse proxy.
- **Live check:** Past its wait, a torrent whose tracker is down waits until the tracker answers unregistered again. Before a live delete, qui re-reads those trackers from qBittorrent and keeps working torrents. If that read fails, qui skips those deletes until the next run; other delete rules (ratio) still delete.
- **Stopped torrents and startup:** Stopped torrents never become due because qBittorrent forgets tracker answers on stop, so a pause rule stops delete rules from deleting them. After startup, rules with a wait above 0 skip an instance until its first tracker health pass loads stored times (about a minute); the preview says to try again in a minute.
- **Conditions and other rules:** A rule deletes for `Unregistered` only when it matches both with **Unregistered since** set and after the wait with a live unregistered answer. `Unregistered is not true` keeps waiting torrents; an `OR` matching another condition deletes at once. Another delete rule (ratio below 1) or a **Delete trigger** past its wait pulling in a cross-seed, hardlink copy, or group member still deletes a waiting torrent. All-or-none group deletes (`atomic: "all"`, keep-files with `groupId`) hold while one member waits.
- **Manual deletes:** The wait does not cover a delete from the torrent list or the details panel. The delete dialog warns when the selection holds torrents that qui first saw as unregistered less than 2 days ago, with their count, the earliest time, and their trackers. The 2 days are fixed and count from when qui first saw the verdict, so after the upgrade to the version with the wait, they count from its first run. The warning never blocks the delete.

The activity log gets a **Wait started** line when a live run of an enabled delete rule finds torrents that start to wait, and a **Wait ended** line when waiting torrents lose their unregistered time, with the count for each rule and the cause: the torrent stopped, or a tracker works again or its trackers were edited. A line for one torrent names it. A line for more torrents counts them and lists them when you open it. A tracker outage or a restart of qui does not report the same torrents again. A torrent that is gone, deleted, or no longer matches the rule leaves the wait with no line.

For a rule with **Notify** on, the **Automations actions applied** notification also reports the torrents that start to wait: their count, the rule and its wait, the trackers with the most torrents, and up to 3 names. qui sends it when they start to wait, and not again while they wait or when they leave the wait.

When a rule on **Unregistered** deletes a torrent that is unregistered, its activity row and its log line show what qui knows of since when it saw the torrent as unregistered, and the host, status, and message of the tracker that said so, with URLs and the announce passkey removed from the message. A cross-seed, hardlink copy, or group member that the rule deletes with it shows none of this.

In the modes `deleteWithFilesPreserveCrossSeeds` and `deleteWithFilesIncludeCrossSeeds`, qui also checks the other active instances with local filesystem access. Two instances can save into one folder on one disk. If a torrent on another instance uses the same file on disk as the torrent that the rule deletes, qui removes the torrent and keeps the files. In include mode, qui keeps the files of the whole group. A rule never deletes a torrent on another instance.

If an instance with local filesystem access is offline, qui cannot check it. These two modes then keep the files of each torrent that they delete, and the log names the offline instance. qui ignores an instance that you turned off in qui. `deleteWithFiles` does not check other instances. The [Cross-Seed overview](./cross-seed/overview.md) tells what qui finds across instances and what it misses.

In a live run, if a delete depends on hardlink data and the hardlinks changed or can't be read when qui checks them again, qui skips the delete for that run and decides again on the next one. A dry run does not check them again. See [Unknown scope and safety behavior](#unknown-scope-and-safety-behavior).

**Optional grouping (advanced):**

Delete actions can specify a `groupId` to expand the deletion to all torrents in that group.

- If you want "remove from client" to be cross-seed aware, use `groupId` for `delete` (keep files).
- If you set `groupId`, a keep-files delete is strict all-or-none. If any group member does not satisfy the rule conditions, qui removes nothing in that group.

**Include cross-seeds mode behavior:**

When a torrent matches the rule, qui finds other torrents that point to the same downloaded files (cross-seeds and duplicates) and deletes them together. Use this mode to remove content and all its cross-seeded copies at once.

- **Safe expansion**: If qui cannot determine that another torrent uses the same files, qui does not include it in the deletion.
- **File lists decide, not paths**: qui includes a candidate only when at least 90% of the smaller torrent's bytes use the same file locations. A torrent that shares only the folder, such as a pack with a top folder named `Season 2`, keeps its files and stays in the client. If overlap is above zero but below 90%, qui skips the entire deletion group.
- **Safety-first**: If the file check cannot complete for any reason, qui skips the entire group to prevent broken torrents.
- **Preview**: The delete preview shows all torrents that qui deletes in simulation, with cross-seeds marked.

**Include hardlinked copies:**

If you enable "Include hardlinked copies" (available only with `deleteWithFilesIncludeCrossSeeds` mode), qui also deletes torrents that share the same physical files through hardlinks, even when their Content Paths differ.

qui follows both hardlinks and shared file paths until it finds every affected torrent. If a hardlinked episode shares its path with a season pack, qui includes the pack and its other cross-seeds. If a file check fails, qui skips the entire deletion group.

- **Requires**: You must enable Local file access on the instance. The option is not available on a [remote instance](./ssh-access.md).
- **Safe scope**: qui includes only hardlinks fully contained within qBittorrent's torrent set. qui never follows hardlinks to files outside qBittorrent (for example, your media library).
- **Preview**: The preview marks hardlink-expanded torrents as "Cross-seed (hardlinked)".
- **Free Space projection**: If you use Free Space conditions, qui deduplicates hardlink groups in the space projection. Torrents that share the same physical files count once.

If qBittorrent holds hardlinked copies of content in different locations and you want to remove all copies together, use this mode.

### Tag

Manage tags on torrents. You can add multiple Tag actions in one workflow.

| Mode | Description |
| --- | --- |
| `full` | Add to matches, remove from non-matches (smart toggle) |
| `add` | Only add to matches |
| `remove` | Only remove from matches |

:::note
`mode: remove` removes tags from torrents that match the tag action condition. It does not remove from non-matches.
:::

qui evaluates `mode: full` within the rule's scope for that run (enabled rule, tracker pattern match, and run eligibility). It is not a client-wide sweep by itself.

Options:

- **Managed / Replace in Client**: `Managed` (default) applies per-torrent add/remove diffs only. `Replace in client` deletes managed tags from qBittorrent first, then reapplies them to current matches.
- **Use tracker name as tag**: Derive the tag from the tracker domain.
- **Use display name**: Use the [tracker customization](./tracker-customizations.md) display name instead of the raw domain.
- **Include affected cross-seeds**: Apply the tag decision to the cross-seeds of each matching torrent: the torrents that use any of the same files on disk. A tag added to or removed from one copy reaches every copy. In `full` mode, a copy that still matches keeps the tag on all its cross-seeds, even when a sibling no longer matches. This option is not available with **Use tracker name as tag**, because cross-seeds sit on different trackers.

Behavior reference:

| Configuration | Behavior |
| --- | --- |
| `mode: full` + `Managed` | Adds/removes tag for torrents this rule evaluates. No client-wide reset. |
| `mode: full` + `Replace in client` | Deletes selected tag(s) client-wide first, then re-adds only current matches. |

If you see repeated activity such as `+tag=696` on every run, you likely enabled **Replace in client** for that tag action.

Quick troubleshooting:

1. Look in the logs for `automations: deleted managed tags from client before retagging`.
2. In the Automations UI, open enabled rules and look for "Replace in client" on any tag action.
3. Make sure that the activity entry's rule list matches the expected rule.

### Category

Move torrents to a different category. Select **Uncategorized** to remove their category.

Options:

- **Include affected cross-seeds**: Also move the torrents that use any of the same files on disk.
- **Group ID (advanced)**: Expand category changes to all torrents in the specified group (see [Grouping](#grouping)). If set, this option takes precedence over "Include affected cross-seeds".
- **Strict grouped matching**: If you set `groupId`, category expansion applies only when all group members satisfy the category rule checks.
- **Torrents the run deletes**: Cross-seed and group expansion leave out a torrent that the same run deletes.
- **Skip if cross-seed exists in categories**: If another cross-seed is in a protected category, prevent the move.

### Move

Move torrents to a different path on disk. If AutoTMM is off, use this action to move content.

Options:
- **Group ID (advanced)**: Expand moves to all torrents in the specified group (see [Grouping](#grouping)). qui resolves the move path for the matched torrent and applies it to the whole group. If a torrent outside the group shares a file with a group member, qui skips the move.
- **Strict grouped matching**: If you set `groupId`, move expansion is all-or-none. Every member must satisfy the move rule checks.
- **Torrents the run deletes**: Cross-seed and group expansion leave out a torrent that the same run deletes.
- **Skip if cross-seeds don't match the rule's conditions**: If the torrent has cross-seeds that do not match the rule's conditions, skip the move. If **Group ID** is set, qui ignores this option.

#### Move path templates

qui evaluates the move path as a **Go template** for each torrent. Use a fixed path (for example `/data/archive`) or template actions to build paths from torrent properties.

The path must be absolute on the machine that runs qBittorrent, for example `/data/archive`, `D:\Archive` or `\\nas\media`. qBittorrent resolves a relative path against its own working directory and default save path, so the move fails or repeats on every run.

When you save an enabled rule or start a dry run, qui renders the path for a sample torrent whose name and category are `sample` and whose tracker is `tracker`. For the sample, `.CategorySavePath` is `/data/sample` and `.DefaultSavePath` is `/data`. It rejects the rule if the template is invalid or the result is relative. A template that renders nothing for the sample, such as `{{ if eq .Category "tv" }}/data/tv{{ end }}`, is accepted. When the rule runs, qui skips the move for any torrent whose path renders empty or relative, and logs a warning for a relative path.

**Available template variables.** A **path segment** is a folder name on its own, so it needs a root in front of it, as in `/data/{{ .Category }}`. An **absolute path** already names a location and works on its own. The path qui sends to qBittorrent must be absolute either way.

| Variable | Kind | Description |
| --- | --- | --- |
| `.Name` | Path segment | Torrent display name |
| `.Hash` | Path segment | Info hash |
| `.Category` | Path segment | qBittorrent category. A subcategory contains a `/`, so `tv/anime` renders as two folders. |
| `.IsolationFolderName` | Path segment | `<sanitized name>--<short hash>`, the name of the isolation folder that cross-seed uses when the plain name is taken. qui cuts a long name to 245 bytes. The short hash is the first 8 characters of the info hash. Use `{{ sanitize .Name }}` for the name without the hash. |
| `.Tracker` | Path segment | Tracker display name from [Tracker Customizations](./tracker-customizations.md), otherwise the tracker domain |
| `.CategorySavePath` | Absolute path | The save path qBittorrent uses for the torrent's category with Automatic Torrent Management. See [Category save path](#category-save-path). |
| `.DefaultSavePath` | Absolute path | qBittorrent's default save path, from its settings |

**Template function:**

| Function | Description |
| --- | --- |
| `sanitize` | Makes a string safe for use as a path segment (removes invalid characters). Use it for user-controlled values such as names, for example `{{ sanitize .Name }}`. |

**Examples:**

- Fixed path (no template actions): `/data/archive`
- By category: `/data/{{.Category}}` → for example `/data/movies`
- By name (safe for paths): `/data/{{ sanitize .Name }}`
- By isolation folder: `/data/{{.IsolationFolderName}}`
- By tracker: `/data/{{.Tracker}}`
- Under the category's save path: `{{.CategorySavePath}}/done`
- Under the default save path: `{{.DefaultSavePath}}/archive`

#### Category save path

`.CategorySavePath` follows the same rules as qBittorrent's Automatic Torrent Management:

- No category: the default save path from qBittorrent's settings.
- Category with an absolute save path: that path.
- Category with a relative save path: the default save path, then that path. For example, `shows` becomes `/downloads/shows`.
- Category with no save path: the default save path, then the category name. For example, `music` becomes `/downloads/music`.
- Subcategory with no save path, such as `tv/anime`: this depends on the qBittorrent version.
  - qBittorrent 5.2 and later, or 5.0 and 5.1 with subcategories turned on: the parent category's save path, then the last part of the name. If `tv` saves to `/media/tv`, `tv/anime` becomes `/media/tv/anime`.
  - qBittorrent 4.x, or 5.0 and 5.1 with subcategories turned off: the default save path, then the full name: `/downloads/tv/anime`.

qBittorrent changes some characters when it turns a category name into a folder name, and the rule changed in qBittorrent 5.3. Before 5.3, it replaces each run of `:?"*<>|` with a space. From 5.3, it replaces each run of reserved characters with `_`, and the reserved characters depend on the platform qBittorrent was built for. qui uses the rule of the instance's qBittorrent. See [Category folders](../advanced/compatibility.md#category-folders).

Neither variable ends with a separator, so write `{{.CategorySavePath}}/done`. Some qBittorrent versions report save paths with a trailing `/`, and qui drops it. A bare root such as `/` stays as it is.

If the torrent's category no longer exists in qBittorrent, a template that uses `.CategorySavePath` can't resolve, and qui skips the move or export for that torrent. `.DefaultSavePath` doesn't depend on the category, so a template that uses only `.DefaultSavePath` still resolves.

### Auto management

Enable or disable qBittorrent's Automatic Torrent Management (AutoTMM) on matching torrents.

In JSON, `enabled` is the AutoTMM value that the action sets. `true` enables AutoTMM on matching torrents, and `false` disables it. The action runs when the `autoManagement` key is present, even when `enabled` is `false`.

```json
{
  "name": "Disable AutoTMM on cross-seeds",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "autoManagement": {
      "enabled": false,
      "condition": { "field": "CATEGORY", "operator": "ENDS_WITH", "value": ".cross" }
    }
  }
}
```

When AutoTMM is on, qBittorrent moves torrents to the save path configured for their category. When AutoTMM is off, you control save paths manually.

If multiple rules match the same torrent with Auto Management actions, the **last matching rule** (by sort order) wins.

### External Program

When torrents match the automation rule, run a configured external program. This action uses the programs from **Settings → External programs**.

| Field | Description |
| --- | --- |
| **Program** | Select from enabled external programs |

**Behavior:**

- The program runs asynchronously (fire-and-forget) and does not block automation processing.
- You can combine this action with other actions (speed limits, share limits, pause, tag, category).
- Only enabled programs appear in the dropdown.
- qui logs activity with the rule name, torrent details, and success or failure status.

:::note
To appear in the automation dropdown, the program must be enabled in **Settings → External programs**.
:::

:::note
When multiple rules match the same torrent with External Program actions enabled, the **last matching rule** (by sort order) determines which program executes for that torrent. Only one program runs per torrent per automation cycle.
:::

:::warning
The executable path of the program must be in the allowlist. Disabled programs and programs with forbidden paths do not run. qui rejects the execution attempt and logs the rejection in the activity log with the rule name and torrent details.
:::

**Use cases:**

- Run post-processing scripts when torrents complete.
- When conditions match, notify external systems (webhooks, notifications).
- Trigger media library scans after category changes.
- Run cleanup scripts for old or stalled torrents.

### Transfer to Instance

Move each matching torrent with its files to a different qBittorrent instance. The action starts a [Transfer](./transfers.md): qui copies the files that the target does not have, checks every piece or confirms both instances use the same files, adds the torrent on the target, and then removes, stops, or keeps the torrent on the source. Transfer needs qBittorrent 5.1 or newer on both instances.

The fields are **Target instance**, **Save path**, **Category**, **Tags**, **Move its cross-seeds too**, **After the Transfer**, **Leave the torrent stopped on the target**, and **Way**. [Transfers](./transfers.md#start-a-transfer) describes each field. Turn off **Move its cross-seeds too** to move only the torrents that the rule matches in that run. Any unmatched cross-seed stays on the source. In JSON, set `leaveCrossSeeds: true` to turn the switch off. A rule without this key moves the cross-seeds, as before. With **After the Transfer** set to **Stop the torrent on the source and keep it**, the source keeps the torrent, stopped, with its files. The save path accepts the [save path templates](#save-path-templates) of Export to Instance. A new **Transfer to Instance** action starts with **Category** set to **Same as on the source** and **Keep the tags of the source** on. In JSON, these are `categoryFromSource` and `tagsFromSource`; a rule without them uses only the category and tags of the rule, and a rule with `categoryFromSource: true` cannot also set `category`. **Keep the save path of the source** is `savePathFromSource` in JSON, and a rule with it cannot also set `savePath`. A save path of `{{ .CurrentSavePath }}` works the same way: each torrent of the Transfer, also a cross-seed in another folder, lands at its own save path of the source.

- You cannot combine it with Delete. In one run, a Delete action of another rule wins over the Transfer, and a Move action makes the Transfer wait.
- If an Export to Instance action sends the same torrent to a different instance, the Transfer waits. The Transfer also waits for the Export of a cross-seed that moves in the same Transfer. The Transfer starts in a later run, when that instance has the torrent. If the Export fails in each run, the Transfer does not start.
- A dry run lists the Transfers that the rule starts in a live run. It does not start them.
- Each Transfer shows on the **Transfers** page. The activity log of the rule shows when the Transfer started.
- With a [Transfer torrent](./transfers.md#transfer-torrent), the rule starts one Transfer for a set of cross-seeds that have the same files through hardlinks. It skips the other torrents of the set.

### Export to Instance

Export a torrent's `.torrent` file from the current instance and add it to a different qBittorrent instance. Use this action to migrate torrents between instances, for example from a seedbox to a local instance for long-term seeding.

The action assumes the data already exists on the target (moved with rclone, Quickdrop for Deluge, or another tool) and uses `skip_checking=true` by default. To move the files too, use [Transfer to Instance](#transfer-to-instance).

| Field | Description |
| --- | --- |
| **Target instance** | Destination qBittorrent instance (cannot be the same as source) |
| **Save path** | Save path on target instance (Go template supported, see below) |
| **Category** | Category to assign on target instance (dropdown from target's categories) |
| **Tags** | Tags to apply on target instance |
| **Skip checking** | Skip hash check on target (default: enabled) |
| **Paused** | Add torrent paused on target |
| **Content layout** | `Default`, `Original`, `Create subfolder`, or `Don't create subfolder`. In JSON, `contentLayout` is `Original`, `Subfolder`, or `NoSubfolder`. With `Default`, the JSON has no `contentLayout`, and the target instance uses its own default layout. |

**Behavior:**

- The export runs asynchronously and does not block automation processing.
- **You cannot combine it with Delete.** The API rejects rules that enable both export and delete.
- Duplicate detection: Before the export, qui looks for the torrent on the target instance and skips the export if found.
- After the add, qui verifies that the torrent appeared and is healthy. If that check fails, qui removes the torrent from the target so the next run can retry the transfer.
- With **Paused** on and **Skip checking** off, qui asks the target to check the files. The torrent runs only for that check and stops again. If the recheck request fails, or verification sees the check fail, qui removes the torrent and keeps its files. For a large torrent, Success means that the check started, not that it passed. If the check fails later, qui does not remove the torrent.
- The other three combinations of Paused and Skip checking send no recheck.
- qui does **not** export cross-seed group members. To export a group, chain the action with Category/Tag actions that use group expansion.
- qui logs activity with the rule name, torrent details, target instance, and success or failure status.
- Dry-run shows what qui exports in simulation, without a transfer.

:::note
When multiple rules match the same torrent with Export to Instance actions, the **last matching rule** (by sort order) determines the export configuration for that torrent. Only one export runs per torrent per automation cycle.
:::

#### Save path templates

The save path field supports Go templates, the same as the [Move action](#move-path-templates).

| Variable | Kind | Description |
| --- | --- | --- |
| `.Name` | Path segment | Torrent display name |
| `.Hash` | Path segment | Info hash |
| `.Category` | Path segment | qBittorrent category (on source instance). A subcategory contains a `/`. |
| `.IsolationFolderName` | Path segment | `<sanitized name>--<short hash>`, the name of the isolation folder that cross-seed uses when the plain name is taken. qui cuts a long name to 245 bytes. The short hash is the first 8 characters of the info hash. Use `{{ sanitize .Name }}` for the name without the hash. |
| `.Tracker` | Path segment | Tracker display name from [Tracker Customizations](./tracker-customizations.md), otherwise the tracker domain |
| `.CategorySavePath` | Absolute path | The torrent's [category save path](#category-save-path) on the source instance. If the target's folders differ, use a literal path. |
| `.DefaultSavePath` | Absolute path | The source instance's default save path |
| `.CurrentSavePath` | Absolute path | The torrent's save path on the source instance. Export only: in a Move path it would change after every move. The export waits for a later run while the torrent is moving, or when a Move action in the same run moves it. It does not wait for a category change or for auto management turned on in the same run: under Auto TMM those also move the files, and the export uses the old path. |

In a rule that moves the torrent, do not use Save Path or Content Path in the condition of an export that uses `.CurrentSavePath`. That export waits for the move, and it does not run by itself later. The next run checks the export condition again against the new save path. The condition no longer matches, and qui never exports the torrent.

| Function | Description |
| --- | --- |
| `sanitize` | Makes a string safe for use as a path segment (removes invalid characters). |

**Examples:**

- Fixed path: `/data/torrents`
- By category: `/data/{{.Category}}`
- By tracker: `/data/{{.Tracker}}`

If you set no save path but set a category, qui enables qBittorrent's Automatic Torrent Management so the target uses the category's configured path.

## Cross-seed awareness

Automations detect cross-seeded torrents (same content and files) and can handle them specially:

- **Detection**: Cross-seed condition fields use the same rule as **Filter Cross-Seeds**. A torrent is a cross-seed when it uses one of the same files on disk on the same instance. It is also a cross-seed when its name or release matches and its file sizes pair one to one. A torrent whose name or release matches is also a cross-seed when its files are hardlinks or reflinks of the source files. qui checks links only on an instance where it can read the files. Files that search ignores, such as `.nfo` and `.srt` files, do not count. Same-instance checks exclude the current torrent itself. A retitled upload counts as a release match when it has the same total size and the other release details match. An upload that numbers its episodes in another way counts under the same condition. A retitled upload with a different total size, for example one with an extra `.nfo` file, does not count.
- **Read errors**: If qui cannot read the instance list, the torrent list of another instance, or a file list, or cannot complete a filesystem check for a possible linked cross-seed, the cross-seed condition fields are unknown for that run. A condition on these fields does not match, also with **is false** or NOT. Thus a rule for torrents without cross-seeds does not act on a read error. qui tries again on the next run. A confirmed positive existence or seeding result stays known when another candidate cannot be checked. Cross-seed tags and action-group safety stay unknown until the checks complete.
- **Grouping**: Delete, move, category, and tag actions treat torrents that use any of the same files on disk as one group. This includes subtitles and other files that matching ignores, because deleting those files can break another torrent.
- **Torrent lookup errors**: If qui cannot load the current torrent snapshot for cross-seed checks, the automation run stops. Previews show an error.
- **Unknown groups**: A move, or a category or tag action with **Include affected cross-seeds**, skips a group when a file check cannot complete.
- **Nested save folders**: Automatic moves skip a group when its torrents have different save folders. Giving those torrents the same destination can separate their shared files.
- **Delete rules**:
  - If cross-seeds exist, use `deleteWithFilesPreserveCrossSeeds`. qui keeps the files when another torrent that shares them stays. When the whole group matches, qui needs one torrent that covers every shared file to remove the group.
  - Use `deleteWithFilesIncludeCrossSeeds` to delete matching torrents and all their cross-seeds together.
- **Category rules**: Enable "Include affected cross-seeds" to move related torrents together.
- **Blocking**: If cross-seeds are in protected categories, prevent category moves.

### Hardlink detection

The `HARDLINK_SCOPE` field lets automations tell apart torrents whose files are hardlinked into an external library (Sonarr, Radarr, and similar tools) and torrents that exist only within qBittorrent. This field serves as the foundation for safe "Remove Upgraded Torrents" automations.

#### How scope is determined

When an automation references `HARDLINK_SCOPE`, qui validates and inspects every file of every torrent in qBittorrent. qui ignores a priority-0 (`Do not download`) file that does not exist on disk. qui scans an existing priority-0 file like any other regular file. To keep partially selected torrents out of a hardlink rule, add the condition `Has Skipped Files` is `false`. For each regular file, qui extracts:

- The **inode** and **device ID**: These identify the file on disk.
- The **nlink count**: The total number of hardlinks to that inode, as the filesystem reports it.

qui counts how many unique file paths across the qBittorrent torrent set point to each inode. qui compares these two numbers to set the scope for each torrent:

| Scope | Condition | Meaning |
| --- | --- | --- |
| `none` | No file has `nlink > 1` | No hardlinks detected. |
| `torrents_only` | Some file is linked inside the torrent set, no file has outside links | Hardlinks exist, but only between torrents in qBittorrent. No external library links. |
| `outside_qbittorrent` | Some file has `nlink > uniquePathCount`, no file is linked inside the set | Something outside qBittorrent hardlinked the file, typically a Sonarr/Radarr library import. |
| `both` | Some file is linked inside the torrent set, some file also has outside links | Linked to other torrents *and* to an external location (for example, a cross-seeded library import). |

In conditions, two additional predicate values are available on top of the exact scopes above:

- `inside_qbittorrent` matches torrents linked to other torrents in the set, even when they are also linked outside (`torrents_only` or `both`).
- `outside_qbittorrent` as a condition value keeps its historical meaning. It matches any torrent with outside links (`outside_qbittorrent` or `both`).

With AND/OR groups and the "is not" operator, you can express every combination of the inside and outside link states.

:::note
`HARDLINK_SCOPE` reflects only hardlink metadata. qui detects cross-seeds separately with ContentPath matching. A torrent can have `HARDLINK_SCOPE = none` and still be cross-seeded.
:::

#### Unknown scope and safety behavior

If path validation or file inspection fails for **any remaining** file, the torrent receives no scope entry. Causes include invalid paths, missing permissions, and inaccessible storage. All `HARDLINK_SCOPE` conditions evaluate to `false` for that torrent, regardless of the operator or value. This safety measure prevents unintended deletion of torrents that qui cannot fully inspect.

The NOT toggle cannot turn unknown data into a match, including through nested condition groups. This also applies to `HARDLINK_SCOPE_CROSS` and `HAS_MISSING_FILES`. Negation still inverts comparisons against known values.

Before deletion, qui reads the files again for rules that use hardlink data. If scope is unknown or changes, qui holds the deletion, even if another branch of an OR group matches.

To diagnose this issue, enable debug logging and check for the "hardlink index built" log message, which reports an `inaccessible` count.

#### How current the scope is

qui keeps the hardlink data of each instance for up to 10 minutes. Rules, previews, and dry runs on that instance share it.

- When a torrent is added, removed, or moved, qui reads that torrent and the torrents that share its files again at the next rule run.
- A change only on disk, such as a library file that Sonarr or Radarr deletes after an upgrade, shows when qui reads all torrents again. That happens at the first rule run after the data is 10 minutes old. With the default interval of 15 minutes, every run reads all torrents again. Rules with shorter intervals, previews, and dry runs on the same instance can add up to 10 minutes.
- qui reuses a file list from qBittorrent until qBittorrent reports a new size or a new root folder for the torrent, and for at most 24 hours. A rename of the root folder, or of the file of a single-file torrent, shows when qui reads all torrents again. A rename of a file inside a folder, made outside qui and the qui proxy, changes neither value. After such a rename, the scope of that torrent can stay unknown or wrong for up to 24 hours. A rename made in qui or through the qui proxy refreshes the file list at once. The scope changes when qui reads all torrents again.

The check before deletion (see above) reads the files of the torrent again and holds any torrent whose scope changed. For `HARDLINK_SCOPE_CROSS`, it does not read the files of other instances again. A change on another instance shows when qui reads all torrents again.

#### Docker volume requirements

For hardlink scope detection to work in Docker:

1. **Paths must match exactly.** qui must read files at the exact paths qBittorrent reports. If qBittorrent reports a save path of `/data/torrents/radarr/`, qui must have access to `/data/torrents/radarr/` inside its container.

2. **Same underlying storage.** Both containers must share the same host mount so that inode numbers stay consistent. If qui and qBittorrent access the same files through different host mounts or different bind-mount configurations, inode numbers can differ.

3. **Single mount, not subdivided.** Mount the common parent directory instead of individual subdirectories. For example, if your data lives under `/mnt/media/data` on the host:

```yaml
services:
  qui:
    volumes:
      - /home/user/docker/qui:/config
      - /mnt/media/data:/data # single mount covering both torrents and library
```

Do not mount both `/mnt/media/data/torrents:/data/torrents` **and** `/mnt/media/data:/data`. Overlapping mounts cause inconsistent inode visibility. Use one mount at the common parent.

#### Filesystem limitations

Hardlink scope detection depends on the kernel reporting accurate `nlink` values in stat results. Some filesystems do not report accurate values:

- **FUSE-based filesystems** (sshfs, mergerfs, rclone mount) can report `nlink = 1` for all files, regardless of the actual hardlink count.
- **Some NAS appliance filesystems** and **overlay filesystems** (overlayfs) behave the same way.
- **Network filesystems** (NFS, CIFS/SMB) usually report accurate `nlink` values, but behavior varies by server.

On filesystems that always report `nlink = 1` (FUSE, affected NAS appliances, and overlayfs), every torrent appears to have scope `none`. qui has no workaround for this kernel and filesystem limitation.

On a Linux CIFS/SMB mount, the kernel SMB client sets a file's link count to 1 when a program opens it and keeps that cached value while the file stays open. qBittorrent keeps the files it seeds open. On Linux, qui asks the server for the current link count on every read with a forced-sync stat (the same as `stat --cached=never`). This applies to both CIFS/SMB and NFS mounts, so qui still reads the true link count of an open file. Because each read goes to the server, building hardlink scope can take longer on CIFS/SMB and NFS mounts than on a local disk. On a local disk, this adds no extra cost. On a Linux kernel older than 4.11, or in a container that blocks the `statx` call, qui reads the cached link count instead, which can show 1 for an open file on a CIFS/SMB mount.

To check your filesystem by hand, run `stat --cached=never` (a GNU coreutils option) on a file with hardlinks and read the "Links" count. A plain `stat` on a file that qBittorrent has open can show 1 on a Linux CIFS/SMB mount, even when your media library still hardlinks it.

Hardlink scope does not detect reflinks (also called block clones). A reflink is a separate file with its own inode. Cloning does not raise its `nlink` count, even when the file shares its data with another file. A torrent whose files reach your library only through reflinks therefore gets scope `none`, and a "Remove Upgraded Torrents" rule can delete it. Tools such as `cp --reflink`, `fclones dedupe`, and ZFS block cloning make reflinks. Torrents that qui adds in [reflink mode](./cross-seed/hardlink-mode.md#reflink-mode-alternative) also get scope `none`. If your rules depend on `HARDLINK_SCOPE`, use hardlinks for the library link. For example, use `fclones link` instead of `fclones dedupe`.

Hardlinks cannot span different filesystems. If your torrent data and media library live on separate filesystems, or on Docker volumes with different host paths, Sonarr and Radarr copy files instead. Scope detection then finds nothing.

#### Example: Remove Upgraded Torrents

This automation deletes torrents that Sonarr/Radarr replaced with an upgrade. It targets torrents whose library hardlink no longer exists (the arr removed or re-linked it during the upgrade). The rule also requires at least 7 days of seeding time and a category that matches your arr categories.

:::tip
Use `HARDLINK_SCOPE` with `NOT_EQUAL` to `outside_qbittorrent` rather than `EQUAL` to `none`. Torrents with scope `torrents_only` (cross-seeded but not in a library) then stay eligible for cleanup, and any torrent still linked into your media library stays protected.
:::

```json
{
  "name": "Remove Upgraded Torrents",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "delete": {
      "enabled": true,
      "mode": "deleteWithFilesPreserveCrossSeeds",
      "condition": {
        "operator": "AND",
        "conditions": [
          {
            "operator": "OR",
            "conditions": [
              { "field": "CATEGORY", "operator": "EQUAL", "value": "radarr" },
              {
                "field": "CATEGORY",
                "operator": "EQUAL",
                "value": "radarr.cross"
              },
              {
                "field": "CATEGORY",
                "operator": "EQUAL",
                "value": "tv-sonarr"
              },
              {
                "field": "CATEGORY",
                "operator": "EQUAL",
                "value": "tv-sonarr.cross"
              }
            ]
          },
          {
            "field": "HARDLINK_SCOPE",
            "operator": "NOT_EQUAL",
            "value": "outside_qbittorrent"
          },
          {
            "field": "SEEDING_TIME",
            "operator": "GREATER_THAN_OR_EQUAL",
            "value": "604800"
          }
        ]
      }
    }
  }
}
```

When Sonarr or Radarr upgrades a release, it removes the old library hardlink. The old torrent's files then have `nlink == 1` (scope `none`) or link only to other torrents (scope `torrents_only`). In both cases, the scope is not `outside_qbittorrent`. The automation matches and deletes the torrent once the torrent meets the seeding time requirement.

If the automation matches torrents that you expect to stay protected, make sure that:

1. qui can access all torrent files at the paths qBittorrent reports (the debug log lists inaccessible files).
2. Your filesystem reports accurate nlink values (`stat <file>` shows Links > 1 for hardlinked files).
3. Your Docker volume mounts do not overlap or subdivide storage in a way that breaks inode consistency.

### Cross-instance hardlink detection

The `HARDLINK_SCOPE_CROSS` field extends hardlink detection across **all** configured qBittorrent instances. While `HARDLINK_SCOPE` considers only torrents within one instance, `HARDLINK_SCOPE_CROSS` accounts for hardlinks to files managed by any instance with local filesystem access enabled.

Use this field in multi-instance setups where cross-seeds are hardlinked across instances. Without cross-instance awareness, those hardlinks appear as `outside_qbittorrent` even though they point to files managed by another qBittorrent instance.

#### Scope values

| Scope | Meaning |
| --- | --- |
| `none` | No hardlinks detected. |
| `torrents_only` | All hardlinks are accounted for across all qBittorrent instances. |
| `outside_qbittorrent` | Hardlinks exist to files outside all qBittorrent instances. |
| `both` | Hardlinks exist to other torrents across instances and to files outside all instances. |

The condition values `inside_qbittorrent` and `outside_qbittorrent` also match `both`, as they do for `HARDLINK_SCOPE`.

#### Combining with HARDLINK_SCOPE

If you use both fields together, you can distinguish cross-instance hardlinks from truly external links:

| Combination | Interpretation |
| --- | --- |
| `HARDLINK_SCOPE = outside_qbittorrent` AND `HARDLINK_SCOPE_CROSS = torrents_only` | Hardlinks point to other qBittorrent instances only (cross-seeds). No media library copy. |
| `HARDLINK_SCOPE = outside_qbittorrent` AND `HARDLINK_SCOPE_CROSS = outside_qbittorrent` | Hardlinks point outside all instances, typically a media library import. |
| `HARDLINK_SCOPE = torrents_only` | All hardlinks within this instance. `HARDLINK_SCOPE_CROSS` will also be `torrents_only`. |

#### Prerequisites

`HARDLINK_SCOPE_CROSS` requires:

1. **Local file access** enabled on **all** instances whose files you want considered. qui skips instances without this access. Their files are not scanned, and unresolved hardlinks show as `outside_qbittorrent`.
2. **Same filesystem** across all instances. Hardlinks cannot cross filesystem boundaries.
3. **Matching paths in Docker**: The same volume mount requirements as `HARDLINK_SCOPE`, applied to every instance.

#### Performance

The cross-instance scan runs only when:
- A rule uses `HARDLINK_SCOPE_CROSS`
- The single-instance scan finds torrents with unresolved outside links

The scan uses cached torrent and file data from other instances without extra API calls. It calls `Lstat()` only on files that can resolve unaccounted hardlinks. The scan stops as soon as qui resolves all deficits.

A safety budget of 500,000 `Lstat()` calls limits the cross-instance scan. If the scan exhausts the budget before resolving all deficits, the remaining torrents report `outside_qbittorrent`. This limit restricts filesystem operations in large multi-instance setups. When the scan reaches the budget, qui logs a warning.

#### Example: noHL tagging in multi-instance setups

If torrents have no media library hardlinks, this rule tags them with `noHL`, even when they have cross-instance hardlinks to other qBittorrent instances:

```json
{
  "name": "Tag noHL (multi-instance)",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "tags": [
      {
        "enabled": true,
        "mode": "add",
        "tags": ["noHL"],
        "condition": {
          "operator": "AND",
          "conditions": [
            {
              "field": "HARDLINK_SCOPE_CROSS",
              "operator": "NOT_EQUAL",
              "value": "outside_qbittorrent"
            },
            {
              "field": "STATE",
              "operator": "EQUAL",
              "value": "uploading"
            }
          ]
        }
      }
    ]
  }
}
```

This configuration works because `HARDLINK_SCOPE_CROSS != outside_qbittorrent` matches both `none` (no hardlinks) and `torrents_only` (hardlinks only between qBittorrent instances). Torrents with a media library copy (`outside_qbittorrent`) do not receive the tag.

## Season pack status

The `SEASON_PACK_STATUS` field tells you whether a torrent is a season pack, an episode that a season pack in the client already covers, or an episode with no such pack.

For ambiguous names such as `Copper.Season.2.2008`, qui reads the qBittorrent file list and counts only the episodes it finds there. If the list is missing or inconclusive, qui skips the affected torrents for that rule, even with `is not` or `NOT`.

In this example, `Copper.E01.mkv` and `Copper.E02.mkv` count as `S02E01` and `S02E02`. If the files use [absolute numbering](./cross-seed/season-packs.md#anime-absolute-numbering), qui can still identify the pack but skips episodes whose coverage it cannot verify.

| Value | Meaning |
| --- | --- |
| `pack` | The name has one season and no episode, for example `Show.S01.1080p.WEB-DL-GRP`. |
| `packed` | A single episode or an episode range such as `S01E05E06`, and a season pack of the same release is in the client. |
| `unpacked` | A single episode or an episode range, and no season pack of the same release is in the client. |
| empty | The name has no single season: movies, date-based releases, absolute-numbered anime, multi-season packs such as `S01-S03`, "Complete Series" names without a season token, and names the parser cannot read. |

`SEASON_PACK_STATUS` looks at the torrent's own instance. `SEASON_PACK_STATUS_ANY_INSTANCE` looks at every active instance, so a pack on one instance covers an episode on another. Both fields support only `is` and `is not`.

"Same release" is strict on purpose, because `packed` is often paired with a delete action. A pack covers an episode only when these parsed fields match: title, season, cut, other markers (`REPACK`, `PROPER`, `RERIP`, `HYBRiD`, `REMASTERED`, `Audio.Description`), language markers (`DUBBED`, `SUBBED`), resolution, source, codec, audio, channels, HDR, and group. A 720p pack does not cover a 1080p episode, a pack from another group does not cover, and a plain pack does not cover a `REPACK` episode. An episode title in the name, such as `S01E03.The.Long.Night`, does not split the episode from its pack.

A partially downloaded pack still counts as a pack. Add a `PROGRESS` condition to the rule if you want more.

#### Example: tag packs, packed, and unpacked

One rule per status. A rule has one condition, and every tag action in the rule uses it. Thus three tag actions with three conditions cannot be in one rule, and qui does not save such a rule (see [Actions](#actions)). Mode `full` removes a tag again when the torrent stops matching, for example after you delete the pack.

```json
{
  "name": "Season pack",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "tags": [
      { "enabled": true, "mode": "full", "tags": ["season-pack"], "condition": { "field": "SEASON_PACK_STATUS", "operator": "EQUAL", "value": "pack" } }
    ]
  }
}
```

```json
{
  "name": "Packed episode",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "tags": [
      { "enabled": true, "mode": "full", "tags": ["packed"], "condition": { "field": "SEASON_PACK_STATUS", "operator": "EQUAL", "value": "packed" } }
    ]
  }
}
```

```json
{
  "name": "Unpacked episode",
  "trackerPattern": "*",
  "conditions": {
    "schemaVersion": "1",
    "tags": [
      { "enabled": true, "mode": "full", "tags": ["unpacked"], "condition": { "field": "SEASON_PACK_STATUS", "operator": "EQUAL", "value": "unpacked" } }
    ]
  }
}
```

## Missing files detection

The `Has Missing Files` field detects whether any file of a completed torrent is missing from disk.

- qui checks **completed torrents** only.
- If **any** file is missing from its expected path, this condition returns `true`.

:::note
Requires filesystem access on the instance: "Local file access", or [SSH access](./ssh-access.md) for a remote instance. On a remote instance, qui looks for the files on the remote machine. If the connection drops during the check, the torrents that qui did not check stay unknown until the next run.
:::

## Important behavior

### Settings only set values

Automations apply settings but **do not revert** them when you disable or delete a rule. If a rule sets the upload limit to 1000 KiB/s, affected torrents keep that limit until you change it or another rule applies a different value.

### Efficient updates

qui sends an API call only when the torrent's current setting differs from the target value. qui skips no-op updates.

### Processing order

When several rules give the same torrent the same kind of action:

- **Delete wins.** When a rule chooses delete for a torrent, qui evaluates no further rules for it and drops the actions earlier rules chose. A torrent qui deletes gets nothing else in the run: cross-seed and group expansion of category and move leave it out, and a torrent the delete pulls in (for example a cross-seed in `deleteWithFilesIncludeCrossSeeds` mode) gets none of its own actions.
- **First match wins** for move actions.
- **Last rule wins** for speed limits, share limits, auto management, category, external program, and export to instance actions.
- Pause applies only to a running torrent and resume only to a stopped one, so a run never does both to the same torrent.
- **Any match** triggers recheck and reannounce. No rule turns them off.
- **Accumulative** for tag actions. qui combines tags across matching rules.
- An instance rule beats a Global rule. See [Global rules](#global-rules).

### Run order

When one run gives a torrent several actions, qui applies them in this order:

1. Speed limits
2. Share limits
3. Pause
4. Resume
5. Force recheck
6. Force reannounce
7. Auto management
8. Tag
9. Category
10. Move
11. External program
12. Export to instance
13. Delete

The rule editor shows actions in the same order.

- qui waits for qBittorrent to accept each request before it sends the next one. It does not wait for qBittorrent to finish a move.
- External programs and exports start in the background after the moves. qui sends the deletes without waiting for them.
- A torrent qui deletes gets no other action in the run (see [Processing order](#processing-order)).

### Each action sees the torrent as the run started

A run reads the torrent list once, when it starts. Every rule and every action in that run uses this copy:

- conditions, even when an earlier rule in the same run changed the field;
- path template variables such as `.Category` in Move and Export to Instance paths;
- the checks that skip a torrent that already has the target value;
- cross-seed checks;
- the torrent details passed to an external program, such as its save path and category.

There are two exceptions. The Free Space projection adds up across the torrents in a run (see [Free Space condition behavior](#free-space-condition-behavior)). Before a delete, qui reads the hardlink state from disk again.

A later live run sees the new values. That run comes at least 2 minutes later (see Debouncing under [How automations work](#how-automations-work)), and only once the rule's interval has passed. A dry run skips the 2-minute wait, and **Dry-run now** also skips the interval, so a dry run can show the new values sooner.

Examples:

- A rule changes the category and moves the torrent to `/data/{{.Category}}`. The move uses the old category.
- A later rule with a condition on the new category does not match in the same run.
- An external program that runs in the same run as a move gets the old save path.
- A rule turns on auto management and moves the torrent. qBittorrent turns Automatic Torrent Management off when it moves a torrent to a set path. Move runs after auto management, so the torrent ends with Automatic Torrent Management off.

### Free Space condition behavior

When a delete rule uses the **Free Space** condition, qui tracks freed space cumulatively:

1. **Configurable processing order**: qui processes torrents according to the automation's Torrent Priority (Default, Simple, or Score). This lets you prioritize cleanups (for example, largest files first, or lowest score first).
2. **Cumulative space tracking**: As qui marks each torrent for deletion, qui adds its size to the projected free space (only when the delete mode frees disk bytes).
3. **Stop when satisfied**: Once `Free Space + Space To Be Cleared` exceeds your threshold, remaining torrents no longer match.
4. **Cross-seed aware**: For `Delete with files`, qui counts the files selected for deletion. Each shared file path counts once, even when an unselected torrent connects the selected torrents into one shared-file group.

For `Delete with files`, a required file list that cannot be read stops that rule's deletions for the run. The **Needed to reach target** preview returns an error. Estimates use reported sizes, not actual disk allocation.

**Preview views for Free Space rules**

When you preview a delete rule with a Free Space condition, a toggle switches between two views:

| View | Description |
| --- | --- |
| **Needed to reach target** | Only the torrents qui removes now to reach your free-space target. This is the default view and reflects actual delete behavior. |
| **All eligible** | All torrents this rule can remove while free space stays low. It shows the full scope of what the rule can delete (this can include cross-seeds that do not directly match filters). |

The toggle appears only for delete rules that use the Free Space condition.

**Preview features:**

- **Path column**: Shows the content path for each torrent, with copy-to-clipboard support.
- **Export CSV**: Downloads the full preview list (all pages) as a CSV file for external analysis.

**Cross-seed expansion in previews:**

The preview expands and shows cross-seeds only in `Remove with files (include cross-seeds)` mode. In this mode, the preview shows all torrents that qui deletes together, with cross-seeds marked. Other delete modes do not expand cross-seeds in the preview because they either preserve cross-seeds or do not treat them specially.

**Delete mode affects space projection:**

| Delete Mode | Space Added to Projection |
| --- | --- |
| Remove with files | Full torrent size |
| Preserve cross-seeds (no shared files) | Full torrent size |
| Preserve cross-seeds (shared files, another torrent stays) | 0 (files kept) |
| Preserve cross-seeds (shared files, the rule removes all of them) | 0 until the group is complete, then the wanted files of the final torrent once. If no torrent covers every shared file, the group counts as 0 |
| Preserve or include cross-seeds (another instance needs the files, or is offline) | 0 (files kept) |

#### How preserve cross-seeds works

- Two torrents are candidates when they have the same Content Path, or when one Content Path is inside the folder of the other torrent. They are also candidates when they have the same Save Path and one torrent has no subfolder. qui then compares their resolved file paths and sizes.
- qui does not treat torrents in the same directory that use different files as cross-seeds, so it removes their files.
- qui keeps the files when another torrent that shares them stays in qBittorrent, or when a rule in `delete` (keep files) mode removes one of them in the same run. qui also keeps the files when the file comparison cannot complete, when a torrent on another instance shares them, or when a local instance is offline and qui cannot check it.
- When one run removes every torrent in a shared-file group through one or more rules in this mode (including a Global rule), qui removes the files only if one torrent in the group covers every file shared by two or more torrents in that group. Among the torrents that cover all shared files, qui chooses the one with the most bytes in files selected for download. If two tie, the first one selected by the rules wins.
- If no single torrent covers every shared file, qui skips the whole group. All its torrents and files stay, and the group counts as 0 bytes.
- When a group qualifies, qui removes the other torrents without their files first, then removes the final torrent with its files only after every other torrent is removed. Preview and dry run show "With files" or "Files kept" for each torrent, and Recent Activity shows "Files kept due to cross-seeds" only when qui keeps the files.
- If qBittorrent fails to remove a torrent, or a Transfer or a Share holds one, qui keeps the files so the torrent that stays keeps its data. qui also keeps the files when a torrent arrives in the same path or moves into it during the run, and while qBittorrent is moving any torrent on the instance. A later run removes that torrent with its files when it still matches the rule and no other torrent shares the files.
- A file that only one torrent has (for example, an extra `.nfo` file on one cross-seed) stays on disk when that torrent is not the final torrent. Use [orphan scan](./orphan-scan.md) to find those files.
- Only torrents whose files qui removes count toward the Free Space projection. A shared-file group counts 0 when another torrent stays or when no single torrent covers every shared file. When a rule removes the full group and a final torrent qualifies, Free Space ignores skipped files and counts that final torrent once, when the rule matches the last remaining torrent of the group. The group starts the Free Space cooldown only if the rule counted bytes and qBittorrent accepted the removal with files. The preview shows one rule alone, so when two rules remove a group together, each rule's preview counts 0 for that group while the live run removes the files.

With **Include hardlinked copies**, a free-space rule counts the complete group that deletion selects through shared paths and hardlinks. Each physical file counts once. The preview uses the same estimate.

**Example:** If you have 400GB free and a rule "Delete if Free Space < 500GB" in `Remove with files` mode, qui deletes the oldest torrents. It stops when the cumulative freed space reaches 100GB. A 50GB torrent and its cross-seed (same files) count as 50GB freed, not 100GB.

:::note
The UI and API prevent the combination of `Remove (keep files)` mode with Free Space conditions. Keep-files does not free disk space, so such a rule can never reach the free space target and matches forever.
:::

:::note
After qui removes files, it waits about 5 minutes before running Free Space deletes again, so qBittorrent can refresh its disk free space reading. The UI prevents 1 minute intervals for Free Space delete rules.
:::

#### Free Space source

By default, Free Space uses qBittorrent's reported free space, based on its default download location. If you want to manage a specific mount point, pick one of the path sources and enter the path to that disk.

| Source | Description |
| --- | --- |
| Default (qBittorrent) | Uses qBittorrent's reported free space for its default download location |
| Path on server | qui reads free space at a path on the qui host, or on the remote machine through SSH access |
| Path on the qBittorrent host | qBittorrent measures free space at a path on its own host |
| Allowance on a path | Subtracts the size of the files under a path from an allowance that you enter |

:::note
Path on server requires filesystem access on the instance: "Local file access", or [SSH access](./ssh-access.md) for a remote instance. With SSH access, qui reads the free space on the remote machine, and the server must report free space (see [Read the test result](./ssh-access.md#read-the-test-result)). If qui cannot reach the remote machine, the run fails and sends a notification. qui does not use the value from qBittorrent instead, because that value can come from a different disk.

Path on the qBittorrent host needs no filesystem access. qBittorrent measures the free space, so the disk must exist only on the qBittorrent host. It needs qBittorrent 5.3 (WebAPI 2.15.2) or later. On older instances, the UI disables the option.
:::

Enter the path the way the qBittorrent host writes it. A qBittorrent on Windows takes `D:\downloads`, one on Linux takes `/downloads`.

If you want to manage multiple disks, create one workflow per disk and set a different path for each workflow.

If qBittorrent cannot measure the path, qui treats the read as failed. Free Space never falls back to zero, so an unreadable path cannot trigger a delete.

##### Allowance on a path

On a shared seedbox, the free space of the disk is not the space that you may fill: the disk belongs to all users, and your plan gives you a part of it. Select "Allowance on a path", enter the space that your plan allows, and enter the folder that holds your files, for example your home directory. Free Space is then the allowance minus the size of the files under that folder.

- Enter the allowance in the unit that your provider uses. Most providers count in steps of 1000 (MB, GB, TB), not 1024 (MiB, GiB, TiB). A plan of 1.5 TB is 1.364 TiB.
- qui measures the folder at the start of each run. It counts hidden files, counts a hardlinked file one time, and does not follow symlinks.
- When the files take more space than the allowance, the rule first has to free the excess. For example, with 50 GiB above the allowance, a rule "Free Space below 100 GiB" frees 150 GiB.
- Match only torrents that are stored under the folder. A delete of a torrent that is stored elsewhere frees no space under the folder, but qui counts it as freed.
- A delete frees no space while another hardlink to the same files stays under the folder, for example a cross-seed that shares the files. qui still counts the size of the torrent as freed, so a run can stop before it reaches the target. The next run measures the folder again and continues.
- If qui cannot read a folder or a file under the path, the run fails and sends a notification.

:::note
Allowance on a path needs "Local file access", or a remote instance where qui can run commands on the host (see [SSH access](./ssh-access.md#read-the-test-result)). On a remote instance where qui only has SFTP, qui cannot tell a hardlinked file from a second copy, so the source is not available. It is also not available on Windows with local access.
:::

:::note
When qui runs on Windows, Path on server works only for a remote instance. For an instance with local access, the UI disables the option and switches legacy workflows back to the default when you open them. Path on the qBittorrent host works on every qui host.
:::

### Batching

qui groups torrents by action value and sends them to qBittorrent in batches of up to 50 hashes per API call.

## Global rules

Open **Global** at the top of the Workflows card. Each workflow shows which instances it covers. Select **Add Global workflow** to create one.

Choose where the workflow runs under **Instances**. qui skips inactive instances and checks compatibility on each included instance.

| Selection | Where the workflow runs | When you add an instance |
| --- | --- | --- |
| **All instances** | Every instance. This is the default for new workflows and existing workflows without a selection. | It joins automatically. |
| **Only selected** | Only the instances you select. An empty list covers none. | Select it to include it. |
| **All except selected** | Every instance except those you select. | It joins automatically. |

All included instances share the tracker pattern, schedule and actions. Use separate workflows if the actions or schedules differ.

### Match different categories by instance

Use **Instance** in a condition group to test where qui is evaluating a torrent. Choose **is** or **is not** and select one or more instances. You can also use **Instance** in a conditional score to give the same torrent different priorities on different instances.

For example, set **Seedout** to **Only selected** and select A, B and C. Set **Run every** to **2 hours**. Require **Tags contains** `noHL` and an **OR** group with these three branches. Within each branch, combine **Instance** and **Category** with **AND**.

| Instance | Category equals any of |
| --- | --- |
| A | `movies`, `movies4k` or `cross-seed-link` |
| B | `films` or `films4k` |
| C | `cinema` |

Suggestions come from the instances that can match the group. In the B branch, qui suggests categories from B even when you preview A. Shared suggestions list their sources.

Add the `Seedout` tag in **Full sync** mode and set a 28-day seeding time limit (40,320 minutes). Both actions use the same conditions.

- A matching torrent gets the tag and the limit.
- A torrent in `movies` on B fails the category test. Within the tracker pattern, Full sync removes `Seedout` if present. The torrent keeps its previous limit.
- D is outside the selection. qui skips D before testing any torrents, so both tags and limits stay untouched.

The menu of a Global workflow has **Run dry-run now**, **Run now**, **Duplicate**, **Edit as JSON**, **Copy as JSON**, and **Delete**. It has no **Copy to...** and no **Move to Global**.

### Order and intervals

An instance workflow beats a Global workflow for every action:

- Where the first match wins (Move, and which delete workflow claims a torrent), Global workflows come after the instance's own workflows.
- For every other action (speed limits, share limits, auto management, category, external program), Global workflows run first, so the value of the instance workflow stays.
- A delete by any workflow still wins over every other action, Global or not.
- Global workflows keep their own order among themselves, and instance workflows keep theirs.

A Global workflow runs on its own interval on each included instance, and a run includes only the workflows that are due. When only the Global workflow is due in a run, its value applies until the instance workflow is due again.

### Limits and instance compatibility

A Global workflow cannot use **Export to Instance** or **Transfer to Instance**, because both name one instance. The editor does not offer them, and qui refuses to save a Global workflow with either one turned on.

When a Global workflow uses **Instance**, every path that can trigger **Delete** must also test a torrent field. This includes nested and negated groups. For example, `Instance is A AND Ratio > 2` qualifies, but `Instance is A OR Ratio > 2` lets every torrent on A through. Free space, system fields and score conditions cannot supply the required torrent check.

A Global workflow can still save when an included instance lacks a required feature. Examples include a newer qBittorrent version, local filesystem access, hardlinked deletes (`includeHardlinks`) or a path or allowance free space source. The editor and the **Won't run on** badge list incompatible instances and explain why. qui skips the workflow there and records the reason in Recent Activity.

Renaming an instance keeps its references. If you delete it, a new instance with the same name gets a different key.

- A missing selection entry stays visible under its last name. Remove or replace it in **Instances**. Other included instances keep running the workflow.
- A missing **Instance** condition blocks the whole workflow, even in a negated group or a conditional score. You can still edit or disable it. Remove or replace the missing reference before you run it again.

### Preview, dry run, and Run now

- **Preview on** and **Run dry-run now** offer only included active instances. Changing the preview leaves the selection and conditions intact. If none are available, you can still edit the workflow.
- When you enable a workflow, qui previews it on one included instance. A warning names included instances where no branch can match and Full sync can remove tags. An empty preview alone does not trigger this warning.
- **Run now** runs the workflow once on each included active instance, even when the workflow is turned off. Results show **Ran**, **Busy**, **Failed**, **Skipped** or **Excluded**.

### Activity and notifications

A Global workflow has no Recent Activity of its own. What it did shows in the Recent Activity of the instance where it acted, with `(Global)` after its name. Notifications from a Global workflow also name the instance where it acted, and add `(Global)` to the workflow name.

Pending deletes appear on each instance. Excluding an instance clears only this workflow's pending deletes there. qui keeps the **Unregistered** wait for each torrent separately on each instance.

### Move an instance workflow to Global

**Move to Global** keeps the workflow's settings and puts it last in the Global list. It starts turned off with **Only selected** set to its source instance.

- If Global already has a workflow with that name (case does not matter), the moved workflow gets `(imported)`, then `(imported 2)`, and so on.
- Its pending deletes on its old instance are dropped, as when you turn a workflow off.
- Workflows with the same name on other instances stay. After the move, qui lists them so you can delete the copies that the Global workflow replaces.

Open the moved workflow in the **Global** row to include more instances. Turn it on when you are ready.

## Rules as JSON

A rule can move as JSON. The workflow menu has two JSON entries, and **Import** and **Export** sit in the header of the Workflows card:

- **Copy as JSON** copies the rule to the clipboard.
- **Edit as JSON** updates the rule in place. It keeps its position and enabled state unless you add new instance references. In that case, confirm the matches and save the workflow turned off.

The JSON carries the name, tracker fields, conditions, sorting config, free space source, interval, dry-run and notify. It omits the rule ID, instance ID, enabled state and sort order. Export omits `intervalSeconds` at the default 15 minutes, `dryRun` when off and `notify` when on. Removing one of these keys restores its default.

For Global workflows, exports include restricted `instanceSelection` settings and any **Instance** conditions. References carry the instance key and name. To cover all instances explicitly, set `instanceSelection` to `{"mode":"all"}`.

The editor highlights the JSON and underlines syntax errors as you type. Save runs the same checks as Import. When qui rejects the JSON, the editor stays open with your text.

qui rejects a key that it does not know, at any level of the JSON. It also rejects a value of the wrong type, for example `"intervalSeconds": "900"`. qui lists all problems at once, one line for each. Each line starts with the JSON path:

```text
conditions.pasue: unknown key
intervalSeconds: expected a whole number, got a string
```

qui accepts and ignores the keys `id`, `instanceId`, `createdAt`, and `updatedAt`. You can paste a rule from an API response.

An export keeps `externalProgram.programId`, `exportToInstance.targetInstanceId`, and `transferToInstance` target IDs. These IDs belong to the qui that made the export. Import turns each such action off, so it never runs the wrong program or sends torrents to the wrong instance. Before you turn one back on, pick the program or the target again. **Edit as JSON** does not turn them off: there, an enabled action whose ID does not exist on your qui fails to save, and an ID that exists but means a different program or instance saves. The instance ID is in the URL of the instance page, `/instances/<id>`.

qui also checks each condition. It rejects an unknown field, an unknown operator, and an operator that the field does not allow, for example `GREATER_THAN` on a yes/no field. It rejects a value that the field does not list, for example a misspelled torrent state, and an unknown `exportToInstance.contentLayout`. It rejects a `groupId` or `defaultGroupId` that names no built-in group and no group in `conditions.grouping`. The line names the operators or values that the field allows:

```text
conditions.pause.condition.operator: PRIVATE does not allow GREATER_THAN; it allows EQUAL, NOT_EQUAL
```

If you edit a rule and do not change its conditions, qui does not run these condition checks. You can switch an older rule on or off and rename it, also when one of its conditions fails the check. qui treats the sorting the same way. It checks the score conditions of the sorting only when you change the sorting. When you change the groups in `conditions.grouping`, qui also checks the group IDs in the score conditions.

### Import

**Import** in the header of the Workflows card opens the **Import workflows** dialog. There is no other Import.

You can pass workflows as files, pasted JSON, or both in one import:

- **Choose files** takes one or more `.json` files at once.
- **Paste JSON** takes pasted JSON in an editor that highlights syntax errors.

Each file or paste can be one workflow, a list of workflows, or a Rule file (an object with `quiWorkflows`). Anything else is one failed line. A list item that is not a workflow fails on its own line, and the other items still import.

Plain workflows and lists go to one target that you pick under **Import into**, either Global or an instance. **Import into** appears once you add a valid workflow. With one instance, it starts on that instance. Otherwise you pick a target before you can import. When workflows target Global, the dialog also lists any included active instances where they will not run.

A Rule file shows one row per part under **Where each part goes**:

- Each instance part defaults to the instance with the same name (case does not matter).
- A part whose name matches no instance, or more than one, starts on **Skip**.
- The `global` part starts on Global.
- You can send any part to any target, for example the part of your old "main" to your new "seedbox".
- **Skip** is offered only for parts of a Rule file.

Choose **Global** for workflows with an instance selection or an **Instance** condition, including conditions in scores. If you choose an individual instance, these workflows fail and other valid workflows can still import.

For files and pasted JSON, **Match instances** shows the local destination for each referenced instance. qui suggests unique name matches without regard to case. Choose a destination for missing or ambiguous names, or select **Skip affected workflows**. If several references in a list point to one destination, qui keeps it once.

Select **Confirm instance matches** even when you accept all suggestions. Changing a match clears the confirmation. Imported workflows start turned off. Older files without instance references need no confirmation and keep their original coverage.

Before saving, Import changes each workflow as follows:

- Every workflow comes in turned off.
- Every turned-on **Export to Instance** and **Transfer to Instance** action is turned off, with the note "pick the target again".
- Every turned-on **External Program** action is turned off, with the note "pick the program again" (the IDs in these actions belong to the qui that made the file).
- Top-level keys that start with `_` (for example `_slug`) are dropped and listed.
- A name already taken on its target (case does not matter) gets `(imported)`, then `(imported 2)`, and up. Names only clash within one target, so the same name in Global and in an instance both import unchanged. Workflows imported earlier in the same import count as taken.

Workflows go to the end of their target in file order, so the workflow that won on the old qui still wins.

The dialog stays open and lists one line per workflow, with its target: imported, imported with notes (a key dropped or an action turned off), failed with qui's reason, or skipped. A renamed workflow shows its old name under the new one. A heading counts imported, failed, and skipped. A failed workflow does not stop the others.

A Rule file from a newer qui (a `quiWorkflows` value other than `1`) is one failed line, "Made by a newer qui". A top-level key that qui does not know is one skipped line.

qui checks each imported workflow as strictly as **Edit as JSON** does, with the checks above. An old workflow that no longer passes the check fails with qui's message.

### Export and the Rule file

**Export** in the header of the Workflows card opens **Export workflows**: one checkbox row for Global and each instance with its workflow count, all ticked. The download button names the number of ticked workflows, for example **Download 12 workflows**. It writes one file, `qui-workflows-<YYYY-MM-DD>.json`.

The file is a Rule file (one JSON object):

- `quiWorkflows` is the version of the format (`1`) and marks the file as a Rule file.
- `global` holds the Global workflows and is left out when Global is unticked.
- `instances` holds one part per ticked instance, with its `name` and its `workflows`.
- Workflows keep their order within each part.

Each workflow inside is the same JSON that **Copy as JSON** copies for one workflow. The file holds no workflow or instance IDs of its own. For Global workflows, any restricted `instanceSelection` and any **Instance** conditions keep each referenced instance's key and name so Import can suggest local matches. Instance and program IDs inside actions stay as they are, and Import turns those actions off. Older files without `instanceSelection` or **Instance** conditions keep working unchanged. **Copy as JSON** in the menu of one workflow still copies that one workflow as plain JSON.

```json
{
  "quiWorkflows": 1,
  "global": [
    {
      "name": "Limit upload on public trackers",
      "trackerPattern": "*",
      "conditions": {
        "schemaVersion": "1",
        "speedLimits": {
          "enabled": true,
          "uploadKiB": 1024,
          "condition": { "field": "PRIVATE", "operator": "EQUAL", "value": "false" }
        }
      }
    }
  ],
  "instances": [
    {
      "name": "main",
      "workflows": [
        {
          "name": "Tag stalled torrents",
          "trackerPattern": "*",
          "conditions": {
            "schemaVersion": "1",
            "tag": {
              "enabled": true,
              "tags": ["stalled"],
              "mode": "full",
              "condition": { "field": "STATE", "operator": "EQUAL", "value": "stalled_downloading" }
            }
          }
        }
      ]
    }
  ]
}
```

<AutomationsJsonReference />

## Activity log

qui logs every automation action with:

- Torrent name and hash
- Rule name and action type
- Outcome (success/failed) with reasons
- Action-specific details

qui keeps activity for 7 days. View the log in the Automations section for each instance.

## Example rules

### Delete old completed torrents

If disk space is low, remove torrents completed over 30 days ago:

- Condition: `Completed Age > 30 days` AND `State is completed` AND `Free Space < 500GB`
- Action: Remove with files

qui deletes matching torrents in the configured priority order (for example, oldest first) and stops once the projected free space exceeds 500GB.

### Speed limit private trackers

Limit upload on private trackers:

- Tracker: `*`
- Condition: `Private is true`
- Action: Upload limit 10000 KiB/s

### Tag stalled torrents

Auto-tag torrents with no activity:

- Tracker: `*`
- Condition: `Inactive Time > 7 days`
- Action: Tag "stalled" (mode: add)

### Clean unregistered torrents

Remove torrents the tracker no longer recognizes:

- Tracker: `*`
- Condition: `Unregistered is true`
- Action: Delete (keep files)
- Unregistered for at least: 2 days (default)

To see these torrents without a rule, select the **Unregistered** status filter in the sidebar.

qui sets **Unregistered** when no tracker of the torrent works and the message of a failed tracker has a known phrase, for example "unregistered" or "torrent not found". The torrent must be 1 hour old or more. A message that names the passkey or the torrent pass, or says "User does not exist", does not count. qui reads the tracker messages again every 60 seconds. By default, a delete rule waits 2 days from **Unregistered since** before deleting, and checks the tracker again right before deleting. Set **Unregistered for at least** to `0` to delete on the first match. See [Unregistered wait](#unregistered-wait) for how the timer resets and interacts with other rules.

A torrent with two trackers can match while it still works. If one tracker says unregistered and the other tracker is down, the torrent matches until the other tracker works again. On qBittorrent 5.1, the torrent can also match for a short time while the working tracker sends an announce. Because the wait resets when a tracker works again, the default Unregistered wait protects these torrents from immediate removal.

On the Workflows page, a delete rule with torrents that wait shows a count such as **3 waiting**. Click it to list each torrent with its tracker, the message of the tracker, **Unregistered since**, and when the rule deletes it, or "When the tracker answers unregistered" for a torrent whose wait is over while its tracker is down.

Run a dry run before you turn on the rule.

### Maintain minimum free space

Keep at least 200GB free by removing oldest completed torrents:

- Tracker: `*`
- Condition: `Free Space < 200GB` AND `State is completed`
- Action: Remove with files (preserve cross-seeds)

qui removes torrents from the client in the configured priority order until the projection frees enough space. Cross-seeded torrents keep their files on disk and do not contribute to the projection. If only cross-seeded torrents match, this rule can remove many torrents without freeing any disk space.

### Clean up old content with cross-seeds

Remove completed torrents and all their cross-seeded copies when they are old enough:

- Tracker: `*`
- Condition: `Completed Age > 30 days` AND `State is completed`
- Action: Remove with files (include cross-seeds)

When a torrent matches, qui also deletes every other torrent that points to the same downloaded files. Use this rule when you no longer need any copy of the content.

### Find duplicate releases of the same title

List releases that share a parsed title but come from different release groups, such as `Show.S01.1080p.WEB-DL-GROUP1` and `Show.S01.1080p.WEB-DL-GROUP2`:

- Tracker: `*`
- Condition: `Is Grouped is true` with `groupId` set to `release_item` (see [Grouping](#grouping))
- Action: Tag "dupe" (mode: add)

The **Live impact preview** lists the matches while you edit, so the rule can stay disabled if you only want to look.

:::note
Cross-seeded copies of a release are also members of these groups, because the `release_item` key ignores the release group and the tracker.
:::

### Organize by tracker

Move torrents to tracker-named categories:

- Tracker: `tracker.example.com`
- Action: Category "example" with "Include affected cross-seeds" enabled

### Post-processing on completion

When torrents finish downloading, run a script:

- Tracker: `*`
- Condition: `State is completed` AND `Progress = 100`
- Action: External Program "post-process.sh"

### Notify on stalled torrents

When torrents stall, alert an external monitoring system:

- Tracker: `*`
- Condition: `State is stalled` AND `Inactive Time > 24 hours`
- Action: External Program "send-alert" + Tag "stalled" (mode: add)
