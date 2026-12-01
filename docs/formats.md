# File formats and metrics schema

These are the contracts that all implementations share: the simulator (`sim`), Ray (`ray`) and Erlang/OTP (`erlang`). One Python checker and one analysis script work for all of them.

## 1. Input graph (`*.txt`)

Plain ASCII text, `\n` line endings.

```
# family=er m=1000 n=250 permute=0 seed=1 wmax=100000     <- optional comment lines
250 1000                                                  <- header: n m
0 17 48211                                                <- m edge lines: u v w
0 93 7
...
```

- Lines starting with `#` may only appear **before** the header. Their `key=value` tokens are metadata, which the generator writes and readers ignore.
- **Vertices** are the contiguous ids `0 .. n-1`. Because `n` is in the header, **isolated vertices** need no lines at all: a vertex with no edges simply never appears.
- **Edges** are undirected and stored **once**, with `0 <= u < v < n`. There are no self-loops and no parallel edges; the Python reader rejects files that break these rules. The generator writes edges sorted by `(u, v)`, so the same graph always gives a byte-identical file.
- **Weights** are non-negative integers that fit in 32 bits (the generator draws them uniformly from `[1, wmax]`). Integer weights make the total MSF weight comparable exactly across languages, with no float rounding.
- **Edge order.** Edges are compared by the strict total order `key(e) = (w, min(u,v), max(u,v))`. With this tie-break the minimum spanning forest is unique, so implementations must agree on the exact **edge set**, not only on the total weight.

## 2. CC output

`n` lines. Line `i` holds the component label of vertex `i`, and that label is the **smallest vertex id in its component** (min-label propagation produces this canonical label directly).

## 3. MSF output

One line `u v w` per forest edge with `u < v`, sorted by `(w, u, v)`. The forest has `n - (#components)` edges.

## 4. Oracle cache

`dga check` caches the sequential answer next to the graph as `<graph>.cc.ref` / `<graph>.msf.ref`. These use formats 2 and 3 and are git-ignored.

## 5. Metrics (`metrics.jsonl`, schema `dga-metrics/1`)

There is **one JSON object per run, one per line**. Per-superstep and per-worker detail is nested inside the record, so a run is never split across lines. Implementations write only raw measurements; every derived number (totals, max/mean ratios, idle time) is computed once, in `dga.metrics.derive`. `dga validate FILE...` checks files against this schema.

| field | type | meaning |
| --- | --- | --- |
| `schema` | str | `"dga-metrics/1"` |
| `impl` | str | `sim` \| `ray` \| `erlang` |
| `algo` | str | `cc` \| `msf` |
| `graph`, `n`, `m` | str, int, int | input path and size |
| `workers` | int | k, the number of partitions/workers |
| `partitioner` | str | `hash` \| `block` \| `edge` (see §6) |
| `vertex_cost` | int | only when `partitioner` is `edge`: the per-vertex cost c (§6). The analysis labels c > 0 as `edge-w` |
| `straggler` | obj \| null | `{"worker": w, "delay_ms": d}`: worker `w` sleeps `d` ms at the start of every superstep |
| `timings.load_s` | float | parse the graph file |
| `timings.partition_s` | float | assign every edge to its owner(s) (central, in the driver/coordinator) |
| `timings.setup_s` | float | start the workers, ship the partitions, and build the local indexes in parallel |
| `timings.algo_s` | float | from the first superstep until termination is detected |
| `timings.total_s` | float | load through writing results |
| `supersteps` | int | number of BSP supersteps (barriers) |
| `phases` | int | CC: equal to `supersteps` (one round = one superstep). MSF: number of Borůvka phases that merged something |
| `worker_info[w]` | obj | `owned_vertices`, `ghost_vertices`, `local_edges` (directed edges stored), `node` |
| `steps[j]` | obj | one entry per superstep, see below |
| `result` | obj | CC: `{"components"}`. MSF: `{"msf_edges", "msf_weight"}` |
| `env` | obj | host, runtime and version, timestamp, … (free-form) |
| `tags` | obj | added by the benchmark harness: experiment, graph id, family, seed, repeat, `check` (whether it passed the oracle) |

Each `steps[j]` entry has the scalar fields `seq` (= j), `name` (the superstep name, §7), `phase`, `wall_s` (as measured by the coordinator, barrier included) and `active` (total pending work items). The following fields are **lists of length k**, indexed by worker:

