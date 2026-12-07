// Rubik's cube solver for rubiks-cube-solver-01 (make.fun), December 2026.
//
// Original two-phase implementation. Cube model (facelet order, BASIC moves) follows
// the competition's subject spec (kit generator/subject/cube.mjs semantics), which the
// rules name as the definition of the task; all solver code here is written for this
// entry. Node 22, stdlib only, deterministic: no wall clock, no Math.random, no
// environment-derived variation. The search budget is a node count, so two runs on
// the same set answer byte for byte the same.
//
// Phase 1 reduces the cube to the subgroup <U,D,R2,L2,F2,B2>: corner twist (2187),
// edge flip (2048) and the four UD-slice edges inside the UD-slice positions (495).
// Phase 2 solves within the subgroup: corner permutation (40320), UD-edge
// permutation (40320) and slice permutation (24). Four BFS pruning tables bound the
// search; probing runs phase 1 at increasing depths and phase 2 with increasing
// bounds, keeping the shortest total found within the node budget.

import fs from 'node:fs';
import path from 'node:path';

const FACES = 'URFDLB';

// The six quarter turns as cubie permutations (cp[to]=from) and orientation adds,
// exactly the semantics the competition's checker applies (corners URF,UFL,ULB,UBR,
// DFR,DLF,DBL,DRB; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR).
const BASIC = [
  { cp: [3,0,1,2,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [3,0,1,2,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [4,1,2,0,7,5,6,3], co: [2,0,0,1,1,0,0,2], ep: [8,1,2,3,11,5,6,7,4,9,10,0], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [1,5,2,3,0,4,6,7], co: [1,2,0,0,2,1,0,0], ep: [0,9,2,3,4,8,6,7,1,5,10,11], eo: [0,1,0,0,0,1,0,0,1,1,0,0] },
  { cp: [0,1,2,3,5,6,7,4], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,5,6,7,4,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,2,6,3,4,1,5,7], co: [0,1,2,0,0,2,1,0], ep: [0,1,10,3,4,5,9,7,8,2,6,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,1,3,7,4,5,2,6], co: [0,0,1,2,0,0,2,1], ep: [0,1,2,11,4,5,6,10,8,9,3,7], eo: [0,0,0,1,0,0,0,1,0,0,1,1] },
];

// ---------------------------------------------------------------- move tables

// The 18 moves as cubie elements: mv[m] applied with new[to] = old[mv.cp[to]] + add.
function compose(a, b) {
  // returns the element a*b (apply a, then b), in the same new[to]=old[?] form
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

const MOVES = [];
for (let face = 0; face < 6; face++) {
  let acc = { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
  for (let power = 0; power < 3; power++) {
    acc = compose(BASIC[face], acc);
    MOVES.push(acc);
  }
}
const INV = []; // inverse move index of each of the 18
for (let face = 0; face < 6; face++) for (let power = 0; power < 3; power++) INV[face*3+power] = face*3 + (power === 1 ? 1 : 2 - power);

// ---------------------------------------------------------------- permutations

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permIdx(p, n) {
  let idx = 0;
  for (let i = 0; i < n - 1; i++) {
    let s = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) s++;
    idx += s * FACT[n - 1 - i];
  }
  return idx;
}
function idxPerm(idx, n) {
  const p = new Array(n), used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    let q = 0, k = Math.floor(idx / FACT[n - 1 - i]);
    idx -= k * FACT[n - 1 - i];
    for (; ; q++) { if (!used[q]) { if (k === 0) break; k--; } }
    p[i] = q; used[q] = true;
  }
  return p;
}

// ---------------------------------------------------------------- coordinates

const N_CO = 2187, N_EO = 2048, N_SL = 495, N_CP = 40320, N_SP = 24;

function coIdx(co) { let i = 0; for (let k = 0; k < 7; k++) i = i * 3 + co[k]; return i; }
function idxCo(i) { const co = new Array(8); let s = 0; for (let k = 6; k >= 0; k--) { co[k] = i % 3; i = Math.floor(i / 3); s += co[k]; } co[7] = (3 - (s % 3)) % 3; return co; }
function eoIdx(eo) { let i = 0; for (let k = 0; k < 11; k++) i = i * 2 + eo[k]; return i; }
function idxEo(i) { const eo = new Array(12); let s = 0; for (let k = 10; k >= 0; k--) { eo[k] = i % 2; i = Math.floor(i / 2); s += eo[k]; } eo[11] = s % 2; return eo; }

// UD-slice position set: combinadic rank of 4 sorted positions.
const C = [];
for (let n = 0; n <= 13; n++) { C[n] = new Array(14).fill(0); C[n][0] = 1; for (let k = 1; k <= n; k++) C[n][k] = C[n-1][k-1] + C[n-1][k]; }
function slRank(set) { // set: sorted array of 4 positions
  return C[set[0]][1] + C[set[1]][2] + C[set[2]][3] + C[set[3]][4];
}
const SL_GOAL = slRank([8, 9, 10, 11]);
function slUnrank(r) {
  const s = [0,0,0,0];
  let rest = r, bound = 12;
  for (let k = 3; k >= 0; k--) {
    let p = bound;
    while (C[p][k+1] > rest) p--;
    s[k] = p; rest -= C[p][k+1]; bound = p;
  }
  return s;
}

// Move tables: per-coordinate successor tables. Each coordinate transforms on its
// own under the 18 moves (twist depends only on corner orientation, flip only on
// edge orientation, the slice position set only on the edge permutation restricted
// to which positions hold slice edges).
const mtCo = new Int16Array(N_CO * 18);
const mtEo = new Int16Array(N_EO * 18);
const mtSl = new Int16Array(N_SL * 18);
for (let t = 0; t < N_CO; t++) {
  const co = idxCo(t);
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m], nc = new Array(8);
    for (let to = 0; to < 8; to++) nc[to] = (co[M.cp[to]] + M.co[to]) % 3;
    mtCo[t*18+m] = coIdx(nc);
  }
}
for (let t = 0; t < N_EO; t++) {
  const eo = idxEo(t);
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m], ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = (eo[M.ep[to]] + M.eo[to]) % 2;
    mtEo[t*18+m] = eoIdx(ne);
  }
}
for (let t = 0; t < N_SL; t++) {
  const set = slUnrank(t), inSet = new Array(12).fill(false);
  for (const p of set) inSet[p] = true;
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m], ns = new Array(4); let k = 0;
    for (let to = 0; to < 12; to++) if (inSet[M.ep[to]]) ns[k++] = to;
    ns.sort((a, b) => a - b);
    mtSl[t*18+m] = slRank(ns);
  }
}

