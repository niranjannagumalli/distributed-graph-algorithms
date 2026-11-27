%% @doc Graph file reader and output writers (formats: docs/formats.md).
%%
%% Edges are kept in one compact binary of 12-byte records <<U:32, V:32, W:32>>
%% (unsigned, big-endian) instead of a list of tuples: about 12 bytes per edge
%% rather than ~80, and it can be walked with binary pattern matching.
-module(dga_graph).
-export([read/1, parse/1, write_cc/3, write_msf/2]).

-define(REC, 12).

%% @doc Read a graph file. Returns {N, M, EdgesBin}.
read(Path) ->
    {ok, Bin} = file:read_file(Path),
    parse(Bin).

parse(Bin) ->
    {Header, Body} = header(Bin),
    [N, M] = [binary_to_integer(X) || X <- binary:split(Header, [<<" ">>, <<"\t">>], [global, trim_all])],
    Edges = edges(skip_ws(Body), <<>>),
    Got = byte_size(Edges) div ?REC,
    Got =:= M orelse error({edge_count_mismatch, M, Got}),
    {N, M, Edges}.

%% Skip comment / blank lines; return the "<n> <m>" line and the rest.
header(Bin) ->
    case binary:split(Bin, <<"\n">>) of
        [Line, Rest] -> header_line(string:trim(Line), Rest);
        [Line] -> header_line(string:trim(Line), <<>>)
    end.

header_line(<<>>, Rest) -> header(Rest);
header_line(<<"#", _/binary>>, Rest) -> header(Rest);
header_line(Line, Rest) -> {Line, Rest}.

edges(<<>>, Acc) -> Acc;
edges(Bin, Acc) ->
    {U, R1} = int(Bin, 0),
    {V, R2} = int(skip_ws(R1), 0),
    {W, R3} = int(skip_ws(R2), 0),
    edges(skip_ws(R3), <<Acc/binary, U:32, V:32, W:32>>).

int(<<C, R/binary>>, N) when C >= $0, C =< $9 -> int(R, N * 10 + (C - $0));
int(R, N) -> {N, R}.

skip_ws(<<C, R/binary>>) when C =:= $\s; C =:= $\n; C =:= $\r; C =:= $\t -> skip_ws(R);
skip_ws(R) -> R.

%% @doc Write CC labels: line i = label of vertex i. Labels is an atomics ref of size N.
write_cc(Path, N, Labels) ->
    ok = filelib:ensure_dir(Path),
    {ok, F} = file:open(Path, [write, raw, binary, delayed_write]),
    write_labels(F, 1, N, Labels, []),
    ok = file:close(F).

write_labels(F, I, N, _L, Acc) when I > N -> ok = file:write(F, lists:reverse(Acc));
write_labels(F, I, N, L, Acc) when length(Acc) >= 4096 ->
    ok = file:write(F, lists:reverse(Acc)),
    write_labels(F, I, N, L, []);
write_labels(F, I, N, L, Acc) ->
    write_labels(F, I + 1, N, L, [[integer_to_binary(atomics:get(L, I)), $\n] | Acc]).

%% @doc Write MSF edges [{W, A, B}] sorted by (W, A, B) as "A B W" lines.
write_msf(Path, Edges) ->
    ok = filelib:ensure_dir(Path),
    Lines = [[integer_to_binary(A), $\s, integer_to_binary(B), $\s, integer_to_binary(W), $\n]
             || {W, A, B} <- lists:sort(Edges)],
    ok = file:write_file(Path, Lines).