| field | meaning |
| --- | --- |
| `compute_s` | time inside the superstep's local computation, including handing messages to the runtime. Excludes inbox waiting and injected delay |
| `wait_s` | time from receiving the step command until every expected message has arrived |
| `messages` | batched envelopes sent to *other* workers (at most k−1 per worker per superstep) |
| `bytes` | **application-level bytes**: 8 bytes × integer fields × items, over the envelopes in `messages` |
| `native_bytes` | what the runtime would serialize. Ray: `len(pickle.dumps(payload, protocol=5))`. Erlang: `erlang:external_size({dga_msg, Seq, From, Bin})` |
| `local_items` | items a worker addressed to itself; these never leave the process and are not counted as messages |

**Why two byte counts?** `bytes` is defined from the algorithm alone: payloads are rows of 64-bit integers. It is therefore identical in all three implementations, and the test suite asserts that. `native_bytes` shows the runtime's real encoding cost. Erlang payloads are already packed binaries, so their native size is the payload plus a few header bytes. Note that local Erlang message passing copies or reference-counts the binary and does not serialize it at all.

**Timing clocks:** Python uses `time.perf_counter()` and Erlang uses `erlang:monotonic_time(nanosecond)`. Both are monotonic, so NTP adjustments and wall-clock jumps cannot distort an interval (`time.time()` can jump).

Derived per run (`derive()`):
- totals of messages and bytes
- `compute_max_mean`: the load-balance ratio, max over workers ÷ mean, of total compute time
- `edges_max_mean`
- `messages_max_mean`
- `idle_*`: wall − compute − wait, summed per worker. This is how long a worker sat at the barrier; a straggler's delay shows up here in the *other* workers

## 6. Partitioning (identical in Python and Erlang)

```
hash : h = (v * 2654435761) mod 2^32 ;  h = h xor (h >> 16) ;  owner(v) = h mod k
block: owner(v) = v div ceil(n / k)
edge : owner(v) = the i with starts[i] <= v < starts[i+1]   (binary search over k+1 starts)
```

`edge` cuts the id range so each worker holds about the same total weight, where vertex `v` weighs `deg(v) + c` (`c` = `--vertex-cost`, an integer ≥ 0, default 0). With c = 0 it balances directed edges only; a large c gives block's cuts. With `P[b]` = total weight of the vertices `< b` (`P[0] = 0`, `P[n] = 2m + c·n`), cut `i` (1 ≤ i < k) goes to the vertex boundary `b` whose `P[b]` is closest to `T = floor(i · P[n] / k)`, ties to the lower `b`. A vertex's edges are never split. Cuts are then clamped to `min(max(b, prev + 1), n − (k − i))` and to `[prev, n]`, so when n ≥ k every worker owns at least one vertex; with n < k some ranges are empty. `starts = (0, cut_1, …, cut_{k−1}, n)`. Computing the degrees and cuts is counted in `partition_s`. A single hub with more than 2m/k edges still lands whole on one worker.

The same function also assigns each Borůvka component (labelled by a vertex id) to the worker that keeps its record. Shared test vectors live in `tests/test_partition.py` and `erlang/test/dga_partition_tests.erl`.

## 7. Messages and supersteps

Every superstep, each worker sends **at most one batched message per destination worker**. Each message carries rows of 64-bit integers:

| type | row | sent in | to |
| --- | --- | --- | --- |
| LABEL | `(gid, label)` | `cc_round` | every worker holding `gid` as a ghost (changed labels only) |
| CAND | `(comp, w, a, b, other_comp)` | `msf_propose` | `owner(comp)` |
| QUERY | `(x, tag)` | `msf_choose`, `msf_resolve`, `msf_relabel_ask` | `owner(x)` |
| REPLY | `(tag, parent[x])` | `msf_answer` | whoever sent the QUERY |

Messages sent in superstep `s` are consumed in superstep `s+1`.

**Barrier.** After each superstep every worker reports how many envelopes it sent to each destination. The coordinator gives worker `w` the column sum `expected[w]`, and `w` does not compute superstep `s+1` until it has buffered exactly that many envelopes tagged `s+1`.

**Termination.** The coordinator stops after a superstep in which no worker has pending work (`sum(active) == 0`) and no envelopes were sent (`sum(sent) == 0`). With the barrier rule, no message is in flight when the run stops.
