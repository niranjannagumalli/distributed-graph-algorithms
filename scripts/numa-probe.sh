#!/bin/sh
# Probe for the bimodal Ray CC timings at 10^7 edges (k = 1 ran in 1.2 s or 3.3-3.5 s with the
# same compute and no communication). Runs the same single-worker job N times unpinned and N times
# pinned to one NUMA node (CPU + memory). If NUMA placement is the cause, the pinned runs are all
# fast and the unpinned ones are a mix.  Output: $OUT (JSONL metrics, tag-free; see `deploy` below).
#   scripts/numa-probe.sh [GRAPH] [N]
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
GRAPH=${1:-${DGA_DATA:-data}/er-1e7.txt}
N=${2:-8}
OUT=${OUT:-results-planck/numa-probe.jsonl}
mkdir -p "$(dirname "$OUT")"
for i in $(seq "$N"); do
    for mode in unpinned node0; do
        if [ "$mode" = node0 ]; then pre="numactl --cpunodebind=0 --membind=0"; else pre=""; fi
        tmp=$(mktemp)
        $pre uv run dga run ray cc "$GRAPH" -k 1 --metrics "$tmp" >/dev/null 2>&1
        python3 -c "
import json,sys; r=json.loads(open('$tmp').read().splitlines()[-1])
r.setdefault('tags',{})['deploy']='$mode'; r['tags']['probe']='numa'; r['tags']['repeat']=$i
print(json.dumps(r,separators=(',',':')))" >>"$OUT"
        rm -f "$tmp"
        tail -1 "$OUT" | python3 -c "import json,sys; r=json.load(sys.stdin); print('$mode', $i, round(r['timings']['algo_s'],3))"
    done
done
