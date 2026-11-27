%% @doc One BSP worker (gen_server) per partition. Mirrors python/dga/worker.py step for
%% step and message for message (see that module for the algorithm description).
%%
%% Protocol (all asynchronous, so the coordinator never blocks a worker):
%%   cast {setup, EdgesBin}                 build local indices, reply {dga_ready, Wid, Info}
%%   cast {peers, PidTuple}                 the other workers, indexed by worker id + 1
%%   cast {step, Seq, Name, Args, Expected} run superstep Seq once Expected remote envelopes
%%                                          tagged Seq are buffered, then send
%%                                          {dga_done, Seq, Wid, Stats} to the coordinator
%%   info {dga_msg, Seq, FromWid, Bin}      a batched message from a peer, consumed at Seq
%%   call collect                           final labels (CC) or forest edges (MSF)
%%
%% Payloads are binaries of unsigned 64-bit big-endian integers, one fixed-size row per item:
%%   LABEL <<Gid, Label>>  CAND <<C, W, A, B, D>>  QUERY <<X, Tag>>  REPLY <<Tag, Parent>>
%% so byte_size(Payload) is exactly the shared "8 bytes per integer field" byte count.
%%
%% Local state uses `atomics' (mutable O(1) int64 arrays) for per-vertex labels/components,
%% maps for gid -> local id and for Boruvka component records, and packed binaries for edges.
-module(dga_worker).
-behaviour(gen_server).

-export([start_link/1]).
-export([init/1, handle_call/3, handle_cast/2, handle_info/2]).
%% pure helpers, exported for EUnit
-export([build/5, run_step/4, collect_result/1]).

-record(st, {
    wid, k, n, scheme, algo, coord, straggler = none, peers,
    no = 0, l = 0, g2l = #{}, gids = {},
    nedges = 0, nghosts = 0,
    inbox = #{}, remote = #{}, pending = none,
    %% CC
    lab, new, cedges = <<>>, dests = #{},
    %% MSF
    comp, medges = <<>>, table = #{}, forest = []
}).

%% ------------------------------------------------------------------ gen_server

start_link(Args) -> gen_server:start_link(?MODULE, Args, []).

init(#{wid := Wid, k := K, n := N, scheme := Scheme, algo := Algo, coord := Coord} = A) ->
    {ok, #st{wid = Wid, k = K, n = N, scheme = Scheme, algo = Algo, coord = Coord,
             straggler = maps:get(straggler, A, none)}}.

handle_call(collect, _From, S) ->
    {reply, collect_result(S), S};
handle_call(info, _From, S) ->
    {reply, info(S), S}.

handle_cast({setup, Edges}, S0) ->
    S = build(S0, Edges, S0#st.wid, S0#st.k, S0#st.n),
    S#st.coord ! {dga_ready, S#st.wid, info(S)},
    {noreply, S};
handle_cast({peers, Peers}, S) ->
    {noreply, S#st{peers = Peers}};
handle_cast({step, Seq, Name, Args, Expected}, S) ->
    T0 = erlang:monotonic_time(nanosecond),
    {noreply, try_run(S#st{pending = {Seq, Name, Args, Expected, T0}})}.

handle_info({dga_msg, Seq, From, Bin}, S = #st{inbox = In, remote = Rc}) ->
    S1 = S#st{inbox = maps:update_with(Seq, fun(L) -> [{From, Bin} | L] end, [{From, Bin}], In),
              remote = maps:update_with(Seq, fun(C) -> C + 1 end, 1, Rc)},
    {noreply, try_run(S1)};
handle_info(_Other, S) ->
    {noreply, S}.

info(S) ->
    #{owned_vertices => S#st.no, ghost_vertices => S#st.nghosts,
      local_edges => S#st.nedges, node => atom_to_binary(node())}.

%% ------------------------------------------------------------------ barrier

try_run(S = #st{pending = none}) -> S;
try_run(S = #st{pending = {Seq, Name, Args, Expected, T0}, remote = Rc, inbox = In}) ->
    case maps:get(Seq, Rc, 0) >= Expected of
        false -> S;
        true ->
            T1 = erlang:monotonic_time(nanosecond),
            Inbox = maps:get(Seq, In, []),
            S1 = S#st{pending = none, inbox = maps:remove(Seq, In), remote = maps:remove(Seq, Rc)},
            case S1#st.straggler of
                {Wid, DelayMs} when Wid =:= S1#st.wid -> timer:sleep(round(DelayMs));
                _ -> ok
            end,
            T2 = erlang:monotonic_time(nanosecond),
            {Out, Active, S2} = run_step(Name, Args, lists:reverse(Inbox), S1),
            {S3, Acc} = send(Out, Seq + 1, fields(Name), S2),
            T3 = erlang:monotonic_time(nanosecond),
            Native = lists:sum([erlang:external_size({dga_msg, Seq + 1, S3#st.wid, B})
                                || {D, B} <- Out, D =/= S3#st.wid]),
            Stats = Acc#{active => Active, compute_s => (T3 - T2) / 1.0e9,
                         wait_s => (T1 - T0) / 1.0e9, native_bytes => Native},
            S3#st.coord ! {dga_done, Seq, S3#st.wid, Stats},
            S3
    end.

fields(cc_round) -> 2;
fields(msf_propose) -> 5;
fields(_) -> 2.

%% Out is [{Dest, Bin}] with non-empty binaries.
send(Out, Seq, F, S = #st{wid = Me, k = K, peers = Peers, inbox = In}) ->
    Sent0 = erlang:make_tuple(K, 0),
    {Sent, Bytes, Local, In1} =
        lists:foldl(
          fun({D, Bin}, {Sn, By, Lo, Ib}) when D =:= Me ->
                  Ib1 = maps:update_with(Seq, fun(L) -> [{Me, Bin} | L] end, [{Me, Bin}], Ib),
                  {Sn, By, Lo + byte_size(Bin) div (8 * F), Ib1};
             ({D, Bin}, {Sn, By, Lo, Ib}) ->
                  element(D + 1, Peers) ! {dga_msg, Seq, Me, Bin},
                  {setelement(D + 1, Sn, element(D + 1, Sn) + 1), By + byte_size(Bin), Lo, Ib}
          end, {Sent0, 0, 0, In}, Out),
    SentL = tuple_to_list(Sent),
    {S#st{inbox = In1}, #{sent => SentL, messages => lists:sum(SentL), bytes => Bytes,
                          local_items => Local}}.

%% ------------------------------------------------------------------ setup

%% @doc Build the local index and algorithm state from this worker's directed edges.
build(S0, Edges, Wid, K, N) ->
    Scheme = S0#st.scheme,
    Owned = dga_partition:owned_vertices(Wid, K, Scheme, N),
    {G2L0, NO} = lists:foldl(fun(G, {M, I}) -> {M#{G => I}, I + 1} end, {#{}, 0}, Owned),
    {G2L, L, GhostsRev} = ghosts(Edges, G2L0, NO, []),
    Gids = list_to_tuple(Owned ++ lists:reverse(GhostsRev)),
    S = S0#st{no = NO, l = L, g2l = G2L, gids = Gids,
              nedges = byte_size(Edges) div 12, nghosts = L - NO},
    case S#st.algo of
        cc -> build_cc(S, Edges);
        msf -> build_msf(S, Edges)
    end.

ghosts(<<_S:32, D:32, _W:32, R/binary>>, M, L, Acc) ->
    case M of
        #{D := _} -> ghosts(R, M, L, Acc);
        _ -> ghosts(R, M#{D => L}, L + 1, [D | Acc])
    end;
ghosts(<<>>, M, L, Acc) -> {M, L, Acc}.

new_array(S, Size) ->
    A = atomics:new(max(Size, 1), [{signed, true}]),
    lists:foreach(fun(I) -> atomics:put(A, I, element(I, S#st.gids)) end, lists:seq(1, Size)),
    A.

build_cc(S = #st{g2l = G2L, wid = Me, k = K, n = N, scheme = Sch}, Edges) ->
    {CE, Pairs} = cc_edges(Edges, G2L, Me, K, N, Sch, <<>>, []),
    Dests = lists:foldl(fun({Sl, Q}, M) -> maps:update_with(Sl, fun(Qs) -> [Q | Qs] end, [Q], M) end,
                        #{}, lists:usort(Pairs)),
    S#st{lab = new_array(S, S#st.l), new = atomics:new(max(S#st.no, 1), [{signed, true}]),
         cedges = CE, dests = Dests}.

cc_edges(<<Sg:32, Dg:32, _W:32, R/binary>>, G2L, Me, K, N, Sch, Acc, Pairs) ->
    Sl = map_get(Sg, G2L),
    Dl = map_get(Dg, G2L),
    Pairs1 = case dga_partition:owner(Dg, K, Sch, N) of
                 Me -> Pairs;
                 Q -> [{Sl, Q} | Pairs]
             end,
    cc_edges(R, G2L, Me, K, N, Sch, <<Acc/binary, Sl:32, Dl:32>>, Pairs1);
cc_edges(<<>>, _, _, _, _, _, Acc, Pairs) -> {Acc, Pairs}.

build_msf(S = #st{g2l = G2L}, Edges) ->
    List = lists:sort([{W, min(Sg, Dg), max(Sg, Dg), map_get(Sg, G2L), map_get(Dg, G2L)}
                       || <<Sg:32, Dg:32, W:32>> <= Edges]),
    Bin = << <<W:32, A:32, B:32, Sl:32, Dl:32>> || {W, A, B, Sl, Dl} <- List >>,
    S#st{comp = new_array(S, S#st.l), medges = Bin, table = #{}, forest = []}.

%% ------------------------------------------------------------------ supersteps
%% run_step(Name, Args, Inbox, S) -> {[{Dest, Bin}], Active, S}

run_step(cc_round, _Args, Inbox, S = #st{lab = Lab, new = New, no = NO, g2l = G2L}) ->
    lists:foreach(fun({_, Bin}) -> apply_labels(Bin, Lab, G2L) end, Inbox),
    copy(1, NO, Lab, New),
    sweep(S#st.cedges, Lab, New),
    Changed = changed(1, NO, Lab, New, []),
    Out = lists:foldl(
            fun(Lid, Acc) ->
                    case S#st.dests of
                        #{Lid := Qs} ->
                            G = element(Lid + 1, S#st.gids),
                            Lb = atomics:get(Lab, Lid + 1),
                            lists:foldl(fun(Q, A) -> add(Q, <<G:64, Lb:64>>, A) end, Acc, Qs);
                        _ -> Acc
                    end
            end, #{}, Changed),
    {finish(Out), length(Changed), S};

run_step(msf_propose, _Args, Inbox, S = #st{comp = Comp, l = L, k = K, n = N, scheme = Sch}) ->
    Relabel = maps:from_list([{Lb, R} || {_, Bin} <- Inbox, <<Lb:64, R:64>> <= Bin]),
    map_size(Relabel) > 0 andalso relabel(1, L, Comp, Relabel),
    {Kept, Seen} = scan(S#st.medges, Comp, <<>>, #{}),
    Out = maps:fold(fun(C, {W, A, B, D}, Acc) ->
                            add(dga_partition:owner(C, K, Sch, N), <<C:64, W:64, A:64, B:64, D:64>>, Acc)
                    end, #{}, Seen),
    {finish(Out), map_size(Seen), S#st{medges = Kept}};

run_step(msf_choose, _Args, Inbox, S = #st{k = K, n = N, scheme = Sch}) ->
    T = lists:foldl(fun({_, Bin}, T0) -> fold_cands(Bin, T0) end, #{}, Inbox),
    Out = maps:fold(fun(C, {P, _, _, _}, Acc) ->
                            add(dga_partition:owner(P, K, Sch, N), <<P:64, C:64>>, Acc)
                    end, #{}, T),
    {finish(Out), map_size(T), S#st{table = T}};

run_step(msf_answer, _Args, Inbox, S = #st{table = T}) ->
    {Out, Count} = lists:foldl(
                     fun({From, Bin}, {Acc, C0}) ->
                             Rows = << <<Tag:64, (parent_of(X, T)):64>> || <<X:64, Tag:64>> <= Bin >>,
                             {add(From, Rows, Acc), C0 + byte_size(Bin) div 16}
                     end, {#{}, 0}, Inbox),
    {finish(Out), Count, S};

run_step(msf_resolve, Args, Inbox, S = #st{k = K, n = N, scheme = Sch}) ->
    First = maps:get(first, Args, false),
    Replies = [{C, GP} || {_, Bin} <- Inbox, <<C:64, GP:64>> <= Bin],
    Own = fun(V) -> dga_partition:owner(V, K, Sch, N) end,
    {T, F, Out, Asks} =
        lists:foldl(
          fun({C, GP}, {T0, F0, O0, N0}) ->
                  {P, W, A, B} = map_get(C, T0),
                  case First of
                      true when GP =:= C, C < P ->          % mutual pair: smaller label is root
                          {T0#{C => {C, W, A, B}}, F0, O0, N0};
                      true ->                                % non-root: its chosen edge is in F
                          {T0, [{W, A, B} | F0], add(Own(P), <<P:64, C:64>>, O0), N0 + 1};
                      false when GP =/= P ->                 % pointer jumping
                          {T0#{C => {GP, W, A, B}}, F0, add(Own(GP), <<GP:64, C:64>>, O0), N0 + 1};
                      false ->
                          {T0, F0, O0, N0}
                  end
          end, {S#st.table, S#st.forest, #{}, 0}, Replies),
    {finish(Out), Asks, S#st{table = T, forest = F}};

run_step(msf_relabel_ask, _Args, _Inbox, S = #st{comp = Comp, k = K, n = N, scheme = Sch}) ->
    Need = labels_in_use(S#st.medges, Comp, #{}),
    Out = maps:fold(fun(Lb, _, Acc) -> add(dga_partition:owner(Lb, K, Sch, N), <<Lb:64, Lb:64>>, Acc) end,
                    #{}, Need),
    {finish(Out), map_size(Need), S}.

%% ------------------------------------------------------------------ helpers

add(D, Bin, Acc) -> maps:update_with(D, fun(L) -> [Bin | L] end, [Bin], Acc).

finish(Out) -> [{D, iolist_to_binary(lists:reverse(L))} || {D, L} <- lists:sort(maps:to_list(Out))].

apply_labels(<<G:64, Lb:64, R/binary>>, Lab, G2L) ->
    I = map_get(G, G2L) + 1,
    case Lb < atomics:get(Lab, I) of
        true -> atomics:put(Lab, I, Lb);
        false -> ok
    end,
    apply_labels(R, Lab, G2L);
apply_labels(<<>>, _, _) -> ok.

copy(I, NO, _Lab, _New) when I > NO -> ok;
copy(I, NO, Lab, New) -> atomics:put(New, I, atomics:get(Lab, I)), copy(I + 1, NO, Lab, New).

%% one synchronous (Jacobi) min-label sweep: New[s] = min(New[s], Lab[d]) over edges s -> d
sweep(<<Sl:32, Dl:32, R/binary>>, Lab, New) ->
    Ld = atomics:get(Lab, Dl + 1),
    case Ld < atomics:get(New, Sl + 1) of
        true -> atomics:put(New, Sl + 1, Ld);
        false -> ok
    end,
    sweep(R, Lab, New);
sweep(<<>>, _, _) -> ok.

changed(I, NO, _Lab, _New, Acc) when I > NO -> lists:reverse(Acc);
changed(I, NO, Lab, New, Acc) ->
    Nw = atomics:get(New, I),
    case Nw < atomics:get(Lab, I) of
        true -> atomics:put(Lab, I, Nw), changed(I + 1, NO, Lab, New, [I - 1 | Acc]);
        false -> changed(I + 1, NO, Lab, New, Acc)
    end.

relabel(I, L, _Comp, _M) when I > L -> ok;
relabel(I, L, Comp, M) ->
    case maps:find(atomics:get(Comp, I), M) of
        {ok, R} -> atomics:put(Comp, I, R);
        _ -> ok
    end,
    relabel(I + 1, L, Comp, M).

%% Drop internal edges; the first edge seen per component is its cheapest (edges are sorted).
scan(<<W:32, A:32, B:32, Sl:32, Dl:32, R/binary>>, Comp, Kept, Seen) ->
    CU = atomics:get(Comp, Sl + 1),
    CX = atomics:get(Comp, Dl + 1),
    case CU =:= CX of
        true -> scan(R, Comp, Kept, Seen);
        false ->
            Seen1 = case Seen of
                        #{CU := _} -> Seen;
                        _ -> Seen#{CU => {W, A, B, CX}}
                    end,
            scan(R, Comp, <<Kept/binary, W:32, A:32, B:32, Sl:32, Dl:32>>, Seen1)
    end;
scan(<<>>, _, Kept, Seen) -> {Kept, Seen}.

fold_cands(<<C:64, W:64, A:64, B:64, D:64, R/binary>>, T) ->
    T1 = case T of
             #{C := {_, W0, A0, B0}} when {W0, A0, B0} =< {W, A, B} -> T;
             _ -> T#{C => {D, W, A, B}}
         end,
    fold_cands(R, T1);
fold_cands(<<>>, T) -> T.

parent_of(X, T) ->
    case T of
        #{X := {P, _, _, _}} -> P;
        _ -> X
    end.

labels_in_use(<<_:96, Sl:32, Dl:32, R/binary>>, Comp, Acc) ->
    labels_in_use(R, Comp, Acc#{atomics:get(Comp, Sl + 1) => [], atomics:get(Comp, Dl + 1) => []});
labels_in_use(<<>>, _, Acc) -> Acc.

%% @doc CC: {cc, <<Gid:64, Label:64>>...} for owned vertices; MSF: {msf, [{W, A, B}]}.
collect_result(S = #st{algo = cc, lab = Lab, gids = Gids}) ->
    {cc, << <<(element(I, Gids)):64, (atomics:get(Lab, I)):64>> || I <- lists:seq(1, S#st.no) >>};
collect_result(#st{algo = msf, forest = F}) ->
    {msf, F}.
