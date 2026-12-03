#!/usr/bin/env bash
# Upload release/ to Bunny Storage, then purge the Pull Zone cache. Rebuild first: python3 build-release.py
# Env: BUNNY_STORAGE_KEY (Storage Zone password), BUNNY_STORAGE_ZONE (zone name),
#      BUNNY_STORAGE_HOST (optional, default storage.bunnycdn.com; e.g. ny.storage.bunnycdn.com),
#      BUNNY_API_KEY (account API key) + BUNNY_PULLZONE_ID (numeric) for the purge. Purge is skipped if either is unset.
set -euo pipefail
cd "$(dirname "$0")"
: "${BUNNY_STORAGE_KEY:?set BUNNY_STORAGE_KEY (Storage Zone > FTP & API Access > Password)}"
: "${BUNNY_STORAGE_ZONE:?set BUNNY_STORAGE_ZONE (the Storage Zone name)}"
HOST="${BUNNY_STORAGE_HOST:-storage.bunnycdn.com}"
[ -f release/index.html ] || { echo "release/index.html missing - run: python3 build-release.py" >&2; exit 1; }

ctype() { case "$1" in
  *.html) echo "text/html; charset=utf-8";; *.svg) echo "image/svg+xml";; *.txt) echo "text/plain; charset=utf-8";;
  *.js) echo "text/javascript";; *.css) echo "text/css";; *.json) echo "application/json";; *.png) echo "image/png";; *.ico) echo "image/x-icon";;
  *) echo "application/octet-stream";; esac; }

# Upload everything except index.html first, then index.html last so the entry page never points at missing files.
files=$(cd release && find . -type f ! -name index.html | sed 's|^\./||' | sort)
for f in $files index.html; do
  code=$(curl -sS -o /tmp/bunny-put.out -w '%{http_code}' -X PUT "https://${HOST}/${BUNNY_STORAGE_ZONE}/${f}" \
    -H "AccessKey: ${BUNNY_STORAGE_KEY}" -H "Content-Type: $(ctype "$f")" --data-binary "@release/${f}")
  if [ "$code" != "201" ] && [ "$code" != "200" ]; then echo "FAILED ${f}: HTTP ${code} $(cat /tmp/bunny-put.out)" >&2; exit 1; fi
  echo "uploaded ${f}"
done

if [ -n "${BUNNY_API_KEY:-}" ] && [ -n "${BUNNY_PULLZONE_ID:-}" ]; then
  code=$(curl -sS -o /tmp/bunny-purge.out -w '%{http_code}' -X POST "https://api.bunny.net/pullzone/${BUNNY_PULLZONE_ID}/purgeCache" -H "AccessKey: ${BUNNY_API_KEY}")
  if [ "$code" != "200" ] && [ "$code" != "204" ]; then echo "Purge FAILED: HTTP ${code} $(cat /tmp/bunny-purge.out)" >&2; exit 1; fi
  echo "pull zone ${BUNNY_PULLZONE_ID} cache purged"
else echo "BUNNY_API_KEY / BUNNY_PULLZONE_ID not set - skipped cache purge"; fi
