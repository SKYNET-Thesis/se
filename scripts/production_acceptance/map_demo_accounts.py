#!/usr/bin/env python3
"""Map the existing DEMO accounts to the six roles the E2E harness requires, from the JSON produced by
docs/operations/sql/production_demo_accounts_readonly_check.sql (e-mails, organisations and flags only - no credentials exist in that data).
Usage: map_demo_accounts.py audit.json            (or: ... < audit.json)
Applies the harness's own rules: ACTIVE and in-window memberships; school admin / instructor / student in ONE test school; the other-school accounts must have NO membership there;
the student must be enrolled (member + active enrollment) in a classroom the instructor teaches; a published Python assignment makes E2 runnable; an active Edge device helps E0."""
import json, sys

TEACH = {"teacher", "teaching_assistant"}


def load():
    raw = open(sys.argv[1]).read() if len(sys.argv) > 1 else sys.stdin.read()
    raw = raw.strip()
    if raw.startswith('"'):
        raw = json.loads(raw)
    return json.loads(raw)


def pick(rows, **kw):
    return [r for r in rows if all(r.get(k) == v for k, v in kw.items())]


def main() -> int:
    d = load(); mem = [m for m in d["memberships"] if m["effective"] and m["org_status"] == "active" and m["user_status"] == "active"]
    orgs = {m["organization_id"]: m["org_name"] for m in mem}
    best = None
    for org in orgs:
        in_org = [m for m in mem if m["organization_id"] == org]
        admins = [m["email"] for m in in_org if m["role_code"] == "school_admin"]
        instructors = [m["email"] for m in in_org if m["role_code"] == "instructor"]
        students = [m["email"] for m in in_org if m["role_code"] == "student"]
        combo = None
        for inst in instructors:
            taught = {c["classroom_id"] for c in d["classrooms"] if c["email"] == inst and c["organization_id"] == org and c["classroom_role"] in TEACH and c["member_status"] == "active" and c["classroom_status"] == "active"}
            for stu in students:
                shared = {c["classroom_id"] for c in d["classrooms"] if c["email"] == stu and c["organization_id"] == org and c["member_status"] == "active" and c["classroom_status"] == "active" and c["active_enrollment"]} & taught
                if shared:
                    pys = [p for p in d["pythonAssignments"] if p["classroom_id"] in shared]
                    cand = (1 if pys else 0, stu, inst, sorted(shared)[0], [p["title"] for p in pys][:2])
                    if combo is None or cand[0] > combo[0]:
                        combo = cand
        score = (bool(admins), combo is not None, bool(combo and combo[0]), len([x for x in d["devices"] if x["organization_id"] == org and x["status"] == "active"]))
        if best is None or score > best[0]:
            best = (score, org, admins, combo)
    print(f"Audit generated {d['generatedAt']} for pattern {d['pattern']}; {len(mem)} effective demo memberships in {len(orgs)} active organisation(s).\n")
    if best is None:
        print("NO usable demo membership found: nothing to map."); return 1
    (_, org, admins, combo) = best
    other_orgs = [o for o in orgs if o != org]
    in_test = {m["email"] for m in mem if m["organization_id"] == org}
    oadm = next(([m for m in mem if m["organization_id"] == o and m["role_code"] == "school_admin" and m["email"] not in in_test] for o in other_orgs if [m for m in mem if m["organization_id"] == o and m["role_code"] == "school_admin" and m["email"] not in in_test]), [])
    ostu = next(([m for m in mem if m["organization_id"] == o and m["role_code"] == "student" and m["email"] not in in_test] for o in other_orgs if [m for m in mem if m["organization_id"] == o and m["role_code"] == "student" and m["email"] not in in_test]), [])
    sysadm = [s["email"] for s in d["systemRoles"] if s["user_status"] == "active"]
    table = [("schoolAdmin", admins[0] if admins else None, orgs[org]), ("instructor", combo[2] if combo else None, orgs[org]), ("student", combo[1] if combo else None, orgs[org]),
             ("systemAdmin", sysadm[0] if sysadm else None, "(platform)"), ("otherSchoolAdmin", oadm[0]["email"] if oadm else None, oadm[0]["org_name"] if oadm else None),
             ("otherSchoolStudent", ostu[0]["email"] if ostu else None, ostu[0]["org_name"] if ostu else None)]
    print(f"{'harness role':20s} {'demo account (e-mail only)':40s} school")
    for role, email, school in table:
        print(f"{role:20s} {(email or '*** MISSING ***'):40s} {school or '-'}")
    print(f"\ntestOrganizationId: {org}  ({orgs[org]})")
    missing = [f"{r}: no suitable ACTIVE demo account" for r, e, _ in table if not e]
    if combo:
        print(f"classroom for E1/E2/E5: {combo[3]}; published Python assignment(s): {combo[4] or 'NONE'}")
        if not combo[4]:
            missing.append("Python assignment: none published in that classroom (E2 would be BLOCKED): instructor creates/publishes one (Assignments -> Python toggle)")
    else:
        missing.append("classroom: no classroom where the student is an active member AND enrolled AND the instructor teaches")
    devs = [x for x in d["devices"] if x["organization_id"] == org]
    print("Edge devices in the test school:", [(x["name"], x["status"], x["last_seen_at"]) for x in devs] or "none (enroll one: E0)")
    if not devs: missing.append("Edge device: none in the test school yet (EDGE_PRODUCTION_ENROLLMENT)")
    print("\nMISSING / TO DO:" if missing else "\nNothing missing for the account mapping.")
    for m in missing: print(" -", m)
    print("\naccounts.json skeleton (fill the passwords YOURSELF in the file; never paste them anywhere else):")
    sk = {"testOrganizationId": org, "edgeNameContains": "VISTA Edge Ubuntu"}
    for role, email, _ in table: sk[role] = {"email": email or "<MISSING>", "password": "<fill in locally>"}
    print(json.dumps(sk, indent=2))
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
