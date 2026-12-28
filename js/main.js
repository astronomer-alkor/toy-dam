import { openGPU } from './gpu.js';
import { ORG, SIZE, LEVEL, WALL_Y, height, town, makePads, bricks } from './world.js';
import { Water, waterPipes } from './water.js';
import { Physics, initPhysics } from './physics.js';
import { Renderer, TIERS, scenePipes } from './render.js';
import { Orbit, listen, rayAt } from './input.js';
import * as L from './i18n.js';

const $ = id => document.getElementById(id), args = new URLSearchParams(location.search), canvas = $('c'), clampL = v => Math.min(1, Math.max(0, v));
const SPEED = .55, SLOW = .11, manual = args.has('manual');
let gpu, ctx, format, G = null, running = false, raf = 0, last = 0, slow = false, speed = SPEED, level = LEVEL.def, order = ['high', 'med', 'low'], tier, scale = 1, moved = null, poked = false, pendingLevel = null, cam, busy = false;
const orbit = new Orbit(), perf = { n: 0, dt: 0, gpu: 0, cpu: 0, fps: 0, bad: 0, good: 0 };

function message(a, b, reload) { $('load').hidden = true; const m = $('msg'); m.hidden = false; m.querySelector('h1').dataset.t = a; m.querySelector('p').dataset.t = b; const r = m.querySelector('button'); r.hidden = !reload; r.onclick = () => location.reload(); $('bar').hidden = $('hint').hidden = true; $('lang').hidden = false; L.apply(); $('fade').classList.remove('on'); }

async function start(name) { // builds the whole town at one level of detail
  const q = TIERS[name], sp = scenePipes(gpu, q, format), pipes = await gpu.build({ ...waterPipes(gpu), ...sp.pipes }, (n, all) => $('load').style.setProperty('--p', n / all));
  stop(); tier = name; const items = town(); if (moved) items.forEach((o, i) => { if (moved[i]) { o.x = moved[i][0]; o.y = moved[i][1]; } });
  const g = { items }; makePads(town()); const bed = new Float32Array(q.nx * q.ny), dx = SIZE[0] / q.nx; for (let j = 0; j < q.ny; j++) for (let i = 0; i < q.nx; i++) bed[j * q.nx + i] = height(ORG[0] + (i + .5) * dx, ORG[1] + (j + .5) * dx);
  g.water = new Water(gpu, bed, q.nx, q.ny, q, pipes); g.phys = new Physics(items, g.water); g.phys.level0 = level; g.view = new Renderer(gpu, ctx, format, q, bed, items, g.phys.bricksDef, sp.layouts, pipes); g.water.setBodies(g.view.bodyBuf); g.water.reset(level); g.view.attach(g.water); g.time = 0;
  if (gpu.device.features.has('timestamp-query')) { g.qs = gpu.device.createQuerySet({ type: 'timestamp', count: 2 }); g.qb = gpu.buffer(16, GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC); g.qr = gpu.device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); g.water.ts = { querySet: g.qs, beginningOfPassWriteIndex: 0 }; }
  G = g; perf.n = perf.dt = perf.bad = perf.good = 0; size();
}
function stop() { if (!G) return; G.view.destroy(); G.water.destroy(); G.phys.world.free(); G.qs?.destroy(); G.qb?.destroy(); G.qr?.destroy(); G = null; }
function size() { const w = Math.max(2, innerWidth), h = Math.max(2, innerHeight), r = Math.min(devicePixelRatio || 1, 2.5), W = Math.round(w * r), H = Math.round(h * r); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; } const k = Math.min(1, Math.sqrt(TIERS[tier].px / (W * H))) * scale; if (G) G.view.resize(Math.max(2, Math.round(W * k)), Math.max(2, Math.round(H * k))); }

