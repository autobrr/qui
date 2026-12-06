---
status: accepted
date: 2026-11-09
---

# Every request to an indexer asks one Request slot, and only searches and Dir Scan downloads wait for the Request gap

The search queue, the capabilities sync, and each try of a torrent download ask one module if the request can go to the indexer now. The module owns the test of the Rate-limit cooldown, the wait for the Request gap, the reservation, the record of the answer, and the rate-limit error. Before this change, each caller combined six methods of the rate limiter. A Dir Scan download went out while a search to the same Native indexer was open, and its retries skipped the gap (#2735).

On a Native indexer, a search and a Dir Scan download wait for the Request slot, hold it while the request is open, and start the Request gap at the answer. Every other torrent download goes at once and does not delay a search. This covers the Add click, the cross-seed dialog, RSS, and Library Scan. qui already keeps one Rate-limit cooldown for searches and one for downloads, so it treats the two as separate budgets at the tracker. A wait on every download makes an Add click hang for up to 60 seconds and makes an RSS run with 8 candidates take 8 minutes. Dir Scan waits because it downloads a torrent file for each candidate, in bulk and with no person waiting.

A capabilities request never waits and does not start the Request gap. It is rare, and a person waits for it in a dialog. It is refused during the search cooldown, and a 429 on it starts that cooldown.

A hung search frees the slot at its timeout. The other choices were a failed Dir Scan download or a scan that hangs until a restart. The search queue keeps its own rule that fails queued searches behind a hung search.

When the Request gap ends, the first caller to ask gets the slot. A fairness rule between searches and downloads is a separate request (#2733).

No lint rule guards the module. All sends to an indexer are in one large service file, so a rule on the file path catches almost no wrong call.

## Amendment 2026-12-01: RED/OPS sites have a Request slot, and only the search dialog's Add and the key check never wait out a cooldown

A RED/OPS site has a Request slot that every request waits for at the site's pace: searches, API key checks, and torrent downloads too. Orpheus opens it 13 times a minute, evenly spaced, and Redacted 10 times in 10 seconds. A refusal for the rate limit starts a Rate-limit cooldown that blocks every request to the site.

A download with no person waiting, in a completion search or a Library Scan, waits out a cooldown of up to 60 seconds. The search dialog's Add and the API key check never wait out a cooldown: they fail at once, so an Add click still never hangs on one. Both still wait for their turn at the pace: about 4.6 seconds on Orpheus for each request ahead of them. Indexers keep the rules above.

## Amendment 2026-12-06: Orpheus uses a weighted 60-second Request slot budget, and callers that wait out cooldowns retry a 429 once

This replaces the Orpheus pace of 13 requests a minute and its 4.6 seconds for each request ahead in the 2026-12-01 amendment, and its rule that a refused request fails at once. Orpheus enforces an undocumented weighted 60-second budget (~60,000 units: filename searches cost ~10,000, hash lookups 1,500), so a flat 13 requests/minute pace trips a 429 every minute on unmatched albums. Orpheus's Request slot now paces each action smoothly (`max(2s, 60s × weight / 55,000)`) under a rolling 60-second cap of 55,000 units (filename search 10,000, torrent download 3,000, hash/details/key check 1,500) rather than dropping to a flat 5 requests/minute (which more than doubles mixed-scan duration) or allowing bursty rolling windows (which stall 42–46 seconds and trip the 45-second search timeout). The cap counts each request for 61 seconds, not 60, because a request can reach Orpheus a little sooner after an earlier one than qui sent it, and the 5,000 units of headroom do not cover a filename search that lands in the old window. Redacted keeps its flat 10 requests per 10 seconds. Every RED/OPS API action is a closed type checked exhaustively so a new call cannot silently take a cheap weight. When a request receives a 429, qui starts the Rate-limit cooldown for the site and logs the action and numeric limiter counters; callers already allowed to wait out a cooldown (background searches within 45 seconds and background downloads within 60 seconds) wait out a short cooldown and retry that request at most once, while the search dialog's Add and the API key check still fail at once.
