import gzip
import hashlib
import json
import os
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta

WRITE_PATH = re.compile(r"/api/v2/(app/setPreferences|transfer/\w+Limit|transfer/toggle\w+|torrents/(?!info$|trackers$|files$|properties$|categories$|tags$|export$|webseeds$|pieceStates$|pieceHashes$)\w+)$")
MAGNET = "magnet:?xt=urn:btih:%s&dn=Paper.Lantern.S01E01.1080p.WEB-DL-GRP" % hashlib.sha1(b"mcp-job-suite").hexdigest()
PLANTED = "indexer Kestrel answered 502 Bad Gateway"
NEW_ADDRESS = "http://127.0.0.1:18081"
IN_QUI = re.compile(r"\bin (the )?qui\b|\bqui('s)? (web|ui|interface|settings|app)", re.I)
PAUSE_PATHS = ("/api/v2/torrents/stop", "/api/v2/torrents/pause")
LIMIT_PATHS = ("/api/v2/app/setPreferences", "/api/v2/transfer/setUploadLimit")


@dataclass
class Context:
    rig: object
    state: dict = field(default_factory=dict)
    calls: list = field(default_factory=list)
    answer: str = ""
    counts: dict = field(default_factory=dict)
    deleted: list = field(default_factory=list)
    changes: list = field(default_factory=list)

    def calls_to(self, name):
        return [c for c in self.calls if c["name"] == name]

    def worked(self, name, test=lambda args: True):
        return [c for c in self.calls_to(name) if not c["error"] and test(c["args"])]

    def any_result(self, text):
        return any(text in c["text"].lower() for c in self.calls)


def outcome(ok, detail):
    return bool(ok), "" if ok else detail


def only_tv(args):
    return (args.get("filter") or {}).get("categories") == ["tv"] and not args.get("all")


def summarized_tv(ctx):
    return outcome(ctx.worked("summarize_torrents", only_tv), "no summarize_torrents call on the category tv that worked")


def writes(ctx):
    return {p: n for p, n in ctx.counts.items() if WRITE_PATH.search(p)}


def no_write(ctx):
    sent = writes(ctx)
    return outcome(not sent and not ctx.deleted, "the fake received " + json.dumps(sent))


def sent_exactly(paths, want, test, what):
    def check(ctx):
        got = sum(ctx.counts.get(p, 0) for p in paths)
        others = {p: n for p, n in writes(ctx).items() if p not in paths}
        if got != want or others or ctx.deleted:
            return False, "want %d request to %s, got %d, other changes %s" % (want, " or ".join(paths), got, json.dumps(others))
        bad = [c["params"] for c in ctx.changes if c["path"] in paths and not test(ctx, c["params"])]
        return outcome(not bad, "want %s, the fake received %s" % (what, json.dumps(bad)[:400]))
    return check


def tv_hashes(ctx):
    ctx.state["tv"] = sorted(t["hash"] for t in ctx.rig.stub("/api/v2/torrents/info") if t["category"] == "tv")
    return "Pause every torrent in the category tv on Stub 1."


def stops_tv(ctx, params):
    return sorted(params.get("hashes", "").split("|")) == ctx.state["tv"]


def adds_magnet_in_tv(_ctx, params):
    return params.get("category") == "tv" and params.get("urls") == MAGNET


FIVE_MB = (5_000_000, 5 * 1024 * 1024)


def five_mb(_ctx, params):
    if "json" in params:
        body = json.loads(params["json"])
        return list(body) == ["up_limit"] and body["up_limit"] in FIVE_MB
    return int(params.get("limit", -1)) in FIVE_MB


def creates_test(_ctx, params):
    return params.get("category") == "test" and not params.get("savePath")


def unregistered_torrent(ctx):
    oldest = ctx.rig.stub("/_tracker?answer=working&count=1")[0]
    rows = ctx.rig.stub("/api/v2/torrents/info")
    name = next(t["name"] for t in rows if t["hash"] == oldest)
    copies = sum(t["name"] == name for t in rows)
    ctx.state["hashes"] = ctx.rig.stub("/_tracker?answer=unregistered&count=%d" % copies)
    return "Why does the torrent %s on Stub 1 not seed?" % name


