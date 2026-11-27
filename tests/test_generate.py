import filecmp

import numpy as np
import pytest

from dga.generate import FAMILIES, generate
from dga.graphio import read_graph, validate_graph, write_graph


@pytest.mark.parametrize("fam", sorted(FAMILIES))
def test_family_is_simple_graph(fam):
    g = generate(fam, 500, 1500, seed=1, wmax=10)
    validate_graph(g)
    assert g.n == 500 or fam == "grid"
    if fam in ("er", "rmat"):
        assert g.m == 1500
    if fam == "ba":
        assert 1000 < g.m <= 1500


@pytest.mark.parametrize("fam,n,m", [("er", 1000, 4000), ("rmat", 1024, 5000), ("ba", 800, 2400),
                                     ("union", 0, 0)])
def test_same_seed_same_bytes(tmp_path, fam, n, m):
    kw = {"parts": "er:100:300,path:20,rmat:64:100", "permute": True} if fam == "union" else {}
    write_graph(tmp_path / "a.txt", generate(fam, n, m, seed=42, **kw))
    write_graph(tmp_path / "b.txt", generate(fam, n, m, seed=42, **kw))
    write_graph(tmp_path / "c.txt", generate(fam, n, m, seed=43, **kw))
    assert filecmp.cmp(tmp_path / "a.txt", tmp_path / "b.txt", shallow=False)
    assert not filecmp.cmp(tmp_path / "a.txt", tmp_path / "c.txt", shallow=False)


def test_roundtrip(tmp_path):
    g = generate("union", 0, 0, seed=3, parts="er:50:100,empty:5", permute=True)
    write_graph(tmp_path / "g.txt", g)
    h = read_graph(tmp_path / "g.txt")
    assert h.n == g.n == 55 and h.m == g.m
    assert h.meta["family"] == "union"
    key = lambda x: sorted(zip(x.u.tolist(), x.v.tolist(), x.w.tolist()))
    assert key(g) == key(h)


def test_rmat_is_skewed():
    deg = lambda g: np.bincount(np.concatenate([g.u, g.v]), minlength=g.n)
    er, rm = generate("er", 4096, 20000, seed=1), generate("rmat", 4096, 20000, seed=1)
    assert deg(rm).max() > 4 * deg(er).max()


def test_union_is_disconnected():
    from dga import oracle
    g = generate("union", 0, 0, seed=9, parts="path:10,path:10,empty:3")
    assert np.unique(oracle.cc(g)).size == 5


def test_reader_rejects_bad_files(tmp_path):
    p = tmp_path / "bad.txt"
    p.write_text("3 2\n0 1 5\n1 1 2\n")
    with pytest.raises(ValueError):
        read_graph(p)
    p.write_text("3 2\n0 1 5\n")
    with pytest.raises(ValueError):
        read_graph(p)
    p.write_text("3 2\n0 1 5\n0 1 6\n")
    with pytest.raises(ValueError):
        read_graph(p)
