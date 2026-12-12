import { CpuFallbackEngine, evaluatePixelProbe } from "../core/cpu-probe.ts";
import { compileForthKernel } from "../core/kernel-compiler.ts";
import type { CompileResult, ConcreteValue, ProbeResult, StackItem } from "../core/types.ts";
import { WebGpuComputeEngine } from "../gpu/engine.ts";
import { STAGE1_LESSONS } from "../lessons/stage1.ts";

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return "NaN";
  return Math.abs(n) >= 100 ? n.toFixed(1) : n.toFixed(3);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function renderConcreteValue(val?: ConcreteValue): string {
  if (!val) return `<span class="stack-val">—</span>`;
  switch (val.type) {
    case "f32": {
      const pct = Math.round(clamp01(val.v) * 100);
      return `
        <div class="stack-val">${fmtNum(val.v)}</div>
        <div class="val-bar"><div class="val-bar-fill" style="width:${pct}%"></div></div>
      `;
    }
    case "i32":
    case "u32":
      return `<div class="stack-val">${val.v}</div>`;
    case "bool":
      return `<div class="stack-val" style="color:${val.v ? "var(--ok)" : "var(--ink-muted)"}">${val.v ? "TRUE" : "FALSE"}</div>`;
    case "vec2f":
      return `<div class="stack-val">(${fmtNum(val.v[0])}, ${fmtNum(val.v[1])})</div>`;
    case "vec3f":
      return `<div class="stack-val">(${fmtNum(val.v[0])}, ${fmtNum(val.v[1])}, ${fmtNum(val.v[2])})</div>`;
    case "vec4f": {
      const r = Math.round(clamp01(val.v[0]) * 255);
      const g = Math.round(clamp01(val.v[1]) * 255);
      const b = Math.round(clamp01(val.v[2]) * 255);
      return `
        <div class="stack-val">
          <span class="color-swatch" style="background:rgb(${r},${g},${b})"></span>
          <span>(${fmtNum(val.v[0])}, ${fmtNum(val.v[1])}, ${fmtNum(val.v[2])})</span>
        </div>
      `;
    }
  }
}

function renderStackColumn(
  symbolic: StackItem[],
  concrete: ConcreteValue[] | undefined,
): string {
  if (symbolic.length === 0) {
    return `<div class="stack-empty">(empty stack)</div>`;
  }
  const cards: string[] = [];
  for (let i = symbolic.length - 1; i >= 0; i--) {
    const sym = symbolic[i];
    const conc = concrete?.[i];
    const isTop = i === symbolic.length - 1;
    const slotLabel = isTop ? "TOP" : `-${symbolic.length - 1 - i}`;
    cards.push(`
      <div class="stack-card ${isTop ? "top" : ""}">
        <div class="stack-card-row">
          <span class="stack-slot-tag">${slotLabel}</span>
          <span class="stack-ssa">${escapeHtml(sym.id)}</span>
          <span class="stack-type">${sym.type}</span>
        </div>
        ${renderConcreteValue(conc)}
      </div>
    `);
  }
  return cards.join("");
}

export interface WorkbenchController {
  mount: () => Promise<void>;
  setActive: (active: boolean) => void;
  loadLesson: (lessonId: string, customCode?: string) => Promise<void>;
}

