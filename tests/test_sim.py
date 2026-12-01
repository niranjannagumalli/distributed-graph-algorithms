"""The BSP algorithms in a single process, against the oracle, for many worker counts."""
import math

import networkx as nx
import numpy as np
import pytest

from dga import oracle
from dga.check import check
from dga.graphio import read_graph
from dga.runner import run

from conftest import SUITE

NAMES = [s[0] for s in SUITE] + ["tiny"]


def expected_cc_rounds(g):
    """Jacobi min-label propagation: label(v) after r rounds = min id within distance r.
    So rounds = max over vertices of dist(v, smallest vertex of its component) + 1."""
    G = nx.Graph(); G.add_nodes_from(range(g.n))
    G.add_edges_from(zip(g.u.tolist(), g.v.tolist()))
    worst = 0
    for comp in nx.connected_components(G):
        d = nx.single_source_shortest_path_length(G, min(comp))
        worst = max(worst, max(d.values()))
    return worst + 1


@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("k", [1, 2, 3, 7])
@pytest.mark.parametrize("scheme", ["hash", "block", "edge"])
def test_cc(suite_graphs, name, k, scheme):
    p = suite_graphs[name]
    rec, out = run("sim", str(p), "cc", k, scheme)
    assert check(p, "cc", out).ok
    assert rec["supersteps"] == expected_cc_rounds(read_graph(p))


@pytest.mark.parametrize("name", NAMES)
@pytest.mark.parametrize("k", [1, 2, 3, 7])
@pytest.mark.parametrize("scheme", ["hash", "block", "edge"])
def test_msf(suite_graphs, name, k, scheme):
    p = suite_graphs[name]
    rec, out = run("sim", str(p), "msf", k, scheme)
    res = check(p, "msf", out)
    assert res.ok, res.message
    n = rec["n"]
    assert rec["phases"] <= max(1, math.floor(math.log2(max(n, 1)))) + (n <= 1)


def test_more_workers_than_vertices(suite_graphs):
    p = suite_graphs["tiny"]
    for algo in ("cc", "msf"):
        _, out = run("sim", str(p), algo, 16)
        assert check(p, algo, out).ok


def test_random_seeds_many_ties(tmp_path):
    from dga.generate import generate
    from dga.graphio import write_graph
    for seed in range(25):
        g = generate("union", 0, 0, seed=seed, wmax=3, permute=True,
                     parts=f"er:{40 + seed}:{90 + 3 * seed},rmat:32:60,path:{5 + seed},empty:2")
        p = tmp_path / f"g{seed}.txt"
        write_graph(p, g)
        k = 1 + seed % 6
        u, v, w = oracle.msf(g)
        _, out = run("sim", str(p), "msf", k, ("hash", "block", "edge")[seed % 3])
        assert np.array_equal(out[0], u) and np.array_equal(out[1], v)
        _, lab = run("sim", str(p), "cc", k)
        assert np.array_equal(lab, oracle.cc(g))


def test_straggler_and_metrics(suite_graphs):
    from dga.metrics import derive, validate
    rec, _ = run("sim", str(suite_graphs["er"]), "cc", 3, straggler={"worker": 1, "delay_ms": 2.0})
    validate(rec)
    row = derive(rec)
    assert row["delay_ms"] == 2.0 and row["straggler_worker"] == 1
    assert rec["timings"]["algo_s"] >= rec["supersteps"] * 0.002
    # every cross-worker message is counted once and bytes = 8 * 2 ints per LABEL item
    assert row["bytes"] % 16 == 0
