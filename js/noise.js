// Small gradient noise, used for terrain and for scattering things. Same idea as in every textbook, own code.
const G = [1,1,0,-1,1,0,1,-1,0,-1,-1,0,1,0,1,-1,0,1,1,0,-1,-1,0,-1,0,1,1,0,-1,1,0,1,-1,0,-1,-1,1,1,1,-1,-1,1,1,-1,-1,-1,1,-1].map(v => v / 1.48);
function hash(i, j, k, s) {
  let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177) + Math.imul(s, 982451653)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177); n = Math.imul(n ^ (n >>> 16), 2246822519);
  return (n ^ (n >>> 15)) >>> 0;
}
const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
export function noise(x, y, z = 0, s = 0) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = x - i, g = y - j, h = z - k;
  const u = fade(f), v = fade(g), w = fade(h); let r = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2, q = (hash(i + a, j + b, k + d, s) & 15) * 3;
    r += (a ? u : 1 - u) * (b ? v : 1 - v) * (d ? w : 1 - w) * (G[q] * (f - a) + G[q + 1] * (g - b) + G[q + 2] * (h - d));
  }
  return r * 1.6;
}
export function fbm(x, y, z = 0, oct = 4, s = 0) {
  let a = 1, r = 0, t = 0;
  for (let o = 0; o < oct; o++) { r += a * noise(x, y, z, s + o * 17); t += a; a *= .5; x = x * 2.03 + 13.7; y = y * 2.03 + 13.7; z = z * 2.03 + 13.7; }
  return r / t;
}
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
export function rng(seed) {                       // mulberry32
  let a = seed >>> 0;
  const f = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  f.u = (lo, hi) => lo + (hi - lo) * f();
  f.n = (m, s) => m + s * Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(6.2831853 * f());
  f.i = n => Math.floor(f() * n);
  return f;
}
