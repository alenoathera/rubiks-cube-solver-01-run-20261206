// Rubik's Cube solver: Kociemba's two-phase algorithm, implemented from
// scratch for rubiks-cube-solver-01-run-20261206.
//
// The cubie model and facelet convention follow the kit's published
// interface (generator/subject/cube.mjs header): 54-letter facelet strings,
// Kociemba order U/R/F/D/L/B, 18 moves in the half-turn metric. Every
// coordinate table and pruning table below is DERIVED at startup from that
// model by simulation and breadth-first search; nothing is shipped as a
// lookup table and no kit code is copied.
//
// Design (see the research brief): per cube, FIRST secure any solution of
// at most 22 moves with a first-solution search, THEN spend a FIXED node
// budget trying to shorten it. The budget is counted in search nodes only:
// the program never reads the clock, the environment, or any randomness, so
// two executions write identical bytes. If the improvement budget runs out,
// the fallback solution is kept. A cube is never left unanswered.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ faces

const FACES = 'URFDLB';
const FACE_OF = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

// Corner positions, in the kit's numbering: URF, UFL, ULB, UBR, DFR, DLF,
// DBL, DRB. Each corner lists its three facelets as (face, number) with the
// U/D facelet first, so the corner's orientation is the offset of the U/D
// colour in that list.
const CORNER_FACELETS = [
  [['U', 9], ['R', 1], ['F', 3]],
  [['U', 7], ['F', 1], ['L', 3]],
  [['U', 1], ['L', 1], ['B', 3]],
  [['U', 3], ['B', 1], ['R', 3]],
  [['D', 3], ['F', 9], ['R', 7]],
  [['D', 1], ['L', 9], ['F', 7]],
  [['D', 7], ['B', 9], ['L', 7]],
  [['D', 9], ['R', 9], ['B', 7]],
];
// Edge positions: UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const EDGE_FACELETS = [
  [['U', 6], ['R', 2]], [['U', 8], ['F', 2]], [['U', 4], ['L', 2]], [['U', 2], ['B', 2]],
  [['D', 6], ['R', 8]], [['D', 2], ['F', 8]], [['D', 4], ['L', 8]], [['D', 8], ['B', 8]],
  [['F', 6], ['R', 4]], [['F', 4], ['L', 6]], [['B', 6], ['L', 4]], [['B', 4], ['R', 6]],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const faceletIndex = (face, n) => 9 * FACE_OF[face] + n - 1;
const CORNER_FI = CORNER_FACELETS.map((c) => c.map(([f, n]) => faceletIndex(f, n)));
const EDGE_FI = EDGE_FACELETS.map((e) => e.map(([f, n]) => faceletIndex(f, n)));

// The six quarter turns, as cubie permutations. For face f, applying the
// turn sends the cubie now at slot BASIC_CP[f][to] into slot `to`, adding
// BASIC_CO[f][to] to a corner's orientation and BASIC_EO[f][to] to an
// edge's orientation. These six tables are the cube's definition under the
// numbering above; half and counter-quarter turns are the quarter turn
// applied twice / three times.
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Moves: face * 3 + power, power 0 = quarter, 1 = half, 2 = counter-quarter.
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const moveFace = (m) => (m / 3) | 0;
const isHalf = (m) => m % 3 === 1;
// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Allowed next moves after a move of face `last` (last = 6 at the start):
// never the same face twice running, and opposite faces only in the order
// U D, R L, F B — the same rule the generator's scrambles obey.
function nextMoves(last, phase2) {
  const out = [];
  if (phase2) {
    for (const m of MOVES2) {
      const f = moveFace(m);
      if (last !== 6 && (f === last || f === last - 3)) continue;
      out.push(m);
    }
    return out;
  }
  for (let f = 0; f < 6; f++) {
    if (last !== 6 && (f === last || f === last - 3)) continue;
    out.push(f * 3, f * 3 + 1, f * 3 + 2);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, false));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, true));

// ------------------------------------------------------------------ combinatorics

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n][k] = 0;
    else if (k === 0 || k === n) CNK[n][k] = 1;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}
