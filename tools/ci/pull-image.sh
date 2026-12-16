#!/usr/bin/env bash
# Puts a container image on the runner, with a time limit on the download and more than one try.
#
#   bash tools/ci/pull-image.sh <image> [archive]
#
# With an archive (.github/actions/cached-image): the image is loaded from that file when it is there, and written to it
# after a download, for the next run's cache.
#
# Why: `docker run` has no limit on its download. On 2026-12-14 Microsoft's registry (mcr.microsoft.com) stalled on single
# runners, in five jobs: SQL Server's image, which takes 9-18 s, held jobs until their 25-minute limit. Starting again helps
# often (Azurite's image: 90 s of nothing, then 13 s), but not always: three tries of 90, 150 and 240 s all stalled, and the
# release of #846 waited for a second run. Hence more and shorter tries, and the cache, which goes round the registry.
#
# A try the registry refuses at once is followed by a pause: on 2026-12-16 Docker Hub answered 429 Too Many Requests, and
# all five tries fell within one second (pull request #865). Docker Hub's images now come through mirror.gcr.io
# (tools/ci/docker-hub-mirror.sh); this is for the pull that still reaches a registry directly.
set -euo pipefail

image="${1:?usage: pull-image.sh <image> [archive]}"
archive="${2:-}"

if [ -n "$archive" ] && [ -s "$archive" ]; then
  if zstd -dc "$archive" | docker load; then
    exit 0
  fi
  echo "::warning::The cached copy of $image could not be loaded, so it is downloaded."
fi

pause=0
for limit in ${PULL_IMAGE_LIMITS:-45 60 90 120 150}; do
  sleep "$pause"
  started=$SECONDS
  # Not --quiet: its lines say which layer stalled.
  if timeout --kill-after=10 "$limit" docker pull "$image"; then
    if [ -n "$archive" ]; then
      mkdir -p "$(dirname "$archive")"
      # A copy that can't be written costs the next run a download, not this run its tests.
      docker save "$image" | zstd -T0 -q -f -o "$archive" || { rm -f "$archive"; echo "::warning::$image could not be kept for the cache."; }
    fi
    exit 0
  fi
  echo "::warning::Downloading $image failed or took more than $limit s."
  # A stalled try has waited its limit already; a refused one waits 10, 20, 30, then 40 s before the next.
  if (( SECONDS - started < 10 )); then
    pause=$(( pause + 10 ))
  else
    pause=0
  fi
done

echo "::error::$image could not be downloaded."
exit 1
