%% @doc Vertex partitioning. Must stay bit-identical with python/dga/partition.py.
%%
%%   hash : H0 = (V * 2654435761) mod 2^32, H = H0 xor (H0 >> 16), owner = H mod K
%%   block: owner = V div ceil(N / K)
-module(dga_partition).
-export([owner/4, owned_vertices/4, split/4]).

owner(V, K, hash, _N) ->
    H0 = (V * 2654435761) band 16#FFFFFFFF,
    (H0 bxor (H0 bsr 16)) rem K;
owner(V, K, block, N) ->
    V div block_size(N, K).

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