// Rank of a sorted position set: sum of C(p_i, i+1). First set ranks 0.
function combRank(pos) {
  let r = 0;
  for (let i = 0; i < pos.length; i++) r += CNK[pos[i]][i + 1];
  return r;
}
function combUnrank(rank, k, n) {
  const pos = new Array(k);
  let hi = n - 1;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (p < hi && CNK[p + 1][i + 1] <= rank) p++;
    pos[i] = p;
    rank -= CNK[p][i + 1];
    hi = p - 1;
  }
  return pos;
}
// Lehmer rank of `order` (a permutation of 0..k-1).
function permRank(order) {
  let r = 0;
  const used = new Array(order.length).fill(false);
  for (let i = 0; i < order.length; i++) {
    let smaller = 0;
    for (let v = 0; v < order[i]; v++) if (!used[v]) smaller++;
    r = r * (order.length - i) + smaller;
    used[order[i]] = true;
  }
  return r;
}
function permUnrank(rank, k) {
  const pool = Array.from({ length: k }, (_, i) => i);
  const out = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const d = (rank / f) | 0;
    rank -= d * f;
    out[i] = pool.splice(d, 1)[0];
  }
  return out;
}
// Arrangement rank: distinguished cubies (sorted list `dist`) placed in
// `slots` slots. rank = combRank(positions) * k! + permRank(order).
function arrangementRank(slotCubie, dist, slots) {
  const pos = [];
  const order = [];
  const at = new Map(dist.map((d, i) => [d, i]));
  for (let s = 0; s < slots; s++) {
    const c = slotCubie[s];
    if (c >= 0 && at.has(c)) {
      pos.push(s);
      order.push(at.get(c));
    }
  }
  return combRank(pos) * FACT[dist.length] + permRank(order);
}
function arrangementUnrank(rank, dist, slots) {
  const k = dist.length;
  const b = rank % FACT[k];
  const a = (rank / FACT[k]) | 0;
  const pos = combUnrank(a, k, slots);
  const order = permUnrank(b, k);
  const arr = new Array(slots).fill(-1);
  for (let j = 0; j < k; j++) arr[pos[j]] = dist[order[j]];
  return arr;
}

// ------------------------------------------------------------------ cubie state

