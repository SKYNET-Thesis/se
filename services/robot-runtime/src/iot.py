"""AWS IoT Core transport; MQTT only carries authorised high-level jobs."""
from __future__ import annotations
import base64
import hashlib
import hmac
import json
import logging
import os
import ssl
import stat
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable

LOG = logging.getLogger(__name__)

ATTESTATION_DOMAIN = "vista-sim-attest-v1"

def attestation_message(command_id: str, run_id: str, robot_id: str, result: str, attestation: str) -> bytes:
    """The exact bytes that are signed; the Education API recomputes them from the event (iot edge-attestation.ts). `attestation` is the string that is signed and sent as is."""
    return f"{ATTESTATION_DOMAIN}\n{command_id}\n{run_id}\n{robot_id}\n{result}\n{attestation}".encode("utf-8")

def load_attestation_signer(env: dict[str, str] | None = None) -> tuple[str, bytes] | None:
    """(kid, key) from VISTA_EDGE_ATTESTATION_KID and the file VISTA_EDGE_ATTESTATION_KEY_FILE (base64, >= 32 bytes, mode 0600). Anything missing or unsafe disables signing (the run then
    simply cannot be verified as a simulation); the key is never logged and never put in a payload."""
    env = os.environ if env is None else env
    kid, path = env.get("VISTA_EDGE_ATTESTATION_KID", ""), env.get("VISTA_EDGE_ATTESTATION_KEY_FILE", "")
    if not kid or not path: return None
    try:
        if os.stat(path).st_mode & (stat.S_IRWXG | stat.S_IRWXO): LOG.warning("attestation key file is accessible by others; signing disabled"); return None
        with open(path, "r", encoding="utf-8") as handle: key = base64.b64decode(handle.read().strip(), validate=True)
    except (OSError, ValueError):
        LOG.warning("attestation key unreadable; signing disabled"); return None
    if len(key) < 32: LOG.warning("attestation key too short; signing disabled"); return None
    return kid, key

@dataclass(frozen=True)
class TlsSettings:
    endpoint: str
    thing_name: str
    ca_path: str
    certificate_path: str
    private_key_path: str

