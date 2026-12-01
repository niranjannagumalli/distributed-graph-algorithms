# Design decisions

This file answers the questions in `docs/milestones.md`, milestone by milestone. Each answer records what we chose, the alternatives, and why. The team's original M0 notes come first.

# M0: Environment and repo skeleton

Team notes:
1. i think we can use 3.14 for ray since it has wheels available.
2. if multiple people use diff versions of python to run the same project, then sometimes things might not go well. therefore we need to run the same versions of things.

**Q1. Python and Ray versions.** We pin Python **3.14** in `.python-version` and `requires-python = "==3.14.*"`. **Ray 2.60.1** installs on it from a cp314 wheel; we verified this with `uv sync`, not from memory. The proposal said Python 3.11, and we upgraded because Ray now ships 3.14 wheels. Other locked versions: NumPy 2.5.5, pandas 3.1.1, NetworkX 3.7, matplotlib 3.11.2, pytest 9.2.0.

**Q2. Lockfile.** `requirements.txt`-style ranges (`ray>=2.60`) only say what is acceptable, so two installs a week apart can resolve to different versions. `uv.lock` records the exact version and hash of every package, transitive ones included. `uv sync` reproduces the same environment everywhere: on our laptops and on RCE. This matters most for NumPy, whose `Generator` streams are not guaranteed to stay identical across versions (see M2-Q2).

**Q3. rebar3 app files.**
- `dga.app.src` is the application resource file: name, version, dependencies, and `{mod, {dga_app, []}}`.
- `dga_app.erl` is the `application` behaviour callback; `start/2` starts the top supervisor.
- `dga_sup.erl` is the top supervisor. It starts `dga_worker_sup`, a `simple_one_for_one` supervisor that starts the actual worker processes on demand, one per partition per run.

The coordinator runs in the CLI process and calls `dga_worker_sup:start_worker/2`, so the processes are started by the supervisor at the coordinator's request.

**Q4. Commit generated graphs?** No. Graphs reach about 1 GB and are a pure function of (family, n, m, seed, generator code, locked NumPy). We commit the experiment configs (`experiments/*.toml`) and the generator. The harness regenerates `data/<id>.txt` on first use; `data/` is git-ignored. We *do* commit the metrics (`results/*/metrics.jsonl`) and the analysis output, because those are the evidence for the report.

**Q5. RCE without sudo.**
- Python: `uv` is a single static binary in `~/.local/bin`. `uv sync` downloads a standalone CPython 3.14 and the locked wheels into `.venv`.
- Erlang: unpack a prebuilt OTP 27 into `~/.local/otp/` (as on our laptops), or build it with `kerl`. `rebar3` is a single escript.
- What we actually did (2026-12-01): we never got RCE; the large runs used one 144-thread machine (planck). There, Erlang came from conda-forge (`micromamba create -p … erlang==27.2`, no sudo, no compiler), and the shared account's own `uv` and CPython (3.14.0rc3, which crashed Ray workers) were bypassed with a private `uv` and `UV_PYTHON=3.14.7`, so the versions match the laptop runs exactly.

Details are in `docs/rce.md`.

**Repo layout.**

| path | contents |
| --- | --- |
| `python/dga/` | Python package |
| `tests/` | pytest |
| `erlang/` | rebar3 app, with `bin/dga-erl` |
| `experiments/` | configs |
| `data/` | generated graphs, git-ignored |
| `results/` | metrics, tables and figures |
| `docs/` | this file, formats, report |
| `viz/` | lecture slides |

# M1: Contracts

The full contract is in `docs/formats.md`. Short answers:

1. **Contiguous ids `0..n-1`?** Yes. They let every implementation use arrays (`numpy`, Erlang `atomics`) indexed by id, make the CC output a plain list of n lines, and make "owner of label c" the same function as "owner of vertex c". The cost is that real-world graphs would need relabelling first; our generator emits contiguous ids anyway.
2. **Isolated vertex:** the header gives `n`, so a vertex with no edge lines exists implicitly.
3. **Edges** are stored once with `u < v`. Self-loops and parallel edges are not allowed in the files; the reader rejects them. The algorithms themselves would cope: CC ignores a self-loop, and under the total order Borůvka would choose the cheaper of two parallel edges. Workers store each edge as directed copies: one at each endpoint's owner, or two at the same owner when both endpoints are local.
4. **Weights** are integers, so total weights compare exactly between Python and Erlang. Floats would need a tolerance and could make the tie-break (and therefore the edge set) differ.
5. **Outputs:** labels (n lines) and the sorted forest edges. One checker (`dga check`) validates all implementations from these files alone.
6. **Metrics granularity:** one record per run, with nested per-superstep, per-worker arrays. A run's numbers are then never split across lines, and per-round series, per-worker loads and totals all come from the same record.
7. **Application-level bytes** = 8 bytes × integer fields × items, summed over the envelopes sent to *other* workers. Erlang payloads are packed 64-bit binaries, so `byte_size` gives exactly this number. Python computes the same number from the numpy arrays. We additionally record each runtime's own serialized size (`pickle` protocol 5 for Ray, `erlang:external_size` for Erlang) as `native_bytes`.
8. **Clocks:** `time.perf_counter()` and `erlang:monotonic_time(nanosecond)`. Both are monotonic and high-resolution. `time.time()` is wall-clock time and can jump under NTP adjustment.

