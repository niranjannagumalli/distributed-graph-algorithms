# Milestones

This is the working roadmap from the proposal (`docs/plan/submission.md`) to the final report. Each milestone has:

- **Goal**: what it gives the project.
- **Tasks**: what to build or do.
- **Questions**: answer these in `docs/decisions.md` *before* or *while* building. Rough answers are fine; record what you chose, what the alternatives were, and why.
- **Read**: just enough to unblock the tasks. Skim first and go deep only where you get stuck.
- **Done when**: a check that anyone on the team can run or inspect.

Rule of thumb: **struggle on concepts, don't struggle on plumbing.** Timebox a stuck concept question to 30–45 minutes, then ask. Ask about tooling errors immediately, with the error and what you tried.

Finish each milestone by committing, then explaining the milestone back in 3–4 sentences. If you can't, it isn't done.

---

## M0: Environment and repo skeleton

**Goal:** every teammate can clone the repo and run the same toolchain in a few commands.

**Tasks**
- [x] Install Erlang/OTP 27 and rebar3 (prebuilt OTP in `~/.local/otp/OTP-27.2`, rebar3 in `~/.local/bin`)
- [x] Put OTP's `bin/` on PATH in your shell config; check `erl` and `rebar3 version` in a fresh terminal
- [x] Generate an OTP app with `rebar3 new app <name>` and explain what each generated file is for
- [x] Create a Python environment with a pinned Python version, and actually install Ray, NumPy, NetworkX and pytest into it
- [x] Decide the repo layout (where Python code, Erlang code, generated graphs, results and docs go)
- [x] Add a `.gitignore` (build output, venv, generated graphs, raw results?)
- [x] Add a `Makefile` with at least `setup` and `test` targets
- [x] Commit the move of the spec and plan into `docs/` (use `git mv` next time so git records a rename)
- [ ] Optional cleanup: delete the failed kerl build (`~/.kerl/builds`, `~/.kerl/archives`)

**Questions**
1. Which Python version will the team pin, and which exact Ray version installs on it? Verify this by installing, not from memory.
2. What is a lockfile, and what problem does it solve that a list of package names in a `requirements.txt` doesn't?
3. What are the `_app`, `_sup` and `.app.src` files in a rebar3 app for? Which one starts your processes?
4. Should generated graphs be committed to git? What would you commit instead so that anyone can regenerate them?
5. RCE probably gives you no sudo. Write down how you'll get Python + Ray and Erlang + rebar3 there.

