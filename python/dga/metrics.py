"""Metrics records (schema dga-metrics/1): one JSON object per run, one line per run (JSONL).

Every implementation (sim, ray, erlang) writes exactly these fields; analysis derives totals,
per-round series and load-balance ratios from them (see derive()). docs/formats.md describes
each field.
"""

from __future__ import annotations

import json
import os
import platform
import socket
import subprocess
import time
from pathlib import Path

SCHEMA = "dga-metrics/1"
PER_WORKER = ("compute_s", "wait_s", "messages", "bytes", "native_bytes", "local_items")
TIMINGS = ("load_s", "partition_s", "setup_s", "algo_s", "total_s")


def git_commit() -> str | None:
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True,
                              cwd=Path(__file__).resolve().parent, timeout=5).stdout.strip() or None
    except Exception:
        return None


def env_info(runtime: str, runtime_version: str) -> dict:
    return {"host": socket.gethostname(), "runtime": runtime, "runtime_version": runtime_version,
            "python": platform.python_version(), "cpus": os.cpu_count(),
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "git": git_commit()}


def build_record(*, impl, algo, graph, n, m, workers, partitioner, straggler, timings, counts,
                 worker_info, steps, result, env) -> dict:
    return {"schema": SCHEMA, "impl": impl, "algo": algo, "graph": str(graph), "n": n, "m": m,
            "workers": workers, "partitioner": partitioner, "straggler": straggler,
            "timings": timings, "supersteps": counts["supersteps"], "phases": counts["phases"],
            "worker_info": worker_info, "steps": steps, "result": result, "env": env}


def append_jsonl(path, rec: dict) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, separators=(",", ":")) + "\n")


def load_jsonl(path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(ln) for ln in f if ln.strip()]


# ------------------------------------------------------------------ validation

class SchemaError(ValueError):
    pass


def _req(cond, msg):
    if not cond:
        raise SchemaError(msg)


def validate(rec: dict) -> None:
    _req(rec.get("schema") == SCHEMA, f"schema must be {SCHEMA}")
    _req(rec.get("impl") in ("sim", "ray", "erlang"), "impl must be sim|ray|erlang")
    _req(rec.get("algo") in ("cc", "msf"), "algo must be cc|msf")
    for key in ("n", "m", "workers", "supersteps", "phases"):
        _req(isinstance(rec.get(key), int) and rec[key] >= 0, f"{key} must be a non-negative int")
    k = rec["workers"]
    _req(k >= 1, "workers >= 1")
    _req(rec.get("partitioner") in ("hash", "block", "edge"), "partitioner must be hash|block|edge")
    _req(isinstance(rec.get("vertex_cost", 0), int) and rec.get("vertex_cost", 0) >= 0,
         "vertex_cost must be a non-negative int")
    s = rec.get("straggler")
    _req(s is None or (isinstance(s, dict) and isinstance(s.get("worker"), int)
                       and isinstance(s.get("delay_ms"), (int, float))), "bad straggler")
    t = rec.get("timings")
    _req(isinstance(t, dict), "timings missing")
    for key in TIMINGS:
        _req(isinstance(t.get(key), (int, float)) and t[key] >= 0, f"timings.{key} must be >= 0")
    wi = rec.get("worker_info")
    _req(isinstance(wi, list) and len(wi) == k, "worker_info must have one entry per worker")
    for i, w in enumerate(wi):
        _req(w.get("worker") == i, "worker_info must be ordered by worker id")
        for key in ("owned_vertices", "ghost_vertices", "local_edges"):
            _req(isinstance(w.get(key), int), f"worker_info.{key} must be int")
    _req(sum(w["owned_vertices"] for w in wi) == rec["n"], "owned vertices must sum to n")
    steps = rec.get("steps")
    _req(isinstance(steps, list) and len(steps) == rec["supersteps"], "one step record per superstep")
    for j, st in enumerate(steps):
        _req(st.get("seq") == j, "steps must be numbered 0..supersteps-1")
        _req(isinstance(st.get("name"), str), "step.name")
        _req(isinstance(st.get("phase"), int), "step.phase")
        _req(isinstance(st.get("wall_s"), (int, float)), "step.wall_s")
        _req(isinstance(st.get("active"), int), "step.active")
        for key in PER_WORKER:
            _req(isinstance(st.get(key), list) and len(st[key]) == k, f"step.{key} must have k entries")
    _req(steps and steps[-1]["active"] == 0 and sum(steps[-1]["messages"]) == 0,
         "last superstep must have no active work and send no messages (termination)")
    r = rec.get("result")
    _req(isinstance(r, dict), "result missing")
    if rec["algo"] == "cc":
        _req(isinstance(r.get("components"), int), "result.components")
    else:
        _req(isinstance(r.get("msf_edges"), int) and isinstance(r.get("msf_weight"), int),
             "result.msf_edges / msf_weight")


