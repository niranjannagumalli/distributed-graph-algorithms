import copy

import pytest

from dga.metrics import SchemaError, derive, validate
from dga.runner import run


@pytest.fixture(scope="module")
def rec(suite_graphs):
    r, _ = run("sim", str(suite_graphs["union"]), "msf", 4)
    return r


def test_valid(rec):
    validate(rec)
    row = derive(rec)
    assert row["messages"] > 0 and row["bytes"] > 0 and row["compute_max_mean"] >= 1.0


@pytest.mark.parametrize("mutate", [
    lambda r: r.pop("timings"),
    lambda r: r.__setitem__("impl", "spark"),
    lambda r: r["steps"].pop(),
    lambda r: r["steps"][0]["bytes"].pop(),
    lambda r: r["worker_info"][0].__setitem__("owned_vertices", -5),
    lambda r: r["steps"][-1].__setitem__("active", 3),
    lambda r: r["timings"].__setitem__("algo_s", -1),
])
def test_rejects_malformed(rec, mutate):
    bad = copy.deepcopy(rec)
    mutate(bad)
    with pytest.raises(SchemaError):
        validate(bad)
