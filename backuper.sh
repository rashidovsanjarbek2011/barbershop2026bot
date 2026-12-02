#!/usr/bin/env bash
set -uo pipefail

# Resolve this script's own directory, so it always works from /barber
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR" || exit 1

FILE="barber-data.json"          # the single file to watch
BRANCH="main"
REMOTE="origin"
DEBOUNCE=3

[ -f "$FILE" ] || { echo "Error: $DIR/$FILE not found"; exit 1; }
[ -d ".git" ]  || { echo "Error: $DIR is not a git repo (run git init)"; exit 1; }

echo "Watching $DIR/$FILE (branch: $BRANCH). Ctrl+C to stop."

# Watch ONLY this one file. Note: no -r, no directory watching.
inotifywait -m -q -e modify,close_write,move,create \
    --format '%f' "$FILE" | while read -r _; do

    sleep "$DEBOUNCE"   # let the editor finish writing

    git add -- "$FILE"
    git diff --cached --quiet && continue      # no real change → skip

    git commit -m "backup $FILE: $(date '+%F %T')" || continue

    if git push "$REMOTE" "$BRANCH"; then
        echo "[$(date '+%T')] pushed $FILE"
    else
        echo "[$(date '+%T')] push failed — kept locally, will retry next save"
    fi
done
