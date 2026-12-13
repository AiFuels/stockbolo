#!/bin/sh
# Write one secret to Eric's Infisical (secrets.secarc.app, org AiFuels, project AiFuels, prod),
# creating the folder if needed. Same "agents" identity as personal-secret (AIFUELS_INFISICAL_* in ~/AiFuels/.env).
# Usage: scripts/infisical-set.sh <folder> <NAME>   (the value is read from stdin, never from the command line)
set -eu
[ $# -eq 2 ] || { echo 'usage: scripts/infisical-set.sh <folder> <NAME>  (value on stdin)' >&2; exit 2; }
dev_env="$HOME/AiFuels/.env"
get() { grep -m1 "^$1=" "$dev_env" | cut -d= -f2- | tr -d '\r\n'; }
url=$(get AIFUELS_INFISICAL_URL); project=$(get AIFUELS_INFISICAL_PROJECT_ID)
body=$(CID=$(get AIFUELS_INFISICAL_CLIENT_ID) CS=$(get AIFUELS_INFISICAL_CLIENT_SECRET) python3 -c 'import json,os;print(json.dumps({"clientId":os.environ["CID"],"clientSecret":os.environ["CS"]}))')
tok=$(curl -sf -X POST "$url/api/v1/auth/universal-auth/login" -H 'content-type: application/json' -d "$body" | python3 -c 'import sys,json;print(json.load(sys.stdin)["accessToken"])')
folder=${1#/}
# Built with json.dumps, so a folder name can never break out of the JSON.
folder_body=$(P="$project" F="$folder" python3 -c 'import json,os;print(json.dumps({"workspaceId":os.environ["P"],"environment":"prod","name":os.environ["F"],"path":"/"}))')
curl -s -X POST "$url/api/v1/folders" -H "authorization: Bearer $tok" -H 'content-type: application/json' -d "$folder_body" >/dev/null || true  # already exists is fine
payload=$(P="$project" F="/$folder" python3 -c 'import json,os,sys;print(json.dumps({"workspaceId":os.environ["P"],"environment":"prod","secretPath":os.environ["F"],"secretValue":sys.stdin.read().rstrip("\n"),"type":"shared"}))')
code=$(printf '%s' "$payload" | curl -s -o /dev/null -w '%{http_code}' -X POST "$url/api/v3/secrets/raw/$2" -H "authorization: Bearer $tok" -H 'content-type: application/json' -d @-)
if [ "$code" != 200 ]; then
  code=$(printf '%s' "$payload" | curl -s -o /dev/null -w '%{http_code}' -X PATCH "$url/api/v3/secrets/raw/$2" -H "authorization: Bearer $tok" -H 'content-type: application/json' -d @-)
fi
[ "$code" = 200 ] && echo "set /$folder/$2" || { echo "failed /$folder/$2 ($code)" >&2; exit 1; }
