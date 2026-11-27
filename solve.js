// A fast drop-in for makefun-diff 1.0.0: run(input) returns exactly the patch
// makefun-diff returns for { old, new }, but computed with far less work.
//
// The reference spends its time three ways: it re-slices every line into a new
// string, it tracks the Myers search as a linked list of path objects (one
// allocation per diagonal per edit depth), and it compares lines as strings.
// This version keeps the exact same search and the exact same patch, but:
//   - lines are cut with slice (no copies) and interned to small integers, so
//     every comparison in the search is one integer compare;
//   - the Myers search keeps only furthest-x values, one Int32Array row per
//     edit depth, and rebuilds the script by walking back with the
//     reference's own tie-break, instead of carrying path objects;
//   - the search loop is kept tight (plain locals, one row per depth, the
//     end check ordered so it costs one compare on almost every step);
//   - the patch is built by pushing the line strings straight into an array
//     (no per-line concatenation) and joining once.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** No path on a diagonal. Furthest-x values are -1 and up, so -2 is free. */
const NONE = -2;

/** The patch's first word and the kept lines a hunk shows around a change. */
const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/** Split a text into its lines (each with its "\n", the last without when the
 *  text does not end in one) and intern each line to an integer id shared by
 *  both texts, so equal lines get equal ids. Returns an Int32Array of ids. */
function splitLines(text, intern) {
  const ids = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) ids.push(intern(text.slice(start)));
      break;
    }
    ids.push(intern(text.slice(start, nl + 1)));
    start = nl + 1;
  }
  return Int32Array.from(ids);
}

/**
 * The edit runs of A[a0..a1) into B[b0..b1) by the reference's own search:
 * common prefix and suffix are already removed by the caller. The forward
 * greedy search keeps, for each edit depth d and diagonal k, only the
 * furthest old position reached; the script is rebuilt by walking back from
 * the first depth that reaches both ends, choosing each step's predecessor
 * with the same rule the forward search used (the candidate further into the
 * old text, the deletion when both reach one point).
 */
function myersRuns(A, B, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (n === 0) return m === 0 ? [] : [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];
  const n1 = n - 1;
  const m1 = m - 1;

  // One furthest-x row per depth: row d is an Int32Array of length 2d+1,
  // diagonal k sits at slot k+d. Row d-1 is all the backtrack ever needs
  // from row d, but every row is kept so the script can be walked back.
  const rows = [];

  // Depth 0: the opening run of equal lines.
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && A[a0 + x + 1] === B[b0 + y + 1]) {
    x++;
    y++;
  }
  const row0 = new Int32Array(1);
  row0[0] = x;
  rows.push(row0);
  if (x === n1 && y === m1) return [];

  const maxEdit = n + m;
  let D = -1;
  let kEnd = 0;
  outer: for (let d = 1; d <= maxEdit; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(2 * d + 1);
    rows.push(cur);
    const last = 2 * d - 2;
    for (let i = 0; i <= 2 * d; i += 2) {
      const k = i - d;
      // The deletion candidate comes from diagonal k-1 (row d-1, slot i-2),
      // the insertion candidate from diagonal k+1 (row d-1, slot i).
      let byDel = NONE;
      let byIns = NONE;
      if (i >= 2) {
        const px = prev[i - 2];
        if (px !== NONE && px !== n1) byDel = px + 1;
      }
      if (i <= last) {
        const px = prev[i];
        if (px !== NONE && px - k !== m) byIns = px;
      }
      if (byDel === NONE && byIns === NONE) {
        cur[i] = NONE;
        continue;
      }
      let xx = byDel >= byIns ? byDel : byIns;
      let yy = xx - k;
      while (xx !== n1 && yy !== m1 && A[a0 + xx + 1] === B[b0 + yy + 1]) {
        xx++;
        yy++;
      }
      cur[i] = xx;
      if (xx === n1 && yy === m1) {
        D = d;
        kEnd = k;
        break outer;
      }
    }
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');

  // Walk back from (D, kEnd): each step replays the forward choice, records
  // the run of equal lines its snake covered and the one edit before it.
  const segs = [];
  let d = D;
  let k = kEnd;
  while (d > 0) {
    const xx = rows[d][k + d];
    const prev = rows[d - 1];
    const i = k + d;
    let byDel = NONE;
    let byIns = NONE;
    if (i >= 2) {
      const px = prev[i - 2];
      if (px !== NONE && px !== n1) byDel = px + 1;
    }
    if (i <= 2 * d - 2) {
      const px = prev[i];
      if (px !== NONE && px - k !== m) byIns = px;
    }
    let xs;
    let kind;
    if (byDel >= byIns) {
      xs = byDel;
      kind = DELETE;
      k = k - 1;
    } else {
      xs = byIns;
      kind = INSERT;
      k = k + 1;
    }
    const snake = xx - xs;
    if (snake > 0) segs.push({ kind: KEEP, count: snake });
    segs.push({ kind, count: 1 });
    d--;
  }
  const x0 = rows[0][0];
  if (x0 + 1 > 0) segs.push({ kind: KEEP, count: x0 + 1 });
  segs.reverse();

  const runs = [];
  for (const s of segs) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === s.kind) last.count += s.count;
    else runs.push({ kind: s.kind, count: s.count });
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }

  // One shared intern table, so a line's id is the same in both texts.
  const ids = new Map();
  const strs = [];
  const intern = (s) => {
    let id = ids.get(s);
    if (id === undefined) {
      id = strs.length;
      ids.set(s, id);
      strs.push(s);
    }
    return id;
  };
  const a = splitLines(input.old, intern);
  const b = splitLines(input.new, intern);
  const n = a.length;
  const m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of myersRuns(a, b, prefix, n - suffix, prefix, m - suffix)) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it: its op, the line, a newline, and "%" on a
  // line of its own when the line had none. Pushed as pieces, joined once.
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const emit = (op, id) => {
    const s = strs[id];
    if (s.charCodeAt(s.length - 1) === 10) {
      out.push(op, s);
    } else {
      out.push(op, s, '\n%\n');
    }
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) emit('=', a[at]);
      for (let i = 0; i < c.dels; i++) emit('-', a[c.o + i]);
      for (let i = 0; i < c.ins; i++) emit('+', b[c.p + i]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit('=', a[at]);
  }
  return out.join('');
}
