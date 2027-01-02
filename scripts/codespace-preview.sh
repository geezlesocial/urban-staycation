#!/usr/bin/env bash
set -euo pipefail
mode="$1"
preview=/workspaces/urban-staycation-preview
app=/workspaces/urban-staycation
state_dir=/workspaces/.urban-staycation-private

if [ "$mode" = Stop ]; then
  if [ -f "$state_dir/vite.pid" ]; then
    pid=$(cat "$state_dir/vite.pid")
    if [ -r "/proc/$pid/cmdline" ]; then
      args=$(tr '\0' ' ' <"/proc/$pid/cmdline")
      case "$args" in
        *npm*"run dev"*"--port 8080"*) kill -TERM "$pid" 2>/dev/null || true ;;
        *) echo 'Vite PID mismatch; no process stopped'; exit 21 ;;
      esac
      for n in $(seq 1 20); do
        if ! kill -0 "$pid" 2>/dev/null; then break; fi
        sleep 1
      done
      if kill -0 "$pid" 2>/dev/null; then echo 'Vite did not stop gracefully; no force-kill issued'; exit 22; fi
    fi
    rm -f "$state_dir/vite.pid"
  fi
  echo 'Vite stopped gracefully; database containers and volumes unchanged'
  exit 0
fi

cd "$preview"
project_id=$(sed -n 's/^project_id *= *"\([^"]*\)".*/\1/p' supabase/config.toml | head -1)
if [ "$project_id" != 'urban-staycation-preview' ]; then echo 'Local Supabase project id mismatch'; exit 31; fi

# Codespaces may start the workspace process before Docker Desktop's Linux
# daemon has finished restoring its state. Wait within a fixed bound, then
# leave the existing containers and volumes untouched if the daemon is still
# unavailable.
docker_ready=0
for attempt in $(seq 1 12); do
  if timeout 3s docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
    docker_ready=1
    break
  fi
  if [ "$attempt" -lt 12 ]; then sleep 2; fi
done
if [ "$docker_ready" -ne 1 ]; then
  echo 'Docker daemon did not become ready within the bounded 60-second startup window; existing containers and volumes were left untouched'
  exit 30
fi

is_transient_docker_error() {
  local status="$1"
  local output="$2"
  if [ "$status" -eq 124 ]; then return 0; fi
  case "$output" in
    *"Cannot connect to the Docker daemon"*|*"Is the docker daemon running?"*|*"context deadline exceeded"*|*"error during connect"*) return 0 ;;
  esac
  return 1
}

inspect_existing_container() {
  local name="$1"
  local format="$2"
  local attempt output status
  for attempt in 1 2 3; do
    if output=$(timeout 5s docker inspect --format "$format" "$name" 2>&1); then
      printf '%s' "$output"
      return 0
    else
      status=$?
    fi
    if is_transient_docker_error "$status" "$output" && [ "$attempt" -lt 3 ]; then
      sleep 2
      continue
    fi
    echo "Could not inspect the existing container safely: $name (exit $status)"
    return 1
  done
  return 1
}

start_existing_container() {
  local name="$1"
  local attempt output status
  for attempt in 1 2 3; do
    if output=$(timeout 20s docker start "$name" 2>&1); then
      return 0
    else
      status=$?
    fi
    if is_transient_docker_error "$status" "$output"; then
      if [ "$attempt" -lt 3 ]; then sleep 2; continue; fi
        echo "Docker remained unavailable while starting the existing container: $name (exit $status); no replacement or cleanup was attempted"
        return 1
    fi
    echo "Existing container failed to start: $name (exit $status); no replacement or cleanup was attempted"
    return 1
  done
  return 1
}

while IFS='|' read -r name expected; do
  [ -n "$name" ] || continue
  if ! actual=$(inspect_existing_container "$name" '{{.Image}}'); then exit 32; fi
  if [ "$actual" != "$expected" ]; then echo "Container or pinned image mismatch: $name"; exit 32; fi
  if ! running=$(inspect_existing_container "$name" '{{.State.Running}}'); then exit 32; fi
  if [ "$running" != 'true' ]; then
    if [ "$mode" = Status ]; then echo "Existing container not running: $name"; exit 33; fi
    if ! start_existing_container "$name"; then exit 34; fi
  fi
done <<'EXPECTED_IMAGES'
supabase_db_urban-staycation-preview|sha256:284152f16ba3f38a86092f53e7b9b7a42a32d01ef9f1f23d430413a1af3b22a5
supabase_auth_urban-staycation-preview|sha256:85c8323c05854ba911a8b2968c513e7e1b4cf7ebf75a30124ae923e7127cf01f
supabase_rest_urban-staycation-preview|sha256:ffef8afee67c1496cf617f21720073295ea5cf8809e8b9b9c1adbb58853f68fe
supabase_realtime_urban-staycation-preview|sha256:cfa2aa59b40cd625df518a0e235fb72903da8aa6ac6169821054583ff0cf1c94
supabase_storage_urban-staycation-preview|sha256:a312c1b1b0b241fe9bdddcd53f006056d9660db1c9e2e2bcca2180db0e0a77e8
supabase_pg_meta_urban-staycation-preview|sha256:8bd2a35fe2d514effadade36b0500de6f950812bacc5bc3ac688545246de678e
supabase_inbucket_urban-staycation-preview|sha256:ed9b00c609e77e99c79b93f1178255ebc271868920f2c69a8d166bd5634ed10d
supabase_kong_urban-staycation-preview|sha256:1b53405d8680a09d6f44494b7990bf7da2ea43f84a258c59717d4539abf09f6d
EXPECTED_IMAGES

