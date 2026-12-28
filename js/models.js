// Everything in town is built the way a hobbyist would: boards, sticks, wire, clay. Object frame: origin on the ground, z up, metres.
import { rng, clamp, mix, smooth, fbm, noise } from './noise.js';
export const MAT = { paint: 0, wood: 1, shingle: 2, stucco: 3, glass: 4, brick: 5, mortar: 6, car: 7, rubber: 8, metal: 9, leaf: 10, bristle: 11, bark: 12, cloth: 13, bulb: 14, stone: 15, grass: 16, plank: 17 };
export const STRIDE = 28;
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const Rz = a => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }, Rx = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }, Ry = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
export const mul = (A, B) => { const R = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R.push(A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]); return R; };
const app = (R, v) => R ? [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]] : v;

/** one growing vertex + index buffer for all meshes */
export class Bag {
  constructor() { this.cap = 1 << 16; this.ab = new ArrayBuffer(this.cap * STRIDE); this.view(); this.n = 0; this.idx = new Uint32Array(1 << 18); this.ni = 0; }
  view() { this.f = new Float32Array(this.ab); this.b = new Int8Array(this.ab); this.u = new Uint8Array(this.ab); this.s = new Int16Array(this.ab); }
  vert(p, n, m, c, e, g, x = 0) {
    if (this.n >= this.cap) { this.cap *= 2; const a = new ArrayBuffer(this.cap * STRIDE); new Uint8Array(a).set(this.u); this.ab = a; this.view(); }
    const k = this.n * STRIDE, f = k >> 2, h = (k >> 1) + 10; this.f[f] = p[0]; this.f[f + 1] = p[1]; this.f[f + 2] = p[2];
    this.b[k + 12] = n[0] * 127; this.b[k + 13] = n[1] * 127; this.b[k + 14] = n[2] * 127; this.b[k + 15] = m;
    for (let i = 0; i < 3; i++) this.u[k + 16 + i] = Math.sqrt(clamp(c[i], 0, 1)) * 255; this.u[k + 19] = e * 255;
    this.s[h] = clamp(g[0], -.999, .999) * 32767; this.s[h + 1] = clamp(g[1], -.999, .999) * 32767; this.s[h + 2] = clamp(g[2], -.999, .999) * 32767; this.s[h + 3] = clamp(x, -1, 1) * 32767;
    return this.n++;
  }
  tri(a, b, c) { if (this.ni + 3 > this.idx.length) { const q = new Uint32Array(this.idx.length * 2); q.set(this.idx); this.idx = q; } this.idx[this.ni++] = a; this.idx[this.ni++] = b; this.idx[this.ni++] = c; }
  begin() { this.i0 = this.ni; return this; }
  end() { return { first: this.i0, count: this.ni - this.i0 }; }
}
const FACES = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
class Maker {
  constructor(bag, seed) { this.b = bag; this.r = rng(seed); }
  tone(c, a = .05, b = .02) { const r = this.r, k = 1 + r.n(0, a); return c.map(v => v * k * (1 + r.n(0, b))); }
  /** a stick or plank. skip: bit mask of faces not to build (-x +x -y +y -z +z = 1 2 4 8 16 32) */
  board(c, size, m, col, R = null, skip = 0, taper = null) {
    const h = size.map(v => v / 2), a = size[0] >= size[1] && size[0] >= size[2] ? 0 : size[1] >= size[2] ? 1 : 2, r = this.r, o = [r.u(-.8, .8), r.u(-.8, .8), r.u(-.8, .8)], co = this.tone(col), B = this.b;
    for (let f = 0; f < 6; f++) { if (skip & (1 << f)) continue;
      const [x, u, v] = FACES[f >> 1], s = f & 1 ? 1 : -1, n = [0, 0, 0]; n[x] = s; const nn = app(R, n), id = [];
      for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const L = [0, 0, 0]; L[x] = s * h[x]; L[u] = p * h[u]; L[v] = q * h[v]; if (taper) taper(L); const w = app(R, L); id.push(B.vert([w[0] + c[0], w[1] + c[1], w[2] + c[2]], nn, m, co, 0, [L[a] + o[0], L[(a + 1) % 3] + o[1], L[(a + 2) % 3] + o[2]])); }
      if (s > 0) { B.tri(id[0], id[1], id[2]); B.tri(id[0], id[2], id[3]); } else { B.tri(id[0], id[2], id[1]); B.tri(id[0], id[3], id[2]); }
    }
  }
  tube(P, rad, m, col, n = 8, cap = true, capMat = m, capCol = col) {
    const B = this.b, k = P.length, co = this.tone(col, .04), o = this.r.u(-.7, .7); let u = null, L = 0; const rings = [];
    for (let i = 0; i < k; i++) {
      const T = norm(sub(P[Math.min(i + 1, k - 1)], P[Math.max(i - 1, 0)])), R = Array.isArray(rad) ? rad[i] : rad; if (!u) u = norm(cross(T, [.31, .92, .17])); const d = T[0] * u[0] + T[1] * u[1] + T[2] * u[2]; u = norm([u[0] - T[0] * d, u[1] - T[1] * d, u[2] - T[2] * d]); const v = cross(T, u);
      if (i) L += Math.hypot(...sub(P[i], P[i - 1])); const ring = [];
      for (let q = 0; q <= n; q++) { const a = q / n * 6.28318, c = Math.cos(a), s = Math.sin(a), N = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s]; ring.push(B.vert([P[i][0] + N[0] * R, P[i][1] + N[1] * R, P[i][2] + N[2] * R], N, m, co, 0, [L + o, R * c + o, R * s])); }
      rings.push(ring); if (cap && (i === 0 || i === k - 1)) { const N = i ? T : T.map(x => -x), e = ring.map((_, q) => { const a = q / n * 6.28318, c = Math.cos(a), s = Math.sin(a); return B.vert([P[i][0] + (u[0] * c + v[0] * s) * R, P[i][1] + (u[1] * c + v[1] * s) * R, P[i][2] + (u[2] * c + v[2] * s) * R], N, capMat, capCol, 0, [L + o, R * c + o, R * s]); }), z = B.vert(P[i], N, capMat, capCol, 0, [L + o, o, 0]); for (let q = 0; q < n; q++) i ? B.tri(e[q], e[q + 1], z) : B.tri(e[q + 1], e[q], z); }
    }
    for (let i = 0; i + 1 < k; i++) for (let q = 0; q < n; q++) { const a = rings[i][q], b = rings[i][q + 1], c = rings[i + 1][q + 1], d = rings[i + 1][q]; B.tri(a, b, c); B.tri(a, c, d); }
  }
  poly(V, F, m, col, e = 0) { for (const f of F) { const n = norm(cross(sub(V[f[1]], V[f[0]]), sub(V[f[2]], V[f[0]]))), id = f.map(k => this.b.vert(V[k], n, m, col, e, V[k])); for (let i = 2; i < id.length; i++) this.b.tri(id[0], id[i - 1], id[i]); } }
}
const WHITE = [.74, .71, .63];
const M = MAT;
function windowAt(K, face, u, z, w, h, d2, frame, sill = true, cur = null) {
  const r = K.r, R0 = Rz(face), t = .0034; w += r.n(0, .0006); h += r.n(0, .0006); const R = mul(R0, Ry(r.n(0, .012))), at = (x, y, zz) => app(R0, [x, -d2 - y, zz]);
  K.board(at(u, .0006, z), [w, .0014, h], M.glass, [.05, .06, .07], R, 8 | 1 | 2 | 16 | 32);
  if (cur) for (const s of [-1, 1]) K.board(at(u + s * w * .33, .00145, z + h * .02), [w * .24, .0003, h * .92], M.cloth, cur, R, 8 | 1 | 2 | 16 | 32);
  for (const s of [-1, 1]) { K.board(at(u + s * w / 2, .0016, z), [t, .0030, h + t], M.paint, frame, R, 8); K.board(at(u, .0018, z + s * h / 2), [w + t * 1.5, .0032, t], M.paint, frame, R, 8); }
  K.board(at(u, .0017, z), [.0017, .0024, h], M.paint, frame, R, 8 | 16 | 32);
  if (h > .022) K.board(at(u, .0019, z + h * .12), [w, .0022, .0017], M.paint, frame, R, 8 | 1 | 2);
  if (sill) K.board(at(u, .0040, z - h / 2 - .003), [w + .010, .0070, .0022], M.paint, frame, R, 8);
}
function doorAt(K, face, u, w, h, d2, col, frame) {
  const R = Rz(face), at = (x, y, z) => app(R, [x, -d2 - y, z]);
  for (let i = 0; i < 4; i++) K.board(at(u - w / 2 + w * (i + .5) / 4, .0012, h / 2 + .004), [w / 4 - .0004, .0024, h], M.paint, col, R, 8 | 16 | 32);
  for (const s of [-1, 1]) K.board(at(u + s * (w / 2 + .0016), .0018, h / 2 + .005), [.0034, .0036, h + .004], M.paint, frame, R, 8);
  K.board(at(u, .0019, h + .007), [w + .009, .0038, .0040], M.paint, frame, R, 8); K.board(at(u + w * .33, .0034, h * .5), [.0018, .0024, .0018], M.metal, [.55, .42, .18], R); K.board(at(u, .010, .0035), [w + .012, .020, .0060], M.wood, [.46, .34, .21], R);
}
function roofOn(K, w, d, h, r, col, lod) {
  const ov = .010, ang = Math.atan2(r + .004, d / 2), L = (d / 2 + ov) / Math.cos(ang), z = K.r;
  for (const s of [-1, 1]) {
    const R = mul(Rz(s < 0 ? 0 : Math.PI), Rx(ang)), up = app(R, [0, 1, 0]), nn = app(R, [0, 0, 1]), ax = app(R, [1, 0, 0]), base = [0, s * (d / 2 + ov), h - ov * Math.tan(ang) + .001];
    const P = (a, b, c) => [0, 1, 2].map(i => base[i] + ax[i] * a + up[i] * b + nn[i] * c);
    K.board(P(0, L / 2, .0006), [w + 2 * ov - .003, L, .0016], M.wood, [.42, .31, .20], R);
    const n = Math.max(5, Math.round(L / (lod ? .016 : .0105))), st = L / n;
    for (let k = 0; k < n; k++) for (let x = -(w / 2 + ov); x < w / 2 + ov - .002;) {
      let q = z.u(.007, .0145) * (lod ? 1.7 : 1); q = Math.min(q, w / 2 + ov - x + .001); const RR = mul(mul(R, Rx(-.10)), Rz(z.n(0, .03))), t = z.u(.72, 1.22);
      K.board(P(x + q / 2, (k + .55) * st + z.n(0, .0006), .0024 + z.u(.0002, .0008)), [q - .0004, st * 1.45, .0013], M.shingle, col.map(c => c * t), RR, 16 | 8); x += q;
    }
  }
  for (const s of [-1, 1]) K.board([0, s * .0045, h + r + .0065], [w + 2 * ov, .011, .0016], M.shingle, col.map(c => c * .85), Rx(-s * ang * .95));
}
function chimneyAt(K, x, y, z0, z1) {
  const a = .017, b = .015, n = Math.floor((z1 - z0) / .0056), r = K.r; K.board([x, y, (z0 + z1) / 2], [a - .0012, b - .0012, z1 - z0], M.mortar, [.42, .38, .33]);
  for (let k = 0; k < n; k++) { const z = z0 + (k + .5) * (z1 - z0) / n; for (const [sx, sy, l] of k % 2 ? [[-1, -1, .6], [1, -1, .4], [-1, 1, .4], [1, 1, .6]] : [[-1, -1, .4], [1, -1, .6], [-1, 1, .6], [1, 1, .4]]) { const t = r.u(.7, 1.25); K.board([x + sx * (a / 2 - a * l / 2), y + sy * b / 4, z], [a * l - .0008, b * .5 - .0004, (z1 - z0) / n - .0008], M.brick, [.42 * t, .17 * t, .10 * t]); } }
  K.board([x, y, z1 + .0012], [a + .004, b + .004, .0026], M.mortar, [.45, .42, .38]); K.board([x, y, z1 + .003], [a * .5, b * .5, .0012], M.rubber, [.01, .01, .01]);
}
const PAL = [[[.70, .62, .43], WHITE, [.16, .23, .20], [.30, .13, .09]], [[.22, .37, .45], WHITE, [.45, .16, .09], [.17, .16, .16]], [[.30, .18, .10], [.45, .30, .16], [.20, .28, .17], [.20, .17, .12]], [[.78, .46, .10], WHITE, [.25, .12, .07], [.24, .11, .07]], [[.60, .31, .25], WHITE, [.18, .24, .30], [.21, .19, .18]],
  [[.38, .52, .40], WHITE, [.40, .17, .10], [.26, .15, .10]], [[.68, .65, .57], [.30, .10, .08], [.30, .10, .08], [.20, .20, .20]], [[.33, .21, .12], [.42, .29, .17], [.35, .14, .09], [.22, .21, .17]], [[.16, .27, .45], WHITE, [.55, .45, .25], [.31, .20, .12]], [[.50, .46, .24], WHITE, [.25, .12, .08], [.26, .13, .09]], [[.63, .37, .26], WHITE, [.15, .26, .24], [.18, .17, .17]]];
