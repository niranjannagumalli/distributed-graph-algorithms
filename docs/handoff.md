# Handoff: state of the project and what is left

This is for the next agent working on this repo. Read it first, then `README.md`. Last updated 2026-11-27.

## 0. Update 2026-12-01 (read this first)

The RCE work in §5.1–5.2 is **done differently**: the user gave access to one large shared machine (`cqst@planck.iiit.ac.in`, 2 × EPYC 9365, 144 threads, 377 GB) instead of RCE. Setup, pitfalls and commands are in `docs/rce.md` (§1–4). Results are in `results-planck/`, and the report has a new section 6.
- `scripts/bench-all.sh` reruns everything; `scripts/two-node.sh` emulates two nodes; `scripts/numa-probe.sh` is the NUMA check.
- Findings worth knowing before you touch the report: two pinned nodes were *faster* than one instance (memory locality); single-worker Ray runs are bimodal on this machine (NUMA); the laptop's CC straggler anomaly was CPU contention.
- On planck, never run `ray stop` or `pkill -f`: it is a shared account. Always `. ~/dga-niranjan/env.sh` first.
- The Makefile is now tested (on planck): `make test-erl`, `make test-fast`, `make bench-quick` all pass.
- Still open: a real multi-node cluster; parallel loading/partitioning (now as costly as the algorithm at 10⁷ edges).

## 1. The project in one paragraph

This is a course project (IIIT, team: Abhiram Tilak Potula, Niranjan Nagumalli). It implements **connected components** (min-label propagation) and **minimum spanning forest** (Borůvka) as BSP programs on **Ray** and on **Erlang/OTP**, and compares correctness, runtime, communication volume, load balance and straggler effect.
- The assignment is in `docs/specifications.md`.
- The team's refined proposal, which is the actual contract, is in `docs/plan/submission.md`.
- `docs/milestones.md` is the roadmap (M0–M8) with checkboxes.

## 2. Status

| Area | State |
| --- | --- |
| M0 env, M1 formats, M2 generator + oracle + tests | **Done** |
| M3 simulator, M4 Ray, M5 Erlang (CC and MSF) | **Done.** All pass the oracle |
| M6 instrumentation and straggler, M7 harness | **Done** |
| M7 laptop experiments (≤ 10⁶ edges, 492 runs) | **Done.** Results in `results/`, all runs passed the check |
| M8 analysis and report | **Done for laptop data.** `docs/report/report.pdf` (8 pages) |
| **M7 runs at 10⁷ edges** | **Done (2026-12-01)** on one 144-thread machine instead of RCE (never granted): 948 runs + 16 NUMA-probe runs in `results-planck/`, all pass the oracle. Includes `scale` (k ≤ 64) and `nodes` (two socket-pinned nodes). Real multi-node runs were not possible |
| Report update | **Done.** New Sec. 6 "Results at scale" (`sections/scale.tex`); laptop sections kept; report is 11 pages |
| Pull request | Branch `implementation` is pushed. **The PR is not opened** because `gh` is not installed. The user can open it at https://github.com/niranjannagumalli/distributed-graph-algorithms/pull/new/implementation (a PR body draft is in §7) |

Tests last run: EUnit **50 passed**; pytest **395 passed**, of which 297 are non-runtime and 98 are Ray/Erlang.

## 3. Things that will trip you up (read these!)

1. **The user's preferences.** Memory notes say the user originally wanted mentoring only. On 2026-11-27 they explicitly asked for a full implementation (code + docs + report), on a branch with one PR. Keep that mode, but point out design decisions they need to understand and own.
2. **The PATH needs OTP.** Erlang is at `~/.local/otp/OTP-27.2/bin`; run `export PATH=$HOME/.local/otp/OTP-27.2/bin:$PATH` first. `rebar3` and `uv` are in `~/.local/bin`.
3. **`make` is NOT installed** on this laptop, so the `Makefile` has never been executed here. Run its commands directly:
   - `uv sync`
   - `(cd erlang && rebar3 compile)`
   - `(cd erlang && rebar3 eunit)`
   - `uv run pytest`
   - `uv run dga bench experiments/X.toml`
   - `uv run dga analyze results/size results/skew results/disconnected results/straggler results/workers --out results/analysis`
   - `cd docs/report && latexmk -pdf report.tex`

   If `make` exists on RCE, test the Makefile there.
