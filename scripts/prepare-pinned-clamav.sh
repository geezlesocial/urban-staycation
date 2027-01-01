#!/usr/bin/env bash
set -euo pipefail

# Official Cisco-Talos release package. The file digest is pinned to the
# ClamAV 1.5.5 release asset; no mutable Docker tag or public daemon is used.
readonly version='1.5.5'
readonly bubblewrap_version='0.9.0'
readonly bubblewrap_package_version='0.9.0-1ubuntu0.3'
readonly asset="clamav-${version}.linux.x86_64.deb"
readonly release_tag="clamav-${version}"
readonly sha256='fff17fb1f8917d1ea1308c9736dabe376077458aba000a5dadcce7193a8c538c'
readonly url="https://github.com/Cisco-Talos/clamav/releases/download/${release_tag}/${asset}"
readonly apparmor_profile='/etc/apparmor.d/bwrap-userns-restrict'

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 || "$(id -u)" == 0 ]]; then
  echo 'ClamAV acceptance requires the unprivileged Linux x86_64 CI worker.' >&2
  exit 2
fi

work="$(mktemp -d "${RUNNER_TEMP:-/tmp}/urban-clamav.XXXXXX")"
archive="${work}/${asset}"
policy='/usr/sbin/policy-rc.d'
policy_created=0
apparmor_profile_marker="${RUNNER_TEMP:-/tmp}/urban-clamav-apparmor-profile-created"
apparmor_profile_created=0
apparmor_profile_loaded=0
apparmor_profile_preserve=0
signature_db_created=0
signature_db_preserve=0
cleanup() {
  local cleanup_status=$?
  trap - EXIT
  if [[ "$apparmor_profile_loaded" == 1 && "$apparmor_profile_preserve" == 0 ]] &&
    grep -q 'bwrap' /sys/kernel/security/apparmor/profiles 2>/dev/null; then
    if ! sudo apparmor_parser -R "$apparmor_profile"; then
      echo 'Temporary Bubblewrap AppArmor profile could not be unloaded.' >&2
      cleanup_status=1
    fi
  fi
  if [[ "$apparmor_profile_created" == 1 && "$apparmor_profile_preserve" == 0 ]]; then
    if ! sudo rm -f "$apparmor_profile"; then
      echo 'Temporary Bubblewrap AppArmor profile file could not be removed.' >&2
      cleanup_status=1
    fi
    rm -f -- "$apparmor_profile_marker"
  fi
  if [[ "$policy_created" == 1 ]] && ! sudo rm -f "$policy"; then
    echo 'Temporary package service policy could not be removed.' >&2
    cleanup_status=1
  fi
  if [[ "$signature_db_created" == 1 && "$signature_db_preserve" == 0 ]]; then
    chmod -R u+w "$db_dir" || cleanup_status=1
    rm -rf -- "$db_dir" || cleanup_status=1
  fi
  rm -rf -- "$work"
  exit "$cleanup_status"
}
trap cleanup EXIT

curl --fail --location --retry 3 --silent --show-error "$url" -o "$archive"
printf '%s  %s\n' "$sha256" "$archive" | sha256sum --check --status

# Do not start any package service. Scans use a per-job clamscan process and
# do not bind a TCP or Unix daemon socket.
if [[ -e "$policy" ]]; then
  echo 'Unexpected package service policy exists; refusing to replace it.' >&2
  exit 3
fi
printf '#!/bin/sh\nexit 101\n' > "${work}/policy-rc.d"
sudo install -m 0755 "${work}/policy-rc.d" "$policy"
policy_created=1
sudo apt-get update -y >/dev/null
sudo apt-get install -y "bubblewrap=${bubblewrap_package_version}" "$archive" >/dev/null
[[ "$(bwrap --version | awk '{print $2}')" == "$bubblewrap_version" ]]

run_networkless_bwrap_probe() {
  local host_net sandbox_net
  host_net="$(readlink /proc/self/ns/net)"
  if ! sandbox_net="$(bwrap --die-with-parent --new-session --unshare-all \
    --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
    --proc /proc --dev /dev --tmpfs /tmp \
    --setenv PATH /usr/bin -- /usr/bin/sh -ceu '
      interface_count=0
      while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
          *:*)
            interface=${line%%:*}
            interface=${interface#"${interface%%[![:space:]]*}"}
            [ -n "$interface" ] || continue
            [ "$interface" = lo ] || exit 1
            interface_count=$((interface_count + 1))
            ;;
        esac
      done < /proc/net/dev
      [ "$interface_count" -eq 1 ]
      readlink /proc/self/ns/net
    ')"; then
    return 1
  fi
  [[ -n "$sandbox_net" && "$sandbox_net" != "$host_net" ]]
}