const CUR = [[.62, .20, .16], [.72, .66, .52], [.25, .36, .42], [.66, .52, .25], [.70, .70, .66]];
function house(K, o, lod) {
  const r = K.r, { w, d, h, roof: rf, style: st, pal: k } = o, [W, T, D, RC] = PAL[k % PAL.length], cu = CUR[k % 5], PI = Math.PI, walls = [[0, w, d / 2, 0], [PI, w, d / 2, 0], [PI / 2, d, w / 2, 1], [-PI / 2, d, w / 2, 1]];
  const at = (R, x, y, z) => app(R, [x, y, z]);
  K.board([0, 0, h / 2 + .001], [w - .004, d - .004, h - .002], M.wood, [.40, .30, .19]);
  if (st === 'shop') {
    K.board([0, 0, h + rf / 2 - .004], [w + .008, d + .008, rf - .002], M.wood, [.36, .27, .18]);
    for (const [f, L, dd] of walls) { const R = Rz(f), n = Math.floor(L / .0115); for (let i = 0; i < n; i++) K.board(at(R, -L / 2 + (i + .5) * L / n, -dd + .0004, h / 2 + .001), [L / n - .0005, .0024, h + r.n(0, .0008)], M.paint, W, R, 8); K.board(at(R, 0, -dd - .0052, h + rf / 2 - .003), [L + .014, .0030, rf + .004], M.paint, T, R); }
    K.board([0, 0, h + rf - .002], [w, d, .002], M.stucco, [.20, .20, .20]); windowAt(K, 0, -.030, .046, .085, .044, d / 2 + .0012, T); doorAt(K, 0, .055, .026, .062, d / 2 + .0012, D, T);
    for (let i = 0; i < 12; i++) K.board([-.078 + i * .0088, -d / 2 - .0145, .079], [.0086, .032, .0007], M.cloth, i % 2 ? [.70, .66, .56] : [.50, .09, .06], Rx(.55));
    for (const f of [PI / 2, -PI / 2]) windowAt(K, f, 0, .055, .030, .030, w / 2 + .0012, T, true, cu); for (const s of [-1, 1]) windowAt(K, PI, s * .04, .055, .032, .030, d / 2 + .0012, T, true, cu);
    K.board([.04, .02, h + rf + .004], [.030, .022, .014], M.metal, [.40, .40, .38]); K.board([0, -d / 2 - .0085, h + rf * .5 - .003], [.10, .0022, .013], M.paint, [.72, .62, .38]); return;
  }
  let off = .0014;
  // gable core
  for (const s of [-1, 1]) K.poly([[s * (w / 2 - .003), -d / 2 + .002, h - .001], [s * (w / 2 - .003), d / 2 - .002, h - .001], [s * (w / 2 - .003), 0, h + rf - .002]], [s > 0 ? [0, 1, 2] : [0, 2, 1]], M.wood, [.40, .30, .19]);
  if (st === 'log') {
    off = .0042; const n = Math.max(6, Math.round(h / .0125)), q = h / n, sg = lod ? 6 : 9; const lg = (a, b) => { const t = r.u(.75, 1.3), c = W.map(v => v * t), P = []; for (let i = 0; i < 4; i++) P.push([0, 1, 2].map(e => mix(a[e], b[e], i / 3) + (e === 2 ? r.n(0, .0003) : 0))); K.tube(P, P.map(() => q * .53 * (1 + r.n(0, .05))), r() < .25 ? M.bark : M.wood, c, sg, true, M.wood, [.55, .40, .24]); };
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const z = (i + .5) * q, L = w + .022 + r.n(0, .003), l = d + .022 + r.n(0, .003); lg([-L / 2, s * (d / 2 - .003), z], [L / 2, s * (d / 2 - .003), z]); if (z + q / 2 <= h) lg([s * (w / 2 - .003), -l / 2, z + q / 2], [s * (w / 2 - .003), l / 2, z + q / 2]); }
    for (let i = 0; i < Math.max(3, Math.floor(rf / q)); i++) { const z = h + (i + .5) * q, L = d * (1 - (z + q * .3 - h) / rf); if (L > .012) for (const s of [-1, 1]) lg([s * (w / 2 - .003), -L / 2, z], [s * (w / 2 - .003), L / 2, z]); }
  } else for (const [f, L, dd, ga] of walls) {
    const R = Rz(f);
    if (st === 'plank') { const n = Math.round(h / .0105), q = h / n; for (let i = 0; ; i++) { const z = (i + .5) * q, LL = z < h ? L : L * (1 - (z + q * .1 - h) / rf); if (z > h && (!ga || LL < .010)) break; let c = -LL / 2; const t = r.u(.3, .7), parts = r() < .55 || LL < .06 ? [LL] : [LL * t, LL * (1 - t)]; for (const a of parts) { K.board(at(R, c + a / 2, -dd - .0002, z), [a - .0004, .0022, q * 1.12], M.paint, W, mul(mul(R, Rx(-.09)), Ry(r.n(0, .004))), 8 | 32); c += a; } } }
    else { K.board(at(R, 0, -dd - .0002, h / 2), [L + .001, .0022, h], M.stucco, W, R, 8); if (ga) { const y = -dd - .0013; const V = [[-L / 2, y, h], [L / 2, y, h], [0, y, h + rf]].map(v => app(R, v)); K.poly(V, [[0, 1, 2]], M.stucco, W); K.board(at(R, 0, -dd - .0018, h), [L, .0022, .0050], M.paint, T, R); } K.board(at(R, 0, -dd - .0016, .0065), [L + .004, .0026, .013], M.stucco, [.33, .31, .28], R); }
  }
  if (st !== 'log') for (const sx of [-1, 1]) for (const sy of [-1, 1]) K.board([sx * (w / 2 + .0008), sy * (d / 2 + .0008), h / 2], [.0062, .0062, h], M.paint, T);
  roofOn(K, w, d, h, rf, RC, lod); const ang = Math.atan2(rf + .004, d / 2), L = (d / 2 + .011) / Math.cos(ang);
  for (const sx of [-1, 1]) for (const s of [-1, 1]) K.board([sx * (w / 2 + .0098), s * (d / 2 + .011) / 2, h + rf / 2 - .0040], [.0024, L, .0075], M.paint, T, Rx(-s * ang));
  const f2 = d / 2 + off, e2 = w / 2 + off, sd = k % 2 ? -1 : 1, big = h > .09; doorAt(K, 0, sd * w * .10, .023, big ? .052 : .044, f2, D, T); const zz = h * .56;
  for (const s of [-1, 1]) { const x = s * w * .33; if (Math.abs(x - sd * w * .10) > .024) windowAt(K, 0, x, zz, .024, big ? .029 : .022, f2, T, true, cu); windowAt(K, PI, s * w * .24, zz, .025, big ? .029 : .022, f2, T, true, cu); }
  for (const f of [PI / 2, -PI / 2]) { if (d > .10) for (const s of [-1, 1]) windowAt(K, f, s * d * .24, zz, .022, big ? .027 : .022, e2, T, true, cu); else windowAt(K, f, 0, zz, .022, .024, e2, T, true, cu); if (rf > .055) windowAt(K, f, 0, h + rf * .30, .016, .017, e2, T, false); }
  if (w > .13) chimneyAt(K, w * .24 * ((k >> 1) % 2 ? -1 : 1), d * .16, h + rf * .35, h + rf + .020);
}
// ---- cars: a lofted body, cross sections along x
const CARS = { sedan: { L: .066, W: .028, z0: .0045, z1: .0140, cab: [-.0225, .0100, .0125, .0218], rk: [.38, .30] }, pickup: { L: .070, W: .029, z0: .0055, z1: .0155, cab: [-.006, .0175, .014, .0250], rk: [.12, .34] }, van: { L: .068, W: .029, z0: .0050, z1: .0155, cab: [-.0310, .0210, .014, .0292], rk: [.04, .26] }, beetle: { L: .058, W: .027, z0: .0045, z1: .0130, cab: [-.0215, .0120, .0110, .0225], rk: [.62, .44] } };
const COL = { red: [.50, .025, .02], cream: [.66, .56, .36], blue: [.03, .10, .34], yellow: [.72, .44, .03], green: [.05, .22, .08], orange: [.70, .17, .02], sky: [.16, .40, .52], white: [.66, .66, .62] };
function car(K, o) {
  const q = CARS[o.shape], { L, W, z0, z1, rk } = q, [x0, x1, c0, c1] = q.cab, col = COL[o.color], bt = o.shape === 'beetle', van = o.shape === 'van', pk = o.shape === 'pickup', B = K.b, ax = L * .31, wr = .0062;
  const xb = z => x1 - clamp((z - c0) / (c1 - c0), 0, 1) * (c1 - c0) * rk[1] * 2.2 * (van ? .55 : .8), xa = z => x0 + clamp((z - c0) / (c1 - c0), 0, 1) * (c1 - c0) * rk[0];
  const loft = (S, top) => { // S: rings of [x,y,z,win]; smooth normals by cross product of neighbours
    const n = S[0].length, id = S.map((R, i) => R.map((p, j) => { const a = S[Math.min(i + 1, S.length - 1)][j], b = S[Math.max(i - 1, 0)][j], c = R[(j + 1) % n], d = R[(j + n - 1) % n]; return B.vert(p, norm(cross(sub(c, d), sub(a, b))), M.car, col, 0, [p[0] + .1, p[1], p[2]], p[3] ?? -1); }));
    for (let i = 0; i + 1 < S.length; i++) for (let j = 0; j < n; j++) { const a = id[i][j], b = id[i][(j + 1) % n], c = id[i + 1][(j + 1) % n], d = id[i + 1][j]; B.tri(a, c, b); B.tri(a, d, c); }
    for (const [i, s] of [[0, 1], [S.length - 1, -1]]) { const R = S[i], z = B.vert([R[0][0], 0, R.reduce((a, p) => a + p[2], 0) / n], [-s, 0, 0], M.car, col, 0, [0, 0, 0], -1), e = R.map(p => B.vert(p, [-s, 0, 0], M.car, col, 0, [p[0], p[1], p[2]], -1)); for (let j = 0; j < n; j++) s > 0 ? B.tri(z, e[j], e[(j + 1) % n]) : B.tri(z, e[(j + 1) % n], e[j]); }
  };
  const S = [], N = 22; for (let i = 0; i <= N; i++) { const t = i / N * 2 - 1, x = Math.sign(t) * Math.pow(Math.abs(t), .8) * L / 2, e = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), bt ? 6 : 14)), .5), wy = W / 2 * (1 - .05 * smooth(.25 * L, .5 * L, Math.abs(x))) * (.80 + .20 * e), zt = z1 - (.0022 * smooth(.1 * L, .5 * L, x) + .0010 * smooth(-.2 * L, -.5 * L, x)) * (bt ? 1.8 : 1), top = mix((z0 + z1) / 2, zt, .55 + .45 * e), bot = mix((z0 + z1) / 2, z0, .5 + .5 * e), R = [], r = .0030;
    for (let j = 0; j < 20; j++) { const a = (j + .5) / 20 * 6.28318, c = Math.cos(a), s = Math.sin(a), sq = v => Math.sign(v) * Math.pow(Math.abs(v), .38); let y = wy * sq(c), z = (top + bot) / 2 + (top - bot) / 2 * sq(s); if (pk && x < -.007 && x > -L / 2 + .003 && Math.abs(y) < wy - .003 && z > z0 + .004) z = z0 + .006; R.push([x, y, z]); } S.push(R); }
  loft(S);
  const C = [], m = 9; for (let i = 0; i <= m; i++) { const t = i / m, z = mix(c0 - .002, c1, t), a = xa(z), b = xb(z), wy = W / 2 - .0012 - t * .0032, k = i === m ? .85 : 1, R = [], w = i > 1 && i < m - 1 ? 1 : -1; for (let j = 0; j < 28; j++) { const an = (j + .5) / 28 * 6.28318, sq = v => Math.sign(v) * Math.pow(Math.abs(v), .30), x = (a + b) / 2 + (b - a) / 2 * k * sq(Math.cos(an)), y = wy * k * sq(Math.sin(an)), mid = Math.abs(x - (a + b) / 2) < .0012, cor = Math.abs(Math.abs(Math.cos(an)) - .7071) < .13; R.push([x, y, z, w > 0 && !mid && !cor ? 1 : -1]); } C.push(R); }
  // cabin lofted upwards
  { const n = 28, id = C.map((R, i) => R.map((p, j) => { const up = C[Math.min(i + 1, m)][j], dn = C[Math.max(i - 1, 0)][j], c = R[(j + 1) % n], d = R[(j + n - 1) % n]; let nn = norm(cross(sub(c, d), sub(up, dn))); if (i === m) nn = norm([nn[0], nn[1], nn[2] + 1.2]); return B.vert(p, nn, M.car, col, 0, [p[0] + .1, p[1], p[2]], p[3]); }));
    for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) { const a = id[i][j], b = id[i][(j + 1) % n], c = id[i + 1][(j + 1) % n], d = id[i + 1][j]; B.tri(a, b, c); B.tri(a, c, d); }
    const R = C[m], z = B.vert([(xa(c1) + xb(c1)) / 2, 0, c1 + .0006], [0, 0, 1], M.car, col, 0, [0, 0, 0], -1); for (let j = 0; j < n; j++) B.tri(id[m][j], id[m][(j + 1) % n], z); }
  K.board([0, 0, z0 + .0004], [L * .94, W * .84, .0022], M.rubber, [.05, .05, .05]);
  for (const s of [-1, 1]) for (const t of [-1, 1]) { const y0 = t * (W / 2 - .0018), P = []; for (let i = 0; i < 4; i++) P.push([s * ax, y0 + (i / 3 * 2 - 1) * .0023, wr]); K.tube(P, [wr * .92, wr, wr, wr * .92], M.rubber, [.022, .022, .022], 18); K.tube([[s * ax, y0 + t * .0019, wr], [s * ax, y0 + t * .0027, wr]], [.0036, .0032], M.metal, [.62, .62, .62], 12); }
  for (const s of [-1, 1]) { K.board([s * (L / 2 - .0002), 0, .0072], [.0020, W * .93, .0024], M.metal, [.62, .62, .60]); for (const t of [-1, 1]) K.tube([[s * (L / 2 - .0030), t * W * .34, .0106], [s * (L / 2 + .0002), t * W * .34, .0106]], [.0020, .0017], s > 0 ? M.bulb : M.paint, s > 0 ? [.8, .8, .75] : [.45, .03, .02], 10); }
}
function picket(K, o) {
  const { w, h } = o, n = Math.floor(w / .0135), r = K.r, c = [.70, .68, .61];
  for (let q = 0; q < n; q++) { const x = -w / 2 + (q + .5) * w / n + r.n(0, .0004), H = h + r.n(0, .0012), bw = .0088, R = Ry(r.n(0, .018)); K.board([x, 0, H / 2 - .006], [bw, .0030, H], M.paint, c, R, 32); const z = H - .006 - .0001; K.poly([[-bw / 2, -.0015, 0], [bw / 2, -.0015, 0], [0, -.0015, bw * .5], [-bw / 2, .0015, 0], [bw / 2, .0015, 0], [0, .0015, bw * .5]].map(v => { const a = app(R, [v[0], v[1], v[2] + H / 2]); return [a[0] + x, a[1], a[2] + H / 2 - .006]; }), [[0, 1, 2], [5, 4, 3], [1, 4, 5, 2], [2, 5, 3, 0]], M.paint, c); }
  for (const z of [.36, .78]) K.board([0, .0026, z * h], [w - .001, .0026, .0052], M.paint, c, Ry(r.n(0, .006))); for (const s of [-1, 1]) K.board([s * (w / 2 - .002), .0030, h * .40], [.0042, .0042, h * .92], M.paint, c);
}
function card(B, p, d, w, L, W, m, col) { // small rhombus
  const n = norm(cross(d, w)), v = [p, [0, 1, 2].map(i => p[i] + d[i] * L * .5 + w[i] * W), [0, 1, 2].map(i => p[i] + d[i] * L), [0, 1, 2].map(i => p[i] + d[i] * L * .5 - w[i] * W)].map(q => B.vert(q, n, m, col, 0, q)); B.tri(v[0], v[1], v[2]); B.tri(v[0], v[2], v[3]);
}
function tree(K, o, lod) {
  const r = K.r, h = o.h, B = K.b;
  if (o.style === 'brush') {
    const cr = h * .21, t0 = r.u(.8, 1.25), g = [.045, .105, .035].map(v => v * t0); K.tube([[0, 0, -.012], [0, 0, h * .5], [0, 0, h * .97]], [.0036, .0014, .0006], M.bark, [.24, .16, .10], 7);
    const n = lod ? 1500 : 4200; for (let i = 0; i < n; i++) { const t = 1 - Math.sqrt(1 - r() * .985), z = h * (.15 + .84 * t), th = r.u(0, 6.283), L = cr * Math.pow(1 - t, .85) * r.u(.72, 1.06) + .003, el = r.n(.05, .16), d = [Math.cos(th) * Math.cos(el), Math.sin(th) * Math.cos(el), Math.sin(el)], w = norm(cross(d, [r.n(0, 1), r.n(0, 1), r.n(0, 1)])), k = r.u(.6, 1.5) * (1 + .5 * t), W = lod ? .0011 : .0006; card(B, [d[0] * L * .15, d[1] * L * .15, z], d, w, L * .85, W, M.bristle, g.map(v => v * k)); }
    return;
  }
  const tips = [], grow = (p, d, L, rad, lv) => {
    const P = [p]; for (let i = 0; i < 4; i++) { d = norm([d[0] + r.n(0, .15 + .05 * lv), d[1] + r.n(0, .15 + .05 * lv), d[2] + r.n(0, .15) + .05 * lv]); p = [0, 1, 2].map(k => p[k] + d[k] * L / 4); P.push(p); if (lv >= 2 || (lv === 1 && i > 1)) tips.push(p); }
    if (lv < (lod ? 2 : 3)) for (let i = 1 + (lv === 0); i <= 4; i++) for (let k = 0; k < (lv ? 2 : i > 2 ? 3 : 1); k++) { const a = r() * 6.28, e = norm([d[0] * .45 + Math.cos(a), d[1] * .45 + Math.sin(a), d[2] * .45 + r.u(.1, .9)]); grow(P[i], e, L * r.u(.42, .60), rad * .52 * (1 - .4 * i / 4), lv + 1); }
    K.tube(P, P.map((_, i) => rad * (1 - .11 * i)), M.bark, [.23, .17, .12], rad > .001 ? 6 : 3, false);
  };
  grow([0, 0, -.012], [0, 0, 1], h * .66, .0036, 0); const g = [[.095, .150, .030], [.13, .165, .035], [.060, .120, .035], [.17, .15, .04]][o.seed % 4];
  for (let i = 0, n = lod ? 1100 : 3600; i < n; i++) { const c = tips[r.i(tips.length)].map(v => v + r.n(0, .0052)); if (c[2] < h * .26) continue; const d = norm([r.n(0, 1), r.n(0, 1), r.n(-.3, 1)]), w = norm(cross(d, [r.n(0, 1), r.n(0, 1), r.n(1, 1)])), k = r.u(.55, 1.55), s = r.u(.0022, .0044) * (lod ? 1.7 : 1); card(B, c, d, w, s, s * .36, M.leaf, g.map(v => v * k * (1 + r.n(0, .10)))); }
}
function lamp(K, o) {
  const h = o.h, P = [[0, 0, -.012], [0, 0, h * .5], [0, 0, h - .014]]; for (let i = 1; i < 7; i++) { const t = i / 6 * Math.PI * .52; P.push([0, .014 * (1 - Math.cos(t)), h - .014 + .012 * Math.sin(t)]); } P.push([0, .034, h - .0025]); const c = [.035, .045, .04];
  K.tube(P, .0013, M.metal, c, 7); K.tube([[0, 0, 0], [0, 0, .004], [0, 0, .010]], [.0050, .0046, .0020], M.metal, c, 10); K.tube([[0, .036, h - .0015], [0, .036, h - .005], [0, .036, h - .009]], [.0018, .0040, .0068], M.metal, c, 12, false); K.tube([-1, -.6, 0, .6, 1].map(b => [0, .036, h - .0095 + b * .0034]), [-1, -.6, 0, .6, 1].map(b => .0034 * Math.sqrt(Math.max(.03, 1 - b * b))), M.bulb, [.85, .80, .65], 9);
}
function bench(K) { const c = [.24, .33, .20]; for (const y of [-.006, 0, .006]) K.board([0, y, .0165], [.050, .0046, .0022], M.paint, c); for (const x of [-.019, .019]) K.board([x, 0, .0075], [.0030, .016, .0150], M.wood, [.30, .22, .14]); }
function barrel(K) { const z = [0, .25, .5, .75, 1], R = t => .0098 + .0014 * (1 - (2 * t - 1) ** 2); K.tube(z.map(t => [0, 0, t * .028]), z.map(R), M.wood, [.36, .23, .12], 14); for (const t of [.16, .37, .63, .84]) K.tube([[0, 0, t * .028 - .0007], [0, 0, t * .028 + .0007]], R(t) + .0003, M.metal, [.28, .24, .20], 14); }
function log(K) { const P = [], q = []; for (let i = 0; i < 6; i++) { P.push([(i / 5 - .5) * .09, K.r.n(0, .0004), .006]); q.push(.0058 * (1 + K.r.n(0, .05))); } K.tube(P, q, M.bark, [.25, .18, .12], 10, true, M.wood, [.55, .40, .24]); }
function crate(K) { const c = [.50, .37, .22], a = .030, b = .024, h = .024; K.board([0, 0, h / 2], [a - .003, b - .003, h - .003], M.wood, [.10, .07, .05]); for (let i = 0; i < 4; i++) { const z = .003 + i * .006; for (const s of [-1, 1]) { K.board([0, s * (b / 2 - .0007), z], [a, .0014, .0052], M.wood, c); K.board([s * (a / 2 - .0007), 0, z], [.0014, b - .002, .0052], M.wood, c); } K.board([0, -b / 2 + .003 + i * .006, h - .0005], [a, .0052, .0013], M.wood, c); } }
function brick(K, k) { // rounded, slightly crooked clay block with old mortar on it. Origin in the centre
  const B = K.b, s = [.013, .026, .0085], n = [3, 6, 2], o = k * 7.3, col = [.40, .165, .095];
  for (let a = 0; a < 3; a++) { const b = (a + 1) % 3, d = (a + 2) % 3; for (const e of [-1, 1]) { const id = []; for (let u = 0; u <= n[b]; u++) for (let v = 0; v <= n[d]; v++) { const L = [0, 0, 0]; L[a] = e; L[b] = u / n[b] * 2 - 1; L[d] = v / n[d] * 2 - 1; const N = [0, 0, 0]; N[a] = e; let p = L.map((x, i) => x * s[i]), ed = 0; for (const c of [b, d]) if (Math.abs(L[c]) > .99) { p[a] -= e * .0011; p[c] -= Math.sign(L[c]) * .0007; N[c] += Math.sign(L[c]) * .75; ed = 1; } p = p.map((x, i) => x + .0007 * noise(p[0] * 150 + o + i * 9, p[1] * 150, p[2] * 150)); id.push(B.vert(p, norm(N), M.brick, col, ed, [p[0] + k * .13 - .4, p[1], p[2]])); } const w = n[d] + 1; for (let u = 0; u < n[b]; u++) for (let v = 0; v < n[d]; v++) { const q = id[u * w + v], x = id[(u + 1) * w + v], y = id[(u + 1) * w + v + 1], z = id[u * w + v + 1]; if (e > 0) { B.tri(q, x, y); B.tri(q, y, z); } else { B.tri(q, y, x); B.tri(q, z, y); } } } }
  K.board([-.0005, 0, -.0095], [.0215, .051, .0022], M.mortar, [.36, .30, .23], Rz(K.r.n(0, .01))); K.board([-.0005, .0268, 0], [.0212, .0022, .017], M.mortar, [.36, .30, .23]);
}
export function stone(K, k) { const B = K.b, r = K.r, V = [], n = 6, m = 4; for (let i = 0; i <= m; i++) for (let j = 0; j < n; j++) { const a = i / m * Math.PI, b = (j + (i % 2) * .5) / n * 6.283, p = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)], q = 1 + .35 * noise(p[0] * 1.3 + k * 5, p[1] * 1.3, p[2] * 1.3); V.push([p[0] * q * .5, p[1] * q * .42, p[2] * q * .34]); } const id = V.map(p => B.vert(p, norm([p[0], p[1] * 1.3, p[2] * 1.9]), M.stone, [.5, .5, .5], 0, p)); for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + (j + 1) % n, c = a + n, d = b + n; if (i % 2) { B.tri(id[a], id[c], id[d]); B.tri(id[a], id[d], id[b]); } else { B.tri(id[a], id[c], id[b]); B.tri(id[b], id[c], id[d]); } } }
export function tuft(K, k, blades = 9) { const B = K.b, r = K.r; for (let b = 0; b < blades; b++) { const a = r() * 6.28, R = Math.abs(r.n(0, .009)), p = [R * Math.cos(a), R * Math.sin(a)], h = r.u(.022, .075), le = r.u(.15, .95) * h, a2 = a + r.n(0, .7), w = r.u(.0010, .0021), cx = Math.cos(a2), cy = Math.sin(a2), q = r.u(1.6, 2.6), tone = r(), id = []; for (let i = 0; i <= 3; i++) { const u = i / 3, z = h * u * (1 - .22 * u * le / h), e = le * Math.pow(u, q), W = w * (1 - u * u * .92), nn = norm([-cx * .55, -cy * .55, 1]); if (i < 3) for (const s of [-1, 1]) id.push(B.vert([p[0] + cx * e - cy * W * s, p[1] + cy * e + cx * W * s, z], norm([nn[0] - cy * s * .5, nn[1] + cx * s * .5, nn[2]]), M.grass, [tone, u, 0], 0, [0, 0, 0])); else id.push(B.vert([p[0] + cx * e, p[1] + cy * e, z], nn, M.grass, [tone, u, 0], 0, [0, 0, 0])); } for (let i = 0; i < 2; i++) { const o = i * 2; B.tri(id[o], id[o + 1], id[o + 3]); B.tri(id[o], id[o + 3], id[o + 2]); } B.tri(id[4], id[5], id[6]); } }
const F = { house, car, fence: picket, tree, lamp, bench, barrel, log, crate };
export function build(bag, o, lod) { bag.begin(); const K = new Maker(bag, o.seed * 13 + 5); F[o.kind](K, o, lod); return bag.end(); }
export function buildBrick(bag, k) { bag.begin(); brick(new Maker(bag, k + 900), k); return bag.end(); }
export function buildStone(bag, k) { bag.begin(); stone(new Maker(bag, k + 700), k); return bag.end(); }
export function buildTuft(bag, k, n) { bag.begin(); tuft(new Maker(bag, k + 500), k, n); return bag.end(); }

