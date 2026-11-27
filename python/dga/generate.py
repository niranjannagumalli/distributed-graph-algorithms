"""Seeded graph generators.

Every generator takes a numpy Generator (from np.random.default_rng / SeedSequence) and
returns undirected simple-graph edge arrays (u < v, no duplicates, no self-loops).
The same (family, parameters, seed) gives the same graph on every machine: we only use
numpy's PCG64 bit generator and integer arithmetic, and the file writer sorts edges.

Families
  er     Erdos-Renyi G(n, m): m distinct edges chosen uniformly.
  rmat   R-MAT (a,b,c,d) = (0.57, 0.19, 0.19, 0.05): skewed (power-law-like) degrees.
  ba     Barabasi-Albert preferential attachment (attach = round(m / n) edges per new vertex).
  path   0-1-2-...-(n-1): the worst case for label propagation (n rounds).
  grid   r x c grid, r = floor(sqrt(n)).
  star   vertex 0 joined to every other vertex.
  cycle  a single cycle.
  empty  n isolated vertices.
  union  disjoint union of several of the above (spec "fam:n:m,fam:n:mxCOPIES,..."), each with its own
         child seed from SeedSequence.spawn, optionally with randomly permuted vertex ids.
"""

from __future__ import annotations

import argparse
import math

import numpy as np

from .graphio import Graph, write_graph

I64 = np.int64


def _dedupe(u, v, n):
    a, b = np.minimum(u, v), np.maximum(u, v)
    keep = a != b
    key = np.unique(a[keep] * I64(n) + b[keep])
    return key // n, key % n


def _fill_to_m(sampler, n, m, rng, max_rounds=200):
    """Call sampler(rng, count) until we have m distinct non-loop edges."""
    max_m = n * (n - 1) // 2
    if m > max_m:
        raise ValueError(f"m={m} exceeds the {max_m} possible edges for n={n}")
    keys = np.zeros(0, dtype=I64)
    for _ in range(max_rounds):
        need = m - keys.size
        if need <= 0:
            break
        u, v = sampler(rng, int(need * 1.1) + 16)
        a, b = np.minimum(u, v), np.maximum(u, v)
        keep = a != b
        new = a[keep] * I64(n) + b[keep]
        # keep first occurrences in sampling order so the result does not depend on chunking
        _, first = np.unique(new, return_index=True)
        new = new[np.sort(first)]
        new = new[~np.isin(new, keys)]
        keys = np.concatenate([keys, new[:need]])
    else:
        raise RuntimeError(f"could not draw {m} distinct edges (got {keys.size}); graph too dense")
    return keys // n, keys % n


def er(n, m, rng):
    return _fill_to_m(lambda r, c: (r.integers(0, n, c, dtype=I64), r.integers(0, n, c, dtype=I64)),
                      n, m, rng)


def rmat(n, m, rng, a=0.57, b=0.19, c=0.19):
    scale = max(1, math.ceil(math.log2(max(n, 2))))

    def sample(r, count):
        u = np.zeros(count, dtype=I64)
        v = np.zeros(count, dtype=I64)
        for _ in range(scale):
            x = r.random(count)
            ubit = x >= a + b                     # quadrants c, d
            vbit = ((x >= a) & (x < a + b)) | (x >= a + b + c)  # quadrants b, d
            u = (u << 1) | ubit
            v = (v << 1) | vbit
        ok = (u < n) & (v < n)
        return u[ok], v[ok]

    return _fill_to_m(sample, n, m, rng)


def ba(n, m, rng):
    attach = max(1, round(m / max(n, 1)))
    s = min(attach + 1, n)                       # seed clique on vertices 0..s-1
    su, sv = np.triu_indices(s, k=1)
    su, sv = su.astype(I64), sv.astype(I64)
    if n <= s:
        return su, sv
    L0 = 2 * su.size
    new = np.arange(s, n, dtype=I64)
    per = 2 * attach
    total = L0 + per * new.size
    # endpoint list: positions [0, L0) are the seed edges; then node t writes (t, target) pairs
    base = np.empty(total, dtype=I64)
    base[0:L0:2], base[1:L0:2] = su, sv
    src_pos = L0 + np.arange(new.size * attach, dtype=I64) * 2
    tgt_pos = src_pos + 1
    owners = np.repeat(new, attach)
    base[src_pos] = owners
    L_t = L0 + per * (owners - s)                # endpoints that existed before node t
    # A target position copies the vertex at a uniformly random earlier position. Seed and
    # source positions hold real vertices (fixed points of ptr); pointer jumping resolves chains.
    ptr = np.arange(total, dtype=I64)
    ptr[tgt_pos] = (rng.random(owners.size) * L_t).astype(I64)
    while True:
        nxt = ptr[ptr]
        if np.array_equal(nxt, ptr):
            break
        ptr = nxt
    tgt = base[ptr[tgt_pos]]
    u = np.concatenate([su, owners])
    v = np.concatenate([sv, tgt])
    return _dedupe(u, v, n)


