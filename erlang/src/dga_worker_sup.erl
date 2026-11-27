%% @doc Dynamic supervisor for BSP workers (simple_one_for_one).
%%
%% Workers are `temporary': a crashed worker is NOT restarted. Its partition state
%% (labels, component records, buffered messages of the current superstep) would be lost,
%% so a fresh worker could not rejoin the round consistently. Instead the coordinator
%% monitors every worker and aborts the run when one dies. Recovery would need
%% checkpointing at barriers (as in Pregel), which is out of scope.
-module(dga_worker_sup).
-behaviour(supervisor).
-export([start_link/0, init/1, start_worker/2]).

start_link() -> supervisor:start_link({local, ?MODULE}, ?MODULE, []).

%% Start a worker on Node (which must be running the dga application).
start_worker(Node, Args) -> supervisor:start_child({?MODULE, Node}, [Args]).

init([]) ->
    Child = #{id => dga_worker, start => {dga_worker, start_link, []},
              restart => temporary, shutdown => 5000, type => worker},
    {ok, {#{strategy => simple_one_for_one, intensity => 0, period => 1}, [Child]}}.
