import { compileWarpForth, type WarpCompileResult } from "../core/warp-compiler.ts";
import { simulateWarp32, type WarpSimResult } from "../core/warp-sim.ts";
import { WebGpuWarpEngine } from "../gpu/warp-engine.ts";
import { STAGE3_LABS } from "../lessons/stage3.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function fmtVal(n: number): string {
  if (!Number.isFinite(n)) return "NaN";
  return Math.abs(n - Math.round(n)) < 1e-3 ? String(Math.round(n)) : n.toFixed(1);
}

export interface Stage3Controller {
  mount: () => Promise<void>;
  setActive: (active: boolean) => void;
}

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
  let wgslTitle!: HTMLElement;
  let wgslBody!: HTMLElement;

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
      <span style="color:var(--ink-dim)">${esc(simStep?.note ?? compStep.note ?? "")}</span>
    `;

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
        ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="12" font-family="monospace">Scrub onto a SHFL-XOR / SHFL-UP / W-SUM step to see cross-lane register arcs</text>`}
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

  const recompile = (source: string) => {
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

    // Default to first warp collective step so the butterfly arcs are immediately visible!
    const firstWarpIdx = comp.trace.findIndex((s) => s.opKind === "warp");
    activeStep = firstWarpIdx >= 0 ? firstWarpIdx : comp.trace.length - 1;
    renderWarpGrid();
  };

  const runGpuBench = async () => {
    if (!lastCompile || !lastCompile.ok || !lastSim || !lastSim.ok) return;
    if (!gpuWarp) {
      benchOut.textContent = "WebGPU unavailable (CPU 32-lane sim active)";
      return;
    }
    benchOut.textContent = "Running 65,536-lane GPU dispatch...";

    const maxDiff = (arr: number[]) => {
      let m = 0;
      for (let i = 0; i < 32; i++) {
        m = Math.max(m, Math.abs((arr[i] ?? 0) - (lastSim!.outputs[i] ?? 0)));
      }
      return m;
    };

    const wgRes = await gpuWarp.runBenchmark(lastCompile.wgslWorkgroup!, "workgroup", currentInputs);
    let sgText = "Subgroups: N/A on browser";
    if (gpuWarp.hasSubgroups) {
      const sgRes = await gpuWarp.runBenchmark(lastCompile.wgslSubgroups!, "subgroups", currentInputs);
      if (sgRes.ok) {
        const sgErr = maxDiff(sgRes.firstWarpOutput);
        const sgParity = sgErr < 1e-3 ? "✓" : `Δ=${sgErr.toFixed(2)}`;
        const t = sgRes.gpuUs !== null ? `${sgRes.gpuUs.toFixed(0)} µs` : `${sgRes.wallMs.toFixed(2)} ms`;
        sgText = `Subgroups ${sgParity}: ${t}`;
      } else {
        sgText = `Subgroups err: ${sgRes.error}`;
      }
    }

    if (!wgRes.ok) {
      benchOut.textContent = `GPU error: ${wgRes.error}`;
      return;
    }

    const wgErr = maxDiff(wgRes.firstWarpOutput);
    const wgParity = wgErr < 1e-3 ? "✓" : `Δ=${wgErr.toFixed(2)}`;
    const wgTime = wgRes.gpuUs !== null ? `${wgRes.gpuUs.toFixed(0)} µs` : `${wgRes.wallMs.toFixed(2)} ms`;
    benchOut.textContent = `Workgroup ${wgParity}: ${wgTime} · ${sgText}`;
  };

  const loadLab = (id: string) => {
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
      <select id="s3LabSelect" class="lesson-select"></select>
      <button id="s3BackendBtn" class="btn">WGSL: Subgroups</button>
      <button id="s3BenchBtn" class="btn primary">Run 65k GPU Bench</button>
      <span id="s3BenchOut" class="probe-readout"></span>
    `;

    container.innerHTML = `
      <section class="lesson-bar">
        <div class="lesson-meta">
          <div class="lesson-headline">
            <span class="lesson-num">STAGE 3</span>
            <strong>Warp-as-a-Stack — 32 GPU Lanes Talking Sideways in Registers</strong>
            <span class="lesson-paradigm">SHFL-XOR · SHFL-UP · Dual Subgroups / Workgroup Compiler</span>
          </div>
          <div id="s3Summary" class="lesson-desc"></div>
        </div>
        <div class="lesson-challenge">Click any SHFL-XOR / SHFL-UP pill to inspect butterfly arcs!</div>
      </section>

      <div class="s3-grid">
        <section class="pane s3-viz-pane">
          <div class="pane-head">
            <span>1 · 32-Lane Horizontal Warp Stack &amp; Register Shuffle Arcs</span>
            <div class="pane-head-right"><span id="s3WarpNote"></span></div>
          </div>
          <div class="pane-sub">Each column is 1 of 32 GPU threads running in lockstep. Curved arcs show values flying sideways between threads' stacks!</div>
          <div id="s3WarpViz" class="warp-viz-body"></div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>2 · Warp-Forth Editor &amp; Step Scrubber</span>
            <div class="pane-head-right"><span>Try putting SHFL-XOR inside IF to test the uniformity guard!</span></div>
          </div>
          <div class="editor-wrap">
            <textarea id="s3Editor" class="code-input" spellcheck="false"></textarea>
            <div id="s3ErrorBanner" class="error-banner"></div>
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
            <div class="pane-head-right"><span id="s3WgslTitle"></span></div>
          </div>
          <div class="pane-sub">Toggle <strong>WGSL: Subgroups / Workgroup RAM</strong> above to compare 1-line register shuffles against shared-memory barriers.</div>
          <div id="s3WgslBody" class="wgsl-body"></div>
        </section>
      </div>
    `;

    labSelect = toolbarContainer.querySelector("#s3LabSelect")!;
    backendToggle = toolbarContainer.querySelector("#s3BackendBtn")!;
    benchBtn = toolbarContainer.querySelector("#s3BenchBtn")!;
    benchOut = toolbarContainer.querySelector("#s3BenchOut")!;
    labSummary = container.querySelector("#s3Summary")!;
    warpNote = container.querySelector("#s3WarpNote")!;
    warpViz = container.querySelector("#s3WarpViz")!;
    codeEditor = container.querySelector("#s3Editor")!;
    errorBanner = container.querySelector("#s3ErrorBanner")!;
    stepSlider = container.querySelector("#s3Slider")!;
    stepCounter = container.querySelector("#s3StepCounter")!;
    tokenStrip = container.querySelector("#s3TokenStrip")!;
    wgslTitle = container.querySelector("#s3WgslTitle")!;
    wgslBody = container.querySelector("#s3WgslBody")!;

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
      benchOut.textContent = "WebGPU ready (workgroup fallback)";
    } else if (gpuWarp?.hasSubgroups) {
      benchOut.textContent = "WebGPU + Subgroups ready";
    } else {
      benchOut.textContent = "CPU 32-lane sim (WebGPU unavailable)";
    }

    labSelect.addEventListener("change", () => loadLab(labSelect.value));
    codeEditor.addEventListener("input", () => recompile(codeEditor.value));
    backendToggle.addEventListener("click", () => {
      activeBackend = activeBackend === "subgroups" ? "workgroup" : "subgroups";
      backendToggle.textContent =
        activeBackend === "subgroups" ? "WGSL: Subgroups" : "WGSL: Workgroup RAM";
      renderWarpGrid();
    });
    benchBtn.addEventListener("click", () => void runGpuBench());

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
    },
  };
}
