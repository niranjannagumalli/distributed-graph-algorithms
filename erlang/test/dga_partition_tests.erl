-module(dga_partition_tests).
-include_lib("eunit/include/eunit.hrl").

%% Same vectors as tests/test_partition.py: the two partitioners must agree bit for bit.
-define(V, [0, 1, 2, 3, 7, 100, 12345, 999999, 2147483647]).

hash_vectors_test() ->
    ?assertEqual([0, 2, 0, 1, 3, 3, 2, 2, 3], [dga_partition:owner(X, 4, hash, 1000000) || X <- ?V]),
    ?assertEqual([0, 3, 0, 0, 3, 3, 6, 1, 3], [dga_partition:owner(X, 7, hash, 1000000) || X <- ?V]),
    ?assertEqual([0, 0, 0, 0, 1, 1, 1, 1, 2, 2],
                 [dga_partition:owner(X, 3, block, 10) || X <- lists:seq(0, 9)]).

owned_cover_test_() ->
    [?_assertEqual(lists:seq(0, N - 1),
                   lists:sort(lists:append([dga_partition:owned_vertices(W, K, S, N)
                                            || W <- lists:seq(0, K - 1)])))
     || S <- [hash, block], K <- [1, 3, 8], N <- [0, 1, 2, 50]].

split_test() ->
    Edges = <<0:32, 1:32, 5:32, 1:32, 2:32, 7:32>>,
    [P0, P1] = dga_partition:split(Edges, 2, block, 4),   % block size 2: {0,1} {2,3}
    ?assertEqual(<<0:32, 1:32, 5:32, 1:32, 0:32, 5:32, 1:32, 2:32, 7:32>>, P0),
    ?assertEqual(<<2:32, 1:32, 7:32>>, P1).
