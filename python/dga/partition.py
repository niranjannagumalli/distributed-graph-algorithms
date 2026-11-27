"""Vertex partitioning. Must stay bit-identical with erlang/src/dga_partition.erl.

hash : h = (v * 2654435761) mod 2^32;  h = h xor (h >> 16);  owner = h mod k
block: owner = v div ceil(n / k)

Component labels are vertex ids, so the same function also decides which worker owns
the record of a Boruvka component.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .graphio import Graph

SCHEMES = ("hash", "block")
_MASK = np.uint64(0xFFFFFFFF)
_MUL = np.uint64(2654435761)


def owner(v, k: int, scheme: str, n: int):
    """Owner worker of vertex/label id(s) v (int or int64 array)."""
    arr = np.asarray(v, dtype=np.int64)
    if scheme == "hash":
        h = (arr.astype(np.uint64) * _MUL) & _MASK
        h ^= h >> np.uint64(16)
        out = (h % np.uint64(k)).astype(np.int64)
    elif scheme == "block":
        size = max(1, -(-n // k))
        out = arr // size
    else:
        raise ValueError(f"unknown partitioner {scheme!r}")
    return int(out) if np.ndim(v) == 0 else out


def owned_vertices(wid: int, k: int, scheme: str, n: int) -> np.ndarray:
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


def partition(g: Graph, k: int, scheme: str = "hash") -> list[Part]:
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


def cut_edges(g: Graph, k: int, scheme: str) -> int:
    if g.m == 0:
        return 0
    return int(np.count_nonzero(owner(g.u, k, scheme, g.n) != owner(g.v, k, scheme, g.n)))