# Ubuntu 24.04 may allow an unprivileged user namespace while AppArmor still
# denies the CAP_NET_ADMIN operation Bubblewrap needs to bring its isolated
# loopback interface up. Keep the host-wide restriction enabled and load only
# Ubuntu's package-provided profile for /usr/bin/bwrap when that exact probe
# demonstrates the restriction. Never use --share-net or relax a sysctl.
if ! run_networkless_bwrap_probe >"${work}/bwrap-probe.log" 2>&1; then
  apparmor_userns_restriction="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || true)"
  if [[ "$apparmor_userns_restriction" != 1 ]]; then
    cat "${work}/bwrap-probe.log" >&2
    echo 'Bubblewrap networkless namespace probe failed outside the supported Ubuntu AppArmor restriction; refusing to relax isolation.' >&2
    exit 4
  fi
  if [[ ! -r /sys/kernel/security/apparmor/profiles ]]; then
    echo 'Cannot safely inspect loaded AppArmor profiles; refusing to install another profile.' >&2
    exit 5
  fi

  sudo apt-get install -y apparmor-profiles >/dev/null
  readonly apparmor_profile_source='/usr/share/apparmor/extra-profiles/bwrap-userns-restrict'
  if [[ ! -r "$apparmor_profile_source" ]]; then
    echo 'Ubuntu package-provided bwrap-userns-restrict profile is unavailable; refusing to create an unreviewed replacement.' >&2
    exit 6
  fi
  if ! grep -Fq '/usr/bin/bwrap' "$apparmor_profile_source" || ! grep -Eq '^[[:space:]]*(allow[[:space:]]+)?userns,' "$apparmor_profile_source"; then
    echo 'Ubuntu package-provided profile does not explicitly attach to /usr/bin/bwrap and allow userns; refusing to load it.' >&2
    exit 7
  fi
  if grep -q 'bwrap' /sys/kernel/security/apparmor/profiles 2>/dev/null; then
    echo 'An AppArmor Bubblewrap profile is already loaded but the networkless probe failed; refusing to replace or stack profiles.' >&2
    exit 8
  fi
  if [[ -e "$apparmor_profile" || -L "$apparmor_profile" ]]; then
    echo 'An AppArmor Bubblewrap profile file already exists; refusing to overwrite it.' >&2
    exit 9
  fi
  if [[ -e "$apparmor_profile_marker" || -L "$apparmor_profile_marker" ]]; then
    echo 'A ClamAV AppArmor lifecycle marker already exists; refusing to overwrite it.' >&2
    exit 14
  fi

  sudo install -m 0644 "$apparmor_profile_source" "$apparmor_profile"
  apparmor_profile_created=1
  printf 'profile=/usr/bin/bwrap\n' > "$apparmor_profile_marker"
  chmod 0600 "$apparmor_profile_marker"
  apparmor_profile_loaded=1
  sudo apparmor_parser -r "$apparmor_profile"
  [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns)" == 1 ]]
  if ! run_networkless_bwrap_probe >"${work}/bwrap-probe.log" 2>&1; then
    cat "${work}/bwrap-probe.log" >&2
    echo 'Bubblewrap networkless namespace probe still fails with the package-provided profile; refusing weaker network isolation.' >&2
    exit 10
  fi
fi
readonly db_dir="${RUNNER_TEMP:-/tmp}/urban-private-attachment-clamav-db"
if [[ -e "$db_dir" || -L "$db_dir" ]]; then
  echo 'A ClamAV signature directory already exists; refusing to overwrite it.' >&2
  exit 11
