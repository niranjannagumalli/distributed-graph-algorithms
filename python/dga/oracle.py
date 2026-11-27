"""Sequential reference (correctness oracle).

CC:  union-find (union by size + path halving). Canonical label = smallest vertex id in the
     component.
MSF: Kruskal over edges sorted by the total order key(e) = (w, min(u,v), max(u,v)).
     With a strict total order on edges the minimum spanning forest is unique, so every
     correct implementation must produce exactly this edge set.
"""

from __future__ import annotations

import numpy as np

from .graphio import Graph


class UnionFind:
    def __init__(self, n: int):
        self.parent = list(range(n))
        self.size = [1] * n

    def find(self, x: int) -> int:
        p = self.parent
        while p[x] != x:
            p[x] = p[p[x]]
            x = p[x]
        return x

    def union(self, a: int, b: int) -> bool:
        ra, rb = self.find(a), self.find(b)
        if ra == rb:
            return False
        if self.size[ra] < self.size[rb]:
            ra, rb = rb, ra
        self.parent[rb] = ra
        self.size[ra] += self.size[rb]
        return True


def cc(g: Graph) -> np.ndarray:
    uf = UnionFind(g.n)
    for a, b in zip(g.u.tolist(), g.v.tolist()):
        uf.union(a, b)
    roots = np.fromiter((uf.find(x) for x in range(g.n)), dtype=np.int64, count=g.n)
    # canonical label: smallest vertex in each root's set
    smallest = np.full(g.n, np.iinfo(np.int64).max, dtype=np.int64)
    np.minimum.at(smallest, roots, np.arange(g.n, dtype=np.int64))
    return smallest[roots]


def msf(g: Graph):
    """Return (u, v, w) arrays of the MSF, sorted by (w, u, v)."""
    order = np.lexsort((g.v, g.u, g.w))
    uf = UnionFind(g.n)
    keep = []
    us, vs = g.u.tolist(), g.v.tolist()
    for i in order.tolist():
        if uf.union(us[i], vs[i]):
            keep.append(i)
    idx = np.array(keep, dtype=np.int64)
    return g.u[idx], g.v[idx], g.w[idx]