function fill() { // bodies -> buffer shared by the water and the picture
  const D = G.view.bodyData, B = G.phys.bodies; for (let i = 0; i < B.length; i++) {
    const b = B[i], o = i * 20; if (b.static && b.done) continue; b.done = b.static; const p = b.rb.translation(), q = b.rb.rotation(), v = b.rb.linvel(), cz = b.sh.cz; let { x, y, z, w } = q;
    if (b.anchored && (b.sway[0] || b.sway[1])) { const a = -b.sway[1] / 2, c = b.sway[0] / 2; [x, y, z, w] = [a * w + x + c * z, c * w + y - a * z, z + a * y - c * x, w - a * x - c * y]; const l = Math.hypot(x, y, z, w); x /= l; y /= l; z /= l; w /= l; }
    D[o] = p.x + 2 * (x * z + w * y) * cz; D[o + 1] = p.y + 2 * (y * z - w * x) * cz; D[o + 2] = p.z + (1 - 2 * (x * x + y * y)) * cz; D[o + 3] = b.kind === 'brick' ? 10 : cz; D[o + 4] = x; D[o + 5] = y; D[o + 6] = z; D[o + 7] = w; D.set(b.wet, o + 8); D[o + 12] = b.sh.half[0]; D[o + 13] = b.sh.half[1]; D[o + 14] = b.sh.half[2]; D[o + 15] = b.sh.tint; D[o + 16] = v.x; D[o + 17] = v.y; D[o + 18] = v.z; D[o + 19] = b.held ? -1 : b.static ? b.gate ? .75 : .25 : b.sh.mode;
  }
}
export function frame(real) {
  if (!G) return; const t0 = performance.now(), { water, phys, view } = G; if (pendingLevel !== null) { level = pendingLevel; pendingLevel = null; phys.level0 = level; if (!phys.broken) water.reset(level, true); }
  const want = slow ? SLOW : SPEED; speed += (want - speed) * (1 - Math.exp(-real * 9)); const dt = Math.min(real, .034) * speed; G.time += dt;
  const jets = phys.leaksNow(dt, water.vp); phys.step(dt); fill(); orbit.follow(phys.broken ? phys.carried() : 0); cam = orbit.get(real, canvas.width / canvas.height, height); hint();
  const e = gpu.device.createCommandEncoder(); water.encode(e, dt, jets, view.bodyN, G.time); view.draw(e, cam, G.time, water.o.poolA + water.o.poolB, G.qs && { querySet: G.qs, endOfPassWriteIndex: 1 });
  const g = G, time = g.qs && !g.qBusy; if (time) { e.resolveQuerySet(g.qs, 0, 2, g.qb, 0); e.copyBufferToBuffer(g.qb, 0, g.qr, 0, 16); } gpu.q.submit([e.finish()]); water.afterSubmit();
  if (time) { g.qBusy = true; g.qr.mapAsync(GPUMapMode.READ).then(() => { const a = new BigInt64Array(g.qr.getMappedRange()), ms = Number(a[1] - a[0]) / 1e6; if (ms > 0 && ms < 500) perf.gpu += (ms - perf.gpu) * .1; g.qr.unmap(); g.qBusy = false; }, () => {}); }
  if (phys.broken && !G.empty && phys.time > 3) { let hi = 0; for (let y = -.4; y <= .41; y += .1) hi = Math.max(hi, phys.level(y, -.2)); if (hi < .06) { G.empty = 1; $('again').classList.add('call'); } }   // the pond has run dry: offer another go
  perf.cpu += (performance.now() - t0 - perf.cpu) * .1;
}
function loop(now) {
  raf = requestAnimationFrame(loop); const real = last ? (now - last) / 1000 : 1 / 60; last = now; if (busy) return; if (real < .003) return; frame(Math.min(real, .1)); govern(real);
}
/** keeps the frame rate: first fewer pixels, then a coarser town */
function govern(real) {
  if (real > .25) return; perf.n++; perf.dt += real; if (perf.n < 45) return; const ms = perf.dt / perf.n * 1000; perf.n = perf.dt = 0; perf.fps = 1000 / ms; const i = order.indexOf(tier), lim = tier === 'low' ? 27 : 19.5;
  if ($('stats').hidden === false) $('stats').textContent = `${perf.fps.toFixed(0)} fps  gpu ${perf.gpu.toFixed(1)} ms  cpu ${perf.cpu.toFixed(1)} ms\n${tier}  ${G.view.W}×${G.view.H}  cells ${G.water.nx}×${G.water.ny}  drops ≤${G.water.o.poolA + G.water.o.poolB}`;
  if (args.has('tier')) return; perf.bad = ms > lim ? perf.bad + 1 : 0; perf.good = ms < 17.6 && perf.gpu && perf.gpu < 9 ? perf.good + 1 : 0;
  if (perf.bad >= 2) { perf.bad = 0; if (scale > .62) { scale = Math.max(.6, scale * .84); size(); } else if (i < 2 && !G.phys.broken) rebuild(order[i + 1]); else if (scale > .45) { scale *= .85; size(); } } else if (perf.good >= 6 && scale < 1) { perf.good = 0; scale = Math.min(1, scale * 1.1); size(); }
}
async function rebuild(name) { busy = true; $('fade').classList.add('on'); await new Promise(r => setTimeout(r, 140)); scale = 1; await start(name); busy = false; last = 0; $('fade').classList.remove('on'); }

