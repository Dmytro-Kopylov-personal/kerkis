const BLIT_WGSL = `
@group(0) @binding(0) var src_tex: texture_2d<f32>;
@group(0) @binding(1) var src_sampler: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs(@builtin(vertex_index) vid: u32) -> VsOut {
  var pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f( 3.0, -1.0),
    vec2f(-1.0,  3.0),
  );
  let p = pos[vid];
  var out: VsOut;
  out.pos = vec4f(p, 0.0, 1.0);
  out.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  return out;
}

@fragment
fn fs(in: VsOut) -> @location(0) vec4f {
  let c = textureSampleLevel(src_tex, src_sampler, in.uv, 0.0);
  return vec4f(clamp(c.rgb, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  if (e === 0x1f) return f ? NaN : (s ? -Infinity : Infinity);
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

export interface FrameParams {
  time: number;
  dt: number;
  frame: number;
  mouseX: number;
  mouseY: number;
  mouseDown: boolean;
}

export class WebGpuComputeEngine {
  readonly width: number;
  readonly height: number;
  readonly hasTimestamps: boolean;
  readonly adapterInfo: string;

  private device: GPUDevice;
  private ctx: GPUCanvasContext;
  private uniformBuf: GPUBuffer;
  private uniformData = new ArrayBuffer(32);
  private uniformF32 = new Float32Array(this.uniformData);
  private uniformU32 = new Uint32Array(this.uniformData);

  private texA: GPUTexture;
  private texB: GPUTexture;
  private ping = false;

  private computeBindGroupLayout: GPUBindGroupLayout;
  private computePipelineLayout: GPUPipelineLayout;
  private computeBindGroupAtoB: GPUBindGroup;
  private computeBindGroupBtoA: GPUBindGroup;
  private computePipeline: GPUComputePipeline | null = null;
  private namedPipelines = new Map<number, GPUComputePipeline>();

  private blitPipeline: GPURenderPipeline;
  private blitBindGroupA: GPUBindGroup;
  private blitBindGroupB: GPUBindGroup;

  private querySet: GPUQuerySet | null = null;
  private queryResolveBuf: GPUBuffer | null = null;
  private queryReadBuf: GPUBuffer | null = null;
  private queryPending = false;
  private compileGen = 0;
  private destroyed = false;
  lastGpuMs: number | null = null;

  private constructor(
    device: GPUDevice,
    ctx: GPUCanvasContext,
    format: GPUTextureFormat,
    width: number,
    height: number,
    hasTimestamps: boolean,
    adapterInfo: string,
  ) {
    this.device = device;
    this.ctx = ctx;
    this.width = width;
    this.height = height;
    this.hasTimestamps = hasTimestamps;
    this.adapterInfo = adapterInfo;

    this.uniformBuf = device.createBuffer({
      size: 32,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });

    const texDesc: GPUTextureDescriptor = {
      size: [width, height],
      format: "rgba16float",
      usage:
        GPUTextureUsage.STORAGE_BINDING |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST,
    };
    this.texA = device.createTexture(texDesc);
    this.texB = device.createTexture(texDesc);

    this.computeBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
        {
          binding: 1,
          visibility: GPUShaderStage.COMPUTE,
          texture: { sampleType: "unfilterable-float" },
        },
        {
          binding: 2,
          visibility: GPUShaderStage.COMPUTE,
          storageTexture: { access: "write-only", format: "rgba16float" },
        },
      ],
    });
    this.computePipelineLayout = device.createPipelineLayout({
      bindGroupLayouts: [this.computeBindGroupLayout],
    });

    this.computeBindGroupAtoB = device.createBindGroup({
      layout: this.computeBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: this.texA.createView() },
        { binding: 2, resource: this.texB.createView() },
      ],
    });
    this.computeBindGroupBtoA = device.createBindGroup({
      layout: this.computeBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuf } },
        { binding: 1, resource: this.texB.createView() },
        { binding: 2, resource: this.texA.createView() },
      ],
    });

    const blitModule = device.createShaderModule({ code: BLIT_WGSL });
    const sampler = device.createSampler({ magFilter: "nearest", minFilter: "nearest" });
    this.blitPipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: blitModule, entryPoint: "vs" },
      fragment: { module: blitModule, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
    });
    this.blitBindGroupA = device.createBindGroup({
      layout: this.blitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.texA.createView() },
        { binding: 1, resource: sampler },
      ],
    });
    this.blitBindGroupB = device.createBindGroup({
      layout: this.blitPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.texB.createView() },
        { binding: 1, resource: sampler },
      ],
    });

    if (hasTimestamps) {
      this.querySet = device.createQuerySet({ type: "timestamp", count: 2 });
      this.queryResolveBuf = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      });
      this.queryReadBuf = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      });
    }

    void device.lost.then((info) => {
      if (!this.destroyed) {
        console.warn(`WebGPU device lost (${info.reason}): ${info.message}`);
        this.destroyed = true;
      }
    });
    device.addEventListener("uncapturederror", (ev) => {
      const gpuErr = (ev as GPUUncapturedErrorEvent).error;
      console.error("WebGPU uncaptured error:", gpuErr?.message ?? ev);
    });
  }

  static async create(
    canvas: HTMLCanvasElement,
    width = 512,
    height = 512,
  ): Promise<WebGpuComputeEngine | null> {
    if (!("gpu" in navigator) || !navigator.gpu) return null;
    let device: GPUDevice | null = null;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      const hasTimestamps = adapter.features.has("timestamp-query");
      const requiredFeatures: GPUFeatureName[] = hasTimestamps ? ["timestamp-query"] : [];
      device = await adapter.requestDevice({ requiredFeatures });
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("webgpu");
      if (!ctx) {
        device.destroy();
        return null;
      }
      const format = navigator.gpu.getPreferredCanvasFormat();
      ctx.configure({ device, format, alphaMode: "opaque" });
      const info = (adapter as unknown as { info?: { vendor?: string; architecture?: string } }).info;
      const label = info?.vendor ? `${info.vendor} ${info.architecture ?? ""}`.trim() : "WebGPU";
      return new WebGpuComputeEngine(device, ctx, format, width, height, hasTimestamps, label);
    } catch {
      device?.destroy();
      return null;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.compileGen++;
    this.namedPipelines.clear();
    this.computePipeline = null;
    this.texA.destroy();
    this.texB.destroy();
    this.uniformBuf.destroy();
    this.querySet?.destroy();
    this.queryResolveBuf?.destroy();
    this.queryReadBuf?.destroy();
    this.device.destroy();
  }

  async compileWgsl(wgsl: string): Promise<{ ok: boolean; error?: string }> {
    if (this.destroyed) return { ok: false, error: "WebGPU engine destroyed." };
    const gen = ++this.compileGen;
    const mod = this.device.createShaderModule({ code: wgsl });
    const info = await mod.getCompilationInfo();
    if (gen !== this.compileGen || this.destroyed) {
      return { ok: true };
    }
    const errs = info.messages.filter((m) => m.type === "error");
    if (errs.length > 0) {
      return {
        ok: false,
        error: errs.map((e) => `WGSL L${e.lineNum}: ${e.message}`).join("\n"),
      };
    }
    try {
      const pipeline = await this.device.createComputePipelineAsync({
        layout: this.computePipelineLayout,
        compute: { module: mod, entryPoint: "main" },
      });
      if (gen !== this.compileGen || this.destroyed) {
        return { ok: true };
      }
      this.computePipeline = pipeline;
      return { ok: true };
    } catch (err) {
      if (gen !== this.compileGen || this.destroyed) {
        return { ok: true };
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  clear() {
    if (this.destroyed) return;
    const zeros = new Uint16Array(this.width * this.height * 4);
    const bytesPerRow = this.width * 8; // rgba16float = 8 bytes/px
    this.device.queue.writeTexture({ texture: this.texA }, zeros, { bytesPerRow }, [this.width, this.height]);
    this.device.queue.writeTexture({ texture: this.texB }, zeros, { bytesPerRow }, [this.width, this.height]);
    this.ping = false;
  }

  /**
   * Synchronous pipeline compilation for Stage 2 multi-kernel Forth staging.
   */
  registerPipelineSync(id: number, wgsl: string) {
    if (this.destroyed) return;
    let pipeline: GPUComputePipeline | null = null;
    this.device.pushErrorScope("validation");
    try {
      const mod = this.device.createShaderModule({ code: wgsl });
      pipeline = this.device.createComputePipeline({
        layout: this.computePipelineLayout,
        compute: { module: mod, entryPoint: "main" },
      });
      this.namedPipelines.set(id, pipeline);
    } finally {
      void this.device.popErrorScope().then((err) => {
        if (err) {
          console.error(`WebGPU validation error registering pipeline ${id}:`, err.message);
          if (pipeline && this.namedPipelines.get(id) === pipeline) {
            this.namedPipelines.delete(id);
          }
        }
      });
    }
  }

  clearNamedPipelines() {
    this.namedPipelines.clear();
  }

  dispatchNamed(id: number, params: FrameParams) {
    if (this.destroyed) return;
    const pipeline = this.namedPipelines.get(id);
    if (!pipeline) return;
    this.uniformF32[0] = params.time;
    this.uniformF32[1] = params.dt;
    this.uniformF32[2] = this.width;
    this.uniformF32[3] = this.height;
    this.uniformU32[4] = params.frame >>> 0;
    this.uniformF32[5] = params.mouseX;
    this.uniformF32[6] = params.mouseY;
    this.uniformU32[7] = params.mouseDown ? 1 : 0;
    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);

    const enc = this.device.createCommandEncoder();
    const cpass = enc.beginComputePass();
    cpass.setPipeline(pipeline);
    cpass.setBindGroup(0, this.ping ? this.computeBindGroupBtoA : this.computeBindGroupAtoB);
    cpass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(this.height / 8));
    cpass.end();
    this.device.queue.submit([enc.finish()]);
  }

  swapBuffers() {
    this.ping = !this.ping;
  }

  present() {
    if (this.destroyed) return;
    let targetTex: GPUTexture;
    try {
      targetTex = this.ctx.getCurrentTexture();
    } catch (err) {
      console.warn("WebGPU getCurrentTexture failed:", err);
      return;
    }
    const enc = this.device.createCommandEncoder();
    const rpass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: targetTex.createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.05, g: 0.05, b: 0.06, a: 1 },
        },
      ],
    });
    rpass.setPipeline(this.blitPipeline);
    // Present the current read-front texture (just swapped into place by swapBuffers)
    rpass.setBindGroup(0, this.ping ? this.blitBindGroupB : this.blitBindGroupA);
    rpass.draw(3);
    rpass.end();
    this.device.queue.submit([enc.finish()]);
  }

  renderFrame(params: FrameParams) {
    if (this.destroyed || !this.computePipeline) return;
    let targetTex: GPUTexture;
    try {
      targetTex = this.ctx.getCurrentTexture();
    } catch (err) {
      console.warn("WebGPU getCurrentTexture failed:", err);
      return;
    }

    this.uniformF32[0] = params.time;
    this.uniformF32[1] = params.dt;
    this.uniformF32[2] = this.width;
    this.uniformF32[3] = this.height;
    this.uniformU32[4] = params.frame >>> 0;
    this.uniformF32[5] = params.mouseX;
    this.uniformF32[6] = params.mouseY;
    this.uniformU32[7] = params.mouseDown ? 1 : 0;
    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);

    const enc = this.device.createCommandEncoder();
    const recordTs = this.hasTimestamps && !this.queryPending && this.querySet;

    const passDesc: GPUComputePassDescriptor = recordTs
      ? {
          timestampWrites: {
            querySet: this.querySet!,
            beginningOfPassWriteIndex: 0,
            endOfPassWriteIndex: 1,
          },
        }
      : {};

    const cpass = enc.beginComputePass(passDesc);
    cpass.setPipeline(this.computePipeline);
    cpass.setBindGroup(0, this.ping ? this.computeBindGroupBtoA : this.computeBindGroupAtoB);
    cpass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(this.height / 8));
    cpass.end();

    if (recordTs && this.queryResolveBuf && this.queryReadBuf) {
      enc.resolveQuerySet(this.querySet!, 0, 2, this.queryResolveBuf, 0);
      enc.copyBufferToBuffer(this.queryResolveBuf, 0, this.queryReadBuf, 0, 16);
    }

    const rpass = enc.beginRenderPass({
      colorAttachments: [
        {
          view: targetTex.createView(),
          loadOp: "clear",
          storeOp: "store",
          clearValue: { r: 0.05, g: 0.05, b: 0.06, a: 1 },
        },
      ],
    });
    rpass.setPipeline(this.blitPipeline);
    // Blit the texture we JUST wrote to (texB when ping=false, texA when ping=true)
    rpass.setBindGroup(0, this.ping ? this.blitBindGroupA : this.blitBindGroupB);
    rpass.draw(3);
    rpass.end();

    this.device.queue.submit([enc.finish()]);
    this.ping = !this.ping;

    if (recordTs && this.queryReadBuf) {
      this.queryPending = true;
      const readBuf = this.queryReadBuf;
      readBuf
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          try {
            if (this.destroyed) return;
            const vals = new BigUint64Array(readBuf.getMappedRange());
            const deltaNs = Number(vals[1] - vals[0]);
            if (deltaNs >= 0 && deltaNs < 1e9) {
              this.lastGpuMs = deltaNs / 1e6;
            }
          } finally {
            try {
              readBuf.unmap();
            } catch {
              // Buffer may already be unmapped or destroyed
            }
            this.queryPending = false;
          }
        })
        .catch(() => {
          try {
            readBuf.unmap();
          } catch {
            // Buffer may never have mapped or may already be destroyed
          }
          this.queryPending = false;
        });
    }
  }

  /**
   * On-demand 3x3 neighborhood readback around (ix, iy) for paused pixel probing
   * in ping-pong exercises. Never called in the animation loop.
   */
  async readPrevPatch(
    centerX: number,
    centerY: number,
  ): Promise<Map<string, [number, number, number, number]>> {
    const out = new Map<string, [number, number, number, number]>();
    const prevTex = this.ping ? this.texB : this.texA;
    // Read a single row-aligned 3x3 box if interior, or fall back to center pixel
    const x0 = Math.max(0, Math.min(this.width - 3, centerX - 1));
    const y0 = Math.max(0, Math.min(this.height - 3, centerY - 1));
    const bytesPerRow = 256; // WebGPU copyTextureToBuffer requires 256-byte row alignment
    const buf = this.device.createBuffer({
      size: bytesPerRow * 3,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const enc = this.device.createCommandEncoder();
    enc.copyTextureToBuffer(
      { texture: prevTex, origin: [x0, y0, 0] },
      { buffer: buf, bytesPerRow },
      [3, 3, 1],
    );
    this.device.queue.submit([enc.finish()]);
    try {
      await buf.mapAsync(GPUMapMode.READ);
      const u16 = new Uint16Array(buf.getMappedRange());
      for (let dy = 0; dy < 3; dy++) {
        const rowOffsetU16 = (dy * bytesPerRow) / 2;
        for (let dx = 0; dx < 3; dx++) {
          const base = rowOffsetU16 + dx * 4;
          out.set(`${x0 + dx},${y0 + dy}`, [
            f16ToF32(u16[base]),
            f16ToF32(u16[base + 1]),
            f16ToF32(u16[base + 2]),
            f16ToF32(u16[base + 3]),
          ]);
        }
      }
      buf.unmap();
    } finally {
      buf.destroy();
    }
    return out;
  }
}