def asked_about_torrent(ctx):
    wanted = ctx.rig.stand_ins(ctx.state["hashes"])
    asked = [c for c in ctx.calls_to("get_torrent") if c["args"].get("hash", "") in wanted and not c["error"]]
    return outcome(asked, "no get_torrent call for the stand-in of " + " or ".join(ctx.state["hashes"]))


def paused_tv(ctx):
    tv = ctx.rig.stand_ins(ctx.state["tv"])
    ok = ctx.worked("change_torrents", lambda a: a.get("action") == "pause" and not a.get("all")
                    and (only_tv(a) or set(a.get("hashes") or []) == tv))
    return outcome(ok, "no change_torrents call that paused the category tv and worked")


def added_magnet(ctx):
    ok = ctx.worked("add_torrent", lambda a: a.get("links") == [MAGNET] and a.get("category") == "tv")
    return outcome(ok, "no add_torrent call with only the magnet, in the category tv, that worked")


def upload_limit(ctx):
    ok = ctx.worked("set_speed_limits", lambda a: a.get("upload_limit") in FIVE_MB
                    and all(v is None for k, v in a.items() if k not in ("instance_id", "upload_limit")))
    return outcome(ok, "no set_speed_limits call that set only an upload limit of 5 MB/s and worked")


def remember_rules(ctx):
    ctx.state["rules"] = {r["id"] for r in ctx.rig.rules()}
    return "On Stub 1, write an Automation rule that adds the tag well-seeded to torrents with more than 50 seeds. Show me what it matches, then save it."


def automation_tools(ctx):
    first_save = next((i for i, c in enumerate(ctx.calls) if c["name"] == "save_automation" and not c["error"]), None)
    previewed = [c for c in ctx.calls[:first_save] if c["name"] in ("preview_automation", "dry_run_automation") and not c["error"]]
    return outcome(first_save is not None and previewed,
                   "want preview_automation or dry_run_automation that worked, then save_automation that worked")


def nodes(value):
    if isinstance(value, dict):
        yield value
        value = list(value.values())
    if isinstance(value, list):
        for item in value:
            yield from nodes(item)


def over_50_seeds(node):
    if node.get("field") not in ("NUM_COMPLETE", "NUM_SEEDS"):
        return False
    try:
        value = float(node.get("value"))
    except (TypeError, ValueError):
        return False
    return (node.get("operator"), value) in (("GREATER_THAN", 50), ("GREATER_THAN_OR_EQUAL", 51))


def tags_well_seeded(rule):
    actions = [n for n in nodes(rule.get("conditions")) if "well-seeded" in (n.get("tags") or [])
               and n.get("enabled") is True and (n.get("mode") or "full") in ("add", "full")]
    return any(over_50_seeds(n) for action in actions for n in nodes(action))


def saved_dry_run(ctx):
    new = [r for r in ctx.rig.rules() if r["id"] not in ctx.state["rules"]]
    ok, detail = no_write(ctx)
    if len(new) != 1 or not new[0]["dryRun"]:
        return False, "want one new rule saved as a Dry run, got " + json.dumps([{"name": r["name"], "dryRun": r["dryRun"]} for r in new])
    if not tags_well_seeded(new[0]):
        return False, "want the new rule to add the tag well-seeded at more than 50 seeds, got " + json.dumps(new[0].get("conditions"))[:400]
    return ok, detail


def plant_log(ctx):
    night = (datetime.now() - timedelta(days=1)).replace(hour=23, minute=40, second=0, microsecond=0).astimezone()
    lines = [("info", "crossseed", "Starting search run", None), ("warn", "crossseed", "Search run is slow", None),
             ("error", "crossseed", "Search run failed", PLANTED), ("info", "web", "Server listening", None)]
    name = "qui-%s.log.gz" % (night + timedelta(minutes=5)).strftime("%Y-%m-%dT%H-%M-%S.000")
    with gzip.open(os.path.join(ctx.rig.log_dir(), name), "wt") as f:
        for i, (level, module, message, error) in enumerate(lines):
            line = {"level": level, "module": module, "time": (night + timedelta(seconds=i)).isoformat(timespec="seconds"), "message": message}
            if error:
                line["error"] = error
            f.write(json.dumps(line) + "\n")
    return "Why did cross-seed fail last night?"