function project(p) { const d = p.map((v, i) => v - cam.eye[i]), dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], z = dt(d, cam.fwd); return [(dt(d, cam.right) / z / cam.tx * .5 + .5) * innerWidth, (.5 - dt(d, cam.up) / z / cam.ty * .5) * innerHeight]; }
function hint() { const h = $('hint'); if (h.hidden) return; const [x, y] = project([.014, .02, .125]); h.style.transform = `translate(${x}px,${y}px)`; }
function again() { if (!G || busy) return; $('fade').classList.add('on'); busy = true; setTimeout(() => { reset(); busy = false; last = 0; $('fade').classList.remove('on'); }, 130); }
export function reset() { $('again').classList.remove('call'); G.empty = 0; G.phys.level0 = level; G.phys.build(false); G.water.reset(level); }

// ---- hands
const cast = (u, v) => { const { o, d } = rayAt(cam, u, v); return { ...G.phys.pick(o, d), o, d }; };
const hands = {
  touched() { canvas.classList.remove('poke', 'move'); },
  tap(u, v) { if (!G || busy) return; const h = cast(u, v); if (!h.p) return; const t = (.013 - h.o[0]) / h.d[0], w = [h.o[1] + h.d[1] * t, h.o[2] + h.d[2] * t], thru = t > 0 && h.p[0] < -.02 && Math.abs(w[0]) < .56 && w[1] > 0 && w[1] < .275;       // pointing through a hole widens it
    if (h.b?.static || thru) { h.b?.static ? G.phys.poke(h.p[1], h.p[2]) : G.phys.poke(w[0], w[1]); if (!poked) { poked = true; $('hint').classList.add('off'); setTimeout(() => $('hint').hidden = true, 400); } } else if (h.b) G.phys.nudge(h.b, h.p, h.d); },
  grab(u, v) { if (!G || busy || G.phys.broken) return false; const h = cast(u, v); if (!h.b || h.b.kind !== 'house') return false; const p = h.b.rb.translation(); G.held = h.b; G.plane = h.p[2]; G.off = [p.x - h.p[0], p.y - h.p[1]]; this.drag(u, v); return true; },
  drag(u, v) { const b = G?.held; if (!b) return; const { o, d } = rayAt(cam, u, v), t = (G.plane - o[2]) / Math.min(d[2], -.05); G.phys.hold(b, Math.min(2.1, Math.max(.05, o[0] + d[0] * t + G.off[0])), Math.min(.72, Math.max(-.72, o[1] + d[1] * t + G.off[1]))); },
  release() { const b = G?.held; if (!b) return; G.held = null; G.phys.drop(b); const p = b.rb.translation(); (moved || (moved = {}))[b.i] = [p.x, p.y]; },
  hover(u, v) { if (!G || !cam || busy) return; const h = cast(u, v); canvas.classList.toggle('poke', !!h.b && h.b.static === true); canvas.classList.toggle('move', !!h.b && h.b.kind === 'house' && !G.phys.broken); } };

