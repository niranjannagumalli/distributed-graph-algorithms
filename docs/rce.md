# Running at scale (one large machine, or a multi-node cluster)

Status (2026-12-01): we did **not** get RCE cluster access. The 10⁷-edge runs were done on one large shared machine, **planck** (2 × AMD EPYC 9365: 72 cores / 144 threads, 2 NUMA nodes, 377 GB RAM, Ubuntu 24.04). The "multi-node" runs are emulated on it as two nodes, each pinned to one CPU socket (§4). §5 and §6 are the instructions for a real cluster; they have been tested only on one host.

## 1. Install (no sudo)

Everything lives in one directory (`~/dga-niranjan` on planck), so nothing in a shared account is touched.

```bash
D=~/dga-niranjan; mkdir -p $D/bin && cd $D
# uv: a private copy (the account's own uv was too old to know CPython 3.14.7)
curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=$D/bin UV_NO_MODIFY_PATH=1 sh
# Erlang/OTP 27.2 from conda-forge: prebuilt, no compiler or -dev packages needed
micromamba create -y -p $D/otp -c conda-forge --override-channels "erlang==27.2"
# rebar3: a single escript
curl -fsSLo $D/bin/rebar3 https://s3.amazonaws.com/rebar3/rebar3 && chmod +x $D/bin/rebar3

cat > env.sh <<'EOF'
export PATH=$HOME/dga-niranjan/otp/bin:$HOME/dga-niranjan/bin:$PATH
export DGA_DATA=$HOME/dga-niranjan/data            # generated graphs + cached oracle answers
export UV_CACHE_DIR=$HOME/dga-niranjan/.uv-cache
export UV_PYTHON_INSTALL_DIR=$HOME/dga-niranjan/python
export UV_PYTHON=3.14.7                            # same CPython as the laptop runs
export UV_PYTHON_PREFERENCE=only-managed
export RAY_ENABLE_UV_RUN_RUNTIME_ENV=0
EOF
. ./env.sh && uv python install 3.14.7
# the repo: git clone, or rsync from a laptop (keep .git so records carry the commit hash)
cd repo && uv sync && (cd erlang && rebar3 compile && rebar3 eunit) && uv run pytest
```

Pitfalls we hit on planck:
- **A pre-release CPython.** Without `UV_PYTHON=3.14.7`, uv reused a CPython 3.14.0rc3 that someone had already installed in the account; Ray worker processes segfaulted on it and the Ray tests failed. Pin the patch version.
- **Shared account: never run `ray stop` or `pkill -f`.** `ray stop` kills every Ray process of the user, including other people's clusters. `scripts/two-node.sh stop-ray` kills only processes whose executable is in this checkout's `.venv`.
- **Ray 2.60 token authentication** is on by default. The head reuses `~/.ray/auth_token`; anything that *joins* a running cluster (`ray start --address`, `ray status`, the benchmark driver with `DGA_RAY_ADDRESS`) only sends the token when `RAY_AUTH_MODE=token` is set. Do not disable auth: the GCS port listens on every interface.

## 2. Graphs and scratch space

The harness generates every graph from its seed on first use, into `$DGA_DATA`. The 10⁷-edge graphs take about 30 s each to generate and about 200 MB each on disk. The sequential oracle answer is cached next to each graph (`<graph>.cc.ref`, `.msf.ref`); at 10⁷ edges it takes minutes the first time.

## 3. Running everything on one machine

```bash
. ~/dga-niranjan/env.sh && cd ~/dga-niranjan/repo
tmux new -s dga 'scripts/bench-all.sh > ../logs/bench-all.log 2>&1'
uv run dga analyze results-planck/* --out results-planck/analysis
```

`scripts/bench-all.sh` sets `DGA_MAX_M=0` (no size cap), then runs, one after another, into `results-planck/`:
- the five laptop experiments with their configs unchanged (`size skew disconnected straggler workers`), so they are directly comparable with `results/`;
- `scale`: worker scaling k = 1…64 at 10⁷ edges;
- `nodes` as one runtime instance (`DGA_DEPLOY=single`), then again on two nodes (`DGA_DEPLOY=2node`, §4).

Every record carries `tags.load1`, the host's load average just before the run, because the machine is shared.

## 4. Two nodes on one machine

`scripts/two-node.sh` starts two Ray nodes and two Erlang worker VMs, each pinned with `numactl --cpunodebind=N --membind=N` to one socket and its memory:

```bash
scripts/two-node.sh start-erl     # dgaw0@host on NUMA node 0, dgaw1@host on NUMA node 1
scripts/two-node.sh start-ray     # head on node 0 (port 36379), second raylet on node 1, 72 CPUs each
export RAY_AUTH_MODE=token DGA_RAY_ADDRESS=127.0.0.1:36379
export DGA_ERL_NODES=dgaw0@$(hostname -s),dgaw1@$(hostname -s)
export DGA_ERL_FLAGS="-sname dgacoord -setcookie dgacookie"
DGA_DEPLOY=2node uv run dga bench experiments/nodes.toml --results results-planck
scripts/two-node.sh stop-ray; scripts/two-node.sh stop-erl
```

- Ray spreads the worker actors over both nodes (`SPREAD`); `worker_info[].ray_node` records where each one ran (8 + 8 for k = 16). Erlang places workers round-robin over `DGA_ERL_NODES`, recorded in `worker_info[].node`.
- About half of the worker-to-worker messages then cross a process boundary over TCP. For Ray, large payloads move between the two nodes' object stores; for Erlang, they go over the distribution protocol instead of being copied between processes in one VM.
- Each pinned Erlang VM sees only its socket: `schedulers_online` is 72, not 144.
- **What this does not measure:** a real network. Loopback TCP has far more bandwidth and lower latency than a cluster interconnect, and both "nodes" share one memory system. Treat the result as the cost of the process/serialisation boundary only.

## 5. Ray across real nodes

```bash
# head node
uv run ray start --head --port=6379 --num-cpus=$(nproc)
# every other node (same checkout + .venv path, e.g. on the shared home)
uv run ray start --address=<head-host>:6379
# driver (on the head)
export RAY_AUTH_MODE=token DGA_RAY_ADDRESS=auto
uv run dga bench experiments/size.toml
```

- Every node needs the same `~/.ray/auth_token` (automatic on a shared home; otherwise copy it).
- If the nodes do **not** share the checkout, also set `DGA_RAY_SHIP_CODE=1` so Ray ships the `dga` package.
- Ports: 6379 (GCS), plus Ray's worker port range. Pin them with `--min-worker-port/--max-worker-port` if a firewall is involved.

## 6. Erlang across real nodes

```bash
# on each worker host (same cookie everywhere; use -name with FQDNs across hosts)
DGA_ERL_NAMEFLAG=-name erlang/bin/dga-erl-node w1@<host1> dgacookie
DGA_ERL_NAMEFLAG=-name erlang/bin/dga-erl-node w2@<host2> dgacookie
# driver
export DGA_ERL_FLAGS="-name coord@<head-host> -setcookie dgacookie"
export DGA_ERL_NODES=w1@<host1>,w2@<host2>
uv run dga bench experiments/size.toml --impls erlang
```

- Workers are placed round-robin over `DGA_ERL_NODES`. The coordinator, which also does loading and partitioning, stays on the driver node.
- Ports: epmd on 4369, plus the distribution port range. Pin the range by adding `-kernel inet_dist_listen_min 9100 inet_dist_listen_max 9200` to both `DGA_ERL_FLAGS` and the node start command.
- For a fair Ray-vs-Erlang comparison, give both the same nodes and the same k, and request exclusive nodes so other jobs don't distort the timings.
