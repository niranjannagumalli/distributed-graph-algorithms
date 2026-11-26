/*
 * view.js — SVG graph rendering + the step player used by every visualisation.
 * A view never computes algorithm state itself: it only draws a snapshot
 * produced by core.js.
 */
(function () {
  'use strict';
  const C = window.BoruvkaCore;
  const NS = 'http://www.w3.org/2000/svg';
  const PALETTE = ['#60a5fa', '#f472b6', '#34d399', '#a78bfa', '#22d3ee', '#a3e635', '#fb923c', '#e879f9',
    '#2dd4bf', '#818cf8', '#fda4af', '#86efac'];
  const compColor = (c) => (c < PALETTE.length ? PALETTE[c] : `hsl(${(c * 137.508) % 360} 70% 68%)`);

  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function h(tag, cls, html, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    if (parent) parent.appendChild(e);
    return e;
  }
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  // ───────────── layouts ─────────────

  /** Deterministic force-directed layout (Fruchterman–Reingold) for random graphs. */
  function forceLayout(g, W, H, seed) {
    const r = C.rng(seed || 1), n = g.n;
    const P = [];
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      P.push([W / 2 + (W / 3) * Math.cos(a) + r() * 20, H / 2 + (H / 3) * Math.sin(a) + r() * 20]);
    }
    const k = Math.sqrt((W * H) / Math.max(1, n)) * 0.75;
    let t = W / 8;
    for (let it = 0; it < 350; it++) {
      const d = P.map(() => [0, 0]);
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        let dx = P[i][0] - P[j][0], dy = P[i][1] - P[j][1];
        const dist = Math.max(0.01, Math.hypot(dx, dy));
        const f = (k * k) / dist;
        dx /= dist; dy /= dist;
        d[i][0] += dx * f; d[i][1] += dy * f; d[j][0] -= dx * f; d[j][1] -= dy * f;
      }
      for (const e of g.edges) {
        let dx = P[e.u][0] - P[e.v][0], dy = P[e.u][1] - P[e.v][1];
        const dist = Math.max(0.01, Math.hypot(dx, dy));
        const f = (dist * dist) / k;
        dx /= dist; dy /= dist;
        d[e.u][0] -= dx * f; d[e.u][1] -= dy * f; d[e.v][0] += dx * f; d[e.v][1] += dy * f;
      }
      for (let i = 0; i < n; i++) {
        // weak gravity keeps isolated vertices on screen
        d[i][0] += (W / 2 - P[i][0]) * 0.02 * k / 10; d[i][1] += (H / 2 - P[i][1]) * 0.02 * k / 10;
        const len = Math.max(0.01, Math.hypot(d[i][0], d[i][1]));
        P[i][0] += (d[i][0] / len) * Math.min(len, t);
        P[i][1] += (d[i][1] / len) * Math.min(len, t);
      }
      t *= 0.985;
    }
    // normalise into the box with a margin
    const m = 45;
    const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const sx = (W - 2 * m) / Math.max(1, x1 - x0), sy = (H - 2 * m) / Math.max(1, y1 - y0);
    const pos = {};
    P.forEach((p, i) => { pos[i] = [m + (p[0] - x0) * (n > 1 ? sx : 0) + (n > 1 ? 0 : W / 2 - m), m + (p[1] - y0) * (n > 1 ? sy : 0) + (n > 1 ? 0 : H / 2 - m)]; });
    return pos;
  }

  /** Distributed layout: one column ("box") per worker, vertices inside their owner's box. */
  function distLayout(g, own, p, W, given) {
    const boxes = [];
    let pos;
    if (given) {
      pos = given;
      const allY = Object.values(pos).map((q) => q[1]);
      const top = Math.min(...allY) - 72, bot = Math.max(...allY) + 48;
      for (let i = 0; i < p; i++) {
        const vs = Object.keys(pos).map(Number).filter((v) => own[v] === i);
        const xs = vs.map((v) => pos[v][0]);
        const x0 = Math.min(...xs) - 70, x1 = Math.max(...xs) + 70;
        const w = Math.max(x1 - x0, 210);
        boxes.push({ x: x0 + (x1 - x0 - w) / 2, y: top, w, h: bot - top });
      }
    } else {
      pos = {};
      const gap = 36, m = 14;
      const bw = (W - 2 * m - (p - 1) * gap) / p;
      const counts = Array.from({ length: p }, (_, i) => own.filter((o) => o === i).length);
      const maxCount = Math.max(...counts, 1);
      const bh = Math.max(240, Math.min(420, 110 + 26 * maxCount));
      for (let i = 0; i < p; i++) {
        const bx = m + i * (bw + gap), by = 14;
        boxes.push({ x: bx, y: by, w: bw, h: bh });
        const vs = own.map((o, v) => (o === i ? v : -1)).filter((v) => v >= 0);
        // vertices on an ellipse inside the box; rotated per worker to avoid collinear rows
        const cx = bx + bw / 2, cy = by + 50 + (bh - 50) / 2;
        const rx = Math.max(0, bw / 2 - 42), ry = Math.max(0, (bh - 50) / 2 - 34);
        vs.forEach((v, k) => {
          if (vs.length === 1) { pos[v] = [cx, cy]; return; }
          const a = -Math.PI / 2 + (2 * Math.PI * k) / vs.length + i * 0.6;
          pos[v] = [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
        });
      }
    }
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { pos, boxes, height: bottom + 96 };
  }

  // ───────────── GraphView ─────────────

  class GraphView {
    /**
     * opts: { pos, view:[x,y,w,h], own?:int[], p?:int, boxes?:[], workers?:[] , small?:bool }
     */
    constructor(svg, g, opts) {
      this.svg = svg; this.g = g; this.o = opts;
      svg.setAttribute('viewBox', opts.view.join(' '));
      svg.classList.add('graph');
      svg.innerHTML = '';
      const defs = svgEl('defs', {}, svg);
      const mk = svgEl('marker', { id: 'arrow-' + (GraphView.uid = (GraphView.uid || 0) + 1), viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
      svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }, mk);
      this.arrowId = mk.id;
      this.L = {};
      for (const k of ['boxes', 'edges', 'weights', 'net', 'verts']) this.L[k] = svgEl('g', { class: 'layer-' + k }, svg);

      this.boxEls = [];
      if (opts.boxes) {
        opts.boxes.forEach((b, i) => {
          const gg = svgEl('g', { class: 'wbox' }, this.L.boxes);
          svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 14 }, gg);
          const t = svgEl('text', { x: b.x + 16, y: b.y + 26, class: 'wbox-title' }, gg);
          t.textContent = `W${i}`;
          const sub = svgEl('text', { x: b.x + 56, y: b.y + 26, class: 'wbox-sub' }, gg);
          const owned = opts.own.map((o, v) => (o === i ? v : -1)).filter((v) => v >= 0);
          sub.textContent = `owns {${owned.join(', ')}}`;
          const narrow = b.w < 300;
          const loc = svgEl('text', narrow ? { x: b.x + 16, y: b.y + 46, class: 'wbox-local' } : { x: b.x + b.w - 14, y: b.y + 26, class: 'wbox-local', 'text-anchor': 'end' }, gg);
          this.boxEls.push({ g: gg, local: loc, b });
        });
      }

      this.edgeEls = g.edges.map((e) => {
        const [x1, y1] = opts.pos[e.u], [x2, y2] = opts.pos[e.v];
        const line = svgEl('line', { x1, y1, x2, y2, class: 'edge' }, this.L.edges);
        if (opts.own && opts.own[e.u] !== opts.own[e.v]) line.classList.add('cut');
        const t = (g.labelT && g.labelT[`${e.u}-${e.v}`]) || 0.5;
        const mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t;
        if (opts.noWeights) return { line, wg: null };
        const wg = svgEl('g', { class: 'wlabel', transform: `translate(${mx},${my})` }, this.L.weights);
        const txt = String(e.w);
        svgEl('rect', { x: -12 - 5 * (txt.length - 1), y: -13, width: 24 + 10 * (txt.length - 1), height: 26, rx: 7 }, wg);
        const tt = svgEl('text', { 'text-anchor': 'middle', y: 6 }, wg);
        tt.textContent = txt;
        return { line, wg };
      });

      const R = opts.small ? 17 : 21;
      this.vertEls = [];
      for (let v = 0; v < g.n; v++) {
        const [x, y] = opts.pos[v];
        const gg = svgEl('g', { class: 'vert', transform: `translate(${x},${y})` }, this.L.verts);
        const halo = svgEl('circle', { r: R + 7, class: 'halo' }, gg);
        const c = svgEl('circle', { r: R, class: 'vbody' }, gg);
        const t = svgEl('text', { 'text-anchor': 'middle', y: 6, class: 'vid' }, gg);
        t.textContent = v;
        const tag = svgEl('text', { x: R + 3, y: -R + 2, class: 'vtag' }, gg);
        this.vertEls.push({ g: gg, c, halo, tag });
      }
    }

    /** Draw a snapshot. */
    update(s) {
      const g = this.g, E = g.edges;
      const inF = new Set(s.F || []);
      const set = (arr) => new Set(arr || []);
      const scan = set(s.scan), cand = set(s.cand), moe = set(s.moe), added = set(s.added), reject = set(s.reject);
      const cheap = new Set((s.cheapest || []).map(([, id]) => id));
      E.forEach((e, i) => {
        const { line, wg } = this.edgeEls[i];
        const lu = s.label[e.u], lv = s.label[e.v];
        const cls = ['edge'];
        if (this.o.own && this.o.own[e.u] !== this.o.own[e.v]) cls.push('cut');
        if (inF.has(e.id)) cls.push('tree');
        else if (lu === lv) cls.push('internal');
        if (cheap.has(e.id) || cand.has(e.id)) cls.push('cand');
        if (moe.has(e.id)) cls.push('moe');
        if (scan.has(e.id)) cls.push('scan');
        if (added.has(e.id)) cls.push('added');
        if (reject.has(e.id)) cls.push('reject');
        line.setAttribute('class', cls.join(' '));
        line.style.stroke = inF.has(e.id) ? compColor(lu) : '';
        if (wg) wg.setAttribute('class', 'wlabel' + (scan.has(e.id) || added.has(e.id) || reject.has(e.id) ? ' hot' : '') +
          (!inF.has(e.id) && lu === lv ? ' dim' : '') + (cheap.has(e.id) || cand.has(e.id) || moe.has(e.id) ? ' cand' : ''));
      });
      const focusV = set(s.focusV);
      for (let v = 0; v < g.n; v++) {
        const el = this.vertEls[v];
        el.c.style.fill = compColor(s.label[v]);
        const pend = s.pending && s.pending[v] != null && s.pending[v] !== s.label[v] ? s.pending[v] : null;
        el.tag.textContent = pend != null ? `ℓ${s.label[v]}→${pend}` : `ℓ${s.label[v]}`;
        el.tag.style.fill = compColor(pend != null ? pend : s.label[v]);
        el.c.style.stroke = pend != null ? compColor(pend) : '';
        let cls = 'vert';
        if (focusV.has(v)) cls += ' focus';
        if (s.focusW != null && this.o.own && this.o.own[v] !== s.focusW) cls += ' dimv';
        el.g.setAttribute('class', cls);
      }
      // worker boxes + messages
      this.boxEls.forEach((b, i) => {
        b.g.setAttribute('class', 'wbox' + (s.focusW === i ? ' focus' : ''));
        const loc = (s.messages || []).filter((m) => m.local && m.from === i).reduce((a, m) => a + m.items.length, 0);
        b.local.textContent = loc ? `↺ ${loc} local item${loc > 1 ? 's' : ''}` : '';
      });
      this.drawMessages(s.messages || []);
    }

    drawMessages(msgs) {
      const L = this.L.net;
      L.innerHTML = '';
      if (!this.o.boxes) return;
      const pairs = new Map();
      for (const m of msgs) {
        if (m.local) continue;
        const k = m.from + '>' + m.to;
        if (!pairs.has(k)) pairs.set(k, { from: m.from, to: m.to, parts: [] });
        pairs.get(k).parts.push(`${m.kind}×${m.items.length}`);
      }
      const B = this.o.boxes;
      const bottom = Math.max(...B.map((b) => b.y + b.h));
      const labelled = pairs.size <= 4; // with many pairs the list under the graph is clearer
      for (const pr of pairs.values()) {
        const a = B[pr.from], b = B[pr.to];
        const fwd = pr.from < pr.to;
        const sx = a.x + a.w / 2 + (fwd ? 18 : -18), ex = b.x + b.w / 2 + (fwd ? -18 : 18);
        const sy = a.y + a.h, ey = b.y + b.h;
        const span = Math.abs(pr.from - pr.to);
        const cy = bottom + (fwd ? 34 : 78) + 10 * (span - 1);
        const path = svgEl('path', { d: `M${sx},${sy} Q${(sx + ex) / 2},${cy} ${ex},${ey}`, class: 'msg' + (fwd ? '' : ' back'), 'marker-end': `url(#${this.arrowId})` }, L);
        path.style.setProperty('--len', 1);
        if (!labelled) continue;
        const my = 0.5 * ((sy + ey) / 2) + 0.5 * cy;
        const lbl = svgEl('g', { class: 'msg-label', transform: `translate(${(sx + ex) / 2},${my})` }, L);
        const text = `W${pr.from}→W${pr.to}: ${pr.parts.join(' + ')}`;
        svgEl('rect', { x: -text.length * 4.1 - 8, y: -12, width: text.length * 8.2 + 16, height: 24, rx: 12 }, lbl);
        const t = svgEl('text', { 'text-anchor': 'middle', y: 5 }, lbl);
        t.textContent = text;
      }
    }
  }

  /** Contracted graph: one super-vertex per component, lightest edge per pair. */
  function drawSuper(svg, g, pos, view, s) {
    svg.setAttribute('viewBox', view.join(' '));
    svg.innerHTML = '';
    const groups = C.groups(s.label);
    const cen = new Map();
    for (const [c, vs] of groups) {
      const x = vs.reduce((a, v) => a + pos[v][0], 0) / vs.length, y = vs.reduce((a, v) => a + pos[v][1], 0) / vs.length;
      cen.set(c, { x, y, size: vs.length });
    }
    const best = new Map();
    for (const e of g.edges) {
      const a = s.label[e.u], b = s.label[e.v];
      if (a === b) continue;
      const k = Math.min(a, b) + ':' + Math.max(a, b);
      if (!best.has(k) || C.less(e, best.get(k))) best.set(k, e);
    }
    const cand = new Set(s.cand || []);
    const eg = svgEl('g', {}, svg), lg = svgEl('g', {}, svg), vg = svgEl('g', {}, svg);
    for (const [k, e] of best) {
      const [a, b] = k.split(':').map(Number);
      const A = cen.get(a), Bc = cen.get(b);
      svgEl('line', { x1: A.x, y1: A.y, x2: Bc.x, y2: Bc.y, class: 'sedge' + (cand.has(e.id) ? ' cand' : '') }, eg);
      const wg = svgEl('g', { class: 'wlabel' + (cand.has(e.id) ? ' cand' : ''), transform: `translate(${(A.x + Bc.x) / 2},${(A.y + Bc.y) / 2})` }, lg);
      svgEl('rect', { x: -26, y: -20, width: 52, height: 40, rx: 9 }, wg);
      const t = svgEl('text', { 'text-anchor': 'middle', y: 10 }, wg);
      t.textContent = String(e.w);
    }
    for (const [c, P] of cen) {
      const gg = svgEl('g', { transform: `translate(${P.x},${P.y})`, class: 'svert' }, vg);
      const r = 30 + 12 * Math.sqrt(P.size);
      svgEl('circle', { r, style: `fill:${compColor(c)}` }, gg);
      const t = svgEl('text', { 'text-anchor': 'middle', y: 9 }, gg);
      t.textContent = `ℓ${c}`;
    }
  }

  // ───────────── icons + step player ─────────────
  const ICON = {
    reset: '<svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14l-10-7z"/></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M17 5v14L7 12z"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M7 5v14l10-7z"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>',
  };

  const ALL = [];

  /**
   * Viz: a full interactive visualisation (graph + pseudocode + why + state + controls).
   * cfg: { mode: 'seq'|'coarse'|'dist', g, p?, scheme? }
   */
  class Viz {
    constructor(root, cfg) {
      this.root = root;
      ALL.push(this);
      this.load(cfg);
    }

    load(cfg) {
      this.pause();
      this.cfg = cfg;
      const g = cfg.g;
      this.root.innerHTML = '';
      [...this.root.classList].filter((c) => c.startsWith('viz-') && c !== 'viz-host').forEach((c) => this.root.classList.remove(c));
      const cc = cfg.mode === 'ccseq' || cfg.mode === 'ccdist';
      const distLike = cfg.mode === 'dist' || cfg.mode === 'ccdist';
      this.root.classList.add('viz', 'viz-' + cfg.mode, distLike ? 'viz-dist' : 'viz-single');
      let code, gv, steps, layout;
      const main = h('div', 'viz-main', null, this.root);
      const left = h('div', 'viz-left', null, main);
      const right = h('div', 'viz-right', null, main);
      const svg = svgEl('svg', {}, left);

      if (distLike) {
        const d = cfg.mode === 'ccdist' ? C.ccDistTrace(g, cfg.p, cfg.scheme) : C.distTrace(g, cfg.p, cfg.scheme);
        steps = d.steps;
        const useGiven = g.distPos && g.p === cfg.p && cfg.scheme === 'block';
        layout = distLayout(g, d.own, cfg.p, 960, useGiven ? g.distPos : null);
        gv = new GraphView(svg, g, { pos: layout.pos, view: [0, 0, 960, layout.height], own: d.own, boxes: layout.boxes, small: !useGiven, noWeights: cc });
        code = cc ? C.CC_DIST_CODE : C.DIST_CODE;
        this.dist = d;
      } else {
        steps = cfg.mode === 'seq' ? C.seqTrace(g) : cfg.mode === 'ccseq' ? C.ccSeqTrace(g) : C.coarseTrace(g);
        const pos = g.pos || forceLayout(g, 960, 520, cfg.seed);
        const view = g.view || [0, 0, 960, 520];
        gv = new GraphView(svg, g, { pos, view, small: !g.pos, noWeights: cc });
        layout = { pos, view };
        code = cc ? C.CC_SEQ_CODE : C.SEQ_CODE;
      }
      this.steps = steps; this.gv = gv; this.layout = layout;

      // legend
      const legend = h('div', 'legend', null, left);
      const items = cc
        ? [['scan', 'neighbour labels being read'], ['plain', 'endpoints disagree'], ['internal', 'endpoints already agree']]
        : [['scan', 'being examined'], ['cand', cfg.mode === 'dist' ? 'candidate / MOE' : 'cheapest so far (MOE)'], ['tree', 'in F'], ['internal', 'internal (ignored)']];
      if (distLike) items.push(['cut', 'cut edge (crosses workers)']);
      if (cc) items.push(['ring', 'ring = new label, applied when the round ends']);
      if (cfg.mode === 'seq') items.push(['reject', 'duplicate pick']);
      for (const [k, t] of items) h('span', 'lg lg-' + k, `<i></i>${t}`, legend);

      this.stateEl = h('div', 'state', null, left);

      // right column
      this.badge = h('div', 'step-badge', null, right);
      this.titleEl = h('div', 'step-title', null, right);
      const codeEl = h('div', 'code', null, right);
      this.codeLines = code.map((ln, i) => {
        const row = h('div', 'ln', null, codeEl);
        h('span', 'no', String(i + 1), row);
        h('span', 'tx', esc(ln).replace(/(▷.*)$/, '<span class="cm">$1</span>'), row);
        return row;
      });
      if (cfg.mode === 'coarse') {
        h('div', 'mini-title', 'Contracted graph (super-vertices = components)', right);
        this.superSvg = svgEl('svg', { class: 'super' }, right);
      }
      this.whyEl = h('div', 'why', null, right);
      this.coordEl = distLike ? h('div', 'coord', null, right) : null;

      // controls
      const ctr = h('div', 'viz-controls', null, this.root);
      const btn = (name, title, fn) => { const b = h('button', 'btn btn-' + name, ICON[name], ctr); b.title = title; b.onclick = fn; return b; };
      btn('reset', 'Reset', () => { this.pause(); this.go(0); });
      btn('prev', 'Previous step (Shift+←)', () => { this.pause(); this.go(this.i - 1); });
      this.playBtn = btn('play', 'Play / Pause (Shift+Space)', () => this.toggle());
      btn('next', 'Next step (Shift+→)', () => { this.pause(); this.go(this.i + 1); });
      this.range = h('input', 'scrub', null, ctr);
      Object.assign(this.range, { type: 'range', min: 0, max: steps.length - 1, value: 0 });
      this.range.oninput = () => { this.pause(); this.go(+this.range.value); };
      this.counter = h('span', 'counter', '', ctr);
      const sp = h('select', 'speed', '<option value="0.5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option>', ctr);
      sp.title = 'Playback speed';
      sp.onchange = () => { this.speed = +sp.value; if (this.timer) { this.pause(); this.play(); } };
      this.speed = 1;
      this.go(0);
    }

    go(i) {
      i = Math.max(0, Math.min(this.steps.length - 1, i));
      this.i = i;
      const s = this.steps[i];
      this.gv.update(s);
      this.codeLines.forEach((row, k) => row.classList.toggle('hl', s.lines.includes(k + 1)));
      this.titleEl.innerHTML = s.title;
      this.whyEl.innerHTML = `<span class="why-h">Why</span>${s.why}`;
      this.range.value = i;
      this.counter.textContent = `step ${i + 1} / ${this.steps.length}`;
      const m = this.cfg.mode;
      const labels = C.groups(s.label).length;
      this.badge.innerHTML = m === 'dist'
        ? `<span>phase ${s.phase}</span><span>superstep ${s.superstep}</span><span>net msgs ${s.totals.msgs}</span>`
        : m === 'ccdist'
          ? `<span>round ${s.round}</span><span>superstep ${s.superstep}</span><span>net msgs ${s.totals.msgs}</span><span>labels ${labels}</span>`
          : m === 'ccseq'
            ? `<span>round ${s.round}</span><span>changed ${s.changed}</span><span>labels ${labels}</span>`
            : `<span>phase ${s.phase || 0}</span><span>|F| = ${s.F.length}</span><span>w(F) = ${C.weightOf(this.cfg.g, s.F)}</span>`;
      if (s.done) this.badge.innerHTML += '<span class="ok">done</span>';
      this.renderState(s);
      if (this.superSvg) drawSuper(this.superSvg, this.cfg.g, this.layout.pos, this.layout.view, s);
      if (this.coordEl) this.coordEl.innerHTML = s.coord ? `<b>Coordinator</b> ${s.coord}` : `<b>Coordinator</b> waiting at superstep ${s.superstep}`;
    }

    renderState(s) {
      const g = this.cfg.g, E = g.edges;
      const fe = (id) => `${E[id].u}–${E[id].v}<small>(${E[id].w})</small>`;
      if (this.cfg.mode === 'ccseq') {
        const n = g.n;
        let html = '<table class="cc-table"><thead><tr><th>v</th>' + Array.from({ length: n }, (_, v) => `<th>${v}</th>`).join('') + '</tr></thead><tbody>';
        html += '<tr><th>label[v]</th>' + s.label.map((l) => `<td><span class="dot" style="background:${compColor(l)}"></span>${l}</td>`).join('') + '</tr>';
        html += '<tr><th>new[v]</th>' + s.label.map((l, v) => {
          const pv = s.pending ? s.pending[v] : null;
          return `<td>${pv == null ? '·' : pv < l ? `<b class="chg">${pv}</b>` : pv}</td>`;
        }).join('') + '</tr></tbody></table>';
        html += `<div class="fline">${C.groups(s.label).map(([c, vs]) => `ℓ${c}: {${vs.join(', ')}}`).join('   ')}</div>`;
        this.stateEl.innerHTML = html;
        return;
      }
      if (this.cfg.mode === 'dist' || this.cfg.mode === 'ccdist') {
        const t = s.table;
        let html = '<table><thead><tr><th></th>' + t.cols.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>';
        for (const [name, cells] of t.rows) html += `<tr><th>${name}</th>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
        html += '</tbody></table>';
        const net = (s.messages || []).filter((m) => !m.local);
        if (net.length) html += '<div class="msgs">' + net.map((m) => `<div><b>W${m.from}→W${m.to}</b> <span class="kind">${m.kind}</span> [${m.items.map(esc).join(', ')}]</div>`).join('') + '</div>';
        if (this.cfg.mode === 'dist') html += `<div class="fline">F = {${s.F.map(fe).join(', ')}}</div>`;
        this.stateEl.innerHTML = html;
        return;
      }
      const groups = C.groups(s.label);
      const cheap = new Map(s.cheapest || []);
      let html = `<div class="chips">`;
      for (const [c, vs] of groups) {
        html += `<div class="chip"><span class="dot" style="background:${compColor(c)}"></span><span class="mem">ℓ${c} {${vs.join(', ')}}</span>` +
          (this.cfg.mode === 'seq' ? `<br><span class="ch">cheapest = ${cheap.has(c) ? `<b>${E[cheap.get(c)].u}–${E[cheap.get(c)].v} (w${E[cheap.get(c)].w})</b>` : '⊥'}</span>` : '') + '</div>';
      }
      html += '</div>';
      if (this.cfg.mode === 'seq') html += `<div class="fline">cheapest[] = {${(s.cheapest || []).map(([c, id]) => `${c}: ${fe(id)}`).join(', ')}}</div>`;
      html += `<div class="fline">F = {${s.F.map(fe).join(', ')}}</div>`;
      this.stateEl.innerHTML = html;
    }

    play() {
      if (this.timer) return;
      if (this.i >= this.steps.length - 1) this.go(0);
      this.playBtn.innerHTML = ICON.pause;
      this.playBtn.classList.add('on');
      this.timer = setInterval(() => {
        if (this.i >= this.steps.length - 1) return this.pause();
        this.go(this.i + 1);
      }, 1700 / this.speed);
    }
    pause() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (this.playBtn) { this.playBtn.innerHTML = ICON.play; this.playBtn.classList.remove('on'); }
    }
    toggle() { this.timer ? this.pause() : this.play(); }
  }

  window.BoruvkaView = { GraphView, Viz, ALL, compColor, forceLayout, distLayout, drawSuper, svgEl, h, esc };
})();
