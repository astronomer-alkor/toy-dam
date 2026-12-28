// The picture. Forward pass for solid things, then the water is laid over it: surface from the height field, drops as screen-space fluid.
import { ORG, SIZE, PIT, LAWN, height, roadMask } from './world.js';
import { Bag, STRIDE, build, buildBrick, buildStone, buildTuft, yard } from './models.js';
import { rng, smooth, clamp } from './noise.js';
import { noise3D, ripples } from './textures.js';
import * as SH from './shaders.js';

const HDR = 'rgba16float', T = GPUTextureUsage, VB = [{ arrayStride: STRIDE, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'snorm8x4' }, { shaderLocation: 2, offset: 16, format: 'unorm8x4' }, { shaderLocation: 3, offset: 20, format: 'snorm16x4' }] }], VP = [{ arrayStride: STRIDE, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }], VN = [{ arrayStride: STRIDE, attributes: VB[0].attributes.slice(0, 2) }];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
export const TIERS = {
  high: { nx: 800, ny: 360, vp: 4e-8, poolA: 131072, poolB: 65536, lod: 0, tufts: 15000, stones: 2600, sh: 2048, shFar: 2048, ao: true, ssr: 18, dof: 16, px: 2.3e6 },
  med: { nx: 600, ny: 270, vp: 7e-8, poolA: 65536, poolB: 49152, lod: 0, tufts: 9000, stones: 1600, sh: 2048, shFar: 1024, ao: true, ssr: 12, dof: 10, px: 1.5e6 },
  low: { nx: 400, ny: 180, vp: 1.4e-7, poolA: 32768, poolB: 24576, lod: 1, tufts: 4200, stones: 700, sh: 1024, shFar: 1024, ao: false, ssr: 0, dof: 0, px: .8e6 } };

