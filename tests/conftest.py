import os
import shutil
from pathlib import Path

import pytest

# Never let Ray build a per-job uv environment for its workers (slow, and can hang).
os.environ.setdefault("RAY_ENABLE_UV_RUN_RUNTIME_ENV", "0")

from dga.generate import generate
from dga.graphio import write_graph

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).parent / "fixtures"
OTP_BIN = Path.home() / ".local/otp/OTP-27.2/bin"
if OTP_BIN.is_dir() and str(OTP_BIN) not in os.environ.get("PATH", ""):
    os.environ["PATH"] = f"{OTP_BIN}{os.pathsep}{os.environ['PATH']}"

# (name, family, n, m, extra) -- small graphs covering every family and the adversarial cases
SUITE = [
    ("er", "er", 300, 900, {}),
    ("er_sparse", "er", 400, 300, {}),          # many components
    ("rmat", "rmat", 512, 2000, {}),
    ("ba", "ba", 300, 900, {}),
    ("path", "path", 60, 0, {}),
    ("cycle", "cycle", 50, 0, {}),
    ("grid", "grid", 100, 0, {}),
    ("star", "star", 50, 0, {}),
    ("single", "empty", 1, 0, {}),
    ("empty", "empty", 12, 0, {}),
    ("equal_w", "er", 200, 600, {"wmax": 1}),    # all weights equal: tie-break decides
    ("union", "union", 0, 0, {"parts": "er:150:400,rmat:128:300,path:30,star:20,empty:15,ba:100:200",
                              "permute": True}),
]


@pytest.fixture(scope="session")
def suite_graphs(tmp_path_factory):
    d = tmp_path_factory.mktemp("graphs")
    paths = {}
    for i, (name, fam, n, m, extra) in enumerate(SUITE):
        g = generate(fam, n, m, seed=100 + i, wmax=extra.get("wmax", 20),
                     parts=extra.get("parts"), permute=extra.get("permute", False))
        p = d / f"{name}.txt"
        write_graph(p, g)
        paths[name] = p
    shutil.copy(FIXTURES / "tiny.txt", d / "tiny.txt")
    paths["tiny"] = d / "tiny.txt"
    return paths
