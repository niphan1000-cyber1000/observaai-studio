#!/usr/bin/env bash
set -euo pipefail

PROMETHEUS_VERSION="${PROMETHEUS_VERSION:-3.17.0}"
EXPECTED_SHA256_AMD64="9a73a05033c76ccec9dba2285eabdd897d347186908fa79417356f915fdb9427"
INSTALL_DIR="${1:-/usr/local/bin}"

ARCH="$(uname -m)"
if [[ "$ARCH" != "x86_64" ]]; then
  echo "Unsupported architecture for pinned SHA256 checksum: $ARCH" >&2
  exit 1
fi

ARCHIVE="prometheus-${PROMETHEUS_VERSION}.linux-amd64.tar.gz"
URL="https://github.com/prometheus/prometheus/releases/download/v${PROMETHEUS_VERSION}/${ARCHIVE}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Downloading Prometheus promtool v${PROMETHEUS_VERSION}..."
curl -fsSL "$URL" -o "${TMP_DIR}/${ARCHIVE}"

if [[ "$PROMETHEUS_VERSION" == "3.17.0" ]]; then
  echo "${EXPECTED_SHA256_AMD64}  ${TMP_DIR}/${ARCHIVE}" | sha256sum -c -
fi

tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR" "prometheus-${PROMETHEUS_VERSION}.linux-amd64/promtool"
mkdir -p "$INSTALL_DIR"
install -m 0755 "${TMP_DIR}/prometheus-${PROMETHEUS_VERSION}.linux-amd64/promtool" "${INSTALL_DIR}/promtool"
"${INSTALL_DIR}/promtool" --version
