"""Metrics -> tables and plots.  `dga analyze results/size results/skew ... --out results/analysis`

Every figure answers one row of the proposal's "Measurements and expected findings" table.
Repeats are summarised by the median, with the min-max range shown as error bars.
Each figure also has a CSV/Markdown table with the same numbers in <out>/tables/.
"""

from __future__ import annotations

from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402

from .metrics import derive, load_jsonl  # noqa: E402

# Categorical palette (validated for CVD separation); identity is also carried by marker/linestyle.
IMPL_COLOR = {"ray": "#257de0", "erlang": "#f47230", "sim": "#00b894"}
IMPL_MARK = {"ray": "o", "erlang": "s", "sim": "^"}
ALGO_STYLE = {"cc": "-", "msf": "--"}
INK, INK2, GRID = "#191919", "#666666", "#e5e5e5"

plt.rcParams.update({
    "font.size": 9, "axes.titlesize": 9.5, "axes.labelsize": 9, "legend.fontsize": 8,
    "axes.edgecolor": INK2, "axes.labelcolor": INK, "xtick.color": INK2, "ytick.color": INK2,
    "axes.grid": True, "grid.color": GRID, "grid.linewidth": 0.6, "axes.axisbelow": True,
    "axes.spines.top": False, "axes.spines.right": False, "lines.linewidth": 2,
    "lines.markersize": 5.5, "legend.frameon": False, "savefig.bbox": "tight", "figure.dpi": 150,
})


def load(dirs) -> tuple[pd.DataFrame, list[dict]]:
    recs = []
    for d in dirs:
        p = Path(d) / "metrics.jsonl"
        if p.exists():
            recs += load_jsonl(p)
    rows = [derive(r) for r in recs]
    df = pd.DataFrame(rows)
    if not df.empty:
        df["part"] = [part_label(r) for r in recs]
    return df, recs


# partitioner as shown in tables and figures: the edge scheme with a vertex cost is "edge-w"
PARTS = ("hash", "block", "edge", "edge-w")


def part_label(rec: dict) -> str:
    if rec["partitioner"] == "edge" and rec.get("vertex_cost", 0) > 0:
        return "edge-w"
    return rec["partitioner"]


def med(df: pd.DataFrame, keys, cols) -> pd.DataFrame:
    g = df.groupby(keys, dropna=False)[cols]
    out = g.median()
    lo, hi = g.min(), g.max()
    for c in cols:
        out[c + "_lo"], out[c + "_hi"] = lo[c], hi[c]
    return out.reset_index()


def save(fig, out: Path, name: str):
    (out / "figures").mkdir(parents=True, exist_ok=True)
    fig.savefig(out / "figures" / f"{name}.pdf")
    fig.savefig(out / "figures" / f"{name}.png")
    plt.close(fig)


def table(df: pd.DataFrame, out: Path, name: str):
    (out / "tables").mkdir(parents=True, exist_ok=True)
    df.to_csv(out / "tables" / f"{name}.csv", index=False)
    with open(out / "tables" / f"{name}.md", "w") as f:
        f.write(df.to_markdown(index=False, floatfmt=".4g") if _has_tabulate() else df.to_string(index=False))


def _has_tabulate():
    try:
        import tabulate  # noqa: F401
        return True
    except ImportError:
        return False


def legend_below(fig, ax, ncol=4):
    """One shared legend under the panels, so it never covers data."""
    h, lab = ax.get_legend_handles_labels()
    fig.legend(h, lab, loc="upper center", bbox_to_anchor=(0.5, -0.03), ncol=ncol, handlelength=3.2)


def errbar(ax, x, d, col, **kw):
    y = d[col].to_numpy()
    yerr = np.vstack([y - d[col + "_lo"].to_numpy(), d[col + "_hi"].to_numpy() - y])
    ax.errorbar(x, y, yerr=yerr, capsize=2, elinewidth=1, **kw)


def label(impl, algo=None):
    name = {"ray": "Ray", "erlang": "Erlang", "sim": "Simulator"}[impl]
    return f"{name} {algo.upper()}" if algo else name


# ------------------------------------------------------------------ experiments

