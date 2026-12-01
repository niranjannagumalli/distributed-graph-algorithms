| graph_id      | algo   | impl   | partitioner   |   algo_s |   time_vs_hash |   rel_lo |   rel_hi |
|:--------------|:-------|:-------|:--------------|---------:|---------------:|---------:|---------:|
| skew-er-1e7   | cc     | erlang | block         |   6.297  |         0.9919 |   0.9453 |   1.034  |
| skew-er-1e7   | cc     | ray    | block         |   0.3831 |         0.9137 |   0.8634 |   0.9318 |
| skew-er-1e7   | msf    | erlang | block         |  13.99   |         1.003  |   1.001  |   1.017  |
| skew-er-1e7   | msf    | ray    | block         |   4.158  |         1.016  |   1.003  |   1.079  |
| skew-rmat-1e7 | cc     | erlang | block         |   4.122  |         2.452  |   2.428  |   2.461  |
| skew-rmat-1e7 | cc     | ray    | block         |   0.2288 |         2.159  |   1.487  |   4.388  |
| skew-rmat-1e7 | msf    | erlang | block         |  14.66   |         2.422  |   2.36   |   2.451  |
| skew-rmat-1e7 | msf    | ray    | block         |   6.126  |         2.762  |   2.735  |   3.328  |