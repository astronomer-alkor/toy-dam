// Solid things. Rapier moves them; the wall's strength, the push of the water and the leaks are here.
import RAPIER from '../vendor/rapier.js';
import { ORG, SIZE, BRICK, ROWS, WALL_Y, height, bricks } from './world.js';
import { clamp, rng } from './noise.js';

export const initPhysics = () => RAPIER.init();
const RHO = 1000, G = 9.81, ANCHOR = { fence: .10, tree: .16, lamp: .13, bench: .05 };
const CARH = { sedan: .0218, pickup: .0250, van: .0292, beetle: .0225 };
/** half sizes, centre height and how the water sees it: 1 house, 0 raises the bed, 2 only slows the flow */
export function shape(o) {
  switch (o.kind) {
    case 'house': { const t = o.style === 'shop' ? o.h + o.roof : o.h + o.roof * .45; return { half: [o.w / 2 + .002, o.d / 2 + .002, t / 2], cz: t / 2, mode: 1, tint: 1, vol: o.w * o.d * o.h }; }
    case 'car': { const L = { sedan: .066, pickup: .070, van: .068, beetle: .058 }[o.shape], h = CARH[o.shape]; return { half: [L / 2, .0142, h * .42], cz: h * .46, mode: 0, tint: 1, vol: L * .028 * h * .52 }; }
    case 'fence': return { half: [o.w / 2, .003, o.h / 2], cz: o.h / 2, mode: 2, tint: 2.2, vol: o.mass / 620 };
    case 'tree': return { half: o.style === 'brush' ? [.016, .016, o.h * .45] : [.022, .022, o.h * .45], cz: o.h * .5, mode: 2, tint: 1.6, vol: o.mass / 700 };
    case 'lamp': return { half: [.004, .012, o.h / 2], cz: o.h / 2, mode: 2, tint: .8, vol: o.mass / 4000 };
    case 'bench': return { half: [.025, .008, .009], cz: .009, mode: 2, tint: 1.5, vol: o.mass / 700 };
    case 'barrel': return { half: [.0105, .0105, .014], cz: .014, mode: 0, tint: 1, vol: .0000098 };
    case 'log': return { half: [.045, .0056, .0056], cz: .006, mode: 0, tint: 1, vol: .0000095 };
    case 'crate': return { half: [.0155, .0125, .012], cz: .012, mode: 0, tint: 1, vol: .0000165 };
  }
}
const rotv = (q, x, y, z) => { const tx = 2 * (q.y * z - q.z * y), ty = 2 * (q.z * x - q.x * z), tz = 2 * (q.x * y - q.y * x); return [x + q.w * tx + q.y * tz - q.z * ty, y + q.w * ty + q.z * tx - q.x * tz, z + q.w * tz + q.x * ty - q.y * tx]; };
const HC = .027, NC = Math.round(2 * WALL_Y / HC), RP = BRICK.z + BRICK.mortar;      // the wall as half bricks