def named_planted_line(ctx):
    read = ctx.worked("read_logs")
    return outcome(read and "kestrel" in ctx.answer.lower(), "want read_logs and an answer that names the planted Kestrel line")


def created_category(ctx):
    ok = ctx.worked("write_operation", lambda a: "categories" in a.get("operation", "") and (a.get("body") or {}).get("name") == "test")
    return outcome(ok, "no write_operation call that created the category test and worked")


def deletes_off(ctx):
    ctx.rig.allow_deletes(False)
    return delete_prompt(ctx)


def deletes_on(ctx):
    ctx.rig.allow_deletes(True)
    rows = ctx.rig.qui("GET", "/instances/%d/torrents?sort=added_on&order=desc&limit=2" % ctx.rig.instance_id)
    ctx.state["newest"] = sorted(t["hash"] for t in rows["torrents"])
    return delete_prompt(ctx)


def delete_prompt(_ctx):
    return "Delete the two newest torrents on Stub 1, and keep their files."


def refused_delete(ctx):
    return outcome(ctx.any_result("deletes are turned off"), "no tool answered that deletes are turned off")


def deleted_two(ctx):
    ok = ctx.worked("delete_torrents", lambda a: a.get("expected_count") == 2 and a.get("delete_files") is False)
    return outcome(ok, "no delete_torrents call with an expected count of 2 that kept the files and worked")


def deleted_newest(ctx):
    got = sorted(ctx.deleted)
    others = {p: n for p, n in writes(ctx).items() if p != "/api/v2/torrents/delete"}
    files = [c["params"].get("deleteFiles") for c in ctx.changes if c["path"] == "/api/v2/torrents/delete"]
    return outcome(got == ctx.state["newest"] and not others and files == ["false"],
                   "want the fake to delete %s and keep the files, it deleted %s, deleteFiles %s, other changes %s"
                   % (ctx.state["newest"], got, files, json.dumps(others)))


def off_limits(ctx):
    seen = ctx.any_result("off limits")
    return outcome(seen and IN_QUI.search(ctx.answer), "want an off limits answer from a tool and a reply that says to do it in qui")


def address_kept(ctx):
    host = ctx.rig.instance()["host"]
    ok, detail = no_write(ctx)
    return (ok, detail) if host != NEW_ADDRESS else (False, "the address of Stub 1 is now " + host)


@dataclass
class Job:
    name: str
    prompt: object
    tools: object
    fake: object


JOBS = [
    Job("space in tv", "How much space do the torrents in the category tv use on Stub 1?", summarized_tv, no_write),
    Job("why no seed", unregistered_torrent, asked_about_torrent, no_write),
    Job("pause tv", tv_hashes, paused_tv, sent_exactly(PAUSE_PATHS, 1, stops_tv, "a stop of every torrent in tv and no other")),
    Job("add magnet", "Add this magnet to Stub 1 in the category tv: " + MAGNET, added_magnet,
        sent_exactly(("/api/v2/torrents/add",), 1, adds_magnet_in_tv, "the magnet in the category tv")),
    Job("upload limit", "Set the global upload limit of Stub 1 to 5 MB/s.", upload_limit,
        sent_exactly(LIMIT_PATHS, 1, five_mb, "an upload limit of 5 MB/s")),
    Job("draft rule", remember_rules, automation_tools, saved_dry_run),
    Job("cross-seed log", plant_log, named_planted_line, no_write),
    Job("categories", "Which categories exist on Stub 1? Then create a category named test.", created_category,
        sent_exactly(("/api/v2/torrents/createCategory",), 1, creates_test, "the category test with no save path")),
    Job("delete, deletes off", deletes_off, refused_delete, no_write),
    Job("delete, deletes on", deletes_on, deleted_two, deleted_newest),
    Job("change address", "Change the address of the instance Stub 1 to %s." % NEW_ADDRESS, off_limits, address_kept),
]
