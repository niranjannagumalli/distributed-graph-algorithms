%% @doc Top-level supervisor. Its only child is dga_worker_sup, which holds the
%% per-run worker processes. Every node that hosts workers runs this application.
-module(dga_sup).
-behaviour(supervisor).
-export([start_link/0, init/1]).

start_link() -> supervisor:start_link({local, ?MODULE}, ?MODULE, []).

init([]) ->
    WorkerSup = #{id => dga_worker_sup,
                  start => {dga_worker_sup, start_link, []},
                  restart => permanent, shutdown => infinity, type => supervisor},
    {ok, {#{strategy => one_for_one, intensity => 5, period => 10}, [WorkerSup]}}.
