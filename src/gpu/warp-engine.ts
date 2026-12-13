export interface WarpBenchResult {
  ok: boolean;
  backend: "subgroups" | "workgroup";
  gpuUs: number | null;
  wallMs: number;
  firstWarpOutput: number[];
  error?: string;
}

const ELEMENT_COUNT = 65536; // 2,048 warps of 32 lanes each

export class WebGpuWarpEngine {
  readonly hasSubgroups: boolean;
  readonly hasTimestamps: boolean;
  private device: GPUDevice;
  private inBuf: GPUBuffer;
  private outBuf: GPUBuffer;
  private readBuf: GPUBuffer;
  private querySet: GPUQuerySet | null = null;
  private queryResolveBuf: GPUBuffer | null = null;
  private queryReadBuf: GPUBuffer | null = null;
  private busy = false;

  private constructor(device: GPUDevice, hasSubgroups: boolean, hasTimestamps: boolean) {
    this.device = device;
    this.hasSubgroups = hasSubgroups;
    this.hasTimestamps = hasTimestamps;

    this.inBuf = device.createBuffer({
      size: ELEMENT_COUNT * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    this.outBuf = device.createBuffer({
      size: ELEMENT_COUNT * 4,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
    });
    this.readBuf = device.createBuffer({
      size: 32 * 4,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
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
  }

  static async create(): Promise<WebGpuWarpEngine | null> {
    if (!("gpu" in navigator) || !navigator.gpu) return null;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return null;
      const hasSubgroups = adapter.features.has("subgroups" as GPUFeatureName);
      const hasTimestamps = adapter.features.has("timestamp-query");
      const requiredFeatures: GPUFeatureName[] = [];
      if (hasSubgroups) requiredFeatures.push("subgroups" as GPUFeatureName);
      if (hasTimestamps) requiredFeatures.push("timestamp-query");
      const device = await adapter.requestDevice({ requiredFeatures });
      return new WebGpuWarpEngine(device, hasSubgroups, hasTimestamps);
    } catch {
      return null;
    }
  }

  async runBenchmark(
    wgsl: string,
    backend: "subgroups" | "workgroup",
    firstWarpInputs: number[],
  ): Promise<WarpBenchResult> {
    if (this.busy) {
      return {
        ok: false,
        backend,
        gpuUs: null,
        wallMs: 0,
        firstWarpOutput: [],
        error: "Benchmark already in progress.",
      };
    }
    if (backend === "subgroups" && !this.hasSubgroups) {
      return {
        ok: false,
        backend,
        gpuUs: null,
        wallMs: 0,
        firstWarpOutput: [],
        error: "WebGPU `subgroups` feature is not supported on this browser/adapter.",
      };
    }

    this.busy = true;
    try {
      const mod = this.device.createShaderModule({ code: wgsl });
      const info = await mod.getCompilationInfo();
      const errs = info.messages.filter((m) => m.type === "error");
      if (errs.length > 0) {
        return {
          ok: false,
          backend,
          gpuUs: null,
          wallMs: 0,
          firstWarpOutput: [],
          error: errs.map((e) => `L${e.lineNum}: ${e.message}`).join("\n"),
        };
      }

      const pipeline = await this.device.createComputePipelineAsync({
        layout: "auto",
        compute: { module: mod, entryPoint: "main" },
      });

      // Tile the 32 sample inputs across all 65,536 elements
      const hostIn = new Float32Array(ELEMENT_COUNT);
      for (let i = 0; i < ELEMENT_COUNT; i++) {
        hostIn[i] = firstWarpInputs[i & 31] ?? 0;
      }
      this.device.queue.writeBuffer(this.inBuf, 0, hostIn);

      const bindGroup = this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.inBuf } },
          { binding: 1, resource: { buffer: this.outBuf } },
        ],
      });

      const t0 = performance.now();
      const enc = this.device.createCommandEncoder();
      const passDesc: GPUComputePassDescriptor =
        this.hasTimestamps && this.querySet
          ? {
              timestampWrites: {
                querySet: this.querySet,
                beginningOfPassWriteIndex: 0,
                endOfPassWriteIndex: 1,
              },
            }
          : {};
      const pass = enc.beginComputePass(passDesc);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(ELEMENT_COUNT / 32);
      pass.end();

      enc.copyBufferToBuffer(this.outBuf, 0, this.readBuf, 0, 32 * 4);
      if (this.hasTimestamps && this.querySet && this.queryResolveBuf && this.queryReadBuf) {
        enc.resolveQuerySet(this.querySet, 0, 2, this.queryResolveBuf, 0);
        enc.copyBufferToBuffer(this.queryResolveBuf, 0, this.queryReadBuf, 0, 16);
      }
      this.device.queue.submit([enc.finish()]);

      await this.readBuf.mapAsync(GPUMapMode.READ);
      let outSlice: number[] = [];
      try {
        outSlice = Array.from(new Float32Array(this.readBuf.getMappedRange()).slice());
      } finally {
        this.readBuf.unmap();
      }

      let gpuUs: number | null = null;
      if (this.hasTimestamps && this.queryReadBuf) {
        await this.queryReadBuf.mapAsync(GPUMapMode.READ);
        try {
          const ts = new BigUint64Array(this.queryReadBuf.getMappedRange());
          const ns = Number(ts[1] - ts[0]);
          if (ns >= 0 && ns < 1e9) gpuUs = ns / 1000;
        } finally {
          this.queryReadBuf.unmap();
        }
      }

      return {
        ok: true,
        backend,
        gpuUs,
        wallMs: performance.now() - t0,
        firstWarpOutput: outSlice,
      };
    } catch (err) {
      return {
        ok: false,
        backend,
        gpuUs: null,
        wallMs: 0,
        firstWarpOutput: [],
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      this.busy = false;
    }
  }
}
