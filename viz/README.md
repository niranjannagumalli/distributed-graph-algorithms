# Connected components and Borůvka's MSF: interactive lecture

An offline slide deck (Reveal.js + SVG) that explains the two algorithms this project
implements, each in the two settings the project uses:

| | Sequential (one process) | Distributed (BSP, `p` workers, `⌈V/p⌉` vertices each) |
| --- | --- | --- |
| **Connected components** | synchronous min-label propagation | same rounds; workers exchange only changed boundary labels |
| **Minimum spanning forest** | Borůvka with union-find | candidates → owner reduce → break 2-cycles → pointer jumping → relabel broadcast |

Everything in the visualisations is computed by the real algorithms in `js/core.js`.
`test/verify.js` checks them against union-find (CC) and Kruskal (MSF).

## Run it

No build step, no server and no internet are needed.

```bash
# option 1: just open the file
xdg-open viz/index.html        # Linux   (macOS: open viz/index.html)

# option 2: serve it locally (any static server works)
python3 -m http.server 8000 -d viz
# then open http://localhost:8000
```

### Controls

| Where | Key / button | Action |
| --- | --- | --- |
| Slides | `←` `→` / `Space` | previous / next slide or fragment |
| Slides | `Esc` | slide overview |
| Visualisation | `Shift`+`→` / `Shift`+`←` | next / previous algorithm step |
| Visualisation | `Shift`+`Space` | play / pause |
| Visualisation | buttons | Reset, Previous, Play/Pause, Next, scrub bar, speed |

Deep links: `index.html?step=12#/4` opens every visualisation at step 12.
`index.html?pgmode=ccdist&pgpreset=random&pgp=4&pgseed=7#/16` opens the playground with
that setup. The modes are `ccseq`, `ccdist`, `coarse`, `seq` and `dist`.

## What is in the deck

| Part | Slides |
| --- | --- |
| Introduction | the two problems on one graph; how the graph is stored and split across workers (ghost labels) |
| Connected components | intuition for label propagation; **sequential run** (every vertex, every round, 41 steps); **run on 3 workers** (local updates, batched boundary-label messages, barrier and termination check, 21 steps); pseudocode line by line |
| Minimum spanning forest | intuition (cut property); what Borůvka relies on; phase-level run with the contracted graph; **sequential run** (every edge scan, comparison and merge, 43 steps); one phase as BSP supersteps; **run on 3 workers** (30 steps); pseudocode line by line for both versions |
| Wrap-up | cost of both algorithms side by side; playground; summary |

Every visualisation shows the graph, the highlighted pseudocode line, a **"Why"**
explanation of the current decision, and the algorithm state: labels and pending new
labels for CC, `cheapest[]` and F for Borůvka, and per-worker labels, ghosts, parent
pointers and messages in the distributed runs.

## The worked example

It is deliberately small: **8 vertices, 8 edges, p = 3 workers**. Block partitioning gives
⌈8/3⌉ = 3 vertices per worker: W0 owns {0,1,2}, W1 owns {3,4,5}, and W2 owns the remainder {6,7}.

| edge | 0–3 | 1–4 | 6–7 | 4–5 | 5–7 | 0–4 | 1–3 | 5–6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| weight | 1 | 2 | 2 | 3 | 3 | 5 | 6 | 7 |
| in MSF? | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |

Vertex 2 has no edges, so there are two components.

**Connected components.** The labels settle at 0 for {0,1,3,4,5,6,7} and 2 for {2}. This
takes 4 rounds: 3 that change something and 1 that confirms. Vertices 6 and 7 are 3 hops
from vertex 0, so they pass through labels 5 and 4 on the way to 0. On 3 workers, only
changed boundary labels are sent (W0↔W1 and W1↔W2), and the run halts when a round
changes nothing.

**Minimum spanning forest.** Weight **16**, with 6 edges = 8 vertices − 2 components, in
2 merging phases.

- **Tie-break:** vertex 5 sees 4–5 and 5–7, both of weight 3. `(3,4,5) ≺ (3,5,7)`, so it picks 4–5.
- **Mutual picks:** 0⇄3, 1⇄4 and 6⇄7 choose the same edge, which is added once.
- **Pointer jumping:** phase 1 creates the chain 5 → 4 → 1, which jumps to 5 → 1.
- **Communication:** every pair of workers exchanges messages.

