#!/usr/bin/env python3
"""Publish the delivered practicals as the demo Instructor, through the public API (never SQL). Level 1: Blockly only. Level 2: all four. Idempotent."""
import json, sys, urllib.request, urllib.error
API = 'http://127.0.0.1:3101/api/v1'; JW = 'http://127.0.0.1:54323'
data = json.load(open(sys.argv[1])); me = data['identities']['accounts']['instructor']
tok = json.load(urllib.request.urlopen(f"{JW}/token?sub={me['authUserId']}"))['access_token']
def call(method, path, body=None):
    req = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok})
    try:
        with urllib.request.urlopen(req) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
for room, wanted in (('level1', ('Blockly',)), ('level2', ('Blockly', 'Python'))):
    cid = data['classes'][room]['classroomId']
    status, rows = call('GET', f'/classrooms/{cid}/assignments')
    for row in (rows if isinstance(rows, list) else rows.get('items', [])):
        title = row.get('title') or row.get('assignment_title') or ''
        if row.get('status') == 'draft' and title.startswith(wanted):
            s, _ = call('POST', f"/classrooms/{cid}/assignments/{row.get('assignment_id') or row.get('id')}/publish", {})
            print('publish', room, title[:40], s)
