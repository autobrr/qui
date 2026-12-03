#!/usr/bin/env python3
import argparse
import json
import os
import shlex
import signal
import subprocess
import sys
import tempfile
import threading
import time
import traceback
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from jobs import JOBS, Context
from rig_client import HERE, Rig

REPO = os.path.dirname(os.path.dirname(HERE))
CLAUDE = ("claude -p --output-format json --no-session-persistence --strict-mcp-config --mcp-config {config} "
          "--tools '' --allowedTools mcp__qui --setting-sources project")
HOP_HEADERS = {"host", "connection", "keep-alive", "transfer-encoding", "proxy-connection", "upgrade", "te", "trailer",
               "accept-encoding"}


class Recorder:
    def __init__(self):
        self.lock = threading.Lock()
        self.exchanges = []

    def take(self):
        with self.lock:
            taken, self.exchanges = self.exchanges, []
            return taken

    def add(self, request, response):
        with self.lock:
            self.exchanges.append((request, response))


class ProxyServer(ThreadingHTTPServer):
    daemon_threads = True
    errors = ""

    def handle_error(self, request, client_address):
        with open(self.errors, "a") as f:
            traceback.print_exc(file=f)


def proxy(rig, recorder, out):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):
            pass

        def forward(self):
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP_HEADERS}
            status, resp_headers, resp = rig.raw(self.command, self.path, body or None, headers)
            if self.path.startswith("/api/mcp") and body:
                recorder.add(parse(body), parse(resp))
            self.send_response(status)
            for k, v in resp_headers:
                if k.lower() not in HOP_HEADERS and k.lower() != "content-length":
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(resp)))
            self.end_headers()
            self.wfile.write(resp)

        do_GET = do_POST = do_DELETE = do_PUT = forward

    server = ProxyServer(("127.0.0.1", 0), Handler)
    server.errors = os.path.join(out, "proxy-errors.log")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def parse(raw):
    try:
        return json.loads(raw)
    except ValueError:
        return raw.decode("utf-8", "replace")


def tool_calls(exchanges):
    calls = []
    for request, response in exchanges:
        requests = request if isinstance(request, list) else [request]
        responses = {r.get("id"): r for r in (response if isinstance(response, list) else [response]) if isinstance(r, dict)}
        for req in requests:
            if not isinstance(req, dict) or req.get("method") != "tools/call":
                continue
            params = req.get("params") or {}
            resp = responses.get(req.get("id"), {})
            result = resp.get("result") or {}
            text = "\n".join(c.get("text", "") for c in result.get("content") or [] if isinstance(c, dict))
            if "error" in resp:
                text = json.dumps(resp["error"])
            calls.append({"name": params.get("name", "?"), "args": params.get("arguments") or {},
                          "error": bool(result.get("isError")) or "error" in resp, "text": text})
    return calls


