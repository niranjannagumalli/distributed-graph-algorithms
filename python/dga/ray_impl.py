"""Ray implementation: one async actor per partition plus a coordinator actor.

Data path: workers send batched boundary updates directly to each other with fire-and-forget
actor calls (`peer.deliver.remote(seq+1, me, payload)`); large numpy payloads travel through
Ray's object store. The coordinator only sees small per-worker stats.

Barrier: the coordinator calls `step` on every worker and blocks in one `ray.get` over all of
them. A worker's `step(seq, ..., expected)` first awaits until it has received `expected`
envelopes tagged seq (an asyncio.Condition, so deliveries keep arriving while it waits).
Messages a worker addresses to itself never leave the actor.

Set DGA_RAY_ADDRESS (e.g. "auto" or "ray://head:10001") to join an existing cluster; otherwise
a local Ray instance is started. Worker actors are spread across nodes (SPREAD strategy).
"""

from __future__ import annotations

import asyncio
import os
import socket
import time
from collections import defaultdict

# Workers run in the same virtualenv as the driver; stop Ray from building a per-job uv env.
os.environ.setdefault("RAY_ENABLE_UV_RUN_RUNTIME_ENV", "0")

import ray  # noqa: E402

from .bsp import DRIVERS, Executor, outbox_accounting
from .worker import Worker

BARRIER_TIMEOUT_S = float(os.environ.get("DGA_BARRIER_TIMEOUT_S", "3600"))


def ensure_ray():
    if not ray.is_initialized():
        runtime_env = None
        if os.environ.get("DGA_RAY_SHIP_CODE"):  # nodes without a shared checkout of this repo
            runtime_env = {"py_modules": [os.path.dirname(os.path.abspath(__file__))]}
        ray.init(address=os.environ.get("DGA_RAY_ADDRESS"), include_dashboard=False,
                 logging_level="WARNING", configure_logging=True, runtime_env=runtime_env)


@ray.remote
class RayWorker:
    def __init__(self, wid, k, n, scheme, algo, src, dst, w, straggler, native):
        self.wid, self.k = wid, k
        self.core = Worker(wid, k, n, scheme, algo, src, dst, w)
        self.straggler = straggler if straggler and straggler["worker"] == wid else None
        self.native = native
        self.inbox = defaultdict(list)
        self.remote = defaultdict(int)
        self.cond = None
        self.peers = None

    def _cond(self):
        if self.cond is None:
            self.cond = asyncio.Condition()
        return self.cond

    async def ready(self):
        # ray_node tells apart several Ray nodes on one host (scripts/two-node.sh)
        return {"worker": self.wid, "node": socket.gethostname(),
                "ray_node": ray.get_runtime_context().get_node_id()[:12], **self.core.info()}

    async def set_peers(self, peers):
        self.peers = peers

    async def deliver(self, seq, src, payload):
        cond = self._cond()
        async with cond:
            self.inbox[seq].append((src, payload))
            self.remote[seq] += 1
            cond.notify_all()

    async def step(self, seq, name, args, expected):
        t0 = time.perf_counter()
        cond = self._cond()
        async with cond:
            await asyncio.wait_for(cond.wait_for(lambda: self.remote[seq] >= expected),
                                   BARRIER_TIMEOUT_S)
            inbox = self.inbox.pop(seq, [])
            self.remote.pop(seq, None)
        wait_s = time.perf_counter() - t0
        if self.straggler:
            await asyncio.sleep(self.straggler["delay_ms"] / 1000)
        t1 = time.perf_counter()
        out, st = self.core.step(name, args, inbox)
        for d, payload in out.items():
            if d == self.wid:
                self.inbox[seq + 1].append((d, payload))
            else:
                self.peers[d].deliver.remote(seq + 1, self.wid, payload)
        compute_s = time.perf_counter() - t1
        acc = outbox_accounting(self.wid, self.k, out, self.native)
        return {**st, **acc, "compute_s": compute_s, "wait_s": wait_s}

    async def collect(self):
        return self.core.collect()


class RayExecutor(Executor):
    def __init__(self, workers):
        super().__init__(len(workers))
        self.workers = workers

    def _run(self, seq, name, args, expected):
        return ray.get([w.step.remote(seq, name, args, expected[i])
                        for i, w in enumerate(self.workers)])


@ray.remote(num_cpus=0)
class Coordinator:
    def __init__(self, workers):
        self.workers = workers

    def run(self, algo):
        ex = RayExecutor(self.workers)
        t0 = time.perf_counter()
        counts = DRIVERS[algo](ex)
        return counts, ex.steps, time.perf_counter() - t0


def execute(n, parts, algo, k, scheme, straggler=None, native=True, **_):
    ensure_ray()
    cpus = ray.cluster_resources().get("CPU", 1.0)
    per_worker = float(os.environ.get("DGA_RAY_CPUS_PER_WORKER", min(1.0, cpus / k)))
    t0 = time.perf_counter()
    workers = [RayWorker.options(num_cpus=per_worker, scheduling_strategy="SPREAD")
               .remote(p.wid, k, n, scheme, algo, p.src, p.dst, p.w, straggler, native)
               for p in parts]
    info = ray.get([w.ready.remote() for w in workers])
    ray.get([w.set_peers.remote(workers) for w in workers])
    coord = Coordinator.remote(workers)
    setup_s = time.perf_counter() - t0
    try:
        counts, steps, algo_s = ray.get(coord.run.remote(algo))
        results = ray.get([w.collect.remote() for w in workers])
    finally:
        for a in workers + [coord]:
            ray.kill(a)
    return {"setup_s": setup_s, "algo_s": algo_s, "counts": counts, "steps": steps,
            "worker_info": info, "results": results, "runtime_version": ray.__version__}
