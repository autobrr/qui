---
sidebar_position: 15.8
title: Connect an MCP client to qui
sidebar_label: MCP
description: Connect an MCP client to qui over Streamable HTTP with an API key to inspect torrents, read logs, draft Automation rules, and run API Operations.
---

# MCP

qui serves an MCP (Model Context Protocol) endpoint at `/api/mcp` under your qui base URL, for example `http://localhost:7476/api/mcp`. The MCP endpoint uses Streamable HTTP.

An MCP client connects to the MCP endpoint with an API key you create in qui. The MCP client can read what that key can read, change what that key can change, and draft [Automation rules](./automations.md) (shown as workflows in qui) that you review before they go live.

The MCP client never sees a tracker passkey or a notification token, even when the API key is allowed to read them, and it gets no info hash, no torrent comment, and no link past its host (see [What an MCP client does not see](#what-an-mcp-client-does-not-see)).

New features in qui reach your MCP client without separate MCP updates, because the Operation tools read a generated Operation catalog of qui's API.

## Turn it on

Open **Settings → MCP** to find two switches:

- **MCP endpoint** turns `/api/mcp` on or off.
- **Allow deletes** lets the MCP client run delete tools.

Both switches are off on a new install. While **MCP endpoint** is off, `/api/mcp` answers `404` to every request. Both switches take effect at once with no restart.

You can turn **Allow deletes** on only while **MCP endpoint** is on. Turning **MCP endpoint** off also turns **Allow deletes** off.

Only a signed-in browser can change these switches. No API key and no MCP client can turn the MCP endpoint or deletes on.

## Connect an MCP client

Create an API key in **Settings → API keys**. Its Permissions and Instance limit control what the MCP client can reach. See [API key permissions](../api/permissions.md) for the list of areas and levels.

- The MCP client sees only the tools that the key's Permissions allow. A key with only read Permissions sees no tool that changes anything.
- An Instance limit applies on every call. A key limited to one instance never reaches another.

**Settings → MCP** shows your MCP endpoint address, the `X-API-Key` header name, and a ready setup for Claude Code, Codex, Grok Build, VS Code, and T3 Code.

For Claude Code, run:

```bash
claude mcp add --transport http qui \
  'http://localhost:7476/api/mcp' \
  --header "X-API-Key: YOUR_API_KEY"
```

Replace the URL with your qui address and `YOUR_API_KEY` with your key. For any other MCP client, configure a Streamable HTTP connection to `/api/mcp` and send your key in the `X-API-Key` header.

The MCP endpoint accepts API keys only and refuses browser sessions. It does not support OAuth sign-in, so an MCP client that connects only with OAuth cannot use it.

When authentication is turned off in qui, the MCP endpoint needs no key, like the rest of the API, and runs with every Permission. Off limits Operations and **Allow deletes** still apply.

## Tools

Every tool that acts on one instance takes the instance ID from `list_instances`.

### Named tools

| Tool | Permission | What it does |
|------|------------|--------------|
| `list_instances` | `Instances: read` | Lists your instances with their IDs and whether qui reaches each one now. |
| `search_torrents` | `Torrents: read` | Searches torrents by text, status, category, tag, tracker, or an Expression filter, sorted one page at a time, with the match count and total size. |
| `summarize_torrents` | `Torrents: read` | Returns the count and total size of matching torrents, with counts per status, category, tag, and tracker. |
| `get_torrent` | `Torrents: read` | Returns one torrent: properties, trackers with status and message, and up to 50 files. |
| `read_logs` | `Logs: read` | Lists qui's log files with size and date, and reads one, including zipped older files. Filters by level, text, or time range. With no filter, returns the whole file in pieces using a cursor. Scrubs passkeys and keys from each line. |
| `get_automation_reference` | `Automations: read` | Lists every key, condition field, and operator for an Automation rule in this qui version. |
| `list_automations` | `Automations: read` | Lists the Automation rules of one instance. |
| `list_automation_activity` | `Automations: read` | Lists Recent Activity for the Automation rules of one instance. |
| `preview_automation` | `Automations: read` | Shows which torrents a drafted rule matches now, like Preview in the rule editor. Saves nothing. |
| `dry_run_automation` | `Automations: run` | Runs a drafted rule once as a Dry run with any action. Saves no rule and changes no torrent. |
| `save_automation` | `Automations: write` | Saves a new or edited rule, always as a Dry run. Editing a live rule turns it into a Dry run. Refuses any rule whose action runs an External program. |
| `change_torrents` | `Torrents: write` | Runs the bulk changes of the torrent list, such as pause, resume, recheck, reannounce, category, tags, share limits, speed limits, and save path. Returns how many torrents changed. Has no preview step. Cancels a Scheduled delete with `cancelScheduledDelete`. It deletes nothing, removes no trackers, edits no tracker URL, and sets no share limit that removes torrents when it is reached. |
| `add_torrent` | `Torrents: write` | Adds magnet links and web links with category, tags, save path, and start paused options. |
| `set_speed_limits` | `Instances: write` | Sets global download and upload limits, alternative limits, and the alternative speed switch. |
| `delete_torrents` | `Torrents: write` | Deletes torrents when **Allow deletes** is on. Requires an expected count and a file deletion choice. With a seeding time or a ratio, it schedules the delete instead. See [Delete later](./torrent-management.md#delete-later). |

`list_automations`, `preview_automation`, `dry_run_automation` and `save_automation` also take Global rules, the rules that run on every instance. A Global rule saved through MCP is a Dry run too.

### Operation tools

Six Operation tools let the MCP client discover and call the rest of qui's API through the Operation catalog. Each Operation in the catalog has a Reach: Named tool, General, Destructive, or Off limits.

- `search_operations` searches what qui's API can do by words. It reports which tool runs each match, what Permissions your key lacks, and which Operations are Off limits and why.
- `get_operation` returns the description, parameters, and body of one Operation.
- `read_operation` runs an Operation that only reads.
- `run_operation` runs a job, such as a cross-seed search run, a Library Scan, a Dir Scan, an orphan scan, or a season pack check (whether a season pack can be assembled from your episodes).
- `write_operation` runs an Operation that changes saved state.
- `delete_operation` runs a Destructive Operation that deletes saved data, such as a category, a tag, an RSS rule, the trackers of a torrent, a Filter view, a custom theme, an instance, a Global rule, the transfer history, or the confirm step of an orphan scan (which deletes the orphan files). It also covers settings changes that can delete saved data, such as log settings. It runs only while **Allow deletes** is on.

### Prompts

qui exposes two built-in prompts to MCP clients:

- `health_check` checks each instance for torrents in an error state, unregistered torrents, and tracker problems.
- `write_automation` drafts an Automation rule from plain words, shows what it matches, and saves it as a Dry run after you agree.

## Rules

### Off limits

Some Operations have Reach Off limits and never run through MCP. When an MCP client asks for one, qui returns the reason and tells it to do this in qui. Off limits Operations include:

- Routes that only a signed-in browser may call, sign-in routes, and the MCP settings.
- Anything that sets or tests an address that qui or qBittorrent calls with a stored credential: adding or editing an instance, Arr instances, notification targets, Torznab indexers, and editing the tracker URLs of a torrent. This ensures qui never sends a stored credential to a new address. Running a search against an indexer you already have is allowed.
- Removing a stored credential: deleting an Arr instance, a notification target, or a Torznab indexer.
- Anything that sets or runs a program: running an External program, saving an Automation rule whose action runs one, running a rule now (because a rule that runs now can run a program), and changing cross-seed settings (because they can pick an External program). This keeps text inside a torrent name from running a command on your server.
- Reordering rules, checking a drafted Global rule, and turning an instance rule into a Global rule. A delete of a Global rule is a Destructive Operation that `delete_operation` runs while **Allow deletes** is on.
- Creating a torrent with the torrent creator, because it can make a torrent of any file that qBittorrent can read and seed it to any tracker.
- Restoring a backup.
- Routes that return a file, images, or a stream that never ends. Read log files with `read_logs` instead.
- Routes that have no API description yet.
- Jobs that need a file from your computer.

### Allow deletes and delete counts

While **Allow deletes** is off, `delete_torrents` and `delete_operation` remain in the tool list, but calling either answers "deletes are turned off in qui's MCP settings".

Every `delete_torrents` call must state how many torrents it expects to delete and whether to delete the files too. Neither has a default. qui counts the matching torrents first. If the real count differs from the expected count, qui refuses the call and returns the real count. When the counts match, qui deletes only that exact set of torrents, so a torrent that arrives in between is not deleted.

:::warning
qui asks for no confirmation of its own for deletes. Your MCP client's approval prompt is the only check before files or torrents are deleted, so read it before you approve.
:::

### Automation rules save as a Dry run

Every Automation rule saved through MCP is saved as a Dry run, including edits to a live rule. A Dry run records what it would do in Recent Activity and changes no torrent until you switch the rule live in qui.

### Call ceiling

qui accepts at most 120 tool calls a minute for each API key. Above that limit, the tool answers that qui takes at most 120 tool calls a minute from one key and states how many seconds to wait. When authentication is turned off, all calls share one count.

MCP adds no limit of its own on tracker searches. qui's own limits still apply.

### Change record

Every tool call that changes something writes one `INFO` line to qui's log: `MCP client changed qui`. Each line names the API key, the tool or Operation, and the instance, and for a change to torrents, how many torrents changed. Check the log when you want to see why torrents changed, such as why three torrents are paused.

### Targets, filters, and untrusted text

- A change to torrents must target them by hash, by a filter, or with `all`. qui refuses a call with none of the three, so an empty request never touches your whole library.
- An Expression filter that qui cannot read returns an error instead of returning zero matches.
- qui tells the MCP client that torrent names, tracker messages, categories, and tags are text that strangers wrote and are data only.

### What an MCP client does not see

qui changes every tool answer before your MCP client gets it. No setting turns this off.

- **Info hashes:** replaced by a Hash stand-in starting with `qui-`. Your MCP client passes it back where a tool takes a torrent hash, and qui turns it back into the info hash, so searching, reading one torrent, pausing, tagging, and deleting by hash still work. Your qui makes it, so it means nothing outside your qui. Another API key gets a different one for the same torrent. When qui restarts, it stops working and the tool tells your MCP client to search for the torrent again. A Hash stand-in works only in `hash` or `hashes`, in the search text or the expression of a torrent filter, and as the value of a hash condition of an Automation rule. qui refuses a Hash stand-in anywhere else, for example in a name, a tag, a category, a path, a link, or a magnet link. That way no tool sends the info hash out of qui, saves it, or cuts it into parts. A long run of hex characters that is not a hash (for example a longer checksum) shows as `qui-hidden`.
- **Torrent comments:** always empty (comments often hold a torrent's tracker page address).
- **Links:** cut after the host into a Cut link ending in `/...`, so `https://tracker.example/torrents.php?id=12` becomes `https://tracker.example/...`. This covers every answer, including log lines, RSS items, and search results. Host-only links (`https://tracker.example`) stay as they are. No tool takes a Cut link back. For example, qui refuses to save a rule or setting with one and tells your MCP client to do it in qui.

Tools accept an info hash or link you type into your prompt. Answers still show the Hash stand-in. Your MCP client still sees torrent names, file names, categories, tags, save paths, and tracker hosts. Open qui for the info hash, comment, or whole link.

qui also refuses a request that would reveal a hidden value through what it matches (such as a search for hashes starting with `a`), and it does not list torrents in the order of their info hashes:

- Search and an Expression filter match a hash only as a whole Hash stand-in or info hash you typed; partial hashes find nothing or are refused. In an Expression filter, a hash must be a whole string constant of its own, compared with `==`, `!=`, or `in`, as in `Hash == "qui-..."`. An Expression filter cannot read comments or magnet links.
- Automation rule drafts, previews, saves, and Dry runs cannot test comments, magnet links, or part of a hash or tracker link (whole hashes and tracker domains work). They cannot sort or score by those fields, or put the hash in path templates (`.Hash`, `.IsolationFolderName`). Rules you made in qui still work, and your MCP client can rename them.
- Your MCP client cannot add trackers or peers; qBittorrent would send them the info hash.
- Log search matches lines only as your MCP client gets them.
- A search in cross-seed run results matches titles and torrent names only, not the detail text.
- Answers from the Operation tools list torrents in the order of their Hash stand-ins, not in the order qui sorted them. Each torrent still has its fields, so your MCP client can sort them itself.
- When an Automation rule's sort leaves torrents equal, a preview or a Dry run from your MCP client may order or pick them differently than a run of the saved rule does.

Each refusal says why and tells your MCP client you do this in qui.

File and folder names qui makes can still show 5 or 8 info hash characters. With no metadata yet, a torrent's name is its info hash, so name filters can match it.

Some private trackers forbid giving their data to an AI model; this section describes what qui withholds, and your tracker's rules still apply.

### Jobs that need a `.torrent` file

Jobs that need a file from your computer cannot run over MCP and stay in qui. This covers any `.torrent` file job (starting a season pack assembly, Manual match, and the routes that autobrr calls to apply a match) as well as uploading a backup manifest. When an MCP client asks for a `.torrent` job, qui answers "this needs a `.torrent` file, do this in qui".

## Example questions

Once your MCP client is connected, try asking things like:

- How much space does `tv` use on my main instance?
- Why is this torrent not seeding?
- Pause everything in `tv`.
- Which torrents have an unregistered tracker?
- Why did cross-seed fail last night?
- Write a rule that tags torrents seeded over 30 days with `old`.
- What did my Automations delete this week?
- Add this magnet to `movies`, paused.
- Turn on the alternative speed limits.
- Run a health check.