4. **`gh` is NOT installed**, so you cannot create PRs from the CLI.
5. **Ray's `uv run` hook.** When Ray is started from `uv run`, it builds a uv environment for every worker. That takes about 20 s, and once it hung the tests completely. It is disabled with `RAY_ENABLE_UV_RUN_RUNTIME_ENV=0`, which must be set **before `ray` is imported**. `dga/ray_impl.py` and `tests/conftest.py` do this. Do not import `ray` before `dga.ray_impl`.
6. **Leftover Ray processes.** If a test run is killed, stray Ray processes stay behind. Clean up with `.venv/bin/ray stop --force`. **Do not use `pkill -f <pattern>`**: the pattern also matches your own shell's command line and kills it (this happened twice, exit 144).
7. **Long commands.** The full pytest run takes more than 10 minutes, mostly the Ray tests. Run it in the background and redirect output to a file; don't pipe it through `tail`, or you see nothing until it finishes.
8. **`dga bench` APPENDS** to `results/<exp>/metrics.jsonl`. For RCE runs use `--results results-rce` so laptop and cluster data never mix, then analyse each directory separately.
9. **The report's numbers are written by hand** in `docs/report/sections/results.tex`; they are not generated. The figures *are* regenerated by `dga analyze`. After new runs, update every number in the prose and the "Expected vs observed" table from `results/analysis/tables/*.md`.
10. **Benchmark configs.** `DGA_MAX_M=1000000` was set for the laptop runs; it skips `er-1e7`, `skew-er-1e7` and `skew-rmat-1e7`. Set `DGA_MAX_M=0`, or leave it unset, on RCE.

## 4. Where things are

```
python/dga/   graphio generate oracle check partition worker bsp sim ray_impl runner metrics bench analyze cli
erlang/       rebar3 app: dga_graph dga_partition dga_worker(gen_server) dga_coord dga_cli dga_app dga_sup dga_worker_sup
erlang/bin/   dga-erl (run the Erlang impl), dga-erl-node (start a worker node for multi-node runs)
tests/        pytest (test_runtimes.py = Ray + Erlang + cross-runtime equality); erlang/test/ = EUnit
experiments/  size, skew, disconnected, straggler, workers (.toml)
data/         generated graphs (git-ignored; regenerated from seeds; DGA_DATA overrides the location)
results/      <exp>/metrics.jsonl + config.toml (committed); analysis/ figures + tables (committed)
docs/         formats.md (contracts), decisions.md (design Q&A per milestone), rce.md (cluster runbook),
              report/ (report.tex, preamble.tex, sections/design.tex, sections/results.tex, report.pdf)
viz/          pre-existing lecture slides (untouched)
```

**Key design facts** (the details are in `docs/formats.md` and `docs/decisions.md`):
- One `Worker` class (`python/dga/worker.py`) is shared by the simulator and Ray. `erlang/src/dga_worker.erl` is a step-by-step port of it.
- **Barrier.** Each worker reports how many envelopes it sent to each destination. The column sums become `expected[w]`, and worker `w` waits until it has received exactly that many before computing.
- **Termination.** Stop when the sum of `active` is 0 and the sum of sent envelopes is 0.
- **Borůvka phase supersteps:** propose → choose → answer → resolve(first) → (answer → resolve)* → relabel_ask → answer.
- **Invariant the tests enforce:** per-superstep (name, phase, active, messages, bytes, local_items) is identical in sim, Ray and Erlang. If you change the algorithm, change both `worker.py` and `dga_worker.erl`, or this test fails.
- The partitioner hash must stay bit-identical in `partition.py` and `dga_partition.erl`; both have shared test vectors.

## 5. What is left (in order)

