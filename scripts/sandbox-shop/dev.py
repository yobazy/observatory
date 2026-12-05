# The sandbox shop's dev server: the storefront in public/, and an API that
# fails, so the in-app browser has errors to show. `python3 dev.py [port]`.
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 5199
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "public")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def do_GET(self):
        if self.path.startswith("/api/"):
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":"shipping rates are down"}')
            return
        super().do_GET()

    def log_message(self, *a):
        pass


print(f"  Local:   http://localhost:{PORT}/", flush=True)
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
