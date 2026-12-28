// Thin helpers over WebGPU.
export async function openGPU() {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return null;
  const want = {}, L = adapter.limits;
  for (const k of ['maxStorageBuffersPerShaderStage']) want[k] = Math.min(L[k], 10);
  const features = ['timestamp-query'].filter(f => adapter.features.has(f));
  const device = await adapter.requestDevice({ requiredLimits: want, requiredFeatures: features });
  return new GPU(adapter, device);
}
export class GPU {
  constructor(adapter, device) { this.adapter = adapter; this.device = device; this.q = device.queue; this.mods = new Map(); }
  module(code, label) {
    if (!this.mods.has(code)) {
      const m = this.device.createShaderModule({ code, label });
      this.mods.set(code, m);
      m.getCompilationInfo?.().then(i => { for (const e of i.messages) if (e.type === 'error') console.error(`${label}:${e.lineNum}:${e.linePos} ${e.message}\n${code.split('\n')[e.lineNum - 1]}`); });
    }
    return this.mods.get(code);
  }
  buffer(size, usage, data) {
    const b = this.device.createBuffer({ size: Math.max(16, Math.ceil(size / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST });
    if (data) this.q.writeBuffer(b, 0, data);
    return b;
  }
  storage(size, data, extra = 0) { return this.buffer(size, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | extra, data); }
  uniform(size) { return this.buffer(size, GPUBufferUsage.UNIFORM); }
  texture(size, format, usage, o = {}) { return this.device.createTexture({ size, format, usage, ...o }); }
  compute(code, entry, label = entry) { return this.device.createComputePipeline({ label, layout: 'auto', compute: { module: this.module(code, label), entryPoint: entry } }); }
  /** res: {binding: GPUBuffer | GPUTextureView | GPUSampler} */
  bind(pipe, res, group = 0) {
    return this.device.createBindGroup({ layout: pipe.getBindGroupLayout(group), entries: Object.entries(res).map(([k, r]) => ({ binding: +k, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });
  }
}
