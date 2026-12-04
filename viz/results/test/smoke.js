// Runs every chart builder of the results deck over every state its buttons and fragments
// can produce, and fails on missing data or non-finite geometry.   node viz/results/test/smoke.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '..');
global.window = {};
for (const f of ['js/data.js', 'js/charts.js', 'js/deck.js']) vm.runInThisContext(fs.readFileSync(path.join(dir, f), 'utf8'), { filename: f });
const B = window.ResultCharts, html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
// states: every button value and every data-set, per chart section
const secs = html.split('<section').slice(1);
let fail = 0, n = 0;
for (const sec of secs) {
  const m = sec.match(/data-chart="(\w+)"/);
  if (!m) continue;
  const name = m[1], b = B[name];
  if (!b) { console.log('no builder for', name); fail++; continue; }
  const opts = {};
  for (const g of sec.matchAll(/data-key="(\w+)">(.*?)<\/span>/g)) opts[g[1]] = [...g[2].matchAll(/data-val="([^"]+)"/g)].map((x) => x[1]);
  for (const d of sec.matchAll(/data-set='([^']+)'/g)) for (const [k, v] of Object.entries(JSON.parse(d[1]))) (opts[k] = opts[k] || []).includes(v) || opts[k].push(v);
  let states = [Object.assign({}, b.state)];
  for (const [k, vs] of Object.entries(opts)) states = states.flatMap((s) => vs.map((v) => Object.assign({}, s, { [k]: v })));
  for (const st of states) {
    n++;
    try {
      const P = window.Charts.Builder(1000, 600);
      b.build(P, st);
      const bad = P.prims.filter((p) => ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r'].some((g) => g in p && !Number.isFinite(p[g]))
        || (p.d && p.d.some((q) => !q.every(Number.isFinite))) || (p.t === 'text' && /NaN|undefined/.test(p.s)));
      const keys = new Set(), dup = P.prims.filter((p) => keys.has(p.k) || !keys.add(p.k));
      if (bad.length || dup.length) { fail++; console.log('FAIL', name, JSON.stringify(st), bad.slice(0, 3).map((p) => p.k + ' ' + JSON.stringify(p).slice(0, 160)), dup.slice(0, 3).map((p) => 'dup ' + p.k)); }
    } catch (e) { fail++; console.log('FAIL', name, JSON.stringify(st), e.message); }
  }
}
console.log(`${n} chart states, ${fail} failures`);
process.exit(fail ? 1 : 0);
