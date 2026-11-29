// Fast drop-in for makefun-diff 1.0.0 (make.fun's own line diff).
//
// Returns exactly the patch makefun-diff 1.0.0 returns for every input:
// the same lines (cut after every "\n", "\r" part of its line), the same
// edit script (common prefix, then common suffix of what is left, then
// Myers's greedy search with the deletion tie-break, no edge pruning, and
// the first path to reach both ends), and the same patch text (hunks with
// 3 kept lines of context, runs at most 6 kept lines apart sharing a hunk,
// "%" after a line with no trailing newline). Only the machinery is faster:
//
// - lines are interned to integer ids once, so every comparison is an int
//   comparison instead of a string comparison; the id carries the line's
//   trailing-newline bit, so interning never builds a new string;
// - the greedy search runs on one flat Int32Array (row d at offset d*d,
//   reused across cases as scratch) with no per-cell allocation;
// - only the finishing diagonal (k = N - M) can reach both ends, so the
//   end check costs one comparison;
// - the patch is rendered straight from the split parts, no line arrays.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Scratch V table, reused across cases (fully rewritten by each search). */
let vBuf = null;
let vCap = 0;

/**
 * The edit script's runs for the trimmed middle, as [{ kind, count }]:
 * Myers's greedy search, the reference's rule, on integer line ids.
 * V[d*d + (k + d)] holds, per diagonal k, the old lines consumed after
 * the snake, or -1 for a diagonal the search left empty.
 */
function editRuns(A, B) {
  const N = A.length;
  const M = B.length;
  const kEnd = N - M;
  // d = 0: the snake from the start.
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  if (vCap < 1) {
    vCap = 512;
    vBuf = new Int32Array(vCap * vCap);
  }
  const V = vBuf;
  V[0] = x;
  if (x === N && y === M) return x > 0 ? [{ kind: KEEP, count: x }] : [];
  let D = -1;
  let kF = 0;
  for (let d = 1; d <= N + M; d++) {
    if (d >= vCap) {
      let ncap = vCap * 2;
      while (d >= ncap) ncap *= 2;
      const nV = new Int32Array(ncap * ncap);
      nV.set(vBuf.subarray(0, vCap * vCap));
      vBuf = nV;
      vCap = ncap;
    }
    const Vv = vBuf;
    const rowBase = d * d;
    const prevBase = (d - 1) * (d - 1);
    const prevLast = 2 * d - 2;
    let found = false;
    for (let k = -d, j = 0; k <= d; k += 2, j += 2) {
      const delX = j >= 2 ? Vv[prevBase + j - 2] : -1;
      const insX = j <= prevLast ? Vv[prevBase + j] : -1;
      const delValid = delX >= 0 && delX < N;
      const insValid = insX >= 0 && insX - k <= M;
      if (!delValid && !insValid) {
        Vv[rowBase + j] = -1;
        continue;
      }
      // make.fun's tie-break: the candidate further into the old text, the deletion when both reach one point.
      const byDel = delValid ? delX : -2;
      const byIns = insValid ? insX - 1 : -2;
      let xx = byDel >= byIns ? delX + 1 : insX;
      const lim = N <= M + k ? N : M + k;
      while (xx < lim && A[xx] === B[xx - k]) xx++;
      Vv[rowBase + j] = xx;
      if (k === kEnd && xx === N) {
        D = d;
        kF = k;
        found = true;
        break;
      }
    }
    if (found) break;
    if (d === N + M) throw new Error('makefun-diff: the search ended without reaching both ends');
  }
  // Backtrack from (D, kF): each step is one edit, then the snake after it.
  const Vv = vBuf;
  const rev = [];
  let k = kF;
  for (let d = D; d >= 1; d--) {
    const rowBase = d * d;
    const prevBase = (d - 1) * (d - 1);
    const j = k + d;
    const xx = Vv[rowBase + j];
    const delX = j >= 2 ? Vv[prevBase + j - 2] : -1;
    const insX = j <= 2 * d - 2 ? Vv[prevBase + j] : -1;
    const delValid = delX >= 0 && delX < N;
    const insValid = insX >= 0 && insX - k <= M;
    const byDel = delValid ? delX : -2;
    const byIns = insValid ? insX - 1 : -2;
    let xStep;
    let op;
    if (byDel >= byIns) {
      xStep = delX + 1;
      op = DELETE;
      k = k - 1;
    } else {
      xStep = insX;
      op = INSERT;
      k = k + 1;
    }
    const snake = xx - xStep;
    if (snake > 0) rev.push({ kind: KEEP, count: snake });
    rev.push({ kind: op, count: 1 });
  }
  const snake0 = Vv[0];
  if (snake0 > 0) rev.push({ kind: KEEP, count: snake0 });
  rev.reverse();
  // Merge adjacent runs of one kind.
  const runs = [];
  for (const r of rev) {
    const last = runs.at(-1);
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the part, a newline, and "%" on a line of its own when it had none. */
function written(op, part, hasNl) {
  return hasNl ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Tokenize both texts and intern the lines: a line's id is its part's id
  // times two plus its trailing-newline bit, so no line string is built.
  const oldParts = input.old.split('\n');
  const newParts = input.new.split('\n');
  const map = new Map();
  let nextBase = 0;
  const aIds = new Int32Array(oldParts.length);
  const oldLast = oldParts.length - 1;
  let n = 0;
  for (let i = 0; i < oldLast; i++) {
    let base = map.get(oldParts[i]);
    if (base === undefined) {
      base = nextBase;
      map.set(oldParts[i], nextBase++);
    }
    aIds[n++] = base << 1;
  }
  if (oldParts[oldLast] !== '') {
    let base = map.get(oldParts[oldLast]);
    if (base === undefined) {
      base = nextBase;
      map.set(oldParts[oldLast], nextBase++);
    }
    aIds[n++] = (base << 1) | 1;
  }
  const a = aIds.subarray(0, n);
  const bIds = new Int32Array(newParts.length);
  const newLast = newParts.length - 1;
  let m = 0;
  for (let i = 0; i < newLast; i++) {
    let base = map.get(newParts[i]);
    if (base === undefined) {
      base = nextBase;
      map.set(newParts[i], nextBase++);
    }
    bIds[m++] = base << 1;
  }
  if (newParts[newLast] !== '') {
    let base = map.get(newParts[newLast]);
    if (base === undefined) {
      base = nextBase;
      map.set(newParts[newLast], nextBase++);
    }
    bIds[m++] = (base << 1) | 1;
  }
  const b = bIds.subarray(0, m);
  n = a.length;
  m = b.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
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
    let c = changes.at(-1);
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
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', oldParts[at], at < oldLast));
      for (let i = 0; i < c.dels; i++) out.push(written('-', oldParts[c.o + i], c.o + i < oldLast));
      for (let i = 0; i < c.ins; i++) out.push(written('+', newParts[c.p + i], c.p + i < newLast));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', oldParts[at], at < oldLast));
  }
  return out.join('');
}
