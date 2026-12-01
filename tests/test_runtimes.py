"""Ray and Erlang against the oracle, and against the simulator superstep by superstep.

All three implementations run the same algorithm with the same partitioner, so the number of
supersteps, the active counts, and the messages/bytes sent per worker per superstep must be
identical. Only timings may differ.
"""
import json
import os
import shutil
import subprocess

import pytest

from dga.check import check
from dga.metrics import validate
from dga.runner import run

from conftest import ROOT

GRAPHS = ["tiny", "union", "rmat", "path", "equal_w", "empty", "single", "star"]
DGA_ERL = ROOT / "erlang" / "bin" / "dga-erl"


def comm(rec):
    return [(s["name"], s["phase"], s["active"], s["messages"], s["bytes"], s["local_items"])
            for s in rec["steps"]]


@pytest.fixture(scope="module")
def ray_session():
    # import dga.ray_impl first: it disables Ray's uv-run worker hook before `ray` is loaded
    from dga.ray_impl import ensure_ray
    import ray
    ensure_ray()
    yield ray
    ray.shutdown()


@pytest.mark.parametrize("name", GRAPHS)
@pytest.mark.parametrize("algo", ["cc", "msf"])
@pytest.mark.parametrize("k", [1, 3, 4])
def test_ray(ray_session, suite_graphs, name, algo, k):
    p = str(suite_graphs[name])
    rec, out = run("ray", p, algo, k, "hash")
    validate(rec)
    res = check(p, algo, out)
    assert res.ok, res.message
    sim, _ = run("sim", p, algo, k, "hash")
    assert comm(rec) == comm(sim)


@pytest.mark.parametrize("name", ["rmat", "union", "star"])
@pytest.mark.parametrize("algo", ["cc", "msf"])
def test_ray_edge_partitioner(ray_session, suite_graphs, name, algo):
    p = str(suite_graphs[name])
    rec, out = run("ray", p, algo, 4, "edge")
    validate(rec)
    assert rec["partitioner"] == "edge"
    res = check(p, algo, out)
    assert res.ok, res.message
    sim, _ = run("sim", p, algo, 4, "edge")
    assert comm(rec) == comm(sim)
    assert [w["local_edges"] for w in rec["worker_info"]] == \
           [w["local_edges"] for w in sim["worker_info"]]


def test_ray_straggler(ray_session, suite_graphs):
    p = str(suite_graphs["path"])
    base, _ = run("ray", p, "cc", 2)
    slow, out = run("ray", p, "cc", 2, straggler={"worker": 0, "delay_ms": 20.0})
    assert check(p, "cc", out).ok
    assert slow["timings"]["algo_s"] >= base["timings"]["algo_s"] + 0.02 * slow["supersteps"] * 0.9
    # the healthy worker finishes early and sits idle at the barrier (wall - compute - wait)
    from dga.metrics import derive
    assert derive(slow)["idle_max_s"] > 0.015 * slow["supersteps"]


needs_erl = pytest.mark.skipif(shutil.which("erl") is None, reason="Erlang/OTP not installed")


@pytest.fixture(scope="module")
def erl_built():
    subprocess.run(["rebar3", "compile"], cwd=ROOT / "erlang", check=True, capture_output=True)


def run_erl(tmp_path, graph, algo, k, scheme="hash", extra=()):
    out, met = tmp_path / f"out.{algo}", tmp_path / "m.jsonl"
    if met.exists():
        met.unlink()
    subprocess.run([str(DGA_ERL), algo, str(graph), "-k", str(k), "-p", scheme, "-o", str(out),
                    "--metrics", str(met), *extra], check=True, capture_output=True, text=True,
                   timeout=600)
    return json.loads(met.read_text().splitlines()[-1]), out


@needs_erl
@pytest.mark.parametrize("name", GRAPHS)
@pytest.mark.parametrize("algo", ["cc", "msf"])
@pytest.mark.parametrize("k,scheme", [(1, "hash"), (3, "hash"), (4, "block"), (5, "edge")])
def test_erlang(erl_built, tmp_path, suite_graphs, name, algo, k, scheme):
    p = suite_graphs[name]
    rec, out = run_erl(tmp_path, p, algo, k, scheme)
    validate(rec)
    res = check(p, algo, out)
    assert res.ok, res.message
    sim, _ = run("sim", str(p), algo, k, scheme)
    assert comm(rec) == comm(sim)
    assert [w["owned_vertices"] for w in rec["worker_info"]] == \
           [w["owned_vertices"] for w in sim["worker_info"]]
    assert [w["local_edges"] for w in rec["worker_info"]] == \
           [w["local_edges"] for w in sim["worker_info"]]


@needs_erl
def test_erlang_straggler(erl_built, tmp_path, suite_graphs):
    p = suite_graphs["path"]
    rec, out = run_erl(tmp_path, p, "cc", 2, extra=("--straggler", "1", "--delay-ms", "10"))
    assert check(p, "cc", out).ok
    assert rec["straggler"] == {"worker": 1, "delay_ms": 10.0}
    assert rec["timings"]["algo_s"] >= 0.009 * rec["supersteps"]