## Files

```
viz/
├── index.html          slides (content)
├── css/theme.css       chalkboard lecture theme
├── js/core.js          algorithms → step-by-step traces (CC sequential and distributed; Borůvka sequential, phase-level and distributed)
├── js/view.js          SVG renderer + step player (controls, pseudocode, state panels)
├── js/slides.js        wires figures, visualisations, code walk-throughs and the playground into Reveal
├── test/verify.js      correctness checks (node)
└── vendor/
    ├── reveal/         Reveal.js 5.1.0 (MIT)
    └── fonts/          Atkinson Hyperlegible and JetBrains Mono (SIL OFL), so the deck works offline
```

## Verify correctness

```bash
node viz/test/verify.js
```

It runs on 300 seeded random graphs with many weight ties, plus empty, single-vertex,
path, star, all-equal-weight and triangle graphs. Each graph is tested with
p ∈ {1, 2, 3, 7} and both block and hash partitioning. The script checks:

- **CC:** sequential and distributed labels equal union-find's canonical labels.
- **CC:** both versions take the same number of rounds, exactly (longest distance from a
  component's smallest vertex) + 1.
- **CC:** labels never increase.
- **MSF:** the sequential, phase-level and distributed edge sets equal Kruskal's. They use
  the same tie-break, so the sets must match exactly.
- **MSF:** F stays acyclic, there are at most ⌊log₂ V⌋ phases, and the distributed labels
  match the true components after every relabel.

## Distributed algorithms modelled

**Connected components:** one superstep per round.

| Step | Work | Messages |
| --- | --- | --- |
| compute | each worker sets `new[v] = min` over v and its neighbours, reading remote neighbours from ghosts | — |
| send | changed labels of boundary vertices go to the workers that hold them as ghosts, batched per destination | `LABEL` |
| barrier | coordinator sums the changes and halts when the total is 0; ghosts are updated | count → coordinator |

**Borůvka:** each phase runs these supersteps, with a barrier between them.

| Step | Work | Messages |
| --- | --- | --- |
| A | each worker computes, per label, its local minimum outgoing edge, using ghost labels for cut edges | `CAND` → owner(label) |
| B | label owners take the min, giving `moe[c]` and `parent[c]`; coordinator halts if Σ\|moe\| = 0 | count → coordinator |
| C | ask for `parent[parent[c]]`; in a mutual pair the smaller label becomes the root; non-roots add their MOE to F | `ASK` / `REPLY` |
| D | pointer jumping until every tree is a star | `ASK` / `REPLY` |
| E | broadcast `c ↦ root(c)`; every worker relabels owned and ghost vertices | `RELABEL` → all |

Message counts in the visualisation are batched envelopes between different workers.
Items sent to the worker itself are shown as "local".

## Results deck

`viz/results/index.html` presents the benchmark results (report sections 5 and 6) as slides,
one finding per slide: a title that states the result, one line on what was measured, the
chart, and the interpretation, revealed point by point. It shares the theme, fonts and
Reveal.js copy with the lecture deck, so it also runs offline:

```bash
xdg-open viz/results/index.html          # or: python3 -m http.server 8000 -d viz, then /results/
```

- `→` reveals the next interpretation point. Each point drives the chart: it highlights the series
  it talks about, adds annotations, or switches the view (laptop → server, partitioner, graph).
- The buttons above a chart switch the same views by hand. Hover any point or bar for its values.
- `?still` (e.g. `index.html?still#/5/0/3`) turns the animations off, for screenshots or PDF export.

The numbers come from `js/data.js`, exported from the analysis tables in `results/analysis/` and
`results-planck/analysis/`, plus the per-worker skew runs and the NUMA probe. After new runs:

```bash
make analyze               # laptop tables; server: uv run dga analyze results-planck/* --out results-planck/analysis
make slides-data           # re-export js/data.js, then run every chart over every view (test/smoke.js)
```

| File | |
| --- | --- |
| `results/index.html` | slides: titles, one-line explanations, interpretation points |
| `results/js/charts.js` | small SVG chart engine: panels, axes, lines, bars, notes; tweens between views |
| `results/js/deck.js` | one builder per chart, and the fragment → chart wiring |
| `results/js/data.js` | generated by `results/build_data.py`, do not edit |
| `results/css/results.css` | slide layout and chart ink, on top of `css/theme.css` |
