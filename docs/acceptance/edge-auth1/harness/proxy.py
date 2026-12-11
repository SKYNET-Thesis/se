"""Loopback fault proxy in front of the disposable Education API. Mode file: {"result": pass|drop|500|429|hang, "all": pass|drop}. Only /result can be failed on its own."""
import http.server, json, socketserver, sys, time, urllib.request, urllib.error
UP, MODE = 'http://127.0.0.1:3101', sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.0'
    def log_message(self, *a): pass
    def mode(self):
        try: return json.load(open(MODE))
        except Exception: return {}
    def handle_any(self):
        open(MODE + '.req', 'a').write(self.command + ' ' + self.path.split('?')[0] + '\n')
        m = self.mode(); is_result = self.path.endswith('/result')
        n = int(self.headers.get('Content-Length') or 0); body = self.rfile.read(n) if n else None
        fail = m.get('all', 'pass') if not is_result else (m.get('result', 'pass') if m.get('result', 'pass') != 'pass' else m.get('all', 'pass'))
        if fail == 'drop': self.connection.close(); return
        if fail == 'hang': time.sleep(40); self.connection.close(); return
        if fail in ('500', '429'):
            self.send_response(int(fail)); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b'{"message":"injected"}'); return
        req = urllib.request.Request(UP + self.path, data=body, method=self.command, headers={k: v for k, v in self.headers.items() if k.lower() not in ('host', 'content-length', 'connection')})
        try: r = urllib.request.urlopen(req, timeout=60); code, data = r.status, r.read()
        except urllib.error.HTTPError as e: code, data = e.code, e.read()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = do_PUT = do_DELETE = handle_any
class S(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True; allow_reuse_address = True
S(('127.0.0.1', 3102), H).serve_forever()
