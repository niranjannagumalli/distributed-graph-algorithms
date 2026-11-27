-module(dga_graph_tests).
-include_lib("eunit/include/eunit.hrl").

parse_test() ->
    Bin = <<"# family=er seed=1\n\n4 3\n0 1 5\n1 2 7\n2 3 10\n">>,
    ?assertEqual({4, 3, <<0:32, 1:32, 5:32, 1:32, 2:32, 7:32, 2:32, 3:32, 10:32>>},
                 dga_graph:parse(Bin)).

parse_no_trailing_newline_test() ->
    ?assertEqual({2, 1, <<0:32, 1:32, 9:32>>}, dga_graph:parse(<<"2 1\n0 1 9">>)).

parse_empty_test() ->
    ?assertEqual({5, 0, <<>>}, dga_graph:parse(<<"5 0\n">>)).

count_mismatch_test() ->
    ?assertError({edge_count_mismatch, 2, 1}, dga_graph:parse(<<"3 2\n0 1 1\n">>)).
