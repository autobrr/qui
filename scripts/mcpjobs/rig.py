#!/usr/bin/env python3
import os
import socket
import socketserver
import subprocess
import sys
import threading
import time
import urllib.request

QUI_BIN, DIR, COUNT = sys.argv[1], sys.argv[2], sys.argv[3]
STUB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "memrig", "stub.py")
QUI_PORT, STUB_PORT = 17476, 18080


def pump(src, dst):
    try:
        while data := src.recv(65536):
            dst.sendall(data)
    except OSError:
        pass
    finally:
        for s in (src, dst):
            try:
                s.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def bridge(path, port):
    class Handler(socketserver.BaseRequestHandler):
        def handle(self):
            upstream = socket.create_connection(("127.0.0.1", port))
            back = threading.Thread(target=pump, args=(upstream, self.request), daemon=True)
            back.start()
            pump(self.request, upstream)
            back.join()
            upstream.close()

    class Server(socketserver.ThreadingUnixStreamServer):
        daemon_threads = True

    if os.path.exists(path):
        os.unlink(path)
    server = Server(path, Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()


def wait(url):
    for _ in range(200):
        try:
            urllib.request.urlopen(url, timeout=2).read()
            return
        except OSError:
            time.sleep(0.2)
    sys.exit("rig: %s never answered" % url)


stub = subprocess.Popen([sys.executable, STUB, str(STUB_PORT), COUNT])
env = dict(os.environ, QUI__HOST="127.0.0.1", QUI__PORT=str(QUI_PORT), QUI__CHECK_FOR_UPDATES="false",
           QUI__LOG_LEVEL="INFO", QUI__EXPERIMENTAL_FEATURES="mcp")
data = os.path.join(DIR, "data")
os.makedirs(os.path.join(data, "logs"), exist_ok=True)
log = open(os.path.join(DIR, "qui.out"), "wb")
qui = subprocess.Popen([QUI_BIN, "serve", "--config-dir", data, "--data-dir", data,
                        "--log-path", os.path.join(data, "logs", "qui.log")], env=env, stdout=log, stderr=log)
try:
    wait("http://127.0.0.1:%d/api/v2/app/version" % STUB_PORT)
    wait("http://127.0.0.1:%d/health" % QUI_PORT)
    bridge(os.path.join(DIR, "qui.sock"), QUI_PORT)
    bridge(os.path.join(DIR, "stub.sock"), STUB_PORT)
    print("ready", flush=True)
    sys.stdin.read()
finally:
    for p in (qui, stub):
        p.terminate()
    for p in (qui, stub):
        try:
            p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            p.kill()