def validate_file(path) -> int:
    recs = load_jsonl(path)
    for i, rec in enumerate(recs):
        try:
            validate(rec)
        except SchemaError as e:
            raise SchemaError(f"{path}: record {i}: {e}") from None
    return len(recs)


# ------------------------------------------------------------------ derived values

def _max_mean(xs) -> float:
    mean = sum(xs) / len(xs)
    return max(xs) / mean if mean > 0 else 1.0


def derive(rec: dict) -> dict:
    """Flat summary row used by the analysis (identical for every implementation)."""
    k = rec["workers"]
    comp = [sum(st["compute_s"][w] for st in rec["steps"]) for w in range(k)]
    wait = [sum(st["wait_s"][w] for st in rec["steps"]) for w in range(k)]
    msgs = [sum(st["messages"][w] for st in rec["steps"]) for w in range(k)]
    byts = [sum(st["bytes"][w] for st in rec["steps"]) for w in range(k)]
    # time a worker spends neither computing nor waiting for its inbox: it finished the
    # superstep and sits at the barrier until the slowest worker is done (includes stragglers' sleep)
    idle = [sum(max(0.0, st["wall_s"] - st["compute_s"][w] - st["wait_s"][w]) for st in rec["steps"])
            for w in range(k)]
    mean_c = sum(comp) / k
    edges = [w["local_edges"] for w in rec["worker_info"]]
    mean_e = sum(edges) / k
    row = {key: rec[key] for key in ("impl", "algo", "graph", "n", "m", "workers", "partitioner",
                                     "supersteps", "phases")}
    row.update(rec["timings"])
    row.update(rec.get("tags", {}))
    s = rec.get("straggler")
    row["delay_ms"] = s["delay_ms"] if s else 0.0
    row["straggler_worker"] = s["worker"] if s else -1
    row["vertex_cost"] = rec.get("vertex_cost", 0)
    row.update({
        "messages": sum(msgs), "bytes": sum(byts),
        "native_bytes": sum(sum(st["native_bytes"]) for st in rec["steps"]),
        "local_items": sum(sum(st["local_items"]) for st in rec["steps"]),
        "compute_total_s": sum(comp), "compute_max_s": max(comp), "compute_mean_s": mean_c,
        "compute_max_mean": (max(comp) / mean_c) if mean_c > 0 else 1.0,
        "wait_mean_s": sum(wait) / k,
        "idle_mean_s": sum(idle) / k, "idle_max_s": max(idle),
        "edges_max_mean": (max(edges) / mean_e) if mean_e > 0 else 1.0,
        "vertices_max_mean": _max_mean([w["owned_vertices"] for w in rec["worker_info"]]),
        "messages_max_mean": (max(msgs) / (sum(msgs) / k)) if sum(msgs) else 1.0,
        "rounds_wall_s": sum(st["wall_s"] for st in rec["steps"]),
    })
    return row
