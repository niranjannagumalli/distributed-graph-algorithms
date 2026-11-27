import networkx as nx
import numpy as np
import pytest

from dga import oracle
from dga.check import compare_cc, compare_msf
from dga.generate import generate
from dga.graphio import read_cc, read_graph, read_msf

from conftest import FIXTURES


def to_nx(g):
    G = nx.Graph()
    G.add_nodes_from(range(g.n))
    G.add_weighted_edges_from(zip(g.u.tolist(), g.v.tolist(), g.w.tolist()))
    return G


def test_tiny_fixture_matches_hand_computed_answer():
    g = read_graph(FIXTURES / "tiny.txt")
    assert compare_cc(read_cc(FIXTURES / "tiny.cc.expected"), oracle.cc(g)).ok
    assert compare_msf(read_msf(FIXTURES / "tiny.msf.expected"), oracle.msf(g)).ok
    assert int(oracle.msf(g)[2].sum()) == 16


CASES = [(f, s) for f in ("er", "rmat", "ba", "grid", "star", "path") for s in range(8)]


@pytest.mark.parametrize("fam,seed", CASES)
def test_oracles_agree_with_networkx(fam, seed):
    n = 120 + 10 * seed
    g = generate(fam, n, 2 * n if seed % 2 else n // 2, seed=seed, wmax=8)
    G = to_nx(g)
    labels = oracle.cc(g)
    comps = {frozenset(c) for c in nx.connected_components(G)}
    ours = {}
    for v, l in enumerate(labels.tolist()):
        ours.setdefault(l, set()).add(v)
    assert comps == {frozenset(s) for s in ours.values()}
    assert all(l == min(s) for l, s in ours.items())          # canonical = smallest id
    u, v, w = oracle.msf(g)
    nx_w = sum(d["weight"] for _, _, d in nx.minimum_spanning_edges(G, data=True))
    assert int(w.sum()) == nx_w
    assert u.size == g.n - len(comps)                          # a spanning forest
    F = nx.Graph(); F.add_nodes_from(range(g.n)); F.add_edges_from(zip(u.tolist(), v.tolist()))
    assert nx.is_forest(F)


def test_msf_edge_set_matches_networkx_when_weights_distinct():
    g = generate("er", 300, 1200, seed=5, wmax=10**9)
    assert np.unique(g.w).size == g.m
    u, v, _ = oracle.msf(g)
    nx_edges = {tuple(sorted(e[:2])) for e in nx.minimum_spanning_edges(to_nx(g), data=False)}
    assert set(zip(u.tolist(), v.tolist())) == nx_edges


def test_checker_reports_wrong_answers():
    g = read_graph(FIXTURES / "tiny.txt")
    lab = oracle.cc(g).copy(); lab[7] = 7
    assert not compare_cc(oracle.cc(g), lab).ok
    u, v, w = oracle.msf(g)
    assert not compare_msf((u, v, w), (u[:-1], v[:-1], w[:-1])).ok
    bad = (np.append(u[:-1], 1), np.append(v[:-1], 3), np.append(w[:-1], 6))
    assert not compare_msf((u, v, w), bad).ok
