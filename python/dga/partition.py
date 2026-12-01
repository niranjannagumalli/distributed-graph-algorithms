"""Vertex partitioning. Must stay bit-identical with erlang/src/dga_partition.erl.

hash : h = (v * 2654435761) mod 2^32;  h = h xor (h >> 16);  owner = h mod k
block: owner = v div ceil(n / k)
edge : contiguous id ranges [starts[i], starts[i+1]) cut so every worker holds about 2m/k
       directed edges (see edge_starts); owner = the range containing v (binary search)

Component labels are vertex ids, so the same function also decides which worker owns
the record of a Boruvka component.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .graphio import Graph

SCHEMES = ("hash", "block", "edge")
_MASK = np.uint64(0xFFFFFFFF)
_MUL = np.uint64(2654435761)


@dataclass(frozen=True)
class Ranges:
    """Resolved `edge` scheme: worker i owns vertex ids starts[i] <= v < starts[i+1]."""
    starts: tuple


def edge_starts(g: Graph, k: int, vertex_cost: int = 0) -> tuple:
    """k+1 range starts (0 = starts[0] <= ... <= starts[k] = n) for the `edge` scheme.

    Each vertex weighs deg(v) + c (c = vertex_cost, an int >= 0; c = 0 balances edges only,
    a large c tends to block). With P[b] = total weight of the vertices < b (P[0] = 0,
    P[n] = 2m + c*n), cut i (1 <= i < k) goes to the vertex boundary b whose P[b] is closest
    to T = floor(i * P[n] / k) (ties to the lower b), so a vertex's edges are never split. Cuts are then made strictly
    increasing when n >= k (every worker owns at least one vertex); a hub bigger than 2m/k
    still lands whole on one worker. Must match dga_partition:edge_starts/3 exactly.
    """
    n = g.n
    deg = np.bincount(np.concatenate([g.u, g.v]), minlength=n) if g.m else np.zeros(n, np.int64)
    deg = deg.astype(np.int64) + int(vertex_cost)
    pre = np.zeros(n + 1, dtype=np.int64)
    np.cumsum(deg, out=pre[1:])
    total = int(pre[n])
    starts, prev = [0], 0
    for i in range(1, k):
        t = i * total // k
        b = int(np.searchsorted(pre, t, side="left"))
        if b > 0 and t - pre[b - 1] <= pre[b] - t:
            b -= 1
        c = min(max(b, prev + 1), n - (k - i))
        c = min(max(c, prev), n)
        starts.append(c)
        prev = c
    starts.append(n)
    return tuple(starts)


def resolve(g: Graph, k: int, scheme, vertex_cost: int = 0):
    """Scheme name -> what owner() takes: the name itself, or Ranges for `edge`."""
    if scheme == "edge":
        return Ranges(edge_starts(g, k, vertex_cost))
    if scheme not in SCHEMES and not isinstance(scheme, Ranges):
        raise ValueError(f"unknown partitioner {scheme!r}")
    return scheme


def owner(v, k: int, scheme, n: int):
    """Owner worker of vertex/label id(s) v (int or int64 array). `scheme` is "hash",
    "block" or a Ranges (the resolved `edge` scheme, see resolve())."""
    arr = np.asarray(v, dtype=np.int64)
    if isinstance(scheme, Ranges):
        out = np.searchsorted(np.asarray(scheme.starts, dtype=np.int64), arr, side="right").astype(np.int64) - 1
    elif scheme == "hash":
        h = (arr.astype(np.uint64) * _MUL) & _MASK
        h ^= h >> np.uint64(16)
        out = (h % np.uint64(k)).astype(np.int64)
    elif scheme == "block":
        size = max(1, -(-n // k))
        out = arr // size
    else:
        raise ValueError(f"unknown partitioner {scheme!r}")
    return int(out) if np.ndim(v) == 0 else out


def owned_vertices(wid: int, k: int, scheme, n: int) -> np.ndarray:
    if isinstance(scheme, Ranges):
        return np.arange(scheme.starts[wid], scheme.starts[wid + 1], dtype=np.int64)
    if scheme == "block":
        size = max(1, -(-n // k))
        return np.arange(wid * size, min(n, (wid + 1) * size), dtype=np.int64)
    allv = np.arange(n, dtype=np.int64)
    return allv[owner(allv, k, scheme, n) == wid]


@dataclass
class Part:
    """Directed edges whose source vertex this worker owns (cut edges appear at both owners)."""
    wid: int
    src: np.ndarray
    dst: np.ndarray
    w: np.ndarray


def partition(g: Graph, k: int, scheme="hash") -> list[Part]:
    scheme = resolve(g, k, scheme)
    src = np.concatenate([g.u, g.v])
    dst = np.concatenate([g.v, g.u])
    ww = np.concatenate([g.w, g.w])
    own = owner(src, k, scheme, g.n) if src.size else np.zeros(0, dtype=np.int64)
    order = np.argsort(own, kind="stable")
    bounds = np.searchsorted(own[order], np.arange(k + 1))
    parts = []
    for i in range(k):
        sl = order[bounds[i]:bounds[i + 1]]
        parts.append(Part(i, src[sl], dst[sl], ww[sl]))
    return parts


def cut_edges(g: Graph, k: int, scheme) -> int:
    if g.m == 0:
        return 0
    scheme = resolve(g, k, scheme)
    return int(np.count_nonzero(owner(g.u, k, scheme, g.n) != owner(g.v, k, scheme, g.n)))