# M2: Generator, oracle, tests

1. **`default_rng`/`SeedSequence` instead of `np.random.seed`.** The legacy global `RandomState` is shared mutable state with a weak seeding scheme. `SeedSequence` mixes the seed well, and `spawn()` gives statistically independent child streams. Each piece of a disjoint union gets `SeedSequence(seed).spawn(parts)[i]`, so adding a piece never changes the others.
2. **Same file on every machine?** Yes, given the same locked NumPy. We use only PCG64, integer arithmetic and float comparisons, and the writer sorts edges. What could break it: a different NumPy version (NEP 19 allows `Generator` method streams to change), or a different generator code version. The test suite asserts that the same seed gives byte-identical files and a different seed gives a different file.
3. **Why a consistent tie-break?** Take a triangle a, b, c with all weights equal. If a picks a–b, b picks b–c and c picks c–a (each breaking ties "its own way"), Borůvka adds all three edges, which is a cycle. With one strict total order every component picks the globally consistent minimum. The chosen edges then form a forest, apart from mutual 2-cycles where both endpoints choose the same edge; we add that edge only once.
4. **Unique MSF.** With a strict total order on edges the MSF is unique, so we compare **edge sets**, not just weights. This is a much stronger check: two different forests with equal weight would both pass a weight-only test. `test_oracle` cross-checks total weight against NetworkX on 48 graphs, and the full edge set when weights are distinct.
5. **R-MAT without loops or duplicates.** We draw the quadrant bits per level, drop pairs outside `[0, n)` and self-loops, deduplicate on `u·n+v`, and keep drawing until there are exactly m distinct edges. Just dropping them would give fewer than m edges, and fewer on more skewed settings, making families incomparable.
6. **Worst cases.** Label propagation needs eccentricity(min vertex) + 1 rounds, so a **path** labelled from one end is the worst (n rounds), and grids take about 2√n rounds. Borůvka needs at most ⌊log₂ n⌋ phases, because every phase at least halves the number of non-final components. The worst inputs are ones where components merge only in pairs each phase. Tests assert both bounds: the CC round count *exactly*, and the MSF phase bound.

# M3: BSP simulator and partitioner

Design: `python/dga/worker.py` holds all per-partition logic; the simulator (`sim.py`) and the Ray actors wrap the same class. `bsp.py` holds the barrier accounting and the drivers. `erlang/src/dga_worker.erl` is a line-by-line port.

1. **In-flight messages at the termination check.** With a plain barrier ("everyone returned") a message can still be in a mailbox or in transit. We use **message counting**: each worker reports, per superstep, how many envelopes it sent to each destination. The coordinator turns the column sums into `expected[w]` for the next superstep, and worker w does not start computing until it has received exactly that many envelopes tagged with that superstep. The coordinator declares termination after a superstep in which Σ active = 0 **and** Σ sent = 0. No worker has pending work, nothing was sent, and everything sent earlier has been consumed, so nothing is in flight. This is counting-based termination detection, as in Mattern's four-counter method, simplified by the barrier.
2. **Boundary vertices.**
   - An owned vertex with a neighbour owned elsewhere is a boundary vertex.
   - Its owner sends LABEL updates only for boundary vertices **whose label changed this round**, and only to the workers that hold it as a ghost (precomputed send lists).
   - Interior vertices never cause messages.
