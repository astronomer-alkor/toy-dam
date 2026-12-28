// The model town: ground, houses, cars, the brick wall. Metres; x runs downstream, y across, z up. The wall stands at x = 0.
import { fbm, noise, smooth, clamp, mix, rng } from './noise.js';

export const ORG = [-1.15, -0.90], SIZE = [4.0, 1.8];       // box in which water is computed
export const LEVEL = { min: .10, def: .225, max: .252 };
export const BRICK = { x: .026, y: .052, z: .017, mortar: .002 }, ROWS = 14, WALL_Y = .62;
export const PIT = [2.18, 2.72];                             // hole at the low end of town that catches the water
export const LAWN = .30;

const street = x => .03 + .035 * Math.sin(1.7 * x + .4);
const pads = [];

export function height(x, y, withPads = true) {
  const s = -.018 * clamp(x, 0, 2.2);
  let h = s + .010 * fbm(x * 3.1, y * 3.1, 0, 3, 1) + .0045 * fbm(x * 11, y * 11, 0, 2, 2) * smooth(-.05, .1, x);
  const e = .02 * fbm(x * 6, y * 6, 0, 2, 5), lump = 1 + .22 * fbm(x * 7, y * 7, 0, 3, 9), dm = smooth(.20, .03, Math.abs(x));
  const lawn = LAWN + .02 * fbm(x * 1.3, y * 1.3, 0, 3, 14);
  // far bank stays high, near bank drops to a low rim so that the camera looks over it
  const far = lawn * (1 - .42 * smooth(.3, 1.9, x) * smooth(1.3, .8, Math.abs(y)));
  const near = mix(lawn, .135 + .02 * fbm(x * 2, y * 2, 0, 2, 15), smooth(.10, .75, x) * smooth(1.9, 1.0, -y));
  const b1 = smooth(0, .17 - .06 * dm, y - .615 - .04 * smooth(.2, 1.6, x) - e + .135 * dm) * far;
  const b2 = smooth(0, .15 + .05 * smooth(.2, .8, x) - .04 * dm, -y - .605 - .10 * smooth(.2, .8, x) + e + .125 * dm) * near;
  const b3 = smooth(0, .24, -(x + .87) + e) * lawn, b4 = smooth(0, .20, x - PIT[1] + e) * mix(lawn, .15, smooth(1.4, .8, Math.abs(y)));
  const b = Math.max(b1, b2, b3, b4);
  h = Math.max(h, b * lump + h * (1 - .7 * smooth(0, .1, b)));
  // the pit
  const p = smooth(PIT[0] - .05 + e * 1.5, PIT[0] + .16 + e, x) * smooth(PIT[1] + .06, PIT[1] - .12, x) * smooth(.74, .54, Math.abs(y) + e);
  h -= .27 * p * (1 + .10 * fbm(x * 9, y * 9, 0, 3, 19));
  // packed road and a cross lane
  const on = (o, z) => { h = h * (1 - o) + (s + z + .0015 * fbm(x * 14, y * 14, 0, 2, 8)) * o; };
  on(smooth(.115, .085, Math.abs(y - street(x))) * smooth(.06, .16, x) * smooth(2.16, 2.06, x), -.004);
  on(smooth(.075, .05, Math.abs(x - 1.29 - .05 * y)) * smooth(-.70, -.60, y) * smooth(.56, .5, y), -.003);
  if (Math.abs(y) < .47) { const f = smooth(.055, .03, Math.abs(x)); h = h * (1 - f) - .002 * f; }        // flat footing for the wall
  if (withPads) for (const q of pads) {                                                                   // levelled earth under the houses
    const dx = x - q.x, dy = y - q.y; if (dx * dx + dy * dy > .04) continue;
    const u = Math.abs(q.c * dx + q.s * dy) - q.a, v = Math.abs(-q.s * dx + q.c * dy) - q.b, r = Math.hypot(Math.max(u, 0), Math.max(v, 0)), k = smooth(.040, .006, r);
    h = h * (1 - k) + q.z * k;
  }
  return h;
}
export const roadMask = (x, y) => Math.max(smooth(.112, .085, Math.abs(y - street(x))) * smooth(.06, .16, x) * smooth(2.16, 2.0, x), smooth(.075, .05, Math.abs(x - 1.29 - .05 * y)) * smooth(-.72, -.62, y) * smooth(.56, .5, y));

