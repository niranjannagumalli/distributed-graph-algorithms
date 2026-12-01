"""Benchmark harness: one experiment config (TOML) -> generate -> run -> check -> metrics.

    dga bench experiments/size.toml [--impls ray,erlang] [--quick] [--results results]

For every graph x algo x impl x workers x partitioner x delay, the harness does `warmup`
discarded runs and then `repeats` measured runs. Every output is checked against the
sequential oracle; the metrics record gets the experiment tags (graph id, family, seed,
repeat, check result, ...) and is appended to results/<experiment>/metrics.jsonl.

Graphs are generated once into data/<graph id>.txt from their seed (never committed).
Multi-node runs: set DGA_RAY_ADDRESS for Ray, and DGA_ERL_NODES (comma-separated node names)
plus DGA_ERL_FLAGS (e.g. "-sname coord -setcookie dga") for Erlang. See docs/rce.md.
DGA_DEPLOY (default "single") is copied into every record's tags so that runs of the same config
under different deployments (one VM vs several nodes) can be told apart in the analysis.
"""

from __future__ import annotations

import itertools
import json
import os
import subprocess
import sys
import tempfile
import time
import tomllib
from pathlib import Path

from . import metrics as M
from .check import check, reference
from .generate import generate
from .graphio import write_graph

ROOT = Path(__file__).resolve().parents[2]
DGA_ERL = ROOT / "erlang" / "bin" / "dga-erl"
DATA = Path(os.environ.get("DGA_DATA", ROOT / "data"))


def graph_file(spec: dict) -> Path:
    p = DATA / f"{spec['id']}.txt"
    if not p.exists():
        t0 = time.perf_counter()
        g = generate(spec["family"], spec.get("n", 0), spec.get("m", 0), seed=spec.get("seed", 1),
                     wmax=spec.get("wmax", 100_000), parts=spec.get("parts"),
                     permute=spec.get("permute", False))
        write_graph(p, g)
        print(f"  generated {p.name}: n={g.n} m={g.m} ({time.perf_counter() - t0:.1f}s)", flush=True)
    return p


def run_erlang(graph: Path, algo: str, k: int, scheme: str, straggler, out: Path,
               vertex_cost: int = 0) -> dict:
    with tempfile.TemporaryDirectory() as td:
        met = Path(td) / "m.jsonl"
        cmd = [str(DGA_ERL), algo, str(graph), "-k", str(k), "-p", scheme, "-o", str(out),
               "--metrics", str(met)]
        if scheme == "edge":
            cmd += ["--vertex-cost", str(vertex_cost)]
        if straggler:
            cmd += ["--straggler", str(straggler["worker"]), "--delay-ms", str(straggler["delay_ms"])]
        if os.environ.get("DGA_ERL_NODES"):
            cmd += ["--nodes", os.environ["DGA_ERL_NODES"]]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError(f"dga-erl failed ({r.returncode}): {r.stderr[-2000:]}")
        return json.loads(met.read_text().splitlines()[-1])


def run_python(impl, graph, algo, k, scheme, straggler, out, vertex_cost=0):
    from .runner import run
    rec, _ = run(impl, str(graph), algo, k, scheme, straggler, str(out), vertex_cost=vertex_cost)
    return rec


def run_one(impl, graph, algo, k, scheme, straggler, out, vertex_cost=0):
    if impl == "erlang":
        return run_erlang(graph, algo, k, scheme, straggler, out, vertex_cost)
    return run_python(impl, graph, algo, k, scheme, straggler, out, vertex_cost)


def load_config(path) -> dict:
    with open(path, "rb") as f:
        cfg = tomllib.load(f)
    cfg.setdefault("name", Path(path).stem)
    for key, default in (("algos", ["cc", "msf"]), ("impls", ["ray", "erlang"]), ("workers", [8]),
                         ("partitioners", ["hash"]), ("delays_ms", [0]), ("straggler_worker", 0),
                         ("repeats", 3), ("warmup", 1), ("vertex_costs", [0])):
        cfg.setdefault(key, default)
    return cfg


def main(args) -> int:
    cfg = load_config(args.config)
    graphs = cfg["graphs"]
    impls = args.impls.split(",") if args.impls else cfg["impls"]
    repeats, warmup = cfg["repeats"], cfg["warmup"]
    max_m = int(os.environ.get("DGA_MAX_M", "0"))
    if args.quick:
        graphs = [g for g in graphs if g.get("quick")] or graphs[:1]
        repeats, warmup = 1, 0
    if max_m:
        graphs = [g for g in graphs if g.get("m", 0) <= max_m]
    out_dir = Path(args.results) / cfg["name"]
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "config.toml").write_bytes(Path(args.config).read_bytes())
    metrics_path = out_dir / "metrics.jsonl"
    # vertex_costs only matter for the edge partitioner: other schemes run once (cost 0)
    combos = [(g, a, i, k, p, d, c) for g, a, i, k, p, d, c in itertools.product(
                  graphs, cfg["algos"], impls, cfg["workers"], cfg["partitioners"],
                  cfg["delays_ms"], cfg["vertex_costs"])
              if p == "edge" or c == cfg["vertex_costs"][0]]
    print(f"[{cfg['name']}] {len(combos)} configurations x ({warmup} warm-up + {repeats} runs)",
          flush=True)
    failures = 0
    with tempfile.TemporaryDirectory() as td:
        for i, (gspec, algo, impl, k, scheme, delay, vcost) in enumerate(combos):
            graph = graph_file(gspec)
            reference(graph, algo)                     # oracle answer cached next to the graph
            straggler = {"worker": cfg["straggler_worker"] % k, "delay_ms": float(delay)} if delay else None
            out = Path(td) / f"out.{algo}"
            for rep in range(-warmup, repeats):
                load1 = os.getloadavg()[0]             # shared machines: record how busy the host was
                rec = run_one(impl, graph, algo, k, scheme, straggler, out,
                              vcost if scheme == "edge" else 0)
                res = check(graph, algo, out)
                if not res.ok:
                    failures += 1
                    print(f"  CHECK FAILED {gspec['id']} {algo} {impl} k={k}: {res.message}", flush=True)
                if rep < 0:
                    continue
                rec["tags"] = {"experiment": cfg["name"], "graph_id": gspec["id"],
                               "family": gspec["family"], "seed": gspec.get("seed", 1),
                               "repeat": rep, "check": res.ok, "load1": round(load1, 2),
                               "deploy": os.environ.get("DGA_DEPLOY", "single"),
                               **{f"g_{k_}": v for k_, v in gspec.items()
                                  if k_ not in ("id", "family", "seed", "quick")}}
                M.validate(rec)
                M.append_jsonl(metrics_path, rec)
            t = rec["timings"]
            print(f"  [{i + 1}/{len(combos)}] {gspec['id']} {algo} {impl} k={k} {scheme}"
                  f"{f'(c={vcost})' if scheme == 'edge' else ''} delay={delay}: "
                  f"algo={t['algo_s']:.3f}s supersteps={rec['supersteps']} {'ok' if res.ok else 'FAIL'}",
                  flush=True)
    print(f"[{cfg['name']}] wrote {metrics_path}" + (f" ({failures} CHECK FAILURES)" if failures else ""))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(None))
