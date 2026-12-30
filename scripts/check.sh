#!/bin/sh
# Every check for the web app. GitHub runs this before it puts the site live.
set -eu
cd "$(dirname "$0")/.."

for file in feed.js app.js oauth.js; do node --check "$file"; done

node --test test/*.test.js

fonts="$(git ls-files '*.woff' '*.woff2' '*.ttf' '*.otf')"
if [ -n "$fonts" ]; then
  echo "Font files can't be in this public repo:" >&2
  echo "$fonts" >&2
  exit 1
fi
echo "All checks pass."
