import http.client
import json
import os
import re
import socket
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
QUI_HOST = "127.0.0.1:17476"
STUB_HOST = "127.0.0.1:18080"
INSTANCE = "Stub 1"
PERMISSIONS = [("instances", "write"), ("torrents", "write"), ("crossSeed", "write"), ("dirScan", "write"),
               ("automations", "write"), ("rss", "write"), ("backups", "write"), ("orphanScan", "write"),
               ("externalPrograms", "run"), ("indexers", "write"), ("arr", "write"),
               ("notifications", "write"), ("settings", "write"), ("logs", "write"), ("system", "read")]


class UnixConnection(http.client.HTTPConnection):
    def __init__(self, path, host):
        super().__init__(host, timeout=120)
        self.socket_path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


def send(socket_path, host, method, path, body=None, headers=None):
    conn = UnixConnection(socket_path, host)
    try:
        conn.request(method, path, body=body, headers=dict(headers or {}, Host=host))
        resp = conn.getresponse()
        return resp.status, resp.getheaders(), resp.read()
    finally:
        conn.close()


class Rig:
    def __init__(self, qui_bin, noegress, directory, torrents):
        self.dir = directory
        self.torrents = torrents
        self.cookie = ""
        self.key = ""
        self.instance_id = 0
        self.err = open(os.path.join(directory, "noegress.err"), "w+")
        self.proc = subprocess.Popen([noegress, sys.executable, os.path.join(HERE, "rig.py"), qui_bin, directory, str(torrents)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self.err, text=True)
        if self.proc.stdout.readline().strip() != "ready":
            self.stop()
            sys.exit("the rig did not start; see %s and %s" % (self.err.name, os.path.join(directory, "qui.out")))

    def stop(self):
        if self.proc.poll() is None:
            self.proc.stdin.close()
            try:
                self.proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait()
        self.err.seek(0)
        lines = [line.strip() for line in self.err if line.startswith("noegress:")]
        return self.proc.returncode, [re.sub(r"^noegress: the command looked up (\S+), a host outside this machine$", r"\1", line) for line in lines]

    def raw(self, method, path, body=None, headers=None):
        return send(os.path.join(self.dir, "qui.sock"), QUI_HOST, method, path, body, headers)

    def qui(self, method, path, payload=None):
        headers = {"X-Requested-With": "XMLHttpRequest", "Content-Type": "application/json"}
        if self.cookie:
            headers["Cookie"] = self.cookie
        status, resp_headers, body = self.raw(method, "/api" + path, None if payload is None else json.dumps(payload), headers)
        cookies = [v.split(";", 1)[0] for k, v in resp_headers if k.lower() == "set-cookie"]
        if cookies:
            self.cookie = "; ".join(cookies)
        if status >= 400:
            raise RuntimeError("%s %s answered %d: %s" % (method, path, status, body[:300]))
        return json.loads(body) if body.strip() else None

    def stub(self, path):
        status, _, body = send(os.path.join(self.dir, "stub.sock"), STUB_HOST, "GET", path)
        if status != 200:
            raise RuntimeError("the fake qBittorrent answered %d to %s" % (status, path))
        return json.loads(body)

    def set_up(self):
        login = {"username": "suite", "password": "mcp-job-suite-password"}
        self.qui("POST", "/auth/setup", login)
        self.qui("POST", "/auth/login", login)
        instance = self.qui("POST", "/instances", {"name": INSTANCE, "host": "http://" + STUB_HOST, "username": "admin",
                                                    "password": "x", "hasLocalFilesystemAccess": False})
        self.instance_id = instance["id"]
        for _ in range(240):
            page = self.qui("GET", "/instances/%d/torrents?limit=1" % self.instance_id)
            if page.get("total") == self.torrents:
                break
            time.sleep(0.5)
        else:
            raise RuntimeError("the instance never loaded the %d torrents of the fake" % self.torrents)
        self.allow_deletes(False)
        key = self.qui("POST", "/api-keys", {"name": "MCP job suite", "instanceIds": [],
                                             "permissions": [{"area": a, "level": lv} for a, lv in PERMISSIONS]})
        self.key = key["key"]

    def allow_deletes(self, on):
        self.qui("PUT", "/mcp-settings", {"enabled": True, "allowDeletes": on})

    def instance(self):
        return next(i for i in self.qui("GET", "/instances") if i["id"] == self.instance_id)

    def stand_ins(self, hashes):
        call = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "read_operation", "arguments": {
            "operation": "POST /instances/{instanceID}/torrents/field", "path": {"instanceID": self.instance_id},
            "body": {"field": "hash", "hashes": list(hashes)}}}}
        status, _, body = self.raw("POST", "/api/mcp", json.dumps(call), {
            "X-API-Key": self.key, "Content-Type": "application/json", "Accept": "application/json, text/event-stream"})
        result = json.loads(body).get("result") or {} if status == 200 else {}
        if result.get("isError") or "structuredContent" not in result:
            raise RuntimeError("qui gave no stand-ins for %s: %d %s" % (hashes, status, body[:300]))
        return set(result["structuredContent"]["answer"]["values"])

    def rules(self):
        return self.qui("GET", "/instances/%d/automations" % self.instance_id)

    def log_dir(self):
        return os.path.join(self.dir, "data", "logs")
