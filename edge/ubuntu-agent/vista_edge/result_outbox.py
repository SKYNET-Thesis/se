"""Durable outbox for execution results (PR-REL-1).

A result is written here BEFORE it is posted, and removed from the "to send" set only when the server answers in a way that proves it holds that result.
One file per execution, `<executionId>.json`, mode 0600 in a 0700 directory, written atomically (temp file + fsync + exclusive link), never overwritten.
Nothing secret is stored: no access token, no key, no plan. The file names the device id and API origin it belongs to, so it is never sent to another device or environment.

Delivery status: PENDING (will be retried), DELIVERED (the server's answer shows the same final state), SUPERSEDED (the server already holds a different final
state, e.g. STOPPED or DEVICE_LOST: kept for audit, never re-sent, NEVER written over the server), REJECTED (the server refused it for good: 400/403/404/409...),
ABANDONED (too old or too many attempts). Only PENDING entries are ever sent again.
"""
import contextlib
import fcntl
import json
import os
import re
import time
import uuid

SCHEMA = 'vista.edge.result-outbox.v1'
FINAL = ('COMPLETED', 'FAILED', 'STOPPED', 'TIMED_OUT')
STATUSES = ('PENDING', 'DELIVERED', 'SUPERSEDED', 'REJECTED', 'ABANDONED')
ID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
MAX_ATTEMPTS = 30
MAX_AGE_S = 72 * 3600
KEEP_SETTLED = 50          # settled (non-PENDING) entries kept for audit; older ones are pruned, PENDING ones never
MAX_FILE = 4096


class OutboxError(Exception):
    pass


def classify(error):
    """'retry' (network, timeout, 401 after re-authentication, 408/425/429/5xx) or 'permanent' (any other server refusal: it will answer the same way again)."""
    status = getattr(error, 'status', None)
    if status is None: return 'retry'
    if status in (401, 408, 425, 429) or status >= 500: return 'retry'
    return 'permanent'


def describe(error):
    status = getattr(error, 'status', None)
    return f'HTTP {status}' if status is not None else f'network:{type(error).__name__}'      # a class name only: never a body, a header or a token


def confirm(response, execution_id, report):
    """What the server's answer proves. DELIVERED / SUPERSEDED only for an answer that names this execution and a final state; anything else is UNCLEAR (kept)."""
    if not isinstance(response, dict) or response.get('id') != execution_id or response.get('state') not in FINAL: return 'UNCLEAR'
    same = response['state'] == report['state'] and (response.get('resultCode') or None) == (report.get('code') or None)
    return 'DELIVERED' if same else 'SUPERSEDED'