// what each shader takes from the common set (group 0): Safari spends time on every kind of texture it is offered, used or not
const USES = { things: [0, 1, 2, 3, 4, 5, 6, 7], ground: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], sky: [0], surf: [0, 2, 3, 8, 9, 11], comp: [0, 3, 4, 5, 6, 7] };
/** bind group layouts and descriptors of every render pipeline, for GPU.build */
export function scenePipes(gpu, tier, format) {
  const d = gpu.device;
  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, FR = GPUShaderStage.FRAGMENT, tx = (b, o = {}) => ({ binding: b, visibility: FR, texture: o }), sm = (b, type = 'filtering') => ({ binding: b, visibility: FR, sampler: { type } }), ro = (b, v = GPUShaderStage.VERTEX) => ({ binding: b, visibility: v, buffer: { type: 'read-only-storage' } }), un = o => tx(o, { sampleType: 'unfilterable-float' });
  const all = [{ binding: 0, visibility: VF, buffer: {} }, tx(1, { viewDimension: '3d' }), sm(2), sm(3), sm(4, 'comparison'), tx(5, { sampleType: 'depth' }), tx(6, { sampleType: 'depth' }), tx(7, { viewDimension: 'cube' }), tx(8), tx(9), tx(10), tx(11)];
  const L0 = {}; for (const k in USES) L0[k] = d.createBindGroupLayout({ entries: USES[k].map(i => all[i]) });
  const LS = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: VF, buffer: {} }] }), LO = d.createBindGroupLayout({ entries: [ro(0), ro(1), ro(2)] }), LB = d.createBindGroupLayout({ entries: [ro(0), ro(1)] }), LSh = d.createBindGroupLayout({ entries: [ro(0), ro(1), ro(2)] }), LW = d.createBindGroupLayout({ entries: [ro(0), un(1)] }), LC = d.createBindGroupLayout({ entries: [tx(0), un(1), un(2), tx(3), un(4), tx(5)] });
  const pl = (...l) => d.createPipelineLayout({ bindGroupLayouts: l }), mod = (n) => gpu.module(SH[n], n);
  const pipe = (o) => ({ label: o.l || o.vs, layout: o.layout || 'auto', vertex: { module: o.m, entryPoint: o.vs, buffers: o.vb || [] }, fragment: o.fs ? { module: o.fm || o.m, entryPoint: o.fs, targets: o.t, constants: o.k } : undefined, primitive: { topology: o.top || 'triangle-list', cullMode: 'none' }, depthStencil: o.z ? { format: 'depth32float', depthCompare: o.zc || 'less', depthWriteEnabled: o.zw !== false, depthBias: o.bias || 0, depthBiasSlopeScale: o.slope || 0 } : undefined, multisample: { count: o.n || 1 } });
  const G2 = [{ format: HDR }, { format: 'r8unorm' }], scene = (k, m, vs, fs, vb, l1, x) => pipe({ m: mod(m), l: k, vs, fs, vb, layout: l1 ? pl(L0[k], l1) : pl(L0[k]), t: G2, z: 1, n: 4, ...x }), sh = (vs, vb = VP) => pipe({ m: mod('SHADOW'), vs, vb, layout: pl(LS, LSh), z: 1, bias: 1, slope: 1.6 });
  const full = (n, t, k, layout) => pipe({ l: n, m: mod(n), vs: 'full', fs: 'fs', t: [].concat(t).map(f => ({ format: f })), k, layout }); const c1 = { srcFactor: 'one', dstFactor: 'one' };
  const pipes = { things: scene('things', 'OBJECTS', 'vs', 'fs', VB, LO), ground: scene('ground', 'SOIL', 'vs', 'fs', [], LB), sky: scene('sky', 'SOIL', 'vsky', 'fsky', [], null, { zc: 'less-equal', zw: false }), shade: sh('vs'), shadeG: sh('soil', []), linz: full('LINZ', 'r32float'), blur: full('BLUR', 'r32float'), comp: full('COMPOSE', HDR, { SSR: tier.ssr }, pl(L0.comp, LC)), down: full('DOWN', HDR), tone: full('TONE', 'rgba8unorm', { DOF: tier.dof }), fxaa: full('FXAA', format), mip: full('CUBEMIP', HDR),
    surf: pipe({ m: mod('SURFACE'), vs: 'vs', fs: 'fs', layout: pl(L0.surf, LW), t: [{ format: 'rgba32float' }, { format: 'rgba8unorm' }], z: 1 }), dd: pipe({ m: mod('DROPS'), vs: 'vs', fs: 'depth', t: [{ format: 'r32float' }], z: 1, top: 'triangle-strip' }), dt: pipe({ m: mod('DROPS'), vs: 'vs', fs: 'thick', t: [{ format: 'rg16float', blend: { color: c1, alpha: c1 } }], top: 'triangle-strip' }) };
  if (tier.ao) { pipes.ao = full('AO', 'r8unorm'); pipes.mix = full('AOMIX', HDR); }
  return { layouts: { L0, LS, LO, LB, LSh, LW, LC }, pipes };
}

