%% @doc Command-line entry point (used by erlang/bin/dga-erl).
%%
%%   dga-erl ALGO GRAPH [-k K] [-p hash|block|edge [--vertex-cost C]] [--straggler W --delay-ms MS]
%%           [-o OUT] [--metrics FILE.jsonl] [--nodes n1@host,n2@host]
%%
%% Writes the same output files and the same metrics record (schema dga-metrics/1) as the
%% Python implementations.
-module(dga_cli).
-export([main/0, main/1, parse_args/1, record/2]).

main() ->
    Code = try main(init:get_plain_arguments())
           catch C:E:St ->
                   io:format(standard_error, "dga-erl: ~p:~p~n~p~n", [C, E, St]), 2
           end,
    erlang:halt(Code).

main(Argv) ->
    Opts = parse_args(Argv),
    {ok, _} = application:ensure_all_started(dga),
    Nodes = connect(maps:get(nodes, Opts, [])),
    T0 = erlang:monotonic_time(nanosecond),
    R = dga_coord:run(Opts#{nodes => Nodes}),
    Total = (erlang:monotonic_time(nanosecond) - T0) / 1.0e9,
    {Output, Result} = assemble(maps:get(algo, Opts), R),
    case maps:get(out, Opts, undefined) of
        undefined -> ok;
        Out -> write_output(maps:get(algo, Opts), Out, maps:get(n, R), Output)
    end,
    Rec = record(Opts, R#{total_s => Total, result => Result}),
    case maps:get(metrics, Opts, undefined) of
        undefined -> ok;
        MPath ->
            ok = filelib:ensure_dir(MPath),
            ok = file:write_file(MPath, [json:encode(Rec), $\n], [append])
    end,
    #{counts := #{supersteps := SS, phases := Ph}, timings := T} = R,
    io:format("erlang ~s k=~b: supersteps=~b phases=~b algo=~.3fs partition=~.3fs result=~0p~n",
              [maps:get(algo, Opts), maps:get(workers, Opts), SS, Ph,
               maps:get(algo_s, T), maps:get(partition_s, T), Result]),
    0.

connect([]) -> [node()];
connect(Names) ->
    Nodes = [list_to_atom(X) || X <- Names],
    [pong = net_adm:ping(Nd) || Nd <- Nodes],
    Nodes.

parse_args(Argv) -> parse_args(Argv, #{workers => 4, scheme => hash}, []).

parse_args([], Opts, Pos) ->
    case lists:reverse(Pos) of
        [Algo, Graph] ->
            A = list_to_existing_atom(Algo),
            lists:member(A, [cc, msf]) orelse error({bad_algo, Algo}),
            S = case maps:get(delay_ms, Opts, 0.0) of
                    D when D > 0 -> {maps:get(straggler_w, Opts, 0), D};
                    _ -> none
                end,
            Opts#{algo => A, graph => Graph, straggler => S};
        _ -> error(usage)
    end;
parse_args([F, V | T], O, P) when F =:= "-k"; F =:= "--workers" ->
    parse_args(T, O#{workers => list_to_integer(V)}, P);
parse_args([F, V | T], O, P) when F =:= "-p"; F =:= "--partitioner" ->
    S = list_to_existing_atom(V),
    lists:member(S, [hash, block, edge]) orelse error({bad_partitioner, V}),
    parse_args(T, O#{scheme => S}, P);
parse_args(["--vertex-cost", V | T], O, P) ->
    C = list_to_integer(V),
    C >= 0 orelse error({bad_vertex_cost, V}),
    parse_args(T, O#{vertex_cost => C}, P);
parse_args(["--straggler", V | T], O, P) -> parse_args(T, O#{straggler_w => list_to_integer(V)}, P);
parse_args(["--delay-ms", V | T], O, P) -> parse_args(T, O#{delay_ms => to_num(V)}, P);
parse_args([F, V | T], O, P) when F =:= "-o"; F =:= "--out" -> parse_args(T, O#{out => V}, P);
parse_args(["--metrics", V | T], O, P) -> parse_args(T, O#{metrics => V}, P);
parse_args(["--nodes", V | T], O, P) -> parse_args(T, O#{nodes => string:lexemes(V, ",")}, P);
parse_args(["-" ++ _ = F | _], _, _) -> error({unknown_option, F});
parse_args([X | T], O, P) -> parse_args(T, O, [X | P]).

to_num(S) ->
    try list_to_float(S) catch error:badarg -> float(list_to_integer(S)) end.

%% ------------------------------------------------------------------ output

assemble(cc, #{n := N, results := Rs}) ->
    Lab = atomics:new(max(N, 1), [{signed, true}]),
    lists:foreach(fun({cc, Bin}) -> [atomics:put(Lab, G + 1, L) || <<G:64, L:64>> <= Bin] end, Rs),
    Comps = length([V || V <- lists:seq(0, N - 1), atomics:get(Lab, V + 1) =:= V]),
    {Lab, #{components => Comps}};
assemble(msf, #{results := Rs}) ->
    Edges = lists:append([F || {msf, F} <- Rs]),
    {Edges, #{msf_edges => length(Edges), msf_weight => lists:sum([W || {W, _, _} <- Edges])}}.

write_output(cc, Path, N, Lab) -> dga_graph:write_cc(Path, N, Lab);
write_output(msf, Path, _N, Edges) -> dga_graph:write_msf(Path, Edges).

%% ------------------------------------------------------------------ metrics record

record(Opts, R) ->
    #{n := N, m := M, timings := T, counts := C, steps := Steps, worker_info := Info} = R,
    Straggler = case maps:get(straggler, Opts, none) of
                    none -> null;
                    {W, D} -> #{worker => W, delay_ms => D}
                end,
    Rec = #{schema => <<"dga-metrics/1">>, impl => <<"erlang">>,
            algo => atom_to_binary(maps:get(algo, Opts)),
            graph => unicode:characters_to_binary(maps:get(graph, Opts)),
            n => N, m => M, workers => maps:get(workers, Opts),
            partitioner => atom_to_binary(maps:get(scheme, Opts)), straggler => Straggler,
            timings => T#{total_s => maps:get(total_s, R)},
            supersteps => maps:get(supersteps, C), phases => maps:get(phases, C),
            worker_info => Info, steps => Steps, result => maps:get(result, R),
            env => env()},
    case maps:get(scheme, Opts) of
        edge -> Rec#{vertex_cost => maps:get(vertex_cost, Opts, 0)};
        _ -> Rec
    end.

env() ->
    #{host => list_to_binary(net_adm:localhost()), runtime => <<"erlang">>,
      runtime_version => list_to_binary("OTP " ++ erlang:system_info(otp_release) ++ " erts "
                                         ++ erlang:system_info(version)),
      cpus => erlang:system_info(logical_processors_available),
      schedulers => erlang:system_info(schedulers_online),
      node => atom_to_binary(node()),
      timestamp => list_to_binary(calendar:system_time_to_rfc3339(erlang:system_time(second)))}.