class IotBridge:
    """Rejects unsafe envelopes before delegating only run jobs to Runtime."""
    def __init__(self, config: dict[str, Any], runtime: Any, *, clock: Callable[[], int] | None = None, attestation_signer: tuple[str, bytes] | None = None):
        self.config, self.runtime = config, runtime
        self._signer = attestation_signer if attestation_signer is not None else load_attestation_signer()
        self.clock = clock or (lambda: round(time.time() * 1000))
        self.topic_prefix, self.thing_name = str(config["topicPrefix"]).rstrip("/"), str(config["thingName"])
        # The envelope identity is the robot id the Education API uses (the database robot UUID, also the topic segment); the Thing name only names the
        # MQTT client and the shadow. Without `robotId` the Thing name is used, as before.
        self.robot_id = str(config.get("robotId") or config["thingName"])
        self.last_sequence, self.acks, self._publications, self._client, self.connected = -1, [], [], None, False
        self._shadow_publications: list[tuple[str, dict[str, Any]]] = []
        self._seen_commands: dict[str, tuple[str, str | None]] = {}
        self._run_by_command: dict[str, str] = {}      # command id -> runtime run id, so a cancel is bound to the run it names
        self._max_seen_commands = max(1, int(config.get("commandDedupLimit", 1024)))
        self._retry_seconds = 1
        self._reported: set[tuple[str, str]] = set()
        self._lock = threading.Lock()
        self._watchers: list[threading.Thread] = []
        self._closing = threading.Event()
        # Idle Device Shadow heartbeat: the Education API refuses a start when the Shadow is older than its freshness limit, so an idle edge keeps reporting.
        self._heartbeat_seconds = min(10.0, max(1.0, float(config.get("heartbeatSeconds", 5))))
        self._heartbeat_timer: threading.Timer | None = None
        # Command-correlated simulation telemetry (status "telemetry"): per-command last sequence, count and last publish time.
        self._telemetry_sequence: dict[str, int] = {}
        self._telemetry_count: dict[str, int] = {}
        self._telemetry_last_s: dict[str, float] = {}
    def _publish(self, suffix: str, value: dict[str, Any]) -> None:
        topic = f"{self.topic_prefix}/{suffix}"; self._publications.append((topic, value))
        if self._client is not None and self.connected: self._client.publish(topic, json.dumps(value, separators=(",", ":")), qos=1)
    def shadow_topic(self, operation: str = "update") -> str:
        return f"$aws/things/{self.thing_name}/shadow/{operation}"
    def _runtime_kind(self) -> str:
        """What this edge runtime is. R1 only drives the checked fake follower today, so it can never report PHYSICAL_ROBOT."""
        runtime_config = getattr(self.runtime, "config", None)
        adapter = runtime_config.get("adapterMode") if isinstance(runtime_config, dict) else None
        return "MOCK_RUNTIME" if self.config.get("fakeRobot") is True or adapter == "fake_follower" else "UNVERIFIED_RUNTIME"
    def _report_shadow(self, status: dict[str, Any]) -> None:
        """Device Shadow `reported` state: last-known edge state for the console and the API. No secrets, no joint data, no commands."""
        kind = self._runtime_kind()
        runtime_config = getattr(self.runtime, "config", None)
        adapter = runtime_config.get("adapterMode") if isinstance(runtime_config, dict) else None
        # R1 drives only the checked fake follower: there is no physical hardware, so the Shadow must say so even though the runtime's own
        # `hardwareEnabled` config switch is on (it enables the simulated follower). Readiness fields are reported honestly: nothing is armed or calibrated.
        reported = {"schemaVersion": 1, "connection": "connected" if self.connected else "disconnected", "runtimeKind": kind,
                    "hardwareEnabled": False if kind != "PHYSICAL_ROBOT" else status.get("hardwareEnabled") is True, "stopped": status.get("stopped") is True,
                    "activeRunId": status.get("activeRunId") if isinstance(status.get("activeRunId"), str) else None,
                    "lastCommandSequence": max(0, self.last_sequence), "adapterMode": adapter if isinstance(adapter, str) and adapter else "unknown",
                    "armed": False, "calibrationReady": False, "fault": None, "reportedAtMs": self.clock()}
        topic, payload = self.shadow_topic(), {"state": {"reported": reported}}
        self._shadow_publications.append((topic, payload))
        if self._client is not None and self.connected: self._client.publish(topic, json.dumps(payload, separators=(",", ":")), qos=1)
    def drain_shadow_publications(self) -> list[tuple[str, dict[str, Any]]]:
        result, self._shadow_publications = self._shadow_publications, []; return result
    def drain_publications(self) -> list[tuple[str, dict[str, Any]]]:
        result, self._publications = self._publications, []; return result
    def _ack(self, command: dict[str, Any], status: str, code: str | None = None) -> None:
        # The Education feedback worker needs eventId (idempotency), sequence (ordering) and occurredAtMs; `atMs` is kept for older readers.
        sequence = command.get("sequence") if isinstance(command.get("sequence"), int) and not isinstance(command.get("sequence"), bool) else 0
        ack = {"schemaVersion": 1, "kind": "ack", "robotId": self.robot_id, "commandId": command.get("commandId"), "status": status, "atMs": self.clock(),
               "eventId": f"{command.get('commandId')}:ack:{status}", "sequence": max(0, sequence), "occurredAtMs": self.clock()}
        if code: ack["code"] = code
        self.acks.append(ack); self._publish("ack", ack)
    _EXECUTION = {"running": "executing", "succeeded": "completed"}
    _TERMINAL = {"succeeded", "failed", "preflight_failed", "cancelled", "stopped", "timeout"}
    def report_progress(self, command_id: str, sequence: int, snapshot: dict[str, Any]) -> None:
        """Publish the run's execution lifecycle (executing, then completed or failed) as `status` events the feedback worker understands.
        Each (command, status) is published once; sequences continue after the ack so ordering is strict."""
        state = snapshot.get("state") if isinstance(snapshot, dict) else None
        if isinstance(snapshot, dict): self._publish_telemetry(command_id, snapshot.get("telemetry"), terminal=state in self._TERMINAL)
        status = self._EXECUTION.get(state) if isinstance(state, str) else None
        if status is None and state in self._TERMINAL: status = "failed"
        if status is None: return
        with self._lock:
            if (command_id, status) in self._reported: return
            self._reported.add((command_id, status))
        event = {"schemaVersion": 1, "kind": "status", "robotId": self.robot_id, "commandId": command_id, "status": status,
                 "eventId": f"{command_id}:status:{status}", "sequence": sequence + (1 if status == "executing" else 2), "occurredAtMs": self.clock(), "atMs": self.clock()}
        code = snapshot.get("errorCode") if isinstance(snapshot.get("errorCode"), str) else (state if status == "failed" else None)
        if code: event["code"] = code
        self._publish("status", event)
        if status == "completed" and state == "succeeded": self._publish_attestation(command_id, sequence, snapshot)
    def _publish_attestation(self, command_id: str, sequence: int, snapshot: dict[str, Any]) -> None:
        """After a successful MuJoCo run only: sign the run's attestation (already verified step by step by R1) so the Education API can judge it. Once per command."""
        attestation, run_id = snapshot.get("simulation"), snapshot.get("runId")
        if self._signer is None or not isinstance(attestation, dict) or not isinstance(run_id, str) or not run_id: return
        with self._lock:
            if (command_id, "attestation") in self._reported: return
            self._reported.add((command_id, "attestation"))
        kid, key = self._signer
        signed = json.dumps(attestation, sort_keys=True, separators=(",", ":"))
        signature = hmac.new(key, attestation_message(command_id, run_id, self.robot_id, "completed", signed), hashlib.sha256).hexdigest()
        now = self.clock()
        self._publish("status", {"schemaVersion": 1, "kind": "status", "status": "simulation_attestation", "robotId": self.robot_id, "commandId": command_id, "runId": run_id,
                                 "result": "completed", "kid": kid, "attestation": signed, "signature": signature, "eventId": f"{command_id}:attestation", "sequence": sequence + 3,
                                 "occurredAtMs": now, "atMs": now})
    def _publish_telemetry(self, command_id: str, telemetry: Any, *, terminal: bool = False) -> None:
        """Relay a validated SIMULATION frame on the `status` topic, correlated to the command, for the Education API's Digital Twin bridge.
        Never carries setpoints; one frame per telemetry sequence, at most 2 per second and 120 per command (the final frame bypasses only the rate limit)."""
        if not isinstance(telemetry, dict) or telemetry.get("source_mode") != "SIMULATION" or telemetry.get("robot_id") != self.robot_id: return
        sequence = telemetry.get("sequence")
        if isinstance(sequence, bool) or not isinstance(sequence, int) or sequence < 0: return
        with self._lock:
            if sequence <= self._telemetry_sequence.get(command_id, -1) or self._telemetry_count.get(command_id, 0) >= 120: return
            now = time.monotonic(); last = self._telemetry_last_s.get(command_id)
            if not terminal and last is not None and now - last < 0.5: return
            self._telemetry_sequence[command_id], self._telemetry_last_s[command_id] = sequence, now
            self._telemetry_count[command_id] = self._telemetry_count.get(command_id, 0) + 1
            while len(self._telemetry_sequence) > 64:
                oldest = next(iter(self._telemetry_sequence)); self._telemetry_sequence.pop(oldest); self._telemetry_count.pop(oldest, None); self._telemetry_last_s.pop(oldest, None)
        self._publish("status", {"schemaVersion": 1, "kind": "status", "status": "telemetry", "robotId": self.robot_id, "commandId": command_id,
                                 "eventId": f"{command_id}:telemetry:{sequence}", "sequence": sequence, "occurredAtMs": self.clock(), "telemetry": telemetry})
    def _schedule_heartbeat(self) -> None:
        if self._closing.is_set(): return
        timer = threading.Timer(self._heartbeat_seconds, self._heartbeat); timer.daemon = True
        previous, self._heartbeat_timer = self._heartbeat_timer, timer
        if previous is not None: previous.cancel()
        timer.start()
    def _heartbeat(self) -> None:
        try:
            if self.connected and self.config.get("deviceShadow", True) is not False: self._report_shadow(self.runtime.status())
        except Exception as error:  # a failed status read must never stop the heartbeat loop or publish invented readiness
            LOG.warning("shadow heartbeat skipped: %s", type(error).__name__)
        finally:
            if self.connected: self._schedule_heartbeat()
    def _watch(self, command_id: str, sequence: int, run_id: str, deadline_s: float = 900.0) -> None:
        end = time.monotonic() + deadline_s
        while not self._closing.is_set() and time.monotonic() < end:
            snapshot = self.runtime.get(run_id) if hasattr(self.runtime, "get") else None
            if isinstance(snapshot, dict):
                self.report_progress(command_id, sequence, snapshot)
                if snapshot.get("state") in self._TERMINAL: return
            self._closing.wait(0.5)
    def _track(self, command_id: str, sequence: int, snapshot: Any) -> None:
        if not isinstance(snapshot, dict): return
        self.report_progress(command_id, sequence, snapshot)
        run_id = snapshot.get("runId")
        if snapshot.get("state") in self._TERMINAL or not isinstance(run_id, str) or self.config.get("watchProgress", True) is False: return
        thread = threading.Thread(target=self._watch, args=(command_id, sequence, run_id), daemon=True, name=f"iot-watch-{command_id[:8]}")
        self._watchers.append(thread); thread.start()
    def _remember_command(self, command_id: str, status: str, code: str | None) -> None:
        self._seen_commands[command_id] = (status, code)
        while len(self._seen_commands) > self._max_seen_commands: self._seen_commands.pop(next(iter(self._seen_commands)))
    def _handle_cancel(self, command: dict[str, Any]) -> None:
        """Stop Execution for ONE run. Bound to this robot, to the target command's own run and to a run that is still active, so a stale or
        misdirected cancel can never stop an unrelated later run. The ACK only says the request was accepted; the stop is reported solely by the
        target command's terminal status (`failed`, code `cancelled`) published by the watcher after the runtime has actually stopped the run."""
        command_id, robot_id, sequence, expires, payload = command.get("commandId"), command.get("robotId"), command.get("sequence"), command.get("expiresAtMs"), command.get("payload")
        if not isinstance(command_id, str) or not command_id or robot_id != self.robot_id or not isinstance(sequence, int) or isinstance(sequence, bool) or not isinstance(expires, int): self._ack(command, "rejected", "command_identity_invalid"); return
        previous = self._seen_commands.get(command_id)
        if previous is not None: self._ack(command, *previous); return
        if expires <= self.clock(): self._ack(command, "rejected", "command_expired"); return
        if sequence <= self.last_sequence: self._ack(command, "rejected", "command_replayed"); return
        if not isinstance(payload, dict) or set(payload) != {"targetCommandId", "runId", "reason"} or not all(isinstance(payload[k], str) and payload[k] for k in payload): self._ack(command, "rejected", "command_payload_invalid"); return
        self.last_sequence = sequence
        target_run = self._run_by_command.get(payload["targetCommandId"])
        status, code = "rejected", "cancel_target_unknown"
        if target_run is not None and target_run == payload["runId"]:
            active = self.runtime.status().get("activeRunId")
            if active == target_run:
                snapshot = self.runtime.cancel_run(target_run) if hasattr(self.runtime, "cancel_run") else None
                status, code = ("accepted", None) if isinstance(snapshot, dict) else ("rejected", "cancel_unavailable")
            else: code = "cancel_target_not_active"
        elif target_run is not None: code = "cancel_target_mismatch"
        self._remember_command(command_id, status, code); self._ack(command, status, code)

    def handle_command(self, command: Any) -> None:
        if isinstance(command, dict) and command.get("schemaVersion") == 1 and command.get("kind") == "cancel": self._handle_cancel(command); return
        if not isinstance(command, dict) or command.get("schemaVersion") != 1 or command.get("kind") != "run": self._ack(command if isinstance(command, dict) else {}, "rejected", "command_invalid"); return
        command_id, robot_id, sequence, expires = command.get("commandId"), command.get("robotId"), command.get("sequence"), command.get("expiresAtMs")
        if not isinstance(command_id, str) or not command_id or robot_id != self.robot_id or not isinstance(sequence, int) or isinstance(sequence, bool) or not isinstance(expires, int): self._ack(command, "rejected", "command_identity_invalid"); return
        previous = self._seen_commands.get(command_id)
        if previous is not None: self._ack(command, *previous); return
        if expires <= self.clock(): self._ack(command, "rejected", "command_expired"); return
        if sequence <= self.last_sequence: self._ack(command, "rejected", "command_replayed"); return
        payload = command.get("payload")
        if not isinstance(payload, dict): self._ack(command, "rejected", "command_payload_invalid"); return
        self.last_sequence = sequence
        status, code = "rejected", "runtime_rejected"
        try:
            snapshot = self.runtime.submit(payload); state = snapshot.get("state") if isinstance(snapshot, dict) else None
            status, code = ("accepted" if state not in {"preflight_failed", "failed"} else "rejected"), (snapshot.get("errorCode") if isinstance(snapshot, dict) else "runtime_response_invalid")
        except Exception as error:
            LOG.warning("iot command rejected: %s", type(error).__name__)
        self._remember_command(command_id, status, code); self._ack(command, status, code)
        if status == "accepted":
            if isinstance(snapshot, dict) and isinstance(snapshot.get("runId"), str):
                self._run_by_command[command_id] = snapshot["runId"]
                while len(self._run_by_command) > self._max_seen_commands: self._run_by_command.pop(next(iter(self._run_by_command)))
            self._track(command_id, sequence, snapshot)
        self.publish_state()
    def publish_state(self) -> None:
        status = self.runtime.status()
        if self.config.get("deviceShadow", True) is not False: self._report_shadow(status)
        self._publish("status", {"schemaVersion": 1, "kind": "status", "robotId": self.robot_id, "atMs": self.clock(), "connection": "connected" if self.connected else "disconnected", "hardwareEnabled": status.get("hardwareEnabled") is True, "stopped": status.get("stopped") is True})
        if self.config.get("fakeRobot") is True: self._publish("telemetry", {"schemaVersion": 1, "kind": "telemetry", "robotId": self.robot_id, "source": "fake_follower", "atMs": self.clock(), "sequence": max(0, self.last_sequence), "jointState": {"shoulder_pan": 0, "shoulder_lift": 0, "elbow_flex": 0, "wrist_flex": 0, "wrist_roll": 0, "gripper": 0}})
    def connect(self, tls: TlsSettings, mqtt_factory: Callable[..., Any] | None = None) -> None:
        if mqtt_factory is None:
            try: import paho.mqtt.client as mqtt
            except ImportError as error: raise RuntimeError("paho-mqtt is required for AWS IoT transport") from error
            # paho-mqtt 2.x requires an explicit callback API version; MQTT 3.1.1 over mutual TLS with the Thing name as the client id.
            mqtt_factory = lambda client_id: mqtt.Client(callback_api_version=mqtt.CallbackAPIVersion.VERSION2, client_id=client_id, protocol=mqtt.MQTTv311, clean_session=True)  # noqa: E731
        context = ssl.create_default_context(cafile=tls.ca_path); context.minimum_version = ssl.TLSVersion.TLSv1_2; context.load_cert_chain(tls.certificate_path, tls.private_key_path)
        client = mqtt_factory(client_id=tls.thing_name); client.tls_set_context(context); client.tls_insecure_set(False)
        client.on_connect, client.on_disconnect, client.on_message = self._on_connect, self._on_disconnect, self._on_message
        if self.config.get("deviceShadow", True) is not False and hasattr(client, "will_set"):
            # Last will: if the edge vanishes without a clean disconnect, IoT Core marks the shadow disconnected for it.
            client.will_set(self.shadow_topic(), json.dumps({"state": {"reported": {"connection": "disconnected", "runtimeKind": self._runtime_kind()}}}, separators=(",", ":")), qos=1)
        self._client = client; client.connect_async(tls.endpoint, 8883, keepalive=30); client.loop_start()
    def close(self) -> None:
        self._closing.set()
        if self._heartbeat_timer is not None: self._heartbeat_timer.cancel(); self._heartbeat_timer = None
        if self._client is not None:
            if self.connected and self.config.get("deviceShadow", True) is not False:
                # A clean MQTT disconnect does not fire the last will, so say it ourselves: otherwise the Shadow keeps claiming `connected` until the API's freshness limit.
                try:
                    info = self._client.publish(self.shadow_topic(), json.dumps({"state": {"reported": {"connection": "disconnected", "runtimeKind": self._runtime_kind(), "stopped": True, "activeRunId": None, "reportedAtMs": self.clock()}}}, separators=(",", ":")), qos=1)
                    wait = getattr(info, "wait_for_publish", None)
                    if callable(wait): wait(timeout=2)
                except Exception as error: LOG.warning("could not publish the disconnected shadow on shutdown: %s", type(error).__name__)
            self._client.disconnect(); self._client.loop_stop(); self._client = None
        self.connected = False
    def _on_connect(self, client: Any, _userdata: Any, _flags: Any, reason_code: Any, _properties: Any = None) -> None:
        if int(getattr(reason_code, "value", reason_code)) != 0: LOG.warning("AWS IoT connection refused: %s", reason_code); return
        self.connected, self._retry_seconds = True, 1; client.subscribe(f"{self.topic_prefix}/commands", qos=1); self.publish_state(); self._schedule_heartbeat()
    def _on_disconnect(self, _client: Any, _userdata: Any, *_args: Any) -> None:
        self.connected = False
        if self._heartbeat_timer is not None: self._heartbeat_timer.cancel(); self._heartbeat_timer = None
        self._retry_seconds = min(30, max(1, self._retry_seconds * 2)); LOG.warning("AWS IoT disconnected; bounded reconnect backoff %ss", self._retry_seconds)
    def _on_message(self, _client: Any, _userdata: Any, message: Any) -> None:
        try: command = json.loads(message.payload)
        except (UnicodeDecodeError, json.JSONDecodeError): self._ack({}, "rejected", "command_invalid_json"); return
        if getattr(message, "retain", False):
            # The Education API never publishes commands with the retain flag, so a retained command is a replay by definition: a broker would
            # deliver it again on every reconnect and re-run a motion nobody asked for. Never execute it (the Desktop Edge transport does the same).
            self._ack(command if isinstance(command, dict) else {}, "rejected", "command_replayed"); return
        self.handle_command(command)
