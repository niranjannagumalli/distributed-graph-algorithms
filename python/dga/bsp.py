"""Runtime-independent BSP coordination: superstep accounting and the CC / MSF round drivers.

An executor runs one named superstep on every worker and returns the per-worker stats.
Barrier and termination contract (same in the simulator, Ray and Erlang):

* Every message sent in superstep s is tagged s+1. Before running s+1 a worker waits until it
  has received exactly `expected[wid]` remote envelopes tagged s+1, where expected is the
  column sum of the per-destination send counts every worker reported at the end of s.
  So no message of s is still in flight when s+1 computes.
* A run terminates after a superstep in which no worker has pending work (active == 0) and
  no worker sent anything (sum of send counts == 0): no pending changes, nothing in flight.
"""

from __future__ import annotations

import pickle
import time

INT_BYTES = 8  # application-level bytes = 8 bytes per integer field of every item


def outbox_accounting(wid: int, k: int, outbox: dict, native: bool = True) -> dict:
    sent = [0] * k
    nbytes = native_bytes = local_items = 0
    for d, payload in outbox.items():
        items = int(payload[0].size)
        if d == wid:
            local_items += items
            continue
        sent[d] += 1
        nbytes += INT_BYTES * items * len(payload)
        if native:
            native_bytes += len(pickle.dumps(payload, protocol=5))
    return {"sent": sent, "messages": sum(sent), "bytes": nbytes,
            "native_bytes": native_bytes, "local_items": local_items}


class Executor:
    """Base class: subclasses implement _run(seq, name, args, expected) -> list of stats."""

    def __init__(self, k: int):
        self.k = k
        self.seq = 0
        self.expected = [0] * k
        self.steps: list[dict] = []
        self.phase = 0

    def _run(self, seq, name, args, expected) -> list[dict]:
        raise NotImplementedError

    def superstep(self, name: str, **args) -> list[dict]:
        t0 = time.perf_counter()
        res = self._run(self.seq, name, args, self.expected)
        wall = time.perf_counter() - t0
        self.expected = [sum(r["sent"][d] for r in res) for d in range(self.k)]
        rec = {"seq": self.seq, "name": name, "phase": self.phase, "wall_s": wall,
               "active": sum(r["active"] for r in res)}
        for key in ("compute_s", "wait_s", "messages", "bytes", "native_bytes", "local_items"):
            rec[key] = [r[key] for r in res]
        self.steps.append(rec)
        self.seq += 1
        return res

    @property
    def in_flight(self) -> int:
        return sum(self.expected)

    def done(self, res) -> bool:
        return sum(r["active"] for r in res) == 0 and self.in_flight == 0


def run_cc(ex: Executor) -> dict:
    while True:
        res = ex.superstep("cc_round")
        if ex.done(res):
            break
    return {"supersteps": ex.seq, "phases": ex.seq}


def run_msf(ex: Executor) -> dict:
    """One Boruvka phase = propose, choose, answer, resolve, (answer, resolve)*, relabel_ask, answer."""
    while True:
        res = ex.superstep("msf_propose")
        if ex.done(res):
            break
        ex.phase += 1
        ex.superstep("msf_choose")
        ex.superstep("msf_answer")
        res = ex.superstep("msf_resolve", first=True)
        while not ex.done(res):              # pointer jumping until every tree is a star
            ex.superstep("msf_answer")
            res = ex.superstep("msf_resolve", first=False)
        ex.superstep("msf_relabel_ask")
        ex.superstep("msf_answer")           # REPLYs are applied at the start of msf_propose
    return {"supersteps": ex.seq, "phases": ex.phase}


DRIVERS = {"cc": run_cc, "msf": run_msf}
