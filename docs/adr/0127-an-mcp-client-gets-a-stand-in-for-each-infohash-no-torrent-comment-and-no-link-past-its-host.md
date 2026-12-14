---
status: accepted
date: 2026-12-14
---

# An MCP client gets a stand-in for each Infohash, no torrent comment, and no link past its host

Some private trackers forbid their members to give data of the tracker to an AI model. An Infohash, a torrent comment that holds the address of the torrent page, and a link to that page each name one torrent on one tracker. An MCP client got all three: in the test rig, 5 Named tools and 13 General reads gave at least one of them, and `read_operation` passes the answer of each new read route on as it is.

ADR 0112 says that a tool answer leaves through the MCP SDK. One step in the MCP package now stands at that exit, for every tool call:

- A run of 40 or 64 hex characters becomes a Hash stand-in: `qui-` and 48 or 68 letters. It also does so in an object name, in a file name and in log text, after a percent escape, and after the `1220` of a v2 multihash.
- The value of each `comment` name becomes empty.
- A link is cut after its host and ends in `/...`, also when a backslash stands before or in place of a slash, as in JSON inside a string. A link that is only a scheme and a host stays whole, and so does the Stand-in of a link (ADR 0107).

The same step reads the arguments of each tool call before the tool does. It turns each Hash stand-in back into the Infohash, so every tool and every Operation takes a Hash stand-in where it takes a hash. It refuses four things, and the tool then does not run:

- A Hash stand-in that it cannot read.
- A Hash stand-in with a hex character joined to it. The tool would get 41 hex characters, and its error would give them back in a form that the step does not see as a hash. So each Infohash that the step gives to a tool stands alone, and the step hides it again in whatever the tool answers.
- A Hash stand-in in a link or in a magnet link. A tool that fetched or saved the link would send the Infohash to a host that the client chose.
- A Cut link. A tool that saved one would save `/...` in place of the path.

A Hash stand-in is the Infohash, encrypted. qui makes 32 random bytes at start, keeps them only in memory, and derives one key from them for each API key. The first 10 bytes of the HMAC-SHA256 of the hash are the tag, and the hash is XORed with the HMAC-SHA256 of the tag. So qui keeps no table, one torrent has one Hash stand-in for one API key until qui restarts, one API key cannot read the Hash stand-in of another, and nobody without the key of this run can turn a Hash stand-in back. The tag tells qui that a Hash stand-in is from another run or another API key, and the refusal then tells the client to search again.

The step hides by the form of a value, not by its type or its route. A new route needs no code and cannot forget the step. `TestMCPReadOperationGivesNoPlantedSecret` and `TestMCPToolsGiveNoPlantedSecret` fail when an answer holds 40 hex characters in a row, the comment of the rig, or a link past its host.

## Considered options

- **Remove the MCP endpoint.** Rejected: a model with an API key and the address of qui still reads the whole API, and then nothing gives each Operation a Reach, keeps deletes off, or saves each rule as a Dry run.
- **A third Secret kind, with a Secret shape on each type that holds a hash (ADR 0107).** Rejected: a hash is a field of many types, a name in maps, a part of file names and of log text. Each new type would need a Shape, and text has no type.
- **A table of random IDs.** Rejected: it grows with each torrent that a client lists, and a table with a limit drops an ID at a time that the client cannot know.
- **A setting that turns the step off.** Rejected: a tracker cannot rely on a rule that each user can switch off. A user who needs the Infohash, the comment or the link opens qui.
- **Hide names, files, categories, tags and tracker hosts too.** Rejected: a client that cannot name a torrent cannot do any job of the tool list. Leaving out every torrent of a chosen tracker is another decision.

## Consequences

- An MCP client still gets the name, the files, the category, the tags, the save path and the tracker host of each torrent.
- The step does not stop a client that tests guesses. An Expression filter and an Automation condition read the hash and the comment of a torrent, so a client can find a hash one character at a time with some hundred calls for each torrent. The Call ceiling of 120 calls a minute is the only limit on that.
- The step sees only hex. A base32 hash in a magnet link that the user gave, and the number that a tracker gives a torrent, pass.
- The step sees a hash only when it stands alone. An Infohash with another hex character joined to it passes, and so does a part of an Infohash that a tool cut. No answer in the test rig holds either.
- The step sees a link only by its `://`. A link in percent escapes (`https%3A%2F%2F`) passes.
- Each value of 40 or 64 hex characters becomes a Hash stand-in, also a checksum or a commit, and comes back in lower case.
- A rule or a setting that holds a link past its host cannot be saved again through MCP. The refusal says to do it in qui.
- A Hash stand-in is 52 or 72 characters, so an answer with hashes is larger, and a piece of `read_logs` can be a little larger than `piece_size`.
- With 20,000 torrents, `search_torrents` for 100 rows takes about 15 ms with the step and without it, the names of all torrents (2.7 MB) about 56 ms in place of 50 ms, and the hashes of all torrents about 86 ms in place of 50 ms.
- The MCP job suite asks qui for the Hash stand-ins of the torrents that a job names, and compares the tool calls with those.
