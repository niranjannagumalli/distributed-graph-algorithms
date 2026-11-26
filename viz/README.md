# Borůvka's algorithm: interactive lecture

An offline slide deck (Reveal.js + SVG) that explains Borůvka's algorithm for the
**minimum spanning forest** in the two settings this project uses:

1. **Sequential (naive):** one process holds the whole graph and uses union-find.
2. **Distributed (BSP / Pregel style):** the graph is split over `p` workers, and each
   worker owns `⌈V/p⌉` vertices. Workers exchange batched messages between barriers,
   and a coordinator detects termination.

Everything you see in the visualisations is computed by the real algorithm in
`js/core.js`. The same file is checked against Kruskal by `test/verify.js`.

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

Deep links: `index.html?step=12#/8` opens every visualisation at step 12, and
`index.html?pgmode=dist&pgpreset=random&pgp=3&pgseed=7#/15` opens the playground
with that setup.

## What is in the deck

| # | Slide | Notes |
| --- | --- | --- |
| 1 | Problem statement | MSF definition, tie-break `(w, min(u,v), max(u,v))`, the two settings |
| 2 | Intuition | cut property, Borůvka compared with Prim and Kruskal |
| 3 | Important observations | six facts the algorithm relies on |
| 4 | Graph representation | edge list + union-find, and the per-worker adjacency + ghost labels |
| 5 | Step-by-step execution | phase-level animation with the contracted graph |
| 6 | Detailed dry run | **sequential**: every edge scan, comparison and merge (43 steps). **Distributed, p = 3**: every superstep, message and barrier |
| 7 | Pseudocode | line-by-line walk-throughs for both versions |
| 8 | Data structures | |
| 9 | Time and space complexity | including the BSP cost model |
| 10 | Correctness | cut property, no-cycle lemma, distributed equivalence |
| 11 | Common mistakes and edge cases | with the "inconsistent tie-break makes a cycle" example |
| — | Playground | small or large preset, or a seeded random graph; choose p and the partition (block / hash) |
| 12 | Summary | |

Every visualisation shows the graph, the highlighted pseudocode line, a **"Why"**
explanation of the current decision, and the algorithm state (components and
`cheapest[]`, or the per-worker labels, ghosts, parent pointers and messages).

## The worked example

It is deliberately small: **8 vertices, 8 edges, p = 3 workers**. Block partitioning gives
⌈8/3⌉ = 3 vertices per worker: W0 owns {0,1,2}, W1 owns {3,4,5}, and W2 owns the remainder {6,7}.

| edge | 0–3 | 1–4 | 6–7 | 4–5 | 5–7 | 0–4 | 1–3 | 5–6 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| weight | 1 | 2 | 2 | 3 | 3 | 5 | 6 | 7 |
| in MSF? | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | |

Vertex 2 has no edges. MSF weight = **16**, with 6 edges = 8 vertices − 2 components.

It still shows every interesting case:

- **Tie-break:** vertex 5 sees 4–5 and 5–7, both of weight 3. `(3,4,5) ≺ (3,5,7)`, so it picks 4–5.
- **Mutual picks:** 0⇄3, 1⇄4 and 6⇄7 choose the same edge, which is added once.
- **Pointer jumping:** phase 1 creates the chain 5 → 4 → 1, which jumps to 5 → 1.
- **Forest and termination:** isolated vertex 2 never has an MOE. Phase 3 finds no MOE anywhere and the run halts.
- **Communication between all three workers:**
  - W0↔W1 exchange ASK/REPLY messages in phase 1.
  - In phase 2, W1 sends its candidates to W0, which owns labels 0 and 1, and W0↔W2 break the 1⇄6 cycle.
  - Every relabel is broadcast to all three workers.

## Files

```
viz/
├── index.html          slides (content)
├── css/theme.css       dark lecture theme (system fonts, offline)
├── js/core.js          algorithms → step-by-step traces (sequential, phase-level, distributed BSP)
├── js/view.js          SVG renderer + step player (controls, pseudocode, state panels)
├── js/slides.js        wires figures, visualisations, code walk-throughs and the playground into Reveal
├── test/verify.js      correctness checks (node)
└── vendor/reveal/      Reveal.js 5.1.0 (MIT), vendored for offline use
```

## Verify correctness

```bash
node viz/test/verify.js
```

This checks the sequential, phase-level and distributed traces against Kruskal (same
tie-break, so the edge sets must match exactly). It covers 300 seeded random graphs with
many weight ties, plus empty, single-vertex, path, star, all-equal-weight and triangle
graphs, with p ∈ {1, 2, 3, 7} and both block and hash partitioning. It also checks that
F stays acyclic at every step, that there are at most ⌊log₂ V⌋ phases, and that the
distributed labels match the true components after every relabel.

## Distributed algorithm modelled

Each phase runs these supersteps, with a barrier between them:

| Step | Work | Messages |
| --- | --- | --- |
| A | each worker computes, per label, its local minimum outgoing edge, using ghost labels for cut edges | `CAND` → owner(label) |
| B | label owners take the min, giving `moe[c]` and `parent[c]`; coordinator halts if Σ\|moe\| = 0 | count → coordinator |
| C | ask for `parent[parent[c]]`; in a mutual pair the smaller label becomes the root; non-roots add their MOE to F | `ASK` / `REPLY` |
| D | pointer jumping until every tree is a star | `ASK` / `REPLY` |
| E | broadcast `c ↦ root(c)`; every worker relabels owned and ghost vertices | `RELABEL` → all |

Message counts in the visualisation are batched envelopes between different workers.
Items sent to the worker itself are shown as "local".