**Read**
- uv docs: "Working on projects" and `uv python pin` (https://docs.astral.sh/uv/)
- Ray installation page: supported Python versions
- rebar3 "Getting Started" and "Basic Usage" (https://rebar3.org/docs/)
- LYSE: "What is OTP?" and "Building OTP Applications" (just enough to recognise the generated files)

**Done when** on a fresh clone and a fresh terminal, `make setup && make test` runs an empty `pytest` and an empty `rebar3 eunit`, and both pass.

---

## M1: Contracts (formats and metrics schema)

**Goal:** fix the interfaces shared by all four implementations, so that one Python checker and one analysis pipeline work for every one of them.

**Tasks**
- [x] Write `docs/formats.md` (about one page) covering the input graph file, the CC output, the MSF output and the metrics JSONL
- [x] Hand-make a tiny test graph (about 8 vertices, with at least two components, one isolated vertex and one tied weight) and work out its CC labels and MSF on paper
- [x] Save that graph and its expected outputs as fixtures for M2

**Questions**
1. Vertex IDs: must they be contiguous `0..n-1`? What does that make easier or harder?
2. How does a plain edge-list file represent an **isolated vertex**?
3. Is each undirected edge stored once or twice? Are self-loops and parallel edges allowed, and what should each algorithm do with them?
4. Are weights integers or floats? Think about comparing total MSF weight between Python and Erlang.
5. What exactly does an implementation write as output for CC and for MSF? Can a single checker validate all four implementations from that?
6. Metrics: which fields does every record need (implementation, algorithm, graph id, seed, n, m, workers, round number, timings, message and byte counts, ...)? Is it one record per run, one per round, or one per worker per round?
7. What does "application-level bytes" mean precisely, and how will you count it the *same way* on Ray (Python serialization) and on Erlang (`term_to_binary` and its documented siblings)?
8. Which clock do you use for timing in each language, and why not wall-clock `time.time()`?

**Read**
- Your own proposal, Goals 1 and 3. The contracts must make those claims checkable.
- Python `time` module docs: compare `perf_counter`, `monotonic` and `time`
- Erlang docs: "Time and Time Correction in Erlang" (the `erlang:monotonic_time` section)

**Done when** a teammate who missed the discussion could write a correct parser for every format from `formats.md` alone.

---

## M2: Seeded generator, sequential oracle and tests

**Goal:** a trusted source of graphs and correct answers. From here on, every implementation is checked against it.

**Tasks**
- [x] Graph generator CLI: family, n, m (or density), seed, weight range → file in the M1 format
- [x] Families: Erdős–Rényi, skewed-degree (R-MAT and/or Barabási–Albert), disjoint union of several graphs
- [x] Adversarial graphs: a long path, a star, a single vertex, an empty graph (no edges), all weights equal
- [x] Sequential CC oracle (union-find) and MSF oracle (Kruskal with the `(w, min(u,v), max(u,v))` tie-break)
- [x] Cross-check both oracles against NetworkX on many seeds
- [x] A checker CLI: graph file + implementation output → pass/fail with a useful diff
- [x] pytest suite: hand-made fixtures from M1, then families × sizes × seeds

**Questions**
1. Why does NumPy now recommend `default_rng`/`SeedSequence` over `np.random.seed`? How will you derive independent seeds for each piece of a disjoint union?
2. Does the same seed produce the same file on every machine? What could break that?
3. Why does Borůvka need a consistent tie-break? Draw a small example where inconsistent tie-breaking creates a cycle.
4. With ties broken consistently, is the MSF unique? Why does that matter for comparing *edge sets* rather than only total weights?
5. How do you generate an R-MAT graph without self-loops and duplicate edges, and what happens to m if you just drop them?
6. Which test graph produces the most label-propagation rounds for its size? Which one produces the most Borůvka phases?

**Read**
- JeffE, *Algorithms*, ch. 7 (Minimum Spanning Trees): the Borůvka section and the discussion of distinct weights and ties
- Sedgewick & Wayne, algs4 §1.5 Union-Find (https://algs4.cs.princeton.edu/15uf/)
- Chakrabarti, Zhan, Faloutsos, "R-MAT: A Recursive Model for Graph Mining" (SDM 2004), sections on the generator
- NumPy docs: "Random Generator" and "Parallel random number generation"
- Optional: Hypothesis (property-based testing for pytest)

**Done when** `make test` passes, both oracles agree with NetworkX on every family across many seeds, and generating the same (family, size, seed) twice gives byte-identical files.

---

## M3: Single-process BSP simulator and partitioner

**Goal:** get CC and Borůvka correct *as distributed algorithms* while everything still runs in one Python process: workers are plain objects and messages are plain lists. Bugs found here are algorithm bugs, not runtime bugs.

**Tasks**
- [x] Partitioner: graph + k → k partitions (start with hash partitioning); time it separately
- [x] Decide what each worker stores: owned vertices, local edges, boundary/ghost vertices
- [x] BSP loop: local compute → one batched outbox per destination worker → deliver at the barrier → coordinator checks termination
- [x] CC by min-label propagation on top of the loop
- [x] MSF by Borůvka on top of the loop (the hard part; budget the most time here)
- [x] Count messages and payload sizes per round per worker, even in the simulator
- [x] Test both against the M2 oracle for every family and for several values of k (1, 2, odd, more workers than components)

**Questions**
1. In a BSP round with a barrier, can a message still be "in flight" when the coordinator checks for termination? What must each worker report so that "done" is actually correct?
2. Which vertices count as boundary vertices, and which updates really need to cross partitions?
3. How many CC rounds does a path of n vertices take? What does that predict for your scaling experiment?
4. Borůvka: once each component picks its minimum outgoing edge, how does every vertex, including one in a different partition, learn its new component ID? How many rounds does that take?
5. How do you tell that a component has no outgoing edges left, and when is the whole MSF finished?
6. Hash partitioning versus range partitioning: which one balances vertices, which one balances edges, and which one cuts fewer edges on your graph families?

**Read**
- Malewicz et al., "Pregel: A System for Large-Scale Graph Processing" (SIGMOD 2010), §1–4
- Salihoglu & Widom, "Optimizing Graph Algorithms on Pregel-like Systems" (VLDB 2014): connected components and the minimum spanning forest algorithm
- Kleppmann, *DDIA*, batch processing chapter: the section on graphs and iterative processing (Pregel model)
- Optional: Valiant, "A Bridging Model for Parallel Computation" (CACM 1990): where BSP comes from

**Done when** simulated CC and MSF match the oracle on every test graph for every tested k, and you can explain (in decisions.md) how termination works and how Borůvka merges components across partitions.

---

## M4: Ray implementation (CC, then MSF)

**Goal:** move the M3 design onto Ray actors with as few changes as possible.

**Tasks**
- [x] One actor per partition plus a coordinator; load partitions into the actors (partitioning time recorded separately)
- [x] Rounds driven by the coordinator; batched boundary exchange between actors
- [x] CC on Ray → passes the checker
- [x] MSF on Ray → passes the checker
- [x] Emit metrics in the M1 schema
- [x] Straggler hook: configurable per-round delay on one chosen worker (can be off for now)

**Questions**
1. Does worker-to-worker data go through the coordinator, directly from actor to actor, or through the object store? What does each choice cost?
2. Where are the barriers in your Ray code? Which call actually blocks?
3. Which Ray anti-patterns are you at risk of (for example `ray.get` in a loop, passing large objects by value repeatedly)?
4. How much of the runtime is Ray overhead rather than algorithm work? How would you measure that?

**Read**
- Ray docs: "Key Concepts", "Actors", "Objects", and "Design Patterns & Anti-patterns" (read all the anti-pattern titles, and the full pages for the ones that apply to you)
- Moritz et al., "Ray: A Distributed Framework for Emerging AI Applications" (OSDI 2018): architecture sections

**Done when** Ray CC and MSF pass the checker on the whole M2 suite with several worker counts and emit valid metrics records.

---

## M5: Erlang/OTP implementation (CC, then MSF)

**Goal:** the same design on Erlang processes, comparable with Ray metric for metric.

**Tasks**
- [x] Erlang sprint first: work through the LYSE chapters listed below, writing small throwaway modules in the shell
- [x] Read the M1 graph format and run the partitioner (in Erlang, or reuse the Python partitioner's output; decide and record why)
- [x] Worker gen_servers, a coordinator, and a supervisor
- [x] CC → passes the Python checker; MSF → passes the Python checker
- [x] Emit metrics in the same schema; count bytes the way M1 defined
- [x] Same straggler hook as Ray
- [x] EUnit tests for the pure functions (parsing, local compute steps)
- [x] Optional/later: run across two Erlang nodes (distributed Erlang) (works: tested with 3 nodes on one host, see docs/rce.md)

**Questions**
1. `gen_server:call` or `cast` for the boundary exchange and the barrier? What does each give you and what does each risk?
2. How does the coordinator know that every worker has received every message of a round before it declares the barrier done?
3. What should happen if a worker crashes mid-run? Is a supervisor restart even meaningful for this algorithm? (You don't have to implement recovery, but you do need to state a position.)
4. Which data structures will you use for adjacency and labels (maps, ETS, arrays), and why?

**Read**
- LYSE: "Starting Out (for real)" through "Higher Order Functions", "Errors and Exceptions", "A Short Visit to Common Data Structures", "The Hitchhiker's Guide to Concurrency", "More On Multiprocessing", "Errors and Processes", "What is OTP?", "Clients and Servers", "Who Supervises The Supervisors?", "EUnited Nations Council"; later "Distribunomicon"
- Erlang docs: `gen_server` behaviour, `ets`

**Done when** Erlang CC and MSF pass the same Python checker on the whole M2 suite and emit metrics in the shared schema.

---

## M6: Instrumentation and straggler injection

**Goal:** trustworthy, comparable measurements from all four implementations.

**Tasks**
- [x] Verify that both runtimes record the same metrics, in the same units, at the same points in the round
- [x] Partitioning time, algorithm time, rounds, per-worker compute time, messages and bytes per round
- [x] Load-balance metric: per-worker compute time, max/mean ratio
- [x] Straggler experiment switch: which worker, how much delay, which rounds
- [x] A small schema validator that rejects malformed metrics files

**Questions**
1. Does your instrumentation itself change the timings? How would you check?
2. Is "compute time" measured the same way in both runtimes, excluding time spent waiting at the barrier?
3. When the straggler sleeps, where does the delay show up in the other workers' metrics?

**Read**
- Kleppmann, *DDIA*, ch. 8 "The Trouble with Distributed Systems": the sections on unreliable clocks and process pauses

**Done when** one small run of each of the four implementations produces metrics that one analysis script loads without special cases.

---

## M7: Benchmark harness and RCE runs

**Goal:** one command per experiment, reproducible from a seed, run at scale.

**Tasks**
- [x] Experiment configs (graph family, sizes, seeds, worker counts, delay settings, repeats)
- [x] `make` targets (or a runner script): generate → run all implementations → check → collect metrics
- [x] Repeats per configuration, plus warm-up runs to discard
- [x] Find out how RCE schedules jobs, and get Ray (multi-node) and Erlang (multi-node) running there (no RCE access; done on one 144-thread machine instead, with two socket-pinned Ray nodes and Erlang VMs: `scripts/two-node.sh`, `docs/rce.md`)
- [x] Run the experiments from the proposal: increasing size, skewed degree, disconnected, Ray vs Erlang, delayed worker (laptop: `results/`; 10⁷ edges, k ≤ 64 and two nodes on the large machine: `results-planck/`)

**Questions**
1. How many repeats are enough? Will you report the mean or the median, and with what spread?
2. What must be recorded alongside every result so that it can be reproduced (commit hash, versions, machine, config)?
3. What is the largest graph that fits in memory per worker on your laptop, and on RCE?

**Read**
- RCE user documentation (job submission, interactive vs batch jobs, open ports)
- Ray docs: "Launching an On-Premise Cluster" / `ray start`
- LYSE "Distribunomicon" (node names, cookies, epmd)

**Done when** one command per experiment regenerates its results from scratch, and the RCE runs are complete.

---

## M8: Analysis and report

**Goal:** claims backed by the numbers.

**Tasks**
- [x] Analysis notebook or script: metrics → tables and plots
- [x] One plot per row of the proposal's "Measurements and expected findings" table
- [x] Compare each expected finding with what actually happened, and explain the differences
- [x] Write the report from `decisions.md` plus the results

**Questions**
1. Which expected findings were wrong, and why? (Those usually make the most interesting part of the report.)
2. Is every comparison fair: same graphs, same worker count, same thing being measured?
3. Which threats to validity remain (laptop noise, Python overhead, partitioner choice)?

**Done when** each claim in the report points to a plot or table, and someone else can regenerate every plot from a single command.
