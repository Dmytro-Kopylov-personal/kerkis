import { CpuFallbackEngine, evaluatePixelProbe } from "../core/cpu-probe.ts";
import { escapeHtml } from "../core/html.ts";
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
  highlightNewIds?: Set<string>,
): string {
  if (symbolic.length === 0) {
    return `<div class="stack-empty">(empty stack)</div>`;
  }
  const cards: string[] = [];
  for (let i = symbolic.length - 1; i >= 0; i--) {
    const sym = symbolic[i];
    const conc = concrete?.[i];
    const isTop = i === symbolic.length - 1;
    const isNew = highlightNewIds?.has(sym.id) ?? false;
    const slotLabel = isTop ? "TOP" : `-${symbolic.length - 1 - i}`;
    cards.push(`
      <div class="stack-card ${isTop ? "top" : ""} ${isNew ? "is-new" : ""}">
        <div class="stack-card-row">
          <span class="stack-slot-tag">${slotLabel}${isNew ? ` <em class="new-badge">NEW</em>` : ""}</span>
          <span class="stack-ssa">${escapeHtml(sym.id)}</span>
          <span class="stack-type">${sym.type}</span>
        </div>
        ${renderConcreteValue(conc)}
      </div>
    `);
  }
  return cards.join("");
}

const WORD_REFERENCE_HTML = `
  <div class="ref-panel-inner">
      <div class="ref-head">
      <div>
        <strong>Kerkis Stage 1 · Quick Guide &amp; Word Reference</strong>
        <span class="ref-sub">Think of <code>( before -- after )</code> like a TypeScript function signature (rightmost item is on TOP). <code>f32</code> = decimal number · <code>vec4f</code> = RGBA color <code>[0..1]</code>.</span>
      </div>
      <button id="closeRefBtn" class="btn">Close (Esc)</button>
    </div>

    <div class="ref-howto">
      <span><strong>1. Edit live</strong> in Pane 1 — typos keep the last working GPU shader alive.</span>
      <span><strong>2. Click canvas</strong> in Pane 2 to pin the Pixel Probe crosshair (drag to paint in Ex 06–07).</span>
      <span><strong>3. Scrub tokens</strong> with slider, pills, or <code>Alt+←/→</code> to inspect Pane 3 (Stack) &amp; Pane 4 (WGSL).</span>
      <span><strong>4. Watch the Sparkline</strong> — tall bars mean deep stack; factor with <code>: NAME ... ;</code> to stay shallow.</span>
    </div>

    <div class="ref-grid">
      <div class="ref-group">
        <div class="ref-group-title">Inputs (Per-Pixel &amp; Global)</div>
        <div class="ref-row"><code>X</code> <code>Y</code> <span>( -- f32 ) Normalized 0..1 pixel coords</span></div>
        <div class="ref-row"><code>IX</code> <code>IY</code> <span>( -- f32 ) Integer pixel coords (0..511 on WebGPU, 0..127 on CPU)</span></div>
        <div class="ref-row"><code>T</code> <code>DT</code> <span>( -- f32 ) Elapsed seconds &amp; frame delta</span></div>
        <div class="ref-row"><code>FRAME</code> <span>( -- f32 ) Frame counter (0, 1, 2…)</span></div>
        <div class="ref-row"><code>MX</code> <code>MY</code> <span>( -- f32 ) Mouse position 0..1</span></div>
        <div class="ref-row"><code>MDOWN</code> <span>( -- bool ) True while mouse pressed</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Stack Combinators (No Emitted WGSL)</div>
        <div class="ref-row"><code>DUP</code> <span>( a -- a a ) Clone top</span></div>
        <div class="ref-row"><code>DROP</code> <span>( a -- ) Discard top</span></div>
        <div class="ref-row"><code>SWAP</code> <span>( a b -- b a ) Exchange top two</span></div>
        <div class="ref-row"><code>OVER</code> <span>( a b -- a b a ) Copy 2nd to top</span></div>
        <div class="ref-row"><code>ROT</code> <span>( a b c -- b c a ) Pull 3rd to top</span></div>
        <div class="ref-row"><code>-ROT</code> <code>NIP</code> <code>TUCK</code> <code>2DUP</code> <span>Extra shuffles</span></div>
        <div class="ref-row"><code>&gt;R</code> <code>R&gt;</code> <code>R@</code> <span>Stash/pop compile-time return stack</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Math &amp; Branchless Algebra</div>
        <div class="ref-row"><code>+</code> <code>-</code> <code>*</code> <code>/</code> <code>MOD</code> <span>Scalar or vector (broadcasts f32)</span></div>
        <div class="ref-row"><code>SIN</code> <code>COS</code> <code>SQRT</code> <code>ABS</code> <code>NEG</code> <span>Unary math</span></div>
        <div class="ref-row"><code>FLOOR</code> <code>FRACT</code> <code>SAT</code> <span>Rounding &amp; 0..1 clamp</span></div>
        <div class="ref-row"><code>CLAMP</code> <span>( x lo hi -- y ) Bound x</span></div>
        <div class="ref-row"><code>SMOOTHSTEP</code> <span>( e0 e1 x -- s ) Smooth 0..1 edge</span></div>
        <div class="ref-row"><code>MIX</code> <span>( a b t -- val ) Linear blend</span></div>
        <div class="ref-row"><code>SELECT</code> <span>( false true cond -- val ) Branchless pick</span></div>
        <div class="ref-row"><code>&lt;</code> <code>&gt;</code> <code>=</code> <code>AND</code> <code>OR</code> <code>NOT</code> <span>Comparisons &amp; bools</span></div>
        <div class="ref-row"><code>HASH</code> <span>( x y -- f32 ) Deterministic 0..1 noise</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Vectors, Pixel I/O &amp; Factoring</div>
        <div class="ref-row"><code>RGB</code> <span>( r g b -- vec4f ) Pack opaque color</span></div>
        <div class="ref-row"><code>RGBA</code> <code>VEC2</code> <code>VEC3</code> <span>Vector constructors</span></div>
        <div class="ref-row"><code>.R</code> <code>.G</code> <code>.B</code> <code>.A</code> <code>.X</code> <code>.Y</code> <span>Extract channel</span></div>
        <div class="ref-row"><code>PX@</code> <span>( ix iy -- vec4f ) Read previous frame (wraps)</span></div>
        <div class="ref-row"><code>PX!</code> <span>( vec4f -- ) Store output pixel</span></div>
        <div class="ref-row"><code>: NAME ... ;</code> <span>Define reusable inlined word</span></div>
        <div class="ref-row"><code>IF ... ELSE ... THEN</code> <span>Balanced conditional</span></div>
        <div class="ref-row"><code>N 0 DO ... LOOP</code> <span>Bounded loop (<code>I</code> = index)</span></div>
      </div>
    </div>
  </div>
`;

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
  let lastFrameRendered = 0;
  let lastDt = 1 / 60;
  let lastRaf = performance.now();
  let rafId: number | null = null;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let emaPassMs: number | null = null;
  let compileSeq = 0;
  let compileTimer: number | null = null;
  let copyTimer: number | null = null;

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
  let copyWgslBtn!: HTMLButtonElement;
  let refToggleBtnRef: HTMLButtonElement | null = null;
  let refDrawerRef: HTMLElement | null = null;
  let syncLoopRef: (() => void) | null = null;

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
        dt: lastDt,
        frame: lastFrameRendered,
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
        ? `<span style="color:var(--ink-muted)">${step.callStack.map(escapeHtml).join(" → ")} · </span>`
        : "";
    const zeroCostBanner =
      step.emittedLines.length === 0 && step.opKind === "stack"
        ? `<div class="zero-cost-badge">${escapeHtml(step.note ?? "Compile-time stack alias (no WGSL emitted)")}</div>`
        : step.note
          ? `<div class="zero-cost-badge" style="color:var(--amber);border-color:rgba(230,168,62,0.4);background:rgba(230,168,62,0.1)">${escapeHtml(step.note)}</div>`
          : "";

    const beforeIds = new Set(step.stackBefore.map((s) => s.id));
    const newIds = new Set(step.stackAfter.filter((s) => !beforeIds.has(s.id)).map((s) => s.id));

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
          <div class="stack-list">${renderStackColumn(step.stackAfter, probeStep?.stackAfter, newIds)}</div>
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
    const seq = ++compileSeq;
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
      if (seq !== compileSeq) return;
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
      lastFrameRendered = 0;
      lastDt = 1 / 60;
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
    lastDt = dt;
    lastFrameRendered = frameCount;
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
    if (compileTimer !== null) {
      window.clearTimeout(compileTimer);
      compileTimer = null;
    }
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
    if (!running && lastGoodCompile?.ok) {
      const seq = compileSeq;
      renderOnce(1 / 60);
      if (gpu && lastGoodCompile.usedPingPong) {
        const patch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
        if (seq !== compileSeq) return;
        cachedGpuPatch = patch;
      }
      updateProbe();
    }
  };

  const mount = async () => {
    if (initialized) return;
    initialized = true;

    toolbarContainer.innerHTML = `
      <select id="lessonSelect" class="lesson-select" title="Choose a Stage 1 exercise"></select>
      <button id="playBtn" class="btn primary" title="Pause or resume simulation">Pause</button>
      <button id="stepFrameBtn" class="btn" title="Advance exactly 1 frame (useful for inspecting Game of Life)">Step</button>
      <button id="resetBtn" class="btn" title="Clear ping-pong buffers &amp; reset clock">Reset</button>
      <button id="refToggleBtn" class="btn" title="Open Forth word reference &amp; Workbench guide">? Words</button>
      <div class="telemetry">
        <span><strong id="backendTag">...</strong></span>
        <span>FPS <strong id="fpsTag">0</strong></span>
        <span>PASS <strong id="passTag">—</strong></span>
      </div>
    `;

    container.innerHTML = `
      <div id="refDrawer" class="ref-drawer" role="dialog" aria-modal="true" aria-label="Stage 1 Quick Guide and Word Reference" hidden>${WORD_REFERENCE_HTML}</div>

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
            <span>1 · Forth Kernel &amp; Token Scrubber</span>
            <div class="pane-head-right"><span id="compileStatus"></span></div>
          </div>
          <div class="pane-sub">Edit code live (typos keep last valid GPU shader running). Scrub tokens below or press <code>Alt+←/→</code>.</div>
          <div class="editor-wrap">
            <textarea id="codeEditor" class="code-input" spellcheck="false"></textarea>
            <div id="errorBanner" class="error-banner" role="alert"></div>
            <div class="scrubber-bar">
              <div class="scrubber-controls">
                <button id="stepPrevBtn" class="btn" title="Previous token (Alt+Left)">←</button>
                <input id="stepSlider" class="scrubber-range" type="range" min="0" max="0" value="0" />
                <button id="stepNextBtn" class="btn" title="Next token (Alt+Right)">→</button>
                <span id="stepCounter" class="step-counter">0 / 0</span>
              </div>
              <div class="sparkline-row">
                <span class="spark-label" title="Height of each bar = data stack depth after that token">DEPTH</span>
                <div id="sparkline" class="sparkline" title="Stack depth at each token (click any bar to jump)"></div>
              </div>
              <div id="tokenStrip" class="token-strip"></div>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>2 · Live Compute Canvas &amp; Pixel Probe</span>
            <div class="pane-head-right">
              <span id="probeReadout" class="probe-readout">Click canvas to probe pixel</span>
            </div>
          </div>
          <div class="pane-sub">Click anywhere to pin the crosshair probe and inspect that single pixel's stack (drag to paint in Ex 06–07).</div>
          <div class="canvas-stage">
            <div id="canvasFrame" class="canvas-frame">
              <canvas id="gpuCanvas"></canvas>
              <div id="probeCrosshair" class="probe-crosshair" style="left:50%;top:50%"></div>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>3 · Visual Stack Inspector (Probed Pixel)</span>
            <div class="pane-head-right"><span id="maxDepthTag"></span></div>
          </div>
          <div class="pane-sub">Shows the probed pixel's private data stack right BEFORE and AFTER the active token (TOP = newest card).</div>
          <div id="stackBody" class="stack-body"></div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>4 · Generated GPU Shader (WGSL)</span>
            <div class="pane-head-right"><span id="wgslMeta"></span><button id="copyWgslBtn" class="btn copy-btn" type="button" title="Copy generated WGSL">Copy WGSL</button></div>
          </div>
          <div class="pane-sub">Compiled WGSL output. Highlighted lines correspond to the scrubbed token.</div>
          <div id="wgslBody" class="wgsl-body"></div>
        </section>
      </div>
    `;

    lessonSelect = toolbarContainer.querySelector("#lessonSelect")!;
    playBtn = toolbarContainer.querySelector("#playBtn")!;
    stepFrameBtn = toolbarContainer.querySelector("#stepFrameBtn")!;
    resetBtn = toolbarContainer.querySelector("#resetBtn")!;
    const refToggleBtn = toolbarContainer.querySelector("#refToggleBtn") as HTMLButtonElement;
    const refDrawer = container.querySelector("#refDrawer") as HTMLElement;
    const closeRefBtn = container.querySelector("#closeRefBtn") as HTMLButtonElement;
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
    copyWgslBtn = container.querySelector("#copyWgslBtn")!;
    refToggleBtnRef = refToggleBtn;
    refDrawerRef = refDrawer;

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
    codeEditor.addEventListener("input", () => {
      if (compileTimer !== null) window.clearTimeout(compileTimer);
      compileTimer = window.setTimeout(() => {
        compileTimer = null;
        void compileAndApply(codeEditor.value, false);
      }, 130);
    });

    copyWgslBtn.addEventListener("click", async () => {
      const text = lastGoodCompile?.wgsl ?? "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        copyWgslBtn.textContent = "Copied";
      } catch {
        copyWgslBtn.textContent = "Copy failed";
      }
      if (copyTimer !== null) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        copyWgslBtn.textContent = "Copy WGSL";
        copyTimer = null;
      }, 1500);
    });

    const toggleRef = (open?: boolean) => {
      const next = open ?? refDrawer.hidden;
      refDrawer.hidden = !next;
      refToggleBtn.classList.toggle("primary", next);
    };
    refToggleBtn.addEventListener("click", () => toggleRef());
    closeRefBtn.addEventListener("click", () => toggleRef(false));
    refDrawer.addEventListener("click", (e) => {
      if (e.target === refDrawer) toggleRef(false);
    });

    playBtn.addEventListener("click", async () => {
      running = !running;
      playBtn.textContent = running ? "Pause" : "Run";
      playBtn.classList.toggle("primary", running);
      syncLoop();
      if (!running && gpu && lastGoodCompile?.usedPingPong) {
        const seq = compileSeq;
        const patch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
        if (seq !== compileSeq) return;
        cachedGpuPatch = patch;
        updateProbe();
      }
    });

    stepFrameBtn.addEventListener("click", async () => {
      running = false;
      playBtn.textContent = "Run";
      playBtn.classList.remove("primary");
      syncLoop();
      renderOnce(1 / 60);
      if (gpu && lastGoodCompile?.usedPingPong) {
        const seq = compileSeq;
        const patch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
        if (seq !== compileSeq) return;
        cachedGpuPatch = patch;
      }
      updateProbe();
    });

    resetBtn.addEventListener("click", async () => {
      frameCount = 0;
      lastFrameRendered = 0;
      lastDt = 1 / 60;
      simTime = 0;
      gpu?.clear();
      cpuFallback?.clear();
      cachedGpuPatch = null;
      renderOnce(1 / 60);
      if (!running && gpu && lastGoodCompile?.usedPingPong) {
        const seq = compileSeq;
        const patch = await gpu.readPrevPatch(
          Math.floor(probeU * simWidth),
          Math.floor(probeV * simHeight),
        );
        if (seq !== compileSeq) return;
        cachedGpuPatch = patch;
      }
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
      if (e.key === "Escape" && !refDrawer.hidden) {
        toggleRef(false);
        return;
      }
      if (
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        setStep(activeStepIndex - 1);
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        setStep(activeStepIndex + 1);
      }
    });

    window.addEventListener("blur", () => {
      mouseDown = false;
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
      rafId = null;
      if (!visible || !running || document.hidden) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastRaf) / 1000));
      lastRaf = now;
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
      if (visible && running && !document.hidden) {
        rafId = requestAnimationFrame(loop);
      }
    };

    const syncLoop = () => {
      const shouldRun = visible && running && !document.hidden;
      if (shouldRun && rafId === null) {
        lastRaf = performance.now();
        fpsAccum = 0;
        fpsFrames = 0;
        rafId = requestAnimationFrame(loop);
      } else if (!shouldRun && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    syncLoopRef = syncLoop;
    document.addEventListener("visibilitychange", syncLoop);

    await loadLesson(STAGE1_LESSONS[0].id);
    syncLoop();
  };

  return {
    mount,
    setActive(active: boolean) {
      visible = active;
      container.hidden = !active;
      toolbarContainer.hidden = !active;
      if (!active && refDrawerRef) {
        refDrawerRef.hidden = true;
        refToggleBtnRef?.classList.remove("primary");
      }
      syncLoopRef?.();
    },
    loadLesson,
  };
}
