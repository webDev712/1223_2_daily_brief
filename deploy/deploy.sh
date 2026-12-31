set -euo pipefail
printf 'STARTED\n'
umask 077

release_id=${1:?Release ID is required}
expected_sha=${2:?Archive SHA-256 is required}
[[ "$release_id" =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ ]] || { printf 'Invalid release ID\n' >&2; exit 1; }
[[ "$expected_sha" =~ ^[0-9a-f]{64}$ ]] || { printf 'Invalid archive checksum\n' >&2; exit 1; }

deploy_root="$HOME/dailybrief"
archive="$deploy_root/incoming/$release_id.tar.gz"
release="$deploy_root/releases/$release_id"
export PM2_HOME="$deploy_root/shared/pm2"
test -f "$deploy_root/shared/runtime.env"
test -d "$deploy_root/shared/uploads"
exec 9>"$deploy_root/deploy.lock"
flock -w 120 9
printf '%s  %s\n' "$expected_sha" "$archive" | sha256sum --check --status

if [[ -e "$deploy_root/current" && ! -L "$deploy_root/current" ]]; then
  printf 'current must be a symlink; refusing to replace an existing directory\n' >&2
  exit 1
fi
previous=''
if [[ -L "$deploy_root/current" ]]; then
  previous=$(readlink -f "$deploy_root/current")
  [[ "$previous" == "$deploy_root/releases/"* ]] || { printf 'Invalid current release path\n' >&2; exit 1; }
  test -f "$previous/ecosystem.config.cjs"
fi

while IFS= read -r member; do
  case "$member" in
    /*|../*|*/../*|*/..) printf 'Unsafe archive path\n' >&2; exit 1 ;;
  esac
  case "$member" in
    server.js|package.json|ecosystem.config.cjs|sync-ppoh.mjs|run-notifications-cron.mjs|node_modules/*|.next/*|public/*) ;;
    *) printf 'Unexpected archive member: %s\n' "$member" >&2; exit 1 ;;
  esac
  case "$member" in
    .env*|*/.env*|*/.git/*|*.dump|*.sql|public/uploads|public/uploads/*)
      printf 'Private or persistent data must not be in the release archive\n' >&2
      exit 1 ;;
  esac
done < <(tar -tzf "$archive")

mkdir "$release"
tar -xzf "$archive" --no-same-owner --no-same-permissions -C "$release"
test -f "$release/server.js"
test -f "$release/.next/BUILD_ID"
test -f "$release/ecosystem.config.cjs"

attempted=false
completed=false
rollback() {
  status=$?
  trap - EXIT
  if [[ "$completed" == false && "$attempted" == true ]]; then
    set +e
    printf 'Release failed; restoring previous Daily Brief process\n' >&2
    if [[ -n "$previous" ]]; then
      pm2 delete dailybrief-beta
      DAILYBRIEF_RELEASE_DIR="$previous" pm2 start "$previous/ecosystem.config.cjs" --only dailybrief-beta
      pm2 save
    else
      pm2 delete dailybrief-beta
      pm2 save --force
    fi
  fi
  exit "$status"
}
trap rollback EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

attempted=true
if pm2 describe dailybrief-beta > /dev/null 2>&1; then
  pm2 delete dailybrief-beta
fi
DAILYBRIEF_RELEASE_DIR="$release" pm2 start "$release/ecosystem.config.cjs" --only dailybrief-beta
healthy=false
for attempt in $(seq 1 30); do
  if curl --fail --silent --show-error --connect-timeout 2 --max-time 3 \
      http://127.0.0.1:3000/api/all_companies_users > /dev/null; then
    healthy=true
    break
  fi
  sleep 1
done
[[ "$healthy" == true ]] || { printf 'Daily Brief HTTP/database check failed\n' >&2; exit 1; }
DAILYBRIEF_RELEASE_DIR="$release" node -e '
const {execFileSync}=require("node:child_process");
const apps=JSON.parse(execFileSync("pm2",["jlist"],{encoding:"utf8",timeout:10000}));
const app=apps.find(item=>item.name==="dailybrief-beta");
if(!app||app.pm2_env.status!=="online"||app.pm2_env.pm_cwd!==process.env.DAILYBRIEF_RELEASE_DIR||app.pm2_env.pm_exec_path!==process.env.DAILYBRIEF_RELEASE_DIR+"/server.js"){
  throw new Error("PM2 did not activate the requested release");
}
console.log("PM2_VERSION_VERIFIED");
'
pm2 save
ln -s "$release" "$deploy_root/current-$release_id"
mv -Tf "$deploy_root/current-$release_id" "$deploy_root/current"
completed=true
printf 'DEPLOYED %s\n' "$release_id"
