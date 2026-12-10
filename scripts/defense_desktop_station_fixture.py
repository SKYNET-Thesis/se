#!/usr/bin/env python3
"""Builds a TEST userData folder for the packaged Desktop (fake follower only): execution.json, so101-pair.json and two placeholder calibration files with fake serials.
No commissioning file is written, so the station cannot run a physical program. Nothing here is a real robot's calibration. Usage:
  defense_desktop_station_fixture.py <dataset.json> <edge-identity.json> <edge-agent-dir> <python> <out-dir>"""
import hashlib, json, os, sys
from pathlib import Path
dataset, identity, agent, python, out = sys.argv[1:6]
org = json.load(open(dataset))['identities']['school']
out = Path(out); out.mkdir(parents=True, exist_ok=True, mode=0o700)
JOINTS = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper']
cal = {j: {'id': i + 1, 'drive_mode': 0, 'homing_offset': 0, 'range_min': 100, 'range_max': 3900} for i, j in enumerate(JOINTS)}
def write(p, o): Path(p).parent.mkdir(parents=True, exist_ok=True); Path(p).write_text(json.dumps(o, indent=2)); return p
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
fol = write(out / 'calibration/so_follower/demo_follower.json', cal); lea = write(out / 'calibration/so_leader/demo_leader.json', cal)
side = lambda serial, f: {'usbSerial': serial, 'acceptedConfigNames': [Path(f).name], 'calibrationDir': str(Path(f).parent), 'calibrationSha256': sha(f)}
write(out / 'so101-pair.json', {'schema': 'vista.so101.pair.v1', 'pairId': 'so101-pair', 'operatorOrganizationId': org, 'leader': side('DEMOLEADER0001', lea), 'follower': side('DEMOFOLLOWER0001', fol)})
write(out / 'execution.json', {'agentDir': agent, 'python': python, 'identity': identity, 'modelDir': str(out / 'model')})
(out / 'model').mkdir(exist_ok=True)
print('station fixture written to', out)
