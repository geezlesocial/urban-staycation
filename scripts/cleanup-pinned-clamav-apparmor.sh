#!/usr/bin/env bash
set -euo pipefail

readonly profile='/etc/apparmor.d/bwrap-userns-restrict'
readonly marker="${RUNNER_TEMP:-/tmp}/urban-clamav-apparmor-profile-created"

if [[ ! -e "$marker" && ! -L "$marker" ]]; then
  echo 'No ClamAV-owned temporary AppArmor profile requires cleanup.'
  exit 0
fi
if [[ -L "$marker" || ! -f "$marker" ]]; then
  echo 'ClamAV AppArmor lifecycle marker is not a regular file; refusing cleanup.' >&2
  exit 2
fi
if ! grep -Fxq 'profile=/usr/bin/bwrap' "$marker"; then
  echo 'ClamAV AppArmor lifecycle marker does not match the reviewed profile; refusing cleanup.' >&2
  exit 6
fi
if [[ ! -f "$profile" || -L "$profile" ]]; then
  echo 'ClamAV-owned AppArmor profile file is missing or unsafe; refusing cleanup.' >&2
  exit 3
fi
readonly profiles='/sys/kernel/security/apparmor/profiles'
profile_is_loaded() {
  sudo -n grep -Fq -- '/usr/bin/bwrap' "$profiles" 2>/dev/null
}

if profile_is_loaded; then
  sudo -n apparmor_parser -R "$profile"
else
  inspect_status=$?
  if [[ "$inspect_status" -ne 1 ]]; then
    echo 'Loaded AppArmor profiles could not be inspected; refusing cleanup.' >&2
    exit 4
  fi
fi

if profile_is_loaded; then
  echo 'Bubblewrap AppArmor profile remains loaded after cleanup.' >&2
  exit 5
else
  inspect_status=$?
  if [[ "$inspect_status" -ne 1 ]]; then
    echo 'Loaded AppArmor profiles could not be verified after cleanup.' >&2
    exit 4
  fi
fi

sudo -n rm -f -- "$profile"
rm -f -- "$marker"
echo 'Temporary ClamAV AppArmor profile unloaded and removed.'