export function createWorkbenchView(
  container: HTMLElement,
  toolbarContainer: HTMLElement,
): WorkbenchController {
  let initialized = false;
  let visible = false;

  let gpu: WebGpuComputeEngine | null = null;
  let cpuFallback: CpuFallbackEngine | null = null;
  let simWidth = 512;
  let simHeight = 512;

  let running = true;
  let simTime = 0;
  let frameCount = 0;
  let lastRaf = performance.now();
  let fpsAccum = 0;
  let fpsFrames = 0;
  let emaPassMs: number | null = null;

  let probeU = 0.5;
  let probeV = 0.5;
  let mouseX = 0.5;
  let mouseY = 0.5;
  let mouseDown = false;

  let lastGoodCompile: CompileResult | null = null;
  let lastGoodSource = "";
  let activeStepIndex = 0;
  let lastProbe: ProbeResult | null = null;
  let cachedGpuPatch: Map<string, [number, number, number, number]> | null = null;

  // DOM refs populated on mount
  let lessonSelect!: HTMLSelectElement;
  let playBtn!: HTMLButtonElement;
  let stepFrameBtn!: HTMLButtonElement;
  let resetBtn!: HTMLButtonElement;
  let backendTag!: HTMLElement;
  let fpsTag!: HTMLElement;
  let passTag!: HTMLElement;
  let lessonNum!: HTMLElement;
  let lessonTitle!: HTMLElement;
  let lessonParadigm!: HTMLElement;
  let lessonDesc!: HTMLElement;
  let lessonChallenge!: HTMLElement;
  let compileStatus!: HTMLElement;
  let codeEditor!: HTMLTextAreaElement;
  let errorBanner!: HTMLElement;
  let stepPrevBtn!: HTMLButtonElement;
  let stepNextBtn!: HTMLButtonElement;
  let stepSlider!: HTMLInputElement;
  let stepCounter!: HTMLElement;
  let sparkline!: HTMLElement;
  let tokenStrip!: HTMLElement;
  let canvasFrame!: HTMLElement;
  let canvas!: HTMLCanvasElement;
  let probeCrosshair!: HTMLElement;
  let probeReadout!: HTMLElement;
  let maxDepthTag!: HTMLElement;
  let stackBody!: HTMLElement;
  let wgslMeta!: HTMLElement;
  let wgslBody!: HTMLElement;

  const updateProbe = () => {
    if (!lastGoodCompile || !lastGoodCompile.ok) return;
    const ix = Math.min(simWidth - 1, Math.max(0, Math.floor(probeU * simWidth)));
    const iy = Math.min(simHeight - 1, Math.max(0, Math.floor(probeV * simHeight)));

    const samplePrev = (x: number, y: number): [number, number, number, number] => {
      if (cpuFallback) return cpuFallback.samplePrev(x, y);
      if (cachedGpuPatch) return cachedGpuPatch.get(`${x},${y}`) ?? [0, 0, 0, 1];
      return [0, 0, 0, 1];
    };

    lastProbe = evaluatePixelProbe(
      lastGoodSource,
      {
        ix,
        iy,
        width: simWidth,
        height: simHeight,
        time: simTime,
        dt: 1 / 60,
        frame: frameCount,
        mouseX,
        mouseY,
        mouseDown,
        samplePrev,
      },
      true,
    );

    const px = lastProbe.outputPixel;
    const rgbStr = px ? `rgb(${fmtNum(px[0])}, ${fmtNum(px[1])}, ${fmtNum(px[2])})` : "—";
    probeReadout.textContent = `px(${ix}, ${iy}) · uv(${probeU.toFixed(2)}, ${probeV.toFixed(2)}) · ${rgbStr}`;
    renderInspector(false);
  };

  const renderInspector = (scrollToActive = false) => {
    const comp = lastGoodCompile;
    if (!comp || !comp.ok || comp.trace.length === 0) return;

    const clamped = Math.min(Math.max(0, activeStepIndex), comp.trace.length - 1);
    activeStepIndex = clamped;
    const step = comp.trace[clamped];
    const probeStep = lastProbe?.steps[clamped];

    stepSlider.max = String(comp.trace.length - 1);
    stepSlider.value = String(clamped);
    stepCounter.textContent = `${clamped + 1} / ${comp.trace.length}`;
    maxDepthTag.textContent = `max depth ${comp.maxStackDepth}`;

    sparkline.querySelectorAll(".spark-bar").forEach((el, idx) => {
      el.classList.toggle("active", idx === clamped);
    });
    tokenStrip.querySelectorAll(".tok-pill").forEach((el, idx) => {
      el.classList.toggle("active", idx === clamped);
      if (scrollToActive && idx === clamped) {
        (el as HTMLElement).scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });

    const callCrumb =
      step.callStack.length > 0
        ? `<span style="color:var(--ink-muted)">${step.callStack.join(" → ")} · </span>`
        : "";
    const zeroCostBanner =
      step.emittedLines.length === 0 && step.opKind === "stack"
        ? `<div class="zero-cost-badge">0 GPU instructions emitted — ${escapeHtml(step.note ?? "compile-time stack alias")}</div>`
        : step.note
          ? `<div class="zero-cost-badge" style="color:var(--amber);border-color:rgba(230,168,62,0.4);background:rgba(230,168,62,0.1)">${escapeHtml(step.note)}</div>`
          : "";

    stackBody.innerHTML = `
      <div class="active-op-card">
        <div>
          ${callCrumb}<span class="active-op-word">${escapeHtml(step.token.raw)}</span>
        </div>
        <span class="active-op-effect">${escapeHtml(step.stackEffect)}</span>
      </div>
      ${zeroCostBanner}
      <div class="stack-columns">
        <div>
          <div class="stack-col-title">Stack Before (${step.stackBefore.length})</div>
          <div class="stack-list">${renderStackColumn(step.stackBefore, probeStep?.stackBefore)}</div>
        </div>
        <div class="stack-arrow">→</div>
        <div>
          <div class="stack-col-title">Stack After (${step.stackAfter.length})</div>
          <div class="stack-list">${renderStackColumn(step.stackAfter, probeStep?.stackAfter)}</div>
        </div>
      </div>
    `;

    const hlSet = new Set(step.emittedLines);
    let firstHighlighted: HTMLElement | null = null;
    wgslBody.querySelectorAll<HTMLElement>(".wgsl-line").forEach((el) => {
      const ln = Number(el.dataset.line);
      const isHl = hlSet.has(ln);
      el.classList.toggle("highlighted", isHl);
      if (isHl && !firstHighlighted) firstHighlighted = el;
    });
    if (scrollToActive && firstHighlighted) {
      (firstHighlighted as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  };

  const renderScrubberAndWgsl = (comp: CompileResult) => {
    const maxD = Math.max(1, comp.maxStackDepth);
    sparkline.innerHTML = comp.trace
      .map((s, idx) => {
        const hPct = Math.max(12, Math.round((s.stackAfter.length / maxD) * 100));
        return `<div class="spark-bar op-${s.opKind}" data-idx="${idx}" style="height:${hPct}%" title="#${idx + 1} ${escapeHtml(s.token.raw)} (depth ${s.stackAfter.length})"></div>`;
      })
      .join("");

    tokenStrip.innerHTML = comp.trace
      .map(
        (s, idx) =>
          `<button class="tok-pill op-${s.opKind}" data-idx="${idx}">${escapeHtml(s.token.raw)}</button>`,
      )
      .join("");

    const wgslLines = (comp.wgsl ?? "").split("\n");
    wgslMeta.textContent = `${wgslLines.length} lines · ${comp.trace.length} steps`;
    wgslBody.innerHTML = wgslLines
      .map(
        (line, idx) =>
          `<div class="wgsl-line" data-line="${idx + 1}"><span class="wgsl-lineno">${idx + 1}</span><span class="wgsl-code">${escapeHtml(line)}</span></div>`,
      )
      .join("");
  };

  const compileAndApply = async (source: string, resetSim = false) => {
    const t0 = performance.now();
    const res = compileForthKernel(source);
    const compileMs = performance.now() - t0;

    if (!res.ok || !res.wgsl) {
      compileStatus.textContent = "Error (keeping last valid kernel)";
      compileStatus.style.color = "var(--err)";
      const loc = res.error?.token ? `L${res.error.token.line}:${res.error.token.col} ` : "";
      const hint = res.error?.hint ? ` — ${res.error.hint}` : "";
      errorBanner.textContent = `${loc}${res.error?.message ?? "Compile error"}${hint}`;
      errorBanner.classList.add("visible");
      return;
    }

    if (gpu) {
      const gpuRes = await gpu.compileWgsl(res.wgsl);
      if (!gpuRes.ok) {
        compileStatus.textContent = "WGSL validation error";
        compileStatus.style.color = "var(--err)";
        errorBanner.textContent = gpuRes.error ?? "WGSL compilation failed";
        errorBanner.classList.add("visible");
        return;
      }
      if (resetSim) gpu.clear();
    } else if (cpuFallback) {
      cpuFallback.setSource(source);
      if (resetSim) cpuFallback.clear();
    }

    errorBanner.classList.remove("visible");
    compileStatus.textContent = `OK · ${compileMs.toFixed(1)} ms`;
    compileStatus.style.color = "var(--ok)";

    lastGoodCompile = res;
    lastGoodSource = source;
    if (resetSim) {
      frameCount = 0;
      simTime = 0;
      activeStepIndex = Math.max(0, res.trace.length - 1);
    } else {
      activeStepIndex = Math.min(activeStepIndex, Math.max(0, res.trace.length - 1));
    }

    renderScrubberAndWgsl(res);
    updateProbe();
  };

  const renderOnce = (dt: number) => {
    simTime += dt;
    const params = {
      time: simTime,
      dt,
      frame: frameCount,
      mouseX,
      mouseY,
      mouseDown,
    };
    if (gpu) {
      gpu.renderFrame(params);
      if (gpu.lastGpuMs !== null) {
        emaPassMs = emaPassMs === null ? gpu.lastGpuMs : emaPassMs * 0.85 + gpu.lastGpuMs * 0.15;
      }
    } else if (cpuFallback) {
      const ms = cpuFallback.renderFrame(params);
      emaPassMs = emaPassMs === null ? ms : emaPassMs * 0.85 + ms * 0.15;
    }
    frameCount++;
  };

  const loadLesson = async (id: string, customCode?: string) => {
    if (!initialized) await mount();
    const lesson = STAGE1_LESSONS.find((l) => l.id === id) ?? STAGE1_LESSONS[0];
    lessonSelect.value = lesson.id;
    lessonNum.textContent = lesson.num;
    lessonTitle.textContent = lesson.title;
    lessonParadigm.textContent = lesson.paradigm;
    lessonDesc.textContent = lesson.summary;
    lessonChallenge.textContent = `Try: ${lesson.challenge}`;
    const codeToUse = customCode ?? lesson.code;
    codeEditor.value = codeToUse;
    cachedGpuPatch = null;
    await compileAndApply(codeToUse, true);
  };

  const mount = async () => {
    if (initialized) return;
    initialized = true;

    toolbarContainer.innerHTML = `
      <select id="lessonSelect" class="lesson-select"></select>
      <button id="playBtn" class="btn primary">Pause</button>
      <button id="stepFrameBtn" class="btn">Step</button>
      <button id="resetBtn" class="btn">Reset</button>
      <div class="telemetry">
        <span><strong id="backendTag">...</strong></span>
        <span>FPS <strong id="fpsTag">0</strong></span>
        <span>PASS <strong id="passTag">—</strong></span>
      </div>
    `;

    container.innerHTML = `
      <section class="lesson-bar">
        <div class="lesson-meta">
          <div class="lesson-headline">
            <span id="lessonNum" class="lesson-num">01</span>
            <strong id="lessonTitle"></strong>
            <span id="lessonParadigm" class="lesson-paradigm"></span>
          </div>
          <div id="lessonDesc" class="lesson-desc"></div>
        </div>
        <div id="lessonChallenge" class="lesson-challenge"></div>
      </section>

      <div class="grid">
        <section class="pane">
          <div class="pane-head">
            <span>Forth Kernel &amp; Token Scrubber</span>
            <div class="pane-head-right"><span id="compileStatus"></span></div>
          </div>
          <div class="editor-wrap">
            <textarea id="codeEditor" class="code-input" spellcheck="false"></textarea>
            <div id="errorBanner" class="error-banner"></div>
            <div class="scrubber-bar">
              <div class="scrubber-controls">
                <button id="stepPrevBtn" class="btn" title="Previous token (Alt+Left)">←</button>
                <input id="stepSlider" class="scrubber-range" type="range" min="0" max="0" value="0" />
                <button id="stepNextBtn" class="btn" title="Next token (Alt+Right)">→</button>
                <span id="stepCounter" class="step-counter">0 / 0</span>
              </div>
              <div id="sparkline" class="sparkline" title="Stack depth at each token (click to jump)"></div>
              <div id="tokenStrip" class="token-strip"></div>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>Live Compute Canvas &amp; Pixel Probe</span>
            <div class="pane-head-right">
              <span id="probeReadout" class="probe-readout">Click canvas to probe pixel</span>
            </div>
          </div>
          <div class="canvas-stage">
            <div id="canvasFrame" class="canvas-frame">
              <canvas id="gpuCanvas"></canvas>
              <div id="probeCrosshair" class="probe-crosshair" style="left:50%;top:50%"></div>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>Visual Stack Inspector (Probed Pixel)</span>
            <div class="pane-head-right"><span id="maxDepthTag"></span></div>
          </div>
          <div id="stackBody" class="stack-body"></div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>Emitted SSA WGSL (Source-Mapped)</span>
            <div class="pane-head-right"><span id="wgslMeta"></span></div>
          </div>
          <div id="wgslBody" class="wgsl-body"></div>
        </section>
      </div>
    `;

    lessonSelect = toolbarContainer.querySelector("#lessonSelect")!;
    playBtn = toolbarContainer.querySelector("#playBtn")!;
    stepFrameBtn = toolbarContainer.querySelector("#stepFrameBtn")!;
    resetBtn = toolbarContainer.querySelector("#resetBtn")!;
    backendTag = toolbarContainer.querySelector("#backendTag")!;
    fpsTag = toolbarContainer.querySelector("#fpsTag")!;
    passTag = toolbarContainer.querySelector("#passTag")!;
    lessonNum = container.querySelector("#lessonNum")!;
    lessonTitle = container.querySelector("#lessonTitle")!;
    lessonParadigm = container.querySelector("#lessonParadigm")!;
    lessonDesc = container.querySelector("#lessonDesc")!;
    lessonChallenge = container.querySelector("#lessonChallenge")!;
    compileStatus = container.querySelector("#compileStatus")!;
    codeEditor = container.querySelector("#codeEditor")!;
    errorBanner = container.querySelector("#errorBanner")!;
    stepPrevBtn = container.querySelector("#stepPrevBtn")!;
    stepNextBtn = container.querySelector("#stepNextBtn")!;
    stepSlider = container.querySelector("#stepSlider")!;
    stepCounter = container.querySelector("#stepCounter")!;
    sparkline = container.querySelector("#sparkline")!;
    tokenStrip = container.querySelector("#tokenStrip")!;
    canvasFrame = container.querySelector("#canvasFrame")!;
    canvas = container.querySelector("#gpuCanvas")!;
    probeCrosshair = container.querySelector("#probeCrosshair")!;
    probeReadout = container.querySelector("#probeReadout")!;
    maxDepthTag = container.querySelector("#maxDepthTag")!;
    stackBody = container.querySelector("#stackBody")!;
    wgslMeta = container.querySelector("#wgslMeta")!;
    wgslBody = container.querySelector("#wgslBody")!;

    for (const lesson of STAGE1_LESSONS) {
      const opt = document.createElement("option");
      opt.value = lesson.id;
      opt.textContent = `${lesson.num} — ${lesson.title}`;
      lessonSelect.appendChild(opt);
    }

    gpu = await WebGpuComputeEngine.create(canvas, 512, 512);
    cpuFallback = gpu ? null : new CpuFallbackEngine(canvas, 128, 128);
    simWidth = gpu ? gpu.width : cpuFallback!.width;
    simHeight = gpu ? gpu.height : cpuFallback!.height;
    backendTag.textContent = gpu ? `WebGPU ${simWidth}²` : `CPU ${simWidth}²`;

    lessonSelect.addEventListener("change", () => void loadLesson(lessonSelect.value));
    codeEditor.addEventListener("input", () => void compileAndApply(codeEditor.value, false));

    playBtn.addEventListener("click", async () => {
      running = !running;
      playBtn.textContent = running ? "Pause" : "Run";
      playBtn.classList.toggle("primary", running);
      if (!running && gpu && lastGoodCompile?.usedPingPong) {
        cachedGpuPatch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
        updateProbe();
      }
    });

    stepFrameBtn.addEventListener("click", async () => {
      running = false;
      playBtn.textContent = "Run";
      playBtn.classList.remove("primary");
      renderOnce(1 / 60);
      if (gpu && lastGoodCompile?.usedPingPong) {
        cachedGpuPatch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
      }
      updateProbe();
    });

    resetBtn.addEventListener("click", () => {
      frameCount = 0;
      simTime = 0;
      gpu?.clear();
      cpuFallback?.clear();
      cachedGpuPatch = null;
      renderOnce(1 / 60);
      updateProbe();
    });

    const setStep = (idx: number) => {
      if (!lastGoodCompile) return;
      activeStepIndex = Math.min(Math.max(0, idx), Math.max(0, lastGoodCompile.trace.length - 1));
      renderInspector(true);
    };

    stepSlider.addEventListener("input", () => setStep(Number(stepSlider.value)));
    stepPrevBtn.addEventListener("click", () => setStep(activeStepIndex - 1));
    stepNextBtn.addEventListener("click", () => setStep(activeStepIndex + 1));

    sparkline.addEventListener("click", (e) => {
      const bar = (e.target as HTMLElement).closest<HTMLElement>(".spark-bar");
      if (bar?.dataset.idx) setStep(Number(bar.dataset.idx));
    });

    tokenStrip.addEventListener("click", (e) => {
      const pill = (e.target as HTMLElement).closest<HTMLElement>(".tok-pill");
      if (pill?.dataset.idx) setStep(Number(pill.dataset.idx));
    });

    window.addEventListener("keydown", (e) => {
      if (!visible) return;
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        setStep(activeStepIndex - 1);
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        setStep(activeStepIndex + 1);
      }
    });

    const updatePointerFromEvent = async (e: PointerEvent, isClickOrDrag: boolean) => {
      const rect = canvasFrame.getBoundingClientRect();
      const u = clamp01((e.clientX - rect.left) / rect.width);
      const v = clamp01((e.clientY - rect.top) / rect.height);
      mouseX = u;
      mouseY = v;
      if (isClickOrDrag) {
        probeU = u;
        probeV = v;
        probeCrosshair.style.left = `${(u * 100).toFixed(2)}%`;
        probeCrosshair.style.top = `${(v * 100).toFixed(2)}%`;
        if (!running && gpu && lastGoodCompile?.usedPingPong) {
          cachedGpuPatch = await gpu.readPrevPatch(
            Math.floor(u * simWidth),
            Math.floor(v * simHeight),
          );
        }
        updateProbe();
      }
    };

    canvasFrame.addEventListener("pointerdown", (e) => {
      mouseDown = true;
      canvasFrame.setPointerCapture(e.pointerId);
      void updatePointerFromEvent(e, true);
    });
    canvasFrame.addEventListener("pointermove", (e) => {
      void updatePointerFromEvent(e, mouseDown);
    });
    canvasFrame.addEventListener("pointerup", () => {
      mouseDown = false;
    });
    canvasFrame.addEventListener("pointercancel", () => {
      mouseDown = false;
    });

    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastRaf) / 1000));
      lastRaf = now;
      if (visible && running) {
        renderOnce(dt);
        fpsAccum += dt;
        fpsFrames++;
        if (fpsAccum >= 0.4) {
          fpsTag.textContent = String(Math.round(fpsFrames / fpsAccum));
          if (emaPassMs !== null) {
            passTag.textContent =
              emaPassMs < 1.0
                ? `${Math.round(emaPassMs * 1000)} µs`
                : `${emaPassMs.toFixed(1)} ms`;
          }
          fpsAccum = 0;
          fpsFrames = 0;
          updateProbe();
        }
      }
      requestAnimationFrame(loop);
    };

    await loadLesson(STAGE1_LESSONS[0].id);
    requestAnimationFrame(loop);
  };

  return {
    mount,
    setActive(active: boolean) {
      visible = active;
      container.hidden = !active;
      toolbarContainer.hidden = !active;
    },
    loadLesson,
  };
}