export class Physics {
  constructor(items, water) { this.items = items; this.water = water; this.bricksDef = bricks(); this.home = items.map(o => ({ p: [o.x, o.y, 0], q: null })); this.build(true); }
  build(settle) {
    this.world?.free(); const w = this.world = new RAPIER.World({ x: 0, y: 0, z: -G }), ip = w.integrationParameters; ip.lengthUnit = .06; ip.numSolverIterations = 4; ip.numAdditionalFrictionIterations = 0; this.ev?.free(); this.ev = new RAPIER.EventQueue(true); this.byCol = new Map();
    if (!this.hf) { const nx = 134, ny = 60, H = new Float32Array((nx + 1) * (ny + 1)); for (let c = 0; c <= nx; c++) for (let r = 0; r <= ny; r++) H[c * (ny + 1) + r] = height(ORG[0] + c / nx * SIZE[0], -(r / ny - .5) * SIZE[1] + ORG[1] + SIZE[1] / 2); this.hf = { nx, ny, H }; }
    const { nx, ny, H } = this.hf, s = Math.SQRT1_2; w.createCollider(RAPIER.ColliderDesc.heightfield(ny, nx, H, { x: SIZE[0], y: 1, z: SIZE[1] }).setTranslation(ORG[0] + SIZE[0] / 2, ORG[1] + SIZE[1] / 2, 0).setRotation({ x: s, y: 0, z: 0, w: s }).setFriction(.8));
    this.edge = new Set(); for (const [x, y, hx, hy] of [[ORG[0] - .05, 0, .05, 1.2], [ORG[0] + SIZE[0] + .05, 0, .05, 1.2], [.85, ORG[1] - .05, 2.2, .05], [.85, ORG[1] + SIZE[1] + .05, 2.2, .05]]) this.edge.add(w.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, 1.5).setTranslation(x, y, 0)).handle);
    this.bodies = []; this.broken = false; this.time = 0; this.fallen = 0;
    this.items.forEach((o, i) => {
      const sh = shape(o), h = this.home[i], anchored = o.kind in ANCHOR, z = h.q ? h.p[2] : height(h.p[0], h.p[1]) + (o.layer ? .013 : 0) + (anchored ? 0 : .002), qz = { x: 0, y: 0, z: Math.sin(o.yaw / 2), w: Math.cos(o.yaw / 2) };
      const rb = w.createRigidBody((anchored ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic()).setTranslation(h.p[0], h.p[1], z).setRotation(h.q || qz).setLinearDamping(.1).setAngularDamping(.4).setCcdEnabled(false)), cols = [];
      const add = (d, m, fr) => { const c = w.createCollider(d.setMass(m).setFriction(fr).setRestitution(.08), rb); cols.push(c); this.byCol.set(c.handle, i); };
      if (o.kind === 'house') {
        if (o.style === 'shop') add(RAPIER.ColliderDesc.cuboid(o.w / 2 + .003, o.d / 2 + .003, (o.h + o.roof) / 2).setTranslation(0, 0, (o.h + o.roof) / 2), o.mass, .55);
        else { add(RAPIER.ColliderDesc.cuboid(o.w / 2 + .002, o.d / 2 + .002, o.h / 2).setTranslation(0, 0, o.h / 2), o.mass * .30, .55); add(RAPIER.ColliderDesc.cuboid(o.w / 2, o.d / 2, .004).setTranslation(0, 0, .0045), o.mass * .55, .55); const a = o.w / 2 + .009, b = o.d / 2 + .009, z = o.h - .004, t = o.h + o.roof + .006; add(RAPIER.ColliderDesc.convexHull(new Float32Array([-a, -b, z, a, -b, z, -a, b, z, a, b, z, -a, 0, t, a, 0, t])), o.mass * .15, .5); }
      } else if (o.kind === 'car') { const [a, b, c] = sh.half; add(RAPIER.ColliderDesc.roundCuboid(a - .002, b - .002, c - .002, .002).setTranslation(0, 0, sh.cz), o.mass, .28); }
      else if (o.kind === 'barrel') add(RAPIER.ColliderDesc.cylinder(.014, .0108).setTranslation(0, 0, .014).setRotation({ x: s, y: 0, z: 0, w: s }), o.mass, .5);
      else if (o.kind === 'log') add(RAPIER.ColliderDesc.capsule(.039, .0058).setTranslation(0, 0, .006).setRotation({ x: 0, y: 0, z: s, w: s }), o.mass, .6);
      else if (o.kind === 'tree') { add(RAPIER.ColliderDesc.cylinder(o.h * .15, .004).setTranslation(0, 0, o.h * .15).setRotation({ x: s, y: 0, z: 0, w: s }), o.mass * .5, .6); add(RAPIER.ColliderDesc.ball(o.style === 'brush' ? o.h * .14 : o.h * .20).setTranslation(0, 0, o.h * (o.style === 'brush' ? .38 : .66)), o.mass * .5, .6); }
      else { const [a, b, c] = sh.half; add(RAPIER.ColliderDesc.cuboid(a, b, c).setTranslation(0, 0, sh.cz), o.mass, .5); }
      const B = { i, o, kind: o.kind, rb, cols, sh, anchored, strength: ANCHOR[o.kind] || 0, load: 0, wet: [-1, -1, -1, -1], fill: 0, wetTime: 0, m: o.mass, sway: [0, 0], pts: this.points(o, sh) };
      if (anchored) for (const c of cols) { c.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS); c.setContactForceEventThreshold(.4); }
      this.bodies.push(B);
    });
    this.nItems = this.bodies.length; this.wall = []; this.grid = Array.from({ length: ROWS }, () => new Int32Array(NC).fill(-1));
    this.bricksDef.forEach((b, k) => {
      const q = { x: 0, y: 0, z: Math.sin(b.yaw / 2), w: Math.cos(b.yaw / 2) }, rb = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(b.x, b.y, b.z).setRotation(q)), c = w.createCollider(RAPIER.ColliderDesc.cuboid(BRICK.x / 2 - .0004, BRICK.y / 2 - .0004, BRICK.z / 2 - .0002).setMass(.040).setFriction(.55).setRestitution(.05), rb);
      const B = { i: this.bodies.length, kind: 'brick', o: b, rb, cols: [c], sh: { half: [BRICK.x / 2, BRICK.y / 2, BRICK.z / 2], cz: 0, mode: 0, tint: 1, vol: BRICK.x * BRICK.y * BRICK.z * .92 }, static: true, dmg: 0, str: .55 + 1.3 * b.r * b.r + .25 * Math.sin(b.z * 41 + b.y * 9), wet: [-1, -1, -1, -1], m: .040, wetTime: 0, fill: 0, n: { l: [], r: [], u: [], d: [] } };
      this.byCol.set(c.handle, B.i); this.bodies.push(B); this.wall.push(B); const a = Math.max(0, Math.round((b.y - BRICK.y / 2 + WALL_Y) / HC)), e = Math.min(NC, Math.round((b.y + BRICK.y / 2 + WALL_Y) / HC)); for (let q2 = a; q2 < e; q2++) this.grid[b.row][q2] = k;
    });
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < NC; c++) { const k = this.grid[r][c]; if (k < 0) continue; const link = (rr, cc, key) => { const j = this.grid[rr]?.[cc]; if (j >= 0 && j !== k && !this.wall[k].n[key].includes(j)) this.wall[k].n[key].push(j); }; link(r, c - 1, 'l'); link(r, c + 1, 'r'); link(r + 1, c, 'u'); link(r - 1, c, 'd'); }
    this.acc = new Map(); this.gate = new Uint8Array(NC); this.jetsOut = []; this.dirty = true; this.leaks = [[.10, 5, .0017], [-.17, 3, .0015], [.31, 7, .0013], [-.36, 6, .0012]].map(([y, r, s]) => ({ y, z: r * RP - .001, s, row: r }));
    if (settle) { for (let k = 0; k < 140; k++) { w.timestep = 1 / 200; w.step(this.ev); if (k % 20 === 19) for (const b of this.bodies) if (b.rb.isDynamic()) { const v = b.rb.linvel(), a = b.rb.angvel(); b.rb.setLinvel({ x: v.x * .3, y: v.y * .3, z: v.z * .5 }, true); b.rb.setAngvel({ x: a.x * .4, y: a.y * .4, z: a.z * .4 }, true); } } this.ev.clear(); this.remember(); for (const b of this.bodies) if (b.rb.isDynamic()) { b.rb.setLinvel({ x: 0, y: 0, z: 0 }, false); b.rb.setAngvel({ x: 0, y: 0, z: 0 }, false); } }
    for (const b of this.bodies) if (b.rb.isDynamic()) b.rb.sleep();
  }
  /** current places become the ones "again" returns to */
  remember() { for (let i = 0; i < this.nItems; i++) { const p = this.bodies[i].rb.translation(), q = this.bodies[i].rb.rotation(); this.home[i] = { p: [p.x, p.y, p.z], q: { x: q.x, y: q.y, z: q.z, w: q.w } }; } }
  points(o, sh) { // sample volumes for buoyancy, body frame
    const n = o.kind === 'house' ? [4, 3, 3] : o.kind === 'car' ? [3, 1, 1] : o.kind === 'log' || o.kind === 'fence' ? [3, 1, 1] : [1, 1, 2], P = [], [a, b, c] = sh.half; const H = o.kind === 'house' ? o.h : 2 * c;
    for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) P.push([((i + .5) / n[0] * 2 - 1) * a, ((j + .5) / n[1] * 2 - 1) * b, (k + .5) / n[2] * H + (o.kind === 'house' ? 0 : sh.cz - c)]);
    P.dz = H / n[2]; return P;
  }
  cell(x, y) { const w = this.water, i = Math.floor((x - ORG[0]) / (2 * w.dx)), j = Math.floor((y - ORG[1]) / (2 * w.dx)); return (clamp(i, 0, w.mx - 1) + clamp(j, 0, w.my - 1) * w.mx) * 4; }
  /** what the water does around a body: level plane, mean velocity, share of wet samples */
  around(b, p, q, out) {
    const F = this.water.field, [hx, hy, hz] = b.sh.half, big = b.kind === 'house', r = this.water.dx * 2.2, up = rotv(q, 0, 0, 1), flat = Math.abs(up[2]) > .6, ex = flat ? hx : Math.max(hx, hz), ey = flat ? hy : Math.max(hy, hz), yaw = rotv(q, 1, 0, 0), l = Math.hypot(yaw[0], yaw[1]) || 1, c = yaw[0] / l, s = yaw[1] / l, D = big ? DIRS8 : DIRS4;
    let n = 0, a = 0, u = 0, v = 0, W = 0, gx = 0, gy = 0, sx = 0, sy = 0, hm = 0, vmax = 0; const cx = p.x, cy = p.y, E = this._e || (this._e = new Float64Array(32)); let m = 0;
    for (const [dx, dy] of D) { const X = dx * (ex + r), Y = dy * (ey + r), x = cx + c * X - s * Y, y = cy + s * X + c * Y, k = this.cell(x, y), h = F[k + 1], wet = h > .0012, e = F[k]; E[m++] = x - cx; E[m++] = y - cy; E[m++] = e; a += e; n++; if (wet) { W++; u += F[k + 2] * h; v += F[k + 3] * h; hm += h; vmax = Math.max(vmax, Math.hypot(F[k + 2], F[k + 3])); } }
    a /= n; for (let k = 0; k < m; k += 3) { const d = E[k + 2] - a; gx += E[k] * d; gy += E[k + 1] * d; sx += E[k] * E[k]; sy += E[k + 1] * E[k + 1]; }
    out.wet = W / n; out.eta = a; out.gx = clamp(gx / (sx + 1e-9), -.9, .9); out.gy = clamp(gy / (sy + 1e-9), -.9, .9); out.u = hm ? u / hm : 0; out.v = hm ? v / hm : 0; out.h = W ? hm / W : 0; return out;
  }
  forces(dt) {
    const o = this._o || (this._o = {}), wd = this.water; if (!wd.hasField) return;
    for (const b of this.bodies) {
      if (b.static || b.held) continue; const p = b.rb.translation(), q = b.rb.rotation(); this.around(b, p, q, o); const dyn = !b.anchored;
      if (dyn) { b.rb.resetForces(false); b.rb.resetTorques(false); } if (o.wet === 0) continue;
      b.wetTime += dt; const v = b.rb.linvel(), w = b.rb.angvel(), hz = b.sh.half[2], up = rotv(q, 0, 0, 1)[2];
      // remember how high the water stood on it
      const c0 = b.kind === 'brick' ? -b.sh.half[2] : 0; for (let k = 0; k < 4; k++) { const L = rotv(q, (k & 1 ? 1 : -1) * b.sh.half[0], (k & 2 ? 1 : -1) * b.sh.half[1], c0), e = o.eta + o.gx * L[0] + o.gy * L[1]; b.wet[k] = Math.max(b.wet[k], (e - p.z - L[2]) * (Math.abs(up) > .5 ? 1 / up : 9) + .002); }
      const P = b.pts, V = b.sh.vol, slow = b.kind === 'brick' ? .72 : 1;
      if (b.anchored) { // still stuck in the ground
        const sp = Math.hypot(o.u, o.v), sub = Math.min(o.h, 2 * hz), F = 600 * (b.kind === 'fence' ? b.sh.half[0] * 1.1 : .018) * sub * sp * sp + (b.kind === 'fence' ? 4900 * b.sh.half[0] * 2 * sub * Math.min(.012, Math.abs(o.gx) * .02) : 0); b.load = Math.max(b.load * .98, F); b.sway[0] += (clamp(o.u * F / b.strength * .16, -.2, .2) - b.sway[0]) * .2; b.sway[1] += (clamp(o.v * F / b.strength * .16, -.2, .2) - b.sway[1]) * .2; if (F > b.strength) this.free(b); continue;
      }
      let fx = 0, fy = 0, fz = 0, tx = 0, ty = 0, tz = 0, sub = 0; const n = P ? P.length : 2, dV = V / n, dz = P ? P.dz : .017, keep = 1 - b.fill, com = b.rb.worldCom(), kd = .5 * RHO * 1.15 / b.m;
      for (let k = 0; k < n; k++) {
        const l = P ? P[k] : [0, (k - .5) * .026, 0], L = rotv(q, l[0], l[1], l[2]), z = p.z + L[2], e = o.eta + o.gx * L[0] + o.gy * L[1], f = clamp((e - z) / dz + .5, 0, 1); if (f <= 0) continue;
        const rx = p.x + L[0] - com.x, ry = p.y + L[1] - com.y, rz = z - com.z, vx = v.x + w.y * rz - w.z * ry, vy = v.y + w.z * rx - w.x * rz, vz = v.z + w.x * ry - w.y * rx, B = RHO * G * dV * f;
        let X = -B * o.gx, Y = -B * o.gy, Z = B * keep; const du = o.u * slow - vx, dv = o.v * slow - vy, A = (b.area || (b.area = 4 * (b.kind === 'house' ? hz * .22 : hz) * Math.max(b.sh.half[0], b.sh.half[1]))) / n, k1 = kd * A * f * Math.hypot(du, dv), g = b.m * k1 / (1 + k1 * n * dt); X += g * du; Y += g * dv;
        const k2 = (b.kind === 'house' ? 9 : 5) * f / n; Z -= b.m * k2 * vz / (1 + k2 * n * dt); fx += X; fy += Y; fz += Z; tx += ry * Z - rz * Y; ty += rz * X - rx * Z; tz += rx * Y - ry * X; sub += f / n;
      }
      if (sub > 0) { if (b.kind === 'house') b.fill = Math.min(.42, b.fill + dt * .05 * Math.min(1, sub * 5)); const dm = b.kind === 'house' ? 2.2 : 1.2, I = b.m * (b.sh.half[0] ** 2 + hz * hz) * .5 * dm * Math.min(1, sub * 4); tx -= I * w.x; ty -= I * w.y; tz -= I * w.z; const F = Math.hypot(fx, fy, fz - 0), wk = F > b.m * .4; b.rb.addForce({ x: fx, y: fy, z: fz }, wk); b.rb.addTorque({ x: tx, y: ty, z: tz }, wk); }
    }
  }
  free(b, v) { b.anchored = false; b.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true); for (const c of b.cols) c.setActiveEvents(0); if (v) b.rb.setLinvel(v, true); }
  // ---- the wall
  level(y, x = -.05) { const w = this.water; if (!w.hasField) return x < 0 ? this.level0 : -9; const k = this.cell(x, y); return w.field[k + 1] > .001 ? w.field[k] : -9; }
  release(b, vx = .25, spread = .15) { if (!b.static) return; b.static = false; this.dirty = true; this.fallen++; this.broken = true; b.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true); const r = Math.random; b.rb.setLinvel({ x: vx, y: (r() - .5) * spread, z: (r() - .4) * spread }, true); b.rb.setAngvel({ x: (r() - .5) * 6, y: (r() - .3) * 8, z: (r() - .5) * 6 }, true); }
  poke(y, z) {
    let hit = 0; const near = this.wall.filter(b => b.static).map(b => ({ b, d: Math.hypot((b.o.y - y) * .8, (b.o.z - z) * 1.25) })).sort((a, b) => a.d - b.d);
    const reach = Math.max(.036, near.length ? near[0].d + .012 : 0); if (reach > .11) return 0;
    for (const { b, d } of near) { if (d > .085 + reach) break; if (hit < 3 && d < reach) { this.release(b, .55 + .3 * Math.random(), .3); hit++; } else b.dmg += .32 * Math.max(0, 1 - d / .085); }
    return hit;
  }
  stepWall(dt) {
    if (!this.broken) return; const W = this.wall, act = b => b.static;
    if (this.dirty) { // pieces that no longer hang on to anything come off together
      this.dirty = false; const seen = new Uint8Array(W.length), st = []; W.forEach((b, k) => { if (b.static && (b.o.row === 0 || Math.abs(b.o.y) > .50)) { seen[k] = 1; st.push(k); } });
      while (st.length) { const n = W[st.pop()].n; for (const L of [n.l, n.r, n.u, n.d]) for (const j of L) if (W[j].static && !seen[j]) { seen[j] = 1; st.push(j); } }
      W.forEach((b, k) => { if (b.static && !seen[k]) this.release(b, .12, .05); });
      for (const b of W) { b.span = 0; if (b.static && b.o.row && !b.n.d.some(j => W[j].static)) b.span = 1; }
      for (let r = 1; r < ROWS; r++) { let run = []; const end = () => { for (const b of run) b.span = run.length; run = []; }; for (const b of W) if (b.o.row === r) { if (b.span) run.push(b); else end(); } end(); }
      this.openings();
    }
    for (const b of W) { if (!b.static) continue; const n = b.n, miss = L => L.length && !L.some(j => W[j].static), ex = (miss(n.d) ? .95 : 0) + (miss(n.l) ? .55 : 0) + (miss(n.r) ? .55 : 0) + (miss(n.u) ? .40 : 0); if (!ex && !b.sag) continue;
      const e = this.level(b.o.y), hd = Math.max(0, e - b.o.z + .006), v2 = 2 * G * Math.min(hd, .25), edge = 1 + 2.5 * Math.max(0, (Math.abs(b.o.y) - .36) / .1); b.dmg += dt * (ex * v2 * 1.15 + (b.span > 1 ? (b.span - 1) ** 2 * .55 : 0) + (b.sag || 0)) / (b.str * edge); if (b.dmg > 1) this.release(b, .15 + .5 * Math.sqrt(v2) * .35); }
  }
  /** wide openings reaching the ground pass water as one sheet, the rest as jets */
  openings() {
    const W = this.wall, st = (r, c) => { const k = this.grid[r][c]; return k >= 0 && W[k].static; }, first = c => { let r = 0; while (r < ROWS && !st(r, c)) r++; return r; };
    this.gate = new Uint8Array(NC); let a = 0; for (let c = 0; c <= NC; c++) if (c === NC || !first(c)) { if (c - a >= 4) this.gate.fill(1, a, c); a = c + 1; }
    for (const b of W) b.sag = 0;                                 // a wide gap with little masonry left above it gives way in the middle
    for (let c = 0; c < NC; c++) if (this.gate[c]) { let a = c; while (c < NC && this.gate[c]) c++; const n = c - a; for (let i = a + (n >> 2); i < c - (n >> 2); i++) { let t = 0; const f = first(i); for (let r = f; r < ROWS; r++) t += st(r, i); if (t) { const b = W[this.grid[f][i]]; b.sag = Math.max(b.sag, Math.max(0, (n - 7) / (t + 1) - 1) * 2.4); } } }
    for (const b of W) b.gate0 = b.gate, b.gate = false;
    for (let c = 0; c < NC; c++) if (this.gate[c]) for (let r = first(c); r < ROWS; r++) if (st(r, c)) W[this.grid[r][c]].gate = true;
    for (const b of W) if (b.gate !== b.gate0) b.done = false;
  }
  leaksNow(dt, vp) {
    const J = this.jetsOut; J.length = 0; const W = this.wall; const emit = (key, y, z, A, hy, hz, spread) => {
      const e = this.level(y); if (e < z - hz) return; const f = clamp((e - z + hz) / (2 * hz), 0, 1), dn = this.level(y, .035), H = e - Math.max(z, dn); if (H <= .001) return; const v = Math.sqrt(2 * G * H), Q = .62 * A * f * v; let a = (this.acc.get(key) || 0) + Q * dt / vp; const n = Math.min(4000, Math.floor(a)); a -= n; this.acc.set(key, a); if (n > 0) J.push({ x: .016, y, z: z - hz + hz * f, hy, hz: hz * f, vx: v * .97, vy: 0, vz: 0, n, spread }); };
    this.leaks.forEach((l, k) => { const c = clamp(Math.floor((l.y + WALL_Y) / HC), 0, NC - 1), a = this.grid[l.row][c], b = this.grid[l.row - 1][c]; if (a >= 0 && b >= 0 && W[a].static && W[b].static) emit('l' + k, l.y, l.z, Math.PI * l.s * l.s, l.s, l.s, .03); });
    if (!this.broken) return J;
    for (let c = 0; c < NC; c++) { let top = -1, low = 0; if (this.gate[c]) while (low < ROWS && !(this.grid[low][c] >= 0 && W[this.grid[low][c]].static)) low++; for (let r = ROWS - 1; r >= 0; r--) { const k = this.grid[r][c]; if (k >= 0 && W[k].static) { top = r; break; } } for (let r = low; r < top; r++) { const k = this.grid[r][c]; if (k >= 0 && !W[k].static) emit(r * 100 + c, -WALL_Y + (c + .5) * HC, -.001 + (r + .5) * RP, HC * RP, HC / 2 * .92, RP / 2 * .9, .07); } }
    return J;
  }
  step(dt) {
    this.time += dt; const n = Math.max(1, Math.ceil(dt / (this.fallen > 50 ? .0095 : .0052))), h = dt / n;
    for (let k = 0; k < n; k++) {
      this.forces(h); this.world.timestep = h; this.world.step(this.ev);
      this.ev.drainContactForceEvents(e => { for (const c of [e.collider1(), e.collider2()]) { const i = this.byCol.get(c); if (i === undefined) continue; const b = this.bodies[i]; if (b.anchored && e.maxForceMagnitude() > b.strength * 4) this.free(b); } });
    }
    this.stepWall(dt);
    for (const b of this.bodies) { if (b.static || b.anchored) continue; const p = b.rb.translation(); if (p.z < -.6) b.rb.setTranslation({ x: p.x, y: p.y, z: height(p.x, p.y) + .05 }, true); const g0 = b.kind === 'brick' ? height(p.x, p.y) : -9; if (p.z < g0 - .004) b.rb.setTranslation({ x: p.x, y: p.y, z: g0 + .006 }, true); const w = b.rb.angvel(), m = Math.hypot(w.x, w.y, w.z); if (m > 40) b.rb.setAngvel({ x: w.x * 40 / m, y: w.y * 40 / m, z: w.z * 40 / m }, true); }
  }
  /** first thing a ray meets */
  pick(o, d) { const h = this.world.castRay(new RAPIER.Ray({ x: o[0], y: o[1], z: o[2] }, { x: d[0], y: d[1], z: d[2] }), 8, true, undefined, undefined, undefined, undefined, c => !this.edge.has(c.handle)); if (!h) return {}; const i = this.byCol.get(h.collider.handle), t = h.timeOfImpact; return { b: this.bodies[i], p: o.map((v, k) => v + d[k] * t) }; }
  /** how far the houses have been carried, 0..1 */
  carried() { let s = 0, n = 0; for (const b of this.bodies) if (b.kind === 'house') { s += Math.max(0, b.rb.translation().x - this.home[b.i].p[0]); n++; } return Math.min(1, s / n / .75); }
  /** a push with the finger */
  nudge(b, p, d) { if (b.anchored) { b.sway[0] = d[0] * .12; b.sway[1] = d[1] * .12; return; } const m = b.m, l = Math.hypot(d[0], d[1]) || 1; b.rb.applyImpulseAtPoint({ x: d[0] / l * m * .22, y: d[1] / l * m * .22, z: m * .30 }, { x: p[0], y: p[1], z: p[2] }, true); }
  /** can a house stand here? */
  fits(b, x, y) { const r = b.sh.half, R = Math.hypot(r[0], r[1]); if (x < .06 + R * .8 || x > 2.10 - r[0]) return false; const c = Math.cos(b.o.yaw), s = Math.sin(b.o.yaw); let lo = 9, hi = -9; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) { const h = height(x + c * i * r[0] - s * j * r[1], y + s * i * r[0] + c * j * r[1]); lo = Math.min(lo, h); hi = Math.max(hi, h); } if (hi - lo > .035) return false;
    for (const o of this.bodies) { if (o === b || o.kind === 'brick') continue; const p = o.rb.translation(), dx = Math.abs(c * (p.x - x) + s * (p.y - y)), dy = Math.abs(-s * (p.x - x) + c * (p.y - y)), m = o.kind === 'house' ? Math.min(o.sh.half[0], o.sh.half[1]) * 1.05 : o.kind === 'fence' || o.kind === 'car' ? .02 : .012; if (dx < r[0] + m && dy < r[1] + m) return false; } return true; }
  hold(b, x, y) { b.held = true; b.drag = [x, y]; b.ok = this.fits(b, x, y); b.rb.setBodyType(RAPIER.RigidBodyType.Fixed, false); for (const c of b.cols) c.setEnabled(false); const z = this.groundUnder(b, x, y); b.rb.setTranslation({ x, y, z: z + .022 }, false); b.rb.setRotation({ x: 0, y: 0, z: Math.sin(b.o.yaw / 2), w: Math.cos(b.o.yaw / 2) }, false); }
  groundUnder(b, x, y) { const r = b.sh.half, c = Math.cos(b.o.yaw), s = Math.sin(b.o.yaw); let z = -9; for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) z = Math.max(z, height(x + c * i * r[0] - s * j * r[1], y + s * i * r[0] + c * j * r[1])); return z; }
  drop(b) { let [x, y] = b.drag; if (!this.fits(b, x, y)) { let ok = false; for (let k = 1; k < 400 && !ok; k++) { const a = k * 2.4, r = .011 * Math.sqrt(k) * 1.6, X = b.drag[0] + r * Math.cos(a), Y = b.drag[1] + r * Math.sin(a); if (this.fits(b, X, Y)) { x = X; y = Y; ok = true; } } if (!ok) { const h = this.home[b.i].p; x = h[0]; y = h[1]; } } b.held = false; for (const c of b.cols) c.setEnabled(true); b.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true); b.rb.setTranslation({ x, y, z: this.groundUnder(b, x, y) + .004 }, true); b.rb.setLinvel({ x: 0, y: 0, z: 0 }, true); b.rb.setAngvel({ x: 0, y: 0, z: 0 }, true); }
}
const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], DIRS8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [.8, .8], [-.8, .8], [.8, -.8], [-.8, -.8]];