// Phase-2 move tables: corner permutation, UD-edge permutation (positions 0..7),
// slice permutation (positions 8..11). Ten moves: U,U2,U',D,D2,D',R2,L2,F2,B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2N = 10;
const P2INDEX = new Array(18).fill(-1);
for (let j = 0; j < P2N; j++) P2INDEX[P2MOVES[j]] = j;
const ID18 = new Array(18); for (let i = 0; i < 18; i++) ID18[i] = i;
const mtCp = new Int32Array(N_CP * P2N);
const mtEp8 = new Int32Array(N_CP * P2N); // UD-edge perm also has 40320 states
const mtSp = new Int8Array(N_SP * P2N);
for (let t = 0; t < N_CP; t++) {
  const cp = idxPerm(t, 8);
  for (let j = 0; j < P2N; j++) {
    const M = MOVES[P2MOVES[j]];
    const ncp = new Array(8);
    for (let to = 0; to < 8; to++) ncp[to] = cp[M.cp[to]];
    mtCp[t*P2N+j] = permIdx(ncp, 8);
  }
}
// mtEp8 needs its own loop over UD-edge permutations (same 40320 space).
for (let t = 0; t < N_CP; t++) {
  const ep = idxPerm(t, 8);
  for (let j = 0; j < P2N; j++) {
    const M = MOVES[P2MOVES[j]];
    const nep = new Array(8);
    for (let to = 0; to < 8; to++) nep[to] = ep[M.ep[to]];
    mtEp8[t*P2N+j] = permIdx(nep, 8);
  }
}
for (let t = 0; t < N_SP; t++) {
  const sp = idxPerm(t, 4);
  for (let j = 0; j < P2N; j++) {
    const M = MOVES[P2MOVES[j]];
    const nsp = new Array(4);
    for (let to = 0; to < 4; to++) nsp[to] = sp[M.ep[8 + to] - 8];
    mtSp[t*P2N+j] = permIdx(nsp, 4);
  }
}

