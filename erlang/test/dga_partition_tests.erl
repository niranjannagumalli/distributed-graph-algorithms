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

%% Same vectors as tests/test_partition.py (test_edge_starts_vectors_shared_with_erlang):
%% hub 0 joined to 1..6, path 6-7-8-9, vertices 10 and 11 isolated.
hub() ->
    iolist_to_binary([<<U:32, V:32, 1:32>> || {U, V} <- [{0, I} || I <- lists:seq(1, 6)]
                                                         ++ [{6, 7}, {7, 8}, {8, 9}]]).

edge_starts_test() ->
    H = hub(),
    ?assertEqual({0, 12}, dga_partition:edge_starts(H, 1, 12)),
    ?assertEqual({0, 4, 12}, dga_partition:edge_starts(H, 2, 12)),
    ?assertEqual({0, 1, 6, 12}, dga_partition:edge_starts(H, 3, 12)),
    ?assertEqual({0, 1, 4, 7, 12}, dga_partition:edge_starts(H, 4, 12)),
    ?assertEqual({0, 1, 2, 3, 4, 6, 7, 8, 12}, dga_partition:edge_starts(H, 8, 12)),
    ?assertEqual({0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12},
                 dga_partition:edge_starts(H, 15, 12)),
    ?assertEqual([{0, 5, 12}, {0, 2, 7, 12}, {0, 1, 5, 8, 12}],
                 [dga_partition:edge_starts(H, K, 12, 1) || K <- [2, 3, 4]]),
    ?assertEqual([{0, 5, 12}, {0, 3, 7, 12}, {0, 2, 5, 8, 12}],
                 [dga_partition:edge_starts(H, K, 12, 3) || K <- [2, 3, 4]]),
    ?assertEqual([{0, 6, 12}, {0, 4, 8, 12}, {0, 3, 6, 9, 12}],
                 [dga_partition:edge_starts(H, K, 12, 100) || K <- [2, 3, 4]]),
    ?assertEqual({0, 1, 2, 5}, dga_partition:edge_starts(<<>>, 3, 5)),
    ?assertEqual({0, 0, 0, 1, 2, 3, 4, 5}, dga_partition:edge_starts(<<>>, 7, 5)).

edge_owner_test() ->
    S = dga_partition:resolve(hub(), 15, edge, 12),
    ?assertEqual(lists:seq(3, 14), [dga_partition:owner(V, 15, S, 12) || V <- lists:seq(0, 11)]),
    ?assertEqual([0, 0, 0] ++ lists:duplicate(12, 1),
                 [length(dga_partition:owned_vertices(W, 15, S, 12)) || W <- lists:seq(0, 14)]),
    S4 = dga_partition:resolve(hub(), 4, edge, 12),
    ?assertEqual(lists:seq(0, 11),
                 lists:append([dga_partition:owned_vertices(W, 4, S4, 12) || W <- lists:seq(0, 3)])),
    [?assertEqual(W, dga_partition:owner(V, 4, S4, 12))
     || W <- lists:seq(0, 3), V <- dga_partition:owned_vertices(W, 4, S4, 12)].

split_test() ->
    Edges = <<0:32, 1:32, 5:32, 1:32, 2:32, 7:32>>,
    [P0, P1] = dga_partition:split(Edges, 2, block, 4),   % block size 2: {0,1} {2,3}
    ?assertEqual(<<0:32, 1:32, 5:32, 1:32, 0:32, 5:32, 1:32, 2:32, 7:32>>, P0),
    ?assertEqual(<<2:32, 1:32, 7:32>>, P1).
