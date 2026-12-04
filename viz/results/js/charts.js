/* charts.js: a small SVG chart engine for the results deck.
 *
 * A chart is a build(P, state) function that lays out primitives (lines, bars, dots, text) in
 * pixel space through panel helpers. Changing the state rebuilds the scene and tweens every
 * primitive that keeps its key, so switching machine, graph or partitioner animates instead of
 * jumping. Every primitive can carry `step` (shown once that many fragments are visible), `sid`
 * (series id, dimmed when another series is in focus) and `tip` (hover tooltip rows).
 */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const reduced = (!!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    || (!!window.location && /[?&]still\b/.test(window.location.search));   // ?still: no animation (screenshots, PDF export)

  // ───────── scales ─────────
  function makeScale(ax, r0, r1) {
    const [a, b] = ax.domain;
    if (ax.type === 'band') {
      const cats = ax.domain, n = cats.length, step = (r1 - r0) / n;
      const f = (c) => r0 + step * (cats.indexOf(c) + 0.5);
      f.bw = step; f.cats = cats;
      return f;
    }
    if (ax.type === 'log' || ax.type === 'log2') {
      const la = Math.log(a), lb = Math.log(b);
      return (v) => r0 + (Math.log(v) - la) / (lb - la) * (r1 - r0);
    }
    return (v) => r0 + (v - a) / (b - a) * (r1 - r0);
  }

  // ───────── formatting ─────────
  const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const pow10 = (v) => '10' + String(Math.round(Math.log10(v))).split('').map((c) => SUP[c]).join('');
  function num(v, d) {
    if (v === 0) return '0';
    const a = Math.abs(v);
    if (d === undefined) d = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : a >= 0.1 ? 2 : 3;
    return v.toFixed(d);
  }
  const tickFmt = (v) => String(+v.toFixed(4));
  function secs(v) {
    if (v >= 1) return num(v, v >= 10 ? 1 : 2) + ' s';
    if (v >= 1e-3) return num(v * 1e3, v * 1e3 >= 10 ? 0 : 1) + ' ms';
    return num(v * 1e6, 0) + ' µs';
  }
  function bytes(v) {
    if (v >= 1e9) return num(v / 1e9, 2) + ' GB';
    if (v >= 1e6) return num(v / 1e6, 1) + ' MB';
    if (v >= 1e3) return num(v / 1e3, 0) + ' kB';
    return v + ' B';
  }

  // ───────── scene builder ─────────
  function Builder(W, H) {
    const prims = [];
    const P = { W, H, prims };
    const add = (o) => { prims.push(o); return o; };
    P.add = add;
    P.text = (k, x, y, s, o = {}) => add(Object.assign({ k, t: 'text', x, y, s: String(s), anchor: 'start', cls: 'c-lab' }, o));
    P.line = (k, x1, y1, x2, y2, o = {}) => add(Object.assign({ k, t: 'line', x1, y1, x2, y2, cls: 'c-ref' }, o));
    P.rect = (k, x, y, w, h, o = {}) => add(Object.assign({ k, t: 'rect', x, y, w, h, cls: 'c-band' }, o));

    /* panel: an axis frame. xs/ys: {type: lin|log|log2|band, domain, ticks, fmt, label} */
    P.panel = (key, box, xs, ys, o = {}) => {
      const { x, y, w, h } = box;
      const sx = makeScale(xs, x, x + w), sy = ys.type === 'band' ? makeScale(ys, y, y + h) : makeScale(ys, y + h, y);   // band rows read top-down
      const p = { key, x: sx, y: sy, box, xs, ys };
      const kk = (s) => `${key}:${s}`;
      if (o.title) P.text(kk('title'), x, y - 22, o.title, { cls: 'c-ttl' });
      // y grid + ticks
      if (ys.type !== 'band') {
        for (const t of ys.ticks || []) {
          const yy = sy(t);
          P.line(kk('yg' + t), x, yy, x + w, yy, { cls: t === ys.base ? 'c-base' : 'c-grid' });
          P.text(kk('yt' + t), x - 12, yy + 5, (ys.fmt || tickFmt)(t), { cls: 'c-tick', anchor: 'end' });
        }
      } else {
        for (const c of ys.domain) P.text(kk('yc' + c), x - 14, sy(c) + 6, (ys.fmt || String)(c), { cls: 'c-cat', anchor: 'end' });
      }
      if (xs.type !== 'band') {
        for (const t of xs.ticks || []) {
          const xx = sx(t);
          if (xs.grid) P.line(kk('xg' + t), xx, y, xx, y + h, { cls: t === xs.base ? 'c-base' : 'c-grid' });
          P.text(kk('xt' + t), xx, y + h + 26, (xs.fmt || tickFmt)(t), { cls: 'c-tick', anchor: 'middle' });
        }
      } else {
        for (const c of xs.domain) {
          const lines = String((xs.fmt || String)(c)).split('\n');
          lines.forEach((ln, i) => P.text(kk('xc' + c + i), sx(c), y + h + 28 + i * 21, ln, { cls: i ? 'c-tick' : 'c-cat', anchor: 'middle' }));
        }
      }
      if (ys.type !== 'band' && !o.noBase) P.line(kk('base'), x, y + h, x + w, y + h, { cls: 'c-axis' });
      if (xs.label) P.text(kk('xl'), x + w / 2, y + h + (xs.type === 'band' ? 74 : 58), xs.label, { cls: 'c-axl', anchor: 'middle' });
      if (ys.label) P.text(kk('yl'), x - (o.ylOff || 66), y + h / 2, ys.label, { cls: 'c-axl', anchor: 'middle', rot: -90 });

      // a series: line + markers (+ invisible hit targets that carry the tooltip)
      p.series = (sk, pts, s = {}) => {
        const xy = pts.map((d) => [sx(d[0]), sy(d[1])]);
        const base = { sid: s.sid, step: s.step };
        add(Object.assign({ k: kk(sk + ':path'), t: 'path', d: xy, stroke: s.color, sw: s.width || 3, dash: s.dash || null, cls: s.cls || 'c-series' }, base));
        if (s.markers !== false) {
          xy.forEach(([cx, cy], i) => {
            add(Object.assign({ k: kk(sk + ':m' + i), t: 'circle', cx, cy, r: s.r || 6, fill: s.hollow ? 'var(--surface)' : s.color, stroke: s.hollow ? s.color : 'var(--surface)', sw: s.hollow ? 2.5 : 2, cls: 'c-dot' }, base));
          });
        }
        if (s.tip) xy.forEach(([cx, cy], i) => add(Object.assign({ k: kk(sk + ':h' + i), t: 'hit', cx, cy, r: 16, tip: s.tip(pts[i], i) }, base)));
        if (s.label) {
          const [lx, ly] = xy[xy.length - 1];
          P.text(kk(sk + ':lbl'), lx + (s.labelDx ?? 14), ly + (s.labelDy ?? 6), s.label, Object.assign({ cls: 'c-lab' }, base, s.labelOpts));
        }
        return xy;
      };
      // a bar from v0 to v1 along the value axis, centred at category position c (+ offset)
      p.bar = (bk, c, v0, v1, s = {}) => {
        const horiz = ys.type === 'band';
        const bw = s.bw || 24, off = s.off || 0;
        let g;
        if (!horiz) {
          const cx = (typeof c === 'number' && xs.type !== 'band' ? sx(c) : sx(c)) + off;
          const a = sy(v0), b = sy(v1);
          g = { x: cx - bw / 2, y: Math.min(a, b), w: bw, h: Math.abs(a - b), dir: v1 >= v0 ? 'up' : 'down' };
        } else {
          const cy = sy(c) + off;
          const a = sx(v0), b = sx(v1);
          g = { x: Math.min(a, b), y: cy - bw / 2, w: Math.abs(b - a), h: bw, dir: v1 >= v0 ? 'right' : 'left' };
        }
        const prim = add(Object.assign({ k: kk(bk), t: 'bar', fill: s.color, r: s.square ? 0 : 4, sid: s.sid, step: s.step, cls: s.cls || 'c-barm' }, g));
        if (s.tip) add({ k: kk(bk + ':h'), t: 'hitr', x: g.x - 3, y: g.y - 3, w: g.w + 6, h: g.h + 6, tip: s.tip, sid: s.sid, step: s.step });
        return prim;
      };
      p.hline = (hk, v, s = {}) => {
        const yy = sy(v);
        P.line(kk(hk), x, yy, x + w, yy, Object.assign({ cls: 'c-ref' }, s));
        if (s.label) P.text(kk(hk + ':l'), s.labelAt === 'left' ? x + 8 : x + w - 4, yy - 9, s.label, { cls: 'c-refl', anchor: s.labelAt === 'left' ? 'start' : 'end', step: s.step, sid: s.sid });
      };
      p.vline = (hk, v, s = {}) => {
        const xx = sx(v);
        P.line(kk(hk), xx, y, xx, y + h, Object.assign({ cls: 'c-ref' }, s));
        if (s.label) P.text(kk(hk + ':l'), xx + 8, y + 16, s.label, { cls: 'c-refl', step: s.step });
      };
      // annotation: a leader from a data point to a text block
      p.note = (nk, dx0, dy0, tx, ty, lines, s = {}) => {
        const ax = sx(dx0), ay = sy(dy0);
        const step = s.step;
        add({ k: kk(nk + ':ring'), t: 'circle', cx: ax, cy: ay, r: s.r || 13, fill: 'none', stroke: 'var(--cand)', sw: 2.5, step, cls: 'c-ring' });
        const lx = ax + tx, ly = ay + ty;
        const d = Math.hypot(tx, ty) || 1, rr = (s.r || 13) + 3;
        P.line(kk(nk + ':ld'), ax + tx / d * rr, ay + ty / d * rr, lx, ly - (ty < 0 ? -6 : 18), { cls: 'c-lead', step });
        [].concat(lines).forEach((ln, i) => P.text(kk(nk + ':t' + i), lx, ly + 4 + i * 24 + (ty < 0 ? -24 * ([].concat(lines).length - 1) : 0), ln, { cls: i ? 'c-note2' : 'c-note', anchor: s.anchor || (tx < 0 ? 'end' : 'start'), step }));
      };
      return p;
    };
    return P;
  }

  // ───────── tween ─────────
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const GEOM = ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r'];
  function mix(a, b, t) {
    const o = Object.assign({}, b);
    for (const g of GEOM) if (typeof a[g] === 'number' && typeof b[g] === 'number') o[g] = lerp(a[g], b[g], t);
    if (b.t === 'path' && a.d && a.d.length === b.d.length) o.d = b.d.map((p, i) => [lerp(a.d[i][0], p[0], t), lerp(a.d[i][1], p[1], t)]);
    return o;
  }

  // ───────── drawing ─────────
  function barPath(p) {
    const { x, y, w, h } = p;
    const r = Math.max(0, Math.min(p.r || 0, w / 2, h / 2));
    if (!r) return `M${x},${y}h${w}v${h}h${-w}Z`;
    switch (p.dir) {
      case 'down': return `M${x},${y}h${w}v${h - r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - 2 * r)}a${r},${r} 0 0 1 ${-r},${-r}Z`;
      case 'right': return `M${x},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}Z`;
      case 'left': return `M${x + w},${y}h${-(w - r)}a${r},${r} 0 0 0 ${-r},${r}v${h - 2 * r}a${r},${r} 0 0 0 ${r},${r}h${w - r}Z`;
      default: return `M${x},${y + h}v${-(h - r)}a${r},${r} 0 0 1 ${r},${-r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - r}Z`;
    }
  }
  const TAG = { text: 'text', line: 'line', rect: 'rect', path: 'path', circle: 'circle', hit: 'circle', hitr: 'rect', bar: 'path' };

  function apply(el, p, op) {
    const set = (a, v) => (v === null || v === undefined ? el.removeAttribute(a) : el.setAttribute(a, v));
    const paint = (prop, v) => { if (v !== undefined && v !== null) el.style[prop] = v; };
    switch (p.t) {
      case 'text':
        if (el.textContent !== p.s) el.textContent = p.s;
        set('x', p.x); set('y', p.y); set('text-anchor', p.anchor);
        set('transform', p.rot ? `rotate(${p.rot} ${p.x} ${p.y})` : null);
        break;
      case 'line': set('x1', p.x1); set('y1', p.y1); set('x2', p.x2); set('y2', p.y2); set('stroke-dasharray', p.dash || null); paint('stroke', p.stroke); paint('strokeWidth', p.sw); break;
      case 'rect': case 'hitr': set('x', p.x); set('y', p.y); set('width', Math.max(0, p.w)); set('height', Math.max(0, p.h)); set('rx', p.rx || null); paint('fill', p.fill); break;
      case 'path':
        set('d', p.d.length ? 'M' + p.d.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('L') : '');
        paint('stroke', p.stroke); set('stroke-width', p.sw); set('stroke-dasharray', p.dash); set('fill', 'none');
        break;
      case 'circle': case 'hit':
        set('cx', p.cx); set('cy', p.cy); set('r', p.r);
        if (p.t === 'circle') { paint('fill', p.fill); paint('stroke', p.stroke); set('stroke-width', p.sw); }
        break;
      case 'bar': set('d', barPath(p)); paint('fill', p.fill); break;
    }
    el.style.opacity = op === 1 ? '' : op;
  }

  // ───────── chart ─────────
  function create(host, opts) {
    const W = opts.w || 1000, H = opts.h || 560;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'chart-svg');
    svg.setAttribute('role', 'img');
    if (opts.aria) svg.setAttribute('aria-label', opts.aria);
    host.appendChild(svg);
    const tip = document.createElement('div');
    tip.className = 'c-tip';
    host.appendChild(tip);

    const els = new Map();       // key -> element
    let scene = [], stepNow = 0, raf = 0;
    const chart = { state: Object.assign({}, opts.state), svg, focus: opts.focus || {} };

    function build() {
      const P = Builder(W, H);
      opts.build(P, chart.state);
      return P.prims;
    }
    function elFor(p) {
      let el = els.get(p.k);
      if (!el || el.tagName !== TAG[p.t]) {
        if (el) el.remove();
        el = document.createElementNS(NS, TAG[p.t]);
        els.set(p.k, el);
      }
      el.setAttribute('class', (p.t === 'hit' || p.t === 'hitr' ? 'c-hit ' : '') + (p.cls || ''));
      if (p.tip) el.__tip = p.tip; else delete el.__tip;
      el.__p = p;
      return el;
    }
    function draw(frame) {   // frame: [{p, op}]
      const keep = new Set();
      frame.forEach(({ p, op }) => {
        const el = elFor(p);
        keep.add(p.k);
        apply(el, p, op);
        svg.appendChild(el);   // keeps scene order = z order
      });
      for (const [k, el] of els) if (!keep.has(k)) { el.remove(); els.delete(k); }
      applyStep();
    }
    function render(animate) {
      const next = build();
      cancelAnimationFrame(raf);
      if (!animate || reduced || !scene.length) {
        scene = next;
        draw(next.map((p) => ({ p, op: 1 })));
        return;
      }
      const prev = new Map(scene.map((p) => [p.k, p]));
      const nextKeys = new Set(next.map((p) => p.k));
      const gone = scene.filter((p) => !nextKeys.has(p.k));
      const t0 = performance.now(), dur = opts.duration || 650;
      const tick = (now) => {
        const t = Math.min(1, (now - t0) / dur), e = ease(t);
        const frame = next.map((p) => {
          const a = prev.get(p.k);
          return a ? { p: mix(a, p, e), op: 1 } : { p, op: e };
        });
        gone.forEach((p) => frame.push({ p, op: 1 - e }));
        draw(frame);
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      scene = next;
      raf = requestAnimationFrame(tick);
    }
    function applyStep() {
      const f = chart.focus[stepNow] || chart.state.focus || null;
      for (const el of els.values()) {
        const p = el.__p;
        el.classList.toggle('st-off', (p.step || 0) > stepNow);
        const dim = !!(f && p.sid && !f.some((s) => p.sid === s || p.sid.startsWith(s + ':')));
        el.classList.toggle('dim', dim);
      }
    }
    chart.set = (patch, animate = true) => {
      const changed = Object.keys(patch).some((k) => chart.state[k] !== patch[k]);
      Object.assign(chart.state, patch);
      if (changed) render(animate);
      if (chart.onState) chart.onState(chart.state);
    };
    chart.step = (n) => { stepNow = n; applyStep(); };
    chart.render = render;

    // tooltip: delegated hover over hit targets
    svg.addEventListener('pointermove', (ev) => {
      const el = ev.target.closest && ev.target.closest('.c-hit');
      if (!el || !el.__tip || el.classList.contains('st-off')) { tip.style.display = 'none'; return; }
      tip.replaceChildren();
      const rows = typeof el.__tip === 'string' ? [[el.__tip]] : el.__tip;
      rows.forEach((r) => {
        const d = document.createElement('div');
        if (r.length > 1) {
          const v = document.createElement('b'); v.textContent = r[0];
          const l = document.createElement('span'); l.textContent = ' ' + r[1];
          d.append(v, l);
        } else { d.className = 'c-tip-h'; d.textContent = r[0]; }
        tip.appendChild(d);
      });
      const hb = host.getBoundingClientRect();
      const scale = hb.width / host.offsetWidth || 1;   // Reveal scales the slide
      let x = (ev.clientX - hb.left) / scale + 16, y = (ev.clientY - hb.top) / scale + 16;
      tip.style.display = 'block';
      if (x + tip.offsetWidth > host.offsetWidth) x -= tip.offsetWidth + 32;
      if (y + tip.offsetHeight > host.offsetHeight) y -= tip.offsetHeight + 32;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    });
    svg.addEventListener('pointerleave', () => { tip.style.display = 'none'; });

    render(false);
    return chart;
  }

  window.Charts = { create, num, secs, bytes, pow10, Builder };
})();