fi
install -d -m 0700 "$db_dir"
signature_db_created=1
freshclam_config="${work}/freshclam.conf"
cat > "$freshclam_config" <<EOF
DatabaseDirectory $db_dir
DatabaseOwner $(id -un)
DatabaseMirror database.clamav.net
DNSDatabaseInfo current.cvd.clamav.net
EOF
chmod 0600 "$freshclam_config"
freshclam --stdout --config-file="$freshclam_config" >/dev/null
daily_file="$(find "$db_dir" -maxdepth 1 -type f \( -name 'daily.cvd' -o -name 'daily.cld' \) -print -quit)"
[[ -n "$daily_file" ]]
sigtool --info "$daily_file" | grep -q '^Verification OK\.$'
clamav_bin="$(readlink -f "$(command -v clamscan)")"
sigtool_bin="$(readlink -f "$(command -v sigtool)")"
case "$clamav_bin" in /usr/local/*) ;; *) echo 'Pinned ClamAV scanner is outside the reviewed /usr/local installation.' >&2; exit 12 ;; esac
case "$sigtool_bin" in /usr/local/*) ;; *) echo 'Pinned ClamAV sigtool is outside the reviewed /usr/local installation.' >&2; exit 12 ;; esac
[[ -x "$clamav_bin" && -x "$sigtool_bin" ]]
chmod -R a-w "$db_dir"
[[ "$(stat -c '%a' "$db_dir")" == 500 ]]

scan_tmp="${RUNNER_TEMP:-/tmp}/urban-private-attachment-scan"
sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 0700 "$scan_tmp"
[[ "$(stat -c '%a' "$scan_tmp")" == 700 ]]

# Compare the exact per-scan child-directory bind and Node-compatible spawn
# path under both supported CI runtimes. The probe prints status classes only.
if node scripts/clamav-spawn-runtime-probe.mjs /usr/bin/bwrap "$sigtool_bin" "$clamav_bin" "$db_dir" "$scan_tmp"; then
  node_spawn_probe_status=0
else
  node_spawn_probe_status=$?
fi
if bun scripts/clamav-spawn-runtime-probe.mjs /usr/bin/bwrap "$sigtool_bin" "$clamav_bin" "$db_dir" "$scan_tmp"; then
  bun_spawn_probe_status=0
else
  bun_spawn_probe_status=$?
fi
printf 'ClamAV child-spawn comparison complete: node=%s bun=%s\n' \
  "$node_spawn_probe_status" "$bun_spawn_probe_status"

# Exercise the same read-only signature inspection under the exact Bubblewrap
# filesystem and environment used by the application. This keeps CI failures
# actionable without logging scanner output or changing the application’s
# fail-closed diagnostics.
checked_databases=0
for signature_file in "$db_dir"/{main,daily,bytecode}.{cvd,cld}; do
  [[ -f "$signature_file" ]] || continue
  signature_name="$(basename "$signature_file")"
  checked_databases=$((checked_databases + 1))
  if diagnostic_output="$(bwrap \
    --die-with-parent --new-session --unshare-all \
    --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
    --proc /proc --dev /dev --tmpfs /tmp \
    --ro-bind "$db_dir" /scanner-db --bind "$scan_tmp" /work \
    --chdir /work --clearenv \
    --setenv PATH /usr/bin --setenv HOME /work --setenv TMPDIR /tmp \
    --setenv LC_ALL C -- "$sigtool_bin" --info "/scanner-db/$signature_name" 2>&1)"; then
    if ! grep -Fq 'Verification OK.' <<<"$diagnostic_output"; then
      printf 'Sandboxed signature inspection did not confirm verification: database=%s\n' "$signature_name" >&2
      exit 12
    fi
  else
    diagnostic_status=$?
    printf 'Sandboxed signature inspection failed: database=%s exit=%s\n' \
      "$signature_name" "$diagnostic_status" >&2
    printf '%s\n' "$diagnostic_output" | sed "s|$db_dir|<signature-db>|g" | tail -n 8 >&2
    exit 13
  fi
done
[[ "$checked_databases" -ge 2 ]]

[[ "$($clamav_bin --version | awk '{print $2}')" == "$version" ]]
printf 'PRIVATE_ATTACHMENTS_CLAMAV_VERSION=%s\nPRIVATE_ATTACHMENTS_BWRAP_VERSION=%s\nPRIVATE_ATTACHMENTS_BWRAP_BIN=/usr/bin/bwrap\nPRIVATE_ATTACHMENTS_CLAMAV_BIN=%s\nPRIVATE_ATTACHMENTS_SIGTOOL_BIN=%s\nPRIVATE_ATTACHMENTS_SIGNATURE_DB=%s\nPRIVATE_ATTACHMENTS_SCAN_TMPDIR=%s\n' \
  "$version" "$bubblewrap_version" "$clamav_bin" "$sigtool_bin" "$db_dir" "$scan_tmp" >> "${GITHUB_ENV:?GITHUB_ENV is required}"
signature_db_preserve=1
if [[ "$apparmor_profile_loaded" == 1 ]]; then
  apparmor_profile_preserve=1
fi
printf 'Pinned ClamAV %s and bubblewrap %s installed; signature database verified and isolated network namespace smoke test passed.\n' \
  "$version" "$bubblewrap_version"