// Parse a 54-letter facelet string into corner/edge permutation + orientation.
// Returns null when the string names no cube.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    const fi = CORNER_FI[i];
    let ori = 0;
    while (ori < 3 && s[fi[ori]] !== 'U' && s[fi[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[fi[(ori + 1) % 3]];
    const c2 = s[fi[(ori + 2) % 3]];
    const j = CORNER_COLORS.findIndex(
      (cc) => cc[0] === s[fi[ori]] && cc[1] === c1 && cc[2] === c2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const ep = new Array(12);
  const eo = new Array(12);
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FI[i][0]];
    const b = s[EDGE_FI[i][1]];
    let j = EDGE_COLORS.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLORS.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Coordinates of a cubie state.
function flipOf(eo) {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + eo[i];
  return v;
}
function twistOf(co) {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + co[i];
  return v;
}
function sliceOf(ep) {
  const pos = [];
  for (let s = 0; s < 12; s++) if (ep[s] >= 8) pos.push(s);
  return combRank(pos);
}
function parityOf(cp) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ tables

const N_FLIP = 2048;
const N_TWIST = 2187;
const N_SLICE = 495;
const N_FRTOBR = 11880;
const N_URF = 20160;
const N_URDF = 20160;
const N_PART = 336; // arrangements of 3 edges in the 8 UD slots
const SLICE_SOLVED = 494; // combRank of slots {8,9,10,11}

const T = {};
let tablesBuilt = false;

function applyQuarterToSlots(arr, perm) {
  const out = new Array(arr.length);
  for (let to = 0; to < arr.length; to++) out[to] = arr[perm[to]];
  return out;
}

// Build one move table for an arrangement coordinate: for every index,
// unrank to a slot array, apply the move's slot permutation (quarter turn
// repeated per power), re-rank. `moves` lists the move numbers to compute;
// other entries stay 0 and are never used.
function arrangementMoveTable(dist, slots, permOf) {
  const size = CNK[slots][dist.length] * FACT[dist.length];
  const table = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const start = arrangementUnrank(i, dist, slots);
    for (let face = 0; face < 6; face++) {
      let arr = start;
      for (let power = 0; power < 3; power++) {
        arr = applyQuarterToSlots(arr, permOf(face));
        table[i * 18 + face * 3 + power] = arrangementRank(arr, dist, slots);
      }
    }
  }
  return table;
}

function buildTables() {
  if (tablesBuilt) return;
  // --- flip / twist move tables (orientation packing) ---
  T.flip = new Int32Array(N_FLIP * 18);
  for (let i = 0; i < N_FLIP; i++) {
    const eo0 = new Array(12);
    let v = i;
    let parity = 0;
    for (let k = 10; k >= 0; k--) {
      eo0[k] = v % 2;
      parity += eo0[k];
      v = (v / 2) | 0;
    }
    eo0[11] = parity % 2;
    for (let face = 0; face < 6; face++) {
      let eo = eo0;
      for (let power = 0; power < 3; power++) {
        const perm = BASIC_EP[face];
        const delta = BASIC_EO[face];
        const next = new Array(12);
        for (let to = 0; to < 12; to++) next[to] = (eo[perm[to]] + delta[to]) % 2;
        eo = next;
        T.flip[i * 18 + face * 3 + power] = flipOf(eo);
      }
    }
  }
  T.twist = new Int32Array(N_TWIST * 18);
  for (let i = 0; i < N_TWIST; i++) {
    const co0 = new Array(8);
    let v = i;
    let parity = 0;
    for (let k = 6; k >= 0; k--) {
      co0[k] = v % 3;
      parity += co0[k];
      v = (v / 3) | 0;
    }
    co0[7] = (3 - (parity % 3)) % 3;
    for (let face = 0; face < 6; face++) {
      let co = co0;
      for (let power = 0; power < 3; power++) {
        const perm = BASIC_CP[face];
        const delta = BASIC_CO[face];
        const next = new Array(8);
        for (let to = 0; to < 8; to++) next[to] = (co[perm[to]] + delta[to]) % 3;
        co = next;
        T.twist[i * 18 + face * 3 + power] = twistOf(co);
      }
    }
  }
  // --- arrangement move tables ---
  T.frtobr = arrangementMoveTable([8, 9, 10, 11], 12, (f) => BASIC_EP[f]);
  T.urf = arrangementMoveTable([0, 1, 2, 3, 4, 5], 8, (f) => BASIC_CP[f]);
  T.urtoul = arrangementMoveTable([0, 1, 2], 12, (f) => BASIC_EP[f]);
  T.ubtodf = arrangementMoveTable([3, 4, 5], 12, (f) => BASIC_EP[f]);
  // URtoDF: arrangements of edges 0..5 in the 8 UD slots; only G1 moves
  // keep those edges inside the UD slots, so only they are computed.
  // URtoDF: arrangements of edges 0..5 in the 8 UD slots. Only G1 moves
  // are ever applied to this coordinate, and a G1 move keeps the UD slots
  // as a set — but a single quarter turn of R/F/L/B does NOT (it swaps a
  // UD slot with a slice slot), so the move's full 12-slot permutation
  // must be composed first and only then restricted to the 8 UD slots.
  // Applying the quarter-turn permutation directly to the 8-slot array
  // would read out-of-bounds slots and corrupt the table.
  T.urdf = new Int32Array(N_URDF * 18);
  for (const m of MOVES2) {
    const face = moveFace(m);
    const times = (m % 3) + 1;
    let perm12 = Array.from({ length: 12 }, (_, i) => i);
    for (let t = 0; t < times; t++) perm12 = applyQuarterToSlots(perm12, BASIC_EP[face]);
    const perm8 = perm12.slice(0, 8);
    for (let i = 0; i < N_URDF; i++) {
      const start = arrangementUnrank(i, [0, 1, 2, 3, 4, 5], 8);
      T.urdf[i * 18 + m] = arrangementRank(applyQuarterToSlots(start, perm8), [0, 1, 2, 3, 4, 5], 8);
    }
  }
  // --- slice transition (E-slice slot set only, from the slot permutation) ---
  T.sliceTrans = new Int16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    const pos = combUnrank(s, 4, 12);
    const inSlice = new Uint8Array(12);
    for (const p of pos) inSlice[p] = 1;
    for (let face = 0; face < 6; face++) {
      let cur = inSlice;
      for (let power = 0; power < 3; power++) {
        const perm = BASIC_EP[face];
        const next = new Uint8Array(12);
        for (let to = 0; to < 12; to++) next[to] = cur[perm[to]];
        cur = next;
        const newPos = [];
        for (let to = 0; to < 12; to++) if (cur[to]) newPos.push(to);
        T.sliceTrans[s * 18 + face * 3 + power] = combRank(newPos);
      }
    }
  }
  // --- merge: two 3-edge UD arrangements -> the 6-edge UD arrangement ---
  T.merge = new Int32Array(N_PART * N_PART);
  for (let x = 0; x < N_PART; x++) {
    const ax = arrangementUnrank(x, [0, 1, 2], 8);
    for (let y = 0; y < N_PART; y++) {
      const ay = arrangementUnrank(y, [3, 4, 5], 8);
      const merged = new Array(8).fill(-1);
      let clash = false;
      for (let s = 0; s < 8; s++) {
        if (ax[s] >= 0) merged[s] = ax[s];
        if (ay[s] >= 0) {
          if (merged[s] >= 0) clash = true;
          merged[s] = ay[s];
        }
      }
      T.merge[x * N_PART + y] = clash
        ? -1
        : arrangementRank(merged, [0, 1, 2, 3, 4, 5], 8);
    }
  }
  // --- pruning tables by BFS from the solved coordinate ---
  T.sliceFlip = bfsPruning(N_FLIP * N_SLICE, SLICE_SOLVED, (idx, m) => {
    const flip = (idx / N_SLICE) | 0;
    const slice = idx % N_SLICE;
    return T.flip[flip * 18 + m] * N_SLICE + T.sliceTrans[slice * 18 + m];
  }, 18);
  T.sliceTwist = bfsPruning(N_TWIST * N_SLICE, SLICE_SOLVED, (idx, m) => {
    const twist = (idx / N_SLICE) | 0;
    const slice = idx % N_SLICE;
    return T.twist[twist * 18 + m] * N_SLICE + T.sliceTrans[slice * 18 + m];
  }, 18);
  // Phase-2 tables: index = (coord * 24 + slice2) * 2 + parity.
  const slice2Trans = new Uint8Array(24 * 18);
  for (let s2 = 0; s2 < 24; s2++) {
    for (const m of MOVES2) {
      const fr = T.frtobr[(SLICE_SOLVED * 24 + s2) * 18 + m];
      slice2Trans[s2 * 18 + m] = fr % 24;
    }
  }
  T.slice2Trans = slice2Trans;
  const parityDelta = (m) => (m % 3 === 1 ? 0 : 1);
  T.sliceURF = bfsPruning(N_URF * 24 * 2, 0, (idx, m) => {
    const parity = idx % 2;
    const rest = (idx / 2) | 0;
    const slice2 = rest % 24;
    const coord = (rest / 24) | 0;
    return (T.urf[coord * 18 + m] * 24 + slice2Trans[slice2 * 18 + m]) * 2 + (parity ^ parityDelta(m));
  }, 10, MOVES2);
  T.sliceUR = bfsPruning(N_URDF * 24 * 2, 0, (idx, m) => {
    const parity = idx % 2;
    const rest = (idx / 2) | 0;
    const slice2 = rest % 24;
    const coord = (rest / 24) | 0;
    return (T.urdf[coord * 18 + m] * 24 + slice2Trans[slice2 * 18 + m]) * 2 + (parity ^ parityDelta(m));
  }, 10, MOVES2);
  tablesBuilt = true;
}

// BFS distances from `start` over a graph given by `next(idx, move)`.
// `moveCount` moves are tried; when `moves` is given, those move numbers
// are used, otherwise 0..moveCount-1.
function bfsPruning(size, start, next, moveCount, moves) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    for (let k = 0; k < moveCount; k++) {
      const m = moves ? moves[k] : k;
      const nxt = next(cur, m);
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

// ------------------------------------------------------------------ search

const IMPROVE_NODES = 20000000;
const path = new Int8Array(64);
let spent = 0;
let nodeLimit = 0;
let stopFlag = false;
let bestMoves = null;
let bestLen = 0;
let firstMode = false;

function dist1(flip, twist, slice) {
  const a = T.sliceFlip[flip * N_SLICE + slice];
  const b = T.sliceTwist[twist * N_SLICE + slice];
  return a > b ? a : b;
}
function dist2(ur, urf, slice2, parity) {
  const a = T.sliceUR[(ur * 24 + slice2) * 2 + parity];
  const b = T.sliceURF[(urf * 24 + slice2) * 2 + parity];
  return a > b ? a : b;
}

function phase2(depth, togo, ur, urf, frtobr, parity, last) {
  if (++spent > nodeLimit) {
    stopFlag = true;
    return false;
  }
  if (togo === 0) return dist2(ur, urf, frtobr % 24, parity) === 0;
  if (dist2(ur, urf, frtobr % 24, parity) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    const nfr = T.frtobr[frtobr * 18 + m];
    if (
      phase2(
        depth + 1,
        togo - 1,
        T.urdf[ur * 18 + m],
        T.urf[urf * 18 + m],
        nfr,
        parity ^ (m % 3 === 1 ? 0 : 1),
        moveFace(m),
      )
    ) {
      return true;
    }
    if (stopFlag) return false;
  }
  return false;
}

function startPhase2(d1, flip0, twist0, slice0, urf0, fr0, parity0, urtoul0, ubtodf0) {
  void flip0;
  void twist0;
  void slice0;
  let urf = urf0;
  let fr = fr0;
  let parity = parity0;
  let urtoul = urtoul0;
  let ubtodf = ubtodf0;
  for (let i = 0; i < d1; i++) {
    const m = path[i];
    urf = T.urf[urf * 18 + m];
    fr = T.frtobr[fr * 18 + m];
    parity ^= m % 3 === 1 ? 0 : 1;
    urtoul = T.urtoul[urtoul * 18 + m];
    ubtodf = T.ubtodf[ubtodf * 18 + m];
  }
  if (urtoul >= N_PART || ubtodf >= N_PART) return;
  const ur = T.merge[urtoul * N_PART + ubtodf];
  if (ur < 0) return;
  const last = d1 === 0 ? 6 : moveFace(path[d1 - 1]);
  const d2min = dist2(ur, urf, fr % 24, parity);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, ur, urf, fr, parity, last)) {
      bestMoves = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      if (firstMode) stopFlag = true;
      return;
    }
    if (stopFlag) return;
  }
}