3. **Rounds on a path.** A path of n vertices with ids in path order takes n rounds (n−1 changing rounds plus one confirming round). In general it takes max over vertices of dist(v, smallest vertex in its component) + 1. On ER graphs this is about log n; on grids it is about 2√n. The size experiment shows exactly this split.
4. **Cross-partition relabelling in Borůvka.** Each component c is a record at `owner(c)`. A phase runs these supersteps:
   1. **propose:** each worker sends, per local component, its cheapest outgoing local edge to `owner(c)`.
   2. **choose:** the owner reduces these to `moe[c]` and sets `parent[c]` = the component on the other side.
   3. **answer:** the owner of `parent[c]` replies with `parent[parent[c]]`, using QUERY/REPLY messages.
   4. **resolve:** mutual pairs make the smaller label the root, and non-roots add their edge to F.
   5. **pointer jumping:** repeated QUERY/REPLY rounds of `parent[c] ← parent[parent[c]]`, O(log depth) rounds, until every tree is a star.
   6. **relabel:** every worker QUERYs the root of every label still used by one of its remaining edges, ghosts included, and applies the REPLYs at the start of the next propose.

   We chose ask-for-the-labels-you-use over broadcasting `c ↦ root` to all workers. The broadcast costs k × (#merged components) items per phase, while asking costs only the labels each worker actually needs.
5. **Finished components and termination.** A component with no outgoing edge proposes nothing. Edges inside a component are deleted permanently in `propose`. When a propose superstep produces no candidates anywhere (Σ active = 0), the forest is complete.
6. **Hash vs block partitioning.**
   - Hash balances vertex counts almost perfectly (max/mean < 1.02 in tests) and, for random-id graphs, balances edges as well. It cuts about (1 − 1/k) of all edges.
   - Block (ranges) keeps nearby ids together. It cuts far fewer edges when ids carry locality (paths, grids) but piles high-degree vertices onto one worker for R-MAT, whose hubs have small ids.
   - Edge-balanced ranges (`edge`, added after M8) keep block's contiguous ranges but place the k−1 cuts on running degree totals, so every worker gets about 2m/k directed edges. Workers holding hubs get fewer vertices. Owners are found by binary search over k+1 range starts, so no per-vertex lookup table is shipped. We chose this over greedy degree-sorted assignment, which balances just as well but has no closed-form owner and would need an n-entry table on every worker. Component records still follow vertex ids, so as Borůvka labels become small ids, that work leans toward the low-id workers, as with block.
   - Balancing edges alone over-corrects: on R-MAT the worker with the low-degree tail then owns about 3.4× the mean number of vertices, and CC, which also does per-vertex work, becomes as unbalanced on that worker as block was on the hub worker (compute max/mean 1.65). `--vertex-cost c` makes each vertex weigh deg + c. `experiments/vertex_cost.toml` swept c ∈ {0, 2, 4, 8, 16, 32} on R-MAT and BA: c = 4 gave the best balance for both CC and MSF on both runtimes (geometric mean of compute max/mean 1.12, against 1.26 at c = 0, 1.08 for hash and 1.76 for block). The analysis calls this `edge-w`; the default stays c = 0 so `edge` keeps meaning "balance edges".
   - The skew experiment measures all four.

**Correctness evidence.**
- `tests/test_sim.py`: 12 graph families/cases plus the hand-made fixture, × k ∈ {1, 2, 3, 7} × {hash, block, edge}, exact CC labels and exact MSF edge sets, and 25 random tie-heavy unions.
- `tests/test_runtimes.py`: the same for Ray and Erlang, plus a **per-superstep equality check**. For every superstep, the active count, messages, bytes and local items must be identical in the simulator, Ray and Erlang.

# M4: Ray

1. **Data path.**
   - Worker-to-worker, directly: `peer.deliver.remote(seq+1, me, payload)`, fire-and-forget. Numpy payloads above Ray's inline threshold go through the shared-memory object store and are read zero-copy.
   - Routing through the coordinator would double the traffic and make it a bottleneck.
   - Returning outboxes as object refs for the coordinator to forward would add a scheduling round-trip per superstep.
2. **Where are the barriers?**
   - The coordinator actor's single `ray.get([w.step.remote(...) for w in workers])` blocks until every worker finishes the superstep.
   - Inside each (async) worker, `await cond.wait_for(received >= expected)` blocks until the previous superstep's messages have arrived. Because the actor is async, deliveries are processed while it waits.
3. **Anti-patterns avoided.**
   - We never call `ray.get` in a loop: we always use one `ray.get` over a list.
   - Partitions are passed once at actor creation, not every round.
   - The coordinator gets only small stats dicts.
   - Fire-and-forget calls are safe here because the count check detects a lost delivery as a barrier timeout (`DGA_BARRIER_TIMEOUT_S`).
   - We disabled Ray's `uv run` runtime-env hook, which otherwise rebuilt a virtualenv per worker (about 20 s per run).
4. **Ray overhead.** `algo_s` minus the sum over supersteps of the slowest worker's compute time is time spent in Ray scheduling, actor calls and object transfer. The analysis reports ms per superstep for Ray and Erlang on identical message traffic, which isolates exactly that runtime overhead (see `ray_vs_erlang` in the report).

# M5: Erlang/OTP

1. **call or cast?**
   - Everything is asynchronous: `gen_server:cast` for step commands and plain `!` for peer messages, which arrive as `handle_info`.
   - With `call`, a worker sending to a peer that is itself blocked sending to it would deadlock, and every batch would cost a round trip.
   - The risk of `cast` is that nothing confirms delivery. Our per-superstep envelope counts close that gap.
   - Erlang guarantees ordering only per sender–receiver pair, so the receiver buffers messages by superstep number rather than relying on order.
2. **Barrier.** The same counting protocol as Ray (M3-Q1). Each `{step, Seq, Name, Args, Expected}` carries the number of envelopes the worker must have buffered for Seq before it computes.
3. **Worker crash.** Workers are `temporary` children of a `simple_one_for_one` supervisor, so they are not restarted, and the coordinator monitors them and aborts the run. A restarted worker would come back with empty labels and an empty mailbox mid-round. Without checkpoints at barriers (Pregel's approach) there is nothing consistent to restart from, so restarting would only hide the failure. The supervisor still gives us clean shutdown and the ability to start workers on remote nodes (`supervisor:start_child({dga_worker_sup, Node}, ...)`).
4. **Data structures.**
   - `atomics` (mutable O(1) int64 arrays) hold labels and component ids, indexed by local id.
   - A map holds gid → local id.
   - Maps hold the Borůvka component records and the "seen" set.
   - Packed binaries hold edges, at 8 bytes per CC edge and 20 bytes per MSF edge (≈ 10× smaller than tuples in a list), walked with binary pattern matching.
   - We chose `atomics` over ETS because they are faster and need no locking: only the owning process writes to them.
   - **Partitioning** is done in Erlang (`dga_partition`, bit-identical to Python's), so the Erlang run is self-contained and its `partition_s` measures Erlang.

# M6: Instrumentation

1. **Does instrumentation change timings?** `native_bytes` (pickling or `external_size`) is computed *after* the compute timer stops, so it is outside `compute_s`, but it is inside the superstep's `wall_s`. `dga run ... --no-native-bytes` switches it off in Python for an A/B check. Erlang's `external_size` on a binary is O(1).
2. **Is compute time measured the same way?** Yes. In both runtimes `compute_s` starts after the inbox is complete and after the injected delay, and stops after the outgoing messages have been handed to the runtime. `wait_s` is measured from receiving the step command to inbox completion.
3. **Where does the straggler's delay show up?** It is not in its own `compute_s`. It appears in every superstep's `wall_s`, and in the healthy workers as **idle** time (wall − compute − wait): they finish early and sit at the barrier. `wait_s` stays small because by the time the coordinator issues the next step, all messages have usually arrived. We found this when our first straggler test (which expected the delay in `wait_s`) failed.

The schema validator is `dga validate` (`metrics.validate`). It is applied to every record the harness writes and in the tests.

# M7: Benchmarks

1. **Repeats.** We do 1 warm-up run (discarded) plus 3 measured runs per configuration, and report the **median** with the min–max range as error bars. The median is robust to the occasional GC or OS hiccup on a laptop. Raise `repeats` in the TOML for RCE.
2. **Recorded with every result:**
   - git commit
   - runtime and versions (Ray version or OTP/ERTS version)
   - Python version
   - host, CPU count, timestamp
   - the full experiment config, copied to `results/<exp>/config.toml`
   - graph id, family, seed and parameters as `tags`
   - whether the run passed the oracle (`tags.check`)
3. **Largest graph per worker.** On the laptop (15 GB RAM), 10⁶–2·10⁶ edges run comfortably. The Erlang run on a 2·10⁶-edge R-MAT peaked at about 1.9 GB RSS for the whole VM, and Ray is lower. The 10⁷-edge configs need a bigger machine. Measured on the 144-thread machine (2026-12-01), the whole Erlang VM peaks at **7.2 GB RSS (CC) and 7.8 GB (MSF)** on ER-10⁷ with k = 8, below the 10 GB we had extrapolated. `DGA_MAX_M` skips the larger graphs when running locally.