def run_client(command, url, key, workdir, prompt, timeout):
    config = os.path.join(workdir, "mcp.json")
    with open(config, "w") as f:
        json.dump({"mcpServers": {"qui": {"type": "http", "url": url, "headers": {"X-API-Key": key}}}}, f)
    env = dict(os.environ, QUI_MCP_URL=url, QUI_MCP_KEY=key, QUI_MCP_CONFIG=config)
    started = time.monotonic()
    proc = subprocess.Popen(command.replace("{config}", shlex.quote(config)), shell=True, cwd=workdir, env=env, text=True,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    try:
        out, err = proc.communicate(prompt, timeout=timeout)
        code = proc.returncode
    except subprocess.TimeoutExpired:
        os.killpg(proc.pid, signal.SIGKILL)
        out, _ = proc.communicate()
        err, code = "timed out after %ds" % timeout, -1
    seconds = time.monotonic() - started
    try:
        reply = json.loads(out)
    except ValueError:
        reply = None
    if isinstance(reply, dict):
        return {"answer": str(reply.get("result", "")), "turns": reply.get("num_turns"), "cost": reply.get("total_cost_usd"),
                "code": code, "stderr": err, "seconds": seconds}
    return {"answer": out, "turns": None, "cost": None, "code": code, "stderr": err, "seconds": seconds}


def stub_state(rig):
    counts = Counter({k: v for k, v in rig.stub("/_counts").items() if not k.startswith("? ")})
    return counts, list(rig.stub("/_deleted")), rig.stub("/_changes")


def run_job(number, job, rig, recorder, args, url, out):
    ctx = Context(rig=rig)
    prompt = job.prompt(ctx) if callable(job.prompt) else job.prompt
    counts, deleted, changes = stub_state(rig)
    recorder.take()
    workdir = tempfile.mkdtemp(prefix="client-", dir=out)
    client = run_client(args.client, url, rig.key, workdir, prompt, args.timeout)
    ctx.calls = tool_calls(recorder.take())
    ctx.answer = client["answer"]
    after_counts, after_deleted, after_changes = stub_state(rig)
    ctx.counts = dict(after_counts - counts)
    ctx.deleted = [h for h in after_deleted if h not in deleted]
    ctx.changes = after_changes[len(changes):]
    tool_ok, tool_why = job.tools(ctx)
    fake_ok, fake_why = job.fake(ctx)
    if client["code"] != 0:
        tool_ok, tool_why = False, "the client exited with %s: %s" % (client["code"], client["stderr"].strip()[-300:])
    return {"number": number, "job": job.name, "prompt": prompt, "tools": [c["name"] for c in ctx.calls], "turns": client["turns"],
            "cost": client["cost"], "seconds": round(client["seconds"], 1), "tool_ok": tool_ok, "tool_why": tool_why,
            "fake_ok": fake_ok, "fake_why": fake_why, "answer": ctx.answer, "calls": ctx.calls, "fake": ctx.counts, "changes": ctx.changes,
            "deleted": ctx.deleted}


def mark(ok):
    return "pass" if ok else "FAIL"


def report(results, egress, rig_code, out):
    lines = ["| # | Job | Tools called | Turns | Tool | Fake |", "|---|---|---|---|---|---|"]
    for r in results:
        tools = ", ".join("%s ×%d" % (n, c) if c > 1 else n for n, c in Counter(r["tools"]).items()) or "none"
        lines.append("| %d | %s | %s | %s | %s | %s |" % (r["number"], r["job"], tools, r["turns"] if r["turns"] is not None else "?",
                                                         mark(r["tool_ok"]), mark(r["fake_ok"])))
    failures = [r for r in results if not (r["tool_ok"] and r["fake_ok"])]
    lines.append("")
    passed = len(results) - len(failures)
    lines.append("%d of %d jobs passed." % (passed, len(results)))
    costs = [r["cost"] for r in results if r["cost"] is not None]
    if costs:
        lines.append("The client reported a cost of $%.2f." % sum(costs))
    lines.append("Outside hosts that qui or the fake looked up: %s." % (", ".join(egress) or "none"))
    if rig_code and not egress:
        lines.append("The rig exited with status %s; its output is in noegress.err and qui.out." % rig_code)
    for r in failures:
        lines.append("")
        lines.append("Job %d, %s:" % (r["number"], r["job"]))
        for ok, why in ((r["tool_ok"], r["tool_why"]), (r["fake_ok"], r["fake_why"])):
            if not ok:
                lines.append("- " + why)
    text = "\n".join(lines) + "\n"
    with open(os.path.join(out, "report.md"), "w") as f:
        f.write(text)
    with open(os.path.join(out, "jobs.json"), "w") as f:
        json.dump(results, f, indent=1)
    return text, not failures and not egress and not rig_code


def main():
    parser = argparse.ArgumentParser(description="Give an MCP client each job of the MCP job suite against a local rig.")
    parser.add_argument("--client", default=CLAUDE, help="the command of a headless MCP client; it reads the job on stdin, "
                        "and {config} becomes the path of an MCP config file (default: Claude Code)")
    parser.add_argument("--qui", default=os.path.join(REPO, "qui"), help="the qui binary (default: ./qui from make backend)")
    parser.add_argument("--out", default=os.path.expanduser("~/.cache/qui-mcpjobs/" + time.strftime("%Y%m%d-%H%M%S")))
    parser.add_argument("--jobs", help="run only these jobs, by number, for example 1,3,9")
    parser.add_argument("--timeout", type=int, default=600, help="the most seconds that the client may take for one job")
    args = parser.parse_args()

    numbers = [int(n) for n in args.jobs.split(",")] if args.jobs else range(1, len(JOBS) + 1)
    args.out = os.path.abspath(args.out)
    os.makedirs(args.out, exist_ok=True)
    noegress = os.path.join(args.out, "noegress")
    subprocess.run(["go", "build", "-o", noegress, "./scripts/noegress"], cwd=REPO, check=True, env=dict(os.environ, GOPROXY="off"))
    rig = Rig(os.path.abspath(args.qui), noegress, args.out, 60)
    results = []
    try:
        rig.set_up()
        recorder = Recorder()
        server = proxy(rig, recorder, args.out)
        url = "http://127.0.0.1:%d/api/mcp" % server.server_address[1]
        for n in numbers:
            print("job %d: %s" % (n, JOBS[n - 1].name), file=sys.stderr, flush=True)
            results.append(run_job(n, JOBS[n - 1], rig, recorder, args, url, args.out))
        server.shutdown()
        server.server_close()
    finally:
        code, egress = rig.stop()
    text, ok = report(results, egress, code, args.out)
    print(text + "\nThe answers and every tool call are in " + os.path.join(args.out, "jobs.json"))
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