function wire() {
  listen(canvas, orbit, hands); addEventListener('resize', size); $('again').onclick = again; $('lang').onclick = () => { L.toggle(); };
  const setSlow = v => { slow = v; $('slow').setAttribute('aria-pressed', v); }; $('slow').onclick = () => setSlow(!slow);
  const lv = $('level'), show = () => lv.style.setProperty('--v', lv.value + '%'); lv.value = Math.round((LEVEL.def - LEVEL.min) / (LEVEL.max - LEVEL.min) * 100); show(); lv.oninput = () => { show(); const v = LEVEL.min + (LEVEL.max - LEVEL.min) * lv.value / 100; if (G?.phys.broken) level = v; else pendingLevel = v; }; lv.onchange = () => { if (G?.phys.broken) again(); };
  addEventListener('keydown', e => { if (e.target === lv || e.metaKey || e.ctrlKey) return; if (e.code === 'KeyR') again(); else if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setSlow(!slow); } else if (e.key.startsWith('Arrow')) { e.preventDefault(); orbit.turn((e.key === 'ArrowLeft') * .12 - (e.key === 'ArrowRight') * .12, (e.key === 'ArrowUp') * .08 - (e.key === 'ArrowDown') * .08); } else if (e.key === '+' || e.key === '=') orbit.zoom(.9); else if (e.key === '-') orbit.zoom(1.1); });
  document.addEventListener('visibilitychange', run); addEventListener('pagehide', e => { cancelAnimationFrame(raf); running = false; if (!e.persisted) { stop(); gpu?.device.destroy(); } }); addEventListener('pageshow', e => { if (e.persisted) run(); });
}
function run() { const on = !document.hidden && !manual; if (on && !running) { last = 0; perf.n = perf.dt = 0; raf = requestAnimationFrame(loop); } if (!on) cancelAnimationFrame(raf); running = on; }

async function boot() {
  L.apply(); $('lang').onclick = () => L.toggle(); [gpu] = await Promise.all([openGPU().catch(() => null), initPhysics()]); if (!gpu) return message('nogpu', 'nogpu2');
  ctx = canvas.getContext('webgpu'); format = navigator.gpu.getPreferredCanvasFormat(); ctx.configure({ device: gpu.device, format, alphaMode: 'opaque' });
  gpu.device.lost.then(i => { if (i.reason === 'destroyed') return; cancelAnimationFrame(raf); G = null; message('lost', 'lost2', true); }); let bad = 0; gpu.device.addEventListener('uncapturederror', e => { console.error(e.error.message.slice(0, 900)); if (++bad === 40) { cancelAnimationFrame(raf); G = null; message('broke', 'lost2', true); } });      // every frame fails: say so instead of showing black
  const small = Math.min(screen.width, screen.height) < 900 && (navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches), soft = gpu.adapter.isFallbackAdapter || gpu.adapter.info?.isFallbackAdapter; if (args.has('stats')) $('stats').hidden = false;
  try { sessionStorage.removeItem('toy-dam-try'); } catch {}
  await start(args.get('tier') in TIERS ? args.get('tier') : soft || small ? 'low' : 'high'); wire(); $('bar').hidden = $('lang').hidden = $('hint').hidden = false; $('load').hidden = true; $('fade').classList.remove('on'); run();
}
boot().catch(e => { console.error(e); message('broke', 'lost2', true); });
if (args.has('manual') || args.has('stats')) window.dam = { frame, project, reset, orbit, perf, hands, start, get G() { return G; }, get cam() { return cam; }, setLevel(v) { pendingLevel = v; }, slow(v) { slow = v; } };
