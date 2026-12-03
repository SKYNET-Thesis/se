#!/usr/bin/env python3
"""Register an Edge device for an organization and print the ONE-TIME enrolment code. Run by a School Admin (or System Admin) of that organization.
The password is read with getpass at run time, used for one Supabase sign-in request, never stored and never printed; the access token lives in memory only.
Configuration from the environment (browser-safe values only): VISTA_SUPABASE_URL, VISTA_SUPABASE_ANON_KEY. The API must be https (http only for loopback).
  python3 register_device.py --api https://<api>/api/v1 --org <organization uuid> --name ubuntu-edge-01"""
import argparse, getpass, json, os, sys, urllib.error, urllib.request
from urllib.parse import urlparse

def post(url, body, headers):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), method='POST', headers={'Content-Type': 'application/json', **headers})
    try:
        with urllib.request.urlopen(req, timeout=20) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b'{}')
        except Exception: return e.code, {}

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--api', required=True); ap.add_argument('--org', required=True); ap.add_argument('--name', required=True); ap.add_argument('--email')
    a = ap.parse_args(); u = urlparse(a.api)
    if not (u.scheme == 'https' or (u.scheme == 'http' and u.hostname in ('127.0.0.1', 'localhost'))): raise SystemExit('the API must be https (http only for loopback)')
    sb, anon = os.environ.get('VISTA_SUPABASE_URL', '').rstrip('/'), os.environ.get('VISTA_SUPABASE_ANON_KEY', '')
    if not sb or not anon: raise SystemExit('set VISTA_SUPABASE_URL and VISTA_SUPABASE_ANON_KEY (browser-safe values)')
    email = a.email or input('School Admin e-mail: '); password = getpass.getpass('Password (not stored): ')
    s, t = post(f'{sb}/auth/v1/token?grant_type=password', {'email': email, 'password': password}, {'apikey': anon}); del password
    if s != 200 or 'access_token' not in t: raise SystemExit('sign-in failed')
    s, r = post(f'{a.api.rstrip("/")}/education-admin/organizations/{a.org}/devices', {'name': a.name, 'deviceKind': 'edge_runtime'}, {'Authorization': f'Bearer {t["access_token"]}'})
    if s not in (200, 201): raise SystemExit(f'registration refused ({s}): {r.get("message", "")}')
    print(f'device id: {r["device"]["id"]}\nenrolment code (shown once, valid until {r["enrollmentExpiresAt"]}): {r["enrollmentCode"]}\nNext, on the Edge machine:  vista-edge enroll --api {a.api} --code <code>')

if __name__ == '__main__':
    main()
