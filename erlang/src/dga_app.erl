%% @doc Application callback: starts the top-level supervisor.
-module(dga_app).
-behaviour(application).
-export([start/2, stop/1]).

start(_Type, _Args) -> dga_sup:start_link().

stop(_State) -> ok.
