#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base=${ANALYST_HOME:-/mnt/user/appdata/historian-analyst}
state="$base/state/fp2"
name=historian-analyst-fp2
vault=historian-analyst-mimic-key-v1
image=$(docker inspect -f '{{.Image}}' historian-analyst-mimic 2>/dev/null || echo historian-analyst:0.3.1)
docker image inspect "$image" >/dev/null || { echo "Image Analyst absente. Installer Historian Analyst."; exit 1; }
docker volume inspect "$vault" >/dev/null || { echo "Volume de lecture Analyst absent. Configurer Mimic dans Analyst."; exit 1; }
[[ ! -L "$state" ]] || exit 1
if [[ ! -d "$state" ]]; then install -d -m 700 -o 1000 -g 1000 "$state"; fi
args=(--read-only --cap-drop=ALL --security-opt=no-new-privileges --user 1000:1000
      --entrypoint python -e PYTHONPATH=/app --workdir /app
      -v "$PWD:/plugin:ro")
docker run --rm --network none "${args[@]}" "$image" -B -m unittest discover -s /plugin -p test_fp2.py
args+=(-v "$vault:/keys:ro" -v "$state:/state")
docker run --rm --network none "${args[@]}" "$image" -B -c 'from watch import KEY,connect; import os; assert KEY.read_text().strip() and os.access("/state",os.W_OK), "Jeton Analyst ou dossier inaccessible"'
if docker inspect "$name" >/dev/null 2>&1; then
  [[ $(docker inspect -f '{{index .Config.Labels "fr.swojcicki.analyst"}}' "$name") == fp2 ]] || exit 1
  docker rm -f "$name"
fi
docker run -d --name "$name" --label fr.swojcicki.analyst=fp2 --restart unless-stopped \
  --log-opt max-size=1m --log-opt max-file=2 "${args[@]}" "$image" -B -u /plugin/fp2.py
echo "Calcul horaire en cours. Rapport local dans $state/rapport.json"
