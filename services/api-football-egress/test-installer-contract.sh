#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
INSTALLER="${ROOT_DIR}/services/api-football-egress/setup-oci.sh"

grep -Fq 'https://deb.nodesource.com/node_26.x' "${INSTALLER}" || {
  echo "Installer must use the signed Node.js 26 APT repository."
  exit 1
}
grep -Fq 'Suites: nodistro' "${INSTALLER}" || {
  echo "Installer must use NodeSource's nodistro APT suite."
  exit 1
}
grep -Fq 'Pin-Priority: 600' "${INSTALLER}" || {
  echo "Installer must prioritize the NodeSource nodejs package."
  exit 1
}
grep -Fq 'Signed-By: /etc/apt/keyrings/nodesource.gpg' "${INSTALLER}" || {
  echo "Installer must bind the NodeSource repository to its signing key."
  exit 1
}
grep -Fq 'amd64|arm64' "${INSTALLER}" || {
  echo "Installer must validate supported OCI CPU architectures."
  exit 1
}
grep -Fq 'NODE_MAJOR}" -lt 26' "${INSTALLER}" || {
  echo "Installer must fail if the installed Node.js major version is below 26."
  exit 1
}
grep -Fq 'apt-get install -y nodejs' "${INSTALLER}" || {
  echo "Installer must install Node.js only after configuring the NodeSource repository."
  exit 1
}
echo "OCI relay installer Node.js 26 contract: PASS"