/** everything that stands in town: kind, pose, size, mass (kg) */
export function town() {
  const r = rng(11), O = [], add = (kind, x, y, yaw, k) => O.push({ kind, x, y, yaw: yaw * Math.PI / 180, seed: O.length + 1, ...k });
  const H = [
    [.47, .335, -4, .185, .135, .120, .070, 'plank', .34], [.77, .390, 3, .150, .150, .150, .075, 'gable', .42], [1.06, .325, -7, .165, .120, .090, .060, 'log', .50],
    [1.52, .345, 5, .200, .140, .125, .075, 'plank', .38], [1.86, .400, -3, .150, .130, .105, .065, 'gable', .30], [.60, -.300, 6, .160, .130, .110, .070, 'gable', .33],
    [.92, -.350, -5, .180, .130, .095, .018, 'shop', .36], [1.16, -.57, 14, .150, .120, .100, .065, 'log', .46], [1.60, -.375, -10, .120, .095, .070, .045, 'plank', .16],
    [.34, -.470, 10, .110, .090, .080, .050, 'plank', .15], [1.24, .545, 9, .130, .110, .095, .060, 'gable', .30]];
  H.forEach(([x, y, a, w, d, h, roof, style, mass], k) => add('house', x, y, y > 0 ? a : a + 180, { w, d, h, roof, style, mass, pal: k }));
  for (const [x, y, a, shape, color, mass] of [
    [.62, .075, 182, 'sedan', 'red', .046], [.88, -.040, 4, 'pickup', 'cream', .052], [1.13, .105, 176, 'van', 'blue', .050], [1.42, -.015, -8, 'sedan', 'yellow', .044],
    [1.33, -.170, 96, 'beetle', 'green', .030], [1.76, .120, 188, 'pickup', 'orange', .050], [.40, -.075, 12, 'beetle', 'sky', .040], [1.95, -.060, -5, 'van', 'white', .040]]) add('car', x, y, a, { shape, color, mass });
  const fence = pts => { for (let q = 0; q + 1 < pts.length; q++) {
    const [ax, ay] = pts[q], [bx, by] = pts[q + 1], L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(L / .108));
    for (let i = 0; i < n; i++) { const t = (i + .5) / n; add('fence', mix(ax, bx, t) + r.n(0, .0015), mix(ay, by, t) + r.n(0, .0015), Math.atan2(by - ay, bx - ax) * 180 / Math.PI + r.n(0, 1.5), { w: L / n - .004, h: .050 + r.n(0, .001), mass: .012 }); }
  } };
  fence([[.36, .225], [.60, .215]]); fence([[.93, .215], [1.19, .225]]); fence([[1.40, .225], [1.63, .225], [1.655, .46]]); fence([[.52, -.185], [.74, -.195]]); fence([[1.45, -.265], [1.75, -.245], [1.77, -.47]]); fence([[1.00, -.48], [1.05, -.66]]);
  for (const [x, y, h, style] of [[.63, .245, .17, 'leaf'], [.28, .44, .19, 'brush'], [.93, .255, .13, 'brush'], [1.32, .250, .20, 'leaf'], [1.70, .250, .15, 'brush'], [.75, -.215, .14, 'brush'], [.455, -.40, .18, 'leaf'], [1.05, -.225, .15, 'leaf'], [1.38, -.300, .13, 'brush'], [1.80, -.420, .17, 'leaf'], [2.03, .33, .18, 'leaf'], [1.36, -.60, .16, 'brush']]) add('tree', x, y, r.u(0, 360), { h, style, mass: style === 'leaf' ? .022 : .016 });
  for (const [x, s] of [[.52, 1], [.98, -1], [1.23, 1], [1.62, -1], [2.02, 1]]) add('lamp', x, street(x) + s * .128, s < 0 ? 0 : 180, { h: .165, mass: .016 });
  for (const [x, y, a] of [[.70, -.205, 20], [1.24, -.225, 70], [1.90, .20, 5]]) add('bench', x, y, a, { mass: .010 });
  for (const [x, y] of [[.83, .262], [.855, .285], [.845, .245], [1.12, -.262], [1.70, -.30]]) add('barrel', x, y, r.u(0, 360), { mass: .006 });
  for (let i = 0; i < 7; i++) add('log', 1.395 + r.n(0, .003), -.455 + .013 * (i % 4) + .0065 * (i > 3), 90 + r.n(0, 2), { layer: +(i > 3), mass: .006 });
  for (const [x, y] of [[.50, .215], [1.58, .215], [1.02, -.215]]) add('crate', x, y, r.u(0, 90), { mass: .009 });
  return O;
}
export function makePads(T) {
  pads.length = 0;
  for (const o of T) if (o.kind === 'house') {
    const c = Math.cos(o.yaw), s = Math.sin(o.yaw), z = [];
    for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { const u = (i / 8 - .5) * o.w, v = (j / 8 - .5) * o.d; z.push(height(o.x + c * u - s * v, o.y + s * u + c * v, false)); }
    z.sort((a, b) => a - b); pads.push({ x: o.x, y: o.y, c, s, a: o.w / 2, b: o.d / 2, z: z[40] });
  }
}
/** the wall, course by course */
export function bricks() {
  const r = rng(3), B = [], P = BRICK.y + BRICK.mortar;
  for (let k = 0; k < ROWS; k++) {
    const n = Math.floor(2 * WALL_Y / P) + 1, off = (k % 2) * .5 * P;
    for (let i = 0; i < n; i++) B.push({ row: k, x: r.n(0, .0006), y: -WALL_Y + (i + .5) * P - off + r.n(0, .0004), z: -.001 + (k + .5) * (BRICK.z + BRICK.mortar), yaw: r.n(0, .008), r: r(), variant: r.i(6) });
  }
  return B;
}
