# Connected Components and Minimum Spanning Tree on Ray and Erlang/OTP
Implement connected components and a minimum spanning forest using iterative label propagation and Boruvka’s algorithm on both Ray and Erlang/OTP. Partition graph data across workers
and implement inter-partition communication, round coordination, and termination detection.
Compare correctness, runtime, communication volume, and load balance. Test increasing graph
sizes and verify both algorithms against a sequential reference. Use a seeded graph generator and
include skewed-degree and disconnected graphs. Exchange batched boundary updates and detect
completion only when no worker has pending changes. Inject a delayed worker and measure its
effect; record partitioning time separately from algorithm runtime. Concepts: graph partitioning,
message passing, synchronization barriers, termination detection, communication cost.