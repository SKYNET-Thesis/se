#!/usr/bin/env python3
"""VISTA Production acceptance E0-E8 (API level), run with TEST accounts of ONE approved test school.

Safety model
  * Credentials are read ONLY from a local JSON file you create yourself: it must live OUTSIDE any Git work tree, be mode 600, and is never printed, logged or copied into the report.
  * Everything is bound to `testOrganizationId` from that file: the school admin / instructor / student must have an ACTIVE membership in exactly that school, and the two "other school"
    accounts must NOT; otherwise the run aborts before creating anything.
  * Default mode is `--check` (sign in, verify roles and school, read the deployed SHA, create NOTHING). `--run` creates test records prefixed `ACCEPT-<date>` and cleans up what can be cleaned.
  * No migration, no deployment, no robot/serial/physical call: simulation only (a physical job is only ever sent to prove it is REFUSED).
Accounts file (example): {"testOrganizationId":"<uuid>","edgeNameContains":"VISTA Edge Ubuntu",
  "student":{"email":"..","password":".."},"instructor":{..},"schoolAdmin":{..},"systemAdmin":{..},"otherSchoolAdmin":{..},"otherSchoolStudent":{..}}
Report: JSON without secrets (statuses PASS / FAIL / BLOCKED / MANUAL, evidence, deployed SHA, actors by role, test data ids, cleanup).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

PROD_WEB, PROD_API = "https://skynex.best", "https://api.skynex.best/api/v1"
ROLES = ["student", "instructor", "schoolAdmin", "systemAdmin", "otherSchoolAdmin", "otherSchoolStudent"]
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
SIM_SOURCE = "print('ACCEPT simulation')\nrobot.home()\nrobot.move_joint('elbow_flex', 30, 2)\nrobot.open_gripper()\n"
BAD_SOURCE = "robot.move_joint('elbow_flex', 500, 2)\n"          # out of range: must never reach a robot


class Abort(SystemExit):
    pass


# ---------------------------------------------------------------- credentials file guards
def load_accounts(path: str) -> dict:
    p = Path(path).expanduser().resolve()
    if not p.is_file():
        raise Abort(f"accounts file not found: {p}")
    mode = stat.S_IMODE(p.stat().st_mode)
    if mode & 0o077:
        raise Abort(f"accounts file must be mode 600 (it is {oct(mode)}): chmod 600 '{p}'")
    try:
        top = subprocess.run(["git", "-C", str(p.parent), "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    except OSError:
        top = None
    if top is not None and top.returncode == 0:
        raise Abort(f"accounts file must be OUTSIDE any Git work tree (it is inside {top.stdout.strip()}); move it, e.g. to ~/.vista-prod-e2e/accounts.json")
    try:
        data = json.loads(p.read_text())
    except Exception:
        raise Abort("accounts file is not valid JSON") from None
    org = data.get("testOrganizationId", "")
    if not UUID_RE.match(str(org)):
        raise Abort("accounts file needs testOrganizationId (the approved test school's UUID)")
    for role in ROLES:
        a = data.get(role)
        if not isinstance(a, dict) or not a.get("email") or not a.get("password"):
            raise Abort(f"accounts file needs {role}.email and {role}.password (test accounts only)")
    data["testOrganizationId"] = str(org).lower()
    return data


# ---------------------------------------------------------------- HTTP (never logs bodies that may carry secrets)
def http(method: str, url: str, body=None, token: str | None = None, headers: dict | None = None, timeout: int = 40):
    h = {"Accept": "application/json", **(headers or {})}
    data = None
    if body is not None:
        data = json.dumps(body).encode(); h["Content-Type"] = "application/json"
    if token:
        h["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode() or "{}"; status = r.status
    except urllib.error.HTTPError as e:
        raw = e.read().decode() or "{}"; status = e.code
    except Exception as e:  # network error
        return 0, {"error": type(e).__name__}
    try:
        return status, json.loads(raw)
    except Exception:
        return status, {"text": raw[:200]}


def discover_auth(web: str) -> tuple[str, str]:
    """Supabase URL and the PUBLIC client key exactly as the web app ships them (never printed)."""
    html = urllib.request.urlopen(web, timeout=30).read().decode()
    m = re.search(r'assets/index-[A-Za-z0-9_-]+\.js', html)
    if not m:
        raise Abort("cannot find the web bundle")
    js = urllib.request.urlopen(f"{web}/{m.group(0)}", timeout=60).read().decode()
    url = re.search(r'https://[a-z0-9]+\.supabase\.co', js)
    key = re.search(r'sb_publishable_[A-Za-z0-9_-]{10,}', js) or re.search(r'eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}', js)
    if not url or not key:
        raise Abort("cannot discover the Supabase URL / public key from the web bundle")
    return url.group(0), key.group(0)


class Run:
    def __init__(self, args, accounts):
        self.a, self.acc = args, accounts
        self.api, self.org = args.api.rstrip("/"), accounts["testOrganizationId"]
        self.tok: dict[str, str] = {}
        self.results: list[dict] = []
        self.created: list[dict] = []
        self.cleanup: list[dict] = []
        self.ctx: dict = {}
        self.stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d")

    # ---- recording
    def rec(self, ident: str, name: str, status: str, detail: str = "", **evidence):
        self.results.append({"id": ident, "name": name, "status": status, "detail": detail, "evidence": evidence})
        print(f"{status:7s} {ident:5s} {name}" + (f"  [{detail}]" if detail else ""))

    def call(self, role: str | None, method: str, path: str, body=None):
        return http(method, f"{self.api}{path}", body, self.tok.get(role) if role else None)

    # ---- sign-in
    def sign_in(self, auth_url: str, key: str, role: str) -> bool:
        a = self.acc[role]
        status, body = http("POST", f"{auth_url}/auth/v1/token?grant_type=password", {"email": a["email"], "password": a["password"]}, headers={"apikey": key})
        token = body.get("access_token") if isinstance(body, dict) else None
        if status != 200 or not token:
            print(f"BLOCKED auth  {role}: sign-in refused (HTTP {status}); if the account has a temporary password, sign in once in the browser and set a new one")
            return False
        self.tok[role] = token
        return True

    # ---- identity / school binding (aborts before any write if wrong)
    def verify_identity(self) -> bool:
        ok = True
        want = {"student": "student", "instructor": "instructor", "schoolAdmin": "school_admin"}
        for role in ROLES:
            s, m = self.call(role, "GET", "/me/memberships")
            mem = m if isinstance(m, list) else []
            orgs = {x.get("organizationId") for x in mem if x.get("status") == "active"}
            in_test = [x for x in mem if x.get("organizationId") == self.org and x.get("status") == "active"]
            if role in want:
                good = s == 200 and any(x.get("roleCode") == want[role] for x in in_test)
                self.rec("E0a", f"{role} has an active {want[role]} membership in the test school", "PASS" if good else "FAIL", f"HTTP {s}")
            elif role.startswith("other"):
                good = s == 200 and self.org not in orgs and bool(orgs)
                self.rec("E0a", f"{role} belongs to ANOTHER school only", "PASS" if good else "FAIL", f"HTTP {s}")
            else:
                s2, _ = self.call(role, "GET", "/support/requests?pageSize=1")
                good = s2 == 200
                self.rec("E0a", "systemAdmin can read the operator inbox", "PASS" if good else "FAIL", f"HTTP {s2}")
            ok &= good
        return ok

    # ---- E0: Edge online
    def e0_edge(self):
        s, devs = self.call("schoolAdmin", "GET", f"/education-admin/organizations/{self.org}/devices")
        needle = (self.acc.get("edgeNameContains") or "VISTA Edge Ubuntu").lower()
        online = None
        if s == 200 and isinstance(devs, list):
            for d in devs:
                seen = d.get("lastSeenAt")
                age = (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(seen.replace("Z", "+00:00"))).total_seconds() if seen else 1e9
                if needle in str(d.get("name", "")).lower() and d.get("status") == "active" and age < 90:
                    online = d; break
        if online:
            self.ctx["edge"] = online["id"]
            self.rec("E0", "Ubuntu Edge device is Active and heartbeating (last seen < 90 s)", "PASS", f"device {online['id']}", deviceId=online["id"])
        else:
            self.rec("E0", "Ubuntu Edge device is Active and heartbeating", "BLOCKED", "no matching active device with a recent heartbeat: enroll it (EDGE_PRODUCTION_ENROLLMENT) and keep `vista-edge status` healthy")

    # ---- E1: Python Lab on the Edge with MuJoCo
    def e1_python(self):
        if "edge" not in self.ctx:
            self.rec("E1", "Python Lab run on Edge/MuJoCo", "BLOCKED", "Edge not online (E0)"); return
        s, assignments = self.call("student", "GET", "/me/python-assignments")
        self.ctx["assignments"] = assignments if isinstance(assignments, list) else []
        cid = None
        s, rooms = self.call("student", "GET", "/me/classrooms")
        items = rooms.get("items") if isinstance(rooms, dict) else rooms
        for r in items or []:
            if r.get("organization_id") == self.org:
                cid = r.get("id"); break
        self.ctx["classroom"] = cid
        body = {"organizationId": self.org, "source": SIM_SOURCE, "idempotencyKey": f"acc-{uuid.uuid4().hex[:20]}", "lessonRef": f"ACCEPT-{self.stamp}"}
        if cid:
            body["classroomId"] = cid
        s, job = self.call("student", "POST", "/me/python-jobs", body)
        if s not in (200, 201) or not job.get("id"):
            self.rec("E1", "Student creates a simulation job", "FAIL", f"HTTP {s}"); return
        jid = job["id"]; self.created.append({"kind": "python_job", "id": jid}); self.ctx["job"] = jid
        deadline = time.time() + self.a.job_timeout; final = job
        while time.time() < deadline and final.get("state") not in ("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"):
            time.sleep(2); _, final = self.call("student", "GET", f"/me/python-jobs/{jid}")
        blob = json.dumps(final)
        engine_ok = '"engine": "mujoco"' in blob or '"engine":"mujoco"' in blob
        if final.get("state") == "COMPLETED" and engine_ok:
            self.rec("E1", "Student -> Python Lab -> Edge -> bubblewrap -> MuJoCo -> COMPLETED (engine mujoco)", "PASS", f"job {jid}", jobId=jid)
        elif final.get("state") == "COMPLETED":
            self.rec("E1", "Python job COMPLETED but the result does not say engine=mujoco", "FAIL", f"job {jid}")
        else:
            self.rec("E1", "Python job did not complete on the Edge", "FAIL", f"state {final.get('state')} job {jid} (is the Edge claiming jobs? vista-edge logs)")
        # negative cases: never reach a robot
        s, bad = self.call("student", "POST", "/me/python-jobs", {**body, "source": BAD_SOURCE, "idempotencyKey": f"acc-{uuid.uuid4().hex[:20]}"})
        if s in (200, 201) and bad.get("id"):
            self.created.append({"kind": "python_job", "id": bad["id"]})
            end = time.time() + self.a.job_timeout; b = bad
            while time.time() < end and b.get("state") not in ("COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"):
                time.sleep(2); _, b = self.call("student", "GET", f"/me/python-jobs/{bad['id']}")
            self.rec("E1b", "out-of-range program (500 deg) is refused, never COMPLETED", "PASS" if b.get("state") == "FAILED" else "FAIL", f"state {b.get('state')}")
        else:
            self.rec("E1b", "out-of-range program (500 deg) is refused at creation", "PASS" if 400 <= s < 500 else "FAIL", f"HTTP {s}")
        s, phys = self.call("student", "POST", "/me/python-jobs", {**body, "mode": "physical", "idempotencyKey": f"acc-{uuid.uuid4().hex[:20]}"})
        self.rec("E1c", "mode=physical is refused", "PASS" if s in (400, 403) else "FAIL", f"HTTP {s}")

    # ---- E2: assignment submission, instructor visibility (grading itself is a manual UI step)
    def e2_assignment(self):
        jid, assigns = self.ctx.get("job"), self.ctx.get("assignments") or []
        mine = [x for x in assigns if x.get("organizationId") == self.org]
        if not jid:
            self.rec("E2", "Student submits the Python run to an assignment", "BLOCKED", "no completed job (E1)"); return
        if not mine:
            self.rec("E2", "Student submits the Python run to an assignment", "BLOCKED", "no published Python assignment in the test school: the instructor creates one in the UI (Assignments -> Python toggle) and publishes it to the test classroom")
            return
        s, sub = self.call("student", "POST", f"/me/python-jobs/{jid}/submit", {"classroomAssignmentId": mine[0]["classroomAssignmentId"], "reflection": f"ACCEPT-{self.stamp}"})
        sid = sub.get("submissionId")
        if s != 200 or not sid:
            self.rec("E2", "Student submits the completed run to the assignment", "FAIL", f"HTTP {s}"); return
        self.created.append({"kind": "submission", "id": sid})
        s2, view = self.call("instructor", "GET", f"/submissions/{sid}")
        self.rec("E2", "Student submits; Instructor can open the submission (WF02/WF04 read)", "PASS" if s2 == 200 else "FAIL", f"submit HTTP {s}, instructor read HTTP {s2}", submissionId=sid)
        s3, _ = self.call("otherSchoolAdmin", "GET", f"/submissions/{sid}")
        self.rec("E2b", "another school cannot read the submission", "PASS" if s3 in (403, 404) else "FAIL", f"HTTP {s3}")
        self.rec("E2c", "Instructor grades and releases; Student sees the released result", "MANUAL", "do it in the UI as Instructor then Student (screenshots); it changes grade data of the TEST submission only")

    # ---- E3: device management (a probe device; the real Edge is never suspended)
    def e3_devices(self):
        name = f"ACCEPT-{self.stamp}-probe-{uuid.uuid4().hex[:6]}"
        s, reg = self.call("schoolAdmin", "POST", f"/education-admin/organizations/{self.org}/devices", {"name": name, "deviceKind": "edge_runtime"})
        dev = (reg or {}).get("device") or {}
        if s not in (200, 201) or not dev.get("id"):
            self.rec("E3", "School Admin adds a device", "FAIL", f"HTTP {s}"); return
        did = dev["id"]; self.ctx["probe"] = did; self.created.append({"kind": "device", "id": did, "name": name})
        s1, lst = self.call("schoolAdmin", "GET", f"/education-admin/organizations/{self.org}/devices")
        listed = s1 == 200 and any(d.get("id") == did and d.get("status") == "pending" for d in (lst if isinstance(lst, list) else []))
        s2, rot = self.call("schoolAdmin", "POST", f"/education-admin/organizations/{self.org}/devices/{did}/rotate-credential")
        got_code = s2 in (200, 201) and bool((rot or {}).get("enrollmentCode"))
        self.rec("E3", "School Admin adds a (pending) device and can re-issue its one-time code", "PASS" if listed and got_code else "FAIL", f"list {s1}, rotate {s2}; codes are never printed", deviceId=did)
        s3, w = self.call("schoolAdmin", "GET", f"/education/devices/{did}/warranty")
        self.rec("E3b", "device warranty shows UNKNOWN (no verified record)", "PASS" if s3 == 200 and w.get("status") == "UNKNOWN" and w.get("verified") is False else "FAIL", f"HTTP {s3}")

    # ---- E4: technical support
    def e4_support(self):
        did = self.ctx.get("probe")
        if not did:
            self.rec("E4", "Technical support flow", "BLOCKED", "no probe device (E3)"); return
        s, t = self.call("schoolAdmin", "POST", f"/education/devices/{did}/support-requests", {"category": "OTHER", "title": f"ACCEPT-{self.stamp} support probe", "description": "Production acceptance probe. No credentials or codes here."})
        tid = (t or {}).get("id")
        if s not in (200, 201) or not tid:
            self.rec("E4", "School Admin reports a device issue", "FAIL", f"HTTP {s}"); return
        self.ctx["ticket"] = tid; self.created.append({"kind": "support_request", "id": tid})
        steps = [("systemAdmin", "POST", f"/support/requests/{tid}/assign", None), ("systemAdmin", "POST", f"/support/requests/{tid}/status", {"status": "IN_PROGRESS"}),
                 ("systemAdmin", "POST", f"/support/requests/{tid}/comments", {"message": "Operator reply (acceptance)."}), ("schoolAdmin", "POST", f"/support/requests/{tid}/comments", {"message": "School reply (acceptance)."}),
                 ("systemAdmin", "POST", f"/support/requests/{tid}/status", {"status": "RESOLVED"}), ("schoolAdmin", "POST", f"/support/requests/{tid}/status", {"status": "CLOSED"})]
        codes = []
        for role, m, path, body in steps:
            c, _ = self.call(role, m, path, body); codes.append(c)
        _, final = self.call("schoolAdmin", "GET", f"/support/requests/{tid}")
        kinds = [e.get("kind") for e in final.get("events", [])]
        ok = all(c == 200 for c in codes) and final.get("status") == "CLOSED" and kinds.count("STATUS") == 3 and "ASSIGNED" in kinds and kinds.count("COMMENT") == 2 and final.get("warranty", {}).get("status") == "UNKNOWN"
        self.rec("E4", "School Admin -> System Admin: assign, reply, resolve, close; audit trail and warranty UNKNOWN", "PASS" if ok else "FAIL", f"codes {codes}, final {final.get('status')}, events {kinds}", ticketId=tid)

    # ---- E5: Ask instructor
    def e5_questions(self):
        cid = self.ctx.get("classroom")
        s, teach = self.call("instructor", "GET", "/me/teaching-classrooms")
        taught = {c.get("id") for c in (teach if isinstance(teach, list) else [])}
        if not cid or cid not in taught:
            s2, rooms = self.call("student", "GET", "/me/classrooms")
            for r in (rooms.get("items") if isinstance(rooms, dict) else rooms) or []:
                if r.get("organization_id") == self.org and r.get("id") in taught:
                    cid = r["id"]; break
        if not cid or cid not in taught:
            self.rec("E5", "Ask instructor flow", "BLOCKED", "no classroom of the test school where the student is enrolled AND the instructor teaches"); return
        self.ctx["classroom"] = cid
        s, q = self.call("student", "POST", f"/me/classrooms/{cid}/questions", {"title": f"ACCEPT-{self.stamp} question", "body": "Production acceptance question.", "lessonRef": "ACCEPT"})
        qid = (q or {}).get("id")
        if s not in (200, 201) or not qid:
            self.rec("E5", "Student asks the instructor", "FAIL", f"HTTP {s}"); return
        self.ctx["question"] = qid; self.created.append({"kind": "learning_help_question", "id": qid})
        _, queue = self.call("instructor", "GET", f"/learning/classrooms/{cid}/questions")
        seen = any(i.get("id") == qid for i in (queue or {}).get("items", []))
        r, _ = self.call("instructor", "POST", f"/learning/questions/{qid}/replies", {"body": "Instructor reply (acceptance)."})
        _, mine = self.call("student", "GET", "/me/questions")
        counter = (mine or {}).get("awaitingReply", 0)
        f, _ = self.call("student", "POST", f"/me/questions/{qid}/messages", {"body": "Student follow-up (acceptance)."})
        r2, _ = self.call("instructor", "POST", f"/learning/questions/{qid}/replies", {"body": "Second reply (acceptance)."})
        z, done = self.call("student", "POST", f"/me/questions/{qid}/resolve")
        ok = seen and r == 200 and counter >= 1 and f == 200 and r2 == 200 and z == 200 and done.get("status") == "RESOLVED"
        self.rec("E5", "Student -> Instructor reply -> new-answer counter -> follow-up -> resolved", "PASS" if ok else "FAIL", f"queue {seen}, reply {r}, counter {counter}, follow-up {f}, reply2 {r2}, resolve {z}", questionId=qid)

    # ---- E6: tenant isolation / authorization (read-only or refused requests)
    def e6_isolation(self):
        t, d, q, c = self.ctx.get("ticket"), self.ctx.get("probe"), self.ctx.get("question"), self.ctx.get("classroom")
        if not (t and d):
            self.rec("E6", "Tenant isolation", "BLOCKED", "needs the ticket/device created by E3-E4"); return
        checks = [("otherSchoolAdmin sees no ticket", "otherSchoolAdmin", "GET", f"/support/requests/{t}", None, (404,)),
                  ("otherSchoolAdmin cannot read the device warranty", "otherSchoolAdmin", "GET", f"/education/devices/{d}/warranty", None, (404,)),
                  ("otherSchoolAdmin cannot report on the device", "otherSchoolAdmin", "POST", f"/education/devices/{d}/support-requests", {"category": "OTHER", "title": "intruder probe", "description": "x"}, (404,)),
                  ("otherSchoolAdmin cannot list this school's tickets", "otherSchoolAdmin", "GET", f"/education/organizations/{self.org}/support-requests", None, (404,)),
                  ("student cannot use the operator inbox", "student", "GET", "/support/requests", None, (403,)),
                  ("student cannot read the ticket", "student", "GET", f"/support/requests/{t}", None, (404,)),
                  ("student cannot report on a device", "student", "POST", f"/education/devices/{d}/support-requests", {"category": "OTHER", "title": "student probe", "description": "x"}, (404,)),
                  ("instructor cannot read the ticket", "instructor", "GET", f"/support/requests/{t}", None, (404,)),
                  ("school admin cannot self-declare a warranty", "schoolAdmin", "PUT", f"/support/devices/{d}/warranty", {"status": "ACTIVE"}, (403,)),
                  ("school admin cannot use the cross-school inbox", "schoolAdmin", "GET", "/support/requests", None, (403,))]
        if q and c:
            checks += [("otherSchoolStudent cannot read the question", "otherSchoolStudent", "GET", f"/me/questions/{q}", None, (404,)),
                       ("otherSchoolStudent cannot ask in this classroom", "otherSchoolStudent", "POST", f"/me/classrooms/{c}/questions", {"title": "intruder probe", "body": "x"}, (404,)),
                       ("otherSchoolAdmin cannot read the instructor view of the question", "otherSchoolAdmin", "GET", f"/learning/questions/{q}", None, (404,)),
                       ("student cannot act as instructor on the question", "student", "POST", f"/learning/questions/{q}/replies", {"body": "x"}, (404,))]
        bad = []
        for label, role, m, path, body, allowed in checks:
            s, _ = self.call(role, m, path, body)
            if s not in allowed:
                bad.append(f"{label}: HTTP {s}")
        s, _ = http("GET", f"{self.api}/support/requests")
        if s != 401:
            bad.append(f"unauthenticated /support/requests: HTTP {s}")
        self.rec("E6", f"authorization and tenant isolation ({len(checks) + 1} requests)", "PASS" if not bad else "FAIL", "; ".join(bad))

    # ---- E7: WF01-WF04 authenticated reads (screens are manual)
    def e7_wf(self):
        c = self.ctx.get("classroom")
        reads = [("WF02 student classrooms", "student", "/me/classrooms"), ("WF02 instructor teaching classrooms", "instructor", "/me/teaching-classrooms"), ("WF03 student experiments", "student", "/me/experiments")]
        if c:
            reads += [("WF01 eligible robots (school admin)", "schoolAdmin", f"/education-admin/classrooms/{c}/eligible-robots"), ("WF02 classroom assignments", "instructor", f"/classrooms/{c}/assignments")]
        bad = []
        for label, role, path in reads:
            s, _ = self.call(role, "GET", path)
            if s != 200:
                bad.append(f"{label}: HTTP {s}")
        self.rec("E7a", f"WF01-WF03 authenticated reads ({len(reads)})", "PASS" if not bad else "FAIL", "; ".join(bad))
        self.rec("E7b", "WF01 allocation, WF02 grade/release, WF03 SIMULATION labels, WF04 review - screenshots", "MANUAL", "walk the screens as each role and attach screenshots (the labels and flows are UI facts)")

    def e8(self):
        self.rec("E8", "Production grants on the nine tables: run docs/operations/sql/production_rw_privilege_readonly_check.sql in the Supabase SQL editor", "MANUAL", "expected: no PUBLIC/anon/authenticated privilege")

    def do_cleanup(self):
        for item in list(self.created):
            if item["kind"] == "python_job" and item.get("id"):
                s, _ = self.call("student", "POST", f"/me/python-jobs/{item['id']}/cancel")
                self.cleanup.append({"what": "python job cancel (no-op if already terminal)", "id": item["id"], "http": s})
            if item["kind"] == "device":
                s, _ = self.call("schoolAdmin", "POST", f"/education-admin/organizations/{self.org}/devices/{item['id']}/revoke", {"reason": "acceptance probe cleanup"})
                self.cleanup.append({"what": "probe device revoked", "id": item["id"], "http": s})
        self.cleanup += [{"what": "support request is CLOSED (history kept, append-only)", "id": self.ctx.get("ticket")}, {"what": "question is RESOLVED (messages are append-only)", "id": self.ctx.get("question")},
                         {"what": "Python submission stays as TEST data of the test school", "id": next((x["id"] for x in self.created if x["kind"] == "submission"), None)}]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--accounts", required=True, help="path to the mode-600 accounts file OUTSIDE Git")
    ap.add_argument("--run", action="store_true", help="create ACCEPT-* test records and run E1-E7 (default: --check, nothing is created)")
    ap.add_argument("--expected-sha", default="84aa30f319763392b06500a151699b8dc4765ef4")
    ap.add_argument("--web", default=PROD_WEB); ap.add_argument("--api", default=PROD_API)
    ap.add_argument("--auth-url", default=None); ap.add_argument("--anon-key", default=None, help="only for the local rehearsal; Production discovers it from the web bundle")
    ap.add_argument("--job-timeout", type=int, default=150); ap.add_argument("--report-dir", default=str(Path.home() / ".vista-prod-e2e" / "reports"))
    args = ap.parse_args()
    production = (args.web.rstrip("/"), args.api.rstrip("/")) == (PROD_WEB, PROD_API)
    for u in (args.web, args.api):
        host = urllib.parse.urlsplit(u).hostname
        if not production and host not in ("127.0.0.1", "localhost"):
            raise Abort(f"refusing non-loopback custom target {host}: Production is selected only by the default URLs")
    acc = load_accounts(args.accounts)
    run = Run(args, acc)
    # deployed version (no auth)
    s1, v1 = http("GET", f"{run.api}/version"); web_sha = http("GET", f"{args.web.rstrip('/')}/version.json")[1].get("gitSha") if production else None
    api_sha = v1.get("gitSha")
    sha_ok = api_sha == args.expected_sha and (web_sha is None or web_sha == args.expected_sha)
    run.rec("E0s", "deployed SHA (API and Web) equals the approved known-good commit", "PASS" if sha_ok else ("FAIL" if production else "BLOCKED"), f"api {str(api_sha)[:9]} web {str(web_sha)[:9]} expected {args.expected_sha[:9]}")
    s2, h = http("GET", f"{run.api}/health/ready")
    run.rec("E0h", "readiness (database, runtime role)", "PASS" if s2 == 200 and h.get("status") == "ready" else "FAIL", f"HTTP {s2}")
    auth_url, key = (args.auth_url, args.anon_key) if args.auth_url else discover_auth(args.web)
    signed = all(run.sign_in(auth_url, key, r) for r in ROLES)
    if not signed:
        run.rec("E0a", "all six test accounts sign in", "BLOCKED", "fix the accounts file or the accounts, then re-run")
    elif run.verify_identity():
        if args.run:
            run.e0_edge(); run.e1_python(); run.e2_assignment(); run.e3_devices(); run.e4_support(); run.e5_questions(); run.e6_isolation(); run.e7_wf(); run.e8(); run.do_cleanup()
        else:
            print("CHECK ONLY: identities and school binding verified; nothing was created. Re-run with --run to execute E0-E8.")
    else:
        print("ABORT: identity/school binding failed; nothing was created.")
    counts = {k: sum(1 for r in run.results if r["status"] == k) for k in ("PASS", "FAIL", "BLOCKED", "MANUAL")}
    report = {"generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "target": "production" if production else "custom-loopback-rehearsal", "deployedSha": {"api": api_sha, "web": web_sha}, "expectedSha": args.expected_sha,
              "testOrganizationId": run.org, "mode": "run" if args.run else "check", "actors": {r: "signed-in" if r in run.tok else "not-signed-in" for r in ROLES}, "counts": counts,
              "results": run.results, "testDataCreated": run.created, "cleanup": run.cleanup}
    out = Path(args.report_dir).expanduser(); out.mkdir(parents=True, exist_ok=True, mode=0o700)
    path = out / f"e2e-{'run' if args.run else 'check'}-{dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.json"
    path.write_text(json.dumps(report, indent=2)); os.chmod(path, 0o600)
    print(f"\nSUMMARY {counts}  report: {path}")
    return 1 if counts["FAIL"] else 0


if __name__ == "__main__":
    sys.exit(main())