def path(n, m, rng):
    i = np.arange(max(n - 1, 0), dtype=I64)
    return i, i + 1


def cycle(n, m, rng):
    if n < 3:
        return path(n, m, rng)
    u, v = path(n, m, rng)
    return np.append(u, 0), np.append(v, n - 1)


def grid(n, m, rng):
    r = max(1, math.isqrt(n))
    c = n // r
    idx = np.arange(r * c, dtype=I64).reshape(r, c)
    hu, hv = idx[:, :-1].ravel(), idx[:, 1:].ravel()
    vu, vv = idx[:-1, :].ravel(), idx[1:, :].ravel()
    return np.concatenate([hu, vu]), np.concatenate([hv, vv])


def star(n, m, rng):
    v = np.arange(1, n, dtype=I64)
    return np.zeros_like(v), v


def empty(n, m, rng):
    z = np.zeros(0, dtype=I64)
    return z, z.copy()


FAMILIES = {"er": er, "rmat": rmat, "ba": ba, "path": path, "cycle": cycle, "grid": grid,
            "star": star, "empty": empty}


def weights(rng, m, wmax):
    return rng.integers(1, wmax + 1, m, dtype=I64)


def generate(family: str, n: int, m: int = 0, seed: int = 0, wmax: int = 100_000,
             parts: str | None = None, permute: bool = False) -> Graph:
    ss = np.random.SeedSequence(seed)
    if family == "union":
        specs = []
        for p in (parts or "").split(","):
            if not p:
                continue
            p, _, copies = p.partition("x")          # "er:100:300x50" = 50 independent copies
            specs += [p.split(":")] * (int(copies) if copies else 1)
        if not specs:
            raise ValueError("union needs --parts fam:n[:m],...")
        children = ss.spawn(len(specs) + 1)
        us, vs, ws, off = [], [], [], 0
        for spec, child in zip(specs, children):
            fam, pn = spec[0], int(spec[1])
            pm = int(spec[2]) if len(spec) > 2 else 0
            sub = generate_one(fam, pn, pm, np.random.default_rng(child), wmax)
            us.append(sub.u + off), vs.append(sub.v + off), ws.append(sub.w)
            off += pn
        n = off
        u, v, w = np.concatenate(us), np.concatenate(vs), np.concatenate(ws)
        rng = np.random.default_rng(children[-1])
    else:
        rng = np.random.default_rng(ss)
        g = generate_one(family, n, m, rng, wmax)
        u, v, w = g.u, g.v, g.w
    if permute and n > 0:
        perm = rng.permutation(n).astype(I64)
        u, v = perm[u], perm[v]
        u, v = np.minimum(u, v), np.maximum(u, v)
    meta = {"family": family, "n": n, "m": int(u.size), "seed": seed, "wmax": wmax,
            "permute": int(permute)}
    if parts:
        meta["parts"] = parts
    return Graph(n, u, v, w, meta)


def generate_one(family, n, m, rng, wmax) -> Graph:
    if family not in FAMILIES:
        raise ValueError(f"unknown family {family!r}; choose from {sorted(FAMILIES)} or union")
    u, v = FAMILIES[family](n, m, rng)
    u, v = np.asarray(u, I64), np.asarray(v, I64)
    w = weights(rng, u.size, wmax)
    return Graph(n, u, v, w)


def add_args(p: argparse.ArgumentParser) -> None:
    p.add_argument("family", choices=sorted(FAMILIES) + ["union"])
    p.add_argument("-n", type=int, default=0, help="vertices (ignored for union)")
    p.add_argument("-m", type=int, default=0, help="edges (er, rmat, ba)")
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--wmax", type=int, default=100_000, help="weights uniform in [1, wmax]")
    p.add_argument("--parts", help="union only: fam:n[:m][xCOPIES],...")
    p.add_argument("--permute", action="store_true", help="randomly relabel vertex ids")
    p.add_argument("-o", "--out", required=True)


def main(args) -> None:
    g = generate(args.family, args.n, args.m, args.seed, args.wmax, args.parts, args.permute)
    write_graph(args.out, g)
    print(f"wrote {args.out}: n={g.n} m={g.m}")