export class Renderer {
  constructor(gpu, ctx, format, tier, bed, items, bricksDef, layouts, pipes) {
    this.gpu = gpu; this.ctx = ctx; this.format = format; this.q = tier; const d = gpu.device; this.keep = [];
    const K = t => (this.keep.push(t), t);
    this.C = K(gpu.uniform(384)); this.cf = new Float32Array(96); this.setSun(38, -78);
    const smp = o => d.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear', ...o }), rep = smp({ addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat', maxAnisotropy: 4 }); this.lin = smp({}); const cmp = d.createSampler({ compare: 'less', magFilter: 'linear', minFilter: 'linear' });
    // --- geometry
    const bag = new Bag(), ground = (x, y) => height(x, y); this.meshes = items.map(o => build(bag, o, tier.lod)); const bv = [0, 1, 2, 3, 4, 5].map(k => buildBrick(bag, k)); this.brickMesh = bricksDef.map(b => bv[b.variant]);
    const st = [0, 1, 2, 3].map(k => buildStone(bag, k)), tf = [0, 1, 2, 3, 4, 5].map(k => buildTuft(bag, k, tier.lod ? 7 : 9)), yd = yard(bag, tier.lod, ground), lawn = this.lawn(bag);
    this.vb = K(gpu.buffer(bag.n * STRIDE, GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE, new Uint8Array(bag.ab, 0, bag.n * STRIDE))); this.ib = K(gpu.buffer(bag.ni * 4, GPUBufferUsage.INDEX, bag.idx.subarray(0, bag.ni))); this.tris = bag.ni / 3;
    const inst = this.scatter(tier, items); this.instBuf = K(gpu.storage(inst.data.byteLength, inst.data));
    const { nx, ny } = tier, gi = new Uint32Array((nx - 1) * (ny - 1) * 6); let k = 0; for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i; gi[k++] = a; gi[k++] = a + 1; gi[k++] = a + nx; gi[k++] = a + 1; gi[k++] = a + nx + 1; gi[k++] = a + nx; } this.gridIB = K(gpu.buffer(gi.byteLength, GPUBufferUsage.INDEX, gi)); this.gridN = k;
    this.bodyN = items.length + bricksDef.length; this.bodyBuf = K(gpu.storage(this.bodyN * 80)); this.bodyData = new Float32Array(this.bodyN * 20); this.bedBuf = K(gpu.storage(bed.byteLength, bed));
    // --- textures
    this.nz = K(noise3D(gpu)); this.rip = K(ripples(gpu)); this.tG = K(this.groundTex(bed, nx, ny));
    const dep = (s, u = 0) => K(d.createTexture({ size: [s, s], format: 'depth32float', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | u })); this.sh0 = dep(tier.sh, T.COPY_DST); this.sh0s = dep(tier.sh, T.COPY_SRC); this.sh1 = dep(tier.shFar);
    const cube = (s, m) => K(d.createTexture({ size: [s, s, 6], format: HDR, mipLevelCount: m, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING })); this.env = cube(128, 7); const dummy = cube(1, 1);
    const { L0, LS, LO, LB, LSh, LW, LC } = layouts; this.F = pipes;
    // --- bind groups that never change
    const bg = this.bg = (l, r) => d.createBindGroup({ layout: l, entries: Object.entries(r).map(([k, v]) => ({ binding: +k, resource: v instanceof GPUBuffer ? { buffer: v } : v })) });
    const view = [null, this.nz.createView(), rep, this.lin, cmp, this.sh0.createView(), this.sh1.createView(), null, null, null, this.tG.createView(), this.rip.createView()];
    this.g0 = (C, env, vN, vF) => { const r = view.slice(), o = {}; r[0] = C; r[7] = env.createView({ dimension: 'cube' }); r[8] = vN; r[9] = vF; for (const k in USES) o[k] = bg(L0[k], Object.fromEntries(USES[k].map(i => [i, r[i]]))); return o; };
    this.gBed = bg(LB, { 0: this.bedBuf, 1: this.vb }); this.gSh = bg(LSh, { 0: this.bodyBuf, 1: this.instBuf, 2: this.bedBuf }); this.gS = bg(LS, { 0: this.C }); this.LW = LW; this.LC = LC; this.LO = LO; this.dummy = dummy;
    this.draws = { st, tf, yd, lawn, inst };
  }
  setSun(el, az) { const e = el * Math.PI / 180, a = az * Math.PI / 180; this.sun = [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)]; }
  lawn(bag) { // ground beyond the box where water is computed
    bag.begin(); const ax = (lo, a, b, hi) => { const v = []; for (let k = 14; k > 0; k--) v.push(a + (lo - a) * Math.pow(k / 14, 1.8)); const n = Math.round((b - a) / .05); for (let i = 0; i <= n; i++) v.push(a + (b - a) * i / n); for (let k = 1; k <= 14; k++) v.push(b + (hi - b) * Math.pow(k / 14, 1.8)); return v; };
    const e = .02, X = ax(-6.5, ORG[0] + e, ORG[0] + SIZE[0] - e, 7.5), Y = ax(-7, ORG[1] + e, ORG[1] + SIZE[1] - e, 6), id = Y.map(y => X.map(x => { const inn = x > ORG[0] && x < ORG[0] + SIZE[0] && y > ORG[1] && y < ORG[1] + SIZE[1], h = height(x, y), s = .02; return bag.vert([x, y, h - (inn ? .003 : 0)], norm([-(height(x + s, y) - h) / s, -(height(x, y + s) - h) / s, 1]), 0, [0, 0, 0], 0, [0, 0, 0]); }));
    for (let j = 0; j + 1 < Y.length; j++) for (let i = 0; i + 1 < X.length; i++) { const x = (X[i] + X[i + 1]) / 2, y = (Y[j] + Y[j + 1]) / 2; if (x > ORG[0] + e && x < ORG[0] + SIZE[0] - e && y > ORG[1] + e && y < ORG[1] + SIZE[1] - e) continue; bag.tri(id[j][i], id[j][i + 1], id[j + 1][i + 1]); bag.tri(id[j][i], id[j + 1][i + 1], id[j + 1][i]); }
    return bag.end();
  }
  scatter(q, items) { // stones and grass
    const r = rng(42), out = [], groups = [], free = (x, y, m) => !items.some(o => o.kind === 'house' && Math.abs(Math.cos(o.yaw) * (x - o.x) + Math.sin(o.yaw) * (y - o.y)) < o.w / 2 + m && Math.abs(-Math.sin(o.yaw) * (x - o.x) + Math.cos(o.yaw) * (y - o.y)) < o.d / 2 + m);
    const S = [[], [], [], []], G = [[], [], [], [], [], []];
    for (let i = 0; i < q.stones; i++) { const x = r.u(-1.1, 2.8), y = r.u(-.88, .88), big = r() < .10; if (Math.abs(x) < .05 || (big && (roadMask(x, y) > .05 || !free(x, y, .02) || (Math.abs(y) < .5 && x > 0 && r() < .7))) || !free(x, y, .004)) continue; const s = big ? r.u(.010, .034) : r.u(.0022, .0075); S[r.i(4)].push([x, y, height(x, y) + s * .08, s, r.u(0, 6.28), 0, 0, r()]); }
    for (let i = 0, n = 0; n < q.tufts && i < q.tufts * 12; i++) {
      const near = r() < .74, x = near ? r.u(-1.25, 2.95) : r.u(-2.6, 4.3), y = near ? r.u(-1.12, 1.05) : r.u(-2.7, 2.6), h = height(x, y), e = .015, sl = Math.hypot(height(x + e, y) - h, height(x, y + e) - h) / e; if (Math.abs(x) < .06 && Math.abs(y) < .66) continue;
      const lone = r() < .012 && x > .1 && roadMask(x, y) < .02 && free(x, y, .012), p = smooth(.13, .25, h + r.n(0, .02)) * smooth(1.5, .7, sl); if (!lone && r() > p) continue; if (near === false && x > -1.2 && x < 2.9 && Math.abs(y) < 1.05) continue;
      const big = near ? 1 : 1.5; G[r.i(6)].push([x, y, h - .002, (lone ? r.u(.35, .7) : r.u(.55, 1.25)) * big, r.u(0, 6.28), r.n(0, .1), r.n(0, .1), r()]); n++; }
    for (const g of [...S, ...G]) { groups.push({ first: out.length / 8, n: g.length }); for (const v of g) out.push(...v); } return { data: new Float32Array(out), groups };
  }
  groundTex(bed, nx, ny) {
    const t = this.gpu.device.createTexture({ size: [nx, ny], format: HDR, usage: T.TEXTURE_BINDING | T.COPY_DST }), D = new Float32Array(nx * ny * 4), dx = SIZE[0] / nx, at = (i, j) => bed[clamp(j, 0, ny - 1) * nx + clamp(i, 0, nx - 1)];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = (j * nx + i) * 4; D[k] = (at(i + 1, j) - at(i - 1, j)) / 2 / dx; D[k + 1] = (at(i, j + 1) - at(i, j - 1)) / 2 / dx; D[k + 2] = roadMask(ORG[0] + (i + .5) * dx, ORG[1] + (j + .5) * dx); D[k + 3] = at(i, j); }
    this.gpu.q.writeTexture({ texture: t }, half(D), { bytesPerRow: nx * 8 }, [nx, ny]); return t;
  }
  camera(o, W, H, time, flags = 0) { // o: eye, fwd, right, up, tx, ty
    const c = this.cf, n = o.near || .06, f = 40, { fwd: F, right: R, up: U, eye: E } = o, m = [];
    const row = [[R[0] / o.tx, R[1] / o.tx, R[2] / o.tx, -dot(R, E) / o.tx], [U[0] / o.ty, U[1] / o.ty, U[2] / o.ty, -dot(U, E) / o.ty], [0, 1, 2].map(i => F[i] * f / (f - n)).concat(-dot(F, E) * f / (f - n) - n * f / (f - n)), [F[0], F[1], F[2], -dot(F, E)]];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) m.push(row[j][i]); c.set(m, 0); c.set(this.ortho([-1.25, 2.95], [-1.15, 1.15], [-.33, .42]), 16); c.set(this.ortho([-4.6, 5.6], [-4.8, 3.8], [-.2, 3.2]), 32);
    c.set([...E, time, ...this.sun, flags, W, H, 1 / W, 1 / H, ...ORG, ...SIZE, ...F, this.q.nx ? SIZE[0] / this.q.nx : 0, ...R, o.tx, ...U, o.ty, this.q.nx, 0, 1 / this.q.sh, 1 / this.q.shFar, o.drop || 1.7, o.focus || 1, n, f], 48); return c;
  }
  ortho(X, Y, Z) { const F = this.sun.map(v => -v), R = norm(cross(F, [0, 0, 1])), U = cross(R, F), b = [[9e9, -9e9], [9e9, -9e9], [9e9, -9e9]]; for (const x of X) for (const y of Y) for (const z of Z) [R, U, F].forEach((a, i) => { const v = dot(a, [x, y, z]); b[i][0] = Math.min(b[i][0], v); b[i][1] = Math.max(b[i][1], v); }); const s = i => 2 / (b[i][1] - b[i][0]), o = i => -(b[i][1] + b[i][0]) / (b[i][1] - b[i][0]), zs = 1 / (b[2][1] - b[2][0]); const row = [[...R.map(v => v * s(0)), o(0)], [...U.map(v => v * s(1)), o(1)], [...F.map(v => v * zs), -b[2][0] * zs], [0, 0, 0, 1]], m = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) m.push(row[j][i]); return m; }
  /** water object may be replaced (other level of detail), hence separate */
  attach(water) {
    this.water = water; const d = this.gpu.device, b = this.gpu.bind.bind(this.gpu); this.G0 = this.g0(this.C, this.env, water.vN, water.vF); this.gO = this.bg(this.LO, { 0: this.bodyBuf, 1: this.instBuf, 2: water.bF[0] });
    this.bundle = this.record(this.G0, true); this.bakeStatic(); this.W = 0;
  }
  record(g0, near) {
    const e = this.gpu.device.createRenderBundleEncoder({ colorFormats: [HDR, 'r8unorm'], depthStencilFormat: 'depth32float', sampleCount: 4 }), { st, tf, yd, lawn, inst } = this.draws, P = this.F; e.setBindGroup(0, g0.things); e.setVertexBuffer(0, this.vb); e.setIndexBuffer(this.ib, 'uint32'); e.setBindGroup(1, this.gO); e.setPipeline(P.things);
    if (near) { this.meshes.concat(this.brickMesh).forEach((m, i) => e.drawIndexed(m.count, 1, m.first, 0, i)); this.instances(e); }
    e.drawIndexed(yd.count, 1, yd.first, 0, SH.STILL); e.setBindGroup(0, g0.ground); e.setBindGroup(1, this.gBed); e.setPipeline(P.ground); e.drawIndexed(lawn.count, 1, lawn.first, SH.LAWN_V); if (near) { e.setIndexBuffer(this.gridIB, 'uint32'); e.drawIndexed(this.gridN); } e.setBindGroup(0, g0.sky); e.setPipeline(P.sky); e.draw(3); return e.finish();
  }
  instances(e) { const { st, tf, inst } = this.draws; [...st, ...tf].forEach((m, i) => { const g = inst.groups[i]; if (g.n) e.drawIndexed(m.count, g.n, m.first, 0, SH.INST + g.first); }); }
  bakeStatic() { // far shadow, static part of the near shadow, surroundings for reflections
    const d = this.gpu.device, q = this.gpu.q, { yd } = this.draws; q.writeBuffer(this.C, 0, this.camera({ eye: [0, 0, 1], fwd: [0, 1, 0], right: [1, 0, 0], up: [0, 0, 1], tx: 1, ty: 1 }, 1, 1, 0)); const e = d.createCommandEncoder(), dp = t => ({ colorAttachments: [], depthStencilAttachment: { view: t.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } });
    let p = e.beginRenderPass(dp(this.sh1)); p.setBindGroup(0, this.gS); p.setBindGroup(1, this.gSh); p.setVertexBuffer(0, this.vb); p.setIndexBuffer(this.ib, 'uint32'); p.setPipeline(this.F.shade); p.drawIndexed(yd.count, 1, yd.first, 0, SH.STILL); p.end();
    p = e.beginRenderPass(dp(this.sh0s)); p.setBindGroup(0, this.gS); p.setBindGroup(1, this.gSh); p.setVertexBuffer(0, this.vb); p.setIndexBuffer(this.ib, 'uint32'); p.setPipeline(this.F.shade); this.instances(p); p.setPipeline(this.F.shadeG); p.setIndexBuffer(this.gridIB, 'uint32'); p.drawIndexed(this.gridN); p.end();
    e.copyTextureToTexture({ texture: this.sh0s }, { texture: this.sh0 }, [this.q.sh, this.q.sh]); q.submit([e.finish()]);
    const FC = [[[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]]], tmp = [], S = this.env.width, ms = f => { const t = d.createTexture({ size: [S, S], format: f, sampleCount: 4, usage: T.RENDER_ATTACHMENT }); tmp.push(t); return t.createView(); }, cl = ms(HDR), am = ms('r8unorm'), z = ms('depth32float'), e2 = d.createCommandEncoder();
    FC.forEach(([f, r, u], k) => { const C = this.gpu.uniform(384); tmp.push(C); q.writeBuffer(C, 0, this.camera({ eye: [.8, 0, .32], fwd: f, right: r, up: u, tx: 1, ty: 1 }, S, S, 0, 1)); const g = this.g0(C, this.dummy, this.water.vN, this.water.vF), p = e2.beginRenderPass({ colorAttachments: [{ view: cl, resolveTarget: this.env.createView({ dimension: '2d', baseArrayLayer: k, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'discard' }, { view: am, loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: { view: z, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 } }); p.executeBundles([this.record(g, false)]); p.end(); });
    for (let m = 1; m < this.env.mipLevelCount; m++) FC.forEach(([f, r, u], k) => { const U = this.gpu.uniform(48); tmp.push(U); q.writeBuffer(U, 0, new Float32Array([...f, 0, ...r, 2 / (S >> m) * .5, ...u, 0])); const p = e2.beginRenderPass({ colorAttachments: [{ view: this.env.createView({ dimension: '2d', baseArrayLayer: k, arrayLayerCount: 1, baseMipLevel: m, mipLevelCount: 1 }), loadOp: 'clear', storeOp: 'store' }] }); p.setPipeline(this.F.mip); p.setBindGroup(0, this.gpu.bind(this.F.mip, { 0: this.env.createView({ dimension: 'cube', baseMipLevel: m - 1, mipLevelCount: 1 }), 1: this.lin, 2: U })); p.draw(3); p.end(); });
    q.submit([e2.finish()]); q.onSubmittedWorkDone().then(() => tmp.forEach(t => t.destroy()));
  }
  resize(W, H) {
    if (W === this.W && H === this.H) return; this.W = W; this.H = H; const d = this.gpu.device; this.sized?.forEach(t => t.destroy()); this.sized = []; const w2 = W + 1 >> 1, h2 = H + 1 >> 1;
    const t = (f, w = W, h = H, n = 1) => { const x = d.createTexture({ size: [Math.max(1, w), Math.max(1, h)], format: f, sampleCount: n, usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING }); this.sized.push(x); return x.createView(); }, b = this.gpu.bind.bind(this.gpu), F = this.F, X = this.X = { ms: t(HDR, W, H, 4), msA: t('r8unorm', W, H, 4), msZ: t('depth32float', W, H, 4), col: t(HDR), amb: t('r8unorm'), z: t('r32float'), wa: t('rgba32float'), wb: t('rgba8unorm'), wz: t('depth32float'), pd: t('r32float'), pd2: t('r32float'), pt: t('rg16float'), hdr: t(HDR), b1: t(HDR, w2, h2), b2: t(HDR, w2 >> 1, h2 >> 1), b3: t(HDR, w2 >> 2, h2 >> 2), ldr: t('rgba8unorm') }; if (this.q.ao) { X.ao = t('r8unorm', w2, h2); X.co = t(HDR); } const co = X.co || X.col;
    this.g = { linz: b(F.linz, { 0: this.C, 1: X.msZ }), surf: this.bg(this.LW, { 0: this.water.R, 1: X.z }), dd: b(F.dd, { 0: this.C, 1: this.water.parts, 2: X.z }), dt: b(F.dt, { 0: this.C, 1: this.water.parts, 2: X.z }), bx: b(F.blur, { 0: this.C, 1: X.pd }), by: b(F.blur, { 0: this.C, 1: X.pd2 }), comp: this.bg(this.LC, { 0: co, 1: X.z, 2: X.wa, 3: X.wb, 4: X.pd, 5: X.pt }), d0: b(F.down, { 0: X.hdr, 1: this.lin }), d1: b(F.down, { 0: X.b1, 1: this.lin }), d2: b(F.down, { 0: X.b2, 1: this.lin }), tone: b(F.tone, { 0: this.C, 1: X.hdr, 2: this.lin, 3: X.b1, 4: X.b2, 5: X.b3, 6: X.z }), fxaa: b(F.fxaa, { 0: X.ldr, 1: this.lin }) };
    if (this.q.ao) { this.g.ao = b(F.ao, { 0: this.C, 1: X.z }); this.g.mix = b(F.mix, { 1: X.col, 2: X.amb, 3: X.ao, 4: X.z }); }
  }
  /** cam as in camera(); ts: {querySet, endOfPassWriteIndex} for the last pass */
  draw(enc, cam, time, nparts, ts) {
    const { X, F, g, W, H } = this, q = this.gpu.q, w = this.water; q.writeBuffer(this.C, 0, this.camera(cam, W, H, time)); q.writeBuffer(this.bodyBuf, 0, this.bodyData);
    enc.copyTextureToTexture({ texture: this.sh0s }, { texture: this.sh0 }, [this.q.sh, this.q.sh]);
    let p = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: this.sh0.createView(), depthLoadOp: 'load', depthStoreOp: 'store' } }); p.setBindGroup(0, this.gS); p.setBindGroup(1, this.gSh); this.shadows(p); p.end();
    p = enc.beginRenderPass({ colorAttachments: [{ view: X.ms, resolveTarget: X.col, loadOp: 'clear', storeOp: 'discard' }, { view: X.msA, resolveTarget: X.amb, loadOp: 'clear', storeOp: 'discard' }], depthStencilAttachment: { view: X.msZ, depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 1 } }); p.executeBundles([this.bundle]); p.end();
    const full = (pipe, view, bind, g0, extra, k = 0) => { const p = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }], ...extra }); p.setPipeline(pipe); if (g0) { p.setBindGroup(0, g0); p.setBindGroup(1, bind); } else p.setBindGroup(0, bind); p.draw(3, 1, 0, k); p.end(); };
    full(F.linz, X.z, g.linz); if (this.q.ao) { full(F.ao, X.ao, g.ao); full(F.mix, X.co, g.mix); }
    p = enc.beginRenderPass({ colorAttachments: [{ view: X.wa, loadOp: 'clear', storeOp: 'store' }, { view: X.wb, loadOp: 'clear', storeOp: 'store' }], depthStencilAttachment: { view: X.wz, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 } }); p.setPipeline(F.surf); p.setBindGroup(0, this.G0.surf); p.setBindGroup(1, g.surf); p.setIndexBuffer(this.gridIB, 'uint32'); p.drawIndexed(this.gridN); p.end();
    p = enc.beginRenderPass({ colorAttachments: [{ view: X.pd, loadOp: 'clear', storeOp: 'store' }], depthStencilAttachment: { view: X.wz, depthLoadOp: 'clear', depthStoreOp: 'discard', depthClearValue: 1 } }); if (nparts) { p.setPipeline(F.dd); p.setBindGroup(0, g.dd); p.draw(4, nparts); } p.end();
    p = enc.beginRenderPass({ colorAttachments: [{ view: X.pt, loadOp: 'clear', storeOp: 'store' }] }); if (nparts) { p.setPipeline(F.dt); p.setBindGroup(0, g.dt); p.draw(4, nparts); } p.end();
    if (nparts) { for (let k = 0; k < 2; k++) { full(F.blur, X.pd2, g.bx); full(F.blur, X.pd, g.by, null, null, 1); } }
    full(F.comp, X.hdr, g.comp, this.G0.comp); full(F.down, X.b1, g.d0, null, null, 1); full(F.down, X.b2, g.d1); full(F.down, X.b3, g.d2); full(F.tone, X.ldr, g.tone);
    full(F.fxaa, this.target || this.ctx.getCurrentTexture().createView(), g.fxaa, null, ts ? { timestampWrites: ts } : undefined);
  }
  shadows(p) { p.setVertexBuffer(0, this.vb); p.setIndexBuffer(this.ib, 'uint32'); p.setPipeline(this.F.shade); this.meshes.concat(this.brickMesh).forEach((m, i) => p.drawIndexed(m.count, 1, m.first, 0, i)); }   // not a bundle: WebKit rejects depth-only pipelines in bundles
  destroy() { this.keep.forEach(t => t.destroy()); this.sized?.forEach(t => t.destroy()); }
}
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function half(D) { const o = new Uint16Array(D.length); for (let i = 0; i < D.length; i++) { f32[0] = D[i]; const x = u32[0], s = x >> 16 & 0x8000, e = (x >> 23 & 255) - 112; o[i] = e <= 0 ? s : e > 30 ? s | 0x7bff : s | e << 10 | x >> 13 & 0x3ff; } return o; }