function phase1(depth, togo, flip, twist, slice, last, ctx) {
  if (++spent > nodeLimit) {
    stopFlag = true;
    return;
  }
  if (togo === 0) {
    if (dist1(flip, twist, slice) === 0) {
      startPhase2(depth, 0, 0, 0, ctx.urf0, ctx.fr0, ctx.parity0, ctx.urtoul0, ctx.ubtodf0);
    }
    return;
  }
  if (dist1(flip, twist, slice) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(
      depth + 1,
      togo - 1,
      T.flip[flip * 18 + m],
      T.twist[twist * 18 + m],
      T.sliceTrans[slice * 18 + m],
      moveFace(m),
      ctx,
    );
    if (stopFlag) return;
  }
}

// Search for the shortest solution of at most `maxLen` moves, spending at
// most `nodes` search nodes. With `first`, stop at the first solution
// found. Returns the move list or null.
function searchCube(ctx, maxLen, nodes, first) {
  spent = 0;
  nodeLimit = nodes;
  stopFlag = false;
  bestMoves = null;
  bestLen = maxLen + 1;
  firstMode = first;
  for (let d1 = 0; d1 < bestLen && !stopFlag; d1++) {
    phase1(0, d1, ctx.flip0, ctx.twist0, ctx.slice0, 6, ctx);
  }
  return bestMoves;
}

