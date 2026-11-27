"""Per-partition worker logic, independent of the runtime.

The single-process simulator (sim.py) and the Ray actors (ray_impl.py) both wrap this
class, so a bug found in the simulator is an algorithm bug, not a runtime bug.
erlang/src/dga_worker.erl implements the same steps and the same message types.

A worker owns the vertices `owner(v) == wid`. It stores every edge with at least one owned
endpoint as a directed edge (src owned -> dst). A non-owned dst is a *ghost*: a local copy of a
remote vertex's label. Local ids: owned vertices 0..no-1, then ghosts.

Every superstep is `step(name, args, inbox) -> (outbox, stats)`:
  inbox  = list of (sender wid, payload) delivered at the previous barrier
  outbox = {dest wid: payload}; one batched message per destination
  payload = tuple of equal-length int64 arrays (one row per item)

Message types (fields per item):
  LABEL (gid, label)                 CC: changed label of a boundary vertex -> holders of its ghost
  CAND  (comp, w, a, b, other_comp)  MSF: local cheapest outgoing edge of comp -> owner(comp)
  QUERY (x, tag)                     MSF: "what is parent[x]?" -> owner(x)
  REPLY (tag, parent[x])             MSF: answer, sent back to whoever asked

Superstep names:
  cc_round           apply LABELs to ghosts, one Jacobi min-label sweep, send changed boundary labels
  msf_propose        apply relabel REPLYs, drop internal edges, send CANDs   (active = #candidates)
  msf_choose         owner reduces CANDs -> moe[c], parent[c] = other comp; QUERY parent[parent[c]]
  msf_answer         answer QUERYs with REPLYs
  msf_resolve        first: break mutual pairs (smaller label is the root), record forest edges;
                     then pointer jumping: parent[c] <- parent[parent[c]] (active = #queries)
  msf_relabel_ask    QUERY the root of every label still used by a remaining edge
"""

from __future__ import annotations

import numpy as np

from .partition import owned_vertices, owner

I64 = np.int64
EMPTY = np.zeros(0, dtype=I64)


def _concat(inbox, nfields):
    if not inbox:
        return tuple(EMPTY for _ in range(nfields))
    return tuple(np.concatenate([p[i] for _, p in inbox]) for i in range(nfields))


def _group(dest: np.ndarray, k: int, arrays: tuple) -> dict:
    """Split item arrays by destination worker -> {dest: payload}."""
    if dest.size == 0:
        return {}
    order = np.argsort(dest, kind="stable")
    ds = dest[order]
    bounds = np.searchsorted(ds, np.arange(k + 1))
    out = {}
    for d in range(k):
        lo, hi = bounds[d], bounds[d + 1]
        if hi > lo:
            sl = order[lo:hi]
            out[d] = tuple(a[sl] for a in arrays)
    return out


