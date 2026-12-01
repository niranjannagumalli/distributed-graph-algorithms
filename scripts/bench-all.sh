#!/bin/sh
# Run every experiment on one large machine, sequentially, into $RESULTS (default results-planck):
#   1. the five laptop experiments unchanged, plus `scale` and `nodes`, as one runtime instance
#      (DGA_DEPLOY=single), with no size cap so the 10^7-edge graphs are included;
#   2. `nodes` again on two socket-pinned nodes (DGA_DEPLOY=2node, scripts/two-node.sh).
# Usage: scripts/bench-all.sh [experiment ...]      (default: all of the above)
# Logs go to stdout; run it under nohup/tmux. Assumes uv, erl and rebar3 are on PATH.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
RESULTS=${RESULTS:-results-planck}
EXPS=${*:-"size skew disconnected straggler workers scale nodes nodes-2node"}
export DGA_MAX_M=0

stamp() { date '+%F %T'; }
echo "$(stamp) host=$(hostname) cpus=$(nproc) git=$(git rev-parse --short HEAD) results=$RESULTS"
(cd erlang && rebar3 compile >/dev/null)

for e in $EXPS; do
    case "$e" in
    nodes-2node)
        trap 'scripts/two-node.sh stop-ray; scripts/two-node.sh stop-erl' EXIT   # also on failure
        scripts/two-node.sh start-erl </dev/null
        scripts/two-node.sh start-ray </dev/null >/dev/null
        echo "$(stamp) == nodes (2node)"
        RAY_AUTH_MODE=token DGA_RAY_ADDRESS=127.0.0.1:${DGA_RAY_PORT:-36379} \
            DGA_ERL_NODES="dgaw0@$(hostname -s),dgaw1@$(hostname -s)" \
            DGA_ERL_FLAGS="-sname dgacoord -setcookie ${DGA_COOKIE:-dgacookie}" DGA_DEPLOY=2node \
            uv run dga bench experiments/nodes.toml --results "$RESULTS"
        scripts/two-node.sh stop-ray
        scripts/two-node.sh stop-erl
        trap - EXIT
        ;;
    *)
        echo "$(stamp) == $e (single)"
        DGA_DEPLOY=single uv run dga bench "experiments/$e.toml" --results "$RESULTS"
        ;;
    esac
done
echo "$(stamp) all done"
