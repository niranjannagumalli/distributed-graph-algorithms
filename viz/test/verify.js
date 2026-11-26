#!/usr/bin/env node
/*
 * Checks that every visualised trace is mathematically correct:
 *   - sequential Borůvka, phase-level Borůvka and distributed BSP Borůvka all
 *     return exactly Kruskal's edge set (same tie-break ⇒ unique MSF)
 *   - number of merging phases ≤ ⌊log₂ V⌋
 *   - F is acyclic after every step, and the distributed labels always match
 *     the true connected components of F
 * Run: node viz/test/verify.js
 */
'use strict';
const path = require('path');
const C = require(path.join(__dirname, '..', 'js', 'core.js'));

let checks = 0, failures = 0;
function ok(cond, msg) { checks++; if (!cond) { failures++; console.error('FAIL:', msg); } }
const same = (a, b) => a.length === b.length && [...a].sort((x, y) => x - y).every((x, i) => x === [...b].sort((p, q) => p - q)[i]);

function acyclic(g, F) {
  const uf = new C.UF(g.n);
  return F.every((id) => uf.union(g.edges[id].u, g.edges[id].v));
}
function compLabels(g, F) { const uf = new C.UF(g.n); F.forEach((id) => uf.union(g.edges[id].u, g.edges[id].v)); return uf.labels(); }
function samePartition(a, b) {
  const m1 = new Map(), m2 = new Map();
  for (let i = 0; i < a.length; i++) {
    if (m1.has(a[i]) && m1.get(a[i]) !== b[i]) return false;
    if (m2.has(b[i]) && m2.get(b[i]) !== a[i]) return false;
    m1.set(a[i], b[i]); m2.set(b[i], a[i]);
  }
  return true;
}

function checkGraph(g, p, scheme, tag) {
  const ref = C.kruskal(g);
  const seq = C.seqTrace(g);
  const last = seq[seq.length - 1];
  ok(last.done && same(last.F, ref), `${tag}: sequential F ≠ Kruskal`);
  ok(seq.every((s) => acyclic(g, s.F)), `${tag}: sequential F has a cycle`);
  const phases = last.phase - 1;
  ok(phases <= Math.max(0, Math.floor(Math.log2(g.n))), `${tag}: ${phases} phases > log2 V`);

  const coarse = C.coarseTrace(g);
  ok(same(coarse[coarse.length - 1].F, ref), `${tag}: coarse F ≠ Kruskal`);

  const d = C.distTrace(g, p, scheme);
  const dl = d.steps[d.steps.length - 1];
  ok(dl.done && same(dl.F, ref), `${tag}: distributed F ≠ Kruskal (p=${p}, ${scheme})`);
  ok(dl.phase - 1 === phases, `${tag}: distributed phases ${dl.phase - 1} ≠ sequential ${phases}`);
  for (const s of d.steps) {
    ok(acyclic(g, s.F), `${tag}: distributed F has a cycle`);
    if (s.lines[0] === 13 || s.lines[0] === 1) ok(samePartition(s.label, compLabels(g, s.F)), `${tag}: labels disagree with F after relabel`);
  }
  return { ref, seq, d };
}

// 1. the small worked example: pin the exact expected story
{
  const g = C.EXAMPLE;
  const { ref, seq, d } = checkGraph(g, g.p, 'block', 'EXAMPLE');
  ok(C.weightOf(g, ref) === 16, 'EXAMPLE weight should be 16');
  ok(ref.length === 6, 'EXAMPLE should have 6 MSF edges (8 vertices − 2 components)');
  ok(seq[seq.length - 1].phase - 1 === 2, 'EXAMPLE should need 2 merging phases');
  const jumps = d.steps.filter((s) => s.title.includes('pointer jumping'));
  ok(jumps.some((s) => s.why.includes('5: 4 → 1')), 'EXAMPLE phase 1 should jump 5: 4 → 1');
  ok(g.p === 3 && d.workers.every((w) => w.owned.length >= 2), 'EXAMPLE should use 3 workers');
  const pairs = new Set(d.steps.flatMap((s) => s.messages.filter((m) => !m.local).map((m) => [m.from, m.to].sort().join('-'))));
  ok(pairs.has('0-1') && pairs.has('1-2') && pairs.has('0-2'), 'EXAMPLE: every worker pair should exchange messages');
  ok(seq.some((s) => s.why.includes('tie')), 'EXAMPLE should show a tie-break');
  console.log(`EXAMPLE: MSF weight ${C.weightOf(g, ref)}, ${seq.length} sequential steps, ${d.steps.length} distributed steps`);
}
{
  const g = C.EXAMPLE_LARGE;
  const { ref } = checkGraph(g, g.p, 'block', 'EXAMPLE_LARGE');
  ok(C.weightOf(g, ref) === 41, 'EXAMPLE_LARGE weight should be 41');
}

// 2. adversarial small cases
const special = [
  ['empty graph', C.makeGraph(5, [])],
  ['single vertex', C.makeGraph(1, [])],
  ['all equal weights K5', C.makeGraph(5, [[0,1,1],[0,2,1],[0,3,1],[0,4,1],[1,2,1],[1,3,1],[1,4,1],[2,3,1],[2,4,1],[3,4,1]])],
  ['path', C.makeGraph(9, [...Array(8)].map((_, i) => [i, i + 1, 8 - i]))],
  ['star', C.makeGraph(9, [...Array(8)].map((_, i) => [0, i + 1, 1]))],
  ['triangle ties', C.TRIANGLE],
];
for (const [name, g] of special) for (const p of [1, 2, 3, 7]) for (const s of ['block', 'hash']) checkGraph(g, p, s, `${name} p=${p} ${s}`);

// 3. many seeded random graphs
let rnd = 0;
for (let seed = 1; seed <= 300; seed++) {
  const r = C.rng(seed * 7919);
  const n = 2 + Math.floor(r() * 30);
  const m = Math.floor(r() * n * 2.5);
  const maxW = 1 + Math.floor(r() * 12); // small ranges ⇒ many ties
  const p = 1 + Math.floor(r() * 6);
  const g = C.randomGraph(n, m, maxW, seed);
  checkGraph(g, p, seed % 2 ? 'hash' : 'block', `random seed=${seed} n=${n} m=${g.edges.length} p=${p}`);
  rnd++;
}

console.log(`${rnd} random graphs + ${special.length} special graphs, ${checks} checks, ${failures} failures`);
process.exit(failures ? 1 : 0);