def fig_size(df, out):
    d = df[df.experiment == "size"].copy()
    if d.empty:
        return
    d["graph_kind"] = d.family
    cols = ["algo_s", "partition_s", "load_s", "setup_s", "supersteps", "phases", "messages", "bytes",
            "native_bytes", "rounds_wall_s"]
    s = med(d, ["graph_kind", "algo", "impl", "m", "n"], cols).sort_values(["graph_kind", "algo", "impl", "m"])
    table(s[["graph_kind", "algo", "impl", "n", "m", "load_s", "partition_s", "setup_s", "algo_s",
             "supersteps", "phases", "messages", "bytes", "native_bytes"]], out, "size")

    fig, axes = plt.subplots(1, 2, figsize=(7.2, 2.9), sharey=True)
    for ax, algo in zip(axes, ["cc", "msf"]):
        for impl in ("ray", "erlang"):
            x = s[(s.algo == algo) & (s.impl == impl) & (s.graph_kind == "er")]
            if x.empty:
                continue
            errbar(ax, x.m, x, "algo_s", color=IMPL_COLOR[impl], marker=IMPL_MARK[impl],
                   label=f"{label(impl)}: algorithm")
            ax.plot(x.m, x.partition_s, color=IMPL_COLOR[impl], marker=IMPL_MARK[impl], ls=":",
                    lw=1.5, mfc="white", label=f"{label(impl)}: partitioning")
        ax.set_xscale("log"), ax.set_yscale("log")
        ax.set_title(f"{algo.upper()}: Erdős–Rényi, avg degree 8, k = 8")
        ax.set_xlabel("edges m")
    axes[0].set_ylabel("time (s)")
    legend_below(fig, axes[0])
    save(fig, out, "size_runtime")

    fig, axes = plt.subplots(1, 2, figsize=(7.2, 2.7))
    for kind, mk in (("er", "o"), ("grid", "D")):
        x = s[(s.algo == "cc") & (s.impl == s.impl.iloc[0]) & (s.graph_kind == kind)]
        axes[0].plot(x.m, x.supersteps, marker=mk, color=IMPL_COLOR["ray" if kind == "er" else "erlang"],
                     label={"er": "Erdős–Rényi (small diameter)", "grid": "grid (diameter ≈ 2√n)"}[kind])
        y = s[(s.algo == "msf") & (s.impl == s.impl.iloc[0]) & (s.graph_kind == kind)]
        axes[1].plot(y.m, y.phases, marker=mk, color=IMPL_COLOR["ray" if kind == "er" else "erlang"],
                     label={"er": "Erdős–Rényi", "grid": "grid"}[kind])
    er = s[(s.algo == "msf") & (s.impl == s.impl.iloc[0]) & (s.graph_kind == "er")].sort_values("m")
    if not er.empty:
        axes[1].plot(er.m, np.floor(np.log2(er.n)), color=INK2, ls=":", lw=1.2,
                     label="⌊log₂ n⌋ bound (ER)")
    for ax in axes:
        ax.set_xscale("log"), ax.set_xlabel("edges m")
    axes[0].set_yscale("log")
    axes[0].set_ylabel("CC supersteps (rounds)"), axes[1].set_ylabel("Borůvka phases")
    axes[0].set_title("CC rounds follow the diameter"), axes[1].set_title("MSF phases stay O(log n)")
    axes[0].legend(), axes[1].legend()
    save(fig, out, "size_rounds")

    # Ray vs Erlang: per-superstep cost (identical messages, different runtime)
    fig, axes = plt.subplots(1, 2, figsize=(7.2, 2.7))
    for impl in ("ray", "erlang"):
        for algo in ("cc", "msf"):
            x = s[(s.algo == algo) & (s.impl == impl) & (s.graph_kind == "er")]
            if x.empty:
                continue
            axes[0].plot(x.m, 1e3 * x.algo_s / x.supersteps, color=IMPL_COLOR[impl], marker=IMPL_MARK[impl],
                         ls=ALGO_STYLE[algo], label=label(impl, algo))
            axes[1].plot(x.m, x.native_bytes / x.bytes.replace(0, np.nan), color=IMPL_COLOR[impl],
                         marker=IMPL_MARK[impl], ls=ALGO_STYLE[algo], label=label(impl, algo))
    axes[0].set_xscale("log"), axes[0].set_yscale("log"), axes[1].set_xscale("log")
    axes[0].set_xlabel("edges m"), axes[1].set_xlabel("edges m")
    axes[0].set_ylabel("ms per superstep"), axes[1].set_ylabel("serialized / payload bytes")
    axes[0].set_title("Time per superstep (same messages)"), axes[1].set_title("Serialization overhead")
    legend_below(fig, axes[0])
    save(fig, out, "ray_vs_erlang")