for attempt in $(seq 1 45); do
  pending=0
  for name in supabase_db_urban-staycation-preview supabase_auth_urban-staycation-preview supabase_rest_urban-staycation-preview supabase_realtime_urban-staycation-preview supabase_storage_urban-staycation-preview supabase_pg_meta_urban-staycation-preview supabase_inbucket_urban-staycation-preview supabase_kong_urban-staycation-preview; do
    health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}' "$name")
    case "$health" in
      unhealthy) echo "Container unhealthy: $name"; exit 35 ;;
      starting) pending=1 ;;
    esac
  done
  if [ "$pending" -eq 0 ] && docker exec supabase_db_urban-staycation-preview pg_isready -U postgres -d postgres >/dev/null 2>&1; then break; fi
  if [ "$attempt" -eq 45 ]; then echo 'Supabase readiness timeout'; exit 36; fi
  sleep 2
done

for volume in supabase_db_urban-staycation-preview supabase_storage_urban-staycation-preview; do
  docker volume inspect "$volume" >/dev/null 2>&1 || { echo "Required volume missing: $volume"; exit 37; }
done

counts=$(docker exec supabase_db_urban-staycation-preview psql -X -U postgres -d postgres -A -t -v ON_ERROR_STOP=1 -c "BEGIN READ ONLY; SELECT (SELECT count(*) FROM auth.users),(SELECT count(*) FROM auth.identities),(SELECT count(*) FROM auth.mfa_factors),(SELECT count(*) FROM public.profiles),(SELECT count(*) FROM public.user_roles WHERE role::text='owner'),(SELECT count(*) FROM public.role_change_audit),(SELECT count(*) FROM storage.buckets),(SELECT count(*) FROM storage.objects); ROLLBACK;" 2>/dev/null | awk 'NF && $0 !~ /^(BEGIN|ROLLBACK)$/ {print; exit}')
case "$counts" in 2\|2\|1\|2\|1\|1\|0\|0) ;; *) echo 'Read-only account/storage aggregate mismatch'; exit 38 ;; esac
echo "Supabase ready; aggregate counts users/identities/MFA/profiles/owners/audit/buckets/objects=$counts"

if [ "$mode" = Status ]; then
  if curl -fsS -o /dev/null http://127.0.0.1:8080/ 2>/dev/null; then echo 'Vite HTTP 200'; else echo 'Vite stopped'; fi
  exit 0
fi

cd "$preview"
set +e
status=$(timeout 20s supabase status -o env 2>/dev/null)
status_rc=$?
set -e
if [ "$status_rc" -ne 0 ]; then echo 'Local Supabase CLI status unavailable'; exit 39; fi
api=$(printf '%s\n' "$status" | sed -n 's/^API_URL=//p' | head -1 | tr -d '\r"')
anon=$(printf '%s\n' "$status" | sed -n 's/^ANON_KEY=//p' | head -1 | tr -d '\r"')
unset status
case "$api" in http://127.0.0.1:54321|http://localhost:54321) ;; *) unset anon; echo 'Local API endpoint mismatch'; exit 40 ;; esac
anon_len=$(printf '%s' "$anon" | wc -c | tr -d ' ')
if [ "$anon_len" -lt 30 ]; then unset anon; echo 'Local publishable key unavailable'; exit 41; fi

cd "$app"
mkdir -p "$state_dir"
chmod 700 "$state_dir"
if [ -f "$state_dir/vite.pid" ]; then
  pid=$(cat "$state_dir/vite.pid")
  if kill -0 "$pid" 2>/dev/null; then
    args=$(tr '\0' ' ' <"/proc/$pid/cmdline")
    case "$args" in *npm*"run dev"*"--port 8080"*) ;; *) unset anon; echo 'Vite PID file points to another process'; exit 42 ;; esac
    if curl -fsS -o /dev/null http://127.0.0.1:8080/ 2>/dev/null; then unset anon; echo 'Existing Vite is healthy'; exit 0; fi
    unset anon
    echo 'Existing Vite is unhealthy and was left untouched'
    exit 43
  fi
  rm -f "$state_dir/vite.pid"
fi
if ss -ltn 2>/dev/null | awk '$4 ~ /:8080$/ {found=1} END {exit !found}'; then unset anon; echo 'Port 8080 is occupied; refusing to stop its process'; exit 44; fi
npm_bin=$(command -v npm)
node_bin=$(command -v node)
nohup env -i HOME="$HOME" PATH="$(dirname "$npm_bin"):$(dirname "$node_bin"):/usr/local/bin:/usr/bin:/bin" NO_UPDATE_NOTIFIER=1 URBAN_ENV=test URBAN_EXPECTED_DATABASE_PROJECT_ID='urban-staycation-preview' URBAN_EXPECTED_DATABASE_HOST=127.0.0.1 SUPABASE_URL="$api" SUPABASE_PUBLISHABLE_KEY="$anon" VITE_SUPABASE_URL="$api" VITE_SUPABASE_PUBLISHABLE_KEY="$anon" SUPABASE_PROJECT_ID='urban-staycation-preview' VITE_SUPABASE_PROJECT_ID='urban-staycation-preview' "$npm_bin" run dev -- --host 0.0.0.0 --port 8080 --strictPort >"$state_dir/vite.log" 2>&1 </dev/null &
pid=$!
printf '%s\n' "$pid" >"$state_dir/vite.pid"
chmod 600 "$state_dir/vite.pid"
unset anon
for attempt in $(seq 1 45); do
  if curl -fsS -o /dev/null http://127.0.0.1:8080/ 2>/dev/null; then echo 'Vite ready; URBAN_ENV=test; local project pinned'; exit 0; fi
  if ! kill -0 "$pid" 2>/dev/null; then echo 'Vite exited; private log retained'; exit 45; fi
  sleep 1
done
echo 'Vite startup timeout; private log retained'
exit 46
