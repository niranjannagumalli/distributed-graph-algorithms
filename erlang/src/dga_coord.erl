%% @doc Coordinator: loads and partitions the graph, starts one worker per partition
%% (round-robin over the given nodes), drives the supersteps and detects termination.
%%
%% The superstep sequence is the same as python/dga/bsp.py (run_cc / run_msf).
%% Barrier: the coordinator casts {step, Seq, ...} to every worker and waits for k
%% {dga_done, Seq, ...} replies. Each reply carries the per-destination envelope counts, and
%% the column sums become the `Expected' count that each worker must receive before running
%% Seq+1. Termination: a superstep with no active work on any worker and no envelopes sent.
-module(dga_coord).
-export([run/1]).

-record(ex, {workers, k, seq = 0, phase = 0, expected, steps = []}).

now_s() -> erlang:monotonic_time(nanosecond) / 1.0e9.

%% Opts: #{graph, algo (cc|msf), workers, scheme (hash|block|edge), straggler (none|{W,Ms}), nodes}
run(#{graph := Graph, algo := Algo, workers := K, scheme := Scheme0} = Opts) ->
    Straggler = maps:get(straggler, Opts, none),
    Nodes = maps:get(nodes, Opts, [node()]),
    T0 = now_s(),
    {N, M, Edges} = dga_graph:read(Graph),
    T1 = now_s(),
    Scheme = dga_partition:resolve(Edges, K, Scheme0, N,   % edge -> {edge, Starts}
                                   maps:get(vertex_cost, Opts, 0)),
    Parts = dga_partition:split(Edges, K, Scheme, N),
    T2 = now_s(),
    {Workers, Mons} = lists:unzip(start_workers(K, N, Scheme, Algo, Straggler, Nodes)),
    lists:foreach(fun({P, Part}) -> gen_server:cast(P, {setup, Part}) end, lists:zip(Workers, Parts)),
    Info = [receive
                {dga_ready, I, Inf} -> Inf#{worker => I};
                {'DOWN', _, process, Pid, Reason} -> error({worker_down, Pid, Reason})
            end || I <- lists:seq(0, K - 1)],
    Peers = list_to_tuple(Workers),
    [gen_server:cast(P, {peers, Peers}) || P <- Workers],
    T3 = now_s(),
    Ex0 = #ex{workers = Workers, k = K, expected = lists:duplicate(K, 0)},
    {Ex, Counts} = drive(Algo, Ex0),
    T4 = now_s(),
    Results = [gen_server:call(P, collect, infinity) || P <- Workers],
    [erlang:demonitor(Ref, [flush]) || Ref <- Mons],   % no stale 'DOWN's for the next run
    [gen_server:stop(P) || P <- Workers],
    #{n => N, m => M, timings => #{load_s => T1 - T0, partition_s => T2 - T1,
                                    setup_s => T3 - T2, algo_s => T4 - T3},
      counts => Counts, steps => lists:reverse(Ex#ex.steps), worker_info => Info,
      results => Results}.

start_workers(K, N, Scheme, Algo, Straggler, Nodes) ->
    NN = length(Nodes),
    [begin
         Node = lists:nth((I rem NN) + 1, Nodes),
         Args = #{wid => I, k => K, n => N, scheme => Scheme, algo => Algo, coord => self(),
                  straggler => Straggler},
         {ok, Pid} = dga_worker_sup:start_worker(Node, Args),
         {Pid, erlang:monitor(process, Pid)}
     end || I <- lists:seq(0, K - 1)].

%% ------------------------------------------------------------------ drivers

drive(cc, Ex) -> cc_loop(Ex);
drive(msf, Ex) -> msf_loop(Ex).

cc_loop(Ex0) ->
    {Ex, Res} = superstep(cc_round, #{}, Ex0),
    case done(Res, Ex) of
        true -> {Ex, #{supersteps => Ex#ex.seq, phases => Ex#ex.seq}};
        false -> cc_loop(Ex)
    end.

msf_loop(Ex0) ->
    {Ex1, Res} = superstep(msf_propose, #{}, Ex0),
    case done(Res, Ex1) of
        true -> {Ex1, #{supersteps => Ex1#ex.seq, phases => Ex1#ex.phase}};
        false ->
            Ex2 = Ex1#ex{phase = Ex1#ex.phase + 1},
            {Ex3, _} = superstep(msf_choose, #{}, Ex2),
            {Ex4, _} = superstep(msf_answer, #{}, Ex3),
            {Ex5, R5} = superstep(msf_resolve, #{first => true}, Ex4),
            Ex6 = jump(R5, Ex5),
            {Ex7, _} = superstep(msf_relabel_ask, #{}, Ex6),
            {Ex8, _} = superstep(msf_answer, #{}, Ex7),
            msf_loop(Ex8)
    end.

jump(Res, Ex0) ->
    case done(Res, Ex0) of
        true -> Ex0;
        false ->
            {Ex1, _} = superstep(msf_answer, #{}, Ex0),
            {Ex2, R2} = superstep(msf_resolve, #{first => false}, Ex1),
            jump(R2, Ex2)
    end.

done(Res, #ex{expected = Exp}) ->
    lists:sum([maps:get(active, R) || R <- Res]) =:= 0 andalso lists:sum(Exp) =:= 0.

%% ------------------------------------------------------------------ barrier

superstep(Name, Args, Ex = #ex{workers = Ws, k = K, seq = Seq, expected = Exp}) ->
    T0 = now_s(),
    lists:foreach(fun({P, E}) -> gen_server:cast(P, {step, Seq, Name, Args, E}) end,
                  lists:zip(Ws, Exp)),
    ResMap = gather(K, Seq, #{}),
    Res = [map_get(I, ResMap) || I <- lists:seq(0, K - 1)],
    Wall = now_s() - T0,
    Sent = [maps:get(sent, R) || R <- Res],
    Exp1 = [lists:sum([lists:nth(D, S) || S <- Sent]) || D <- lists:seq(1, K)],
    Rec = #{seq => Seq, name => atom_to_binary(Name), phase => Ex#ex.phase, wall_s => Wall,
            active => lists:sum([maps:get(active, R) || R <- Res]),
            compute_s => col(compute_s, Res), wait_s => col(wait_s, Res),
            messages => col(messages, Res), bytes => col(bytes, Res),
            native_bytes => col(native_bytes, Res), local_items => col(local_items, Res)},
    {Ex#ex{seq = Seq + 1, expected = Exp1, steps = [Rec | Ex#ex.steps]}, Res}.

col(Key, Res) -> [maps:get(Key, R) || R <- Res].

gather(0, _Seq, Acc) -> Acc;
gather(N, Seq, Acc) ->
    receive
        {dga_done, Seq, Wid, Stats} -> gather(N - 1, Seq, Acc#{Wid => Stats});
        {'DOWN', _Ref, process, Pid, Reason} -> error({worker_down, Pid, Reason})
    end.
