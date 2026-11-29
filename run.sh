#!/usr/bin/env sh
# Start Weathervisionaires (macOS / Linux). Creates the virtual environment on first run.
# Usage:  ./run.sh [--port 8777] [--no-browser]
set -e
cd "$(dirname "$0")"
if [ ! -x .venv/bin/python ]; then
  PY=""
  for c in python3 python; do
    if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'; then PY="$c"; break; fi
  done
  if [ -z "$PY" ]; then
    echo "Python 3.11 or newer was not found. Install it (https://www.python.org/downloads/ or your package manager) and run again." >&2
    exit 1
  fi
  echo "First start: creating .venv and installing packages (takes 1-3 minutes) ..."
  "$PY" -m venv .venv
  .venv/bin/python -m pip install --upgrade pip
fi
# (re)install packages when requirements.txt changed since the last start
HASH=$(.venv/bin/python -c 'import hashlib;print(hashlib.sha256(open("requirements.txt","rb").read()).hexdigest())')
if [ "$(cat .venv/requirements.sha256 2>/dev/null)" != "$HASH" ]; then
  .venv/bin/python -m pip install -r requirements.txt
  echo "$HASH" > .venv/requirements.sha256
fi
exec .venv/bin/python -m weathervisionaires "$@"
