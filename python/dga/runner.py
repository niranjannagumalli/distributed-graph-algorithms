"""Run one algorithm on one graph with the simulator or Ray, then write the output and metrics."""

from __future__ import annotations

import time

import numpy as np

from . import metrics as M
from .graphio import read_graph, write_cc, write_msf, sort_msf
from .partition import partition, resolve


def assemble(algo: str, n: int, results: list):
    if algo == "cc":
        labels = np.arange(n, dtype=np.int64)
        for gids, labs in results:
            labels[gids] = labs
        return labels
    a = np.concatenate([r[0] for r in results]) if results else np.zeros(0, np.int64)
    b = np.concatenate([r[1] for r in results]) if results else np.zeros(0, np.int64)
    w = np.concatenate([r[2] for r in results]) if results else np.zeros(0, np.int64)
    return sort_msf(a, b, w)


def result_summary(algo: str, output) -> dict:
    if algo == "cc":
        return {"components": int(np.unique(output).size)}
    return {"msf_edges": int(output[0].size), "msf_weight": int(output[2].sum())}


def run(impl: str, graph_path: str, algo: str, workers: int, partitioner: str = "hash",
        straggler: dict | None = None, out: str | None = None, metrics_path: str | None = None,
        native_bytes: bool = True, tags: dict | None = None, vertex_cost: int = 0):
    t_all = time.perf_counter()
    t0 = time.perf_counter()
    g = read_graph(graph_path, validate=False)
    load_s = time.perf_counter() - t0
    t0 = time.perf_counter()
    scheme = resolve(g, workers, partitioner, vertex_cost)        # `edge` needs the degrees: timed here
    parts = partition(g, workers, scheme)
    partition_s = time.perf_counter() - t0
    if impl == "sim":
        from . import sim as backend
    elif impl == "ray":
        from . import ray_impl as backend
    else:
        raise ValueError(impl)
    r = backend.execute(g.n, parts, algo, workers, scheme, straggler=straggler,
                        native=native_bytes)
    output = assemble(algo, g.n, r["results"])
    total_s = time.perf_counter() - t_all
    rec = M.build_record(
        impl=impl, algo=algo, graph=graph_path, n=g.n, m=g.m, workers=workers,
        partitioner=partitioner, straggler=straggler,
        timings={"load_s": load_s, "partition_s": partition_s, "setup_s": r["setup_s"],
                 "algo_s": r["algo_s"], "total_s": total_s},
        counts=r["counts"], worker_info=r["worker_info"], steps=r["steps"],
        result=result_summary(algo, output),
        env=M.env_info(impl, r["runtime_version"]))
    if partitioner == "edge":
        rec["vertex_cost"] = vertex_cost
    if tags:
        rec["tags"] = tags
    if out:
        if algo == "cc":
            write_cc(out, output)
        else:
            write_msf(out, *output)
    if metrics_path:
        M.append_jsonl(metrics_path, rec)
    return rec, output
