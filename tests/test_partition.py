import numpy as np
import pytest

from dga.generate import generate
from dga.partition import owned_vertices, owner, partition

# The same vectors are asserted in erlang/test/dga_partition_tests.erl
V = [0, 1, 2, 3, 7, 100, 12345, 999999, 2**31 - 1]


def test_hash_vectors_shared_with_erlang():
    assert [owner(x, 4, "hash", 10**6) for x in V] == [0, 2, 0, 1, 3, 3, 2, 2, 3]
    assert [owner(x, 7, "hash", 10**6) for x in V] == [0, 3, 0, 0, 3, 3, 6, 1, 3]
    assert [owner(x, 3, "block", 10) for x in range(10)] == [0, 0, 0, 0, 1, 1, 1, 1, 2, 2]


def test_vector_owner_matches_scalar():
    arr = np.arange(5000)
    for scheme in ("hash", "block"):
        vec = owner(arr, 6, scheme, 5000)
        assert vec.tolist() == [owner(int(x), 6, scheme, 5000) for x in arr]


@pytest.mark.parametrize("scheme", ["hash", "block"])
@pytest.mark.parametrize("k", [1, 2, 5, 16])
def test_partition_covers_every_edge(scheme, k):
    g = generate("er", 700, 2000, seed=k)
    parts = partition(g, k, scheme)
    assert sum(p.src.size for p in parts) == 2 * g.m
    owned = np.concatenate([owned_vertices(i, k, scheme, g.n) for i in range(k)])
    assert np.array_equal(np.sort(owned), np.arange(g.n))
    for p in parts:
        assert np.all(owner(p.src, k, scheme, g.n) == p.wid)


def test_hash_balances_vertices():
    counts = [owned_vertices(i, 8, "hash", 100000).size for i in range(8)]
    assert max(counts) / (sum(counts) / 8) < 1.02


# ---------------------------------------------------------------- edge-balanced ranges
# The same vectors are asserted in erlang/test/dga_partition_tests.erl (edge_starts_test).

def _graph(n, edges):
    from dga.graphio import Graph
    a = np.array(edges, dtype=np.int64).reshape(-1, 2)
    return Graph(n, a[:, 0].copy(), a[:, 1].copy(), np.ones(len(a), dtype=np.int64))


# hub 0 joined to 1..6, then the path 6-7-8-9; 10 and 11 isolated. 18 directed edges.
HUB = (12, [(0, i) for i in range(1, 7)] + [(6, 7), (7, 8), (8, 9)])
HUB_STARTS = {1: (0, 12), 2: (0, 4, 12), 3: (0, 1, 6, 12), 4: (0, 1, 4, 7, 12),
              8: (0, 1, 2, 3, 4, 6, 7, 8, 12),
              15: (0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)}


def test_edge_starts_vectors_shared_with_erlang():
    from dga.partition import edge_starts
    g = _graph(*HUB)
    for k, want in HUB_STARTS.items():
        assert edge_starts(g, k) == want
    # vertex cost c: each vertex weighs deg + c; a large c gives block's cuts
    assert [edge_starts(g, k, 1) for k in (2, 3, 4)] == [(0, 5, 12), (0, 2, 7, 12), (0, 1, 5, 8, 12)]
    assert [edge_starts(g, k, 3) for k in (2, 3, 4)] == [(0, 5, 12), (0, 3, 7, 12), (0, 2, 5, 8, 12)]
    assert [edge_starts(g, k, 100) for k in (2, 3, 4)] == [(0, 6, 12), (0, 4, 8, 12), (0, 3, 6, 9, 12)]
    assert edge_starts(_graph(5, []), 3) == (0, 1, 2, 5)
    assert edge_starts(_graph(5, []), 7) == (0, 0, 0, 1, 2, 3, 4, 5)


def test_edge_owner_on_empty_ranges():
    from dga.partition import Ranges
    r = Ranges(HUB_STARTS[15])
    assert owner(np.arange(12), 15, r, 12).tolist() == list(range(3, 15))
    assert owner(0, 15, r, 12) == 3
    assert [owned_vertices(i, 15, r, 12).size for i in range(15)] == [0, 0, 0] + [1] * 12


@pytest.mark.parametrize("k", [1, 2, 5, 16])
def test_edge_partition_covers_every_edge(k):
    from dga.partition import resolve
    g = generate("rmat", 1024, 4000, seed=k)
    r = resolve(g, k, "edge")
    parts = partition(g, k, r)
    assert sum(p.src.size for p in parts) == 2 * g.m
    owned = np.concatenate([owned_vertices(i, k, r, g.n) for i in range(k)])
    assert np.array_equal(owned, np.arange(g.n))
    for p in parts:
        assert np.all(owner(p.src, k, r, g.n) == p.wid)
    assert all(owned_vertices(i, k, r, g.n).size > 0 for i in range(k))


@pytest.mark.parametrize("fam", ["rmat", "ba"])
def test_edge_balances_edges_on_skewed_graphs(fam):
    """Regression for the skew experiment: block piles the hubs (small ids) on worker 0,
    edge-balanced ranges and hash both keep local edges within ~10% of the mean."""
    g = generate(fam, 16384, 100000, seed=1)

    def ratio(scheme):
        e = np.array([p.src.size for p in partition(g, 8, scheme)])
        return e.max() / e.mean()

    assert ratio("block") > 2.0
    assert ratio("edge") < 1.05
    assert ratio("hash") < 1.1
