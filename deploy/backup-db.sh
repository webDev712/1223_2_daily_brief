#!/usr/bin/env bash
set -euo pipefail
umask 077

SCRIPT_PARENT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -z "${DEPLOY_ROOT:-}" ]]; then
  if [[ -f "$SCRIPT_PARENT/shared/runtime.env" ]]; then
    DEPLOY_ROOT="$SCRIPT_PARENT"
  else
    DEPLOY_ROOT="$HOME/dailybrief"
  fi
fi
RUNTIME_ENV="$DEPLOY_ROOT/shared/runtime.env"
BACKUP_DIR="$DEPLOY_ROOT/backups/daily"
LOCK_FILE="$DEPLOY_ROOT/backups/.backup-db.lock"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-30}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) SKIPPED locked"
  exit 0
fi

echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) STARTED"

export PGPASS_TMP="$(mktemp "$BACKUP_DIR/.pgpass.XXXXXX")"
STAMP="$(date -u +%Y-%m-%d_%H%M%S)"
DUMP_TMP="$BACKUP_DIR/.dailybrief-$STAMP.dump.tmp"
DUMP_FINAL="$BACKUP_DIR/dailybrief-$STAMP.dump"
SHA_FINAL="$DUMP_FINAL.sha256"

cleanup() {
  rm -f "$PGPASS_TMP" "$DUMP_TMP"
}
trap cleanup EXIT

set -a
. "$RUNTIME_ENV"
set +a

eval "$(python3 - <<'PY'
import os, shlex, urllib.parse
u = urllib.parse.urlparse(os.environ["DATABASE_URL"])
host = u.hostname or "127.0.0.1"
port = str(u.port or 5432)
db = (u.path or "").lstrip("/")
user = urllib.parse.unquote(u.username or "")
pw = urllib.parse.unquote(u.password or "")
qs = urllib.parse.parse_qs(u.query)
sslmode = qs.get("sslmode", ["prefer"])[0]
def esc(s):
    return s.replace("\\", "\\\\").replace(":", "\\:")
with open(os.environ["PGPASS_TMP"], "w") as f:
    f.write(f"{esc(host)}:{esc(port)}:{esc(db)}:{esc(user)}:{esc(pw)}\n")
print(f"export PGHOST={shlex.quote(host)}")
print(f"export PGPORT={shlex.quote(port)}")
print(f"export PGDATABASE={shlex.quote(db)}")
print(f"export PGUSER={shlex.quote(user)}")
print(f"export PGSSLMODE={shlex.quote(sslmode)}")
PY
)"
export PGPASSFILE="$PGPASS_TMP"
chmod 600 "$PGPASS_TMP"

timeout 600 pg_dump \
  --format=custom \
  --no-owner \
  --no-acl \
  --exclude-table-data='*.webvisor_batches' \
  --exclude-table-data='*.webvisor_sessions' \
  --file="$DUMP_TMP"
timeout 300 pg_restore --file=/dev/null "$DUMP_TMP"

chmod 600 "$DUMP_TMP"
mv "$DUMP_TMP" "$DUMP_FINAL"
sha256sum "$DUMP_FINAL" > "$SHA_FINAL"
chmod 600 "$SHA_FINAL"

find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'dailybrief-*.dump' -o -name 'dailybrief-*.dump.sha256' \) -mtime +"$KEEP_DAYS" -delete

SIZE="$(stat -c%s "$DUMP_FINAL")"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) BACKUP_OK file=$(basename "$DUMP_FINAL") bytes=$SIZE"
