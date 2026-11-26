/* slides.js — wires the engine and views into the Reveal.js deck. */
(function () {
  'use strict';
  const C = window.BoruvkaCore, V = window.BoruvkaView;
  const G = C.EXAMPLE;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];

  // ───────── static figures ─────────
  function figProblem() {
    const svg = $('#fig-problem');
    const steps = C.seqTrace(G);
    const gv = new V.GraphView(svg, G, { pos: G.pos, view: G.view });
    gv.update(steps[steps.length - 1]);
  }

  function figRepr() {
    const d = C.distTrace(G, G.p, 'block');
    const lay = V.distLayout(G, d.own, G.p, 960, G.distPos);
    const svg = $('#fig-repr');
    const gv = new V.GraphView(svg, G, { pos: lay.pos, view: [0, 0, 960, lay.height - 90], own: d.own, boxes: lay.boxes });
    gv.update(d.steps[0]);

    const E = G.edges;
    const cell = (f) => E.map((e) => `<td style="padding:3px 8px;text-align:center">${f(e)}</td>`).join('');
    $('#repr-edges').innerHTML = '<table class="plain" style="font-size:16px">' +
      `<tr><th style="padding:3px 8px">id</th>${cell((e) => `<span class="muted">${e.id}</span>`)}</tr>` +
      `<tr><th style="padding:3px 8px">(u, v)</th>${cell((e) => `${e.u}–${e.v}`)}</tr>` +
      `<tr><th style="padding:3px 8px">w</th>${cell((e) => `<b>${e.w}</b>`)}</tr></table>`;
    const adj = C.adjacency(G);
    let html = '<table class="plain" style="font-size:16px"><thead><tr><th></th><th>owned vertex → (neighbour, w)</th><th>ghosts</th></tr></thead><tbody>';
    for (const w of d.workers) {
      html += `<tr><td><b style="color:var(--accent)">W${w.id}</b></td><td>` +
        w.owned.map((v) => `${v} → ${adj[v].map((id) => { const e = E[id]; const u = e.u === v ? e.v : e.u; return d.own[u] !== w.id ? `<u>${u}</u>·${e.w}` : `${u}·${e.w}`; }).join(', ') || '∅'}`).join('<br>') +
        `</td><td>{${w.ghosts.join(', ')}}</td></tr>`;
    }
    html += '</tbody></table><p class="muted" style="font-size:15px;margin-top:4px">An underlined neighbour lives on another worker, so its label is read from the ghost copy.</p>';
    $('#repr-workers').innerHTML = html;
  }

  function figTie() {
    const pts = [[0, -95], [95, 70], [-95, 70]];
    const draw = (gid, cx, chosen, arrows) => {
      const g = $(gid);
      const P = pts.map(([x, y]) => [cx + x, 185 + y]);
      const edges = [[0, 1], [1, 2], [0, 2]];
      for (const [a, b] of edges) {
        const on = chosen.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
        V.svgEl('line', { x1: P[a][0], y1: P[a][1], x2: P[b][0], y2: P[b][1], class: 'edge' + (on ? ' tree' : ''), style: on ? `stroke:${gid === '#tie-left' ? '#4ade80' : '#f87171'}` : '' }, g);
        const wg = V.svgEl('g', { class: 'wlabel', transform: `translate(${(P[a][0] + P[b][0]) / 2},${(P[a][1] + P[b][1]) / 2})` }, g);
        V.svgEl('rect', { x: -10, y: -11, width: 20, height: 22, rx: 6 }, wg);
        V.svgEl('text', { 'text-anchor': 'middle', y: 5 }, wg).textContent = '5';
      }
      for (const [from, to] of arrows) {
        const [x1, y1] = P[from], [x2, y2] = P[to];
        const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy);
        const nx = -dy / L, ny = dx / L;
        const s = 0.25, e = 0.62, off = 18;
        V.svgEl('line', { x1: x1 + dx * s + nx * off, y1: y1 + dy * s + ny * off, x2: x1 + dx * e + nx * off, y2: y1 + dy * e + ny * off, stroke: '#fbbf24', 'stroke-width': 2.5, 'marker-end': 'url(#tie-arrow)' }, g);
      }
      P.forEach(([x, y], i) => {
        const vg = V.svgEl('g', { class: 'vert', transform: `translate(${x},${y})` }, g);
        V.svgEl('circle', { r: 20, class: 'vbody', style: `fill:${V.compColor(i)}` }, vg);
        V.svgEl('text', { 'text-anchor': 'middle', y: 6, class: 'vid' }, vg).textContent = i;
      });
    };
    const svg = $('#fig-tie');
    const defs = V.svgEl('defs', {}, svg);
    const mk = V.svgEl('marker', { id: 'tie-arrow', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' }, defs);
    V.svgEl('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#fbbf24' }, mk);
    draw('#tie-left', 150, [[0, 1], [0, 2]], [[0, 1], [1, 0], [2, 0]]);
    draw('#tie-right', 470, [[0, 1], [1, 2], [0, 2]], [[0, 1], [1, 2], [2, 0]]);
  }

  // ───────── pseudocode walk-throughs ─────────
  function setupWalks() {
    for (const sec of $$('section.walk')) {
      const code = sec.dataset.code === 'dist' ? C.DIST_CODE : C.SEQ_CODE;
      const pre = $('pre.code-block', sec);
      pre.innerHTML = code.map((ln, i) => `<span class="ln" data-n="${i + 1}"><span class="no">${i + 1}</span>${V.esc(ln).replace(/(▷.*)$/, '<span class="cm">$1</span>')}</span>`).join('');
    }
  }
  function refreshWalk(sec) {
    if (!sec || !sec.classList.contains('walk')) return;
    const frags = $$('.fragment', sec);
    const vis = frags.filter((f) => f.classList.contains('visible'));
    const cur = vis[vis.length - 1];
    const seen = new Set(vis.slice(0, -1).flatMap((f) => f.dataset.line.split(',').map(Number)));
    const hl = new Set(cur ? cur.dataset.line.split(',').map(Number) : []);
    for (const ln of $$('.ln', sec)) {
      const n = +ln.dataset.n;
      ln.classList.toggle('hl', hl.has(n));
      ln.classList.toggle('seen', seen.has(n) && !hl.has(n));
    }
    const note = $('.note', sec);
    note.innerHTML = cur
      ? `<span class="ln-ref">line${cur.dataset.line.includes(',') ? 's' : ''} ${cur.dataset.line.replace(',', '–')} · ${vis.length}/${frags.length}</span>${cur.dataset.note}`
      : '<span class="muted">Press → to walk through the code, one line at a time.</span>';
  }

  // ───────── visualisations ─────────
  const vizBySection = new Map();
  function setupViz() {
    for (const sec of $$('section[data-viz]')) {
      const kind = sec.dataset.viz;
      const host = $('.viz-host', sec);
      if (kind === 'playground') { setupPlayground(sec, host); continue; }
      const cfg = kind === 'dist' ? { mode: 'dist', g: G, p: G.p, scheme: 'block' } : { mode: kind, g: G };
      vizBySection.set(sec, new V.Viz(host, cfg));
    }
  }

  function setupPlayground(sec, host) {
    let mode = 'seq';
    const segBtns = $$('#pg-mode button', sec);
    segBtns.forEach((b) => (b.onclick = () => { mode = b.dataset.mode; segBtns.forEach((x) => x.classList.toggle('on', x === b)); build(); }));
    const preset = $('#pg-preset', sec);
    const syncInputs = () => {
      const rnd = preset.value === 'random';
      for (const id of ['#pg-n', '#pg-m', '#pg-w', '#pg-seed']) $(id, sec).disabled = !rnd;
      if (!rnd) $('#pg-p', sec).value = preset.value === 'small' ? C.EXAMPLE.p : C.EXAMPLE_LARGE.p;
    };
    preset.onchange = () => { syncInputs(); build(); };
    $('#pg-go', sec).onclick = build;
    let viz = null;
    function build() {
      const num = (id, lo, hi) => Math.max(lo, Math.min(hi, Math.floor(+$(id, sec).value || lo)));
      let g;
      if (preset.value === 'small') g = C.EXAMPLE;
      else if (preset.value === 'large') g = C.EXAMPLE_LARGE;
      else {
        const n = num('#pg-n', 1, 40);
        g = C.randomGraph(n, num('#pg-m', 0, 200), num('#pg-w', 1, 99), num('#pg-seed', 0, 1e9));
        g.name = 'random';
      }
      const p = num('#pg-p', 1, 6);
      const scheme = $('#pg-scheme', sec).value;
      const cfg = { mode, g, p, scheme, seed: +$('#pg-seed', sec).value || 1 };
      if (!viz) { viz = new V.Viz(host, cfg); vizBySection.set(sec, viz); } else viz.load(cfg);
      const last = viz.steps[viz.steps.length - 1];
      const ref = C.kruskal(g);
      const okSet = last.F.length === ref.length && [...last.F].sort((a, b) => a - b).every((x, i) => x === ref[i]);
      $('#pg-verdict', sec).innerHTML = (okSet ? '<span class="ok-c">✓ matches Kruskal</span>' : '<span class="bad-c">✗ differs from Kruskal</span>') +
        ` · V=${g.n} E=${g.edges.length} · MSF weight ${C.weightOf(g, ref)} · ${last.phase - 1} phase(s)`;
    }
    // shareable setups: ?pgmode=dist&pgpreset=random&pgp=3&pgseed=7&pgn=14&pgm=22&pgscheme=hash
    const q = new URLSearchParams(location.search);
    if (q.has('pgpreset')) preset.value = q.get('pgpreset');
    for (const k of ['n', 'm', 'w', 'seed', 'p', 'scheme']) if (q.has('pg' + k)) $('#pg-' + k, sec).value = q.get('pg' + k);
    if (q.has('pgmode')) { mode = q.get('pgmode'); segBtns.forEach((x) => x.classList.toggle('on', x.dataset.mode === mode)); }
    const keepP = q.has('pgp') ? $('#pg-p', sec).value : null;
    syncInputs();
    if (keepP) $('#pg-p', sec).value = keepP;
    build();
  }

  // ───────── keyboard: step controls on visualisation slides ─────────
  function currentViz() {
    const sec = Reveal.getCurrentSlide();
    return sec ? vizBySection.get(sec) : null;
  }
  window.addEventListener('keydown', (ev) => {
    const viz = currentViz();
    if (!viz) return;
    const t = ev.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT') && t.type !== 'range') return;
    let handled = true;
    if (ev.shiftKey && ev.key === 'ArrowRight') { viz.pause(); viz.go(viz.i + 1); }
    else if (ev.shiftKey && ev.key === 'ArrowLeft') { viz.pause(); viz.go(viz.i - 1); }
    else if (ev.shiftKey && (ev.key === ' ' || ev.code === 'Space')) viz.toggle();
    else if (ev.shiftKey && (ev.key === 'Home')) { viz.pause(); viz.go(0); }
    else handled = false;
    if (handled) { ev.preventDefault(); ev.stopImmediatePropagation(); }
  }, true);

  // ───────── boot ─────────
  figProblem();
  figRepr();
  figTie();
  setupWalks();
  setupViz();

  // optional deep link: index.html?step=12#/8 opens every visualisation at step 12
  const qs = new URLSearchParams(location.search);
  if (qs.has('step')) vizBySection.forEach((v) => v.go((+qs.get('step') || 1) - 1));

  Reveal.initialize({
    width: 1600, height: 900, margin: 0.02, minScale: 0.2, maxScale: 2,
    center: false, hash: true, slideNumber: 'c/t', controls: true, progress: true,
    transition: 'fade', transitionSpeed: 'fast', backgroundTransition: 'none',
  });
  Reveal.on('slidechanged', (e) => { V.ALL.forEach((v) => v.pause()); refreshWalk(e.currentSlide); });
  Reveal.on('fragmentshown', () => refreshWalk(Reveal.getCurrentSlide()));
  Reveal.on('fragmenthidden', () => refreshWalk(Reveal.getCurrentSlide()));
  Reveal.on('ready', (e) => refreshWalk(e.currentSlide));
})();
