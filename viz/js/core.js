/*
 * core.js — Borůvka's algorithm engines that emit step-by-step traces.
 *
 * Everything the slides draw comes from the snapshots produced here, so the
 * pictures are the algorithm (not an approximation of it). The same file is
 * loaded by test/verify.mjs and checked against Kruskal on many seeded graphs.
 *
 * Edge order ("≺"): e ≺ f  ⇔  (w, min(u,v), max(u,v)) of e is lexicographically
 * smaller than that of f. This is a strict total order, so every MOE is unique
 * and the minimum spanning forest is unique.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BoruvkaCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ───────────────────────── basics ─────────────────────────

  function key(e) { return [e.w, Math.min(e.u, e.v), Math.max(e.u, e.v)]; }

  /** a ≺ b, with null meaning +∞ (⊥). */
  function less(a, b) {
    if (!a) return false;
    if (!b) return true;
    const ka = key(a), kb = key(b);
    for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i];
    return false;
  }

  function fmt(e) { return `(${e.u}–${e.v}, w=${e.w})`; }
  function fmtKey(e) { const k = key(e); return `(${k[0]}, ${k[1]}, ${k[2]})`; }
  function range(n) { return Array.from({ length: n }, (_, i) => i); }
  function other(e, x) { return e.u === x ? e.v : e.u; }

  /** Normalise an edge list: u<v, drop self-loops, keep only the ≺-smallest parallel edge. */
  function makeGraph(n, raw) {
    const best = new Map();
    for (const [a, b, w] of raw) {
      if (a === b) continue;
      const u = Math.min(a, b), v = Math.max(a, b);
      const k = u * n + v;
      const e = { u, v, w };
      if (!best.has(k) || less(e, best.get(k))) best.set(k, e);
    }
    const edges = [...best.values()]
      .sort((x, y) => x.u - y.u || x.v - y.v)
      .map((e, id) => ({ id, u: e.u, v: e.v, w: e.w }));
    return { n, edges };
  }

  function adjacency(g) {
    const adj = range(g.n).map(() => []);
    for (const e of g.edges) { adj[e.u].push(e.id); adj[e.v].push(e.id); }
    return adj;
  }

  // ───────────────────────── union-find ─────────────────────────
  // The representative of a set is its smallest vertex id. That keeps labels
  // human-readable and canonical. (A production UF would use union by rank;
  // see the data-structures slide.)
  class UF {
    constructor(n) { this.p = range(n); }
    find(x) {
      let r = x;
      while (this.p[r] !== r) r = this.p[r];
      while (this.p[x] !== r) { const nx = this.p[x]; this.p[x] = r; x = nx; }
      return r;
    }
    union(a, b) {
      const ra = this.find(a), rb = this.find(b);
      if (ra === rb) return false;
      if (ra < rb) this.p[rb] = ra; else this.p[ra] = rb;
      return true;
    }
    labels() { return this.p.map((_, i) => this.find(i)); }
  }

  function groups(label) {
    const m = new Map();
    label.forEach((c, v) => { if (!m.has(c)) m.set(c, []); m.get(c).push(v); });
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }

  // ───────────────────────── reference: Kruskal ─────────────────────────
  function kruskal(g) {
    const sorted = [...g.edges].sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
    const uf = new UF(g.n);
    const F = [];
    for (const e of sorted) if (uf.union(e.u, e.v)) F.push(e.id);
    return F.sort((a, b) => a - b);
  }

  function weightOf(g, F) { return F.reduce((s, id) => s + g.edges[id].w, 0); }

  // ───────────────────────── sequential Borůvka (fine-grained) ─────────────────────────
  // Pseudocode line numbers refer to SEQ_CODE below.
  const SEQ_CODE = [
    'F ← ∅;  for each v ∈ V: MAKE-SET(v)',
    'loop                       ▷ one phase',
    '  cheapest[c] ← ⊥  for every component c',
    '  for each edge e = (u, v, w) ∈ E:',
    '    cu ← FIND(u);  cv ← FIND(v)',
    '    if cu = cv: continue       ▷ internal',
    '    if e ≺ cheapest[cu]: cheapest[cu] ← e',
    '    if e ≺ cheapest[cv]: cheapest[cv] ← e',
    '  if cheapest[c] = ⊥ for all c: return F',
    '  for each c with cheapest[c] = e = (u, v):',
    '    if FIND(u) ≠ FIND(v):',
    '      F ← F ∪ {e};  UNION(u, v)',
  ];

  function seqTrace(g) {
    const E = g.edges, n = g.n;
    const uf = new UF(n);
    const F = [];
    const steps = [];
    let phase = 0;
    let cheapest = new Map(); // comp label (at phase start) -> edge id

    const snap = (o) => {
      const label = uf.labels();
      steps.push(Object.assign({
        phase, label, F: [...F],
        cheapest: [...cheapest.entries()].sort((a, b) => a[0] - b[0]),
        scan: [], focusV: [], reject: [], added: [],
      }, o));
    };

    snap({ lines: [1], title: 'Initialise',
      why: `Every vertex starts as its own component (MAKE-SET), so there are <b>${n}</b> components. ` +
        `F, the forest we are building, is empty. Each component is shown with its own colour, and its label is its smallest vertex.` });

    for (;;) {
      phase++;
      cheapest = new Map();
      const startLabels = uf.labels();
      const comps = groups(startLabels);
      snap({ lines: [2, 3], title: `Phase ${phase} begins`,
        why: `There are <b>${comps.length}</b> components at the start of phase ${phase}. Each one will search for its ` +
          `<b>minimum outgoing edge</b> (MOE), the ≺-smallest edge with exactly one endpoint inside it. ` +
          `Reset <code>cheapest[c] = ⊥</code> (⊥ means "none found yet", i.e. +∞).` });

      for (const e of E) {
        const cu = uf.find(e.u), cv = uf.find(e.v);
        if (cu === cv) {
          snap({ lines: [4, 5, 6], title: `Scan ${fmt(e)}`, scan: [e.id], focusV: [e.u, e.v],
            why: `FIND(${e.u}) = FIND(${e.v}) = ${cu}. Both endpoints are already in component ${cu}, ` +
              `so this edge is <b>internal</b>. Adding it would close a cycle, so it can never be an MOE. Skip it.` });
          continue;
        }
        const parts = [];
        for (const [c, line] of [[cu, 7], [cv, 8]]) {
          const cur = cheapest.has(c) ? E[cheapest.get(c)] : null;
          if (less(e, cur)) {
            cheapest.set(c, e.id);
            parts.push(cur
              ? `Line ${line}: ${fmtKey(e)} ≺ ${fmtKey(cur)}, so <b>cheapest[${c}] ← ${fmt(e)}</b> (replaces ${fmt(cur)}).`
              : `Line ${line}: cheapest[${c}] was ⊥, so <b>cheapest[${c}] ← ${fmt(e)}</b>.`);
          } else {
            const tie = cur && cur.w === e.w;
            parts.push(`Line ${line}: ${fmtKey(e)} ⊀ ${fmtKey(cur)}, so cheapest[${c}] stays ${fmt(cur)}` +
              (tie ? ` <span class="tie">(tie on weight broken by the endpoint ids)</span>.` : '.'));
          }
        }
        snap({ lines: [4, 5, 7, 8], title: `Scan ${fmt(e)}`, scan: [e.id], focusV: [e.u, e.v],
          why: `FIND(${e.u}) = ${cu}, FIND(${e.v}) = ${cv}. The endpoints are in different components, so the edge leaves both of them.<br>` +
            parts.join('<br>') });
      }

      if (cheapest.size === 0) {
        snap({ lines: [9], title: 'Terminate', done: true,
          why: `No component has an outgoing edge, so every component already spans its whole connected component. ` +
            `Return F: <b>${F.length}</b> edges, total weight <b>${weightOf(g, F)}</b>. ` +
            `That is n − (#components) = ${n} − ${comps.length} = ${n - comps.length} edges, so this is a spanning <i>forest</i>.` });
        break;
      }
      const finished = comps.filter(([c]) => !cheapest.has(c)).map(([c]) => c);
      snap({ lines: [9], title: 'MOEs found',
        why: `${cheapest.size} component(s) found an outgoing edge, so the loop continues.` +
          (finished.length ? ` Component(s) ${finished.join(', ')} found none: they already span their whole connected component and stay unchanged from now on.` : '') +
          ` By the <b>cut property</b>, each chosen MOE belongs to the MSF.` });

      for (const [c, eid] of [...cheapest.entries()].sort((a, b) => a[0] - b[0])) {
        const e = E[eid];
        const fu = uf.find(e.u), fv = uf.find(e.v);
        if (fu !== fv) {
          F.push(eid);
          uf.union(e.u, e.v);
          snap({ lines: [10, 11, 12], title: `Merge via ${fmt(e)}`, added: [eid], focusV: [e.u, e.v],
            why: `cheapest[${c}] = ${fmt(e)}. FIND(${e.u}) = ${fu} ≠ FIND(${e.v}) = ${fv}, so the edge still joins two different components. ` +
              `It is safe by the cut property: <b>add it to F</b> and UNION the two sets. The merged component is labelled ${Math.min(fu, fv)}.` });
        } else {
          snap({ lines: [10, 11], title: `Skip duplicate ${fmt(e)}`, reject: [eid], focusV: [e.u, e.v],
            why: `cheapest[${c}] = ${fmt(e)}, but FIND(${e.u}) = FIND(${e.v}) = ${fu} now. ` +
              `This is the <b>same edge</b> that the component on the other side also chose, and it was added a moment ago. ` +
              `Adding it again would duplicate it. With a strict total order ≺, this is the only way it can happen.` });
        }
      }
      const after = groups(uf.labels()).length;
      snap({ lines: [2], title: `End of phase ${phase}`,
        why: `Components: ${comps.length} → <b>${after}</b>. Every component that had an MOE merged with at least one other, ` +
          `so the number of non-finished components at least halves. That gives at most ⌊log₂ V⌋ phases.` });
    }
    return steps;
  }

  // ───────────────────────── coarse (phase-level) trace ─────────────────────────
  function coarseTrace(g) {
    const E = g.edges;
    const uf = new UF(g.n);
    const F = [];
    const steps = [];
    let phase = 0;
    const snap = (o) => steps.push(Object.assign({ phase, label: uf.labels(), F: [...F], cand: [], added: [], reject: [] }, o));
    snap({ lines: [1], title: 'Start: every vertex is a component', stage: 'init',
      why: `${g.n} singleton components. The right panel shows the <b>contracted graph</b>: one super-vertex per component, keeping the lightest edge between each pair.` });
    for (;;) {
      phase++;
      const cheapest = new Map();
      for (const e of E) {
        const cu = uf.find(e.u), cv = uf.find(e.v);
        if (cu === cv) continue;
        for (const c of [cu, cv]) if (less(e, cheapest.has(c) ? E[cheapest.get(c)] : null)) cheapest.set(c, e.id);
      }
      const list = [...cheapest.entries()].sort((a, b) => a[0] - b[0]);
      if (!list.length) {
        snap({ lines: [9], title: `Phase ${phase} · no MOE anywhere, so stop`, stage: 'done', done: true,
          why: `No component has an outgoing edge. F has ${F.length} edges, weight ${weightOf(g, F)}. Total phases with merges: ${phase - 1}.` });
        break;
      }
      const uniq = [...new Set(list.map(([, id]) => id))];
      snap({ lines: [3, 4, 5, 6, 7, 8], title: `Phase ${phase} · every component picks its MOE`, stage: 'moe', cand: uniq,
        why: list.map(([c, id]) => `comp ${c} → ${fmt(E[id])}`).join('<br>') +
          (uniq.length < list.length ? `<br><b>${list.length - uniq.length}</b> edge(s) were chosen by <i>both</i> of their endpoint components (mutual picks).` : '') });
      const before = groups(uf.labels()).length;
      for (const id of uniq) { if (uf.union(E[id].u, E[id].v)) F.push(id); }
      snap({ lines: [10, 11, 12], title: `Phase ${phase} · add MOEs once, merge`, stage: 'merge', added: uniq,
        why: `Add the ${uniq.length} distinct MOE(s) to F. Because ≺ is a strict total order, these edges contain no cycle (see the proof slide). ` +
          `Components: ${before} → <b>${groups(uf.labels()).length}</b>.` });
    }
    return steps;
  }

  // ───────────────────────── distributed BSP Borůvka ─────────────────────────
  const DIST_CODE = [
    'label[x] ← x  for x ∈ Vᵢ ∪ Ghostᵢ',
    'loop                                  ▷ one phase',
    '  for v ∈ Vᵢ, (v,u,w) ∈ adj[v] with label[v] ≠ label[u]:',
    '    best[label[v]] ← min≺(best[label[v]], (v,u,w))',
    '  send ⟨CAND c, best[c]⟩ → owner(c);  BARRIER',
    '  owners: moe[c] ← min≺ CANDs;  parent[c] ← far label',
    '  report |moe| → coordinator;  BARRIER;  if Σ = 0: halt',
    '  ask owner(parent[c]) for parent[parent[c]];  BARRIER',
    '  if mutual ∧ c < parent[c]: parent[c] ← c     ▷ root',
    '  else: F ← F ∪ {moe[c]}',
    '  repeat parent[c] ← parent[parent[c]]  until stable',
    '  send {c ↦ parent[c]} → every worker;  BARRIER',
    '  label[x] ← root(label[x])  for x ∈ Vᵢ ∪ Ghostᵢ',
  ];

  function ownerFn(n, p, scheme) {
    const block = Math.ceil(n / p);
    return scheme === 'hash' ? (v) => v % p : (v) => Math.min(p - 1, Math.floor(v / block));
  }

  function distTrace(g, p, scheme) {
    scheme = scheme || 'block';
    const E = g.edges, n = g.n, adj = adjacency(g);
    const ownOf = ownerFn(n, p, scheme);
    const own = range(n).map(ownOf);
    const workers = range(p).map((i) => {
      const owned = range(n).filter((v) => own[v] === i);
      const gh = new Set();
      for (const v of owned) for (const id of adj[v]) { const u = other(E[id], v); if (own[u] !== i) gh.add(u); }
      return { id: i, owned, ghosts: [...gh].sort((a, b) => a - b) };
    });
    const cutEdges = E.filter((e) => own[e.u] !== own[e.v]).map((e) => e.id);

    let label = range(n);
    const F = [];
    const steps = [];
    let phase = 0, superstep = 0;
    const sent = range(p).map(() => ({ msgs: 0, items: 0 }));
    const total = { msgs: 0, items: 0, local: 0 };
    let parent = new Map(), moe = new Map();

    const W = (i) => `W${i}`;
    const lbl = (x) => label[x];

    /** Batch items by (src,dst). Returns message list and updates counters. */
    function deliver(items, kind) {
      const m = new Map();
      for (const it of items) {
        const k = it.from + '>' + it.to;
        if (!m.has(k)) m.set(k, { from: it.from, to: it.to, kind, items: [] });
        const box = m.get(k).items;
        // identical queries/answers between the same pair are sent once
        if ((kind === 'ASK' || kind === 'REPLY') && box.includes(it.text)) continue;
        box.push(it.text);
      }
      const msgs = [...m.values()].sort((a, b) => a.from - b.from || a.to - b.to);
      for (const msg of msgs) {
        msg.local = msg.from === msg.to;
        if (msg.local) { total.local += msg.items.length; continue; }
        sent[msg.from].msgs++; sent[msg.from].items += msg.items.length;
        total.msgs++; total.items += msg.items.length;
      }
      return msgs;
    }

    function table(extraRows) {
      const rows = [
        ['owns', workers.map((w) => w.owned.map((v) => `${v}<sub>ℓ${label[v]}</sub>`).join(' ') || '—')],
        ['ghosts', workers.map((w) => w.ghosts.map((u) => `${u}<sub>ℓ${label[u]}</sub>`).join(' ') || '—')],
      ];
      for (const r of extraRows || []) rows.push(r);
      rows.push(['sent (msgs/items)', sent.map((s) => `${s.msgs} / ${s.items}`)]);
      return { cols: workers.map((w) => W(w.id)), rows };
    }

    const snap = (o) => steps.push(Object.assign({
      phase, superstep, label: [...label], F: [...F],
      parent: [...parent.entries()].sort((a, b) => a[0] - b[0]),
      totals: { ...total }, messages: [], scan: [], cand: [], moe: [], added: [], focusW: null, focusV: [],
      table: table(), coord: '',
    }, o));

    snap({ lines: [1], title: 'Partition & initialise', table: table(),
      why: `The ${n} vertices are split over <b>p = ${p}</b> workers (${scheme === 'hash' ? 'hash: owner(v) = v mod p' : `block: owner(v) = ⌊v / ⌈V/p⌉⌋, so each worker owns ⌈${n}/${p}⌉ = ${Math.ceil(n / p)} vertices`}). ` +
        `Each worker stores its owned vertices with their full adjacency lists. For every <b>cut edge</b> (dashed, ${cutEdges.length} of ${E.length}) it also keeps a ` +
        `<b>ghost</b> copy of the remote endpoint's label. Initially label[x] = x.` });

    for (;;) {
      phase++;
      // ── superstep A: local minimum per label ──
      const best = workers.map(() => new Map()); // label -> {e, far}
      for (const w of workers) {
        const scan = [], internal = [];
        for (const v of w.owned) for (const id of adj[v]) {
          const e = E[id], u = other(e, v);
          if (!scan.includes(id)) scan.push(id);
          if (label[v] === label[u]) { if (!internal.includes(id)) internal.push(id); continue; }
          const c = label[v], cur = best[w.id].get(c);
          if (!cur || less(e, E[cur.e])) best[w.id].set(c, { e: id, far: label[u] });
        }
        const bl = [...best[w.id].entries()].sort((a, b) => a[0] - b[0]);
        const usedGhosts = w.ghosts.filter((u) => adj[u].some((id) => own[other(E[id], u)] === w.id));
        snap({ lines: [3, 4], title: `Phase ${phase} · A: ${W(w.id)} scans its own edges`, focusW: w.id, focusV: w.owned,
          scan, cand: bl.map(([, b]) => b.e),
          table: table([['local best', workers.map((x) => x.id > w.id ? '…' : [...best[x.id].entries()].sort((a, b) => a[0] - b[0]).map(([c, b]) => `ℓ${c}: ${E[b.e].u}–${E[b.e].v} (${E[b.e].w})`).join('<br>') || '—')]]),
          why: `${W(w.id)} looks only at edges incident to the vertices it owns (${w.owned.join(', ') || 'none'}). ` +
            (usedGhosts.length ? `For cut edges it reads the far label from its <b>ghost</b> copies (${usedGhosts.map((u) => `ℓ(${u}) = ${label[u]}`).join(', ')}); no communication is needed. ` : '') +
            (internal.length ? `Edges ${internal.map((id) => `${E[id].u}–${E[id].v}`).join(', ')} are internal (equal labels) and are skipped. ` : '') +
            (bl.length ? `Local best per label: ${bl.map(([c, b]) => `<b>ℓ${c} → ${fmt(E[b.e])}</b>`).join('; ')}.` : 'No outgoing edges here.') });
      }
      // send CANDs to label owners
      const candItems = [];
      for (const w of workers) for (const [c, b] of best[w.id]) candItems.push({ from: w.id, to: own[c], c, e: b.e, far: b.far, text: `ℓ${c}: ${E[b.e].u}–${E[b.e].v} w${E[b.e].w}` });
      const candMsgs = deliver(candItems, 'CAND');
      superstep++;
      const net = candMsgs.filter((m) => !m.local);
      snap({ lines: [5], title: `Phase ${phase} · A: send candidates to label owners`, messages: candMsgs,
        cand: [...new Set(candItems.map((it) => it.e))],
        coord: `BARRIER ${superstep}: Σsent = Σreceived, so nothing is in flight`,
        why: `A component is identified by its label c, and c is itself a vertex, so its <b>owner(c)</b> acts as the component's coordinator. ` +
          `Each worker batches all its candidates for the same destination into <b>one message</b>: ${net.length} network message(s) carrying ${net.reduce((s, m) => s + m.items.length, 0)} item(s)` +
          `${candMsgs.some((m) => m.local) ? `, plus ${candMsgs.filter((m) => m.local).reduce((s, m) => s + m.items.length, 0)} local item(s) that need no network` : ''}. ` +
          (phase === 1 ? `In phase 1 every label is the vertex itself, so each candidate is already at its owner and nothing crosses the network. ` : '') +
          `The <b>barrier</b> guarantees that every candidate has arrived before anyone reduces.` });

      // ── superstep B: owners reduce ──
      moe = new Map(); parent = new Map();
      const recv = new Map();
      for (const it of candItems) {
        if (!recv.has(it.c)) recv.set(it.c, []);
        recv.get(it.c).push(it);
        const cur = moe.get(it.c);
        if (!cur || less(E[it.e], E[cur.e])) moe.set(it.c, it);
      }
      for (const [c, it] of moe) parent.set(c, it.far);
      const moeList = [...moe.entries()].sort((a, b) => a[0] - b[0]);
      const reduceRows = workers.map((w) => moeList.filter(([c]) => own[c] === w.id)
        .map(([c, it]) => `moe[${c}] = ${E[it.e].u}–${E[it.e].v}<br>parent[${c}] = ${it.far}`).join('<br>') || '—');
      snap({ lines: [6], title: `Phase ${phase} · B: owners pick each component's MOE`, moe: moeList.map(([, it]) => it.e),
        parent: moeList.map(([c, it]) => [c, it.far]),
        table: table([['moe / parent', reduceRows]]),
        why: moeList.length
          ? moeList.map(([c, it]) => {
            const k = recv.get(c).length;
            return `${W(own[c])}: ℓ${c} got ${k} candidate${k > 1 ? 's' : ''} → <b>moe[${c}] = ${fmt(E[it.e])}</b>, parent[${c}] = ${it.far}`;
          }).join('<br>') + `<br>Taking the ≺-minimum over per-worker minima gives exactly the sequential MOE, because min is associative.`
          : 'No worker received any candidate.' });

      superstep++;
      if (moe.size === 0) {
        snap({ lines: [7], title: 'Termination detected', done: true,
          table: table(),
          coord: `Σ|moe| = 0 and Σsent = Σreceived. HALT after ${superstep} supersteps.`,
          why: `Every worker reported 0 MOEs <i>and</i> every message sent has been received (the barrier ensures this), so no update is in flight and none can appear. ` +
            `The coordinator halts. F has <b>${F.length}</b> edges, weight <b>${weightOf(g, F)}</b>. ` +
            `Totals: ${phase - 1} merging phase(s), ${superstep} supersteps, ${total.msgs} network messages carrying ${total.items} items.` });
        break;
      }
      snap({ lines: [7], title: `Phase ${phase} · termination check`,
        coord: `Σ|moe| = ${moe.size} > 0, so continue`,
        why: `Each worker reports how many of its components found an MOE: ${workers.map((w) => `${W(w.id)}: ${moeList.filter(([c]) => own[c] === w.id).length}`).join(', ')}. ` +
          `The sum is ${moe.size} > 0, so at least one merge will happen and the run is not done. Halting requires Σ = 0 <i>and</i> no messages in flight.` });

      // ── superstep C: break 2-cycles ──
      const askItems = [], replyItems = [];
      for (const [c] of moeList) {
        const pc = parent.get(c);
        askItems.push({ from: own[c], to: own[pc], text: `parent[${pc}]?` });
        replyItems.push({ from: own[pc], to: own[c], text: `parent[${pc}] = ${parent.get(pc)}` });
      }
      const askMsgs = deliver(askItems, 'ASK'), replyMsgs = deliver(replyItems, 'REPLY');
      superstep += 2;
      const mutual = moeList.filter(([c]) => parent.get(parent.get(c)) === c && c < parent.get(c)).map(([c]) => c);
      snap({ lines: [8], title: `Phase ${phase} · C: ask for parent[parent[c]]`, messages: askMsgs.concat(replyMsgs),
        moe: moeList.map(([, it]) => it.e),
        table: table([['parent', workers.map((w) => moeList.filter(([c]) => own[c] === w.id).map(([c]) => `${c}→${parent.get(c)} (gp ${parent.get(parent.get(c))})`).join('<br>') || '—')]]),
        why: `The MOE pointers c → parent[c] form a graph where every node has out-degree 1. Since ≺ is strict, the only possible cycles have length 2: ` +
          `two components that chose <b>the same edge</b>. To detect them, each component asks the owner of its parent for parent[parent[c]] (ask + reply = 2 supersteps). ` +
          (mutual.length ? `Mutual pairs: ${mutual.map((c) => `${c} ⇄ ${parent.get(c)}`).join(', ')}.` : 'No mutual pairs.') });

      const newly = [];
      for (const [c, it] of moeList) {
        const pc = parent.get(c);
        if (parent.get(pc) === c && c < pc) continue; // will become root
        newly.push(it.e);
      }
      for (const c of mutual) parent.set(c, c);
      for (const id of newly) F.push(id);
      snap({ lines: [9, 10], title: `Phase ${phase} · C: roots chosen, MOEs added to F`, added: newly,
        table: table([['parent', workers.map((w) => moeList.filter(([c]) => own[c] === w.id).map(([c]) => parent.get(c) === c ? `<b>${c} root</b>` : `${c}→${parent.get(c)}`).join('<br>') || '—')]]),
        why: `In each mutual pair the smaller label becomes the <b>root</b> (parent[c] ← c), which breaks the 2-cycle. Every <i>non-root</i> c adds moe[c] to F. ` +
          `A root does not add its own MOE, because that is the same edge its partner just added. Result: ${newly.length} new edge(s) ` +
          `(${newly.map((id) => `${E[id].u}–${E[id].v}`).join(', ')}), exactly one per hooking pointer, so there are no duplicates.` });

      // ── supersteps D: pointer jumping ──
      let active = moeList.map(([c]) => c).filter((c) => parent.get(c) !== c);
      let round = 0;
      for (;;) {
        round++;
        const old = new Map(parent);
        const ask = [], rep = [], changes = [];
        const still = [];
        for (const c of active) {
          const pc = old.get(c), gp = old.get(pc);
          ask.push({ from: own[c], to: own[pc], text: `parent[${pc}]?` });
          rep.push({ from: own[pc], to: own[c], text: `parent[${pc}] = ${gp}` });
          if (gp !== pc) { parent.set(c, gp); changes.push(`${c}: ${pc} → ${gp}`); still.push(c); }
        }
        const msgs = deliver(ask, 'ASK').concat(deliver(rep, 'REPLY'));
        superstep += 2;
        active = still;
        snap({ lines: [11], title: `Phase ${phase} · D: pointer jumping, round ${round}`, messages: msgs,
          table: table([['parent', workers.map((w) => moeList.filter(([c]) => own[c] === w.id).map(([c]) => parent.get(c) === c ? `<b>${c} root</b>` : `${c}→${parent.get(c)}`).join('<br>') || '—')]]),
          why: (changes.length
            ? `Pointer jumping: parent[c] ← parent[parent[c]]. Changed: <b>${changes.join(', ')}</b>. Each jump halves the remaining distance to the root, so a tree of depth d needs ⌈log₂ d⌉ + 1 rounds.`
            : `Every component asked and found its parent is already a root, so nothing changed. All trees are now <b>stars</b> (every node points directly to its root), so jumping stops.`) });
        if (!changes.length) break;
      }

      // ── superstep E: relabel broadcast ──
      const mapItems = [];
      for (const [c] of moeList) {
        if (parent.get(c) === c) continue;
        for (const w of workers) mapItems.push({ from: own[c], to: w.id, text: `${c}↦${parent.get(c)}` });
      }
      const mapMsgs = deliver(mapItems, 'RELABEL');
      superstep++;
      snap({ lines: [12], title: `Phase ${phase} · E: broadcast the relabel map`, messages: mapMsgs,
        why: `Each owner of a merged label c sends c ↦ root(c) to every worker, batched into one message per destination. ` +
          `This updates owned <i>and</i> ghost labels in one go, so the ghost copies stay consistent with the owners. ` +
          `Map: ${moeList.filter(([c]) => parent.get(c) !== c).map(([c]) => `${c}↦${parent.get(c)}`).join(', ')}.` });
      const before = groups(label).length;
      label = label.map((l) => (parent.has(l) ? parent.get(l) : l));
      snap({ lines: [13], title: `Phase ${phase} · E: relabel`,
        why: `Every worker rewrites label[x] for its owned and ghost vertices. Components: ${before} → <b>${groups(label).length}</b>. ` +
          `Labels are now consistent everywhere, which is the precondition for the next phase's local scan.` });
    }
    return { steps, own, workers, cutEdges, p, scheme };
  }

  // ───────────────────────── connected components: min-label propagation ─────────────────────────
  // Synchronous (Jacobi-style) rounds: every new label is computed from the
  // labels of the *previous* round. This is exactly what a BSP superstep does,
  // so the sequential and distributed versions take the same rounds.
  const CC_SEQ_CODE = [
    'for each v ∈ V: label[v] ← v',
    'repeat                          ▷ one round',
    '  changed ← false',
    '  for each v ∈ V:',
    '    new[v] ← min(label[v], min{label[u] : u ∈ N(v)})',
    '    if new[v] < label[v]: changed ← true',
    '  label ← new                   ▷ all at once',
    'until not changed',
  ];

  const CC_DIST_CODE = [
    'label[x] ← x  for x ∈ Vᵢ ∪ Ghostᵢ',
    'repeat                          ▷ one round = one superstep',
    '  for v ∈ Vᵢ: new[v] ← min{label[x] : x ∈ {v} ∪ N(v)}',
    '  changedᵢ ← {v : new[v] < label[v]};  label ← new',
    '  send ⟨v, label[v]⟩, v ∈ changedᵢ → workers with ghost v',
    '  report |changedᵢ| → coordinator;  BARRIER',
    '  apply received updates to Ghostᵢ',
    'until Σ|changedᵢ| = 0           ▷ and nothing in flight',
  ];

  /** Reference: canonical component labels (smallest vertex id), via union-find. */
  function ccReference(g) {
    const uf = new UF(g.n);
    for (const e of g.edges) uf.union(e.u, e.v);
    return uf.labels();
  }

  function neighbours(g, adj, v) { return adj[v].map((id) => other(g.edges[id], v)); }

  function ccSeqTrace(g) {
    const n = g.n, adj = adjacency(g);
    let label = range(n);
    const steps = [];
    let round = 0;
    const snap = (o) => steps.push(Object.assign({ phase: round, round, label: [...label], F: [], scan: [], focusV: [], pending: null, changed: 0 }, o));
    snap({ lines: [1], title: 'Initialise',
      why: `Every vertex starts with its own id as its label, so there are ${n} different labels (colours). ` +
        `The goal: every vertex ends up with the <b>smallest id in its connected component</b>. Edge weights play no role here.` });
    for (;;) {
      round++;
      const next = [...label];
      const pending = Array(n).fill(null);
      let changed = 0;
      snap({ lines: [2, 3], title: `Round ${round} begins`, pending: [...pending],
        why: `Each vertex will look at its neighbours' labels <b>from the end of round ${round - 1}</b> and keep the smallest. ` +
          `New labels go into <code>new[]</code> and only take effect when the round ends, so the order in which vertices are visited does not matter.` });
      for (let v = 0; v < n; v++) {
        const nb = neighbours(g, adj, v);
        const m = Math.min(label[v], ...nb.map((u) => label[u]));
        next[v] = m;
        pending[v] = m;
        const did = m < label[v];
        if (did) changed++;
        const lst = nb.length ? nb.map((u) => `${u} (ℓ${label[u]})`).join(', ') : 'none';
        snap({ lines: did ? [4, 5, 6] : [4, 5], title: `Round ${round}: vertex ${v}`, scan: adj[v], focusV: [v, ...nb], pending: [...pending], changed,
          why: `label[${v}] = ${label[v]}. Neighbours: ${lst}. ` +
            (nb.length ? `The minimum is <b>${m}</b>, so new[${v}] = ${m}` : `With no neighbours, new[${v}] = ${m}`) +
            (did ? `, smaller than ${label[v]}: <b>changed</b>. A smaller id has travelled one more hop.`
              : `. Nothing smaller nearby, so it stays ${label[v]}.`) });
      }
      const before = groups(label).length;
      label = next;
      if (!changed) {
        snap({ lines: [7, 8], title: 'Converged', done: true, changed,
          why: `No label changed in round ${round}, so none can change later either: every vertex already holds the smallest id it can reach. ` +
            `<b>${groups(label).length}</b> component(s): ${groups(label).map(([, vs]) => `{${vs.join(', ')}}`).join(', ')}. ` +
            `Rounds: ${round} (${round - 1} that changed something, plus one to confirm).` });
        break;
      }
      snap({ lines: [7, 8], title: `End of round ${round}`, changed,
        why: `${changed} label(s) changed, so another round is needed. Distinct labels: ${before} → <b>${groups(label).length}</b>. ` +
          `After r rounds each vertex holds the smallest id within distance r, so the number of rounds grows with the distance from each component's smallest vertex.` });
    }
    return steps;
  }

  function ccDistTrace(g, p, scheme) {
    scheme = scheme || 'block';
    const n = g.n, E = g.edges, adj = adjacency(g);
    const own = range(n).map(ownerFn(n, p, scheme));
    const workers = range(p).map((i) => {
      const owned = range(n).filter((v) => own[v] === i);
      const gh = new Set();
      for (const v of owned) for (const u of neighbours(g, adj, v)) if (own[u] !== i) gh.add(u);
      return { id: i, owned, ghosts: [...gh].sort((a, b) => a - b) };
    });
    const holders = range(n).map((v) => workers.filter((w) => w.ghosts.includes(v)).map((w) => w.id));
    const cutEdges = E.filter((e) => own[e.u] !== own[e.v]).map((e) => e.id);
    let label = range(n);
    const steps = [];
    let round = 0, superstep = 0;
    const sent = range(p).map(() => ({ msgs: 0, items: 0 }));
    const total = { msgs: 0, items: 0, local: 0 };
    const W = (i) => `W${i}`;
    const table = (extra) => {
      const rows = [
        ['owns', workers.map((w) => w.owned.map((v) => `${v}<sub>ℓ${label[v]}</sub>`).join(' ') || '—')],
        ['ghosts', workers.map((w) => w.ghosts.map((u) => `${u}<sub>ℓ${label[u]}</sub>`).join(' ') || '—')],
      ];
      for (const r of extra || []) rows.push(r);
      rows.push(['sent (msgs/items)', sent.map((x) => `${x.msgs} / ${x.items}`)]);
      return { cols: workers.map((w) => W(w.id)), rows };
    };
    const snap = (o) => steps.push(Object.assign({
      phase: round, round, superstep, label: [...label], F: [], totals: { ...total }, messages: [], scan: [], focusW: null, focusV: [],
      pending: null, table: table(), coord: '', changed: 0,
    }, o));

    snap({ lines: [1], title: 'Partition & initialise',
      why: `The ${n} vertices are split over <b>p = ${p}</b> workers (${scheme === 'hash' ? 'owner(v) = v mod p' : `⌈${n}/${p}⌉ = ${Math.ceil(n / p)} per worker`}). ` +
        `Each worker keeps labels for its own vertices and a <b>ghost</b> copy of every remote neighbour's label. ${cutEdges.length} of ${E.length} edges are cut edges (dashed). ` +
        `All labels start as the vertex id.` });

    for (;;) {
      round++;
      const next = [...label];
      const pending = Array(n).fill(null);
      const changedBy = workers.map(() => []);
      for (const w of workers) {
        const notes = [];
        const scan = new Set();
        for (const v of w.owned) {
          adj[v].forEach((id) => scan.add(id));
          const nb = neighbours(g, adj, v);
          const m = Math.min(label[v], ...nb.map((u) => label[u]));
          next[v] = m; pending[v] = m;
          if (m < label[v]) { changedBy[w.id].push(v); notes.push(`<b>${v}: ${label[v]} → ${m}</b>`); }
          else notes.push(`${v} stays ${label[v]}`);
        }
        const ghostsUsed = w.ghosts.filter((u) => w.owned.some((v) => neighbours(g, adj, v).includes(u)));
        snap({ lines: [3, 4], title: `Round ${round}: ${W(w.id)} updates its vertices`, focusW: w.id, focusV: w.owned, scan: [...scan], pending: [...pending],
          table: table([['changed', workers.map((x) => (x.id > w.id ? '…' : changedBy[x.id].map((v) => `${v}→${next[v]}`).join(' ') || '—'))]]),
          why: `${W(w.id)} takes the minimum over each owned vertex and its neighbours, using only data it already has. ` +
            (ghostsUsed.length ? `Remote neighbours are read from ghost copies (${ghostsUsed.map((u) => `ℓ(${u}) = ${label[u]}`).join(', ')}). ` : '') +
            (notes.length ? notes.join('; ') + '.' : 'It owns no vertices.') });
      }
      const items = [];
      for (const w of workers) for (const v of changedBy[w.id]) for (const h of holders[v]) items.push({ from: w.id, to: h, text: `ℓ(${v}) = ${next[v]}` });
      const m = new Map();
      for (const it of items) { const k = it.from + '>' + it.to; if (!m.has(k)) m.set(k, { from: it.from, to: it.to, kind: 'LABEL', items: [] }); m.get(k).items.push(it.text); }
      const msgs = [...m.values()].sort((a, b) => a.from - b.from || a.to - b.to);
      for (const x of msgs) { x.local = false; sent[x.from].msgs++; sent[x.from].items += x.items.length; total.msgs++; total.items += x.items.length; }
      label = next;
      const nChanged = changedBy.reduce((a, c) => a + c.length, 0);
      const interior = changedBy.flat().filter((v) => !holders[v].length);
      snap({ lines: [5], title: `Round ${round}: send changed boundary labels`, messages: msgs, changed: nChanged,
        why: msgs.length
          ? `Only <b>changed</b> labels of <b>boundary</b> vertices are sent, and only to workers that keep a ghost of them. Each worker batches its updates into one message per destination: ` +
            `${msgs.length} message(s), ${msgs.reduce((a, x) => a + x.items.length, 0)} item(s).` +
            (interior.length ? ` Changes to interior vertices (${interior.join(', ')}) stay local, because no other worker needs them.` : '')
          : (nChanged ? `${nChanged} label(s) changed, but only on interior vertices, so there is nothing to send.` : `No label changed anywhere, so there is nothing to send.`) });
      superstep++;
      if (!nChanged) {
        snap({ lines: [6, 7, 8], title: 'Termination detected', done: true,
          coord: `Σ|changed| = 0 and Σsent = Σreceived. HALT after ${superstep} supersteps.`,
          why: `Every worker reports 0 changes, and the barrier guarantees no update is still in flight, so no label can change again. ` +
            `Result: ${groups(label).map(([, vs]) => `{${vs.join(', ')}}`).join(', ')}. Totals: ${round} rounds, ${total.msgs} messages carrying ${total.items} items.` });
        break;
      }
      snap({ lines: [6, 7, 8], title: `Round ${round}: barrier and termination check`, changed: nChanged,
        coord: `BARRIER ${superstep}: Σ|changed| = ${nChanged} > 0, so run another round`,
        why: `Each worker reports how many of its labels changed: ${workers.map((w) => `${W(w.id)}: ${changedBy[w.id].length}`).join(', ')}. ` +
          `After the barrier every update has been delivered and written into the ghost copies, so the next round reads consistent labels. Σ = ${nChanged} > 0, so continue.` });
    }
    return { steps, own, workers, cutEdges, p, scheme };
  }

  // ───────────────────────── graphs ─────────────────────────

  /** Seeded PRNG (mulberry32). */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Random simple graph with n vertices, ≤ m distinct edges, integer weights in [1, maxW]. */
  function randomGraph(n, m, maxW, seed) {
    const r = rng(seed);
    const raw = [], seen = new Set();
    const maxM = (n * (n - 1)) / 2;
    m = Math.min(m, maxM);
    let guard = 0;
    while (raw.length < m && guard++ < 50 * m + 100) {
      const a = Math.floor(r() * n), b = Math.floor(r() * n);
      if (a === b) continue;
      const k = Math.min(a, b) * n + Math.max(a, b);
      if (seen.has(k)) continue;
      seen.add(k);
      raw.push([a, b, 1 + Math.floor(r() * maxW)]);
    }
    return makeGraph(n, raw);
  }

  /*
   * Main worked example — deliberately small (8 vertices, 8 edges).
   * p = 3, block partition, ⌈8/3⌉ = 3 per worker → W0 = {0,1,2}, W1 = {3,4,5}, W2 = {6,7}.
   *  - vertex 2 is isolated → the answer is a spanning *forest*
   *  - vertex 5 sees a tie: 4–5 and 5–7 both weigh 3; (3,4,5) ≺ (3,5,7) picks 4–5
   *  - phase 1 creates the chain 5 → 4 → 1, which pointer jumping shortcuts
   *  - two merging phases, then a phase that finds nothing and halts
   *  - all three worker pairs exchange messages (W0↔W1, W1↔W2, W0↔W2)
   * MSF: 0–3, 1–4, 6–7, 4–5, 5–7, 0–4   (weight 16)
   */
  const EXAMPLE = (function () {
    const g = makeGraph(8, [
      [0, 3, 1], [1, 4, 2], [6, 7, 2], [4, 5, 3], [5, 7, 3], [0, 4, 5], [1, 3, 6], [5, 6, 7],
    ]);
    g.name = 'Small example (8 vertices)';
    g.pos = {
      0: [200, 90], 1: [200, 330], 2: [90, 430],
      3: [400, 210], 4: [580, 210], 5: [580, 420],
      6: [770, 100], 7: [870, 330],
    };
    g.distPos = g.pos;
    g.view = [0, 0, 960, 500];
    g.distView = [0, 0, 960, 500];
    g.p = 3;
    g.labelT = { '0-4': 0.62, '1-4': 0.62, '5-6': 0.45 };
    return g;
  })();

  /* Larger preset for the playground (12 vertices, 14 edges, p = 3). */
  const EXAMPLE_LARGE = (function () {
    const g = makeGraph(12, [
      [0, 4, 2], [0, 1, 7], [4, 8, 5], [1, 8, 4], [2, 4, 11], [1, 5, 9], [5, 8, 9],
      [2, 9, 10], [2, 5, 3], [5, 9, 4], [6, 9, 8], [9, 10, 12], [6, 10, 1], [3, 11, 5],
    ]);
    g.name = 'Larger example (12 vertices)';
    g.pos = {
      0: [110, 110], 4: [150, 330], 1: [330, 70], 8: [340, 270],
      2: [450, 440], 5: [540, 250], 9: [700, 360],
      6: [860, 250], 10: [870, 450],
      3: [640, 70], 11: [850, 90], 7: [80, 470],
    };
    g.view = [0, 0, 960, 520];
    g.p = 3;
    g.labelT = { '1-5': 0.35, '5-8': 0.4, '2-9': 0.55, '2-4': 0.6, '4-8': 0.4 };
    return g;
  })();

  // small triangle for the "inconsistent tie-break" mistake slide
  const TRIANGLE = makeGraph(3, [[0, 1, 5], [1, 2, 5], [0, 2, 5]]);

  return {
    key, less, fmt, fmtKey, makeGraph, adjacency, UF, groups, kruskal, weightOf,
    seqTrace, coarseTrace, distTrace, ownerFn, rng, randomGraph,
    SEQ_CODE, DIST_CODE, EXAMPLE, EXAMPLE_LARGE, TRIANGLE,
    CC_SEQ_CODE, CC_DIST_CODE, ccReference, ccSeqTrace, ccDistTrace,
  };
});
