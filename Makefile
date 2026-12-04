# One-command entry points. Python via uv (pinned in .python-version / uv.lock),
# Erlang/OTP 27+ and rebar3 on PATH (OTP_BIN below is added if it exists).
OTP_BIN ?= $(HOME)/.local/otp/OTP-27.2/bin
export PATH := $(OTP_BIN):$(HOME)/.local/bin:$(PATH)
UV  ?= uv
DGA  = $(UV) run dga
EXPERIMENTS = size skew disconnected straggler workers vertex_cost

.PHONY: setup compile test test-py test-erl test-fast bench bench-quick analyze report slides-data clean distclean help $(addprefix bench-,$(EXPERIMENTS))

help:
	@echo "make setup        install Python deps (uv sync) and compile the Erlang app"
	@echo "make test         pytest (oracle, simulator, Ray, Erlang) + EUnit"
	@echo "make bench-<exp>  run one experiment: $(EXPERIMENTS)"
	@echo "make bench        run every experiment;  make bench-quick: smallest sizes, 1 repeat"
	@echo "make analyze      tables + plots for every results/<exp>/"
	@echo "make report       analyze, then build docs/report/report.pdf"
	@echo "make slides-data  refresh the data behind the results slides (viz/results)"

setup:
	$(UV) sync
	cd erlang && rebar3 compile

compile:
	cd erlang && rebar3 compile

test: test-erl test-py

test-py: compile
	$(UV) run pytest

test-fast:
	$(UV) run pytest --ignore tests/test_runtimes.py

test-erl:
	cd erlang && rebar3 eunit

bench-%: compile
	$(DGA) bench experiments/$*.toml

bench: $(addprefix bench-,$(EXPERIMENTS))

bench-quick: compile
	for e in $(EXPERIMENTS); do $(DGA) bench experiments/$$e.toml --quick --results results-quick || exit 1; done

analyze:
	$(DGA) analyze $(wildcard results/*/) --out results/analysis

report: analyze
	cd docs/report && latexmk -pdf -interaction=nonstopmode -halt-on-error report.tex

# results slides (viz/results): re-export the tables after `make analyze` or a planck run
slides-data:
	uv run python viz/results/build_data.py
	node viz/results/test/smoke.js

clean:
	rm -rf results-quick .pytest_cache
	cd erlang && rebar3 clean

distclean: clean
	rm -rf data erlang/_build .venv