def fig_skew(df, recs, out):
    d = df[df.experiment == "skew"]
    if d.empty:
        return
    cols = ["algo_s", "compute_max_mean", "messages_max_mean", "edges_max_mean",
            "vertices_max_mean", "supersteps"]
    d = d.assign(size=d["g_m"] if "g_m" in d else d["m"])   # configured size (BA's actual m differs)
    s = med(d, ["graph_id", "family", "size", "algo", "impl", "part", "vertex_cost"], cols)
    s["part"] = pd.Categorical(s["part"], [p for p in PARTS if p in set(s["part"])], ordered=True)
    s = s.sort_values(["graph_id", "algo", "impl", "part"])
    table(s[["graph_id", "algo", "impl", "part", "vertex_cost", "algo_s", "compute_max_mean",
             "edges_max_mean", "vertices_max_mean", "messages_max_mean", "supersteps"]]
          .rename(columns={"part": "partitioner"}), out, "skew")
    parts = list(s["part"].cat.categories)

    # one row per case, one column per partitioner (compute max/mean), and the gain of edge-w
    w = s.pivot_table(index=["graph_id", "algo", "impl"], columns="part", values="compute_max_mean",
                      observed=True)[parts].reset_index()
    w.columns.name = None
    if {"edge", "edge-w"} <= set(parts):
        w["edge_to_edge_w"] = [f"{100 * (b / a - 1):+.0f}%" for a, b in zip(w["edge"], w["edge-w"])]
    table(w, out, "skew_compare")

    big = s["size"].max()
    s = s[s["size"] == big]
    fams = [f for f in ("er", "ba", "rmat") if f in set(s.family)]
    groups = [(f, p) for f in fams for p in parts]
    wide = len(groups) > 6                       # three or more partitioners: one panel per row
    fig, axes = plt.subplots(2 if wide else 1, 1 if wide else 2,
                             figsize=(7.2, 5.4 if wide else 2.8), sharey=True)
    if wide:
        fig.subplots_adjust(hspace=0.6)          # room for the two-line tick labels
    for ax, algo in zip(axes, ["cc", "msf"]):
        xs = np.arange(len(groups))
        wdt = 0.38
        for j, impl in enumerate(("ray", "erlang")):
            vals = []
            for f, p in groups:
                r = s[(s.family == f) & (s.part == p) & (s.algo == algo) & (s.impl == impl)]
                vals.append(r.compute_max_mean.iloc[0] if len(r) else np.nan)
            ax.bar(xs + (j - 0.5) * (wdt + 0.02), vals, wdt, color=IMPL_COLOR[impl], label=label(impl))
        ex = [s[(s.family == f) & (s.part == p) & (s.algo == algo)].edges_max_mean.max() for f, p in groups]
        ax.scatter(xs, ex, marker="_", s=250, color=INK, zorder=3, label="edges max/mean")
        ax.set_xticks(xs, [f"{f.upper()}\n{p}" for f, p in groups])
        ax.axhline(1, color=INK2, lw=0.8)
        ax.set_title(f"{algo.upper()}: m = {big:.0e}, k = 8")
    axes[0].set_ylabel("max / mean over workers")
    legend_below(fig, axes[0], 3)
    save(fig, out, "skew_balance")

    fig_skew_runtime(d[d["size"] == big], parts, out)

    # per-worker view for the skewed graph, one panel per partitioner
    pick = [r for r in recs if r.get("tags", {}).get("experiment") == "skew"
            and r["tags"].get("g_m", r["m"]) == big
            and r["tags"]["family"] == "rmat" and r["algo"] == "cc" and r["tags"]["repeat"] == 0]
    if pick:
        pparts = [p for p in PARTS if any(part_label(x) == p for x in pick)]
        ncol = 2 if len(pparts) == 4 else len(pparts)
        nrow = -(-len(pparts) // ncol)
        fig, axes = plt.subplots(nrow, ncol, figsize=(3.6 * ncol, 2.6 * nrow), sharey=True,
                                 squeeze=False)
        if nrow > 1:
            fig.subplots_adjust(hspace=0.55)
        axes = axes.ravel()
        for ax, part in zip(axes, pparts):
            for j, impl in enumerate(("ray", "erlang")):
                r = [x for x in pick if part_label(x) == part and x["impl"] == impl]
                if not r:
                    continue
                r = r[0]
                k = r["workers"]
                comp = np.array([sum(st["compute_s"][w] for st in r["steps"]) for w in range(k)])
                ax.bar(np.arange(k) + (j - 0.5) * 0.4, comp / comp.mean(), 0.38, color=IMPL_COLOR[impl],
                       label=label(impl))
            edges = np.array([w["local_edges"] for w in r["worker_info"]])
            ax.plot(np.arange(k), edges / edges.mean(), color=INK, marker="_", ls="none", ms=14,
                    label="local edges")
            verts = np.array([w["owned_vertices"] for w in r["worker_info"]])
            ax.plot(np.arange(k), verts / verts.mean(), color=INK2, marker=".", ls="none", ms=7,
                    label="owned vertices")
            ax.axhline(1, color=INK2, lw=0.8)
            ax.set_title(f"R-MAT CC, {part} partitioning"), ax.set_xlabel("worker")
        for ax in axes[len(pparts):]:
            ax.set_visible(False)
        axes[0].set_ylabel("relative to mean")
        if nrow > 1:
            axes[ncol].set_ylabel("relative to mean")
        legend_below(fig, axes[0], 4)
        save(fig, out, "skew_per_worker")


def fig_skew_runtime(d, parts, out):
    """Algorithm time of each partitioner relative to hash on the same graph, algorithm and
    runtime: every repeat is divided by hash's median; bars = median, whiskers = min..max."""
    if "hash" not in parts:
        return
    base = d[d.part == "hash"].groupby(["graph_id", "algo", "impl"]).algo_s.median().rename("hash_s")
    d = d.join(base, on=["graph_id", "algo", "impl"])
    d = d.assign(rel=d.algo_s / d.hash_s)
    s = med(d, ["graph_id", "family", "algo", "impl", "part"], ["rel", "algo_s"])
    others = [p for p in parts if p != "hash"]
    t = s[s.part.isin(others)].copy()
    t["part"] = pd.Categorical(t["part"], others, ordered=True)
    table(t.sort_values(["graph_id", "algo", "impl", "part"])[
        ["graph_id", "algo", "impl", "part", "algo_s", "rel", "rel_lo", "rel_hi"]]
          .rename(columns={"part": "partitioner", "rel": "time_vs_hash"}), out, "skew_runtime")

    fams = [f for f in ("er", "ba", "rmat") if f in set(s.family)]
    groups = [(f, p) for f in fams for p in others]
    fig, axes = plt.subplots(2, 1, figsize=(7.2, 5.6), sharey=True)
    fig.subplots_adjust(hspace=0.6)
    xs = np.arange(len(groups))
    wdt = 0.38
    for ax, algo in zip(axes, ["cc", "msf"]):
        for j, impl in enumerate(("ray", "erlang")):
            rows = [s[(s.family == f) & (s.part == p) & (s.algo == algo) & (s.impl == impl)]
                    for f, p in groups]
            y = np.array([r.rel.iloc[0] if len(r) else np.nan for r in rows])
            lo = np.array([r.rel_lo.iloc[0] if len(r) else np.nan for r in rows])
            hi = np.array([r.rel_hi.iloc[0] if len(r) else np.nan for r in rows])
            x = xs + (j - 0.5) * (wdt + 0.02)
            ax.bar(x, y, wdt, color=IMPL_COLOR[impl], label=label(impl))
            ax.errorbar(x, y, yerr=np.vstack([y - lo, hi - y]), fmt="none", ecolor=INK,
                        elinewidth=0.8, capsize=1.5)
            for xi, yi, hii in zip(x, y, hi):
                if np.isfinite(yi):
                    ax.text(xi, hii + 0.03, f"{yi:.2f}", ha="center", va="bottom", fontsize=6,
                            color=INK2)
        ax.axhline(1, color=INK, lw=1, label="hash = 1")
        for b in range(1, len(fams)):               # separate the graph families
            ax.axvline(b * len(others) - 0.5, color=GRID, lw=1)
        ax.set_xticks(xs, [f"{f.upper()}\n{p}" for f, p in groups])
        ax.set_title(f"{algo.upper()}: algorithm time relative to hash (lower is faster)")
        ax.set_ylim(0, None)
    axes[0].set_ylabel("time / hash time")
    axes[1].set_ylabel("time / hash time")
    legend_below(fig, axes[1], 3)
    save(fig, out, "skew_runtime")


def fig_vertex_cost(df, out):
    """Edge partitioner with per-vertex cost c: balance and time against c, hash as reference."""
    d = df[df.experiment == "vertex_cost"]
    if d.empty:
        return
    s = med(d, ["graph_id", "family", "algo", "impl", "part", "vertex_cost"],
            ["compute_max_mean", "algo_s", "edges_max_mean", "vertices_max_mean"])
    s = s.sort_values(["graph_id", "algo", "impl", "part", "vertex_cost"])
    table(s[["graph_id", "algo", "impl", "part", "vertex_cost", "compute_max_mean", "edges_max_mean",
             "vertices_max_mean", "algo_s"]].rename(columns={"part": "partitioner"}), out, "vertex_cost")
    e = s[s.part.isin(["edge", "edge-w"])]
    gids = [g for g in ("skew-rmat-1e6", "skew-ba-1e6") if g in set(s.graph_id)]
    fig, axes = plt.subplots(1, len(gids), figsize=(3.6 * len(gids), 2.8), sharey=True, squeeze=False)
    axes = axes[0]
    for ax, gid in zip(axes, gids):
        for algo in ("cc", "msf"):
            for impl in ("ray", "erlang"):
                x = e[(e.graph_id == gid) & (e.algo == algo) & (e.impl == impl)]
                if x.empty:
                    continue
                ax.plot(x.vertex_cost, x.compute_max_mean, color=IMPL_COLOR[impl], marker=IMPL_MARK[impl],
                        ls=ALGO_STYLE[algo], lw=1.5, label=label(impl, algo))
        h = s[(s.graph_id == gid) & (s.part == "hash")].compute_max_mean.median()
        ax.axhline(h, color=INK, lw=1, ls=":", label="hash (median)")
        ax.set_xscale("symlog", linthresh=2)
        ax.set_xticks(sorted(e.vertex_cost.unique()), [str(c) for c in sorted(e.vertex_cost.unique())])
        ax.set_title(f"{gid}, edge partitioner, k = 8"), ax.set_xlabel("vertex cost c")
    axes[0].set_ylabel("compute max / mean")
    legend_below(fig, axes[0], 3)
    save(fig, out, "vertex_cost")


def fig_disconnected(df, out):
    d = df[df.experiment == "disconnected"]
    if d.empty:
        return
    s = med(d, ["graph_id", "algo", "impl", "n", "m"], ["algo_s", "supersteps", "phases", "messages"])
    table(s, out, "disconnected")
    order = [g for g in ("disc-big-only", "disc-big-plus-small", "disc-small-only") if g in set(s.graph_id)]
    if not order:
        return
    names = {"disc-big-only": "large", "disc-big-plus-small": "large\n+ small",
             "disc-small-only": "small"}
    fig, axes = plt.subplots(1, 3, figsize=(7.2, 2.6))
    xs = np.arange(len(order))
    for j, impl in enumerate(("ray", "erlang")):
        for ax, (algo, col, ttl) in zip(axes, [("cc", "supersteps", "CC supersteps"),
                                               ("msf", "phases", "Borůvka phases"),
                                               ("cc", "algo_s", "CC time (s)")]):
            v = [s[(s.graph_id == g) & (s.algo == algo) & (s.impl == impl)][col].median() for g in order]
            ax.bar(xs + (j - 0.5) * 0.4, v, 0.38, color=IMPL_COLOR[impl], label=label(impl))
            ax.set_xticks(xs, [names[g] for g in order]), ax.set_title(ttl)
    legend_below(fig, axes[0], 2)
    save(fig, out, "disconnected")


def fig_straggler(df, out):
    d = df[df.experiment == "straggler"]
    if d.empty:
        return
    s = med(d, ["graph_id", "m", "algo", "impl", "delay_ms"], ["algo_s", "supersteps", "idle_mean_s"])
    base = s[s.delay_ms == 0].set_index(["graph_id", "algo", "impl"]).algo_s
    s["slowdown_s"] = [r.algo_s - base.get((r.graph_id, r.algo, r.impl), np.nan) for r in s.itertuples()]
    s["predicted_s"] = s.supersteps * s.delay_ms / 1000
    table(s[["graph_id", "algo", "impl", "delay_ms", "supersteps", "algo_s", "slowdown_s", "predicted_s",
             "idle_mean_s"]], out, "straggler")
    big = s[s.m == s.m.max()]
    fig, axes = plt.subplots(1, 2, figsize=(7.2, 2.7))
    for ax, algo in zip(axes, ("cc", "msf")):
        for impl in ("ray", "erlang"):
            x = big[(big.algo == algo) & (big.impl == impl)].sort_values("delay_ms")
            ax.plot(x.delay_ms, x.slowdown_s, color=IMPL_COLOR[impl], marker=IMPL_MARK[impl], label=label(impl))
        x = big[big.algo == algo].sort_values("delay_ms")
        ax.plot(x.delay_ms, x.predicted_s, color=INK2, ls=":", lw=1.5, label="supersteps × delay")
        ss = int(x.supersteps.median()) if len(x) else 0
        ax.set_title(f"{algo.upper()} ({ss} supersteps), worker 0 delayed")
        ax.set_xlabel("injected delay per superstep (ms)")
    axes[0].set_ylabel("slowdown vs no delay (s)")
    legend_below(fig, axes[0], 3)
    save(fig, out, "straggler")


def fig_workers(df, out):
    d = df[df.experiment == "workers"]
    if d.empty:
        return
    s = med(d, ["graph_id", "algo", "impl", "workers"], ["algo_s", "compute_max_s", "messages", "bytes"])
    table(s, out, "workers")
    gids = [g for g in ("er-1e6", "skew-rmat-1e6", "er-1e5") if g in set(s.graph_id)][:2]
    fig, axes = plt.subplots(1, len(gids), figsize=(3.6 * len(gids), 2.7), squeeze=False)
    for ax, gid in zip(axes[0], gids):
        for impl in ("ray", "erlang"):
            for algo in ("cc", "msf"):
                x = s[(s.graph_id == gid) & (s.impl == impl) & (s.algo == algo)].sort_values("workers")
                errbar(ax, x.workers, x, "algo_s", color=IMPL_COLOR[impl], marker=IMPL_MARK[impl],
                       ls=ALGO_STYLE[algo], label=label(impl, algo))
        ax.set_xscale("log", base=2), ax.set_yscale("log")
        ax.set_xticks([1, 2, 4, 8], ["1", "2", "4", "8"])
        ax.set_xlabel("workers k"), ax.set_title(gid)
    axes[0][0].set_ylabel("algorithm time (s)")
    legend_below(fig, axes[0][0])
    save(fig, out, "workers")


def fig_scale(df, out):
    """Worker scaling on a large machine: time and speedup vs k (speedup relative to k = 1)."""
    d = df[df.experiment == "scale"]
    if d.empty:
        return
    s = med(d, ["graph_id", "m", "algo", "impl", "workers"],
            ["algo_s", "compute_max_s", "rounds_wall_s", "supersteps", "messages", "bytes"])
    base = s[s.workers == 1].set_index(["graph_id", "algo", "impl"]).algo_s
    s["speedup"] = [base.get((r.graph_id, r.algo, r.impl), np.nan) / r.algo_s for r in s.itertuples()]
    s["efficiency"] = s.speedup / s.workers
    table(s[["graph_id", "algo", "impl", "workers", "supersteps", "algo_s", "speedup", "efficiency",
             "compute_max_s", "messages", "bytes"]], out, "scale")
    gids = [g for g in ("er-1e7", "skew-rmat-1e7", "er-1e6") if g in set(s.graph_id)][:2]
    ks = sorted(set(s.workers))
    fig, axes = plt.subplots(2, len(gids), figsize=(3.6 * len(gids), 5.0), squeeze=False)
    for j, gid in enumerate(gids):
        for impl in ("ray", "erlang"):
            for algo in ("cc", "msf"):
                x = s[(s.graph_id == gid) & (s.impl == impl) & (s.algo == algo)].sort_values("workers")
                kw = dict(color=IMPL_COLOR[impl], marker=IMPL_MARK[impl], ls=ALGO_STYLE[algo],
                          label=label(impl, algo))
                errbar(axes[0][j], x.workers, x, "algo_s", **kw)
                axes[1][j].plot(x.workers, x.speedup, **kw)
        axes[1][j].plot(ks, ks, color=INK2, ls=":", lw=1.2, label="ideal")
        for ax in axes[:, j]:
            ax.set_xscale("log", base=2)
            ax.set_xticks(ks, [str(k) for k in ks])
        axes[0][j].set_yscale("log"), axes[1][j].set_yscale("log", base=2)
        axes[0][j].set_title(gid), axes[1][j].set_xlabel("workers k")
    axes[0][0].set_ylabel("algorithm time (s)"), axes[1][0].set_ylabel("speedup vs k = 1")
    legend_below(fig, axes[1][0], 5)
    save(fig, out, "scale")


def fig_nodes(df, out):
    """Same k, one runtime instance vs two socket-pinned 'nodes' (tag `deploy`)."""
    d = df[df.experiment == "nodes"]
    if d.empty or "deploy" not in d:
        return
    s = med(d, ["graph_id", "algo", "impl", "workers", "deploy"],
            ["algo_s", "rounds_wall_s", "supersteps", "setup_s", "messages", "bytes"])
    s["ms_per_step"] = 1e3 * s.algo_s / s.supersteps
    single = s[s.deploy == "single"].set_index(["graph_id", "algo", "impl", "workers"]).algo_s
    s["vs_single"] = [r.algo_s / single.get((r.graph_id, r.algo, r.impl, r.workers), np.nan)
                      for r in s.itertuples()]
    table(s[["graph_id", "algo", "impl", "workers", "deploy", "supersteps", "algo_s", "ms_per_step",
             "vs_single", "setup_s", "bytes"]], out, "nodes")
    two = s[(s.deploy != "single") & s.vs_single.notna()]
    if two.empty:
        return
    gids = [g for g in ("er-1e7", "skew-rmat-1e7", "er-1e6") if g in set(two.graph_id)]
    combos = [(g, a) for g in gids for a in ("cc", "msf")]
    ks = sorted(set(two.workers))
    fig, ax = plt.subplots(figsize=(7.2, 2.7))
    width = 0.8 / (2 * len(ks))
    for i, impl in enumerate(("ray", "erlang")):
        for j, k in enumerate(ks):
            x = two[(two.impl == impl) & (two.workers == k)].set_index(["graph_id", "algo"])
            y = [x.vs_single.get(c, np.nan) for c in combos]
            off = (i * len(ks) + j - (2 * len(ks) - 1) / 2) * width
            ax.bar(np.arange(len(combos)) + off, y, width, color=IMPL_COLOR[impl],
                   alpha=1.0 if j == len(ks) - 1 else 0.55, label=f"{label(impl)}, k = {k}")
    ax.axhline(1.0, color=INK2, lw=1, ls=":")
    short = {"er-1e7": "ER 10⁷", "skew-rmat-1e7": "R-MAT 10⁷", "er-1e6": "ER 10⁶"}
    ax.set_xticks(range(len(combos)), [f"{short.get(g, g)}\n{a.upper()}" for g, a in combos])
    ax.set_ylabel("time, 2 nodes / 1 node")
    ax.set_title("Two socket-pinned nodes vs one runtime instance (below 1 = two nodes faster)")
    legend_below(fig, ax, 4)
    save(fig, out, "nodes")


def main(args) -> int:
    df, recs = load(args.dirs)
    if df.empty:
        print("no metrics found")
        return 1
    if "experiment" not in df:
        df["experiment"] = "adhoc"
    out = Path(args.out or Path(args.dirs[0]).parent / "analysis")
    out.mkdir(parents=True, exist_ok=True)
    df.to_csv(out / "all_runs.csv", index=False)
    if "check" in df and not df.check.all():
        print(f"WARNING: {int((~df.check.astype(bool)).sum())} runs failed the correctness check")
    fig_size(df, out)
    fig_skew(df, recs, out)
    fig_vertex_cost(df, out)
    fig_disconnected(df, out)
    fig_straggler(df, out)
    fig_workers(df, out)
    fig_scale(df, out)
    fig_nodes(df, out)
    print(f"wrote {out}/figures and {out}/tables ({len(df)} runs)")
    return 0