class Outbox:
    def __init__(self, directory, device_id, api, now=time.time, keep=KEEP_SETTLED, log=lambda **_: None):
        self.dir, self.device_id, self.api, self.now, self.keep, self.log = str(directory), device_id, api.rstrip('/'), now, keep, log

    # ---- files ---------------------------------------------------------------------------------------------------------------------------
    def _path(self, execution_id):
        if not ID_RE.match(str(execution_id)): raise OutboxError('bad_execution_id')
        return os.path.join(self.dir, f'{execution_id}.json')

    @contextlib.contextmanager
    def _locked(self):
        os.makedirs(self.dir, mode=0o700, exist_ok=True)
        os.chmod(self.dir, 0o700)
        fd = os.open(os.path.join(self.dir, '.lock'), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX); yield
        finally:
            os.close(fd)

    def _write_tmp(self, entry):
        tmp = os.path.join(self.dir, f'.tmp-{os.getpid()}-{uuid.uuid4().hex[:8]}')
        data = json.dumps(entry, sort_keys=True).encode()
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, 'wb') as f:
                f.write(data); f.flush(); os.fsync(f.fileno())
        except BaseException:
            with contextlib.suppress(OSError): os.unlink(tmp)
            raise
        return tmp

    def _fsync_dir(self):
        with contextlib.suppress(OSError):
            fd = os.open(self.dir, os.O_RDONLY)
            try: os.fsync(fd)
            finally: os.close(fd)

    def _valid(self, entry, stem):
        d, r = entry.get('delivery'), entry.get('report')
        return (entry.get('schema') == SCHEMA and entry.get('executionId') == stem and ID_RE.match(stem) and isinstance(entry.get('deviceId'), str) and isinstance(entry.get('api'), str)
                and isinstance(d, dict) and d.get('status') in STATUSES and isinstance(r, dict) and r.get('state') in FINAL and isinstance(r.get('engine'), str)
                and isinstance(r.get('physical'), bool) and isinstance(entry.get('createdAt'), (int, float)))

    def _read(self, name):
        path = os.path.join(self.dir, name)
        try:
            with open(path, 'rb') as f: raw = f.read(MAX_FILE + 1)
            entry = json.loads(raw) if len(raw) <= MAX_FILE else None
            if isinstance(entry, dict) and self._valid(entry, name[:-5]): return entry
        except (OSError, ValueError): pass
        with contextlib.suppress(OSError):     # corrupted: set aside, never deleted and never sent
            os.replace(path, f'{path}.corrupt-{int(self.now())}')
        self.log(event='outbox_quarantined', file=name)
        return None

    # ---- API -------------------------------------------------------------------------------------------------------------------------------
    def save(self, execution_id, report):
        """Stores the final result before it is sent. The first report for an execution stands: a different later one never replaces it."""
        path = self._path(execution_id)
        entry = {'schema': SCHEMA, 'executionId': execution_id, 'deviceId': self.device_id, 'api': self.api, 'createdAt': self.now(),
                 'report': {'state': report['state'], 'code': report.get('code'), 'stepsDone': report.get('stepsDone', 0), 'engine': report['engine'], 'physical': report['physical']},
                 'delivery': {'status': 'PENDING', 'attempts': 0, 'lastAttemptAt': None, 'nextAttemptAt': 0, 'lastError': None}}
        with self._locked():
            tmp = self._write_tmp(entry)
            try:
                os.link(tmp, path)                          # exclusive: fails when one exists
            except FileExistsError:
                existing = self._read(f'{execution_id}.json')
                if existing is not None: return existing
                os.link(tmp, path)                          # the old one was corrupt and has been set aside
            except OSError as error:
                raise OutboxError(f'write_failed:{type(error).__name__}')
            finally:
                with contextlib.suppress(OSError): os.unlink(tmp)
            self._fsync_dir()
            self._prune()
        return entry

    def update(self, execution_id, **delivery):
        """Rewrites only the delivery block, atomically. A settled entry is never changed back."""
        with self._locked():
            entry = self._read(f'{execution_id}.json')
            if entry is None: return None
            if entry['delivery']['status'] != 'PENDING': return entry
            entry['delivery'].update(delivery)
            tmp = self._write_tmp(entry)
            try: os.replace(tmp, self._path(execution_id))
            except OSError as error:
                with contextlib.suppress(OSError): os.unlink(tmp)
                raise OutboxError(f'write_failed:{type(error).__name__}')
            self._fsync_dir()
            if entry['delivery']['status'] != 'PENDING': self._prune()
            return entry

    def pending(self, force=False):
        """PENDING entries of THIS device and API that are due. Entries of another device/environment are left alone; old ones become ABANDONED."""
        out = []
        try: names = sorted(n for n in os.listdir(self.dir) if n.endswith('.json') and not n.startswith('.'))
        except FileNotFoundError: return out
        with self._locked():
            for name in names:
                entry = self._read(name)
                if entry is None or entry['delivery']['status'] != 'PENDING': continue
                if entry['deviceId'] != self.device_id or entry['api'] != self.api: continue
                if self.now() - entry['createdAt'] > MAX_AGE_S or entry['delivery']['attempts'] >= MAX_ATTEMPTS:
                    entry['delivery'].update(status='ABANDONED', lastError='age_or_attempt_limit')
                    tmp = self._write_tmp(entry); os.replace(tmp, os.path.join(self.dir, name)); continue
                if force or entry['delivery']['nextAttemptAt'] <= self.now(): out.append(entry)
        return out

    def _prune(self):
        settled = []
        for name in os.listdir(self.dir):
            if name.endswith('.json') and not name.startswith('.'):
                entry = self._read(name)
                if entry and entry['delivery']['status'] != 'PENDING': settled.append((entry['createdAt'], name))
        for _, name in sorted(settled)[:-self.keep] if self.keep else sorted(settled):
            with contextlib.suppress(OSError): os.unlink(os.path.join(self.dir, name))


def backoff_s(attempts, error=None):
    wait = min(5 * 2 ** max(attempts - 1, 0), 600)
    asked = getattr(error, 'retry_after', None)               # a Retry-After / cool-down from the server or the Session is honoured when it is longer
    return max(wait, min(asked, 3600)) if isinstance(asked, (int, float)) else wait


def attempt(call, outbox, entry):
    """ONE delivery attempt of a stored result. Returns the delivery status afterwards. The outbox only changes on a clear answer or a classified failure."""
    execution_id, report = entry['executionId'], entry['report']
    n = entry['delivery']['attempts'] + 1
    stamp = {'attempts': n, 'lastAttemptAt': outbox.now()}
    try:
        response = call('POST', f'/devices/me/robot-executions/{execution_id}/result', report)
    except Exception as error:
        if classify(error) == 'permanent':
            outbox.update(execution_id, **stamp, status='REJECTED', lastError=describe(error)); return 'REJECTED'
        outbox.update(execution_id, **stamp, nextAttemptAt=outbox.now() + backoff_s(n, error), lastError=describe(error)); return 'PENDING'
    verdict = confirm(response, execution_id, report)
    if verdict == 'UNCLEAR':
        outbox.update(execution_id, **stamp, nextAttemptAt=outbox.now() + backoff_s(n), lastError='unclear_response'); return 'PENDING'
    outbox.update(execution_id, **stamp, status=verdict, serverState=response['state'], serverCode=response.get('resultCode'), settledAt=outbox.now(), lastError=None)
    return verdict


def flush(call, outbox, say=lambda *_: None, budget_s=20):
    """Sends every due stored result once. Never starts anything, never sleeps for a backoff, and starts no new attempt after `budget_s` seconds: the caller may be about to list."""
    done, started = {}, time.monotonic()
    for entry in outbox.pending():
        if time.monotonic() - started > budget_s: break
        try: done[entry['executionId']] = attempt(call, outbox, entry)
        except OutboxError: done[entry['executionId']] = 'PENDING'
        say(f"outbox {entry['executionId'][:8]}: {done[entry['executionId']]}")
    return done
