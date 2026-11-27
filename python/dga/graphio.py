"""Read and write the shared file formats (see docs/formats.md).

Graph file (plain text, UTF-8/ASCII):

    # optional comment lines, e.g. "# family=er seed=1"
    <n> <m>
    <u> <v> <w>        (exactly m lines, 0 <= u < v < n, integer w >= 0)

CC output:  n lines, line i = label of vertex i (smallest vertex id in its component).
MSF output: one "u v w" line per forest edge (u < v), sorted by (w, u, v).
"""

from __future__ import annotations

import io
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd


@dataclass
class Graph:
    n: int
    u: np.ndarray  # int64, u < v
    v: np.ndarray
    w: np.ndarray
    meta: dict = field(default_factory=dict)

    @property
    def m(self) -> int:
        return int(self.u.size)


def _parse_meta(line: str) -> dict:
    meta = {}
    for tok in line.lstrip("#").split():
        if "=" in tok:
            k, val = tok.split("=", 1)
            meta[k] = val
    return meta


def read_graph(path: str | Path, validate: bool = True) -> Graph:
    path = Path(path)
    meta: dict = {}
    skip = 0
    with open(path, "r", encoding="ascii") as f:
        for line in f:
            skip += 1
            s = line.strip()
            if not s:
                continue
            if s.startswith("#"):
                meta.update(_parse_meta(s))
                continue
            n_str, m_str = s.split()
            n, m = int(n_str), int(m_str)
            break
        else:
            raise ValueError(f"{path}: missing '<n> <m>' header")
    if m > 0:
        df = pd.read_csv(path, sep=" ", header=None, skiprows=skip, names=["u", "v", "w"],
                         dtype=np.int64, engine="c", comment="#")
        u, v, w = (df[c].to_numpy(dtype=np.int64) for c in ("u", "v", "w"))
    else:
        u = v = w = np.zeros(0, dtype=np.int64)
    g = Graph(n, u, v, w, meta)
    if validate:
        validate_graph(g, expected_m=m, name=str(path))
    return g


def validate_graph(g: Graph, expected_m: int | None = None, name: str = "graph") -> None:
    if expected_m is not None and g.m != expected_m:
        raise ValueError(f"{name}: header says m={expected_m}, found {g.m} edge lines")
    if g.m == 0:
        return
    if not (np.all(g.u < g.v) and g.u.min() >= 0 and g.v.max() < g.n):
        raise ValueError(f"{name}: every edge must satisfy 0 <= u < v < n")
    if g.w.min() < 0:
        raise ValueError(f"{name}: weights must be non-negative integers")
    key = g.u * np.int64(g.n) + g.v
    if np.unique(key).size != g.m:
        raise ValueError(f"{name}: parallel edges are not allowed")


def write_graph(path: str | Path, g: Graph) -> None:
    """Write edges sorted by (u, v) so equal graphs give byte-identical files."""
    order = np.lexsort((g.v, g.u))
    u, v, w = g.u[order], g.v[order], g.w[order]
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="ascii", newline="\n") as f:
        if g.meta:
            f.write("# " + " ".join(f"{k}={g.meta[k]}" for k in sorted(g.meta)) + "\n")
        f.write(f"{g.n} {u.size}\n")
        if u.size:
            buf = io.StringIO()
            pd.DataFrame({"u": u, "v": v, "w": w}).to_csv(buf, sep=" ", header=False,
                                                          index=False, lineterminator="\n")
            f.write(buf.getvalue())


# ---------------------------------------------------------------- outputs

def write_cc(path: str | Path, labels: np.ndarray) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="ascii", newline="\n") as f:
        if labels.size:
            f.write("\n".join(map(str, labels.tolist())) + "\n")


def read_cc(path: str | Path) -> np.ndarray:
    txt = Path(path).read_text(encoding="ascii").split()
    return np.array([int(x) for x in txt], dtype=np.int64)


def sort_msf(u: np.ndarray, v: np.ndarray, w: np.ndarray):
    a, b = np.minimum(u, v), np.maximum(u, v)
    order = np.lexsort((b, a, w))
    return a[order], b[order], w[order]


def write_msf(path: str | Path, u: np.ndarray, v: np.ndarray, w: np.ndarray) -> None:
    a, b, ww = sort_msf(np.asarray(u, np.int64), np.asarray(v, np.int64), np.asarray(w, np.int64))
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="ascii", newline="\n") as f:
        for x, y, z in zip(a.tolist(), b.tolist(), ww.tolist()):
            f.write(f"{x} {y} {z}\n")


def read_msf(path: str | Path):
    rows = [tuple(map(int, ln.split())) for ln in Path(path).read_text(encoding="ascii").splitlines()
            if ln.strip()]
    if not rows:
        z = np.zeros(0, dtype=np.int64)
        return z, z.copy(), z.copy()
    arr = np.array(rows, dtype=np.int64)
    return arr[:, 0], arr[:, 1], arr[:, 2]
