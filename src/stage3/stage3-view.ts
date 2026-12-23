import { escapeHtml as esc } from "../core/html.ts";
import { compileWarpForth, type WarpCompileResult } from "../core/warp-compiler.ts";
import { simulateWarp32, type WarpSimResult } from "../core/warp-sim.ts";
import { WebGpuWarpEngine } from "../gpu/warp-engine.ts";
import { STAGE3_LABS } from "../lessons/stage3.ts";

function fmtVal(n: number): string {
  if (!Number.isFinite(n)) return "NaN";
  return Math.abs(n - Math.round(n)) < 1e-3 ? String(Math.round(n)) : n.toFixed(1);
}

export interface Stage3Controller {
  mount: () => Promise<void>;
  setActive: (active: boolean) => void;
  loadLab: (labId: string) => Promise<void>;
}

const STAGE3_GUIDE_HTML = `
  <div class="ref-panel-inner">
    <div class="ref-head">
      <div>
        <strong>Stage 3 · Warp-as-a-Stack Guide &amp; Word Reference</strong>
        <span class="ref-sub">32 GPU threads ("lanes 0..31") run in lockstep and hand stack values sideways through hardware registers.</span>
      </div>
      <button id="s3CloseRefBtn" class="btn">Close (Esc)</button>
    </div>

    <div class="ref-howto">
      <span><strong>1. Read the 32 columns</strong> in Pane 1: each bar is one GPU thread's top-of-stack value (cyan = positive, amber = negative, vermilion = active shuffle).</span>
      <span><strong>2. Read the curved arcs:</strong> <strong>vermilion</strong> arcs flow left→right (low lane → high lane); <strong>cyan</strong> arcs flow right→left.</span>
      <span><strong>3. Compare the 2 WGSL backends:</strong> click <strong>WGSL: Subgroups / Workgroup RAM</strong> to see 1-line hardware shuffles vs. 4-line shared-memory barriers.</span>
      <span><strong>4. Test on real silicon:</strong> click <strong>Run 65k GPU Bench</strong> to dispatch 2,048 warps on WebGPU and verify <code>✓</code> parity against the 32-lane CPU simulator.</span>
    </div>

    <div class="ref-grid">
      <div class="ref-group">
        <div class="ref-group-title">Cross-Lane Warp Collectives</div>
        <div class="ref-row"><code>SHFL-XOR</code> <span>( val mask -- partnerVal ) Exchange top-of-stack with <code>lane ^ mask</code> (butterfly network)</span></div>
        <div class="ref-row"><code>SHFL-UP</code> <span>( val delta -- leftVal ) Pull value from lower lane (<code>lane - delta</code>)</span></div>
        <div class="ref-row"><code>SHFL-DOWN</code> <span>( val delta -- rightVal ) Pull value from higher lane (<code>lane + delta</code>)</span></div>
        <div class="ref-row"><code>W-SUM</code> <span>( val -- total ) Hardware warp-wide sum across all 32 lanes</span></div>
        <div class="ref-row"><code>W-SCAN</code> <span>( val -- prefix ) Inclusive running total across lanes <code>0..31</code></span></div>
        <div class="ref-row"><code>W-BALLOT</code> <span>( bool -- count ) Count how many of the 32 lanes hold TRUE</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Inputs, Stack, Math &amp; Uniformity</div>
        <div class="ref-row"><code>LOAD</code> <code>STORE</code> <span>Read/write this lane's element in the 65,536-float GPU buffer</span></div>
        <div class="ref-row"><code>LANE-ID</code> <code>WARP-SIZE</code> <span>This thread's index (<code>0..31</code>) and warp width (<code>32</code>)</span></div>
        <div class="ref-row"><code>DUP</code> <code>DROP</code> <code>SWAP</code> <code>OVER</code> <code>ROT</code> <code>-ROT</code> <code>NIP</code> <span>Zero-cost compile-time stack ops</span></div>
        <div class="ref-row"><code>+</code> <code>-</code> <code>*</code> <code>/</code> <code>MIN</code> <code>MAX</code> <code>BIT-AND</code> <code>BIT-XOR</code> <span>Per-lane arithmetic &amp; bitmasks</span></div>
        <div class="ref-row"><code>SELECT</code> <span>( false true cond -- val ) Branchless ternary — required because divergent <code>IF</code> breaks warp uniformity.</span></div>
        <div class="ref-row"><code>: NAME ... ;</code> <span>Inline reusable warp combinators (like <code>STEP-XOR</code> or <code>BCAS</code>)</span></div>
      </div>
    </div>
  </div>
`;

