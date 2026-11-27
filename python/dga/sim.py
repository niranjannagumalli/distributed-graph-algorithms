"""Single-process BSP simulator: workers are plain objects, messages are plain lists.

Same Worker class, same drivers and same accounting as the Ray implementation, so this is
where algorithm bugs are found. Workers run one after another; compute_s is still per worker.
"""

from __future__ import annotations

import time

from .bsp import DRIVERS, Executor, outbox_accounting
from .worker import Worker


class SimExecutor(Executor):
    def __init__(self, workers: list[Worker], straggler: dict | None = None, native: bool = True):
        super().__init__(len(workers))
        self.workers = workers
        self.inbox = [[] for _ in workers]
        self.straggler = straggler
        self.native = native

    def _run(self, seq, name, args, expected):
        new_inbox = [[] for _ in self.workers]
        res = []
        for w in self.workers:
            inbox = self.inbox[w.wid]
            remote = sum(1 for src, _ in inbox if src != w.wid)
            assert remote == expected[w.wid], "barrier violated: message count mismatch"
            if self.straggler and self.straggler["worker"] == w.wid:
                time.sleep(self.straggler["delay_ms"] / 1000)
            t0 = time.perf_counter()
            out, st = w.step(name, args, inbox)
            compute = time.perf_counter() - t0
            acc = outbox_accounting(w.wid, self.k, out, self.native)
            for d, payload in out.items():
                new_inbox[d].append((w.wid, payload))
            res.append({**st, **acc, "compute_s": compute, "wait_s": 0.0})
        self.inbox = new_inbox
        return res


def execute(n, parts, algo, k, scheme, straggler=None, native=True, **_):
    t0 = time.perf_counter()
    workers = [Worker(p.wid, k, n, scheme, algo, p.src, p.dst, p.w) for p in parts]
    setup_s = time.perf_counter() - t0
    ex = SimExecutor(workers, straggler, native)
    t0 = time.perf_counter()
    counts = DRIVERS[algo](ex)
    algo_s = time.perf_counter() - t0
    return {"setup_s": setup_s, "algo_s": algo_s, "counts": counts, "steps": ex.steps,
            "worker_info": [{"worker": w.wid, "node": "local", **w.info()} for w in workers],
            "results": [w.collect() for w in workers], "runtime_version": "sim"}
