#!/usr/bin/env python3
"""Private loopback HTTP host for the fail-closed VISTA R1 runtime."""

from __future__ import annotations

import argparse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import sys
from threading import Thread

sys.path.insert(0, str(Path(__file__).parent))
from runtime import SIMULATION_ADAPTER_MODE, CheckikHttpAdapter, ContractError, Runtime  # noqa: E402
from iot import IotBridge, TlsSettings  # noqa: E402
from simulation_proof import attestation_key  # noqa: E402


def load_config(path: Path) -> dict:
    value = json.loads(path.read_text())
    if not isinstance(value, dict):
        raise ValueError("runtime config must be an object")
    return value


class Handler(BaseHTTPRequestHandler):
    runtime: Runtime
    token: str

    def log_message(self, _format: str, *_args: object) -> None:
        return

    def reply(self, status: HTTPStatus, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        value = json.loads(self.rfile.read(length) or b"{}")
        if not isinstance(value, dict):
            raise ContractError("request_malformed")
        return value

    def authorized(self) -> bool:
        return bool(self.token) and self.headers.get("Authorization") == f"Bearer {self.token}"

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/health":
            self.reply(HTTPStatus.OK, {"ok": True, "runtime": "vista-r1"})
        elif self.path == "/status":
            if not self.authorized():
                self.reply(HTTPStatus.UNAUTHORIZED, {"error": "unauthorized"})
                return
            self.reply(HTTPStatus.OK, self.runtime.status())
        elif self.path.startswith("/runs/"):
            if not self.authorized():
                self.reply(HTTPStatus.UNAUTHORIZED, {"error": "unauthorized"})
                return
            run = self.runtime.get(self.path.removeprefix("/runs/"))
            self.reply(HTTPStatus.OK if run else HTTPStatus.NOT_FOUND, run or {"error": "run_not_found"})
        else:
            self.reply(HTTPStatus.NOT_FOUND, {"error": "not_found"})

    def do_POST(self) -> None:  # noqa: N802
        if not self.authorized():
            self.reply(HTTPStatus.UNAUTHORIZED, {"error": "unauthorized"})
            return
        try:
            if self.path == "/runs":
                self.reply(HTTPStatus.CREATED, self.runtime.submit(self.body()))
            elif self.path.startswith("/runs/") and self.path.endswith("/cancel"):
                run_id = self.path.removeprefix("/runs/").removesuffix("/cancel").rstrip("/")
                run = self.runtime.cancel_run(run_id)
                self.reply(HTTPStatus.OK if run else HTTPStatus.NOT_FOUND, run or {"error": "run_not_found"})
            elif self.path == "/stop":
                self.runtime.stop()
                self.reply(HTTPStatus.ACCEPTED, self.runtime.status())
            else:
                self.reply(HTTPStatus.NOT_FOUND, {"error": "not_found"})
        except ContractError as error:
            self.reply(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except (ValueError, json.JSONDecodeError):
            self.reply(HTTPStatus.BAD_REQUEST, {"error": "request_malformed"})


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    args = parser.parse_args()
    config = load_config(args.config)
    adapter = None
    proof_key = None
    if config.get("adapterMode") in ("fake_follower", SIMULATION_ADAPTER_MODE):
        adapter_url = config.get("checkikAdapterUrl")
        adapter_token = os.environ.get("VISTA_CHECKIK_ADAPTER_TOKEN", "")
        if not isinstance(adapter_url, str) or not adapter_url or not adapter_token:
            raise SystemExit("Explicit adapter URL and VISTA_CHECKIK_ADAPTER_TOKEN are required")
        adapter = CheckikHttpAdapter(adapter_url, adapter_token)
        if config.get("adapterMode") == SIMULATION_ADAPTER_MODE:
            if config.get("hardwareEnabled") is not False:
                raise SystemExit("The MuJoCo simulation mode requires hardwareEnabled to be false")
            # The proof key may be a dedicated secret; it defaults to a key derived from the adapter token. Without it no run can be attested.
            proof_secret = os.environ.get("VISTA_SIMULATION_ATTESTATION_KEY", "") or adapter_token
            proof_key = attestation_key(proof_secret)
    Handler.runtime = Runtime(config, adapter, proof_key)
    Handler.token = os.environ.get("VISTA_RUNTIME_TOKEN", "")
    if not Handler.token:
        raise SystemExit("VISTA_RUNTIME_TOKEN is required")
    host = config.get("bindHost", "127.0.0.1")
    port = config.get("port", 8015)
    server = ThreadingHTTPServer((host, port), Handler)
    bridge = None
    iot = config.get("iot")
    if isinstance(iot, dict) and iot.get("enabled") is True:
        required = {name: os.environ.get(name, "") for name in ("VISTA_IOT_ENDPOINT", "VISTA_IOT_CA_PATH", "VISTA_IOT_CERTIFICATE_PATH", "VISTA_IOT_PRIVATE_KEY_PATH")}
        if not all(required.values()):
            raise SystemExit("AWS IoT TLS endpoint and certificate paths are required when iot.enabled is true")
        bridge = IotBridge(iot, Handler.runtime)
        bridge.connect(TlsSettings(endpoint=required["VISTA_IOT_ENDPOINT"], thing_name=iot["thingName"], ca_path=required["VISTA_IOT_CA_PATH"], certificate_path=required["VISTA_IOT_CERTIFICATE_PATH"], private_key_path=required["VISTA_IOT_PRIVATE_KEY_PATH"]))
    def shutdown(_signal, _frame):
        if bridge: bridge.close()
        # BaseServer.shutdown waits for serve_forever to finish. Run it from a
        # different thread so a POSIX signal delivered to this main thread does
        # not deadlock the loop it is trying to stop.
        Thread(target=server.shutdown, daemon=True).start()
    signal.signal(signal.SIGTERM, shutdown)
    signal.signal(signal.SIGINT, shutdown)
    try:
        server.serve_forever()
    finally:
        if bridge: bridge.close()
        server.server_close()


if __name__ == "__main__":
    main()
