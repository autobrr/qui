---
status: accepted
date: 2026-12-14
---

# An MCP client gets a stand-in for each Infohash, no torrent comment, and no link past its host

Some private trackers forbid their members to give data of the tracker to an AI model. An Infohash, a torrent comment that holds the address of the torrent page, and a link to that page each name one torrent on one tracker. An MCP client got all three: in the test rig, 5 Named tools and 13 General reads gave at least one of them, and `read_operation` passes the answer of each new read route on as it is.

ADR 0112 says that a tool answer leaves through the MCP SDK. One step in the MCP package now stands at that exit, for every tool call:

- A run of 40 or 64 hex characters becomes a Hash stand-in: `qui-` and 48 or 68 letters. It also does so in an object name, in a file name and in log text, after a percent escape, and after the `1220` of a v2 multihash. Any other run of 40 or more hex characters becomes `qui-hidden`, so a hash with more hex joined to it does not pass.
- The value of each `comment` name becomes empty.
- A link is cut after its host and ends in `/...`, also when a backslash stands before or in place of a slash, as in JSON inside a string. A link that is only a scheme and a host stays whole.
- The Stand-in of a link (ADR 0107) keeps its host, and its 8 hex characters become `qui-` and 7 letters. The 8 hex characters start a SHA-256 that anyone can compute, so a client could test a guessed link against them with no call to qui. The 7 letters are the same 32 bits under a permutation with the key of the Hash stand-ins. Only the RSS handlers turn them back, and only in a value that they compare with the stored link of a feed or the stored ID of an article. In every other argument the 7 letters stay the text that the client sent.

The same step reads the arguments of each tool call before the tool does. It turns a Hash stand-in back into the Infohash only where a tool takes a torrent hash:

- The value of a name that ends in `hash` or `hashes`, or that is `guid`, and each item of a list under such a name.
- The search text of a torrent filter, where the Hash stand-in is a whole word.
- The whole `group` value of a Transfer history read when `groupBy=torrent` and `groupOf` is empty or `torrent`. With `groupOf=category`, for example, `group` names a category.

The first version turned a Hash stand-in back in every argument. A client then had the Infohash as a text that it could cut: `"<stand-in>"[0:20]` in an Expression filter, a tag, a category or a path template gave a part of the hash back, in a form that the exit does not see as a hash. The text filter of `read_logs` keeps the Hash stand-in as it is, because it matches a line as the client gets it.

The step refuses four things, and the tool then does not run:

- A Hash stand-in in any other argument, such as an Expression filter, a rule, a name, a tag, a category, a path, a link or a magnet link. A tool that fetched or saved the link would send the Infohash to a host that the client chose.
- A Hash stand-in that it cannot read.
- A Hash stand-in with other text joined to it, in a place that takes one.
- A Cut link. A tool that saved one would save `/...` in place of the path.

A Hash stand-in is the Infohash, encrypted. qui makes 32 random bytes at start, keeps them only in memory, and derives one key from them for each API key. The first 10 bytes of the HMAC-SHA256 of the hash are the tag, and the hash is XORed with the HMAC-SHA256 of the tag. So qui keeps no table, one torrent has one Hash stand-in for one API key until qui restarts, one API key cannot read the Hash stand-in of another, and nobody without the key of this run can turn a Hash stand-in back. The tag tells qui that a Hash stand-in is from another run or another API key, and the refusal then tells the client to search again.

The step hides by the form of a value, not by its type or its route. A new route needs no code and cannot forget the step. `TestMCPReadOperationGivesNoPlantedSecret` and `TestMCPToolsGiveNoPlantedSecret` fail when an answer holds 40 hex characters in a row, the comment of the rig, or a link past its host.

## A reader with no Audience tests no guess

To hide an answer is not enough. A filter, a sort or a rule that reads a hidden value gives it away in what it matches: `Hash startsWith "a"` picks the torrents whose hash starts with `a`, one preview of a rule with score rules gave about 52 bits of each hash, and `{{.Hash}}` in a move path gave the whole hash in the result of one Dry run. So a reader with no Audience, which is an MCP client (ADR 0112), picks a torrent by a whole hash, in a hash field, as the search text or as a torrent group in Transfer history, and no filter, sort or rule of that reader reads a hidden value:

- **Search box.** A word matches a hash only when it is the whole hash. A search text that holds a hash and anything else finds nothing: the text is also a glob, and `x[<hash>]` would match a name by the digits of the hash.
- **Expression filter.** qui refuses a filter that reads `Hash`, `InfohashV1`, `InfohashV2`, `Comment`, `MagnetURI` or `$env`. The torrent that an accepted filter reads has these fields empty, so a way to read a field that the check does not know gives nothing.
- **Sort.** A sort by the hash, the comment or the magnet link becomes a sort by the add date. So does a list with no sort, because the unsorted list comes in the order of the hashes. Equal rows come in the order of a keyed hash of the Infohash, and a sort by tracker compares the name and the domain only, not the announce link.
- **Automation rules.** The handlers that create, edit, preview and Dry run a rule refuse one that tests `HASH`, `INFOHASH_V1`, `INFOHASH_V2`, `COMMENT` or `MAGNET_URI`, that tests `TRACKER` or `TRACKERS` other than with `EQUAL` or `NOT_EQUAL` and no regex, that sorts or scores by one of these fields, or that has a path template with more than `.Name`, `.Category`, `.Tracker`, `.CategorySavePath`, `.DefaultSavePath` and `.CurrentSavePath`. `TRACKER` and `TRACKERS` read the whole announce link, so a condition on a part of it tested the passkey. An edit that keeps the conditions of the stored rule passes: a client can rename a rule in which the user reads a comment.
- **Logs.** The text filter of `read_logs` matches a line as the client gets it, after the step. `read_logs` holds back a last line that has no line end and is no whole JSON value: a write cut it short, and a part of a hash would pass.
- **Run results.** The search of the cross-seed run results reads the title and the torrent name only. The detail of a result can hold a hash, and the database matches a part of it.
- **Trackers and peers.** To add a tracker or a peer to a torrent is off limits, through `change_torrents` and through the Operation tools. qBittorrent would send the Infohash to a host that the client named.

`search_torrents` no longer offers `hash` as a sort field. Each refusal says why, and that the user does it in qui.

The tests compare two libraries that differ only in their hashes, comments, magnet links and announce paths: a reader with no Audience gets the same answer from both for each guess, and a reader with an Audience does not (`TestListTorrentsTestsNoGuessOfAHiddenValueForAReaderWithNoAudience`). `TestEachPathTemplateVariableIsShownOrHidden` fails when a path template gets a new variable that nobody placed.

## A keyed hash breaks a tie where the Infohash did

An order gives a hash away too. A client can add a magnet link with a hash that it chose, and then read a list that qui sorts by hash: the place of its own torrent says whether the hash of the next torrent is higher or lower. One added torrent gives one bit, and about 160 give one hash. Where one comparison decides such an order, a keyed hash of the Infohash decides it for an MCP client:

- **Rule previews and Dry runs.** A rule breaks a tie between two torrents by their hashes, and a delete rule with a free space condition picks the first torrents of that order. For a preview or a Dry run that a reader with no Audience asks for, the tie breaks by a keyed hash of the Infohash, and the transfers of the Dry run come in that order too.
- **Lists that every reader gets.** The torrents of one Activity run with equal names, and the pending deletes with equal times, come in the keyed order for every reader. qui cuts the first list into pages, and nothing depends on either order.
- **Transfer history.** A limit keeps the torrents with the most upload. Between torrents with the same upload, the keyed order decides which ones a reader with no Audience gets.
- **The refusal of `delete_torrents`** names the first ten torrents that share the files, by name and then in the keyed order.

`TestMCPRulePreviewBreaksATieInAnOrderThatIsNotTheHashOrder` and `TestMCPTransferHistoryLimitKeepsNoTorrentByItsPlaceInTheHashOrder` hold this. qui gives every other answer in the order that it has for each reader; Consequences names what that leaves.

## Considered options

- **Remove the MCP endpoint.** Rejected: a model with an API key and the address of qui still reads the whole API, and then nothing gives each Operation a Reach, keeps deletes off, or saves each rule as a Dry run.
- **A third Secret kind, with a Secret shape on each type that holds a hash (ADR 0107).** Rejected: a hash is a field of many types, a name in maps, a part of file names and of log text. Each new type would need a Shape, and text has no type.
- **A table of random IDs.** Rejected: it grows with each torrent that a client lists, and a table with a limit drops an ID at a time that the client cannot know.
- **A setting that turns the step off.** Rejected: a tracker cannot rely on a rule that each user can switch off. A user who needs the Infohash, the comment or the link opens qui.
- **Let an Expression filter and a rule compare a hash field with a whole hash.** Built and removed. It needed a keyed digest in place of each hash in the filter, a lexer that found the string constants of a filter to turn a Hash stand-in back, and a check for hex in every other value of a rule. A client picks a torrent by its hash through `hashes` and the search text, so the filter and the rule do not need the hash.
- **Put each Operation answer and each log line in the order of its Hash stand-ins.** Built and removed. It read each answer a second time, it gave up the order that qui sorted an answer in, and a text search of `read_logs` then missed text that the client copied from a line. It closed only a way that costs one added torrent for one bit of one hash.
- **Hide the hidden values from every reader of a rule preview that does not see the passkey.** Left for its own decision: an API key with read access to torrents and to Automations can still test an announce link through a rule preview on the REST API.
- **A keyed tie-break for every run of a rule.** Left for its own decision: it changes which of two equal torrents a live rule deletes first, for every user. It would make a preview through MCP equal to the run again, and it would close the scheduled runs under Consequences.
- **Hide names, files, categories, tags and tracker hosts too.** Rejected: a client that cannot name a torrent cannot do any job of the tool list. Leaving out every torrent of a chosen tracker is another decision.

