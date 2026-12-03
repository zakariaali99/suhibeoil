#!/bin/sh
# Run on the server: ~/suhaib-oil/deploy.sh [path to the virtualenv's python]
set -eu
cd "$(dirname "$0")"
PY="${1:-$(ls -d "$HOME"/virtualenv/suhaib-oil/backend/*/bin/python 2>/dev/null | tail -1)}"
[ -x "$PY" ] || { echo "Python not found; pass its path." >&2; exit 1; }
git pull --ff-only
cd backend
"$PY" -m pip install -q -r requirements.txt
"$PY" manage.py check --deploy --database default --fail-level WARNING
# Nothing to save on the very first run.
if "$PY" manage.py showmigrations shop | grep -q '\[X\]'; then "$PY" manage.py backup; fi
"$PY" manage.py migrate --noinput
"$PY" manage.py createcachetable
"$PY" manage.py clearsessions
mkdir -p tmp staticfiles && touch tmp/restart.txt
echo "Deployed $(git log --oneline -1)"
