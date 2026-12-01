%% @doc Vertex partitioning. Must stay bit-identical with python/dga/partition.py.
%%
%%   hash : H0 = (V * 2654435761) mod 2^32, H = H0 xor (H0 >> 16), owner = H mod K
%%   block: owner = V div ceil(N / K)
%%   edge : contiguous ranges cut so every worker holds about 2M/K directed edges. resolve/4
%%          turns the atom into {edge, Starts} (K+1 range starts); owner = binary search.
-module(dga_partition).
-export([owner/4, owned_vertices/4, split/4, resolve/4, resolve/5, edge_starts/3,
         edge_starts/4]).

%% @doc Scheme atom -> what owner/4 takes. Only `edge' needs the graph (its degrees).
%% C is the edge scheme's per-vertex cost (see edge_starts/4).
resolve(Edges, K, Scheme, N) -> resolve(Edges, K, Scheme, N, 0).
resolve(Edges, K, edge, N, C) -> {edge, edge_starts(Edges, K, N, C)};
resolve(_Edges, _K, Scheme, _N, _C) when Scheme =:= hash; Scheme =:= block -> Scheme.

%% @doc K+1 range starts for the `edge' scheme, as a tuple. Same rule as
%% python/dga/partition.py edge_starts: every vertex weighs deg + C; with P(B) = total weight
%% of the vertices < B, cut I goes to the vertex boundary B whose P(B) is closest to
%% T = (I * P(N)) div K (ties to the lower B), then cuts are forced strictly increasing
%% when N >= K.
edge_starts(Edges, K, N) -> edge_starts(Edges, K, N, 0).
edge_starts(Edges, K, N, C) ->
    Deg = degrees(Edges, N),
    Total = 2 * (byte_size(Edges) div 12) + C * N,
    Targets = [I * Total div K || I <- lists:seq(1, K - 1)],
    Cuts = cuts(Targets, 1, K, N, 0, 0, 0, {Deg, C}, []),
    list_to_tuple([0 | Cuts] ++ [N]).

%% weight of vertex V
wt({Deg, C}, V) -> counters:get(Deg, V + 1) + C.

degrees(Edges, N) ->
    C = counters:new(max(N, 1), []),
    count(Edges, C),
    C.

count(<<U:32, V:32, _:32, Rest/binary>>, C) ->
    counters:add(C, U + 1, 1),
    counters:add(C, V + 1, 1),
    count(Rest, C);
count(<<>>, _) -> ok.

%% Walk vertex boundaries B with PB = P(B); targets are non-decreasing so the walk never
%% goes back. Prev is the previous cut.
cuts([], _I, _K, _N, _B, _PB, _Prev, _Deg, Acc) -> lists:reverse(Acc);
cuts([T | Ts], I, K, N, B, PB, Prev, Deg, Acc) when PB < T ->
    cuts([T | Ts], I, K, N, B + 1, PB + wt(Deg, B), Prev, Deg, Acc);
cuts([T | Ts], I, K, N, B, PB, Prev, Deg, Acc) ->
    Best = case B > 0 andalso T - (PB - wt(Deg, B - 1)) =< PB - T of
               true -> B - 1;
               false -> B
           end,
    C0 = min(max(Best, Prev + 1), N - (K - I)),
    C = min(max(C0, Prev), N),
    cuts(Ts, I + 1, K, N, B, PB, C, Deg, [C | Acc]).

owner(V, K, hash, _N) ->
    H0 = (V * 2654435761) band 16#FFFFFFFF,
    (H0 bxor (H0 bsr 16)) rem K;
owner(V, K, block, N) ->
    V div block_size(N, K);
owner(V, K, {edge, Starts}, _N) ->
    bsearch(V, Starts, 0, K).

%% Largest I with element(I+1, Starts) =< V; invariant Starts[Lo] =< V < Starts[Hi].
bsearch(_V, _Starts, Lo, Hi) when Hi - Lo =< 1 -> Lo;
bsearch(V, Starts, Lo, Hi) ->
    Mid = (Lo + Hi) div 2,
    case element(Mid + 1, Starts) =< V of
        true -> bsearch(V, Starts, Mid, Hi);
        false -> bsearch(V, Starts, Lo, Mid)
    end.

block_size(N, K) -> max(1, (N + K - 1) div K).

%% @doc Sorted list of the vertex ids owned by worker Wid.
owned_vertices(Wid, K, block, N) ->
    S = block_size(N, K),
    Lo = Wid * S,
    Hi = min(N, (Wid + 1) * S) - 1,
    case Hi >= Lo of
        true -> lists:seq(Lo, Hi);
        false -> []                       % more workers than blocks
    end;
owned_vertices(Wid, _K, {edge, Starts}, _N) ->
    lists:seq(element(Wid + 1, Starts), element(Wid + 2, Starts) - 1);
owned_vertices(Wid, K, hash, N) ->
    [V || V <- lists:seq(0, N - 1), owner(V, K, hash, N) =:= Wid].

%% @doc Split the edge binary into K per-worker binaries of directed 12-byte records
%% <<Src:32, Dst:32, W:32>> with Src owned by that worker. A cut edge goes to both owners;
%% an edge inside one partition goes to its owner twice (once per direction).
split(Edges, K, Scheme, N) ->
    Accs = split(Edges, K, Scheme, N, erlang:make_tuple(K, [])),
    [iolist_to_binary(lists:reverse(element(I, Accs))) || I <- lists:seq(1, K)].

split(<<U:32, V:32, W:32, Rest/binary>>, K, Scheme, N, Accs) ->
    OU = owner(U, K, Scheme, N) + 1,
    OV = owner(V, K, Scheme, N) + 1,
    A1 = setelement(OU, Accs, [<<U:32, V:32, W:32>> | element(OU, Accs)]),
    A2 = setelement(OV, A1, [<<V:32, U:32, W:32>> | element(OV, A1)]),
    split(Rest, K, Scheme, N, A2);
split(<<>>, _K, _Scheme, _N, Accs) ->
    Accs.