export function createStage3View(
  container: HTMLElement,
  toolbarContainer: HTMLElement,
): Stage3Controller {
  let mounted = false;
  let visible = false;
  let gpuWarp: WebGpuWarpEngine | null = null;
  let activeBackend: "subgroups" | "workgroup" = "subgroups";
  let activeLabId = STAGE3_LABS[0].id;
  let currentInputs = [...STAGE3_LABS[0].inputs];
  let lastCompile: WarpCompileResult | null = null;
  let lastSim: WarpSimResult | null = null;
  let activeStep = 0;
  let benchSeq = 0;
  let compileTimer: number | null = null;
  let copyTimer: number | null = null;

  let labSelect!: HTMLSelectElement;
  let backendToggle!: HTMLButtonElement;
  let benchBtn!: HTMLButtonElement;
  let benchOut!: HTMLElement;
  let labSummary!: HTMLElement;
  let codeEditor!: HTMLTextAreaElement;
  let errorBanner!: HTMLElement;
  let stepSlider!: HTMLInputElement;
  let stepCounter!: HTMLElement;
  let tokenStrip!: HTMLElement;
  let warpViz!: HTMLElement;
  let warpNote!: HTMLElement;
  let warpNarrator!: HTMLElement;
  let wgslTitle!: HTMLElement;
  let wgslBody!: HTMLElement;
  let copyWgslBtn!: HTMLButtonElement;
  let s3RefBtnRef: HTMLButtonElement | null = null;
  let s3RefDrawerRef: HTMLElement | null = null;

  const renderWarpGrid = () => {
    if (!lastCompile || !lastCompile.ok || !lastSim || !lastSim.ok || lastCompile.trace.length === 0) {
      return;
    }
    const clamped = Math.min(Math.max(0, activeStep), lastCompile.trace.length - 1);
    activeStep = clamped;

    const compStep = lastCompile.trace[clamped];
    const simStep = lastSim.steps[clamped];
    stepSlider.max = String(lastCompile.trace.length - 1);
    stepSlider.value = String(clamped);
    stepCounter.textContent = `${clamped + 1} / ${lastCompile.trace.length}`;

    tokenStrip.querySelectorAll(".tok-pill").forEach((el, idx) => {
      el.classList.toggle("active", idx === clamped);
      if (idx === clamped) {
        (el as HTMLElement).scrollIntoView({ block: "nearest", inline: "nearest" });
      }
    });

    const vals = simStep ? simStep.lanesTopAfter : new Array(32).fill(0);
    const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));

    // Render SVG communication arcs across the 32 lanes
    const arcs = simStep?.arcs ?? [];
    const svgW = 960;
    const svgH = 92;
    const laneX = (l: number) => ((l + 0.5) / 32) * svgW;

    const arcPaths = arcs
      .slice(0, 64)
      .map((arc) => {
        const x1 = laneX(arc.fromLane);
        const x2 = laneX(arc.toLane);
        const midX = (x1 + x2) / 2;
        const span = Math.abs(arc.toLane - arc.fromLane);
        const lift = Math.min(svgH - 8, 16 + span * 4.2);
        const color = arc.fromLane < arc.toLane ? "#f04b24" : "#4cc9c0";
        return `<path d="M ${x1.toFixed(1)} ${svgH - 4} Q ${midX.toFixed(1)} ${(svgH - lift).toFixed(1)} ${x2.toFixed(1)} ${svgH - 4}" fill="none" stroke="${color}" stroke-width="1.5" stroke-opacity="0.72" />`;
      })
      .join("");

    warpNote.innerHTML = `
      <strong>${esc(compStep.token.raw)}</strong>
      <span style="color:var(--cyan)">${esc(compStep.stackEffect)}</span>
    `;

    // Build concrete plain-English narrator text for the active step
    const a0 = arcs[0];
    let explain = simStep?.note ?? compStep.note ?? "";
    if (compStep.opKind === "stack") {
      explain = `${compStep.token.raw} reordered each lane's compile-time stack; no WGSL emitted.`;
    } else if (compStep.word === "LOAD") {
      explain = `All 32 lanes loaded their starting input from GPU buffer (Lane 0 = ${fmtVal(vals[0])}, Lane 1 = ${fmtVal(vals[1])}, …, Lane 31 = ${fmtVal(vals[31])}).`;
    } else if (compStep.word === "STORE") {
      explain = `Every lane wrote its final result to output buffer (Lane 0 = ${fmtVal(vals[0])}, Lane 15 = ${fmtVal(vals[15])}, Lane 31 = ${fmtVal(vals[31])}).`;
    } else if (compStep.word === "SHFL-XOR" && a0) {
      explain =
        activeBackend === "subgroups"
          ? `Cross-lane register swap: Lane ${a0.toLane} pulled ${fmtVal(a0.value)} straight from Lane ${a0.fromLane}'s register (${arcs.length} simultaneous transfers in one subgroupShuffleXor op).`
          : `Cross-lane swap: Lane ${a0.toLane} pulled ${fmtVal(a0.value)} from Lane ${a0.fromLane} (${arcs.length} transfers via workgroup shared memory + 2 barriers).`;
    } else if (compStep.word === "SHFL-UP" && a0) {
      explain = `Shift-right transfer: Lane ${a0.toLane} pulled ${fmtVal(a0.value)} from lower Lane ${a0.fromLane} (lanes below delta are indeterminate on WGSL subgroups; clamped to lane 0 in the simulator/workgroup fallback until masked by SELECT).`;
    } else if (compStep.word === "SELECT") {
      explain = `Branchless pick across all 32 lanes simultaneously — uniform with no branch divergence (Lane 0 = ${fmtVal(vals[0])}, Lane 31 = ${fmtVal(vals[31])}).`;
    } else if (!explain) {
      explain = `Ran ${compStep.token.raw} on all 32 lanes in lockstep (Lane 0 now = ${fmtVal(vals[0])}, Lane 31 now = ${fmtVal(vals[31])}).`;
    }
    warpNarrator.innerHTML = `<strong>Step ${clamped + 1} (<code>${esc(compStep.token.raw)}</code>):</strong> ${esc(explain)}`;

    const barsHtml = vals
      .map((v, l) => {
        const hPct = Math.max(6, Math.round((Math.abs(v) / maxAbs) * 100));
        const isNeg = v < 0;
        const isActiveArc = arcs.some((a) => a.toLane === l || a.fromLane === l);
        return `
          <div class="lane-col ${isActiveArc ? "arc-hit" : ""}" title="Lane ${l}: ${v}">
            <div class="lane-val">${fmtVal(v)}</div>
            <div class="lane-bar-wrap">
              <div class="lane-bar ${isNeg ? "neg" : ""}" style="height:${hPct}%"></div>
            </div>
            <div class="lane-idx">${l}</div>
          </div>
        `;
      })
      .join("");

    warpViz.innerHTML = `
      <svg class="warp-arcs-svg" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none">
        ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="12" font-family="monospace">Scrub onto a SHFL-XOR / SHFL-UP / SHFL-DOWN / W-SUM / W-SCAN step to see cross-lane register arcs</text>`}
      </svg>
      <div class="lanes-grid">${barsHtml}</div>
    `;

    // Highlight active WGSL lines for the selected backend
    const wgslSrc =
      activeBackend === "subgroups" ? (lastCompile.wgslSubgroups ?? "") : (lastCompile.wgslWorkgroup ?? "");
    const hlLines = new Set(
      activeBackend === "subgroups" ? compStep.emittedSubgroupsLines : compStep.emittedWorkgroupLines,
    );
    const lines = wgslSrc.split("\n");
    wgslTitle.textContent =
      activeBackend === "subgroups"
        ? `Native Subgroups WGSL (${lines.length} lines · 1 op per shuffle)`
        : `Portable Workgroup RAM WGSL (${lines.length} lines · shared RAM + barriers)`;
    wgslBody.innerHTML = lines
      .map(
        (ln, i) =>
          `<div class="wgsl-line ${hlLines.has(i + 1) ? "highlighted" : ""}"><span class="wgsl-lineno">${i + 1}</span><span class="wgsl-code">${esc(ln)}</span></div>`,
      )
      .join("");
  };

  const resetBenchStatus = () => {
    benchSeq++;
    if (!gpuWarp) {
      benchBtn.disabled = true;
      benchOut.textContent = "WebGPU unavailable (CPU 32-lane sim active)";
    } else {
      benchBtn.disabled = false;
      benchOut.textContent = "Ready (not benchmarked)";
    }
  };

  const recompile = (source: string) => {
    resetBenchStatus();
    const comp = compileWarpForth(source);
    if (!comp.ok) {
      errorBanner.textContent = `${comp.error?.message ?? "Compile error"}${comp.error?.hint ? ` — ${comp.error.hint}` : ""}`;
      errorBanner.classList.add("visible");
      return;
    }
    const sim = simulateWarp32(source, currentInputs);
    if (!sim.ok) {
      errorBanner.textContent = `Simulator error: ${sim.error}`;
      errorBanner.classList.add("visible");
      return;
    }
    errorBanner.classList.remove("visible");
    lastCompile = comp;
    lastSim = sim;

    tokenStrip.innerHTML = comp.trace
      .map(
        (s, idx) =>
          `<button class="tok-pill op-${s.opKind}" data-idx="${idx}">${esc(s.token.raw)}</button>`,
      )
      .join("");

    // Default to first warp collective step so the butterfly arcs are immediately visible.
    const firstWarpIdx = comp.trace.findIndex((s) => s.opKind === "warp");
    activeStep = firstWarpIdx >= 0 ? firstWarpIdx : comp.trace.length - 1;
    renderWarpGrid();
  };

  const runGpuBench = async () => {
    if (!lastCompile || !lastCompile.ok || !lastSim || !lastSim.ok) return;
    if (!gpuWarp) {
      benchBtn.disabled = true;
      benchOut.textContent = "WebGPU unavailable (CPU 32-lane sim active)";
      return;
    }
    if (benchBtn.disabled) return;
    const seq = ++benchSeq;
    const expected = [...lastSim.outputs];
    const wgslWorkgroup = lastCompile.wgslWorkgroup!;
    const wgslSubgroups = lastCompile.wgslSubgroups!;
    const inputsSnapshot = [...currentInputs];
    benchBtn.disabled = true;
    benchOut.textContent = "Running 65,536-lane GPU dispatch...";

    try {
      const maxDiff = (arr: number[]) => {
        let m = 0;
        for (let i = 0; i < 32; i++) {
          const diff = Math.abs((arr[i] ?? 0) - (expected[i] ?? 0));
          if (!Number.isFinite(diff)) return NaN;
          m = Math.max(m, diff);
        }
        return m;
      };
      const fmtParity = (err: number) =>
        !Number.isFinite(err) ? "Δ=NaN" : err < 1e-3 ? "✓" : `Δ=${err.toFixed(2)}`;

      const wgRes = await gpuWarp.runBenchmark(wgslWorkgroup, "workgroup", inputsSnapshot);
      if (seq !== benchSeq) return;

      let sgText = "Subgroups: N/A on browser";
      if (gpuWarp.hasSubgroups) {
        const sgRes = await gpuWarp.runBenchmark(wgslSubgroups, "subgroups", inputsSnapshot);
        if (seq !== benchSeq) return;
        if (sgRes.ok) {
          const sgErr = maxDiff(sgRes.firstWarpOutput);
          const t = sgRes.gpuUs !== null ? `${sgRes.gpuUs.toFixed(0)} µs` : `${sgRes.wallMs.toFixed(2)} ms`;
          sgText = `Subgroups ${fmtParity(sgErr)}: ${t}`;
        } else {
          sgText = `Subgroups err: ${sgRes.error}`;
        }
      }

      if (!wgRes.ok) {
        benchOut.textContent = `GPU error: ${wgRes.error}`;
        return;
      }

      const wgErr = maxDiff(wgRes.firstWarpOutput);
      const wgTime = wgRes.gpuUs !== null ? `${wgRes.gpuUs.toFixed(0)} µs` : `${wgRes.wallMs.toFixed(2)} ms`;
      benchOut.textContent = `Workgroup ${fmtParity(wgErr)}: ${wgTime} · ${sgText}`;
    } finally {
      if (seq === benchSeq && gpuWarp) {
        benchBtn.disabled = false;
      }
    }
  };

  const loadLab = (id: string) => {
    if (compileTimer !== null) {
      window.clearTimeout(compileTimer);
      compileTimer = null;
    }
    const lab = STAGE3_LABS.find((l) => l.id === id) ?? STAGE3_LABS[0];
    activeLabId = lab.id;
    labSelect.value = lab.id;
    currentInputs = [...lab.inputs];
    labSummary.textContent = lab.summary;
    codeEditor.value = lab.code;
    recompile(lab.code);
  };

  const mount = async () => {
    if (mounted) return;
    mounted = true;

    toolbarContainer.innerHTML = `
      <select id="s3LabSelect" class="lesson-select" title="Choose a Stage 3 parallel-algorithm lab"></select>
      <button id="s3BackendBtn" class="btn" title="Switch WGSL inspector between hardware subgroups and shared-memory fallback">WGSL: Subgroups</button>
      <button id="s3BenchBtn" class="btn primary" title="Dispatch 65,536 lanes on real WebGPU and verify CPU parity">Run 65k GPU Bench</button>
      <button id="s3RefBtn" class="btn" title="Open Warp-as-a-Stack guide &amp; word reference">? Guide</button>
      <span id="s3BenchOut" class="probe-readout"></span>
    `;

    container.innerHTML = `
      <div id="s3RefDrawer" class="ref-drawer" role="dialog" aria-modal="true" aria-label="Stage 3 Guide and Word Reference" hidden>${STAGE3_GUIDE_HTML}</div>

      <section class="lesson-bar">
        <div class="lesson-meta">
          <div class="lesson-headline">
            <span class="lesson-num">STAGE 3</span>
            <strong>Warp-as-a-Stack — 32 GPU Lanes Talking Sideways in Registers</strong>
            <span class="lesson-paradigm">SHFL-XOR · SHFL-UP · Dual Subgroups / Workgroup Compiler</span>
          </div>
          <div id="s3Summary" class="lesson-desc"></div>
        </div>
        <div class="lesson-challenge">Click any SHFL-XOR / SHFL-UP pill to inspect butterfly arcs.</div>
      </section>

      <div class="s3-grid">
        <section class="pane s3-viz-pane">
          <div class="pane-head">
            <span>1 · 32-Lane Horizontal Warp Stack &amp; Register Shuffle Arcs</span>
            <div class="pane-head-right"><span id="s3WarpNote"></span></div>
          </div>
          <div id="s3Narrator" class="p3-narrator"></div>
          <div id="s3WarpViz" class="warp-viz-body"></div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>2 · Warp-Forth Editor &amp; Step Scrubber</span>
            <div class="pane-head-right"><span>Warp-Forth rejects IF / ELSE / THEN to keep all 32 lanes in lockstep.</span></div>
          </div>
          <div class="editor-wrap">
            <textarea id="s3Editor" class="code-input" spellcheck="false"></textarea>
            <div id="s3ErrorBanner" class="error-banner" role="alert"></div>
            <div class="scrubber-bar">
              <div class="scrubber-controls">
                <button id="s3PrevBtn" class="btn">←</button>
                <input id="s3Slider" class="scrubber-range" type="range" min="0" max="0" value="0" />
                <button id="s3NextBtn" class="btn">→</button>
                <span id="s3StepCounter" class="step-counter">0 / 0</span>
              </div>
              <div id="s3TokenStrip" class="token-strip"></div>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>3 · Dual-Backend WGSL Output</span>
            <div class="pane-head-right"><span id="s3WgslTitle"></span><button id="s3CopyWgslBtn" class="btn copy-btn" type="button" title="Copy active WGSL">Copy WGSL</button></div>
          </div>
          <div class="pane-sub">Toggle <strong>WGSL: Subgroups / Workgroup RAM</strong> above to compare 1-line register shuffles against shared-memory barriers.</div>
          <div id="s3WgslBody" class="wgsl-body"></div>
        </section>
      </div>
    `;

    labSelect = toolbarContainer.querySelector("#s3LabSelect")!;
    backendToggle = toolbarContainer.querySelector("#s3BackendBtn")!;
    benchBtn = toolbarContainer.querySelector("#s3BenchBtn")!;
    const s3RefBtn = toolbarContainer.querySelector("#s3RefBtn") as HTMLButtonElement;
    const s3RefDrawer = container.querySelector("#s3RefDrawer") as HTMLElement;
    const s3CloseRefBtn = container.querySelector("#s3CloseRefBtn") as HTMLButtonElement;
    benchOut = toolbarContainer.querySelector("#s3BenchOut")!;
    labSummary = container.querySelector("#s3Summary")!;
    warpNote = container.querySelector("#s3WarpNote")!;
    warpNarrator = container.querySelector("#s3Narrator")!;
    warpViz = container.querySelector("#s3WarpViz")!;
    codeEditor = container.querySelector("#s3Editor")!;
    errorBanner = container.querySelector("#s3ErrorBanner")!;
    stepSlider = container.querySelector("#s3Slider")!;
    stepCounter = container.querySelector("#s3StepCounter")!;
    tokenStrip = container.querySelector("#s3TokenStrip")!;
    wgslTitle = container.querySelector("#s3WgslTitle")!;
    wgslBody = container.querySelector("#s3WgslBody")!;
    copyWgslBtn = container.querySelector("#s3CopyWgslBtn")!;
    s3RefBtnRef = s3RefBtn;
    s3RefDrawerRef = s3RefDrawer;

    for (const lab of STAGE3_LABS) {
      const opt = document.createElement("option");
      opt.value = lab.id;
      opt.textContent = `${lab.num} — ${lab.title}`;
      labSelect.appendChild(opt);
    }

    gpuWarp = await WebGpuWarpEngine.create();
    if (gpuWarp && !gpuWarp.hasSubgroups) {
      activeBackend = "workgroup";
      backendToggle.textContent = "WGSL: Workgroup RAM";
      benchBtn.title = "Dispatch 65,536 lanes on WebGPU (workgroup fallback) and verify CPU parity";
    } else if (gpuWarp?.hasSubgroups) {
      benchBtn.title = "Dispatch 65,536 lanes on WebGPU (subgroups + workgroup) and verify CPU parity";
    } else {
      benchBtn.disabled = true;
      benchBtn.title = "WebGPU unavailable in this browser";
    }

    labSelect.addEventListener("change", () => loadLab(labSelect.value));
    codeEditor.addEventListener("input", () => {
      if (compileTimer !== null) window.clearTimeout(compileTimer);
      compileTimer = window.setTimeout(() => {
        compileTimer = null;
        recompile(codeEditor.value);
      }, 120);
    });
    copyWgslBtn.addEventListener("click", async () => {
      const text =
        activeBackend === "subgroups"
          ? (lastCompile?.wgslSubgroups ?? "")
          : (lastCompile?.wgslWorkgroup ?? "");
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
    backendToggle.addEventListener("click", () => {
      activeBackend = activeBackend === "subgroups" ? "workgroup" : "subgroups";
      backendToggle.textContent =
        activeBackend === "subgroups" ? "WGSL: Subgroups" : "WGSL: Workgroup RAM";
      renderWarpGrid();
    });
    benchBtn.addEventListener("click", () => void runGpuBench());

    const toggleRef = (open?: boolean) => {
      const next = open ?? s3RefDrawer.hidden;
      s3RefDrawer.hidden = !next;
      s3RefBtn.classList.toggle("primary", next);
    };
    s3RefBtn.addEventListener("click", () => toggleRef());
    s3CloseRefBtn.addEventListener("click", () => toggleRef(false));
    s3RefDrawer.addEventListener("click", (e) => {
      if (e.target === s3RefDrawer) toggleRef(false);
    });

    const setStep = (idx: number) => {
      activeStep = idx;
      renderWarpGrid();
    };
    stepSlider.addEventListener("input", () => setStep(Number(stepSlider.value)));
    container.querySelector("#s3PrevBtn")!.addEventListener("click", () => setStep(activeStep - 1));
    container.querySelector("#s3NextBtn")!.addEventListener("click", () => setStep(activeStep + 1));
    tokenStrip.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-idx]");
      if (btn?.dataset.idx) setStep(Number(btn.dataset.idx));
    });

    window.addEventListener("keydown", (e) => {
      if (!visible) return;
      if (e.key === "Escape" && !s3RefDrawer.hidden) {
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
        setStep(activeStep - 1);
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        setStep(activeStep + 1);
      }
    });

    loadLab(activeLabId);
  };

  return {
    mount,
    setActive(active: boolean) {
      visible = active;
      container.hidden = !active;
      toolbarContainer.hidden = !active;
      if (!active && s3RefDrawerRef) {
        s3RefDrawerRef.hidden = true;
        s3RefBtnRef?.classList.remove("primary");
      }
    },
    async loadLab(labId: string) {
      if (!mounted) await mount();
      loadLab(labId);
    },
  };
}