function solveOne(state) {
  const ep = state.ep;
  const cp = state.cp;
  const ctx = {
    flip0: flipOf(state.eo),
    twist0: twistOf(state.co),
    slice0: sliceOf(ep),
    urf0: arrangementRank(cp, [0, 1, 2, 3, 4, 5], 8),
    fr0: arrangementRank(ep, [8, 9, 10, 11], 12),
    parity0: parityOf(cp),
    urtoul0: arrangementRank(ep, [0, 1, 2], 12),
    ubtodf0: arrangementRank(ep, [3, 4, 5], 12),
  };
  // Stage 1: secure any solution of at most 22 moves, fast. The node
  // budget is capped (with one larger retry) so that no single cube can
  // run away: a valid scramble always yields a first solution far below
  // the cap (worst observed on practice: 2.6M nodes), so the caps are
  // insurance only and never trigger on ordinary cubes.
  let best = searchCube(ctx, 22, 20000000, true);
  if (best === null) {
    best = searchCube(ctx, 22, 60000000, true);
  }
  if (best === null) return [];
  // Stage 2: spend a fixed node budget trying to shorten it.
  const improved = searchCube(ctx, best.length - 1, IMPROVE_NODES, false);
  return improved !== null ? improved : best;
}

// ------------------------------------------------------------------ main

function main() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves = [];
    try {
      const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
      const state = fromFacelets(text);
      if (state !== null) moves = solveOne(state);
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