## Consequences

- The decision is best effort, and it covers the MCP endpoint only. A model that the user gives an API key and the address of qui reads the REST API, with its hashes, comments and links.
- An MCP client still gets the name, the files, the category, the tags, the save path and the tracker host of each torrent.
- A client can still ask whether qui has a whole hash or a whole link that the client already holds. That is how a user gives a hash to the model, and nobody can guess a whole hash.
- An MCP client cannot search by a part of a hash, read a hash, a comment or a magnet link in an Expression filter or a rule, filter or write a rule on a part of a tracker link, put the hash in a move path, a name or a tag, or add a tracker or a peer. The user does these in qui.
- Some answers of the Operation tools follow the order of the hashes. The plan of a backup restore lists torrents in that order. A library search of cross-seed works through the torrents in the order that the sync with qBittorrent gave them, which is the order of the hashes after a full sync, and its results and its status show that order. The place of a torrent among 10,000 gives about 7 of the 160 bits of its hash. A client that adds torrents of its own to qBittorrent also learns where each of them falls among the others. A review with working probes found the order, and no way to read a whole hash, a comment or a link past its host.
- A preview or a Dry run through MCP can pick another torrent than a run of the saved rule does, among torrents that the sort of the rule leaves equal. The two tool descriptions say so.
- A scheduled run of a rule still breaks a tie by the hash, and the Activity shows which torrents it picked. The lines that a job writes to the log follow the order in which it worked through the torrents. To read one bit of one hash from either, a client must add a torrent of its own to qBittorrent, and for the first also save a rule that matches both.
- The cross-instance list names one copy for each group of copies: the oldest, and between two copies that qBittorrent added in the same second, the one with the lower hash. That gives one bit about two torrents that already share their content, and a client cannot put a torrent of its own into the group.
- The keyed order uses the seeded hash of the Go runtime, which is fast and not cryptographic. No answer shows a key of that order, only the order.
- Three things still pass, because qui cannot tell them from text that the client may read. A torrent that has no metadata yet has its hash as its name, and a name filter can test that name. A tracker message can hold a link, and `TRACKER_MESSAGE` conditions read it. The folders and files that qui names after a torrent hold 5 or 8 characters of its hash (`Name--1a2b3c4d`, `Name - 1a2b3.torrent`), and so does a notification.
- An RSS article from the feed of a tracker comes with its title, its description and its ID. Only its links are cut, so an ID that is a plain number passes.
- The step sees only hex. A base32 hash in a magnet link that the user gave, and the number that a tracker gives a torrent, pass.
- The step sees a hash only when it stands alone. A part of an Infohash that a tool cut to fewer than 40 characters passes. No answer in the test rig holds one.
- The step sees a link only by its `://`. A link in percent escapes (`https%3A%2F%2F`) passes.
- Each value of 40 or 64 hex characters becomes a Hash stand-in, also a checksum or a commit, and comes back in lower case. A longer hex value, such as a SHA-512, becomes `qui-hidden`.
- A rule or a setting that holds a link past its host cannot be saved again through MCP. The refusal says to do it in qui.
- A write that takes its names from the client, such as the client settings, takes a Hash stand-in under a name that ends in `hash` and saves the Infohash. The client reads it back as a Hash stand-in.
- A Hash stand-in is 52 or 72 characters, so an answer with hashes is larger, and a piece of `read_logs` can be a little larger than `piece_size`.
- With 20,000 torrents, `search_torrents` for 100 rows takes about 14 ms with this decision and without it, the names of all torrents (2.7 MB) about 56 ms in place of 50 ms, and the hashes of all torrents about 83 ms in place of 48 ms. A text search, a search for a whole hash, an Expression filter and a sort with many equal rows take the same time as before.
- The MCP job suite asks qui for the Hash stand-ins of the torrents that a job names, and compares the tool calls with those.