// Corner and edge facelet indices, computed from the competition's net (U1..U9,
// R1..R9, ... read row by row; facelet number n of face f is 9f + n - 1).
const CFdef = [
  ['U9','R1','F3'], ['U7','F1','L3'], ['U1','L1','B3'], ['U3','B1','R3'],
  ['D3','F9','R7'], ['D1','L9','F7'], ['D7','B9','L7'], ['D9','R9','B7'],
];
const EFdef = [
  ['U6','R2'], ['U8','F2'], ['U4','L2'], ['U2','B2'],
  ['D6','R8'], ['D2','F8'], ['D4','L8'], ['D8','B8'],
  ['F6','R4'], ['F4','L6'], ['B6','L4'], ['B4','R6'],
];
const fx = (t) => 9 * FACES.indexOf(t[0]) + Number(t.slice(1)) - 1;
const CF = CFdef.map((a) => a.map(fx));
const EF = EFdef.map((a) => a.map(fx));
const CCOL = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const ECOL = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];

// ---------------------------------------------------------------- symmetries

// The four whole-cube rotations about the UD axis, as cubie elements. Applying the
// element to a state is the isometry that carries every sticker on face f to face
// pm[f]; sticker colours are intrinsic, so piece types are preserved and only
// positions (with slot/orientation re-indexing) change. These preserve the phase-1
// and phase-2 subgroups, so probing the rotated cube and conjugating the moves back
// yields solutions of equal length for the original cube.
const SYM_FACE = { U: 'U', D: 'D', R: 'B', F: 'R', L: 'F', B: 'L' };
function symFacePow(k) {
  const m = {};
  for (const f of FACES) { let x = f; for (let i = 0; i < k; i++) x = SYM_FACE[x]; m[f] = x; }
  return m;
}
function symElement(pm) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const want = CCOL[i].split('').map((f) => pm[f]).sort().join('');
    const target = CCOL.map((t) => t.split('').sort().join('')).indexOf(want);
    if (target < 0) throw new Error('bad corner sym');
    cp[target] = i;
    const m = CCOL[target].indexOf(pm[CCOL[i][0]]);
    co[target] = ((m) % 3 + 3) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const faces = EFdef[i].map((t) => t[0]);
    const want = faces.map((f) => pm[f]).sort().join('');
    const target = EFdef.map((t) => t.map((x) => x[0]).sort().join('')).indexOf(want);
    if (target < 0) throw new Error('bad edge sym');
    ep[target] = i;
    const m = EFdef[target].map((t) => t[0]).indexOf(pm[faces[0]]);
    eo[target] = ((m) % 2 + 2) % 2;
  }
  return { cp, co, ep, eo };
}
function elemEq(a, b) {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}
function elemId(e) { for (let j = 0; j < 18; j++) if (elemEq(e, MOVES[j])) return j; return -1; }
function applyElem(cub, E) {
  const o = cloneCub(cub);
  for (let to = 0; to < 8; to++) { const f = E.cp[to]; cub.cp[to] = o.cp[f]; cub.co[to] = (o.co[f] + E.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = E.ep[to]; cub.ep[to] = o.ep[f]; cub.eo[to] = (o.eo[f] + E.eo[to]) % 2; }
  return cub;
}
const SYMS = [0, 1, 2, 3].map((k) => symElement(symFacePow(k)));
// CONJ[k][g]: the move to apply in the rotated space for move g of the original;
// BACK[k][m']: the original move for a move m' found in the rotated space.
const CONJ = [], BACK = [];
for (let k = 0; k < 4; k++) {
  const X = SYMS[k], Xinv = SYMS[(4 - k) % 4];
  CONJ[k] = new Array(18); BACK[k] = new Array(18);
  for (let g = 0; g < 18; g++) {
    const a = elemId(compose(compose(Xinv, MOVES[g]), X));
    const b = elemId(compose(compose(X, MOVES[a]), Xinv));
    if (a < 0 || b < 0 || b !== g) throw new Error('bad conjugation');
    CONJ[k][g] = a; BACK[k][a] = g;
  }
}


// ---------------------------------------------------------------- pruning tables

// BFS over a coordinate pair from a goal; entry = fewest moves to reach the goal.
// moveMap[j] re-indexes move j (identity for the unrotated frame).
function bfsPrune(sizeA, sizeB, tabA, tabB, stride, nMoves, moveMap, goalA, goalB) {
  const tab = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let qh = 0, qt = 0;
  const push = (a, b, d) => { tab[a * sizeB + b] = d; queue[qt++] = a * sizeB + b; };
  push(goalA, goalB, 0);
  while (qh < qt) {
    const idx = queue[qh++];
    const a = Math.floor(idx / sizeB), b = idx % sizeB, d = tab[idx];
    for (let j = 0; j < nMoves; j++) {
      const m = moveMap[j];
      const na = tabA[a * stride + m], nb = tabB[b * stride + m];
      if (tab[na * sizeB + nb] === -1) push(na, nb, d + 1);
    }
  }
  return tab;
}

// Per-frame pruning tables. Frame 0 is the plain cube; frames 1..3 are the UD-axis
// rotated views, whose moves are the conjugated turns and whose goal is the rotated
// view of the solved cube (the whole-cube rotation is not itself a cube state, so its
// coordinates are generally not the identity's).
const FRAME_MOVE = [null, null, null, null]; // CONJ per frame
const P1_GOAL = [], P2_GOAL = [];
const ptCoSlF = [], ptEoSlF = [], ptCpSpF = [], ptEpSpF = [];
const FRAMES = [0]; // UD-axis rotated views to probe (0 = the plain cube); extra frames diversify the search but dilute the node budget, and at this budget one frame wins
for (let k of FRAMES) {
  const X = SYMS[k];
  const conj = k === 0 ? ID18 : CONJ[k];
  FRAME_MOVE[k] = conj;
  const set = [];
  for (let p = 0; p < 12; p++) if (X.ep[p] >= 8) set.push(p);
  const g1a = coIdx(X.co), g1b = eoIdx(X.eo), g1s = slRank(set);
  P1_GOAL[k] = [g1a, g1b, g1s];
  ptCoSlF[k] = bfsPrune(N_CO, N_SL, mtCo, mtSl, 18, 18, conj, g1a, g1s);
  ptEoSlF[k] = bfsPrune(N_EO, N_SL, mtEo, mtSl, 18, 18, conj, g1b, g1s);
  const g2c = permIdx(X.cp, 8), g2e = permIdx(X.ep.slice(0, 8), 8), g2s = permIdx(X.ep.slice(8).map((e) => e - 8), 4);
  P2_GOAL[k] = [g2c, g2e, g2s];
  const conj2 = P2MOVES.map((m) => P2INDEX[conj[m]]);
  ptCpSpF[k] = bfsPrune(N_CP, N_SP, mtCp, mtSp, P2N, P2N, conj2, g2c, g2s);
  ptEpSpF[k] = bfsPrune(N_CP, N_SP, mtEp8, mtSp, P2N, P2N, conj2, g2e, g2s);
}

// ---------------------------------------------------------------- facelet <-> cubie

function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CF[i][ori]] !== 'U' && s[CF[i][ori]] !== 'D') ori++;
    const col1 = s[CF[i][(ori+1)%3]], col2 = s[CF[i][(ori+2)%3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CCOL[k][0] === s[CF[i][ori]] && CCOL[k][1] === col1 && CCOL[k][2] === col2) j = k;
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EF[i][0]], b = s[EF[i][1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (ECOL[k][0] === a && ECOL[k][1] === b) j = k;
    if (j < 0) { for (let k = 0; k < 12; k++) if (ECOL[k][0] === b && ECOL[k][1] === a) j = k; o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- search

let nodeBudget = 0, nodes = 0;
function tick() { if (++nodes > nodeBudget) throw BudgetStop; }
function BudgetStop() {}

const PATH1 = new Int8Array(16), PATH2 = new Int8Array(24);
const AXIS = [0, 1, 2, 0, 1, 2]; // face -> axis (U/D, R/L, F/B)

// Search frame k: coordinates are those of the rotated state S*SYMS[k]. Applying the
// original move g advances the rotated state by the conjugated turn CONJ[k][g], so
// the standard move tables are indexed with CONJ[k][g]; the goal of each frame is the
// rotated view of the solved cube. PATH1/PATH2 always record original move numbers.

// Phase 1 DFS: coordinates only (twist, flip, slice). The cubie state of a leaf is
// rebuilt from PATH1 only when the leaf reaches the frame's phase-1 goal.
function dfs1(k, co, eo, sl, allowed, depth, lastFace, cb) {
  tick();
  if (Math.max(ptCoSlF[k][co * N_SL + sl], ptEoSlF[k][eo * N_SL + sl]) > allowed) return;
  if (allowed === 0) {
    if (co === P1_GOAL[k][0] && eo === P1_GOAL[k][1] && sl === P1_GOAL[k][2]) cb(depth);
    return;
  }
  const conj = FRAME_MOVE[k];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace || (AXIS[face] === AXIS[lastFace] && face < lastFace)) continue;
    PATH1[depth] = m;
    const mj = conj[m];
    dfs1(k, mtCo[co*18+mj], mtEo[eo*18+mj], mtSl[sl*18+mj], allowed - 1, depth + 1, face, cb);
    if (nodes > nodeBudget) return;
  }
}

function phase2Coords(cub) {
  const ep8 = cub.ep.slice(0, 8);
  const sp = [cub.ep[8] - 8, cub.ep[9] - 8, cub.ep[10] - 8, cub.ep[11] - 8];
  return [permIdx(cub.cp, 8), permIdx(ep8, 8), permIdx(sp, 4)];
}

const FRAME_CONJ2 = [0, 1, 2, 3].map((k) => FRAME_MOVE[k] === null ? null : P2MOVES.map((m) => P2INDEX[FRAME_MOVE[k][m]]));

function dfs2(k, cp, ep8, sp, allowed, depth, lastJ, cb) {
  tick();
  if (Math.max(ptCpSpF[k][cp * N_SP + sp], ptEpSpF[k][ep8 * N_SP + sp]) > allowed) return;
  if (allowed === 0) {
    if (cp === P2_GOAL[k][0] && ep8 === P2_GOAL[k][1] && sp === P2_GOAL[k][2]) cb(depth);
    return;
  }
  const conj2 = FRAME_CONJ2[k];
  for (let j = 0; j < P2N; j++) {
    const face = ((P2MOVES[j] / 3) | 0);
    if (face === lastJ || (AXIS[face] === AXIS[lastJ] && face < lastJ)) continue;
    PATH2[depth] = P2MOVES[j];
    const jj = conj2[j];
    dfs2(k, mtCp[cp*P2N+jj], mtEp8[ep8*P2N+jj], mtSp[sp*P2N+jj], allowed - 1, depth + 1, face, cb);
    if (nodes > nodeBudget) return;
  }
}

function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

// Probe one frame of the cube at increasing phase-1 depths; keep the shortest total.
function solve(cub, budget, k) {
  nodeBudget = budget; nodes = 0;
  const cubR = applyElem(cloneCub(cub), SYMS[k]);
  const startCo = coIdx(cubR.co), startEo = eoIdx(cubR.eo);
  const set = [];
  for (let p = 0; p < 12; p++) if (cubR.ep[p] >= 8) set.push(p);
  const startSl = slRank(set);
  const lb1 = Math.max(ptCoSlF[k][startCo * N_SL + startSl], ptEoSlF[k][startEo * N_SL + startSl]);
  const MAXL = 25; // two-phase solutions never exceed this; caps every bound
  let best = MAXL + 1, bestMoves = null;
  try {
    for (let d1 = lb1; d1 < best && d1 <= 14; d1++) {
      dfs1(k, startCo, startEo, startSl, d1, 0, -1, (depth) => {
        const moves1 = Array.from(PATH1.slice(0, depth));
        const leafCub = applyMoves(cloneCub(cub), moves1);
        const [cp, ep8, sp] = phase2Coords(applyElem(leafCub, SYMS[k]));
        const lb2 = Math.max(ptCpSpF[k][cp * N_SP + sp], ptEpSpF[k][ep8 * N_SP + sp]);
        const limit = best - 1 - depth;
        if (lb2 > limit) return;
        for (let b2 = lb2; b2 <= limit; b2++) {
          dfs2(k, cp, ep8, sp, b2, 0, -1, (d2) => {
            best = depth + d2;
            bestMoves = moves1.concat(Array.from(PATH2.slice(0, d2)));
          });
          if (bestMoves && best <= depth + b2) break; // found at this bound: minimal for this candidate
          if (nodes > nodeBudget) return;
        }
      });
    }
  } catch (e) {
    if (e !== BudgetStop && !(e instanceof BudgetStop)) throw e;
  }
  return bestMoves;
}

// Probe all four UD-axis rotated views; every frame searches in original moves, so
// the shortest solution found is directly usable.
function solveSym(cub, budget) {
  let best = null;
  for (const k of FRAMES) {
    const res = solve(cub, Math.floor(budget / FRAMES.length), k);
    if (res && (best === null || res.length < best.length)) best = res;
  }
  return best;
}

function cloneCub(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }

function applyMoves(cub, moves) {
  for (const m of moves) {
    const M = MOVES[m];
    const ocp = cub.cp.slice(), oco = cub.co.slice(), oep = cub.ep.slice(), oeo = cub.eo.slice();
    for (let to = 0; to < 8; to++) { const f = M.cp[to]; cub.cp[to] = ocp[f]; cub.co[to] = (oco[f] + M.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = M.ep[to]; cub.ep[to] = oep[f]; cub.eo[to] = (oeo[f] + M.eo[to]) % 2; }
  }
  return cub;
}

function isSolved(cub) {
  for (let i = 0; i < 8; i++) if (cub.cp[i] !== i || cub.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cub.ep[i] !== i || cub.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- driver

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const ids = fs.readdirSync(inDir).filter((d) => /^i\d+$/.test(d)).sort();
const BUDGET = 20000000; // deterministic node budget per cube (no clock reads)

let report = [];
for (const id of ids) {
  const s = fs.readFileSync(path.join(inDir, id, 'cube.txt'), 'utf8').trim();
  const cub = fromFacelets(s);
  const moves = solveSym(cub, BUDGET);
  if (!moves || !isSolved(applyMoves(cloneCub(cub), moves))) {
    // Should not happen; fall back to a trivially correct long answer is not
    // available, so record failure loudly (report shows it, file left unwritten).
    report.push(`${id}: FAILED`);
    continue;
  }
  const out = moves.map(moveName).join(' ');
  fs.mkdirSync(path.join(outDir, id), { recursive: true });
  fs.writeFileSync(path.join(outDir, id, 'solution.txt'), out + '\n', 'utf8');
  report.push(`${id}: ${moves.length} moves`);
}
console.log(report.join('\n'));
