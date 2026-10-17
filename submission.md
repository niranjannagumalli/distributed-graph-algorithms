# Distributed Connected Components and Minimum Spanning Forest on Ray and Erlang/OTP
## Project Description

We will build two distributed graph algorithms twice: once on Ray (Python) and once on Erlang/OTP. Then we will compare the four implementations on the same input graphs.

- **Connected components (CC)** by iterative min-label propagation. Each vertex repeatedly takes the smallest label among itself and its neighbours until no label changes.
- **Minimum spanning forest (MSF)** by Borůvka's algorithm. Each component picks its cheapest outgoing edge, components merge along those edges, and this repeats until no outgoing edges remain. That takes O(log V) phases.

Both algorithms follow the Bulk Synchronous Parallel (BSP) model used by Google's Pregel. The graph is split into partitions, and each worker owns one partition. A round works like this:

1. Each worker computes on its local vertices.
2. Each worker sends one batched message per destination worker, carrying updates for boundary vertices.
3. All workers wait at a synchronization barrier.
4. A coordinator checks for termination. The run ends only when no worker has pending changes and no messages are still in flight.

Ray and Erlang both use actors but are built very differently. Ray uses a central scheduler and a shared object store. Erlang uses isolated lightweight processes that communicate only through mailbox messages. Running the same algorithms on both lets us see how each runtime affects performance, communication cost and resilience to slow workers.

## Goals

1. **Correctness.** Both algorithms on both runtimes must match a sequential reference exactly on every test graph:
   - CC is checked by comparing canonical labels, where each component is labelled by its smallest vertex ID.
   - MSF is checked by comparing total weight and edge set. Ties are broken deterministically on (weight, min(u, v), max(u, v)).
2. **Distribution mechanics.** Implement four pieces explicitly and keep them comparable across the two runtimes:
   - partitioning of the graph across workers
   - batched exchange of boundary updates
   - round coordination with a barrier
   - termination detection that accounts for messages still in flight
3. **Fair comparison.** Measure runtime, communication volume and load balance the same way in both runtimes:
   - Runtime is measured with partitioning time kept separate.
   - Communication volume is counted in application-level messages and bytes.
   - Load balance is the per-worker compute time and the max/mean ratio.
4. **Scaling and stress.** Measure behaviour as graph size grows, on skewed-degree and disconnected graphs, and with a deliberately delayed worker.

## Tools and Technologies

One Python toolchain generates graphs, checks correctness and analyses results. Both distributed implementations read the same graph files and write metrics in one shared format.

| Component | Technology | Role |
| --- | --- | --- |
| Ray implementation | Python 3.11, Ray Core (actors, object store) | One actor per partition plus a coordinator actor that runs the rounds |
| Erlang implementation | Erlang/OTP 26+, gen_server, supervisors, rebar3 | One process per partition plus a coordinator process; can run multi-node with distributed Erlang |
| Graph generator | Python, NumPy (seeded RNG) | Erdős–Rényi graphs (uniform degrees), R-MAT / Barabási–Albert graphs (skewed degrees), and disjoint unions of these (disconnected graphs), all with random edge weights |
| Graph format | Plain-text weighted edge list | Language-neutral, so both runtimes read the same input |
| Sequential reference | Python: union-find for CC, Kruskal for MSF (cross-checked with NetworkX) | Correctness oracle |
| Metrics and analysis | JSON-lines metrics, pandas, matplotlib | Runtime, message and byte counts, per-worker load, plots |
| Testing | pytest, EUnit / Common Test | Unit tests plus end-to-end comparison against the reference |
| Engineering | Git, GitHub, Makefile-driven experiment scripts | Reproducible runs from a fixed seed |

## Special System Requirements

Development and small-scale runs (up to about 10^5 vertices) will use team laptops. Experiments at scale will need the institute compute cluster (RCE). The request is as follows:

- **Nodes:** 2–4 nodes, each with 16+ cores and 32–64 GB RAM. This lets us run a multi-node Ray cluster and distributed Erlang across real machine boundaries, not just processes on one host.
- **Graph sizes:** up to about 10^7 edges. The largest edge lists will be roughly 0.5–1 GB on disk, so we need about 20 GB of shared scratch storage.
- **Software:** user-level installs of Ray (via pip or conda) and Erlang/OTP (via kerl or asdf). Open ports between nodes for the Ray head node and for Erlang's epmd and distribution.
- **Delayed-worker experiments:** the straggler is injected in software (a configurable sleep per round on one worker), so no special hardware is needed. Exclusive node allocation is preferred so that timings are not skewed by other jobs.

## Expected Outcomes

**Deliverables**

- Four working implementations: CC and MSF, each on Ray and on Erlang/OTP.
- A seeded graph generator and a sequential reference, with a test suite showing exact agreement on every graph family and size.
- A reproducible benchmark toolkit, where one command runs a full experiment, and a final report with plots.

**Measurements and expected findings**

| Experiment | What we measure | Expected result |
| --- | --- | --- |
| Increasing graph size (10^3 to 10^7 edges) | Runtime (partitioning reported separately), number of rounds | CC rounds grow with graph diameter; Borůvka needs O(log V) phases |
| Skewed-degree graphs | Per-worker compute time and messages, max/mean ratio | Hash partitioning leaves workers that own high-degree vertices doing more work and setting the pace |
| Disconnected graphs | Correctness, rounds to finish | Many small components finish fast; the largest component sets the round count |
| Ray vs Erlang | Runtime, messages and bytes per round | Erlang has lower per-message overhead for small batched messages; Ray is ahead on bulk numeric work |
| Delayed worker | Slowdown relative to the injected delay | Because of the barrier, the straggler's delay is added to every round |

The main result will be a comparison, backed by these numbers, of how the two actor runtimes handle partitioning, synchronization and termination detection for iterative graph algorithms.
