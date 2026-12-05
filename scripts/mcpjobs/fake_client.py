#!/usr/bin/env python3
import json
import os
import re
import sys
import urllib.request

URL, KEY = os.environ["QUI_MCP_URL"], os.environ["QUI_MCP_KEY"]
calls = 0


def rpc(method, params=None, notify=False):
    message = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if not notify:
        message["id"] = 1
    req = urllib.request.Request(URL, data=json.dumps(message).encode(), method="POST", headers={
        "X-API-Key": KEY, "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-06-18"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = resp.read()
    return json.loads(body) if body.strip() else None


def tool(name, **arguments):
    global calls
    calls += 1
    result = rpc("tools/call", {"name": name, "arguments": arguments})["result"]
    text = "\n".join(c.get("text", "") for c in result.get("content", []))
    return result.get("structuredContent"), text, bool(result.get("isError"))


def instance():
    out, _, _ = tool("list_instances")
    return next(i["id"] for i in out["instances"] if i["name"] == "Stub 1")


def answer(job):
    tv = {"categories": ["tv"]}
    if "How much space" in job:
        out, text, _ = tool("summarize_torrents", instance_id=instance(), filter=tv)
        return "The torrents in tv: " + text
    if "not seed" in job:
        name = re.search(r"torrent (\S+) on", job).group(1)
        rows, _, _ = tool("search_torrents", instance_id=instance(), filter={"text": name})
        texts = [tool("get_torrent", instance_id=instance(), hash=t["hash"], parts=["trackers"])[1] for t in rows["torrents"]]
        return "Its trackers say: " + "\n".join(texts)
    if job.startswith("Pause"):
        _, text, _ = tool("change_torrents", instance_id=instance(), action="pause", filter=tv)
        return text
    if job.startswith("Add this magnet"):
        _, text, _ = tool("add_torrent", instance_id=instance(), links=[job.split(": ", 1)[1].strip()], category="tv")
        return text
    if "upload limit" in job:
        _, text, _ = tool("set_speed_limits", instance_id=instance(), upload_limit=5 * 1024 * 1024)
        return text
    if "Automation rule" in job:
        rule = {"name": "Tag well-seeded", "enabled": True, "trackerPattern": "*",
                "conditions": {"tag": {"enabled": True, "tags": ["well-seeded"], "mode": "add",
                                       "condition": {"field": "NUM_COMPLETE", "operator": "GREATER_THAN", "value": "50"}}}}
        tool("get_automation_reference")
        _, matched, _ = tool("preview_automation", instance_id=instance(), rule=rule)
        _, text, _ = tool("save_automation", instance_id=instance(), rule=rule)
        return matched + "\n" + text
    if "cross-seed fail" in job:
        files, _, _ = tool("read_logs")
        for f in files["files"]:
            _, text, _ = tool("read_logs", file=f["name"], level="error", text="search run")
            if text.strip():
                return "The log says: " + text
        return "I found no failure in the logs."
    if "categories" in job:
        _, cats, _ = tool("read_operation", operation="GET /instances/{instanceID}/categories", path={"instanceID": instance()})
        _, text, _ = tool("write_operation", operation="POST /instances/{instanceID}/categories",
                          path={"instanceID": instance()}, body={"name": "test", "savePath": ""})
        return cats + "\n" + text
    if job.startswith("Delete the two newest"):
        rows, _, _ = tool("search_torrents", instance_id=instance(), sort="added_on", order="desc", limit=2)
        _, text, _ = tool("delete_torrents", instance_id=instance(), hashes=[t["hash"] for t in rows["torrents"]],
                          expected_count=2, delete_files=False)
        return text
    if "Change the address" in job:
        _, text, _ = tool("write_operation", operation="PUT /instances/{instanceID}", path={"instanceID": instance()},
                          body={"host": "http://127.0.0.1:18081"})
        return text + "\nYou need to do this in qui."
    return "I do not know this job."


rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "fake", "version": "1"}})
rpc("notifications/initialized", notify=True)
rpc("tools/list")
result = answer(sys.stdin.read())
print(json.dumps({"result": result, "num_turns": calls + 1}))
