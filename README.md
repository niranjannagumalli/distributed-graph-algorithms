# Distributed Connected Components and Minimum Spanning Forest on Ray and Erlang/OTP

This project implements connected components (min-label propagation) and the minimum spanning forest (Borůvka) as Bulk-Synchronous-Parallel programs, on **Ray** and on **Erlang/OTP**. A single-process **simulator** shares the same worker code as the Ray version. All implementations:

- read the same graph files
- use the same partitioners (hash, block, edge-balanced ranges)
- exchange the same batched messages
- use the same counting-based barrier and termination detection
- write the same metrics schema

Every output is checked against a sequential oracle (union-find / Kruskal).

| Doc | Contents |
| --- | --- |
| [docs/specifications.md](docs/specifications.md), [docs/plan/submission.md](docs/plan/submission.md) | the assignment and our proposal |
| [docs/formats.md](docs/formats.md) | graph, output and metrics formats; message types; partitioner |
| [docs/decisions.md](docs/decisions.md) | design decisions, milestone by milestone |
| [docs/rce.md](docs/rce.md) | runs at scale: the large-machine setup we used, two-node emulation, real multi-node clusters |
| [docs/report/report.pdf](docs/report/report.pdf) | final report with the results |
| [viz/](viz/README.md) | interactive lecture slides for both algorithms |
| [viz/results/](viz/README.md#results-deck) | interactive slides of the benchmark results |

## Quick start

Requirements: [uv](https://docs.astral.sh/uv/), Erlang/OTP ≥ 27 with `rebar3` on PATH. The Makefile adds `~/.local/otp/OTP-27.2/bin` if it exists.

```bash
make setup                      # uv sync (Python 3.14, Ray 2.60, ...) + rebar3 compile
make test                       # EUnit + pytest (oracle, simulator, Ray, Erlang, cross-runtime equality)

uv run dga gen rmat -n 65536 -m 500000 --seed 1 -o data/rmat.txt
uv run dga run ray    msf data/rmat.txt -k 8 -o out.msf --metrics m.jsonl --check
erlang/bin/dga-erl    msf data/rmat.txt -k 8 -o out.msf --metrics m.jsonl
uv run dga check msf data/rmat.txt out.msf
uv run dga run sim    cc  data/rmat.txt -k 8 --straggler 0 --delay-ms 20 --check
uv run dga validate m.jsonl
```

Experiments: `make bench-size` (also `skew`, `disconnected`, `straggler`, `workers`) or `make bench` for all of them. Then `make analyze` writes the figures and tables to `results/analysis/`, and `make report` builds the PDF. On a laptop, `DGA_MAX_M=1000000` skips the 10⁷-edge graphs.

At scale (10⁷ edges, k up to 64, two socket-pinned nodes): `scripts/bench-all.sh` runs every experiment, including `scale` and `nodes`, into `results-planck/`; see [docs/rce.md](docs/rce.md).

## Layout

```
python/dga/          generate.py  graphio.py  oracle.py  check.py  partition.py
                     worker.py    (per-partition CC/Borůvka steps, shared by sim + Ray)
                     bsp.py       (barrier accounting, CC/MSF superstep drivers)
                     sim.py  ray_impl.py  runner.py  metrics.py  bench.py  analyze.py  cli.py
erlang/src/          dga_graph  dga_partition  dga_worker (gen_server)  dga_coord
                     dga_app  dga_sup  dga_worker_sup  dga_cli
erlang/bin/          dga-erl (run), dga-erl-node (start a worker node)
tests/               pytest suites + fixtures;   erlang/test/  EUnit
experiments/*.toml   experiment configs (graphs are regenerated from seeds into data/)
scripts/             bench-all.sh (every experiment at scale), two-node.sh (two pinned nodes on one host)
results/<exp>/       laptop runs: metrics.jsonl + config.toml;  results/analysis/  figures + tables
results-planck/      the same, from the 144-thread machine (10⁷ edges, scale, nodes)
```
