#!/bin/bash
set -euo pipefail
ref=${1:?Commit GitHub requis}
[[ $ref =~ ^[0-9a-f]{40}$ ]] || exit 2
dir=/mnt/user/appdata/homey-fp2/cli
mkdir -p "$dir"
chmod 700 "$dir"
docker run --rm -it --network host -v "$dir:/root/.athom-cli" \
  -e FP2_REF="$ref" node:24-bookworm bash -ec '
  set -o pipefail
  npm install -g homey@4.10.0 --no-audit --no-fund
  mkdir /fp2 && cd /fp2
  curl -fsSL "https://codeload.github.com/Volfieldd/homey-fp2/tar.gz/$FP2_REF" | tar xz --strip-components=1
  npm ci --ignore-scripts --no-audit --no-fund
  npm test
  homey app validate
  homey whoami || homey login
  homey select
  homey select current
  read -r -p "Installer sur ce Homey ? (oui) " answer
  [[ "$answer" == oui ]] || exit 1
  homey app install
' </dev/tty
