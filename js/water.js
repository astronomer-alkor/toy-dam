// Water. The body of the flood is a shallow-water height field (staggered grid, momentum conserving, shock capturing), everything that
// leaves the surface - jets through holes, falls over the broken wall, splashes - is particles that carry their volume with them.
// Volume only moves between the three stores: cells (h), water that has just gone over an edge (w), particles.
import { ORG, SIZE } from './world.js';

const COMMON = /* wgsl */`
struct P { n: vec2u, dx: f32, dt: f32, org: vec2f, time: f32, fdt: f32, njet: u32, vp: f32, poolA: u32, poolB: u32, seed: u32, umax: f32, steps: u32, flat: f32 };
@group(0) @binding(0) var<uniform> p: P;
const g = 9.81; const KL = 8.; const FALL = .02; const DRY = 2.5e-4; const FX = 1e7;
fn ix(c: vec2i) -> u32 { let q = clamp(c, vec2i(0), vec2i(p.n)-1); return u32(q.x)+u32(q.y)*p.n.x; }
fn pcg(v: u32) -> u32 { let s = v*747796405u+2891336453u; let w = ((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
fn rnd(s: ptr<function,u32>) -> f32 { *s = pcg(*s); return f32(*s)/4294967296.; }
struct Part { pos: vec3f, vol: f32, vel: vec3f, age: f32 };
// pictures of the grid travel through buffers of half floats, rows padded to 256 bytes: Safari needs 0.2 s to compile each kind of texture in each shader
fn px(c: vec2i) -> u32 { let q = clamp(c, vec2i(0), vec2i(p.n)-1); return u32(q.x)+u32(q.y)*((p.n.x+31u)/32u*32u); }
fn un(v: vec2u) -> vec4f { return vec4f(unpack2x16float(v.x), unpack2x16float(v.y)); }
fn pk(v: vec4f) -> vec2u { return vec2u(pack2x16float(v.xy), pack2x16float(v.zw)); }
`;
const FLOW = /* wgsl */`
// G = (bed with obstacles, gap under a lid, body velocity, drag). A house is a lid: water that is squeezed under it raises the pressure there.
// A negative gap is a gate: the opening under the bricks that still hold; it only limits how thick a layer gets through.
fn head(s: vec4f, G: vec4f) -> f32 { if (G.y < 0.) { return G.x+s.x; } return G.x+s.x+clamp((KL-1.)*(s.x-G.y), 0., .08); }
fn face(a: vec4f, Ga: vec4f, b: vec4f, Gb: vec4f, u: f32) -> vec2f {   // depth carried through the face; 1 if it falls over an edge
  let up = select(b, a, u > 0.); let Gu = select(Gb, Ga, u > 0.); let dn = select(a, b, u > 0.); let Gd = select(Ga, Gb, u > 0.);
  var h = clamp(up.x+Gu.x-max(Ga.x, Gb.x), 0., up.x); let gate = min(Ga.y, Gb.y); if (gate < 0.) { h = min(h, -gate*.72); }
  return vec2f(select(h, 0., h < DRY), select(0., 1., Gu.x-(Gd.x+dn.x) > FALL && Gu.y > 1.));
}`;
const STEP = COMMON + FLOW + /* wgsl */`
@group(0) @binding(1) var<storage,read> S: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> D: array<vec4f>;
@group(0) @binding(3) var<storage,read> Gs: array<vec4f>;
fn mm(a: f32, b: f32) -> f32 { return select(0., sign(a)*min(abs(a), abs(b)), a*b > 0.); }
fn hu(u: f32, a: f32, b: f32) -> f32 { return select(b, a, u > 0.)*u; }
// new velocity on the face between cells a (h0) and b (h1)
fn solve(a: vec4f, Ga: vec4f, b: vec4f, Gb: vec4f, hm: f32, hp: f32, um2: f32, um: f32, u: f32, up: f32, up2: f32, uSS: f32, uS: f32, uN: f32, uNN: f32, vS: f32, vN: f32, vt: f32, vb: f32) -> f32 {
  let Ha = head(a, Ga); let Hb = head(b, Gb); let bm = max(Ga.x, Gb.x);
  let dir = select(-1., 1., Ha > Hb); let f = face(a, Ga, b, Gb, select(dir, u, abs(u) > 1e-3)); let f2 = face(a, Ga, b, Gb, dir);
  if (max(f.x, f2.x) <= 0.) { return 0.; }
  var dH = Hb-Ha;
  if (max(f.y, f2.y) > 0.) { dH = max(Hb, bm)-max(Ha, bm); }
  let qm = hu(um, hm, a.x); let q0 = hu(u, a.x, b.x); let qp = hu(up, b.x, hp); let hb = max(.5*(a.x+b.x), 1.5e-4);
  let c0 = .5*(qm+q0); let c1 = .5*(q0+qp);
  let u0 = select(u-.5*mm(up-u, u-um), um+.5*mm(um-um2, u-um), c0 > 0.); let u1 = select(up-.5*mm(up2-up, up-u), u+.5*mm(u-um, up-u), c1 > 0.);
  var adv = (c1*(u1-u)-c0*(u0-u))/hb;
  let eN = select(uN-.5*mm(uNN-uN, uN-u), u+.5*mm(u-uS, uN-u), vN > 0.); let eS = select(u-.5*mm(uN-u, u-uS), uS+.5*mm(uS-uSS, u-uS), vS > 0.);
  adv += vN*(eN-u)-vS*(eS-u);
  var r = u-p.dt/p.dx*(clamp(adv, -40., 40.)+g*dH);
  let h = max(max(f.x, f2.x), 4e-4); let sp = sqrt(u*u+vt*vt); let k = .5*(Ga.w+Gb.w);
  let fr = g*.00016*sp/(h*pow(h, .3333))+2.5e-6/(h*h);           // Manning n = 0.0126, plus viscosity for thin films
  r = (r+p.dt*k*vb)/(1.+p.dt*(fr+k));
  return clamp(r, -p.umax, p.umax);
}
@compute @workgroup_size(8,8) fn vel(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); let s = S[i];
  let E = S[ix(c+vec2i(1,0))]; let W = S[ix(c-vec2i(1,0))]; let N = S[ix(c+vec2i(0,1))]; let So = S[ix(c-vec2i(0,1))];
  if (s.x+E.x+N.x < 1e-7) { D[i] = vec4f(s.x, 0., 0., s.w); return; }
  let EE = S[ix(c+vec2i(2,0))]; let WW = S[ix(c-vec2i(2,0))]; let NN = S[ix(c+vec2i(0,2))]; let SS = S[ix(c-vec2i(0,2))]; let ES = S[ix(c+vec2i(1,-1))]; let WN = S[ix(c+vec2i(-1,1))];
  let Gc = Gs[i]; let Ge = Gs[ix(c+vec2i(1,0))]; let Gn = Gs[ix(c+vec2i(0,1))];
  let v0 = unpack2x16float(bitcast<u32>(Gc.z)); let ve = unpack2x16float(bitcast<u32>(Ge.z)); let vn = unpack2x16float(bitcast<u32>(Gn.z));
  let bx = (v0.x*Gc.w+ve.x*Ge.w)/max(Gc.w+Ge.w, 1e-6); let by = (v0.y*Gc.w+vn.y*Gn.w)/max(Gc.w+Gn.w, 1e-6);
  var u = 0.; var v = 0.;
  if (c.x < i32(p.n.x)-1) { u = solve(s, Gc, E, Ge, W.x, EE.x, WW.y, W.y, s.y, E.y, EE.y, SS.y, So.y, N.y, NN.y, .5*(So.z+ES.z), .5*(s.z+E.z), .25*(So.z+ES.z+s.z+E.z), bx); }
  if (c.y < i32(p.n.y)-1) { v = solve(s, Gc, N, Gn, So.x, NN.x, SS.z, So.z, s.z, N.z, NN.z, WW.z, W.z, E.z, EE.z, .5*(W.y+WN.y), .5*(s.y+N.y), .25*(W.y+WN.y+s.y+N.y), by); }
  D[i] = vec4f(s.x, u, v, s.w);
}
@compute @workgroup_size(8,8) fn hgt(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); let s = S[i]; let Gc = Gs[i];
  let e = ix(c+vec2i(1,0)); let w = ix(c-vec2i(1,0)); let n = ix(c+vec2i(0,1)); let o = ix(c-vec2i(0,1));
  let W = S[w]; let O = S[o]; let uw = select(0., W.y, c.x > 0); let vs = select(0., O.z, c.y > 0);
  let k = p.dt/p.dx; var dh = 0.; var dw = 0.;
  if (s.y != 0.) { let f = face(s, Gc, S[e], Gs[e], s.y); let q = f.x*s.y*k; if (q > 0. || f.y == 0.) { dh -= q; } else { dw -= q; } }
  if (s.z != 0.) { let f = face(s, Gc, S[n], Gs[n], s.z); let q = f.x*s.z*k; if (q > 0. || f.y == 0.) { dh -= q; } else { dw -= q; } }
  if (uw != 0.) { let f = face(W, Gs[w], s, Gc, uw); let q = f.x*uw*k; if (q < 0. || f.y == 0.) { dh += q; } else { dw += q; } }
  if (vs != 0.) { let f = face(O, Gs[o], s, Gc, vs); let q = f.x*vs*k; if (q < 0. || f.y == 0.) { dh += q; } else { dw += q; } }
  D[i] = vec4f(max(0., s.x+dh), s.yz, s.w+dw);
}`;
const GEOM = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage,read_write> Gs: array<vec4f>;
@group(0) @binding(2) var<storage,read> bed: array<f32>;
@group(0) @binding(3) var<storage,read> oA: array<vec2u>;
@group(0) @binding(4) var<storage,read> oB: array<vec2u>;
@compute @workgroup_size(8,8) fn geom(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let i = ix(vec2i(id.xy)); let a = un(oA[px(vec2i(id.xy))]); let b = un(oB[px(vec2i(id.xy))]); let z = bed[i];
  var gap = 9.; if (a.y > -5.) { gap = max(0., -a.z-z); }
  var z0 = max(z, a.x); if (a.w > .5) { gap = -a.z-z0; if (gap < .002) { z0 = max(z0, a.y); gap = 9.; } else { gap = -gap; } }
  Gs[i] = vec4f(z0, gap, bitcast<f32>(pack2x16float(b.xy/max(b.z, 1e-3))), b.z);
}`;
const EMIT = COMMON + FLOW + /* wgsl */`
struct Jet { pos: vec3f, hy: f32, vel: vec3f, hz: f32, start: u32, count: u32, sink: i32, spread: f32, box: vec4i };
@group(0) @binding(1) var<storage,read_write> S: array<vec4f>;
@group(0) @binding(2) var<storage,read> Gs: array<vec4f>;
@group(0) @binding(3) var<storage,read_write> parts: array<Part>;
@group(0) @binding(4) var<storage,read_write> dep: array<atomic<i32>>;
@group(0) @binding(5) var<storage,read_write> ctr: array<atomic<u32>>;
@group(0) @binding(6) var<storage,read> jets: array<Jet>;
@group(0) @binding(7) var<storage,read> oA: array<vec2u>;
fn put(pos: vec2f, vol: f32, m: vec2f) {
  let c = vec2i(floor((pos-p.org)/p.dx)); let T = i32(round(vol/(p.dx*p.dx)*FX)); var left = T; let z0 = Gs[ix(c)].x;
  for (var k = 8; k >= 0; k--) {
    let o = array(vec2i(0,0),vec2i(1,0),vec2i(-1,0),vec2i(0,1),vec2i(0,-1),vec2i(1,1),vec2i(-1,1),vec2i(1,-1),vec2i(-1,-1))[k];
    let n = ix(c+o); var w = select(select(T/16, T/8, k < 5), left, k == 0); if (k > 0 && (Gs[n].x > z0+.010 || Gs[n].y < 5.)) { w = 0; } left -= w; let q = n*4u; let f = f32(w)/FX;
    atomicAdd(&dep[q], w); atomicAdd(&dep[q+1u], i32(f*m.x*FX)); atomicAdd(&dep[q+2u], i32(f*m.y*FX)); atomicAdd(&dep[q+3u], w);
  }
}
// water leaves the pond through the holes
@compute @workgroup_size(1) fn sink(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.njet) { return; } let j = jets[id.x];
  let a = j.box.xy; let b = j.box.zw;
  for (var y = a.y; y <= b.y; y++) { for (var x = a.x; x <= b.x; x++) { atomicAdd(&dep[ix(vec2i(x,y))*4u], -j.sink); } }
}
fn hh(q: vec2f) -> f32 { let a = fract(q*vec2f(.1031, .1030)); let d = dot(a, a.yx+33.33); return fract((a.x+d)*(a.y+d)*17.3); }
fn vn(q: vec2f) -> f32 { let i = floor(q); let f = fract(q); let u = f*f*(3.-2.*f); return mix(mix(hh(i), hh(i+vec2f(1.,0.)), u.x), mix(hh(i+vec2f(0.,1.)), hh(i+vec2f(1.,1.)), u.x), u.y); }
@compute @workgroup_size(64) fn jet(@builtin(global_invocation_id) id: vec3u) {
  var k = 0u; var n = id.x; loop { if (k >= p.njet) { return; } if (n < jets[k].count) { break; } n -= jets[k].count; k++; }
  let j = jets[k]; let s = (j.start+n)%p.poolA; let o = parts[s]; if (o.vol > 0.) { put(o.pos.xy, o.vol, vec2f(0.)); }
  var r = pcg(id.x+p.seed*7919u); let a = rnd(&r)*6.283; let q = sqrt(rnd(&r)); var v = j.vel+j.spread*length(j.vel)*(vec3f(rnd(&r),rnd(&r),rnd(&r))-.5);
  var off = vec2f(cos(a), sin(a))*q; if (j.hy > .006) { off = (vec2f(rnd(&r), rnd(&r))+vec2f(rnd(&r), rnd(&r))-1.)*1.5; }
  // the stream boils: neighbouring drops speed up and slow down together, so tongues run along it and the sheet tears
  if (j.hy > .006) { let y = j.pos.y+off.x*j.hy; let w = vec2f(y*55., p.time*17.); let w2 = vec2f(y*140.+7., p.time*46.+off.y*1.5); let l = length(j.vel); v *= .84+.22*vn(w)+.14*vn(w2); v.z += l*(.20*(vn(w+31.)-.5)+.14*(vn(w2+57.)-.5)); v.y += l*(.22*(vn(w+73.)-.5)+.12*(vn(w2+91.)-.5)); }
  parts[s] = Part(j.pos+vec3f(0., off.x*j.hy, off.y*j.hz)+v*rnd(&r)*p.fdt, f32(j.sink)/FX*f32((j.box.z-j.box.x+1)*(j.box.w-j.box.y+1))*p.dx*p.dx/f32(j.count), v*(.94+.1*rnd(&r)), rnd(&r)*.02);
}
fn born(pos: vec3f, vel: vec3f, vol: f32) -> bool {
  let s = p.poolA+atomicAdd(&ctr[0], 1u)%p.poolB; if (parts[s].vol > 0.) { return false; } parts[s] = Part(pos, vol, vel, 0.); return true;
}
// water that went over an edge falls as particles; steep breaking water throws drops
@compute @workgroup_size(8,8) fn emit(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); var s = S[i]; let v1 = p.vp/(p.dx*p.dx); if (s.x < DRY && s.w <= 0.) { return; }
  var r = pcg(i*31u+p.seed*7919u); let G = Gs[i]; let at = p.org+(vec2f(id.xy)+.5)*p.dx;
  if (s.w > 0.) {
    var n = s.w/v1; var k = u32(n); if (rnd(&r) < fract(n) && k == 0u) { k = 1u; }
    var best = -1.; var bz = 0.; var bh = 0.; var d = vec2f(0.); var uf = vec2f(0.);
    for (var q = 0; q < 4; q++) {
      let o = array(vec2i(-1,0),vec2i(1,0),vec2i(0,-1),vec2i(0,1))[q]; let j = ix(c+o); let N = S[j]; let Gn = Gs[j]; var u = 0.;
      if (q == 0) { u = N.y; } else if (q == 1) { u = -s.y; } else if (q == 2) { u = N.z; } else { u = -s.z; }
      let f = u*N.x; if (Gn.x-G.x > .012 && f > best) { best = f; bz = Gn.x; bh = N.x; d = vec2f(-o); uf = vec2f(N.y, N.z); uf = select(uf*vec2f(.7,1.), uf*vec2f(1.,.7), q < 2); if (dot(uf, d) < u*.9) { uf += d*(u*.9-dot(uf, d)); } }
    }
    if (best <= 0.) { s.x += s.w; s.w = 0.; }                        // the edge is gone: back into the cell
    else { for (var q = 0u; q < min(k, 40u); q++) {
      let vol = min(p.vp, s.w*p.dx*p.dx); let e = uf*(.92+.16*rnd(&r)); let t = rnd(&r)*p.fdt; let side = vec2f(d.y, d.x)*(rnd(&r)-.5)*p.dx;
      if (!born(vec3f(at-d*p.dx*.5+side+e*t, bz+rnd(&r)*bh), vec3f(e+(rnd(&r)-.5)*.06, (rnd(&r)-.5)*.08), vol)) { break; } s.w = max(0., s.w-vol/(p.dx*p.dx)); } }
  }
  if (s.x > .0035 && G.y > 1. && at.x > .03) {
    let W = S[ix(c-vec2i(1,0))]; let O = S[ix(c-vec2i(0,1))]; let E = S[ix(c+vec2i(1,0))]; let N = S[ix(c+vec2i(0,1))];
    let rise = -((s.y*(s.x+E.x)-W.y*(W.x+s.x))+(s.z*(s.x+N.x)-O.z*(O.x+s.x)))*.5/p.dx; let v = vec2f(s.y+W.y, s.z+O.z)*.5; let sp = length(v);
    let st = max(abs(E.x+Gs[ix(c+vec2i(1,0))].x-W.x-Gs[ix(c-vec2i(1,0))].x), abs(N.x+Gs[ix(c+vec2i(0,1))].x-O.x-Gs[ix(c-vec2i(0,1))].x))*.5/p.dx;
    let k = max(0., rise-.20)*(.3+st)*min(sp, 1.3)*2.2; let vol = p.vp*(.06+.5*rnd(&r)*rnd(&r));
    if (rnd(&r) < k*p.fdt*8. && s.x > 3.*vol/(p.dx*p.dx)) {
      let a = rnd(&r)*6.283; let e = v*(.55+.6*rnd(&r))+vec2f(cos(a), sin(a))*.18*rnd(&r);
      if (born(vec3f(at, G.x+s.x+.002), vec3f(e, min(.18+rise*(.35+.8*rnd(&r)), .55+.45*rnd(&r))), vol)) { s.x -= vol/(p.dx*p.dx); }
    }
  }
  S[i] = s;
}
fn die(q: Part) { put(q.pos.xy, q.vol, q.vel.xy*.75); }
@compute @workgroup_size(64) fn fly(@builtin(global_invocation_id) id: vec3u) {
  var q = parts[id.x]; if (q.vol <= 0.) { return; }
  let n = u32(ceil(p.fdt/.004)); let h = p.fdt/f32(n); var r = pcg(id.x*13u+p.seed*104729u);
  for (var k = 0u; k < n; k++) {
    q.vel.z -= g*h; q.vel *= 1.-.25*h; var np = q.pos+q.vel*h; let hi = p.org+(vec2f(p.n)-1.)*p.dx;
    if (any(np.xy < p.org+p.dx) || any(np.xy > hi)) { q.vel = vec3f(-q.vel.xy*.2, q.vel.z); np = vec3f(clamp(q.pos.xy, p.org+p.dx, hi), np.z); }
    let c = vec2i(floor((np.xy-p.org)/p.dx)); let i = ix(c); let G = Gs[i]; let s = S[i];
    if (G.y < 5.) {                                                 // a house: bounce off the walls, run down the roof
      let a = un(oA[px(c)]); if (np.z < a.y && np.z > -a.z) { if (q.pos.z >= a.y-.006) { np.z = a.y+.0005; q.vel = vec3f(q.vel.xy*.8, abs(q.vel.z)*.15); } else { np = vec3f(q.pos.xy, np.z); q.vel = vec3f(-q.vel.xy*.2, q.vel.z*.8); } }
      q.pos = np; continue;
    }
    if (np.z < G.x-.006 && q.pos.z < G.x-.006) { np = vec3f(q.pos.xy, np.z); q.vel = vec3f(-q.vel.xy*.25, q.vel.z); q.pos = np; let j = ix(vec2i(floor((np.xy-p.org)/p.dx))); if (np.z < Gs[j].x+S[j].x) { die(q); q.vol = 0.; break; } continue; }
    q.pos = np;
    if (np.z < G.x+s.x+.0005) {
      let sp = length(q.vel); if (sp > .9 && rnd(&r) < .10 && q.age < 1.) { let a = rnd(&r)*6.283; q.pos.z = G.x+s.x+.003; q.vel = vec3f(q.vel.xy*.45+vec2f(cos(a), sin(a))*sp*.18*rnd(&r), -q.vel.z*(.10+.22*rnd(&r))); q.age = 1.; continue; }
      die(q); q.vol = 0.; break;
    }
  }
  q.age += p.fdt; if (q.vol > 0. && q.age > 5.) { die(q); q.vol = 0.; }
  parts[id.x] = q;
}`;
const APPLY = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage,read_write> S: array<vec4f>;
@group(0) @binding(2) var<storage,read_write> dep: array<i32>;
@group(0) @binding(4) var<storage,read> F: array<vec2u>;
@group(0) @binding(5) var<storage,read_write> Fo: array<vec2u>;
fn at(q: vec2f) -> vec4f { let i = vec2i(floor(q)); let f = fract(q); return mix(mix(un(F[px(i)]), un(F[px(i+vec2i(1,0))]), f.x), mix(un(F[px(i+vec2i(0,1))]), un(F[px(i+vec2i(1,1))]), f.x), f.y); }
@compute @workgroup_size(8,8) fn apply(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); var s = S[i]; let q = i*4u; let d = vec3f(f32(dep[q]), f32(dep[q+1u]), f32(dep[q+2u]))/FX; let land = f32(dep[q+3u])/FX;
  if (dep[q] != 0 || dep[q+3u] != 0) {
    let h = max(0., s.x+d.x); if (land > 0.) { let k = max(h, 1e-4); s.y = clamp((s.y*s.x+d.y)/k, -p.umax, p.umax); s.z = clamp((s.z*s.x+d.z)/k, -p.umax, p.umax); }
    s.x = h; S[i] = s; dep[q] = 0; dep[q+1u] = 0; dep[q+2u] = 0; dep[q+3u] = 0;
  }
  // silt, foam, churn and wetness of the ground
  let W = S[ix(c-vec2i(1,0))]; let O = S[ix(c-vec2i(0,1))]; let v = .5*vec2f(s.y+W.y, s.z+O.z); 
  let o = un(F[px(c)]); var f = at(vec2f(id.xy)-v*p.fdt/p.dx);
  let E = S[ix(c+vec2i(1,0))]; let N = S[ix(c+vec2i(0,1))]; let div = (s.y-W.y+s.z-O.z)/p.dx; let rot = abs((E.z-W.z)-(N.y-O.y))*.5/p.dx; let sp = length(v); let x = p.org.x+(f32(id.x)+.5)*p.dx;
  if (s.x < 3e-4) { f = vec4f(o.x, o.y*exp(-p.fdt*3.), 0., 0.); }
  let wetg = smoothstep(0., 7e-4, s.x); let soil = smoothstep(.02, .10, x);
  let br = max(0., -div-9.)*.30*min(sp, 1.)*smoothstep(.002, .01, s.x)+max(0., rot-22.)*.03*min(sp, 1.);
  let mud = f.x+p.fdt*soil*(1.-f.x)*min(sp*.055/max(s.x, .004), 14.);
  let turb = clamp(f.z*exp(-p.fdt*2.2)+p.fdt*(br*.9+land*260.), 0., 1.2);
  let foam = clamp(f.y*exp(-p.fdt*.8)+p.fdt*(max(0., turb-.20)*1.6+min(land*60., 8.))*max(0., .72-f.y), 0., 1.);
  Fo[px(c)] = pk(vec4f(clamp(mud, 0., 1.), foam, turb, max(o.w-p.fdt*.004, wetg)));
}`;
const SURF = COMMON + FLOW + /* wgsl */`
@group(0) @binding(1) var<storage,read> S: array<vec4f>;
@group(0) @binding(2) var<storage,read> Gs: array<vec4f>;
@group(0) @binding(3) var<storage,read_write> E: array<vec2f>;
@group(0) @binding(4) var<storage,read_write> R: array<vec4f>;
@group(0) @binding(5) var<storage,read_write> N: array<vec2u>;
@group(0) @binding(6) var<storage,read_write> B: array<vec4f>;
@group(0) @binding(7) var<storage,read> bed: array<f32>;
fn wet(i: u32) -> bool { return S[i].x > 4e-4 && Gs[i].y > 1. && (S[i].x > .005 || Gs[i].x-bed[i] < .006); }
@compute @workgroup_size(8,8) fn s1(@builtin(global_invocation_id) id: vec3u) {     // level, continued a little way under things and into dry ground
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); let G = Gs[i];
  if (wet(i)) { E[i] = vec2f(G.x+S[i].x, S[i].x); return; }
  if (G.y < 0. && S[i].x > 4e-4) { let h = min(S[i].x, -G.y*.97); E[i] = vec2f(G.x+h, h); return; }
  var a = 0.; var w = 0.;
  for (var y = -3; y <= 3; y++) { for (var x = -3; x <= 3; x++) { let j = ix(c+vec2i(x,y)); if (wet(j)) { let k = 1./f32(x*x+y*y); let e = Gs[j].x+S[j].x; a += k*e; w += k; } } }
  if (w > 0.) { var e = a/w; if (G.y > 1.) { e = min(e, G.x+S[i].x-.0002); } E[i] = vec2f(e, 0.); } else { E[i] = vec2f(-9., 0.); }
}
fn el(c: vec2i, d: f32) -> f32 { let e = E[ix(c)].x; return select(e, d, e < -5.); }
fn sm(c: vec2i, d: f32) -> f32 { return .25*el(c, d)+.125*(el(c+vec2i(1,0), d)+el(c-vec2i(1,0), d)+el(c+vec2i(0,1), d)+el(c-vec2i(0,1), d))+.0625*(el(c+vec2i(1,1), d)+el(c+vec2i(-1,1), d)+el(c+vec2i(1,-1), d)+el(c-vec2i(1,1), d)); }
@compute @workgroup_size(8,8) fn s2(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= p.n)) { return; }
  let c = vec2i(id.xy); let i = ix(c); let e = E[i]; let s = S[i]; let W = S[ix(c-vec2i(1,0))]; let O = S[ix(c-vec2i(0,1))]; let v = .5*vec2f(s.y+W.y, s.z+O.z);
  if (e.x < -5.) { R[i] = vec4f(Gs[i].x-.03, 0., 0., 0.); N[px(c)] = vec2u(0u); return; }
  let q = 1.; let dx = (sm(c+vec2i(1,0), e.x)-sm(c-vec2i(1,0), e.x))*.5/p.dx; let dy = (sm(c+vec2i(0,1), e.x)-sm(c-vec2i(0,1), e.x))*.5/p.dx; let m = sm(c, e.x);
  let lap = (sm(c+vec2i(1,0), e.x)+sm(c-vec2i(1,0), e.x)+sm(c+vec2i(0,1), e.x)+sm(c-vec2i(0,1), e.x)-4.*m)/(p.dx*p.dx);
  // a bore is one cell wide: spread it over a few so that it reads as a wave front and not as a crack
  let k = smoothstep(.22, .70, length(vec2f(dx, dy))); var sl = vec2f(dx, dy); var top = m;
  if (k > 0.) { let a = sm(c+vec2i(3,0), e.x); let b = sm(c-vec2i(3,0), e.x); let g1 = sm(c+vec2i(0,3), e.x); let h = sm(c-vec2i(0,3), e.x); sl = mix(sl, vec2f(a-b, g1-h)/(6.*p.dx), k*.8); top = mix(m, .4*m+.15*(a+b+g1+h), k*.6*smoothstep(.004, .012, e.y)); }
  R[i] = vec4f(top, e.y, v); N[px(c)] = pk(clamp(vec4f(sl, e.y, lap), vec4f(-6e4), vec4f(6e4)));
}
@compute @workgroup_size(8,8) fn pack(@builtin(global_invocation_id) id: vec3u) {     // half resolution copy for the rigid bodies
  let m = p.n/2u; if (any(id.xy >= m)) { return; } let c = vec2i(id.xy)*2; let i = ix(c); let s = S[i]; let G = Gs[i]; let W = S[ix(c-vec2i(1,0))]; let O = S[ix(c-vec2i(0,1))];
  B[id.x+id.y*m.x] = vec4f(head(s, G), s.x, .5*(s.y+W.y), .5*(s.z+O.z));
}`;
const RASTER = COMMON + /* wgsl */`
struct Body { pos: vec3f, kind: f32, q: vec4f, wet: vec4f, half: vec3f, tint: f32, vel: vec3f, mode: f32 };
@group(0) @binding(1) var<storage,read> bodies: array<Body>;
@group(0) @binding(2) var<storage,read> bed: array<f32>;
struct V { @builtin(position) p: vec4f, @location(0) w: vec2f, @location(1) @interpolate(flat) i: u32 };
fn rot(q: vec4f, v: vec3f) -> vec3f { let t = 2.*cross(q.xyz, v); return v+q.w*t+cross(q.xyz, t); }
fn ext(b: Body) -> vec3f { var h = b.half; if (b.mode > .1 && b.mode < .9) { h.y += .0014; } return max(h, vec3f(p.dx*.55)); }
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> V {
  let b = bodies[i]; let h = ext(b); let e = abs(rot(b.q, vec3f(1.,0.,0.)))*h.x+abs(rot(b.q, vec3f(0.,1.,0.)))*h.y+abs(rot(b.q, vec3f(0.,0.,1.)))*h.z;
  let k = vec2f(f32(v&1u), f32((v>>1u)&1u))*2.-1.; let w = b.pos.xy+k*(e.xy+p.dx); let u = (w-p.org)/(p.dx*vec2f(p.n))*2.-1.;
  return V(vec4f(u.x, -u.y, 0., select(1., -1., b.mode < 0.)), w, i);
}
struct O { @location(0) a: vec4f, @location(1) b: vec4f };
@fragment fn fs(v: V) -> O {
  let b = bodies[v.i]; let h = ext(b); let qi = vec4f(-b.q.xyz, b.q.w); let o = rot(qi, vec3f(v.w-b.pos.xy, 0.)); var d = rot(qi, vec3f(0.,0.,1.)); d = select(d, vec3f(1e-5), abs(d) < vec3f(1e-5));
  let t1 = (-h-o)/d; let t2 = (h-o)/d; let lo = min(t1, t2); let hi = max(t1, t2); let a = max(lo.x, max(lo.y, lo.z)); let z = min(hi.x, min(hi.y, hi.z)); if (a > z) { discard; }
  let zb = b.pos.z+a; let zt = b.pos.z+z; let g0 = bed[ix(vec2i(v.p.xy))]; let sp = length(b.vel.xy);
  if (b.mode > 1.5) { return O(vec4f(-10.), vec4f(b.vel.xy, 1., 0.)*b.tint); }                                    // thin things only slow the water down
  if (b.mode > .6 && b.mode < .9) { return O(vec4f(-10., zt, -zb, 1.), vec4f(0.)); }                               // brick over a wide opening
  if (b.mode > .5) { return O(vec4f(-10., zt, -zb, 0.), vec4f(b.vel.xy, 1., 1.)*30.); }                             // house
  var k = smoothstep(.028, .010, zb-g0)*(1.-smoothstep(.35, 1.1, length(b.vel))); if (b.mode > .1) { k = 1.; } return O(vec4f(mix(g0-.001, zt, k), -10., -10., 0.), vec4f(b.vel.xy, 1., 0.)*6.*k);
}`;

