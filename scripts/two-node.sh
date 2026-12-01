#!/bin/sh
# Emulate two nodes on one multi-socket machine: each "node" is pinned with numactl to one NUMA
# node (CPU socket + its memory). Workers are spread over both, so about half of all worker-to-
# worker messages cross a process boundary over TCP (loopback), as they would between machines.
#
#   scripts/two-node.sh start-ray    # then: export DGA_RAY_ADDRESS=127.0.0.1:$DGA_RAY_PORT
#   scripts/two-node.sh start-erl    # then: export DGA_ERL_NODES=dgaw0@$(hostname -s),dgaw1@$(hostname -s)
#                                    #       export DGA_ERL_FLAGS="-sname dgacoord -setcookie $DGA_COOKIE"
#   scripts/two-node.sh stop-ray | stop-erl
#
# Ports are fixed (and away from Ray's defaults) so that this does not collide with other Ray
# clusters on a shared machine. Everything is stopped by PID file, never by pattern matching.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
STATE=${DGA_TWO_NODE_STATE:-$ROOT/.two-node}
PORT=${DGA_RAY_PORT:-36379}
COOKIE=${DGA_COOKIE:-dgacookie}
NUMA0=${DGA_NUMA0:-0}
NUMA1=${DGA_NUMA1:-1}
CPUS=${DGA_NODE_CPUS:-$(( $(nproc) / 2 ))}
RAY="$ROOT/.venv/bin/ray"
# Ray's Unix sockets live under <temp-dir>/session_<time>_<pid>/sockets/ and Linux caps socket
# paths at 107 bytes, so keep the temp dir short (a path inside the checkout was 1 byte too long).
RAYTMP=${DGA_RAY_TMP:-/tmp/dga-ray-$(id -u)}
# Ray 2.60 token auth: the head reuses ~/.ray/auth_token; joining nodes, `ray status` and the
# driver only send it when RAY_AUTH_MODE=token. Export the same in the shell that runs `dga bench`.
export RAY_AUTH_MODE=token
mkdir -p "$STATE"

pin() { node=$1; shift; numactl --cpunodebind="$node" --membind="$node" "$@"; }

case "${1:-}" in
start-ray)
    pin "$NUMA0" "$RAY" start --head --port="$PORT" --num-cpus="$CPUS" --include-dashboard=false \
        --temp-dir="$RAYTMP" --node-manager-port=36400 --object-manager-port=36401 \
        --min-worker-port=37000 --max-worker-port=37999 --disable-usage-stats
    pin "$NUMA1" "$RAY" start --address="127.0.0.1:$PORT" --num-cpus="$CPUS" \
        --node-manager-port=36410 --object-manager-port=36411 \
        --min-worker-port=38000 --max-worker-port=38999 --disable-usage-stats
    "$RAY" status --address="127.0.0.1:$PORT" | sed -n '1,12p'
    ;;
stop-ray)
    # Not `ray stop`: that kills every Ray process of this user, including other people's clusters
    # on a shared account. Match on the executable path (field 2) only, so that no shell whose
    # command line merely mentions the path is killed.
    pids=$(ps -u "$(id -u)" -o pid=,args= | awk -v v="$ROOT/.venv/" 'index($2, v) == 1 { print $1 }')
    [ -n "$pids" ] || exit 0
    kill $pids 2>/dev/null || true
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do       # grace period, as `ray stop` does
        alive=""; for p in $pids; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
        [ -z "$alive" ] && exit 0
        sleep 1
    done
    kill -9 $alive 2>/dev/null || true
    ;;
start-erl)
    for i in 0 1; do
        eval "node=\$NUMA$i"
        # numactl and the start script exec, so $! is the beam.smp PID; no inherited stdin
        numactl --cpunodebind="$node" --membind="$node" "$ROOT/erlang/bin/dga-erl-node" "dgaw$i" "$COOKIE" \
            </dev/null >"$STATE/erl$i.log" 2>&1 &
        echo $! >"$STATE/erl$i.pid"
    done
    sleep 3
    for i in 0 1; do
        erl -noshell -sname "dgaprobe$$" -setcookie "$COOKIE" -eval "
            [H|_] = string:split(net_adm:localhost(), \".\"),
            Node = list_to_atom(\"dgaw$i@\" ++ H),
            io:format(\"~s: ~p, schedulers online ~p~n\", [Node, net_adm:ping(Node),
                      catch rpc:call(Node, erlang, system_info, [schedulers_online])]),
            halt()."
    done
    ;;
stop-erl)
    for i in 0 1; do
        [ -f "$STATE/erl$i.pid" ] && kill "$(cat "$STATE/erl$i.pid")" 2>/dev/null || true
        rm -f "$STATE/erl$i.pid"
    done
    ;;
*)
    sed -n '2,12p' "$0"; exit 2 ;;
esac