### 5.1 RCE runs (blocked until the user provides access)
Follow `docs/rce.md`, and fill in its `TODO(RCE)` items as you learn them: scheduler, scratch path, open ports, exclusive-node flag.
1. Install uv, run `uv sync`; get OTP 27 (copy `~/.local/otp/OTP-27.2` or build with kerl); install rebar3. Run `rebar3 compile`, EUnit and pytest on RCE.
2. Smoke test on one node: `uv run dga bench experiments/disconnected.toml --quick --results results-rce-smoke`.
3. **Multi-node Ray:** run `ray start --head` and `ray start --address=...` on the other nodes, then `export DGA_RAY_ADDRESS=auto` before benchmarking. Add `DGA_RAY_SHIP_CODE=1` if the nodes don't share the checkout.
4. **Multi-node Erlang:** start `erlang/bin/dga-erl-node w1@host1 COOKIE` on each node (with `DGA_ERL_NAMEFLAG=-name`). Then set `DGA_ERL_FLAGS="-name coord@head -setcookie COOKIE"` and `DGA_ERL_NODES=w1@host1,w2@host2`.
5. Run all five experiments with `DGA_MAX_M=0 uv run dga bench experiments/<exp>.toml --results results-rce`. Use the same k and nodes for Ray and Erlang. Consider `workers = [8, 16, 32]` and more repeats.
6. **Memory warning for Erlang at 10⁷ edges.** On a 2·10⁶-edge graph the coordinator VM peaked at about 1.9 GB RSS; extrapolated, 10⁷ edges needs about 10 GB on the coordinator node. If that is a problem, see §6.
7. Every run is auto-checked against the oracle. Kruskal's pure-Python union-find is slow at 10⁷ edges (minutes), but it is cached per graph as `<graph>.cc.ref` / `.msf.ref`.

### 5.2 Report update
1. Run `uv run dga analyze results-rce/* --out results-rce/analysis`.
2. Decide with the user whether the RCE figures replace the laptop ones or are added as a new section. Currently `report.tex` has `\graphicspath{{../../results/analysis/figures/}}`.
3. Rewrite the numbers in `docs/report/sections/results.tex` and the "Expected vs observed" table. Revisit in particular:
   - the CC straggler result (on the laptop the delay was absorbed, plausibly because of CPU contention); check whether it holds on exclusive nodes;
   - the Ray-vs-Erlang crossover when messages actually cross the network;
   - whether worker scaling improves across real nodes.
4. Update "Experimental setup" and "Threats to validity". Remove the "RCE pending" sentences from `sections/design.tex` (Overview) and `results.tex`.
5. Update `docs/milestones.md`: tick the two remaining M7 RCE boxes. The optional "delete failed kerl build" box is the user's call.
6. Rebuild the PDF and commit `report.pdf`.

### 5.3 Wrap-up
- Commit to `implementation` and push. Ask the user to open or merge the PR (or open it yourself if `gh` is available). Never merge it yourself.
- Remind the user that the report and `decisions.md` were written by Claude and that they should read them and be able to defend the design.

## 6. Optional improvements (only if time allows or the user asks)
- **Erlang memory and speed at 10⁷ edges.**
  - `dga_partition:split` builds lists of 12-byte binaries; switch to per-worker binary accumulators.
  - `build_cc` builds a `{Sl, Q}` pair list for send lists.
  - `owned_vertices(hash)` is O(n) per worker.
  - CC message application does a map lookup per item; a sorted-gid binary search or ETS might help.
- **Parallel partitioning:** workers read the file and keep their own edges, so that `partition_s` does not dominate at scale.
- The superstep table in `sections/design.tex` produces an 8.98 pt overfull hbox in LaTeX; this is cosmetic.

## 7. PR body draft (if the PR still has to be opened)

> Implements CC (min-label propagation) and MSF (Borůvka) on Ray and Erlang/OTP, plus a simulator that shares the Ray worker code. Includes:
> - a shared format, partitioner and barrier contract (`docs/formats.md`);
> - the seeded generator, the oracle and the checker;
> - the benchmark harness and analysis;
> - 492 laptop runs, all passing the oracle;
> - `docs/decisions.md`, `docs/rce.md` and `docs/report/report.pdf`.
>
> Tests: EUnit 50 passed and pytest 395 passed. These include a check that every superstep's messages and bytes are identical across sim, Ray and Erlang.
>
> At scale (one 144-thread machine, `results-planck/`): 948 more runs at up to 10⁷ edges, worker scaling to k = 64, and two socket-pinned nodes; all pass the oracle. Not done: runs on a real multi-node cluster (no RCE access).
