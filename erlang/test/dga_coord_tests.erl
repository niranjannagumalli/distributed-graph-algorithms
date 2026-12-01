-module(dga_coord_tests).
-include_lib("eunit/include/eunit.hrl").

%% End-to-end on the hand-made fixture (tests/fixtures/tiny.txt): CC labels and the MSF,
%% for several worker counts and every partitioner.
%% rebar3 runs EUnit with the erlang/ directory as the working directory.
fixture() -> filename:absname("../tests/fixtures/tiny.txt").

tiny_test_() ->
    {setup, fun() -> {ok, _} = application:ensure_all_started(dga) end,
     [{lists:flatten(io_lib:format("~p k=~b ~p", [A, K, S])), fun() -> check(A, K, S) end}
      || A <- [cc, msf], K <- [1, 2, 3, 5, 9], S <- [hash, block, edge]]}.

check(Algo, K, Scheme) ->
    R = dga_coord:run(#{graph => fixture(), algo => Algo, workers => K, scheme => Scheme}),
    #{n := 8, m := 8, results := Rs, counts := #{supersteps := SS}} = R,
    case Algo of
        cc ->
            Labels = lists:sort([{G, L} || {cc, B} <- Rs, <<G:64, L:64>> <= B]),
            ?assertEqual([{0,0},{1,0},{2,2},{3,0},{4,0},{5,0},{6,0},{7,0}], Labels),
            ?assertEqual(4, SS);                       % 3 changing rounds + 1 confirming
        msf ->
            F = lists:sort(lists:append([E || {msf, E} <- Rs])),
            ?assertEqual([{1,0,3},{2,1,4},{2,6,7},{3,4,5},{3,5,7},{5,0,4}], F)
    end.
