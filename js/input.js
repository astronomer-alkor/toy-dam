// Pointer handling. A short tap pokes; a drag turns the view, or carries a house while the wall still stands; two fingers and the wheel zoom.
import { clamp } from './noise.js';
export class Orbit {
  constructor() { this.own = false; this.home(); }
  home() { this.yaw = this.y = -.42; this.pitch = this.p = .40; this.dist = this.d = 1.50; this.tx = this.x = .42; this.ty = this.yy = 0; }
  turn(dx, dy) { this.own = true; this.yaw = clamp(this.yaw - dx, -1.25, 1.10); this.pitch = clamp(this.pitch + dy, .15 + .34 * Math.max(0, Math.abs(this.yaw) - .35), 1.45); }
  zoom(k) { this.own = true; this.dist = clamp(this.dist * k, .55, 3.0); }
  /** the view drifts after the houses, k = 0..1, until the player takes the camera */
  follow(k) { if (this.own) return; this.tx = .42 + 1.38 * k; this.dist = 1.50 + .75 * k; this.pitch = .40 + .12 * k; this.yaw = -.42 + .14 * k; }
  /** eye position and axes */
  get(dt, aspect, ground) {
    const k = 1 - Math.exp(-dt * (this.own ? 14 : 2.2)); this.y += (this.yaw - this.y) * k; this.p += (this.pitch - this.p) * k; this.d += (this.dist - this.d) * k; this.x += (this.tx - this.x) * k; this.yy += (this.ty - this.yy) * k;
    const tall = clamp((1.1 - aspect) / .6, 0, 1), ty0 = .36, tx = Math.max(ty0 * aspect, .44), ty = tx / aspect, P = Math.min(1.5, this.p + .20 * tall), cp = Math.cos(P), sp = Math.sin(P), cy = Math.cos(this.y), sy = Math.sin(this.y), T = [this.x - .08 * tall, this.yy, .06 - .02 * tall], D = this.d;
    const e = [T[0] + D * cp * cy, T[1] + D * cp * sy, T[2] + D * sp]; e[2] = Math.max(e[2], ground(e[0], e[1]) + .11); let f = [T[0] - e[0], T[1] - e[1], T[2] - e[2]]; const l = Math.hypot(...f); f = f.map(v => v / l);
    const h = Math.hypot(f[0], f[1]), r = [f[1] / h, -f[0] / h, 0], u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]; return { eye: e, fwd: f, right: r, up: u, tx, ty, focus: l };
  }
}
export const rayAt = (cam, u, v) => { const d = [0, 1, 2].map(i => cam.fwd[i] + cam.right[i] * (u * 2 - 1) * cam.tx + cam.up[i] * (1 - v * 2) * cam.ty), l = Math.hypot(...d); return { o: cam.eye, d: d.map(x => x / l) }; };
export function listen(el, orbit, h) { // h: tap(u,v), grab(u,v) -> bool, drag(u,v), release(), hover(u,v), touched()
  const P = new Map(), off = new AbortController(), o = { signal: off.signal }; let start = null, mode = null, last = 0;
  const uv = e => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; }, span = () => { const [a, b] = [...P.values()]; return [Math.hypot(a.x - b.x, a.y - b.y), (a.x + b.x) / 2, (a.y + b.y) / 2]; }; let pinch = null;
  el.addEventListener('pointerdown', e => {
    if (e.button > 0 && e.pointerType === 'mouse' && e.button !== 2) return; try { el.setPointerCapture(e.pointerId); } catch {} P.set(e.pointerId, { x: e.clientX, y: e.clientY }); h.touched?.();
    if (P.size === 1) { start = { x: e.clientX, y: e.clientY, t: performance.now(), uv: uv(e), slop: e.pointerType === 'mouse' ? 5 : 11, turn: e.button === 2 }; mode = 'wait'; } else if (P.size === 2) { if (mode === 'carry') h.release(); mode = 'pinch'; pinch = span(); }
  }, o);
  el.addEventListener('pointermove', e => {
    const p = P.get(e.pointerId); if (!p) { if (e.pointerType === 'mouse') { const n = performance.now(); if (n - last > 40) { last = n; h.hover?.(...uv(e)); } } return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (mode === 'wait' && Math.hypot(p.x - start.x, p.y - start.y) > start.slop) { mode = !start.turn && h.grab(...start.uv) ? 'carry' : 'turn'; el.classList.toggle('turn', mode === 'turn'); }
    if (mode === 'turn') { const k = 3.4 / Math.min(el.clientWidth, el.clientHeight * 1.6); orbit.turn(dx * k, dy * k); } else if (mode === 'carry') h.drag(...uv(e)); else if (mode === 'pinch' && P.size === 2) { const s = span(); orbit.zoom(pinch[0] / Math.max(20, s[0])); orbit.turn((s[1] - pinch[1]) * .004, (s[2] - pinch[2]) * .004); pinch = s; }
  }, o);
  const up = (e, cancel) => { if (!P.delete(e.pointerId)) return; if (mode === 'wait' && !cancel && performance.now() - start.t < 450) h.tap(...uv(e)); if (mode === 'carry') h.release(); mode = P.size ? 'idle' : null; el.classList.remove('turn'); };
  el.addEventListener('pointerup', e => up(e, false), o); el.addEventListener('pointercancel', e => up(e, true), o); el.addEventListener('contextmenu', e => e.preventDefault(), o);
  el.addEventListener('wheel', e => { e.preventDefault(); h.touched?.(); const k = e.deltaMode ? 16 : 1; orbit.zoom(Math.exp(clamp(e.deltaY * k, -90, 90) * (e.ctrlKey ? .010 : .0016))); }, { passive: false, signal: off.signal });
  for (const g of ['gesturestart', 'gesturechange']) el.addEventListener(g, e => e.preventDefault(), o);
  return () => off.abort();
}
