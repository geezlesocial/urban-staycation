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

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 || "$(id -u)" == 0 ]]; then
  echo 'ClamAV acceptance requires the unprivileged Linux x86_64 CI worker.' >&2
  exit 2
fi

work="$(mktemp -d "${RUNNER_TEMP:-/tmp}/urban-clamav.XXXXXX")"
archive="${work}/${asset}"
policy='/usr/sbin/policy-rc.d'
policy_created=0
cleanup() {
  if [[ "$policy_created" == 1 ]]; then sudo rm -f "$policy"; fi
  rm -rf -- "$work"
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

# Confirm that the runner permits an unprivileged, networkless namespace and
# that the exact filesystem view used by the scanner can be constructed.
bwrap --die-with-parent --new-session --unshare-all \
  --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --proc /proc --dev /dev --tmpfs /tmp \
  --setenv PATH /usr/bin -- /usr/bin/true
sudo freshclam --stdout >/dev/null

readonly db_dir='/var/lib/clamav'
daily_file="$(find "$db_dir" -maxdepth 1 -type f \( -name 'daily.cvd' -o -name 'daily.cld' \) -print -quit)"
[[ -n "$daily_file" ]]
sigtool --info "$daily_file" | grep -q '^Verification OK\.$'
sudo chmod -R a-w "$db_dir"

scan_tmp="${RUNNER_TEMP:-/tmp}/urban-private-attachment-scan"
sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 0700 "$scan_tmp"
[[ "$(stat -c '%a' "$scan_tmp")" == 700 ]]
[[ "$(clamscan --version | awk '{print $2}')" == "$version" ]]
printf 'PRIVATE_ATTACHMENTS_CLAMAV_VERSION=%s\nPRIVATE_ATTACHMENTS_BWRAP_VERSION=%s\nPRIVATE_ATTACHMENTS_BWRAP_BIN=/usr/bin/bwrap\nPRIVATE_ATTACHMENTS_CLAMAV_BIN=/usr/bin/clamscan\nPRIVATE_ATTACHMENTS_SIGTOOL_BIN=/usr/bin/sigtool\nPRIVATE_ATTACHMENTS_SIGNATURE_DB=%s\nPRIVATE_ATTACHMENTS_SCAN_TMPDIR=%s\n' \
  "$version" "$bubblewrap_version" "$db_dir" "$scan_tmp" >> "${GITHUB_ENV:?GITHUB_ENV is required}"
printf 'Pinned ClamAV %s and bubblewrap %s installed; signature database verified and networkless scanner sandbox smoke test passed.\n' \
  "$version" "$bubblewrap_version"
