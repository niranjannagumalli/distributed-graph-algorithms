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