class Worker:
    def __init__(self, wid: int, k: int, n: int, scheme: str, algo: str,
                 src: np.ndarray, dst: np.ndarray, w: np.ndarray):
        self.wid, self.k, self.n, self.scheme, self.algo = wid, k, n, scheme, algo
        owned = owned_vertices(wid, k, scheme, n)
        ghosts = np.setdiff1d(np.unique(dst), owned, assume_unique=True)
        self.no = owned.size
        self.gid = np.concatenate([owned, ghosts])
        self._sorted_gid_order = np.argsort(self.gid, kind="stable")
        self._sorted_gid = self.gid[self._sorted_gid_order]
        s, d = self.lid(src), self.lid(dst)
        self.n_edges = int(src.size)
        self.n_ghosts = int(ghosts.size)
        if algo == "cc":
            self._init_cc(s, d, dst)
        elif algo == "msf":
            self._init_msf(s, d, src, dst, w)
        else:
            raise ValueError(algo)

    def lid(self, g: np.ndarray) -> np.ndarray:
        return self._sorted_gid_order[np.searchsorted(self._sorted_gid, g)]

    def owner(self, v: np.ndarray) -> np.ndarray:
        return owner(v, self.k, self.scheme, self.n)

    def info(self) -> dict:
        return {"owned_vertices": int(self.no), "ghost_vertices": self.n_ghosts,
                "local_edges": self.n_edges}

    # ------------------------------------------------------------ CC

    def _init_cc(self, s, d, dst_gid):
        order = np.argsort(s, kind="stable")
        self.cc_dst = d[order]
        self.cc_src_uniq, self.cc_starts = np.unique(s[order], return_index=True)
        self.label = self.gid.copy()
        # send lists: owned boundary vertices whose ghost lives at worker q
        od = self.owner(dst_gid) if dst_gid.size else EMPTY
        cut = od != self.wid
        self.sendlist = {}
        for q in np.unique(od[cut]).tolist():
            self.sendlist[q] = np.unique(s[cut & (od == q)])

    def cc_round(self, args, inbox):
        gids, labels = _concat(inbox, 2)
        if gids.size:
            li = self.lid(gids)
            np.minimum.at(self.label, li, labels)
        lab = self.label
        changed_mask = np.zeros(self.no, dtype=bool)
        if self.cc_dst.size:
            mins = np.minimum.reduceat(lab[self.cc_dst], self.cc_starts)
            cur = lab[self.cc_src_uniq]
            better = mins < cur
            idx = self.cc_src_uniq[better]
            lab[idx] = mins[better]
            changed_mask[idx] = True
        out = {}
        for q, idx in self.sendlist.items():
            sel = idx[changed_mask[idx]]
            if sel.size:
                out[q] = (self.gid[sel], lab[sel])
        return out, {"active": int(changed_mask.sum())}

    # ------------------------------------------------------------ MSF (Boruvka)

    def _init_msf(self, s, d, src, dst, w):
        a, b = np.minimum(src, dst), np.maximum(src, dst)
        order = np.lexsort((b, a, w))            # edges kept sorted by the tie-break key
        self.e_s, self.e_d = s[order], d[order]
        self.e_w, self.e_a, self.e_b = w[order], a[order], b[order]
        self.comp = self.gid.copy()
        self.f_w, self.f_a, self.f_b = [], [], []
        self._clear_table()

    def _clear_table(self):
        self.cids = self.parent = self.mw = self.ma = self.mb = EMPTY

    def _parent_of(self, x):
        """parent[x] for labels with a record here; any other label is its own root."""
        if self.cids.size == 0:
            return x.copy()
        idx = np.minimum(np.searchsorted(self.cids, x), self.cids.size - 1)
        hit = self.cids[idx] == x
        return np.where(hit, self.parent[idx], x)

    def msf_propose(self, args, inbox):
        labels, roots = _concat(inbox, 2)        # REPLYs to msf_relabel_ask
        if labels.size:
            order = np.argsort(labels)
            ls, rs = labels[order], roots[order]
            idx = np.minimum(np.searchsorted(ls, self.comp), ls.size - 1)
            hit = ls[idx] == self.comp
            self.comp[hit] = rs[idx[hit]]
        cu, cx = self.comp[self.e_s], self.comp[self.e_d]
        keep = cu != cx                          # internal edges can never be chosen again
        if not keep.all():
            self.e_s, self.e_d = self.e_s[keep], self.e_d[keep]
            self.e_w, self.e_a, self.e_b = self.e_w[keep], self.e_a[keep], self.e_b[keep]
            cu, cx = cu[keep], cx[keep]
        if cu.size == 0:
            return {}, {"active": 0}
        c, first = np.unique(cu, return_index=True)   # first = cheapest, edges are pre-sorted
        cand = (c, self.e_w[first], self.e_a[first], self.e_b[first], cx[first])
        return _group(self.owner(c), self.k, cand), {"active": int(c.size)}

    def msf_choose(self, args, inbox):
        c, w, a, b, d = _concat(inbox, 5)
        if c.size == 0:
            self._clear_table()
            return {}, {"active": 0}
        order = np.lexsort((b, a, w, c))
        c, w, a, b, d = c[order], w[order], a[order], b[order], d[order]
        self.cids, first = np.unique(c, return_index=True)
        self.parent, self.mw, self.ma, self.mb = d[first], w[first], a[first], b[first]
        q = (self.parent, self.cids)             # QUERY parent[parent[c]], tagged with c
        return _group(self.owner(self.parent), self.k, q), {"active": int(self.cids.size)}

    def msf_answer(self, args, inbox):
        out, total = {}, 0
        for src, (x, tag) in inbox:
            out_t = out.setdefault(src, ([], []))
            out_t[0].append(tag)
            out_t[1].append(self._parent_of(x))
            total += x.size
        return {q: (np.concatenate(t), np.concatenate(p)) for q, (t, p) in out.items()}, {"active": total}

    def msf_resolve(self, args, inbox):
        c, gp = _concat(inbox, 2)
        if c.size == 0:
            return {}, {"active": 0}
        pos = np.searchsorted(self.cids, c)
        par = self.parent[pos]
        if args.get("first"):
            mutual = gp == c                     # c -> d -> c: both picked the same edge
            become_root = mutual & (c < par)
            self.parent[pos[become_root]] = c[become_root]
            nonroot = ~become_root
            p = pos[nonroot]                     # every non-root adds its chosen edge once
            self.f_w.append(self.mw[p]), self.f_a.append(self.ma[p]), self.f_b.append(self.mb[p])
            ask_pos = p
        else:
            moved = gp != par                    # parent was not a root yet -> jump
            self.parent[pos[moved]] = gp[moved]
            ask_pos = pos[moved]
        tgt, tag = self.parent[ask_pos], self.cids[ask_pos]
        return _group(self.owner(tgt), self.k, (tgt, tag)), {"active": int(ask_pos.size)}

    def msf_relabel_ask(self, args, inbox):
        if self.e_s.size == 0:
            return {}, {"active": 0}
        need = np.unique(np.concatenate([self.comp[self.e_s], self.comp[self.e_d]]))
        return _group(self.owner(need), self.k, (need, need)), {"active": int(need.size)}

    # ------------------------------------------------------------ dispatch / results

    STEPS = ("cc_round", "msf_propose", "msf_choose", "msf_answer", "msf_resolve", "msf_relabel_ask")

    def step(self, name: str, args: dict, inbox: list):
        if name not in self.STEPS:
            raise ValueError(f"unknown step {name}")
        return getattr(self, name)(args, inbox)

    def collect(self):
        if self.algo == "cc":
            return self.gid[:self.no], self.label[:self.no]
        cat = lambda xs: np.concatenate(xs) if xs else EMPTY
        return cat(self.f_a), cat(self.f_b), cat(self.f_w)
