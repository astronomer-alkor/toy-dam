// Procedural textures, made once on the CPU: tileable 3D noise and tileable ripples.
import { rng } from './noise.js';
export function noise3D(gpu, N = 64) {
  const out = new Uint8Array(N * N * N * 4);
  for (let ch = 0; ch < 4; ch++) {
    const r = rng(100 + ch), acc = new Float32Array(N * N * N), oct = ch === 1 ? [16, 32] : ch === 3 ? [6, 13, 27] : [8, 16, 32];
    oct.forEach((L, o) => {
      const G = new Float32Array(L * L * L).map(() => r() - .5), w = Math.pow(.62, o), I = new Int32Array(N), J = new Int32Array(N), T = new Float32Array(N);
      for (let i = 0; i < N; i++) { const x = (i + .5) / N * L, a = Math.floor(x), t = x - a; I[i] = a % L; J[i] = (a + 1) % L; T[i] = t * t * (3 - 2 * t); }
      let p = 0; for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) { const a = (I[z] * L + I[y]) * L, b = (I[z] * L + J[y]) * L, c = (J[z] * L + I[y]) * L, d = (J[z] * L + J[y]) * L, tz = T[z], ty = T[y];
        for (let x = 0; x < N; x++) { const i = I[x], j = J[x], t = T[x], m = (u, v) => u + (v - u) * t, e = m(G[a + i], G[a + j]), f = m(G[b + i], G[b + j]), g = m(G[c + i], G[c + j]), h = m(G[d + i], G[d + j]), q = e + (f - e) * ty, s = g + (h - g) * ty; acc[p++] += w * (q + (s - q) * tz); } }
    });
    let s = 0; for (const v of acc) s += v * v; const k = .165 / Math.sqrt(s / acc.length); for (let i = 0; i < acc.length; i++) out[i * 4 + ch] = Math.max(0, Math.min(255, (.5 + acc[i] * k) * 255));
  }
  const n = Math.log2(N) + 1, t = gpu.device.createTexture({ size: [N, N, N], dimension: '3d', format: 'rgba8unorm', mipLevelCount: n, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let S = N, D = out; for (let l = 0; l < n; l++) { gpu.q.writeTexture({ texture: t, mipLevel: l }, D, { bytesPerRow: S * 4, rowsPerImage: S }, [S, S, S]); if (S === 1) break; const H = S >> 1, E = new Uint8Array(H * H * H * 4);
    for (let z = 0; z < H; z++) for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) for (let c = 0; c < 4; c++) { let a = 0; for (let k = 0; k < 8; k++) a += D[((((z * 2 + (k >> 2)) * S + y * 2 + ((k >> 1) & 1)) * S) + x * 2 + (k & 1)) * 4 + c]; E[((z * H + y) * H + x) * 4 + c] = a / 8; } D = E; S = H; }
  return t;
}
/** slope x, slope y, height of a patch of small waves (0..1 around .5), and blotches for the foam */
export function ripples(gpu, N = 256) {
  const r = rng(7), W = [], h = new Float32Array(N * N), sx = new Float32Array(N * N), sy = new Float32Array(N * N);
  for (let i = 0; i < 64; i++) { const a = r() * 6.283, k = 2.5 * Math.pow(9, r()), x = Math.round(k * Math.cos(a)), y = Math.round(k * Math.sin(a)); if (x || y) W.push([x, y, r() * 6.283, Math.pow(Math.hypot(x, y), -1.25)]); }
  for (const [kx, ky, p, a] of W) { const cx = new Float32Array(N), sX = new Float32Array(N); for (let i = 0; i < N; i++) { cx[i] = Math.cos(i / N * 6.28318 * kx + p); sX[i] = Math.sin(i / N * 6.28318 * kx + p); }
    for (let j = 0; j < N; j++) { const c = Math.cos(j / N * 6.28318 * ky), s = Math.sin(j / N * 6.28318 * ky); for (let i = 0; i < N; i++) { const q = j * N + i, C = cx[i] * c - sX[i] * s, S = sX[i] * c + cx[i] * s; h[q] += a * C; sx[q] -= a * kx * S; sy[q] -= a * ky * S; } } }
  const nrm = (v, k) => { let s = 0; for (const x of v) s += x * x; return k / Math.sqrt(s / v.length); }, blot = new Float32Array(N * N), kh = nrm(h, .17), ks = nrm(sx, .16); let D = new Float32Array(N * N * 4);
  [32, 64, 128].forEach((L, o) => { const G = new Float32Array(L * L).map(() => r() - .5), w = Math.pow(.62, o); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const u = (x + .5) / N * L, v = (y + .5) / N * L, a = Math.floor(u), b = Math.floor(v), s = (u - a) ** 2 * (3 - 2 * (u - a)), t = (v - b) ** 2 * (3 - 2 * (v - b)), g = (i, j) => G[(j % L) * L + i % L]; blot[y * N + x] += w * ((g(a, b) * (1 - s) + g(a + 1, b) * s) * (1 - t) + (g(a, b + 1) * (1 - s) + g(a + 1, b + 1) * s) * t); } });
  const kb = nrm(blot, .15); for (let i = 0; i < N * N; i++) blot[i] = .5 + blot[i] * kb;
  for (let i = 0; i < N * N; i++) { D[i * 4] = .5 + sx[i] * ks; D[i * 4 + 1] = .5 + sy[i] * ks; D[i * 4 + 2] = .5 + h[i] * kh; D[i * 4 + 3] = blot[i]; }
  const n = Math.log2(N) + 1, t = gpu.device.createTexture({ size: [N, N], format: 'rgba8unorm', mipLevelCount: n, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  let S = N; for (let l = 0; l < n; l++) { gpu.q.writeTexture({ texture: t, mipLevel: l }, new Uint8Array(D.map(v => Math.max(0, Math.min(255, v * 255 + .5)))), { bytesPerRow: S * 4 }, [S, S]); if (S === 1) break; const H = S >> 1, E = new Float32Array(H * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) for (let c = 0; c < 4; c++) E[(y * H + x) * 4 + c] = (D[(2 * y * S + 2 * x) * 4 + c] + D[(2 * y * S + 2 * x + 1) * 4 + c] + D[((2 * y + 1) * S + 2 * x) * 4 + c] + D[((2 * y + 1) * S + 2 * x + 1) * 4 + c]) / 4; D = E; S = H; }
  return t;
}
