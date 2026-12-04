/* deck.js: one chart builder per results slide, and the wiring to Reveal.
 * Fragments in a slide's interpretation column drive its chart: the number of visible
 * fragments is the chart's step (annotations appear, series come into focus), and a fragment's
 * data-set merges into the chart's state (switch machine, graph, partitioner...). */
(function () {
  'use strict';
  const R = window.RESULTS, C = window.Charts;
  const { secs, pow10 } = C;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];

  const COL = { ray: '#338ced', erlang: '#e76624', er: '#00a888', grid: '#9887ef', ink: '#ebe7dc', mute: '#7d8a94', bar: '#aab4bb' };
  const NAME = { ray: 'Ray', erlang: 'Erlang', cc: 'CC', msf: 'MSF' };
  const IMPLS = ['ray', 'erlang'];
  const where = (rows, f) => rows.filter((r) => Object.entries(f).every(([k, v]) => r[k] === v));
  const one = (rows, f) => where(rows, f)[0];
  const x = (v, d = 2) => v.toFixed(d) + '×';
  const fmtN = (v) => v.toLocaleString('en-US');
  const GNAME = { 'er-1e5': 'Random 10⁵', 'er-1e6': 'Random 10⁶', 'er-1e7': 'Random 10⁷', 'skew-rmat-1e6': 'R-MAT 10⁶', 'skew-rmat-1e7': 'R-MAT 10⁷', 'skew-ba-1e6': 'BA 10⁶', 'skew-er-1e6': 'Random 10⁶' };
  const geomean = (a) => Math.exp(a.reduce((s, v) => s + Math.log(v), 0) / a.length);
  function niceTicks(max, n = 5, min = 0) {
    const raw = (max - min) / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const st = [1, 2, 2.5, 5, 10].find((m) => m * p >= raw) * p;
    const out = [];
    for (let v = Math.ceil(min / st) * st; v <= max + 1e-9; v += st) out.push(+v.toFixed(10));
    return { ticks: out, top: Math.ceil(max / st) * st };
  }
  // where two polylines cross, in log-log space
  function crossing(a, b) {
    for (let i = 0; i + 1 < a.length && i + 1 < b.length; i++) {
      const d0 = Math.log(a[i][1]) - Math.log(b[i][1]), d1 = Math.log(a[i + 1][1]) - Math.log(b[i + 1][1]);
      if (d0 * d1 < 0) {
        const t = d0 / (d0 - d1);
        const lx = Math.log(a[i][0]) + t * (Math.log(a[i + 1][0]) - Math.log(a[i][0]));
        const ly = Math.log(a[i][1]) + t * (Math.log(a[i + 1][1]) - Math.log(a[i][1]));
        return [Math.exp(lx), Math.exp(ly)];
      }
    }
    return null;
  }
  const W = 1000, H = 600;
  const LOGM = { type: 'log', domain: [600, 2e7], ticks: [1e3, 1e4, 1e5, 1e6, 1e7], fmt: pow10, label: 'edges' };

  // ═════════════ builders ═════════════
  const B = {};

  // CC rounds vs size: the y-axis zooms out when the grid appears
  B.rounds = {
    state: { grid: false },
    build(P, s) {
      const d = where(R.size.planck, { algo: 'cc', impl: 'ray' });
      const er = where(d, { graph_kind: 'er' }), gr = where(d, { graph_kind: 'grid' });
      const top = s.grid ? 480 : 12;
      const p = P.panel('p', { x: 90, y: 30, w: 680, h: 470 }, LOGM,
        { type: 'lin', domain: [0, top], ticks: s.grid ? [0, 100, 200, 300, 400] : [0, 2, 4, 6, 8, 10, 12], base: 0, label: 'rounds until labels stop changing' });
      const tip = (kind) => (pt) => [[kind + ', ' + pow10(pt[0]) + ' edges'], [pt[1] + ' rounds', ''], [fmtN(pt[2].n), 'vertices']];
      if (s.grid) {
        const diam = gr.map((r) => [r.m, 2 * Math.sqrt(r.n) - 1]);
        p.series('grid', gr.map((r) => [r.m, r.supersteps, r]), { color: COL.grid, tip: tip('Grid'), label: 'Grid  ' + gr[gr.length - 1].supersteps + ' rounds' });
        p.series('diam', diam, { color: COL.ink, dash: '4 7', width: 2, markers: false, step: 2 });
        p.note('gn', gr[1].m, gr[1].supersteps, -40, -70, [`${gr[1].supersteps} rounds`, `${fmtN(gr[1].n)} vertices, ${Math.round(Math.sqrt(gr[1].n))}×${Math.round(Math.sqrt(gr[1].n))}`], { step: 2 });
      }
      const last = er[er.length - 1];
      p.series('er', er.map((r) => [r.m, r.supersteps, r]), { color: COL.er, tip: tip('Random'), label: 'Random  ' + last.supersteps + ' rounds', labelDy: s.grid ? -8 : 6 });
      if (!s.grid) p.note('ern', er[0].m, er[0].supersteps, 40, -90, [`${er[0].supersteps} rounds at 10³ edges`, `${last.supersteps} rounds at 10⁷`]);
    },
  };

  // Borůvka phases vs n, against the log2 n bound
  B.phases = {
    state: {},
    build(P) {
      const d = where(R.size.planck, { algo: 'msf', impl: 'ray' });
      const er = where(d, { graph_kind: 'er' }), gr = where(d, { graph_kind: 'grid' });
      const p = P.panel('p', { x: 90, y: 30, w: 700, h: 470 },
        { type: 'log', domain: [150, 6e6], ticks: [1e3, 1e4, 1e5, 1e6], fmt: pow10, label: 'vertices n' },
        { type: 'lin', domain: [0, 23], ticks: [0, 5, 10, 15, 20], base: 0, label: 'Borůvka phases' });
      p.series('bound', er.map((r) => [r.n, Math.floor(Math.log2(r.n))]), { color: '#8b969e', dash: '7 6', width: 2, r: 4, hollow: true, label: '⌊log₂ n⌋ = 21', labelOpts: { cls: 'c-refl' },
        tip: (pt) => [[pow10(pt[0] * 4) + ' edges'], [pt[1] + ' phases', 'allowed']] });
      p.series('grid', gr.map((r) => [r.n, r.phases, r]), { color: COL.grid, label: 'Grid', labelDx: -20, labelDy: -16,
        tip: (pt) => [['Grid, ' + fmtN(pt[2].n) + ' vertices'], [pt[1] + ' phases', ''], [pt[2].supersteps + ' supersteps', '']] });
      const last = er[er.length - 1];
      p.series('er', er.map((r) => [r.n, r.phases, r]), { color: COL.er, label: 'Random  ' + last.phases + ' phases', labelDx: 22,
        tip: (pt) => [['Random, ' + fmtN(pt[2].n) + ' vertices'], [pt[1] + ' phases', ''], [pt[2].supersteps + ' supersteps', '']] });
      p.note('gap', last.n, last.phases, -60, -110, ['21 allowed, 9 needed'], { r: 15 });
      const mid = er[3];
      p.note('ss', mid.n, mid.phases, 60, 110, [`${mid.phases} phases = ${mid.supersteps} supersteps`, `CC on this graph: ${one(R.size.planck, { graph_kind: 'er', algo: 'cc', impl: 'ray', m: mid.m }).supersteps}`], { step: 1 });
    },
  };

  // time per superstep vs size, Ray vs Erlang
  B.perstep = {
    state: { machine: 'laptop' },
    build(P, s) {
      const d = where(R.size[s.machine], { graph_kind: 'er' });
      const ys = { type: 'log', domain: [0.04, 3000], ticks: [0.1, 1, 10, 100, 1000], fmt: (v) => (v < 1 ? v : String(v)), label: 'ms per superstep' };
      const xs = Object.assign({}, LOGM, { ticks: [1e3, 1e5, 1e7] });
      ['cc', 'msf'].forEach((algo, j) => {
        const p = P.panel(algo, { x: 90 + j * 470, y: 40, w: 380, h: 440 }, xs, ys, { title: algo === 'cc' ? 'Connected components' : 'Borůvka MSF' });
        const lines = {};
        for (const impl of IMPLS) {
          const pts = where(d, { algo, impl }).map((r) => [r.m, 1e3 * r.algo_s / r.supersteps, r]);
          lines[impl] = pts;
          p.series(impl, pts, { color: COL[impl], sid: impl, label: j === 1 ? NAME[impl] : null,
            tip: (pt) => [[NAME[impl] + ' ' + NAME[algo] + ', ' + pow10(pt[0]) + ' edges'], [secs(pt[1] / 1e3), 'per superstep'], [secs(pt[2].algo_s), 'total, ' + pt[2].supersteps + ' supersteps']] });
        }
        if (j === 0) {
          const r0 = lines.ray[0], e0 = lines.erlang[0];
          p.note('rf', r0[0], r0[1], 34, -46, [secs(r0[1] / 1e3) + ' (Ray)'], { step: 1 });
          p.note('ef', e0[0], e0[1], 60, 6, [secs(e0[1] / 1e3) + ' (Erlang)'], { step: 1 });
        }
        const cx = crossing(lines.ray, lines.erlang);
        if (cx) p.note('cx', cx[0], cx[1], j === 0 ? -20 : -30, j === 0 ? -150 : -150, ['lines cross', 'near ' + pow10(Math.pow(10, Math.round(Math.log10(cx[0])))) + ' edges'], { step: 2, anchor: 'end' });
      });
    },
  };

  // preparation vs algorithm, stacked
  B.prep = {
    state: { m: '1000000' },
    build(P, s) {
      const m = +s.m;
      const rows = ['ray:cc', 'erlang:cc', 'ray:msf', 'erlang:msf'];
      const get = (k) => { const [impl, algo] = k.split(':'); return one(R.size.planck, { graph_kind: 'er', impl, algo, m }); };
      const max = Math.max(...rows.map((k) => { const r = get(k); return r.load_s + r.partition_s + r.setup_s + r.algo_s; }));
      const nt = niceTicks(max * 1.05, 5);
      const p = P.panel('p', { x: 160, y: 30, w: 760, h: 470 },
        { type: 'lin', domain: [0, nt.top], ticks: nt.ticks, fmt: (v) => v + ' s', grid: true, label: 'seconds' },
        { type: 'band', domain: rows, fmt: (k) => NAME[k.split(':')[0]] + ' · ' + NAME[k.split(':')[1]] }, { ylOff: 0 });
      const SEG = [['load_s', '#4d5a65', 'load file'], ['partition_s', '#6b7882', 'partition'], ['setup_s', '#909ba3', 'ship to workers'], ['algo_s', null, 'algorithm']];
      rows.forEach((k) => {
        const r = get(k), impl = k.split(':')[0];
        let v = 0;
        const tipRows = [[NAME[impl] + ' ' + NAME[k.split(':')[1]] + ', ' + pow10(m) + ' edges']].concat(SEG.map(([f, , l]) => [secs(r[f]), l]));
        SEG.forEach(([f, c], i) => {
          const last = i === SEG.length - 1;
          const g = p.bar(k + f, k, v, v + r[f], { bw: 46, color: c || COL[impl], square: !last, sid: impl, tip: tipRows });
          if (!last) { g.w = Math.max(0, g.w - 2); }   // 2px surface gap between segments
          v += r[f];
        });
        const prep = r.load_s + r.partition_s + r.setup_s;
        const y = p.y(k);
        P.text(k + ':prep', p.box.x, y - 32, 'prep ' + secs(prep), { cls: 'c-lab2' });
        P.text(k + ':algo', p.box.x + 130, y - 32, 'algorithm ' + secs(r.algo_s), { cls: 'c-lab' });
      });
    },
  };

  // per-worker bars: edges, vertices, compute
  B.perworker = {
    state: { part: 'block', impl: 'erlang', algo: 'cc' },
    build(P, s) {
      const r = one(R.perWorker, { part: s.part, impl: s.impl, algo: s.algo });
      const rel = (a) => { const mu = a.reduce((x, y) => x + y, 0) / a.length; return a.map((v) => v / mu); };
      const cols = [['edges', 'Stored edges', COL.mute], ['vertices', 'Owned vertices', COL.mute], ['compute', 'Compute time', COL[s.impl]]];
      const ws = r.compute.map((_, i) => i);
      cols.forEach(([f, title, color], j) => {
        const vals = rel(r[f]);
        const p = P.panel(f, { x: 70 + j * 330, y: 50, w: 270, h: 440 },
          { type: 'band', domain: ws, fmt: String, label: 'worker' },
          { type: 'lin', domain: [0, 3.8], ticks: [0, 1, 2, 3], fmt: (v) => v + '×', base: 0, label: j === 0 ? 'relative to the average worker' : null },
          { title, ylOff: 52 });
        vals.forEach((v, i) => p.bar('b' + i, i, 0, v, { bw: 22, color, tip: [[title + ', worker ' + i], [x(v), 'of the average'], [f === 'compute' ? secs(r[f][i]) : fmtN(r[f][i]), f === 'compute' ? 'computing' : f]] }));
        p.hline('mean', 1);
        const mi = vals.indexOf(Math.max(...vals));
        P.text(f + ':max', p.x(mi), p.y(vals[mi]) - 12, 'max ' + x(vals[mi], 2), { cls: 'c-val', anchor: mi > 5 ? 'end' : 'middle' });
      });
    },
  };

  // heatmap: compute max/mean per graph x partitioner
  B.heat = {
    state: { impl: 'erlang' },
    build(P, s) {
      const graphs = ['skew-er-1e6', 'skew-ba-1e6', 'skew-rmat-1e6'], gl = { 'skew-er-1e6': 'Random', 'skew-ba-1e6': 'BA', 'skew-rmat-1e6': 'R-MAT' };
      const parts = ['hash', 'block', 'edge', 'edge-w'];
      const lo = [0x24, 0x2f, 0x38], hi = [0xeb, 0x62, 0x63];
      const fill = (v) => { const t = Math.max(0, Math.min(1, (v - 1) / 1.6)); return `rgb(${lo.map((c, i) => Math.round(c + (hi[i] - c) * t)).join(',')})`; };
      ['cc', 'msf'].forEach((algo, j) => {
        const x0 = 130 + j * 440, y0 = 70, cw = 125, ch = 100;
        P.text('t' + algo, x0, y0 - 40, algo === 'cc' ? 'Connected components' : 'Borůvka MSF', { cls: 'c-ttl' });
        graphs.forEach((g, gi) => P.text('g' + algo + g, x0 + gi * cw + cw / 2, y0 - 10, gl[g], { cls: 'c-cat', anchor: 'middle' }));
        parts.forEach((pt, pi) => {
          if (j === 0) P.text('p' + pt, x0 - 16, y0 + pi * ch + ch / 2 + 7, pt, { cls: 'c-cat', anchor: 'end' });
          graphs.forEach((g, gi) => {
            const r = one(R.skew, { graph_id: g, algo, impl: s.impl, partitioner: pt });
            const v = r.compute_max_mean, cx = x0 + gi * cw, cy = y0 + pi * ch;
            P.rect(`c${algo}${g}${pt}`, cx + 2, cy + 2, cw - 4, ch - 4, { cls: '', fill: fill(v), rx: 6 });
            P.text(`v${algo}${g}${pt}`, cx + cw / 2, cy + ch / 2 + 9, v.toFixed(2) + '×', { cls: v > 1.9 ? 'c-val-in big-in' : 'c-val big-in', anchor: 'middle' });
            P.add({ k: `h${algo}${g}${pt}`, t: 'hitr', x: cx, y: cy, w: cw, h: ch, tip: [[`${gl[g]} · ${pt} · ${NAME[s.impl]} ${NAME[algo]}`], [x(v), 'busiest worker vs average'], [x(r.edges_max_mean), 'edges, max/mean'], [x(r.vertices_max_mean), 'vertices, max/mean'], [secs(r.algo_s), 'algorithm time']] });
          });
        });
        P.rect('hl0' + algo, x0 - 4, y0 - 2, cw * 3 + 8, ch + 4, { cls: 'c-hl', rx: 10 });
        P.rect('hl1' + algo, x0 + 2 * cw - 4, y0 + ch - 2, cw + 8, ch + 4, { cls: 'c-hl', rx: 10, step: 1 });
      });
      // colour key
      const kx = 130, ky = 520;
      P.text('kt', kx, ky - 8, 'busiest worker ÷ average', { cls: 'c-lab2' });
      for (let i = 0; i <= 16; i++) P.rect('k' + i, kx + i * 26, ky, 26, 16, { cls: '', fill: fill(1 + i * 0.1) });
      [1, 1.4, 1.8, 2.2, 2.6].forEach((v) => P.text('kv' + v, kx + (v - 1) * 260 + 13, ky + 40, v.toFixed(1) + '×', { cls: 'c-tick', anchor: 'middle' }));
    },
  };

  // vertex-cost sweep
  B.vcost = {
    state: {},
    build(P) {
      const cs = [0, 2, 4, 8, 16, 32];
      const cases = [];
      for (const g of ['skew-rmat-1e6', 'skew-ba-1e6']) for (const algo of ['cc', 'msf']) for (const impl of IMPLS) {
        const pts = cs.map((c) => {
          const r = c === 0 ? one(R.vertexCost, { graph_id: g, algo, impl, partitioner: 'edge' }) : one(R.vertexCost, { graph_id: g, algo, impl, partitioner: 'edge-w', vertex_cost: c });
          return [c, r.compute_max_mean];
        });
        const ref = (pt) => one(R.vertexCost, { graph_id: g, algo, impl, partitioner: pt }).compute_max_mean;
        cases.push({ g, algo, impl, pts, hash: ref('hash'), block: ref('block') });
      }
      const gm = cs.map((c, i) => [c, geomean(cases.map((k) => k.pts[i][1]))]);
      const gh = geomean(cases.map((k) => k.hash)), gb = geomean(cases.map((k) => k.block));
      const p = P.panel('p', { x: 90, y: 30, w: 740, h: 460 },
        { type: 'band', domain: cs, fmt: (c) => 'c = ' + c, label: 'cost of one vertex, in edges' },
        { type: 'lin', domain: [0.95, 1.9], ticks: [1, 1.2, 1.4, 1.6, 1.8], fmt: (v) => v.toFixed(1) + '×', base: 1, label: 'busiest worker ÷ average (compute)' });
      p.hline('block', gb, { label: 'block ' + x(gb), labelAt: 'left' });
      p.hline('hash', gh, { label: 'hash ' + x(gh), labelAt: 'left' });
      cases.forEach((k, i) => p.series('c' + i, k.pts, { color: COL[k.impl], width: 2, markers: false, cls: 'c-thin', sid: 'cases',
        tip: null }));
      p.series('gm', gm, { color: COL.ink, width: 5, r: 7, sid: 'gm', tip: (pt) => [['c = ' + pt[0]], [x(pt[1]), 'geometric mean of 8 cases']] });
      p.note('n0', 0, gm[0][1], 40, -80, [x(gm[0][1])]);
      p.note('n4', 4, gm[2][1], 70, 40, [x(gm[2][1]) + ' at c = 4'], { step: 1 });
      p.note('n32', 32, gm[5][1], -40, -70, [x(gm[5][1])], { step: 2 });
    },
  };

  // runtime relative to hash
  B.skewtime = {
    state: { graph: 'skew-rmat-1e6' },
    focus: { 0: ['erlang'], 1: ['ray'] },
    build(P, s) {
      const cats = ['cc:block', 'cc:edge', 'cc:edge-w', 'msf:block', 'msf:edge', 'msf:edge-w'];
      const er = where(R.skewRuntime, { graph_id: 'skew-er-1e6' }).map((r) => r.time_vs_hash);
      const nlo = Math.min(...er), nhi = Math.max(...er);
      IMPLS.slice().reverse().forEach((impl, j) => {
        const p = P.panel(impl, { x: 90 + j * 470, y: 40, w: 390, h: 420 },
          { type: 'band', domain: cats, fmt: (c) => c.split(':')[1] },
          { type: 'lin', domain: [0.6, 1.9], ticks: [0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8], fmt: (v) => v.toFixed(1) + '×', label: j === 0 ? 'time ÷ time with hash' : null },
          { title: NAME[impl], noBase: true });
        P.rect(impl + ':noise', p.box.x, p.y(nhi), p.box.w, p.y(nlo) - p.y(nhi), { cls: 'c-band', sid: impl });
        p.hline('one', 1, { cls: 'c-ref-solid', sid: impl });
        ['CC', 'MSF'].forEach((g, gi) => {
          const cx = (p.x(cats[gi * 3]) + p.x(cats[gi * 3 + 2])) / 2;
          P.text(impl + ':g' + g, cx, p.box.y + p.box.h + 58, g, { cls: 'c-cat', anchor: 'middle' });
          P.line(impl + ':gl' + g, p.x(cats[gi * 3]) - 22, p.box.y + p.box.h + 38, p.x(cats[gi * 3 + 2]) + 22, p.box.y + p.box.h + 38, { cls: 'c-grid' });
        });
        cats.forEach((c) => {
          const [algo, part] = c.split(':');
          const r = one(R.skewRuntime, { graph_id: s.graph, algo, impl, partitioner: part });
          const tip = [[`${NAME[impl]} ${NAME[algo]} · ${part}`], [x(r.time_vs_hash), 'of hash'], [secs(r.algo_s), 'algorithm time'], [x(r.rel_lo) + ' – ' + x(r.rel_hi), 'range of 3 runs']];
          const g = p.bar(c, c, 1, r.time_vs_hash, { bw: 34, color: COL[impl], sid: impl, tip });
          const cx = g.x + g.w / 2;
          P.line(c + impl + ':wh', cx, p.y(r.rel_lo), cx, p.y(r.rel_hi), { cls: 'c-whisk', sid: impl });
          P.text(c + impl + ':v', cx, r.time_vs_hash >= 1 ? p.y(Math.max(r.rel_hi, r.time_vs_hash)) - 10 : p.y(Math.min(r.rel_lo, r.time_vs_hash)) + 24, x(r.time_vs_hash), { cls: 'c-val', anchor: 'middle', sid: impl });
        });
      });
    },
  };

  // block imbalance at 1e6 vs 1e7
  B.blockscale = {
    state: {},
    focus: { 0: ['erlang'], 1: ['ray'] },
    build(P) {
      const rows = ['erlang:cc', 'erlang:msf', 'ray:cc', 'ray:msf'];
      const p = P.panel('p', { x: 180, y: 30, w: 680, h: 460 },
        { type: 'lin', domain: [1, 3.8], ticks: [1, 1.5, 2, 2.5, 3, 3.5], fmt: (v) => v.toFixed(1) + '×', grid: true, base: 1, label: 'busiest worker ÷ average (compute), block partitioning, R-MAT' },
        { type: 'band', domain: rows, fmt: (k) => NAME[k.split(':')[0]] + ' · ' + NAME[k.split(':')[1]] });
      const e7 = one(R.skewPlanck, { graph_id: 'skew-rmat-1e7', partitioner: 'block', algo: 'cc', impl: 'ray' }).edges_max_mean;
      p.vline('edges', e7, { label: 'worker 0 stores ' + x(e7, 1) + ' the edges' });
      rows.forEach((k) => {
        const [impl, algo] = k.split(':');
        const a = one(R.skew, { graph_id: 'skew-rmat-1e6', partitioner: 'block', algo, impl }).compute_max_mean;
        const b = one(R.skewPlanck, { graph_id: 'skew-rmat-1e7', partitioner: 'block', algo, impl }).compute_max_mean;
        const y = p.y(k);
        P.add({ k: k + ':bar', t: 'bar', x: Math.min(p.x(a), p.x(b)), y: y - 2, w: Math.abs(p.x(b) - p.x(a)), h: 4, r: 0, fill: COL[impl], sid: impl });
        P.add({ k: k + ':a', t: 'circle', cx: p.x(a), cy: y, r: 9, fill: 'var(--bg)', stroke: COL[impl], sw: 3, sid: impl });
        P.add({ k: k + ':b', t: 'circle', cx: p.x(b), cy: y, r: 9, fill: COL[impl], stroke: 'var(--bg)', sw: 2, sid: impl });
        P.text(k + ':va', p.x(a) - 16, y + 6, x(a, 1), { cls: 'c-lab2', anchor: 'end', sid: impl });
        P.text(k + ':vb', p.x(b) + 16, y + 6, x(b, 1), { cls: 'c-val', sid: impl });
        P.add({ k: k + ':h', t: 'hitr', x: p.x(Math.min(a, b)) - 14, y: y - 16, w: Math.abs(p.x(b) - p.x(a)) + 28, h: 32, sid: impl, tip: [[NAME[impl] + ' ' + NAME[algo] + ', block'], [x(a), '10⁶ edges, laptop'], [x(b), '10⁷ edges, server']] });
      });
    },
  };

  // disconnected: rounds and phases
  B.disc = {
    state: {},
    build(P) {
      const gs = ['disc-big-only', 'disc-small-only', 'disc-big-plus-small'];
      const lab = { 'disc-big-only': 'big only', 'disc-small-only': 'small only', 'disc-big-plus-small': 'both' };
      const spec = [['cc', 'supersteps', 'CC rounds', [0, 72], [0, 10, 20, 30, 40, 50, 60]], ['msf', 'phases', 'Borůvka phases', [0, 10.8], [0, 2, 4, 6, 8, 10]]];
      spec.forEach(([algo, f, title, dom, ticks], j) => {
        const p = P.panel(algo, { x: 80 + j * 470, y: 50, w: 380, h: 400 },
          { type: 'band', domain: gs, fmt: (g) => lab[g] }, { type: 'lin', domain: dom, ticks, base: 0 }, { title });
        gs.forEach((g) => {
          const r = one(R.disconnected, { graph_id: g, algo, impl: 'erlang' });
          const v = r[f];
          p.bar(g, g, 0, v, { bw: 64, color: COL.bar, tip: [[lab[g]], [v + (algo === 'cc' ? ' rounds' : ' phases'), ''], [fmtN(r.n), 'vertices'], [fmtN(r.m), 'edges']] });
          P.text(algo + g + ':v', p.x(g), p.y(v) + 26, String(v), { cls: 'c-val-in', anchor: 'middle' });
        });
        if (algo === 'cc') p.note('ccn', 'disc-small-only', 50, 0, -40, ['set by the 50-vertex paths'], { step: 1, r: 16, anchor: 'middle' });
        else p.note('msfn', 'disc-big-only', 7, 0, -40, ['set by the big component'], { step: 2, r: 16, anchor: 'start' });
      });
    },
  };

  // straggler: slowdown vs delay
  B.straggler = {
    state: { machine: 'laptop' },
    build(P, s) {
      const d = where(R.straggler[s.machine], { graph_id: 'er-1e6' });
      const spec = [['cc', [-0.4, 0.6], [-0.4, -0.2, 0, 0.2, 0.4, 0.6]], ['msf', [-0.6, 5.6], [0, 1, 2, 3, 4, 5]]];
      spec.forEach(([algo, dom, ticks], j) => {
        const p = P.panel(algo, { x: 90 + j * 470, y: 40, w: 380, h: 440 },
          { type: 'lin', domain: [0, 54], ticks: [0, 10, 20, 30, 40, 50], label: 'delay per superstep (ms)' },
          { type: 'lin', domain: dom, ticks, base: 0, fmt: (v) => (v > 0 ? '+' : '') + (Math.abs(v) < 1 ? v.toFixed(1) : v) + ' s', label: j === 0 ? 'extra run time' : null },
          { title: algo === 'cc' ? 'CC  (10 supersteps)' : 'MSF  (103 supersteps)', noBase: true });
        const pr = where(d, { algo, impl: 'ray' });
        p.series('pred', pr.map((r) => [r.delay_ms, r.predicted_s]), { color: '#8b969e', dash: '7 6', width: 2, markers: false, label: j === 1 ? 'prediction' : null, labelOpts: { cls: 'c-refl' }, labelDy: -8, labelDx: -90 });
        for (const impl of IMPLS) {
          const rows = where(d, { algo, impl });
          p.series(impl, rows.map((r) => [r.delay_ms, r.slowdown_s, r]), { color: COL[impl], sid: impl, label: NAME[impl], labelDy: impl === 'ray' ? -14 : 18,
            tip: (pt) => [[`${NAME[impl]} ${NAME[algo]}, ${pt[0]} ms delay`], [(pt[1] < 0 ? '−' : '+') + secs(Math.abs(pt[1]) || 0), 'extra time'], [pt[2].predicted_s ? Math.round(100 * pt[1] / pt[2].predicted_s) + '%' : '—', 'of prediction']] });
        }
        if (algo === 'cc' && s.machine === 'laptop') {
          const e = one(d, { algo: 'cc', impl: 'erlang', delay_ms: 5 });
          p.note('neg', 5, e.slowdown_s, 40, 40, ['Erlang got faster'], { step: 1 });
        }
      });
    },
  };

  // straggler: % of prediction, laptop vs server
  B.stragglerpct = {
    state: {},
    build(P) {
      const rows = ['ray:cc', 'erlang:cc', 'ray:msf', 'erlang:msf'];
      const p = P.panel('p', { x: 180, y: 30, w: 680, h: 460 },
        { type: 'lin', domain: [-25, 112], ticks: [-20, 0, 20, 40, 60, 80, 100], fmt: (v) => v + '%', grid: true, base: 0, label: 'slowdown ÷ (supersteps × 50 ms)' },
        { type: 'band', domain: rows, fmt: (k) => NAME[k.split(':')[0]] + ' · ' + NAME[k.split(':')[1]] });
      p.vline('full', 100, { label: 'full delay' });
      rows.forEach((k) => {
        const [impl, algo] = k.split(':');
        const pct = (m) => { const r = one(R.straggler[m], { graph_id: 'er-1e6', algo, impl, delay_ms: 50 }); return 100 * r.slowdown_s / r.predicted_s; };
        const a = pct('laptop'), b = pct('planck'), y = p.y(k);
        P.add({ k: k + ':bar', t: 'bar', x: Math.min(p.x(a), p.x(b)), y: y - 2, w: Math.abs(p.x(b) - p.x(a)), h: 4, r: 0, fill: COL[impl], sid: algo });
        P.add({ k: k + ':a', t: 'circle', cx: p.x(a), cy: y, r: 9, fill: 'var(--bg)', stroke: COL[impl], sw: 3, sid: algo });
        P.add({ k: k + ':b', t: 'circle', cx: p.x(b), cy: y, r: 9, fill: COL[impl], stroke: 'var(--bg)', sw: 2, sid: algo });
        const left = a < b;
        P.text(k + ':va', p.x(a) + (left ? -16 : 16), y + 6, Math.round(a) + '%', { cls: 'c-lab2', anchor: left ? 'end' : 'start', sid: algo });
        P.text(k + ':vb', p.x(b) + (left ? 16 : -16), y + 6, Math.round(b) + '%', { cls: 'c-val', anchor: left ? 'start' : 'end', sid: algo });
        P.add({ k: k + ':h', t: 'hitr', x: p.x(Math.min(a, b)) - 14, y: y - 16, w: Math.abs(p.x(b) - p.x(a)) + 28, h: 32, tip: [[NAME[impl] + ' ' + NAME[algo] + ', 50 ms delay'], [Math.round(a) + '%', 'laptop'], [Math.round(b) + '%', 'server']] });
      });
    },
  };

  // laptop worker scaling
  B.workers = {
    state: { graph: 'skew-rmat-1e6' },
    focus: { 0: ['erlang'], 1: ['ray'] },
    build(P, s) {
      ['cc', 'msf'].forEach((algo, j) => {
        const p = P.panel(algo, { x: 90 + j * 500, y: 40, w: 330, h: 440 },
          { type: 'log2', domain: [0.85, 9.4], ticks: [1, 2, 4, 8], fmt: String, label: 'workers k' },
          { type: 'lin', domain: [0, 4.5], ticks: [0, 1, 2, 3, 4], fmt: (v) => v + '×', base: 0, label: j === 0 ? 'speed-up over 1 worker' : null },
          { title: algo === 'cc' ? 'Connected components' : 'Borůvka MSF' });
        P.rect(algo + ':slow', p.box.x, p.y(1), p.box.w, p.y(0) - p.y(1), { cls: 'c-band' });
        P.text(algo + ':slowt', p.box.x + 8, p.y(0) - 12, 'slower than 1 worker', { cls: 'c-band-text' });
        p.series('ideal', [[1, 1], [4.5, 4.5]], { color: '#8b969e', dash: '7 6', width: 2, markers: false });
        for (const impl of IMPLS) {
          const rows = where(R.workers, { graph_id: s.graph, algo, impl }).sort((a, b) => a.workers - b.workers);
          const t1 = rows[0].algo_s;
          p.series(impl, rows.map((r) => [r.workers, t1 / r.algo_s, r]), { color: COL[impl], sid: impl, label: NAME[impl] + ' ' + x(t1 / rows[rows.length - 1].algo_s, 1), labelDy: impl === 'ray' ? 14 : -4,
            tip: (pt) => [[`${NAME[impl]} ${NAME[algo]}, k = ${pt[0]}`], [x(pt[1]), 'speed-up'], [secs(pt[2].algo_s), 'algorithm time'], [C.bytes(pt[2].bytes), 'sent']] });
        }
      });
    },
  };

  // server worker scaling
  B.scale = {
    state: { graph: 'er-1e7' },
    focus: { 0: ['ray:msf'], 1: ['erlang:msf', 'erlang:cc'], 2: ['ray:cc'] },
    build(P, s) {
      ['msf', 'cc'].forEach((algo, j) => {
        const p = P.panel(algo, { x: 90 + j * 500, y: 40, w: 340, h: 440 },
          { type: 'log2', domain: [0.8, 84], ticks: [1, 2, 4, 8, 16, 32, 64], fmt: String, label: 'workers k' },
          { type: 'lin', domain: [0, 20], ticks: [0, 4, 8, 12, 16, 20], fmt: (v) => v + '×', base: 0, label: j === 0 ? 'speed-up over 1 worker' : null },
          { title: algo === 'cc' ? 'Connected components' : 'Borůvka MSF' });
        p.series('ideal', [[1, 1], [20, 20]], { color: '#8b969e', dash: '7 6', width: 2, markers: false });
        for (const impl of IMPLS) {
          const rows = where(R.scale, { graph_id: s.graph, algo, impl }).sort((a, b) => a.workers - b.workers);
          const best = rows.reduce((a, b) => (b.speedup > a.speedup ? b : a));
          p.series(impl, rows.map((r) => [r.workers, r.speedup, r]), { color: COL[impl], sid: impl + ':' + algo, label: NAME[impl], labelDy: impl === 'ray' ? -12 : 18,
            tip: (pt) => [[`${NAME[impl]} ${NAME[algo]}, k = ${pt[0]}`], [x(pt[1]), 'speed-up'], [secs(pt[2].algo_s), 'algorithm time'], [C.bytes(pt[2].bytes), 'sent']] });
          if (impl === 'ray' && algo === 'msf') p.note('rbest', best.workers, best.speedup, 0, -52, [x(best.speedup, 1) + ' at k = ' + best.workers], { step: 0, anchor: 'middle' });
          if (impl === 'erlang' && algo === 'msf') { const l = rows[rows.length - 1]; p.note('ebest', l.workers, l.speedup, -20, 80, [x(l.speedup, 1) + ' at k = 64'], { step: 1, anchor: 'end' }); }
        }
      });
    },
  };

  // coordination overhead and bytes
  B.overhead = {
    state: {},
    focus: { 0: ['ray'], 1: ['erlang', 'bytes'] },
    build(P) {
      const ks = [2, 4, 8, 16, 32, 64];
      const xs = { type: 'log2', domain: [1.7, 80], ticks: ks, fmt: String, label: 'workers k' };
      const p = P.panel('o', { x: 90, y: 40, w: 380, h: 440 }, xs,
        { type: 'lin', domain: [0, 25], ticks: [0, 5, 10, 15, 20, 25], fmt: (v) => v + ' ms', base: 0, label: 'not computing, per superstep' },
        { title: 'Coordination overhead' });
      for (const impl of IMPLS) {
        const rows = where(R.scale, { graph_id: 'er-1e7', algo: 'msf', impl }).filter((r) => r.workers > 1).sort((a, b) => a.workers - b.workers);
        p.series(impl, rows.map((r) => [r.workers, 1e3 * (r.algo_s - r.compute_max_s) / r.supersteps, r]), { color: COL[impl], sid: impl, label: NAME[impl], labelDy: impl === 'ray' ? -10 : 20,
          tip: (pt) => [[`${NAME[impl]} MSF, k = ${pt[0]}`], [pt[1].toFixed(1) + ' ms', 'not computing, per superstep'], [secs(pt[2].algo_s), 'total']] });
      }
      const q = P.panel('b', { x: 560, y: 40, w: 380, h: 440 }, xs,
        { type: 'lin', domain: [0, 2], ticks: [0, 0.5, 1, 1.5, 2], fmt: (v) => v + ' GB', base: 0 },
        { title: 'Data sent between workers' });
      for (const algo of ['msf', 'cc']) {
        const rows = where(R.scale, { graph_id: 'er-1e7', algo, impl: 'erlang' }).filter((r) => r.workers > 1).sort((a, b) => a.workers - b.workers);
        q.series(algo, rows.map((r) => [r.workers, r.bytes / 1e9, r]), { color: COL.ink, dash: algo === 'cc' ? '7 6' : null, hollow: algo === 'cc', sid: 'bytes', label: NAME[algo], labelDy: algo === 'cc' ? -10 : 20,
          tip: (pt) => [[`${NAME[algo]}, k = ${pt[0]}`], [C.bytes(pt[2].bytes), 'sent, both runtimes'], [fmtN(pt[2].messages), 'messages']] });
      }
    },
  };

  // two nodes vs one
  B.nodes = {
    state: {},
    build(P) {
      const rows = ['er-1e6:cc', 'er-1e6:msf', 'er-1e7:cc', 'er-1e7:msf', 'skew-rmat-1e7:cc', 'skew-rmat-1e7:msf'];
      const p = P.panel('p', { x: 210, y: 30, w: 650, h: 470 },
        { type: 'lin', domain: [0.5, 1.12], ticks: [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1], fmt: (v) => v.toFixed(1) + '×', grid: true, label: 'time on two pinned nodes ÷ time on one instance' },
        { type: 'band', domain: rows, fmt: (k) => GNAME[k.split(':')[0]] + ' · ' + NAME[k.split(':')[1]] });
      P.rect('fast', p.x(0.5), p.box.y, p.x(1) - p.x(0.5), p.box.h, { cls: 'c-band' });
      P.text('fastt', p.x(0.5) + 10, p.box.y + 22, '← two nodes faster', { cls: 'c-band-text' });
      p.vline('one', 1, { cls: 'c-ref-solid', label: 'same' });
      rows.forEach((k) => {
        const [g, algo] = k.split(':');
        IMPLS.forEach((impl, ii) => {
          const y = p.y(k) + (ii ? 13 : -13);
          const v = [16, 32].map((w) => one(R.nodes, { graph_id: g, algo, impl, workers: w, deploy: '2node' }));
          P.add({ k: k + impl + ':bar', t: 'bar', x: Math.min(p.x(v[0].vs_single), p.x(v[1].vs_single)), y: y - 1.5, w: Math.abs(p.x(v[1].vs_single) - p.x(v[0].vs_single)), h: 3, r: 0, fill: COL[impl] });
          v.forEach((r, wi) => {
            const single = one(R.nodes, { graph_id: g, algo, impl, workers: r.workers, deploy: 'single' });
            P.add({ k: k + impl + wi, t: 'circle', cx: p.x(r.vs_single), cy: y, r: 7.5, fill: wi ? COL[impl] : 'var(--bg)', stroke: wi ? 'var(--bg)' : COL[impl], sw: wi ? 2 : 2.5 });
            P.add({ k: k + impl + wi + ':h', t: 'hit', cx: p.x(r.vs_single), cy: y, r: 14, tip: [[`${GNAME[g]} ${NAME[algo]} · ${NAME[impl]} · k = ${r.workers}`], [x(r.vs_single), 'of one instance'], [secs(r.algo_s), 'two nodes'], [secs(single.algo_s), 'one instance']] });
          });
        });
      });
    },
  };

  // NUMA probe
  B.numa = {
    state: {},
    build(P) {
      const rows = ['unpinned', 'node0'];
      const lab = { unpinned: 'free to move', node0: 'pinned to socket 0' };
      const p = P.panel('p', { x: 210, y: 40, w: 650, h: 400 },
        { type: 'lin', domain: [0.9, 3.8], ticks: [1, 1.5, 2, 2.5, 3, 3.5], fmt: (v) => v + ' s', grid: true, label: 'algorithm time of the same single-worker job' },
        { type: 'band', domain: rows, fmt: (k) => lab[k] });
      R.numa.forEach((r) => {
        const y = p.y(r.mode) + (r.rep - 4.5) * 9;
        P.add({ k: 'd' + r.mode + r.rep, t: 'circle', cx: p.x(r.algo_s), cy: y, r: 8, fill: COL.ray, stroke: 'var(--bg)', sw: 2 });
        P.add({ k: 'h' + r.mode + r.rep, t: 'hit', cx: p.x(r.algo_s), cy: y, r: 14, tip: [[lab[r.mode] + ', run ' + r.rep], [secs(r.algo_s), 'algorithm time']] });
      });
      const slow = R.numa.filter((r) => r.mode === 'unpinned' && r.algo_s > 2);
      const pin = R.numa.filter((r) => r.mode === 'node0').map((r) => r.algo_s);
      if (slow.length) p.note('slow', slow[0].algo_s, 'unpinned', -50, 100, [`${slow.length} of 8 runs: ${secs(slow[0].algo_s)}`, 'same work, 3× slower'], { r: 34 });
      P.text('pinl', p.x(Math.max(...pin)) + 30, p.y('node0') + 6, `all 8: ${secs(Math.min(...pin))} – ${secs(Math.max(...pin))}`, { cls: 'c-note', step: 1 });
    },
  };
  // the note helper takes data coordinates; a band axis maps category -> position
  // (p.note calls sx(dx0), sy(dy0); band scales accept the category directly)

  window.ResultCharts = B;
  if (!window.document) return;   // node: test/smoke.js runs the builders without a DOM

  // ═════════════ static figures on the setup and partitioner slides ═════════════
  function rng(seed) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }
  function famFigs() {
    const draw = (id, nodes, edges) => {
      const svg = $('#' + id);
      if (!svg) return;
      svg.innerHTML = edges.map(([a, b]) => `<line x1="${nodes[a][0]}" y1="${nodes[a][1]}" x2="${nodes[b][0]}" y2="${nodes[b][1]}" stroke="#5a6771" stroke-width="2"/>`).join('') +
        nodes.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r || 5}" fill="#ebe7dc"/>`).join('');
    };
    let rnd = rng(7);
    const er = Array.from({ length: 16 }, (_, i) => [20 + (i % 8) * 37 + rnd() * 14, 18 + Math.floor(i / 8) * 50 + rnd() * 10]);
    const ee = [];
    for (let i = 0; i < 16; i++) for (let j = i + 1; j < 16; j++) if (rnd() < 0.17) ee.push([i, j]);
    draw('fam-er', er, ee);
    const gn = [], ge = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 9; c++) { gn.push([22 + c * 32, 15 + r * 30]); if (c) ge.push([r * 9 + c - 1, r * 9 + c]); if (r) ge.push([(r - 1) * 9 + c, r * 9 + c]); }
    draw('fam-grid', gn, ge);
    rnd = rng(3);
    const sn = [[90, 45, 9], [210, 45, 7]], se = [[0, 1]];
    for (let i = 0; i < 18; i++) { const a = (i / 18) * 2 * Math.PI; sn.push([90 + Math.cos(a) * 58, 45 + Math.sin(a) * 36, 4]); se.push([0, sn.length - 1]); }
    for (let i = 0; i < 9; i++) { const a = (i / 9) * 2 * Math.PI + 0.3; sn.push([210 + Math.cos(a) * 44, 45 + Math.sin(a) * 32, 4]); se.push([1, sn.length - 1]); }
    draw('fam-skew', sn, se);
    rnd = rng(11);
    const dn = [], de = [];
    for (let i = 0; i < 8; i++) { dn.push([40 + Math.cos(i) * 30 + rnd() * 8, 45 + Math.sin(i * 1.3) * 30]); if (i) de.push([i - 1, i]); if (i > 2) de.push([i - 3, i]); }
    for (let p = 0; p < 3; p++) for (let i = 0; i < 4; i++) { dn.push([120 + i * 22, 18 + p * 27]); if (i) de.push([dn.length - 2, dn.length - 1]); }
    for (let i = 0; i < 10; i++) dn.push([230 + (i % 5) * 14, 25 + Math.floor(i / 5) * 40, 4]);
    draw('fam-disc', dn, de);
  }
  function partFigs() {
    for (const [id, part] of [['pp-hash', 'hash'], ['pp-block', 'block'], ['pp-edge', 'edge'], ['pp-edgew', 'edge-w']]) {
      const svg = $('#' + id), r = one(R.perWorker, { part, impl: 'erlang', algo: 'cc' });
      if (!svg || !r) continue;
      const rel = (a) => { const mu = a.reduce((x, y) => x + y, 0) / a.length; return a.map((v) => v / mu); };
      const e = rel(r.edges), v = rel(r.vertices), y = (t) => 236 - t * 64;
      let s = '';
      e.forEach((t, i) => { s += `<rect x="${12 + i * 36}" y="${y(t)}" width="14" height="${236 - y(t)}" rx="2" fill="#7d8a94"/>`; });
      v.forEach((t, i) => { s += `<rect x="${28 + i * 36}" y="${y(t)}" width="14" height="${236 - y(t)}" rx="2" fill="none" stroke="#ebe7dc" stroke-width="1.5"/>`; });
      s += `<line x1="4" x2="296" y1="${y(1)}" y2="${y(1)}" stroke="#8b969e" stroke-dasharray="5 5" stroke-width="1.5"/>`;
      svg.innerHTML = s;
      const me = Math.max(...e), mv = Math.max(...v), bad = (t) => (t > 1.5 ? ' class="bad-c"' : '');
      svg.insertAdjacentHTML('afterend', `<div class="bal"><span>busiest worker's edges <b${bad(me)}>${me.toFixed(1)}×</b></span><span>busiest worker's vertices <b${bad(mv)}>${mv.toFixed(1)}×</b></span></div>`);
    }
  }

  // ═════════════ wiring ═════════════
  const charts = new Map();
  for (const sec of $$('section[data-chart]')) {
    const name = sec.dataset.chart, b = B[name];
    if (!b) continue;
    const host = $('.chart', sec);
    const chart = C.create(host, { w: W, h: H, build: b.build, state: b.state, focus: b.focus || {}, aria: $('h2', sec).textContent });
    chart.base = Object.assign({}, b.state);
    charts.set(sec, chart);
    const segs = $$('.seg[data-key]', sec);
    chart.onState = (st) => segs.forEach((g) => $$('button', g).forEach((bt) => bt.classList.toggle('on', String(st[g.dataset.key]) === bt.dataset.val)));
    segs.forEach((g) => g.addEventListener('click', (ev) => {
      const bt = ev.target.closest('button');
      if (bt) chart.set({ [g.dataset.key]: bt.dataset.val });
    }));
    chart.onState(chart.state);
  }
  function sync(sec, animate = true) {
    const chart = charts.get(sec);
    const frags = $$('.interp .fragment', sec);
    const vis = frags.filter((f) => f.classList.contains('visible'));
    const pts = $$('.interp .pt', sec);
    const cur = vis.filter((f) => f.classList.contains('pt')).pop() || pts.find((p) => p.classList.contains('lead'));
    pts.forEach((p) => p.classList.toggle('cur', p === cur));
    if (!chart) return;
    const st = Object.assign({}, chart.base);
    vis.forEach((f) => { if (f.dataset.set) Object.assign(st, JSON.parse(f.dataset.set)); });
    chart.set(st, animate);
    chart.step(vis.length);
  }

  famFigs();
  partFigs();
  const runs = R.runs.laptop + R.runs.planck;
  const tr = $('#t-runs');
  if (tr) tr.textContent = fmtN(runs);

  Reveal.initialize({
    width: 1600, height: 900, margin: 0.02, minScale: 0.2, maxScale: 2,
    center: false, hash: true, slideNumber: false, controls: true, progress: true,
    transition: 'fade', transitionSpeed: 'fast', backgroundTransition: 'none',
  });
  const footer = $('#part-footer');
  const setFooter = (sec) => {
    const part = sec && sec.dataset.part;
    const idx = Reveal.getIndices().h + 1, total = Reveal.getTotalSlides();
    footer.innerHTML = part ? `<b>${part}</b>&ensp;${idx} of ${total}` : '';
  };
  Reveal.on('ready', (e) => {
    $$('section').forEach((s) => sync(s, false));
    setFooter(e.currentSlide);
    // a deep link (#/4/0/2) restores fragments after 'ready'
    requestAnimationFrame(() => sync(Reveal.getCurrentSlide(), false));
  });
  Reveal.on('slidechanged', (e) => { sync(e.currentSlide, false); setFooter(e.currentSlide); });
  Reveal.on('fragmentshown', () => sync(Reveal.getCurrentSlide()));
  Reveal.on('fragmenthidden', () => sync(Reveal.getCurrentSlide()));
})();
