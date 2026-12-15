#!/bin/bash
# Double-click this file on a Mac to start Drum Coach in Google Chrome.
cd "$(dirname "$0")" || exit 1
PORT=8765

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 isn't installed. macOS will offer to install the Command Line Tools: click Install, then run this again."
  xcode-select --install 2>/dev/null
  read -r -p "Press Enter to close."
  exit 1
fi

echo "Starting Drum Coach at http://localhost:$PORT"
echo "Leave this window open while you play. Close it (or press Ctrl+C) to stop."
( sleep 1; open -a "Google Chrome" "http://localhost:$PORT/" ) &
# Serve with caching off so a plain browser refresh always picks up new versions.
python3 -c '
import http.server, sys
class H(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
' "$PORT"
