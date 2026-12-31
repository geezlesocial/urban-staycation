#!/usr/bin/env bash
set -euo pipefail

readonly release='autobuild-2026-12-30-12-43'
readonly asset='ffmpeg-n9.1-69-g8cae55430e-linux64-lgpl-9.1.tar.xz'
readonly sha256='d825513a1d323008e66ceb00bda242c2195b308548a343b0e84927fd43a2600f'
readonly build='n9.1-69-g8cae55430e'
readonly base_url="https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/${release}"

if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'Pinned FFmpeg fixture is available for Linux x86_64 only.' >&2
  exit 2
fi

work="$(mktemp -d "${RUNNER_TEMP:-/tmp}/urban-ffmpeg.XXXXXX")"
archive="${work}/${asset}"
curl --fail --location --retry 3 --silent --show-error "${base_url}/${asset}" -o "$archive"
printf '%s  %s\n' "$sha256" "$archive" | sha256sum --check --status

mapfile -t members < <(tar -tJf "$archive" | awk '/\/bin\/(ffmpeg|ffprobe)$/ { print }')
if [[ "${#members[@]}" -ne 2 ]]; then
  echo 'Pinned FFmpeg archive layout is unexpected.' >&2
  exit 3
fi
ffmpeg_member=''
ffprobe_member=''
for member in "${members[@]}"; do
  [[ "$member" =~ ^[A-Za-z0-9._-]+/bin/(ffmpeg|ffprobe)$ ]] || {
    echo 'Pinned FFmpeg archive contains an unsafe executable path.' >&2
    exit 3
  }
  case "$member" in
    */bin/ffmpeg) ffmpeg_member="$member" ;;
    */bin/ffprobe) ffprobe_member="$member" ;;
  esac
done
[[ -n "$ffmpeg_member" && -n "$ffprobe_member" ]]
install_dir="${work}/bin"
mkdir -m 700 "$install_dir"
tar -xOJf "$archive" "$ffmpeg_member" > "${install_dir}/ffmpeg"
tar -xOJf "$archive" "$ffprobe_member" > "${install_dir}/ffprobe"
chmod 700 "${install_dir}/ffmpeg" "${install_dir}/ffprobe"
"${install_dir}/ffmpeg" -version | head -n 1 | grep -F "$build" >/dev/null
"${install_dir}/ffprobe" -version | head -n 1 | grep -F "$build" >/dev/null
"${install_dir}/ffmpeg" -hide_banner -encoders 2>/dev/null | grep -F 'libvpx-vp9' >/dev/null
"${install_dir}/ffmpeg" -hide_banner -encoders 2>/dev/null | grep -F 'libopus' >/dev/null
ffmpeg_sha256="$(sha256sum "${install_dir}/ffmpeg" | cut -d' ' -f1)"
ffprobe_sha256="$(sha256sum "${install_dir}/ffprobe" | cut -d' ' -f1)"
[[ "$ffmpeg_sha256" =~ ^[a-f0-9]{64}$ && "$ffprobe_sha256" =~ ^[a-f0-9]{64}$ ]]

if [[ -n "${GITHUB_ENV:-}" ]]; then
  printf 'FFMPEG_BIN=%s\nFFPROBE_BIN=%s\nFFMPEG_SHA256=%s\nFFPROBE_SHA256=%s\n' \
    "${install_dir}/ffmpeg" "${install_dir}/ffprobe" "$ffmpeg_sha256" "$ffprobe_sha256" >> "$GITHUB_ENV"
fi
printf 'Verified FFmpeg build %s at %s (ffmpeg sha256 %s; ffprobe sha256 %s)\n' \
  "$build" "$install_dir" "$ffmpeg_sha256" "$ffprobe_sha256"