/** fence, shed, bushes: the yard around the town. Baked in world coordinates */
export function yard(bag, lod, ground) {
  const K = new Maker(bag, 77), r = K.r, X0 = -4.2, X1 = 5.2, Y0 = -4.6, Y1 = 3.4; bag.begin();
  const run = (ax, ay, bx, by) => { const L = Math.hypot(bx - ax, by - ay), n = Math.round(L / .118), R = Rz(Math.atan2(by - ay, bx - ax)); for (let i = 0; i < n; i++) { if (r() < .015) continue; const t = (i + .5) / n, h = 1.62 + r.n(0, .02), k = r.u(.65, 1.25), x = mix(ax, bx, t), y = mix(ay, by, t); K.board([x, y, ground(x, y) + h / 2 - .02], [L / n - r.u(.006, .02), .018, h], M.plank, [.20 * k, .165 * k, .13 * k], mul(R, Ry(r.n(0, .006))), 16); } for (const z of [.5, 1.35]) K.board([(ax + bx) / 2, (ay + by) / 2, LAWNZ + z], [L, .07, .08], M.plank, [.16, .13, .10], R); };
  const LAWNZ = .30; run(X0, Y1, X1, Y1); run(X1, Y0, X0, Y0); run(X0, Y0, X0, Y1); run(X1, Y1, X1, Y0);
  const s = [-2.6, 2.7]; for (let i = 0; i < 16; i++) K.board([s[0] - 1.0 + i * .125, s[1], 1.35], [.121, .02, 2.1], M.plank, [.30 * r.u(.8, 1.15), .075, .05]); for (let i = 0; i < 10; i++) K.board([s[0] + .93, s[1] + .06 + i * .125, 1.35], [.02, .121, 2.1], M.plank, [.30 * r.u(.8, 1.15), .075, .05]);
  K.board([s[0] - .1, s[1] + .5, 2.48], [2.4, 1.6, .06], M.rubber, [.06, .06, .065], Rx(.10)); for (const x of [-1.02, .92]) K.board([s[0] + x, s[1] - .015, 1.35], [.07, .03, 2.1], M.plank, [.62, .60, .54]); K.board([s[0] + .35, s[1] - .014, 1.55], [.50, .012, .56], M.glass, [.05, .06, .07]); for (const x of [-.26, 0, .26]) K.board([s[0] + .35 + x, s[1] - .024, 1.55], [.045, .02, .62], M.plank, [.66, .64, .58]); for (const z of [-.30, .30]) K.board([s[0] + .35, s[1] - .024, 1.55 + z], [.60, .02, .045], M.plank, [.66, .64, .58]);
  const bush = (x, y, z, R, H, n, g) => { for (let i = 0; i < n; i++) { const a = r() * 6.283, c = r.u(-1, 1), q = Math.sqrt(1 - c * c), lump = 1 + .30 * noise(q * Math.cos(a) * 2.2 + x * 3, q * Math.sin(a) * 2.2, c * 2.2 + y), k = Math.pow(r(), .22) * lump, N = [q * Math.cos(a), q * Math.sin(a), c], p = [x + N[0] * R * k, y + N[1] * R * k, z + H * (.5 + .5 * c * k)]; if (p[2] < .28) continue; const d = norm([N[0] + r.n(0, .7), N[1] + r.n(0, .7), N[2] * .6 + r.n(0, .7)]), w = norm(cross(d, [r.n(0, 1), r.n(0, 1), r.n(1.2, 1)])), t = r.u(.5, 1.5) * (.35 + .65 * clamp(k, 0, 1.1)), L = r.u(.05, .10) * (lod ? 1.35 : 1); card(bag, p, d, w, L, L * .34, M.leaf, g.map(v => v * t)); } };
  const D = lod ? .42 : 1, g1 = [.055, .115, .030], g2 = [.075, .125, .028], g3 = [.040, .085, .030];
  for (const [x, y, R, H, n, g] of [[-1.35, 2.95, .55, 1.15, 5200, g1], [-.2, 3.0, .75, 1.35, 7000, g3], [1.1, 3.05, .60, 1.05, 5200, g2], [2.6, 3.0, .85, 1.5, 7000, g1], [4.4, 2.7, .7, 1.3, 5000, g3], [-3.7, .8, .7, 1.4, 6000, g1], [-3.8, -1.2, .8, 1.2, 6000, g2], [-3.6, -3.4, .9, 1.6, 6000, g3], [-.6, -4.1, .8, 1.2, 5000, g1], [2.2, -4.2, .9, 1.3, 5000, g2], [4.7, -.6, .8, 1.5, 5000, g3], [4.6, -3.4, .8, 1.3, 4500, g1]]) bush(x, y, .25, R, H, Math.round(n * D), g);
  for (const [x, y, z, R, H, n] of [[-3.0, 5.2, 1.2, 1.7, 3.2, 5000], [1.6, 5.6, 1.4, 2.1, 3.6, 6000], [5.6, 4.6, 1.2, 1.7, 3.0, 4000], [-6.0, .2, 1.3, 2.0, 3.4, 5000], [-5.4, -4.4, 1.2, 1.8, 3.0, 4000], [1.0, -6.6, 1.0, 1.8, 2.0, 4000]]) for (let k = 0; k < 1; k++) { const g = g3; for (let i = 0; i < n * D; i++) { const a = r() * 6.283, c = r.u(-1, 1), q = Math.sqrt(1 - c * c), k = (1 + .35 * noise(q * Math.cos(a) * 2 + x, q * Math.sin(a) * 2, c * 2 + y)) * Math.pow(r(), .2), N = [q * Math.cos(a), q * Math.sin(a), c], p = [x + N[0] * R * k, y + N[1] * R * k, z + H * (.5 + .5 * c * k)], d = norm([N[0] + r.n(0, .7), N[1] + r.n(0, .7), N[2] + r.n(0, .7)]), w = norm(cross(d, [r.n(0, 1), r.n(0, 1), r.n(1, 1)])), t = r.u(.5, 1.4), L = r.u(.13, .24) * (lod ? 1.4 : 1); card(bag, p, d, w, L, L * .36, M.leaf, g.map(v => v * t)); } }
  return bag.end();
}
