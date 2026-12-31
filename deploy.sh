#!/bin/bash
set -euo pipefail
ref=${1:?Commit requis}
[[ $ref =~ ^[0-9a-f]{40}$ ]] || exit 2
dir=/mnt/user/appdata/homey-fp2
mkdir -p "$dir"
release=$(mktemp -d "$dir/release-XXXXXXXX")
curl -fsSL "https://codeload.github.com/Volfieldd/homey-fp2/tar.gz/$ref" | tar -xz --strip-components=1 -C "$release"
cd "$release"
chmod 755 analyst
chmod 644 analyst/*.py
bash unraid.sh "$ref"
echo "Relance du module seul si nécessaire : bash $release/analyst/install.sh"
bash analyst/install.sh
