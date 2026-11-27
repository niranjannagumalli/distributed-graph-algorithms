"""Checker: compare an implementation's output with the sequential oracle.

Oracle answers are cached next to the graph as <graph>.cc.ref / <graph>.msf.ref (same formats
as implementation outputs), keyed by the graph file's mtime and size.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import oracle
from .graphio import read_cc, read_graph, read_msf, write_cc, write_msf


@dataclass
class CheckResult:
    ok: bool
    message: str


def _ref_path(graph: Path, algo: str) -> Path:
    return graph.with_name(graph.name + f".{algo}.ref")


def reference(graph_path, algo: str, use_cache: bool = True):
    gp = Path(graph_path)
    ref = _ref_path(gp, algo)
    if use_cache and ref.exists() and ref.stat().st_mtime >= gp.stat().st_mtime:
        return read_cc(ref) if algo == "cc" else read_msf(ref)
    g = read_graph(gp)
    if algo == "cc":
        out = oracle.cc(g)
        if use_cache:
            write_cc(ref, out)
    else:
        out = oracle.msf(g)
        if use_cache:
            write_msf(ref, *out)
    return out


def compare_cc(expected: np.ndarray, got: np.ndarray, limit: int = 5) -> CheckResult:
    if got.size != expected.size:
        return CheckResult(False, f"CC: expected {expected.size} labels, got {got.size}")
    bad = np.flatnonzero(got != expected)
    if bad.size:
        ex = ", ".join(f"v{v}: expected {expected[v]} got {got[v]}" for v in bad[:limit].tolist())
        return CheckResult(False, f"CC: {bad.size} vertices have wrong labels ({ex} ...)")
    return CheckResult(True, f"CC ok: {np.unique(expected).size} components")


def compare_msf(expected, got, limit: int = 5) -> CheckResult:
    eu, ev, ew = expected
    gu, gv, gw = got
    es = set(zip(eu.tolist(), ev.tolist(), ew.tolist()))
    gs = set(zip(gu.tolist(), gv.tolist(), gw.tolist()))
    if len(gs) != gu.size:
        return CheckResult(False, "MSF: output contains duplicate edges")
    missing, extra = sorted(es - gs), sorted(gs - es)
    if missing or extra:
        return CheckResult(False, f"MSF: weight expected {int(ew.sum())} got {int(gw.sum())}; "
                                  f"{len(missing)} missing e.g. {missing[:limit]}, "
                                  f"{len(extra)} extra e.g. {extra[:limit]}")
    return CheckResult(True, f"MSF ok: {eu.size} edges, weight {int(ew.sum())}")


def check(graph_path, algo: str, output, use_cache: bool = True) -> CheckResult:
    """output: a path to an output file, or the in-memory output (labels / (u, v, w))."""
    if isinstance(output, (str, Path)):
        output = read_cc(output) if algo == "cc" else read_msf(output)
    exp = reference(graph_path, algo, use_cache)
    return compare_cc(exp, output) if algo == "cc" else compare_msf(exp, output)
