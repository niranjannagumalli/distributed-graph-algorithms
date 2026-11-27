# Running on RCE (multi-node)

Status: everything below has been tested on one machine. The Erlang path was also run across three nodes on that one machine. **The RCE-specific steps (job scheduler, hostnames, ports) still need to be filled in once we have access.** Sections marked `TODO(RCE)` are the parts to confirm.

## 1. Install (no sudo)

```bash
# Python 3.14 + locked deps (uv downloads a standalone CPython)
curl -LsSf https://astral.sh/uv/install.sh | sh        # -> ~/.local/bin/uv
git clone <repo> && cd distributed-graph-algorithms
uv sync

# Erlang/OTP 27 (pick one)
#  a) copy the prebuilt OTP we use on laptops into ~/.local/otp/OTP-27.2 (same glibc family), or
#  b) kerl build 27.2 27.2 && kerl install 27.2 ~/.local/otp/OTP-27.2
#     (needs gcc, make, ncurses-dev, openssl-dev; check with `module avail` on RCE)
# rebar3: a single escript
curl -fsSLo ~/.local/bin/rebar3 https://s3.amazonaws.com/rebar3/rebar3 && chmod +x ~/.local/bin/rebar3

export PATH=$HOME/.local/otp/OTP-27.2/bin:$HOME/.local/bin:$PATH
make setup && make test
```

## 2. Graphs and scratch space

```bash
export DGA_DATA=/scratch/$USER/dga-data      # TODO(RCE): the shared scratch path
```

The harness generates every graph from its seed on first use. The 10⁷-edge graphs take about 30 s each to generate and about 200 MB each on disk.

## 3. Ray across nodes

```bash
# head node
uv run ray start --head --port=6379 --num-cpus=$(nproc)
# every other node (same checkout + .venv path, e.g. on the shared home)
uv run ray start --address=<head-host>:6379
# driver (on the head)
export DGA_RAY_ADDRESS=auto
uv run dga bench experiments/size.toml
```

- The worker actors are created with the `SPREAD` scheduling strategy, so k workers are spread across nodes.
- If the nodes do **not** share the checkout, also set `DGA_RAY_SHIP_CODE=1` so Ray ships the `dga` package.
- Ports: 6379 (GCS), plus Ray's worker port range. TODO(RCE): open these, or pin them with `--min-worker-port/--max-worker-port`.

## 4. Erlang across nodes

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
- Ports: epmd on 4369, plus the distribution port range. Pin the range by adding `-kernel inet_dist_listen_min 9100 inet_dist_listen_max 9200` to both `DGA_ERL_FLAGS` and the node start command. TODO(RCE): confirm which ports are open.

## 5. Experiments to run

```bash
export DGA_MAX_M=0                       # no size cap: include the 10^7-edge graphs
make bench                               # size, skew, disconnected, straggler, workers
make analyze && make report
```

- Increase `repeats` in the TOML files if the timings vary a lot between runs.
- Request exclusive nodes so that other jobs don't distort the timings. TODO(RCE): the scheduler flag for this (e.g. `--exclusive` under SLURM).
- For a fair Ray-vs-Erlang comparison, give both the same nodes and the same k.
