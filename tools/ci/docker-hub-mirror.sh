#!/usr/bin/env bash
# Points the runner's Docker daemon at mirror.gcr.io, Google's public cache of Docker Hub, and restarts the daemon.
#
#   bash tools/ci/docker-hub-mirror.sh
#
# Run it before the first container starts: the restart stops every container. .github/actions/docker-hub-mirror runs it.
#
# Why: on 2026-12-16 Docker Hub's token service (auth.docker.io) answered GitHub's runners with 429 Too Many Requests for
# hours. Every image from Docker Hub failed in pull request #865 (run 49901838356): PostgreSQL, OpenSearch, Renovate and
# BuildKit's own image, which docker/setup-buildx-action pulls. mirror.gcr.io held each image CI pins, with the digest
# Docker Hub gives (checked that day).
#
# The daemon sends only docker.io pulls to a mirror, and falls back to Docker Hub when the mirror lacks an image or fails.
# Image names stay as they are (postgres:18.7), so the pins, and the dependency-update action that reads them, are
# unchanged.
set -euo pipefail

mirror=https://mirror.gcr.io
config=/etc/docker/daemon.json

current='{}'
if sudo test -s "$config"; then
  current="$(sudo cat "$config")"
fi
# Keeps the runner's own settings (its cgroup options) and adds the mirror.
jq --arg mirror "$mirror" '."registry-mirrors" = ((."registry-mirrors" // []) - [$mirror] + [$mirror])' <<< "$current" \
  > "$RUNNER_TEMP/daemon.json"
sudo install -m 644 "$RUNNER_TEMP/daemon.json" "$config"
sudo systemctl restart docker

if docker info --format '{{json .RegistryConfig.Mirrors}}' | grep -qF "${mirror#https://}"; then
  echo "Docker Hub images come through $mirror."
else
  echo "::warning::Docker did not take $mirror as its mirror, so Docker Hub images come from Docker Hub."
fi
