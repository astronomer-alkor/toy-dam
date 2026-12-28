// All drawing code (WGSL). Colours are linear, lengths are metres.
export const CAM = /* wgsl */`
struct Cam { vp: mat4x4f, sun0: mat4x4f, sun1: mat4x4f, eye: vec3f, time: f32, sun: vec3f, flags: f32, res: vec4f, box: vec4f, fwd: vec3f, dx: f32, right: vec3f, tx: f32, up: vec3f, ty: f32, grid: vec4f, misc: vec4f };   // grid: cells per row, -, shadow texels; misc: drop size, focus, near, far
@group(0) @binding(0) var<uniform> C: Cam;`;
export const SCENE = CAM + /* wgsl */`
@group(0) @binding(1) var nz3: texture_3d<f32>;
@group(0) @binding(2) var rep: sampler;
@group(0) @binding(3) var lin: sampler;
@group(0) @binding(4) var cmp: sampler_comparison;
@group(0) @binding(5) var sh0: texture_depth_2d;
@group(0) @binding(6) var sh1: texture_depth_2d;
@group(0) @binding(7) var env: texture_cube<f32>;
@group(0) @binding(8) var tN: texture_2d<f32>;      // water: slope, depth, curvature
@group(0) @binding(9) var tF: texture_2d<f32>;      // silt, foam, churn, wet
@group(0) @binding(10) var tG: texture_2d<f32>;     // ground: slope, road, height
@group(0) @binding(11) var rip: texture_2d<f32>;    // ripple slopes
const PI = 3.14159265; const SUN = vec3f(6.6, 5.75, 4.55);
fn n3(p: vec3f) -> vec4f { return textureSample(nz3, rep, p); }
fn ss(a: f32, b: f32, x: f32) -> f32 { return smoothstep(a, b, x); }
fn hs(q: vec2f) -> f32 { let a = fract(q*vec2f(.1031, .1030)); let d = dot(a, a.yx+33.33); return fract((a.x+d)*(a.y+d)*17.3); }
fn vs2(q: vec2f) -> f32 { let i = floor(q); let f = fract(q); let u = f*f*(3.-2.*f); return mix(mix(hs(i), hs(i+vec2f(1.,0.)), u.x), mix(hs(i+vec2f(0.,1.)), hs(i+vec2f(1.,1.)), u.x), u.y); }
fn sky(d: vec3f) -> vec3f {
  let z = max(d.z, 0.); var c = mix(vec3f(.62, .74, .88), vec3f(.13, .27, .60), pow(z, .55))*1.25; let q = d.xy/(z+.18);
  let w = .5+(vs2(q*.9+vec2f(739., 1256.3))*.44+vs2(q*2.1+31.)*.33+vs2(q*4.9+3.)*.23-.5)*.92; c = mix(c, vec3f(1.55, 1.50, 1.42), ss(.50, .66, w)*ss(.0, .25, z)*.85);
  let s = max(dot(d, C.sun), 0.); c += vec3f(1., .86, .62)*(pow(s, 6.)*.35+pow(s, 60.)*.9); return mix(c, vec3f(.22, .20, .15), ss(.02, -.08, d.z));
}
fn envd(n: vec3f) -> vec3f { if (C.flags > .5) { return mix(vec3f(.16, .15, .11), vec3f(.55, .66, .85), n.z*.5+.5); } return textureSampleLevel(env, lin, n, 4.6).rgb*mix(.75, 1., n.z*.5+.5)+vec3f(.26,.19,.12)*SUN*.075*(1.-n.z); }
fn envs(r: vec3f, rough: f32) -> vec3f { if (C.flags > .5) { return vec3f(.4); } return textureSampleLevel(env, lin, r, rough*5.5).rgb; }
fn shadow(p: vec3f, n: vec3f) -> f32 {
  var q = C.sun0*vec4f(p+n*.0025, 1.); var uv = q.xy*vec2f(.5, -.5)+.5;
  if (all(abs(q.xy) < vec2f(.985)) && C.flags < .5) { var s = 0.; for (var i = 0; i < 5; i++) { let o = array(vec2f(0.,0.), vec2f(.9,.35), vec2f(-.35,.9), vec2f(-.9,-.35), vec2f(.35,-.9))[i]; s += textureSampleCompareLevel(sh0, cmp, uv+o*C.grid.z, q.z-.0006); }
    q = C.sun1*vec4f(p, 1.); uv = q.xy*vec2f(.5, -.5)+.5; return min(s*.2, textureSampleCompareLevel(sh1, cmp, uv, q.z-.002)); }
  q = C.sun1*vec4f(p+n*.02, 1.); uv = q.xy*vec2f(.5, -.5)+.5; if (any(abs(q.xy) > vec2f(.99))) { return 1.; } var s = 0.; for (var i = 0; i < 4; i++) { let o = array(vec2f(.7,.2), vec2f(-.2,.7), vec2f(-.7,-.2), vec2f(.2,-.7))[i]; s += textureSampleCompareLevel(sh1, cmp, uv+o*C.grid.w, q.z-.0015); } return s*.25;
}
struct Surf { alb: vec3f, rough: f32, metal: f32, h: f32, tr: f32, f0: f32 };
struct Out { @location(0) c: vec4f, @location(1) amb: f32 };
fn bump(p: vec3f, n: vec3f, h: f32) -> vec3f { let a = dpdx(p); let b = dpdy(p); let r1 = cross(b, n); let r2 = cross(n, a); let d = dot(a, r1); let g = (dpdx(h)*r1+dpdy(h)*r2)*sign(d); return normalize(abs(d)*n-g+n*1e-12); }
fn light(p: vec3f, n0: vec3f, s: Surf, sun: f32) -> Out {
  let V = normalize(C.eye-p); let n = n0; let L = C.sun; let nl = dot(n, L); let nv = max(dot(n, V), .03); let H = normalize(L+V); let nh = max(dot(n, H), 0.); let a = max(s.rough*s.rough, .003); let a2 = a*a;
  let f0 = mix(vec3f(s.f0), s.alb, s.metal); let F = f0+(1.-f0)*pow(1.-max(dot(V, H), 0.), 5.); let dd = nh*nh*(a2-1.)+1.; let D = a2/(PI*dd*dd); let G = .5/(max(nl, 0.)*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(max(nl, 0.)*max(nl, 0.)*(1.-a2)+a2)+1e-4);
  let df = s.alb*(1.-s.metal); var c = SUN*sun*(max(nl, 0.)*(df/PI*1.15+min(D*G, 40.)*F)+df*s.tr*max(-nl, 0.)*.32);
  let Fe = f0+(max(vec3f(1.-s.rough), f0)-f0)*pow(1.-nv, 5.); let am = envd(n)*df*1.35+envs(reflect(-V, n), s.rough)*Fe*(1.-.6*s.rough);
  c += am; return Out(vec4f(c, 1.), dot(am, vec3f(1.))/max(dot(c, vec3f(1.)), 1e-4));
}
const MUD = vec3f(.200, .135, .078); const DUST = vec3f(.27, .195, .125);
fn wetten(s: Surf, w: f32, por: f32, md: f32) -> Surf { var r = s; r.alb = mix(r.alb, MUD, md*w); r.alb *= mix(1., 1.-.5*por, w); r.rough = mix(r.rough, mix(.28, .46, por), w); r.h *= 1.-.4*w; r.f0 = mix(r.f0, .035, w*(1.-s.metal)); return r; }
`;
// one vertex shader for everything: the first instance says what is drawn
export const INST = 1 << 20, STILL = 1 << 21, LAWN_V = 1 << 24;
const BODY = /* wgsl */`
const INST = 1048576u; const STILL = 2097152u;
struct Body { pos: vec3f, kind: f32, q: vec4f, wet: vec4f, half: vec3f, tint: f32, vel: vec3f, mode: f32 };
fn rot(q: vec4f, v: vec3f) -> vec3f { let t = 2.*cross(q.xyz, v); return v+q.w*t+cross(q.xyz, t); }`;
export const OBJECTS = SCENE + BODY + /* wgsl */`
struct Inst { pos: vec3f, s: f32, yaw: f32, tx: f32, ty: f32, rnd: f32 };
@group(1) @binding(0) var<storage,read> bodies: array<Body>;
@group(1) @binding(1) var<storage,read> insts: array<Inst>;
@group(1) @binding(2) var<storage,read> silt: array<vec2u>;      // last number: wetness of the ground
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) c: vec4f, @location(3) g: vec4f };
struct V { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) c: vec4f, @location(3) g: vec3f, @location(4) @interpolate(flat) m: u32, @location(5) x: f32, @location(6) wl: f32, @location(7) lz: f32 };
fn mk(w: vec3f, n: vec3f, v: VI) -> V { var o: V; o.pos = C.vp*vec4f(w, 1.); o.w = w; o.n = n; o.c = vec4f(v.c.rgb*v.c.rgb, v.c.a); o.g = v.g.xyz; o.x = v.g.w; o.m = u32(v.n.w*127.+.5); o.wl = -1.; o.lz = v.p.z; return o; }
fn body(v: VI, i: u32) -> V {
  let b = bodies[i]; let brick = b.kind > 9.5; var o = mk(b.pos+rot(b.q, v.p-vec3f(0., 0., select(b.kind, 0., brick))), rot(b.q, v.n.xyz), v); o.lz += .1; let u = clamp(v.p.xy/max(b.half.xy, vec2f(.004))*.5+.5, vec2f(0.), vec2f(1.)); o.wl = mix(mix(b.wet.x, b.wet.y, u.x), mix(b.wet.z, b.wet.w, u.x), u.y)+.1;
  if (brick) { o.lz += .1; o.wl += .1; let r = fract(sin(f32(i)*12.99)*4375.5); o.c = vec4f(o.c.rgb*(.72+.56*r)*vec3f(1., .96+.1*fract(r*7.), .94+.14*fract(r*13.)), o.c.a); o.g += vec3f(r, fract(r*5.), fract(r*9.)); } return o;
}
fn still(v: VI) -> V { var o = mk(v.p, v.n.xyz, v); o.wl = -3.; return o; }
fn inst(v: VI, i: u32) -> V {
  let b = insts[i]; let c = cos(b.yaw); let s = sin(b.yaw); var p = v.p*b.s; var n = v.n.xyz; p += vec3f(p.z*b.tx, p.z*b.ty, 0.); let g = v.n.w*127. > 15.5;
  if (g) { let k = p.z*p.z*(1.4+sin(C.time*1.7+b.pos.x*5.+b.pos.y*3.)*.8); p.x += k*.9; }
  p = vec3f(c*p.x-s*p.y, s*p.x+c*p.y, p.z); n = vec3f(c*n.x-s*n.y, s*n.x+c*n.y, n.z); var o = mk(b.pos+p, n, v); o.g = p*3.+b.rnd; o.x = b.rnd;
  if (!g) { let q = vec2i(floor((b.pos.xy-C.box.xy)/C.dx)); let N = vec2i(C.box.zw/C.dx+.5); o.wl = 0.; if (all(q >= vec2i(0)) && all(q < N)) { o.wl = unpack2x16float(silt[q.x+q.y*((N.x+31)/32*32)].y).y; } } return o;
}
@vertex fn vs(v: VI, @builtin(instance_index) i: u32) -> V { if (i >= STILL) { return still(v); } if (i >= INST) { return inst(v, i-INST); } return body(v, i); }
@fragment fn fs(v: V) -> Out {
  var n = normalize(v.n); let m = v.m; var s = Surf(v.c.rgb, .7, 0., 0., 0., .04); let g = v.g; let V0 = normalize(C.eye-v.w); if (dot(n, V0) < 0. && (m == 10u || m == 11u || m == 13u || m == 16u)) { n = -n; }
  let gx = dpdx(g); let gy = dpdy(g); let a = n3(g*vec3f(3.1, 26., 26.)); let b = n3(g*8.3); let c = n3(g*31.);                      // grain along the board; blotches; fine
  switch (m) {
    case 0u: { let wear = ss(.60, .66, b.r*.62+a.g*.24+c.r*.16); s.alb = mix(s.alb*(.80+.4*b.a), mix(vec3f(.25,.17,.10), vec3f(.42,.31,.20), a.r), wear); s.rough = mix(.55, .8, wear); s.h = (a.r*.5+(1.-wear)*.7)*.00022; }
    case 1u: { s.alb *= .50+a.r*1.0; s.rough = .78; s.h = a.r*.0004; }
    case 2u: { s.alb *= .48+a.r*1.05; s.alb = mix(s.alb, vec3f(.15,.17,.09), ss(.58, .72, b.r)*.35); s.rough = .82; s.h = a.r*.0004; }
    case 3u: { s.alb *= .78+.44*b.r; s.rough = .88; s.h = c.g*.0006+b.r*.0004; }
    case 4u: { s.alb = vec3f(.012,.014,.016); s.rough = .06; s.f0 = .06; s.h = b.r*.00005; }
    case 5u: { s.alb *= .58+.85*b.r; s.alb = mix(s.alb, vec3f(.50,.36,.25), ss(.60, .72, c.g)*.6); s.alb = mix(s.alb, vec3f(.42,.36,.29), ss(.60, .72, textureSampleGrad(nz3, rep, g*17., gx*17., gy*17.).a)*.55); s.rough = .9; s.h = c.r*.0009+c.g*.0003; }
    case 6u: { s.alb *= .7+.6*c.r; s.rough = .95; s.h = c.g*.0011; }
    case 7u: { let w = ss(-.05, .05, v.x); let chip = ss(.66, .69, c.r*.6+b.r*.4)*(1.-w); s.alb = mix(mix(s.alb, vec3f(.45,.42,.38), ss(.55, .9, b.r)*.2), vec3f(.42,.42,.43), chip); s.alb = mix(s.alb, vec3f(.015,.019,.023), w); s.rough = mix(.30, .07, w); s.f0 = .055; s.h = (1.-chip)*.0001; }
    case 9u: { s.alb = mix(s.alb, vec3f(.20,.10,.05), ss(.52, .66, b.r)*.7); s.rough = .42; s.metal = .5; s.h = c.r*.0002; }
    case 10u: { s.rough = .5; s.tr = 1.; s.alb *= .9+.3*c.r; }
    case 11u: { s.rough = .6; s.tr = .6; }
    case 12u: { s.alb *= .4+1.2*textureSampleGrad(nz3, rep, g*vec3f(6.,20.,20.), gx*vec3f(6.,20.,20.), gy*vec3f(6.,20.,20.)).r; s.rough = .92; s.h = a.r*.0012; }
    case 13u: { s.rough = .85; s.tr = .5; }
    case 14u: { s.rough = .15; }
    case 15u: { let r = v.x; s.alb = select(select(select(select(vec3f(.30,.22,.14), vec3f(.42,.33,.23), r > .3), vec3f(.24,.19,.14), r > .55), vec3f(.48,.44,.38), r > .72), vec3f(.60,.56,.50), r > .9)*(.7+.6*c.r); s.rough = .85; s.h = c.r*.0006; }
    case 16u: { let u = v.c.g; let q = v.c.r*.7+v.x*.3; var k = mix(vec3f(.060,.125,.018), vec3f(.115,.185,.032), ss(0., .5, q)); k = mix(k, vec3f(.20,.23,.06), ss(.5, .8, q)); k = mix(k, vec3f(.40,.32,.15), ss(.86, .96, q)); s.alb = mix(k*(.35+.75*u), vec3f(.36,.30,.13), ss(.86, 1., u)*.5); s.rough = .45; s.tr = 1.2; }
    case 17u: { let w = textureSampleGrad(nz3, rep, g*vec3f(.8,9.,9.), gx*vec3f(.8,9.,9.), gy*vec3f(.8,9.,9.)); s.alb *= .45+1.1*w.r; s.rough = .85; s.h = w.r*.002; }
    default: { s.rough = .75; s.h = c.r*.0002; }
  }
  if (m < 15u && v.wl > -2.) {                                                                     // dust, then water
    let d = (.10+.24*max(n.z, 0.))*ss(.42, .75, b.a+.2*c.r)+.65*ss(.122, .1, v.lz+(b.r-.5)*.03); s.alb = mix(s.alb, DUST, clamp(d, 0., .8)*select(1., .3, m == 10u || m == 11u)); s.rough = mix(s.rough, .95, d*.6);
    let w = ss(-.004, .004, v.wl-v.lz+(b.r-.5)*.012)*f32(v.wl > -.4); s = wetten(s, w, select(.8, .2, m == 4u || m == 7u || m == 9u), ss(.45, .7, b.r)*.55);
  } else if (m == 15u) { s = wetten(s, v.wl, .7, .25); }
  n = bump(v.w, n, s.h);
  let ng = normalize(v.n); return light(v.w, n, s, shadow(v.w, ng)*max(ss(-.02, .14, dot(ng, C.sun)), f32(s.tr > 0.)));
}
`;
export const SHADOW = CAM + BODY + /* wgsl */`
struct Inst { pos: vec3f, s: f32, yaw: f32, tx: f32, ty: f32, rnd: f32 };
@group(1) @binding(0) var<storage,read> bodies: array<Body>;
@group(1) @binding(1) var<storage,read> insts: array<Inst>;
@group(1) @binding(2) var<storage,read> bed: array<f32>;
@vertex fn vs(@location(0) p: vec3f, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  if (i >= STILL) { return C.sun1*vec4f(p, 1.); }
  if (i >= INST) { let b = insts[i-INST]; let c = cos(b.yaw); let s = sin(b.yaw); let q = p*b.s; return C.sun0*vec4f(b.pos+vec3f(c*q.x-s*q.y, s*q.x+c*q.y, q.z), 1.); }
  let b = bodies[i]; return C.sun0*vec4f(b.pos+rot(b.q, p-vec3f(0., 0., select(b.kind, 0., b.kind > 9.5))), 1.);
}
@vertex fn soil(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { let n = u32(C.grid.x); let x = f32(i%n); let y = f32(i/n); return C.sun0*vec4f(C.box.x+(x+.5)*C.dx, C.box.y+(y+.5)*C.dx, bed[i], 1.); }
`;
export const SOIL = SCENE + /* wgsl */`
@group(1) @binding(0) var<storage,read> bed: array<f32>;
struct V { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) n: vec3f, @location(2) road: f32 };
@group(1) @binding(1) var<storage,read> geo: array<u32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  if (i >= 16777216u) { let k = (i-16777216u)*7u; let w = vec3f(bitcast<f32>(geo[k]), bitcast<f32>(geo[k+1u]), bitcast<f32>(geo[k+2u])); return V(C.vp*vec4f(w, 1.), w, unpack4x8snorm(geo[k+3u]).xyz, 0.); }      // lawn
  let n = u32(C.grid.x); let x = f32(i%n); let y = f32(i/n); let w = vec3f(C.box.x+(x+.5)*C.dx, C.box.y+(y+.5)*C.dx, bed[i]); return V(C.vp*vec4f(w, 1.), w, vec3f(0.), 0.);
}
@fragment fn fs(v: V) -> Out {
  let uv = (v.w.xy-C.box.xy)/C.box.zw; let inn = dot(v.n, v.n) < .1; var n = normalize(v.n+vec3f(0.,0.,1e-6)); var f = vec4f(0.); var wa = vec4f(0.); var road = 0.;
  if (inn) { let q = textureSampleLevel(tG, lin, uv, 0.); n = normalize(vec3f(-q.xy, 1.)); road = q.z; f = textureSampleLevel(tF, lin, uv, 0.); wa = textureSampleLevel(tN, lin, uv, 0.); }
  let p = v.w; let a = n3(p*2.3); let b = n3(p*9.1+.3); let c = n3(p*37.); let d = n3(p*3.7+.7);
  var s = Surf(vec3f(0.), .95, 0., 0., 0., .03); s.alb = mix(vec3f(.200,.140,.086), vec3f(.330,.246,.160), ss(.36, .66, a.r)); s.alb = mix(s.alb, vec3f(.255,.198,.138), ss(.4, .6, d.a)*.45); s.alb *= .60+.8*b.r; s.alb *= .62+.76*c.r; s.alb = mix(s.alb, vec3f(.46,.40,.32), ss(.70, .76, c.g)*.6);
  s.alb = mix(s.alb, vec3f(.34,.262,.178)*(.7+.6*b.r), road*.55);
  let steep = 1.-n.z; s.alb *= mix(1., .82+.36*n3(vec3f(p.xy*6., p.z*1.2)).r, ss(.1, .4, steep));
  let gr = ss(.17, .27, p.z+(a.r-.5)*.10)*ss(.45, .2, steep); s.alb = mix(s.alb, vec3f(.050,.075,.022)*(.6+.9*b.r), gr*.85);
  s.h = b.r*.0042*(1.-.6*road)+c.r*.0016+b.g*.0012; let lines = sin((p.y-.03-.035*sin(1.7*p.x+.4))*150.+2.*a.r); s.h += road*lines*.0005;
  let w = ss(.35, .62, f.a+(b.r-.5)*.5); s = wetten(s, w, 1., .15); s.rough = mix(s.rough, .30+.25*c.r, w*.8);
  let nn = bump(p, n, s.h); var sun = shadow(p, n)*ss(-.02, .14, dot(n, C.sun));
  let r1 = textureSample(rip, rep, p.xy*3.1+C.time*vec2f(.021,.013)).z; let r2 = textureSample(rip, rep, p.xy*2.6-C.time*vec2f(.017,-.019)+.4).z;
  if (wa.z > .002) { let e = clamp(1./(1.+clamp(wa.w*wa.z*1.1, -.62, 3.)), .35, 2.6); let web = pow(1.-abs(r1+r2-1.)*1.0, 10.)*1.9; let k = ss(.01, .10, wa.z)*(1.-f.x); sun *= e*mix(1., .55+web, k); }
  return light(p, nn, s, sun);
}
struct SK { @builtin(position) p: vec4f, @location(0) d: vec3f };
@vertex fn vsky(@builtin(vertex_index) i: u32) -> SK { let q = vec2f(f32((i<<1u)&2u), f32(i&2u))*2.-1.; let a = C.fwd+C.right*q.x*C.tx+C.up*q.y*C.ty; return SK(vec4f(q, 1., 1.), a); }
@fragment fn fsky(v: SK) -> Out { return Out(vec4f(sky(normalize(v.d)), 1.), 0.); }
`;
export const FULL = /* wgsl */`
struct FV { @builtin(position) p: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) k: u32 };      // k: which of two variants, from the first instance
@vertex fn full(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> FV { let q = vec2f(f32((i<<1u)&2u), f32(i&2u)); return FV(vec4f(q*2.-1., 0., 1.), vec2f(q.x, 1.-q.y), k); }`;
export const LINZ = CAM + FULL + /* wgsl */`
@group(0) @binding(1) var dm: texture_depth_multisampled_2d;
@fragment fn fs(v: FV) -> @location(0) f32 { let c = vec2i(v.p.xy); let z = min(textureLoad(dm, c, 0), textureLoad(dm, c, 2)); let n = C.misc.z; let f = C.misc.w; return n*f/(f-z*(f-n)); }`;
const RAY = /* wgsl */`
fn ray(uv: vec2f) -> vec3f { return C.fwd+C.right*(uv.x*2.-1.)*C.tx+C.up*(1.-uv.y*2.)*C.ty; }
fn proj(p: vec3f) -> vec3f { let d = p-C.eye; let z = dot(d, C.fwd); return vec3f(vec2f(dot(d, C.right)/(z*C.tx), -dot(d, C.up)/(z*C.ty))*.5+.5, z); }`;
export const AO = CAM + FULL + RAY + /* wgsl */`
@group(0) @binding(1) var zt: texture_2d<f32>;
fn at(uv: vec2f) -> vec3f { let s = vec2f(textureDimensions(zt)); return C.eye+ray(uv)*textureLoad(zt, vec2i(clamp(uv, vec2f(0.), vec2f(.9999))*s), 0).r; }
@fragment fn fs(v: FV) -> @location(0) f32 {
  let p = at(v.uv); let z = dot(p-C.eye, C.fwd); if (z > 9.) { return 1.; } let e = C.res.zw*1.5; let px = at(v.uv+vec2f(e.x, 0.)); let mx = at(v.uv-vec2f(e.x, 0.)); let py = at(v.uv+vec2f(0., e.y)); let my = at(v.uv-vec2f(0., e.y));
  let dx = select(px-p, p-mx, abs(dot(p-mx, C.fwd)) < abs(dot(px-p, C.fwd))); let dy = select(py-p, p-my, abs(dot(p-my, C.fwd)) < abs(dot(py-p, C.fwd))); let n = normalize(cross(dy, dx)); let h = vec2u(v.p.xy); let r0 = f32((h.x*7u+h.y*3u+((h.x^h.y)&3u)*5u)&15u)/16.; var o = 0.;
  for (var i = 0; i < 12; i++) { let a = (f32(i)+r0)*2.39996; let q = (f32(i)+.3+r0*.7)/12.; let R = mix(.006, .11, q*q); let s = vec2f(cos(a), sin(a))*R/z*vec2f(.5/C.tx, .5/C.ty); let d = at(v.uv+s)-p; let l = length(d); o += max(0., dot(n, d)/(l+1e-5)-.10)*smoothstep(R*2.6, R*.6, l); }
  return clamp(1.-o/12.*2.1, 0., 1.);
}`;
export const AOMIX = CAM + FULL + /* wgsl */`
@group(0) @binding(1) var co: texture_2d<f32>;
@group(0) @binding(2) var am: texture_2d<f32>;
@group(0) @binding(3) var ao: texture_2d<f32>;
@group(0) @binding(4) var zt: texture_2d<f32>;
@fragment fn fs(v: FV) -> @location(0) vec4f {
  let c = vec2i(v.p.xy); let z = textureLoad(zt, c, 0).r; let h = c/2; var a = 0.; var w = 1e-4; let lim = vec2i(textureDimensions(ao))-1;
  for (var y = -2; y <= 1; y++) { for (var x = -2; x <= 1; x++) { let q = clamp(h+vec2i(x,y), vec2i(0), lim); let k = 1./(1.+60.*abs(textureLoad(zt, q*2, 0).r-z)/z*4.); a += k*textureLoad(ao, q, 0).r; w += k; } }
  let o = a/w; let m = textureLoad(am, c, 0).r; return vec4f(textureLoad(co, c, 0).rgb*mix(mix(1., o, .25), o, m), 1.);
}`;
/** water surface into a small g-buffer */
export const SURFACE = SCENE + /* wgsl */`
@group(1) @binding(0) var<storage,read> R: array<vec4f>;
@group(1) @binding(1) var zt: texture_2d<f32>;
struct V { @builtin(position) pos: vec4f, @location(0) w: vec3f, @location(1) v: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V { let n = u32(C.grid.x); let r = R[i]; let w = vec3f(C.box.x+(f32(i%n)+.5)*C.dx, C.box.y+(f32(i/n)+.5)*C.dx, r.x); return V(C.vp*vec4f(w, 1.), w, r.zw); }
struct O { @location(0) a: vec4f, @location(1) b: vec4f };
@fragment fn fs(v: V) -> O {
  let z = dot(v.w-C.eye, C.fwd); if (z > textureLoad(zt, vec2i(v.pos.xy), 0).r) { discard; }
  let uv = (v.w.xy-C.box.xy)/C.box.zw; let q = textureSampleLevel(tN, lin, uv, 0.); let f = textureSampleLevel(tF, lin, uv, 0.); if (q.z < .00012) { discard; }
  let sp = length(v.v); let dir = v.v/(sp+1e-4); var s = vec2f(0.); var fo = 0.; let T = .26;                    // ripples ride on the flow: two copies, faded in and out in turn, drawn out along the stream
  for (var k = 0; k < 2; k++) { let ph = fract(C.time/T+.5*f32(k)); let w = 1.-abs(ph*2.-1.); let cell = floor(C.time/T+.5*f32(k)); let x = v.w.xy-v.v*(ph-.5)*T+vec2f(cell*.37+f32(k)*.5, cell*.71); let al = dot(x, dir); let y = x-dir*al*min(sp*.45, .55);
    s += w*(textureSample(rip, rep, y*2.7).xy*1.0+textureSample(rip, rep, y*7.3+.3).xy*.75-.875); }
  for (var k = 0; k < 2; k++) { let ph = fract(C.time/.13+.5*f32(k)); let w = 1.-abs(ph*2.-1.); let x = v.w.xy-v.v*(ph-.5)*.13; fo += w*(textureSample(rip, rep, x*3.1*.25+.4).a*.42+textureSample(rip, rep, x*13.*.25+.1).a*.33+textureSample(rip, rep, x*37.*.25+.7).a*.25); }
  let steep = length(q.xy);
  let calm = textureSample(rip, rep, v.w.xy*1.3+C.time*vec2f(.031,.017)).xy+textureSample(rip, rep, v.w.xy*2.1-C.time*vec2f(.023,-.029)).xy-1.;
  let amp = min(.03+.24*ss(.1, 1.3, sp)+.38*f.z, .62)*ss(.0008, .006, q.z); let sl = q.xy+s*amp+calm*.05*ss(.01, .05, q.z);
  var foam = ss(-.05, .17, fo-.655+f.y*.42)*ss(.03, .30, f.y)*.58;
  foam = max(foam, ss(.30, 1.0, steep)*ss(.12, .45, sp)*ss(.003, .009, q.z)*ss(.44, .64, fo)*.48*ss(.03, .07, v.w.x));                                    // broken water along a wave front
  foam = max(foam, ss(.0004, .0014, q.z)*ss(.0075, .0025, q.z)*ss(.22, .60, sp)*ss(.40, .64, fo)*.38);                               // and along the running edge
  if (steep > .5 && sp > .15) {                                                                                                                                   // a fall: fine threads running down it, foam where it lands
    let ax = ss(-.25, .25, abs(dir.x)-abs(dir.y)); var th = 0.; for (var k = 0; k < 2; k++) { let ph = fract(C.time/.10+.5*f32(k)); let w = 1.-abs(ph*2.-1.); let x = v.w.xy-v.v*(ph-.5)*.10; let t1 = textureSampleLevel(rip, rep, vec2f(x.y*13., x.x*2.6)*.25+.3, 0.).a*.55+textureSampleLevel(rip, rep, vec2f(x.y*31., x.x*7.)*.25+.8, 0.).a*.45; let t2 = textureSampleLevel(rip, rep, vec2f(x.x*13., x.y*2.6)*.25+.3, 0.).a*.55+textureSampleLevel(rip, rep, vec2f(x.x*31., x.y*7.)*.25+.8, 0.).a*.45; th += w*mix(t2, t1, ax); }
    foam = mix(foam, ss(.44, .68, th)*.60, ss(.5, .9, steep)); }
  foam = max(foam, ss(26., 70., q.w)*ss(.006, .016, q.z)*ss(.10, .4, sp)*ss(.40, .62, fo)*.6*ss(.03, .07, v.w.x));
  let fz = v.w.xy-v.v*(fract(C.time/.13)-.5)*.13; foam *= .50+.75*ss(.36, .62, textureSample(rip, rep, v.w.xy*17.7+C.time*vec2f(.13,-.09)).a*.5+textureSample(rip, rep, fz*7.3+.2).a*.5);          // bubbles
  return O(vec4f(z, sl, q.z), vec4f(f.x, foam, f.z, ss(.0002, .0013, q.z)));
}`;
export const DROPS = CAM + RAY + /* wgsl */`
struct Part { pos: vec3f, vol: f32, vel: vec3f, age: f32 };
@group(0) @binding(1) var<storage,read> parts: array<Part>;
@group(0) @binding(2) var zt: texture_2d<f32>;
@group(0) @binding(3) var wt: texture_2d<f32>;
struct V { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) z: f32, @location(2) r: f32, @location(3) @interpolate(flat) a: f32 };
fn hh(p: vec2f) -> f32 { let q = fract(p*vec2f(.1031, .1030)); let d = dot(q, q.yx+33.33); return fract((q.x+d)*(q.y+d)*17.3); }
fn vn(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f*f*(3.-2.*f); return mix(mix(hh(i), hh(i+vec2f(1.,0.)), u.x), mix(hh(i+vec2f(0.,1.)), hh(i+vec2f(1.,1.)), u.x), u.y); }
@vertex fn vs(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> V {
  let a = parts[i]; if (a.vol <= 0.) { return V(vec4f(0.,0.,-1.,1.), vec2f(0.), 0., 0., 0.); } let q = vec2f(f32(k&1u), f32(k>>1u))*2.-1.;
  let r = pow(a.vol*.2387, .3333)*C.misc.x*mix(1.35, .62, smoothstep(.05, .32, a.age)); let d = a.pos-C.eye; let z = dot(d, C.fwd); var v = vec2f(dot(a.vel, C.right), dot(a.vel, C.up)); let s = length(v); v = select(vec2f(1.,0.), v/s, s > .02); let st = 1.+min(s*.0028/r, 1.3);
  // water that left the hole together stays together: streaks of air along the stream
  let y = a.pos.y*170.; let tb = (C.time-a.age)*62.; let s1 = vn(vec2f(y, tb)); let s2 = vn(vec2f(y*2.7+9., tb*2.3)); let air = clamp(smoothstep(.50, .74, s1*.55+s2*.45)*.9+smoothstep(.06, .38, a.age)*.55, 0., 1.);
  let o = v*q.x*r*st+vec2f(-v.y, v.x)*q.y*r/sqrt(sqrt(st)); let w = a.pos+C.right*o.x+C.up*o.y; return V(C.vp*vec4f(w, 1.), q, z, r, air);
}
@fragment fn depth(v: V) -> @location(0) f32 { let d = 1.-dot(v.q, v.q); if (d < 0.) { discard; } let z = v.z-sqrt(d)*v.r*.8; let c = vec2i(v.pos.xy); if (z > textureLoad(zt, c, 0).r) { discard; } return z; }
@fragment fn thick(v: V) -> @location(0) vec2f { let d = 1.-dot(v.q, v.q); if (d < 0.) { discard; } let c = vec2i(v.pos.xy); if (v.z > textureLoad(zt, c, 0).r) { discard; } return sqrt(d)*v.r*2.*vec2f(1., v.a); }`;
export const BLUR = CAM + FULL + /* wgsl */`
@group(0) @binding(1) var a: texture_2d<f32>;
@fragment fn fs(v: FV) -> @location(0) f32 { let X = i32(1u-v.k); let Y = i32(v.k);
  let c = vec2i(v.p.xy); let z = textureLoad(a, c, 0).r; let L = vec2i(textureDimensions(a))-1; let R = i32(clamp(.0085/(z+1e-3)*C.res.y*.5/C.ty, 2., 12.)); if (z <= 0.) { return 0.; } var s = z; var w = 1.; let e = .012;
  for (var i = 1; i <= R; i++) { let k = exp(-f32(i*i)/f32(R*R)*2.); for (var g = -1; g <= 1; g += 2) { let q = textureLoad(a, clamp(c+vec2i(X,Y)*i*g, vec2i(0), L), 0).r; if (q > 0.) { let d = (q-z)/e; let t = k*exp(-d*d); s += q*t; w += t; } } }
  return s/w;
}`;
export const COMPOSE = SCENE + FULL + RAY + /* wgsl */`
@group(1) @binding(0) var co: texture_2d<f32>;
@group(1) @binding(1) var zt: texture_2d<f32>;
@group(1) @binding(2) var wa: texture_2d<f32>;
@group(1) @binding(3) var wb: texture_2d<f32>;
@group(1) @binding(4) var pd: texture_2d<f32>;
@group(1) @binding(5) var pt: texture_2d<f32>;
override SSR: i32 = 18;
fn Z(uv: vec2f) -> f32 { return textureLoad(zt, vec2i(clamp(uv, vec2f(0.), vec2f(.9999))*C.res.xy), 0).r; }
fn mirror(p: vec3f, r: vec3f, rough: f32) -> vec3f {
  let e = envs(r, rough); if (SSR == 0) { return e; } var t = .012; var pt0 = 0.;
  for (var i = 0; i < SSR; i++) { let q = proj(p+r*t); if (q.z < .05 || any(abs(q.xy-.5) > vec2f(.5))) { return e; } let d = Z(q.xy); if (q.z > d && q.z-d < .05+t*.35) { var a = pt0; var b = t; for (var k = 0; k < 4; k++) { let m = .5*(a+b); let h = proj(p+r*m); if (h.z > Z(h.xy)) { b = m; } else { a = m; } } let h = proj(p+r*b); let ed = ss(.5, .42, max(abs(h.x-.5), abs(h.y-.5))); return mix(e, min(textureSampleLevel(co, lin, h.xy, 0.).rgb, vec3f(6.)), ed); } pt0 = t; t = t*1.32+.004; }
  return e;
}
fn glint(n: vec3f, V: vec3f, a: f32) -> f32 { let H = normalize(C.sun+V); let nh = max(dot(n, H), 0.); let a2 = a*a; let d = nh*nh*(a2-1.)+1.; let nv = max(dot(n, V), .05); let nl = max(dot(n, C.sun), 0.); return min(a2/(PI*d*d)*.25/(nv+.05), 60.)*nl*(.02+.98*pow(1.-max(dot(V, H), 0.), 5.)); }
@fragment fn fs(v: FV) -> @location(0) vec4f {
  let c = vec2i(v.p.xy); let r = ray(v.uv); let rl = length(r); let V = -r/rl; var bg = textureLoad(co, c, 0).rgb; let z0 = textureLoad(zt, c, 0).r; let A = textureLoad(wa, c, 0); let B = textureLoad(wb, c, 0); let dz = textureLoad(pd, c, 0).r;
  if (A.x > 0.) {
    let p = C.eye+r*A.x; let sl = A.yz/sqrt(1.+dot(A.yz, A.yz)*1.6); let n = normalize(vec3f(-sl, 1.)); var nn = n; if (dot(nn, V) < .04) { nn = normalize(nn+V*(.06-dot(nn, V))); }
    let L0 = max(z0-A.x, 0.)*rl; let off = vec2f(dot(n, C.right), -dot(n-vec3f(0.,0.,1.)*n.z, C.up))*min(L0, .16)*.42/A.x*vec2f(.5/C.tx, .5/C.ty); var uv = v.uv+off*(1.-ss(.0, .0008, .0008-A.w)); var z = Z(uv); if (z < A.x || any(abs(uv-.5) > vec2f(.4995))) { uv = v.uv; z = z0; }
    let b = textureSampleLevel(co, lin, uv, 0.).rgb; let L = max(z-A.x, 0.)*rl; let mud = B.x; let ext = vec3f(2.2, 1.1, 1.7)+vec3f(15., 19., 27.)*mud*pow(mud, .5); let T = exp(-ext*min(L, 1.2));
    let sh = shadow(p, vec3f(0.,0.,1.)); let sc = mix(vec3f(.020,.036,.030), vec3f(.112,.084,.050), ss(.02, .85, mud)); let nf = normalize(n+vec3f(0.,0.,1.6)); let I = SUN*sh*max(dot(nf, C.sun), 0.)/PI*1.1+envd(nf)*.9;
    var w = b*T+sc*I*(1.-T); let gl = max(dot(-V, C.sun), 0.); w += sc*SUN*sh*(1.-T)*pow(gl, 2.)*.6*ss(.05, .5, length(A.yz));                                                   // light through the crests
    let fm = B.y*.9; w = mix(w, vec3f(.60,.54,.45)*I, fm);
    let F = (.02+.98*pow(1.-max(dot(nn, V), 0.), 5.))*(1.-.75*fm); var R = reflect(-V, nn); R.z = abs(R.z)+.01; w = mix(w, mirror(p, normalize(R), .05+.20*B.z), min(F*2.1, 1.)); w += SUN*sh*glint(nn, V, .055+.05*B.z)*(1.-.7*fm)*2.4*ss(1.3, .35, length(A.yz));
    bg = mix(bg, w, B.w);
  }
  if (dz > 0.) {
    let e = C.res.zw; let z1 = textureLoad(pd, c+vec2i(1,0), 0).r; let z2 = textureLoad(pd, c-vec2i(1,0), 0).r; let z3 = textureLoad(pd, c+vec2i(0,1), 0).r; let z4 = textureLoad(pd, c-vec2i(0,1), 0).r;
    let vis = select(1., ss(.004, -.004, dz-A.x), A.x > 0.); if (vis > 0.) {
      let P = C.eye+r*dz; let f = .035; var dx = 0.; var dy = 0.; if (z1 > 0. && abs(z1-dz) < f) { dx = z1-dz; if (z2 > 0. && abs(z2-dz) < abs(dx)) { dx = dz-z2; } } else if (z2 > 0. && abs(z2-dz) < f) { dx = dz-z2; } if (z3 > 0. && abs(z3-dz) < f) { dy = z3-dz; if (z4 > 0. && abs(z4-dz) < abs(dy)) { dy = dz-z4; } } else if (z4 > 0. && abs(z4-dz) < f) { dy = dz-z4; }
      let ax = ray(v.uv+vec2f(e.x, 0.))*(dz+dx)-r*dz; let ay = ray(v.uv+vec2f(0., e.y))*(dz+dy)-r*dz; var n = normalize(cross(ay, ax)); if (dot(n, V) < 0.) { n = -n; } if (dot(n, V) < .08) { n = normalize(n+V*.15); }
      let tq = textureLoad(pt, c, 0).rg; let th = tq.x*.45; let air = tq.y/max(tq.x, 1e-6); let L = clamp(th, 0., .05); let a = 1.-exp(-L*230.); let uv = v.uv+vec2f(dot(n, C.right), -dot(n, C.up))*.030/dz*vec2f(.5/C.tx, .5/C.ty)*min(1., L*120.); var b = bg; if (A.x <= 0.) { b = textureSampleLevel(co, lin, uv, 0.).rgb; }
      let sh = shadow(P, vec3f(0.,0.,1.)); let mudp = ss(.03, .5, P.x)*.6; let al = mix(vec3f(.86,.90,.89), vec3f(.60,.50,.38), mudp); let wr = .5+.5*dot(n, C.sun); let I = SUN*sh*(wr*wr*.75+.25*pow(max(dot(-V, C.sun), 0.), 2.))/PI+envd(n)*.8; let T = exp(-vec3f(40., 25., 32.)*L*(1.+mudp)); let ae = (1.-exp(-L*110.))*mix(.03, .90, air);
      let deep = mix(vec3f(.045,.075,.060), vec3f(.19,.135,.08), mudp); var w = mix(b*T+deep*I*(1.-T), al*I, ae); let F = .02+.98*pow(1.-max(dot(n, V), 0.), 5.); w = mix(w, envs(reflect(-V, n), .05), min(F*1.4, 1.)); w += SUN*sh*glint(n, V, .10)*1.8; bg = mix(bg, w, a*vis);
    }
  }
  return vec4f(max(bg, vec3f(0.)), 1.);
}`;
export const DOWN = FULL + /* wgsl */`
@group(0) @binding(0) var a: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
@fragment fn fs(v: FV) -> @location(0) vec4f { let e = 1./vec2f(textureDimensions(a)); var c = vec3f(0.); for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { var q = textureSampleLevel(a, s, v.uv+vec2f(f32(x),f32(y))*e*1.3, 0.).rgb; if (v.k == 1u) { q = min(q, vec3f(24.)); let l = max(q.r, max(q.g, q.b)); q *= max(l-1.5, 0.)/max(l, 1e-4); } c += q*f32((2-abs(x))*(2-abs(y))); } } return vec4f(c/16., 1.); }`;
export const TONE = CAM + FULL + /* wgsl */`
@group(0) @binding(1) var a: texture_2d<f32>; @group(0) @binding(2) var s: sampler; @group(0) @binding(3) var b1: texture_2d<f32>; @group(0) @binding(4) var b2: texture_2d<f32>; @group(0) @binding(5) var b3: texture_2d<f32>; @group(0) @binding(6) var zt: texture_2d<f32>;
override DOF: i32 = 16;
fn aces(x: vec3f) -> vec3f { let m = mat3x3f(.59719,.07600,.02840, .35458,.90834,.13383, .04823,.01566,.83777)*x; let q = (m*(m+.0245786)-.000090537)/(m*(.983729*m+.4329510)+.238081); return clamp(mat3x3f(1.60475,-.10208,-.00327, -.53108,1.10813,-.07276, -.07367,-.00605,1.07602)*q, vec3f(0.), vec3f(1.)); }
fn coc(z: f32) -> f32 { return clamp((z-C.misc.y-.9)/(z+.3)*1.6, 0., 1.)*C.res.y*.0075; }
@fragment fn fs(v: FV) -> @location(0) vec4f {
  let R = vec2i(textureDimensions(zt)); let z = textureLoad(zt, clamp(vec2i(v.uv*vec2f(R)), vec2i(0), R-1), 0).r; var c = textureSampleLevel(a, s, v.uv, 0.).rgb; let r = coc(z);
  if (DOF > 0 && r > .7) { var w = 1.; for (var i = 0; i < DOF; i++) { let t = f32(i)*2.39996; let q = sqrt((f32(i)+.5)/f32(DOF)); let u = v.uv+vec2f(cos(t), sin(t))*q*r*C.res.zw; let zz = textureLoad(zt, clamp(vec2i(u*vec2f(R)), vec2i(0), R-1), 0).r; let k = smoothstep(.4, .9, coc(zz)/r); c += min(textureSampleLevel(a, s, u, 0.).rgb, vec3f(8.))*k; w += k; } c /= w; }
  c += (textureSampleLevel(b1, s, v.uv, 0.).rgb*.5+textureSampleLevel(b2, s, v.uv, 0.).rgb*.35+textureSampleLevel(b3, s, v.uv, 0.).rgb*.25)*.16;
  let q = v.uv-.5; c *= 1.-dot(q, q)*.42; c = aces(c*1.02); c = pow(c, vec3f(1./2.2)); let n = fract(sin(dot(v.p.xy+fract(C.time)*61., vec2f(12.9898, 78.233)))*43758.5453)-.5; return vec4f(c+n*.016, dot(c, vec3f(.299,.587,.114)));
}`;
export const FXAA = FULL + /* wgsl */`
@group(0) @binding(0) var a: texture_2d<f32>; @group(0) @binding(1) var s: sampler;
fn L(uv: vec2f) -> f32 { return textureSampleLevel(a, s, uv, 0.).a; }
@fragment fn fs(v: FV) -> @location(0) vec4f {
  let e = 1./vec2f(textureDimensions(a)); let u = v.uv; let m = textureSampleLevel(a, s, u, 0.); let nw = L(u+vec2f(-1.,-1.)*e); let ne = L(u+vec2f(1.,-1.)*e); let sw = L(u+vec2f(-1.,1.)*e); let se = L(u+e); let lo = min(m.a, min(min(nw, ne), min(sw, se))); let hi = max(m.a, max(max(nw, ne), max(sw, se)));
  if (hi-lo < max(.05, hi*.125)) { return vec4f(m.rgb, 1.); } var d = vec2f(-((nw+ne)-(sw+se)), (nw+sw)-(ne+se)); let r = 1./(min(abs(d.x), abs(d.y))+max((nw+ne+sw+se)*.03125, .0078)); d = clamp(d*r, vec2f(-8.), vec2f(8.))*e;
  let A = .5*(textureSampleLevel(a, s, u+d*(1./3.-.5), 0.)+textureSampleLevel(a, s, u+d*(2./3.-.5), 0.)); let B = A*.5+.25*(textureSampleLevel(a, s, u-d*.5, 0.)+textureSampleLevel(a, s, u+d*.5, 0.)); let l = B.a; return vec4f(select(B.rgb, A.rgb, l < lo || l > hi), 1.);
}`;
export const CUBEMIP = FULL + /* wgsl */`
@group(0) @binding(0) var a: texture_cube<f32>; @group(0) @binding(1) var s: sampler; struct Q { f: vec3f, l: f32, r: vec3f, k: f32, u: vec3f, w: f32 }; @group(0) @binding(2) var<uniform> q: Q;
@fragment fn fs(v: FV) -> @location(0) vec4f { let d = q.f+q.r*(v.uv.x*2.-1.)+q.u*(1.-v.uv.y*2.); var c = vec3f(0.); for (var y = 0; y < 6; y++) { for (var x = 0; x < 6; x++) { let o = (vec2f(f32(x), f32(y))-2.5)*q.k; c += min(textureSampleLevel(a, s, normalize(d+q.r*o.x+q.u*o.y), q.l).rgb, vec3f(5.)); } } return vec4f(c/36., 1.); }`;
