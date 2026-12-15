"""Execution telemetry for the Desktop's Digital Twin (`vista.so101.telemetry.v1`): one JSON line per sample on stdout, at most `hz` per second.

It only repeats what the executor already read from the follower for its own tracking check, so it adds no serial traffic and opens no port.
The control loop never waits for it: `offer` replaces the latest sample (no lock, no I/O) and a separate thread writes it. A sample the reader is too
slow for is dropped, and a write error ends telemetry without touching the run or its Stop path. Nothing is stored or sent to the server.
Units: arm joints in degrees (the follower's calibrated frame), gripper in percent.
"""
import math
import threading

SCHEMA = 'vista.so101.telemetry.v1'


def _joints(pose):
    """{'<joint>.pos': value} -> {'<joint>': value}; a missing or non-finite reading is left out rather than invented."""
    return {key[:-4]: round(float(v), 2) for key, v in (pose or {}).items() if key.endswith('.pos') and isinstance(v, (int, float)) and math.isfinite(v)}


class TelemetryEmitter:
    def __init__(self, write, hz=10.0):
        self._write, self._period, self._latest, self._seq = write, 1.0 / hz, None, 0
        self._closed = threading.Event()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def offer(self, sample):
        self._latest = sample

    def _send(self):
        sample, self._latest = self._latest, None
        if sample is None:
            return
        self._seq += 1
        self._write({'type': 'telemetry', 'schema': SCHEMA, 'seq': self._seq, 't': round(sample['t'], 3), 'source': sample['source'], 'phase': sample['phase'],
                     'step': sample['step'], 'measured': _joints(sample['measured']), 'commanded': _joints(sample['commanded'])})

    def _run(self):
        try:
            while not self._closed.wait(self._period):
                self._send()
            self._send()   # the last pose before the run ended
        except Exception:
            pass           # telemetry is display only

    def close(self, timeout=1.0):
        self._closed.set()
        self._thread.join(timeout)
