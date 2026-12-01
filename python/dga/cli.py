"""Command line: `dga <command> ...` (run `dga -h`)."""

from __future__ import annotations

import argparse
import sys


def _straggler(args):
    if args.delay_ms and args.delay_ms > 0:
        return {"worker": args.straggler, "delay_ms": float(args.delay_ms)}
    return None


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="dga", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    from . import generate
    generate.add_args(sub.add_parser("gen", help="generate a seeded graph"))

    o = sub.add_parser("oracle", help="write the sequential reference answer")
    o.add_argument("algo", choices=["cc", "msf"])
    o.add_argument("graph")
    o.add_argument("-o", "--out", required=True)

    c = sub.add_parser("check", help="check an implementation's output against the oracle")
    c.add_argument("algo", choices=["cc", "msf"])
    c.add_argument("graph")
    c.add_argument("output")
    c.add_argument("--no-cache", action="store_true")

    r = sub.add_parser("run", help="run the simulator or the Ray implementation")
    r.add_argument("impl", choices=["sim", "ray"])
    r.add_argument("algo", choices=["cc", "msf"])
    r.add_argument("graph")
    r.add_argument("-k", "--workers", type=int, default=4)
    r.add_argument("-p", "--partitioner", choices=["hash", "block", "edge"], default="hash")
    r.add_argument("--vertex-cost", type=int, default=0,
                   help="edge partitioner: each vertex weighs degree + this (0 = edges only)")
    r.add_argument("--straggler", type=int, default=0, help="worker id to delay")
    r.add_argument("--delay-ms", type=float, default=0.0, help="delay per superstep (0 = off)")
    r.add_argument("-o", "--out", help="output file (labels or forest edges)")
    r.add_argument("--metrics", help="append the metrics record to this JSONL file")
    r.add_argument("--no-native-bytes", action="store_true")
    r.add_argument("--check", action="store_true", help="check the output against the oracle")

    v = sub.add_parser("validate", help="validate metrics JSONL files against the schema")
    v.add_argument("files", nargs="+")

    b = sub.add_parser("bench", help="run an experiment config (experiments/*.toml)")
    b.add_argument("config")
    b.add_argument("--impls", help="comma-separated subset, e.g. ray,erlang")
    b.add_argument("--quick", action="store_true", help="1 repeat, no warm-up, smallest sizes only")
    b.add_argument("--results", default="results")

    a = sub.add_parser("analyze", help="tables and plots from results/<experiment>/metrics.jsonl")
    a.add_argument("dirs", nargs="+")
    a.add_argument("--out", default=None)

    args = p.parse_args(argv)

    if args.cmd == "gen":
        generate.main(args)
    elif args.cmd == "oracle":
        from . import oracle
        from .graphio import read_graph, write_cc, write_msf
        g = read_graph(args.graph)
        if args.algo == "cc":
            write_cc(args.out, oracle.cc(g))
        else:
            write_msf(args.out, *oracle.msf(g))
    elif args.cmd == "check":
        from .check import check
        res = check(args.graph, args.algo, args.output, use_cache=not args.no_cache)
        print(("PASS " if res.ok else "FAIL ") + res.message)
        return 0 if res.ok else 1
    elif args.cmd == "run":
        from .runner import run
        rec, output = run(args.impl, args.graph, args.algo, args.workers, args.partitioner,
                          _straggler(args), args.out, args.metrics,
                          native_bytes=not args.no_native_bytes, vertex_cost=args.vertex_cost)
        t = rec["timings"]
        print(f"{args.impl} {args.algo} k={args.workers}: supersteps={rec['supersteps']} "
              f"phases={rec['phases']} algo={t['algo_s']:.3f}s partition={t['partition_s']:.3f}s "
              f"result={rec['result']}")
        if args.check:
            from .check import check
            res = check(args.graph, args.algo, output)
            print(("PASS " if res.ok else "FAIL ") + res.message)
            return 0 if res.ok else 1
    elif args.cmd == "validate":
        from .metrics import validate_file
        for f in args.files:
            print(f"{f}: {validate_file(f)} valid records")
    elif args.cmd == "bench":
        from .bench import main as bench_main
        return bench_main(args)
    elif args.cmd == "analyze":
        from .analyze import main as analyze_main
        return analyze_main(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