export const JET_MAX = 256;
/** descriptors of everything the water needs, for GPU.build */
export function waterPipes(gpu) {
  const P = { geom: gpu.compute(GEOM, 'geom'), vel: gpu.compute(STEP, 'vel'), hgt: gpu.compute(STEP, 'hgt'), apply: gpu.compute(APPLY, 'apply'), s1: gpu.compute(SURF, 's1'), s2: gpu.compute(SURF, 's2'), pack: gpu.compute(SURF, 'pack') };
  for (const e of ['sink', 'jet', 'emit', 'fly']) P[e] = gpu.compute(EMIT, e);
  const mod = gpu.module(RASTER, 'raster'), max = { color: { operation: 'max', srcFactor: 'one', dstFactor: 'one' }, alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' } }, add = { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } };
  P.raster = ({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: 'rgba16float', blend: max }, { format: 'rgba16float', blend: add }] }, primitive: { topology: 'triangle-strip' } });
  return P;
}
export class Water {
  constructor(gpu, bed, nx, ny, o, pipes) {
    const d = gpu.device; this.gpu = gpu; this.nx = nx; this.ny = ny; this.dx = SIZE[0] / nx; this.o = o; const n = this.n = nx * ny, C = GPUBufferUsage.COPY_SRC, T = GPUTextureUsage;
    this.umax = 3.4; this.dtMax = .25 * this.dx / this.umax; this.vp = o.vp; this.frame = 0;
    this.U = gpu.uniform(64); this.S0 = gpu.storage(n * 16); this.S1 = gpu.storage(n * 16); this.G = gpu.storage(n * 16); this.bed = gpu.storage(n * 4, bed); this.dep = gpu.storage(n * 16); this.ctr = gpu.storage(16);
    this.parts = gpu.storage((o.poolA + o.poolB) * 32); this.jets = gpu.storage(JET_MAX * 64); this.E = gpu.storage(n * 8); this.R = gpu.storage(n * 16);
    this.mx = nx >> 1; this.my = ny >> 1; this.B = gpu.storage(this.mx * this.my * 16);
    const tex = (f, u) => gpu.texture([nx, ny], f, u | T.TEXTURE_BINDING);
    this.oA = tex('rgba16float', T.RENDER_ATTACHMENT | T.COPY_SRC); this.oB = tex('rgba16float', T.RENDER_ATTACHMENT | T.COPY_SRC); this.F = tex('rgba16float', T.COPY_DST); this.N = tex('rgba16float', T.COPY_DST);
    this.row = Math.ceil(nx / 32) * 32; const pic = () => gpu.storage(this.row * ny * 8); this.bA = pic(); this.bB = pic(); this.bF = [pic(), pic()]; this.bN = pic();
    this.vA = this.oA.createView(); this.vB = this.oB.createView(); this.vF = this.F.createView(); this.vN = this.N.createView();
    const P = this.P = pipes;
    const U = this.U, b = (p, r) => gpu.bind(P[p], { 0: U, ...r });
    this.g = {
      geom: b('geom', { 1: this.G, 2: this.bed, 3: this.bA, 4: this.bB }), vel: b('vel', { 1: this.S0, 2: this.S1, 3: this.G }), hgt: b('hgt', { 1: this.S1, 2: this.S0, 3: this.G }),
      sink: b('sink', { 4: this.dep, 6: this.jets }), jet: b('jet', { 2: this.G, 3: this.parts, 4: this.dep, 6: this.jets }), emit: b('emit', { 1: this.S0, 2: this.G, 3: this.parts, 5: this.ctr }), fly: b('fly', { 1: this.S0, 2: this.G, 3: this.parts, 4: this.dep, 7: this.bA }),
      apply: [0, 1].map(k => b('apply', { 1: this.S0, 2: this.dep, 4: this.bF[k], 5: this.bF[1 - k] })), s1: b('s1', { 1: this.S0, 2: this.G, 3: this.E, 7: this.bed }), s2: b('s2', { 1: this.S0, 2: this.G, 3: this.E, 4: this.R, 5: this.bN }), pack: b('pack', { 1: this.S0, 2: this.G, 6: this.B }) };
    this.u = new ArrayBuffer(64); this.uf = new Float32Array(this.u); this.ui = new Uint32Array(this.u);
    this.field = new Float32Array(this.mx * this.my * 4); this.hasField = false; this.epoch = 0;
    this.stage = [0, 1, 2].map(() => ({ b: d.createBuffer({ size: this.mx * this.my * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), busy: false }));
    this.jd = new ArrayBuffer(JET_MAX * 64); this.jf = new Float32Array(this.jd); this.ju = new Uint32Array(this.jd); this.ji = new Int32Array(this.jd); this.cur = 0; this.ringA = 0; this.bedData = bed;
  }
  setBodies(buf) { this.g.raster = this.gpu.bind(this.P.raster, { 0: this.U, 1: buf, 2: this.bed }); }
  /** fill the pond to `level`; everything else dry */
  reset(level, keepWet = false) {
    const { nx, ny, dx, bedData } = this, S = new Float32Array(this.n * 4), q = this.gpu.q; let V = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const x = ORG[0] + (i + .5) * dx, k = i + j * nx; if (x < -.0145 - dx / 2) { const h = Math.max(0, level - bedData[k]); S[k * 4] = h; V += h; } }
    this.volume = V * dx * dx; q.writeBuffer(this.S0, 0, S); q.writeBuffer(this.S1, 0, S);
    const e = this.gpu.device.createCommandEncoder(); e.clearBuffer(this.parts); e.clearBuffer(this.dep); e.clearBuffer(this.ctr); q.submit([e.finish()]);
    if (!keepWet) { const w = this.row, h = new Uint16Array(w * ny * 4); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (S[(j * nx + i) * 4] > 0) { const k = (j * w + i) * 4; h[k] = 0x2c00; h[k + 3] = 0x3c00; } for (const b of this.bF) q.writeBuffer(b, 0, h); q.writeTexture({ texture: this.F }, h, { bytesPerRow: w * 8 }, [nx, ny]); }      // silt 0.25 in the pond
    this.epoch++; this.hasField = false; this.ringA = 0;
  }
  /** jets: [{x,y,z,hy,hz,vx,vy,vz,n,spread}] n = particles this frame */
  encode(enc, dt, jets, nbody, time) {
    const { P, g, U, nx, ny } = this, f = this.uf, u = this.ui, steps = dt > 0 ? Math.max(1, Math.ceil(dt / this.dtMax)) : 0, wx = Math.ceil(nx / 8), wy = Math.ceil(ny / 8); let count = 0;
    let want = 0; for (const j of jets) want += j.n; const thick = Math.max(1, want / (this.o.poolA * Math.max(dt, .001) / .17)); if (thick > 1) for (const j of jets) j.n /= thick;      // a lot of water: fewer, bigger drops
    jets.slice(0, JET_MAX).forEach((j, k) => {
      const o = k * 16, lo = Math.floor((j.y - j.hy - .004 - ORG[1]) / this.dx), hi = Math.floor((j.y + j.hy + .004 - ORG[1]) / this.dx), xa = Math.floor((-.075 - ORG[0]) / this.dx), xb = Math.floor((-.022 - ORG[0]) / this.dx), cx = xb - xa + 1;
      this.jf.set([j.x, j.y, j.z, j.hy, j.vx, j.vy, j.vz, j.hz], o); this.ju[o + 8] = (this.ringA + count) % this.o.poolA; const cnt = Math.max(1, Math.round(j.n)); this.ju[o + 9] = cnt; this.ji[o + 10] = Math.round(j.n * thick * this.vp / (this.dx * this.dx) * 1e7 / (cx * (hi - lo + 1))); this.jf[o + 11] = j.spread; this.ji.set([xa, lo, xb, hi], o + 12); count += cnt;
    });
    this.ringA = (this.ringA + count) % this.o.poolA; const nj = Math.min(jets.length, JET_MAX);
    u[0] = nx; u[1] = ny; f[2] = this.dx; f[3] = steps ? dt / steps : 0; f[4] = ORG[0]; f[5] = ORG[1]; f[6] = time; f[7] = dt; u[8] = nj; f[9] = this.vp; u[10] = this.o.poolA; u[11] = this.o.poolB; u[12] = this.frame++; f[13] = this.umax; u[14] = steps;
    this.gpu.q.writeBuffer(U, 0, this.u); if (nj) this.gpu.q.writeBuffer(this.jets, 0, this.jd, 0, nj * 64);
    const r = enc.beginRenderPass({ colorAttachments: [{ view: this.vA, loadOp: 'clear', storeOp: 'store', clearValue: [-10, -10, -10, 0] }, { view: this.vB, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    r.setPipeline(P.raster); r.setBindGroup(0, g.raster); r.draw(4, nbody); r.end();
    const pic = b => ({ buffer: b, bytesPerRow: this.row * 8 }), all = [nx, ny]; enc.copyTextureToBuffer({ texture: this.oA }, pic(this.bA), all); enc.copyTextureToBuffer({ texture: this.oB }, pic(this.bB), all);
    const c = enc.beginComputePass(this.ts ? { timestampWrites: this.ts } : undefined), run = (k, x = wx, y = wy, b = g[k]) => { c.setPipeline(P[k]); c.setBindGroup(0, b); c.dispatchWorkgroups(x, y); };
    run('geom');
    if (steps) {
      if (nj) { run('sink', nj, 1); if (count) run('jet', Math.ceil(count / 64), 1); }
      for (let k = 0; k < steps; k++) { run('vel'); run('hgt'); }
      run('emit'); run('fly', Math.ceil((this.o.poolA + this.o.poolB) / 64), 1); run('apply', wx, wy, g.apply[this.cur]); this.cur = 1 - this.cur;
    }
    run('s1'); run('s2'); run('pack', Math.ceil(this.mx / 8), Math.ceil(this.my / 8)); c.end(); this.steps = steps; enc.copyBufferToTexture(pic(this.bN), { texture: this.N }, all); if (steps) enc.copyBufferToTexture(pic(this.bF[this.cur]), { texture: this.F }, all);
    const st = this.stage.find(s => !s.busy); this.pend = null;
    if (st) { enc.copyBufferToBuffer(this.B, 0, st.b, 0, st.b.size); st.busy = true; this.pend = { st, epoch: this.epoch }; }
  }
  afterSubmit() {
    const p = this.pend; if (!p) return;
    p.st.b.mapAsync(GPUMapMode.READ).then(() => { if (p.epoch === this.epoch) { this.field.set(new Float32Array(p.st.b.getMappedRange())); this.hasField = true; } p.st.b.unmap(); p.st.busy = false; }, () => { p.st.busy = false; });
  }
  /** full audit of the volume, litres. Slow, for tests */
  async audit() {
    const d = this.gpu.device, e = d.createCommandEncoder(), m = (b) => { const s = d.createBuffer({ size: b.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); e.copyBufferToBuffer(b, 0, s, 0, b.size); return s; };
    const a = m(this.S0), b = m(this.parts); d.queue.submit([e.finish()]); await Promise.all([a, b].map(x => x.mapAsync(GPUMapMode.READ)));
    const S = new Float32Array(a.getMappedRange()), Q = new Float32Array(b.getMappedRange()); let h = 0, w = 0, v = 0, n = 0, bad = 0, um = 0, pond = 0, pit = 0;
    for (let k = 0; k < this.n; k++) { h += S[k * 4]; w += S[k * 4 + 3]; if (!(S[k * 4] >= 0)) bad++; um = Math.max(um, Math.abs(S[k * 4 + 1]), Math.abs(S[k * 4 + 2])); const x = ORG[0] + (k % this.nx + .5) * this.dx; if (x < 0) pond += S[k * 4]; if (x > 2.15) pit += S[k * 4]; }
    for (let k = 0; k < Q.length; k += 8) if (Q[k + 3] > 0) { v += Q[k + 3]; n++; }
    a.destroy(); b.destroy(); const c = this.dx * this.dx * 1000; return { cells: h * c, falling: w * c, parts: v * 1000, total: (h + w) * c + v * 1000, start: this.volume * 1000, alive: n, bad, umax: um, pond: pond * c, pit: pit * c };
  }
  destroy() { for (const k of ['U', 'S0', 'S1', 'G', 'bed', 'dep', 'ctr', 'parts', 'jets', 'E', 'R', 'B', 'oA', 'oB', 'N', 'F', 'bA', 'bB', 'bN']) this[k].destroy(); this.bF.forEach(b => b.destroy()); this.stage.forEach(s => s.b.destroy()); }
}
