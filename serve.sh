#!/usr/bin/env bash
# Motion Detector needs a real HTTP origin: OpenCV's wasm and the camera both
# refuse file://.
set -euo pipefail
PORT="${1:-8090}"
cd "$(dirname "$0")"
echo "Motion Detector → http://localhost:${PORT}   (Ctrl-C to stop)"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
