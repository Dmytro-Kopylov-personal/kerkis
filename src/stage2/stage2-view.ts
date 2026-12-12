import { CpuFallbackEngine, parseForProbe } from "../core/cpu-probe.ts";
import {
  DICT_START,
  ForthItcVm,
  RAM_SIZE,
  RP_INIT,
  SP_INIT,
  type DictEntryInfo,
} from "../core/itc-vm.ts";
import { compileForthKernel } from "../core/kernel-compiler.ts";
import { WebGpuComputeEngine } from "../gpu/engine.ts";
import { STAGE2_PRESETS } from "./stage2-lessons.ts";

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function hex4(n: number): string {
  return "0x" + (n >>> 0).toString(16).toUpperCase().padStart(4, "0");
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

export interface Stage2Controller {
  mount: () => Promise<void>;
  setActive: (active: boolean) => void;
}

interface StagedField {
  id: number;
  width: number;
  height: number;
  gpu?: WebGpuComputeEngine;
  cpu?: CpuFallbackEngine;
}

interface StagedKernel {
  id: number;
  name: string;
  source: string;
  wgsl: string;
}

export function createStage2View(
  container: HTMLElement,
  toolbarContainer: HTMLElement,
): Stage2Controller {
  let mounted = false;
  let visible = false;
  let vm: ForthItcVm | null = null;

  let fields = new Map<number, StagedField>();
  let kernels = new Map<number, StagedKernel>();
  let nextFieldId = 1;
  let nextKernelId = 1;
  let activeCanvas!: HTMLCanvasElement;
  let gpuInstance: WebGpuComputeEngine | null = null;
  let cpuInstance: CpuFallbackEngine | null = null;

  let hasFrameWord = false;
  let running = true;
  let simTime = 0;
  let frameCount = 0;
  let lastNow = performance.now();
  let mouseX = 0.5;
  let mouseY = 0.5;
  let mouseDown = false;
  let selectedDictAddr = 0;

  // DOM refs
  let presetSelect!: HTMLSelectElement;
  let runScriptBtn!: HTMLButtonElement;
  let resetVmBtn!: HTMLButtonElement;
  let playBtn!: HTMLButtonElement;
  let presetSummary!: HTMLElement;
  let scriptEditor!: HTMLTextAreaElement;
  let replInput!: HTMLInputElement;
  let replOutput!: HTMLElement;
  let regRibbon!: HTMLElement;
  let ramBar!: HTMLElement;
  let snapList!: HTMLElement;
  let dictList!: HTMLElement;
  let wordDetail!: HTMLElement;
  let stageStatus!: HTMLElement;

  const setupVm = () => {
    fields = new Map();
    kernels = new Map();
    nextFieldId = 1;
    nextKernelId = 1;
    hasFrameWord = false;
    frameCount = 0;
    simTime = 0;
    gpuInstance?.clearNamedPipelines();
    gpuInstance?.clear();
    gpuInstance?.present();
    cpuInstance?.clear();
    cpuInstance?.present();

    vm = new ForthItcVm({
      createPingPong: (w, h) => {
        const id = nextFieldId++;
        fields.set(id, {
          id,
          width: Math.max(64, Math.min(512, w || 256)),
          height: Math.max(64, Math.min(512, h || 256)),
          gpu: gpuInstance ?? undefined,
          cpu: cpuInstance ?? undefined,
        });
        return id;
      },
      compileKernel: (name, forthBody) => {
        const comp = compileForthKernel(forthBody);
        if (!comp.ok || !comp.wgsl) {
          throw new Error(`KERNEL: ${name} compile error: ${comp.error?.message}`);
        }
        const id = nextKernelId++;
        kernels.set(id, { id, name, source: forthBody, wgsl: comp.wgsl });
        // Compile synchronously so immediate DISPATCH during eval() works on frame 0!
        gpuInstance?.registerPipelineSync(id, comp.wgsl);
        return id;
      },
      dispatch: (kernelId, fieldId) => {
        const k = kernels.get(kernelId);
        const f = fields.get(fieldId);
        if (!k || !f) throw new Error(`Invalid DISPATCH handles (kernel=${kernelId}, field=${fieldId})`);
        const params = {
          time: simTime,
          dt: 1 / 60,
          frame: frameCount,
          mouseX,
          mouseY,
          mouseDown,
        };
        if (f.gpu) {
          f.gpu.dispatchNamed(kernelId, params);
        } else if (f.cpu) {
          f.cpu.setSource(k.source);
          f.cpu.dispatchOnly(params);
        }
      },
      swapBuffers: (fieldId) => {
        const f = fields.get(fieldId);
        f?.gpu?.swapBuffers();
        f?.cpu?.swapBuffers();
      },
      present: (fieldId) => {
        const f = fields.get(fieldId);
        f?.gpu?.present();
        f?.cpu?.present();
      },
    });
  };

  const renderVmState = () => {
    if (!vm) return;
    const ds = vm.getDataStack();
    const rs = vm.getReturnStack();
    const dictBytes = vm.HERE - DICT_START;
    const spBytes = SP_INIT - vm.SP;
    const rpBytes = RP_INIT - vm.RP;

    regRibbon.innerHTML = `
      <div class="reg-cell" title="Instruction Pointer: byte address of next Forth word to execute"><span>IP</span><strong>${hex4(vm.IP)}</strong></div>
      <div class="reg-cell" title="Working Register: codeword address (XT) of active word"><span>W</span><strong>${hex4(vm.W)}</strong></div>
      <div class="reg-cell" title="Data Stack Pointer (grows downward from 0xE000)"><span>SP</span><strong>${hex4(vm.SP)} (${ds.length})</strong></div>
      <div class="reg-cell" title="Return Stack Pointer (grows downward from 0xF000)"><span>RP</span><strong>${hex4(vm.RP)} (${rs.length})</strong></div>
      <div class="reg-cell" title="Next free byte in Dictionary (grows upward from 0x0100)"><span>HERE</span><strong>${hex4(vm.HERE)}</strong></div>
      <div class="reg-cell" title="Header address of most recently defined word"><span>LATEST</span><strong>${hex4(vm.LATEST)}</strong></div>
      <div class="reg-cell" title="0 = Interpret mode, -1 = Compile mode"><span>STATE</span><strong>${vm.STATE === 0 ? "INTERP" : "COMPILE"}</strong></div>
      <div class="reg-cell" title="Bytes allocated in 64 KB RAM"><span>USED</span><strong>${dictBytes} B / 64 KB</strong></div>
      <div class="reg-cell" title="Memory accesses logged during last eval"><span>R/W</span><strong>${vm.lastReads.length}R / ${vm.lastWrites.length}W</strong></div>
    `;

    // 64 KB RAM proportional bar
    const dictPct = Math.max(4, Math.min(70, (dictBytes / RAM_SIZE) * 100 * 6)); // exaggerated slightly so visible
    const spPct = Math.max(2, (spBytes / 4096) * 12);
    const rpPct = Math.max(2, (rpBytes / 4096) * 10);
    ramBar.innerHTML = `
      <div class="ram-seg ram-sys" style="width:6%" title="0x0000..0x00FF: System Variables (HERE, LATEST, STATE)">SYS</div>
      <div class="ram-seg ram-dict" style="width:${dictPct.toFixed(1)}%" title="0x0100..${hex4(vm.HERE)}: Dictionary (${dictBytes} bytes)">DICT (${dictBytes}B)</div>
      <div class="ram-seg ram-free" style="flex:1" title="${hex4(vm.HERE)}..${hex4(vm.SP)}: Free RAM">FREE (${vm.SP - vm.HERE} B)</div>
      <div class="ram-seg ram-sp" style="width:${spPct.toFixed(1)}%" title="Data Stack (${ds.length} cells)">SP</div>
      <div class="ram-seg ram-rp" style="width:${rpPct.toFixed(1)}%" title="Return Stack (${rs.length} cells)">RP</div>
    `;

    // Snapshot time-travel buttons
    const snaps = vm.getSnapshots();
    snapList.innerHTML = snaps
      .map(
        (s) =>
          `<button class="tok-pill" data-snap="${s.id}" title="Restore all 64 KB RAM to snapshot #${s.id}">#${s.id} ${esc(s.label)}</button>`,
      )
      .join("");

    // Dictionary Explorer (newest words at top)
    const entries = vm.inspectDictionary();
    if (selectedDictAddr === 0 && entries.length > 0) {
      selectedDictAddr = entries[0].headerAddr;
    }
    dictList.innerHTML = entries
      .slice(0, 60)
      .map(
        (e) =>
          `<button class="dict-row ${e.headerAddr === selectedDictAddr ? "active" : ""}" data-hdr="${e.headerAddr}">
            <span class="dict-name">${esc(e.name)}${e.immediate ? ' <em class="imm-tag">IMM</em>' : ""}</span>
            <span class="dict-kind kind-${e.kind.toLowerCase()}">${e.kind}</span>
            <span class="dict-addr">${hex4(e.headerAddr)}</span>
          </button>`,
      )
      .join("");

    const selected = entries.find((e) => e.headerAddr === selectedDictAddr) ?? entries[0];
    if (selected) renderWordDetail(selected);
  };

  const renderWordDetail = (entry: DictEntryInfo) => {
    if (!vm) return;
    const ds = vm.getDataStack();
    const cellsHtml =
      entry.paramCells.length === 0
        ? `<span style="color:var(--ink-muted)">(primitive — runs JS function #${-entry.codeword})</span>`
        : entry.paramCells
            .map((c, idx) => {
              const addr = entry.paramStart + idx * 4;
              const decoded =
                entry.kind === "DOCOL" && c >= DICT_START && c < vm!.HERE
                  ? `${hex4(c)} (${esc(vm!.xtToName(c))})`
                  : `${c} (${hex4(c)})`;
              return `<div class="hex-cell"><span>${hex4(addr)}</span><code>${decoded}</code></div>`;
            })
            .join("");

    wordDetail.innerHTML = `
      <div class="detail-head">
        <strong>${esc(entry.name)}</strong>
        <span class="dict-kind kind-${entry.kind.toLowerCase()}">${entry.kind}</span>
        <span>HDR ${hex4(entry.headerAddr)} → LINK ${hex4(entry.linkAddr)} · XT ${hex4(entry.xt)}</span>
      </div>
      <div class="detail-explain">
        ${
          entry.kind === "PRIM"
            ? "Codeword < 0: inner interpreter dispatches directly to a built-in JS primitive."
            : entry.kind === "DOCOL"
              ? "Codeword = 0 (DOCOL): inner interpreter pushes IP to return stack and threads through the XT cells below until EXIT."
              : `Codeword = ${hex4(entry.codeword)} (DODOES): pushes parameter address ${hex4(entry.paramStart)} onto data stack, then jumps to DOES> runtime code!`
        }
      </div>
      <div class="hex-grid">${cellsHtml}</div>
      <div class="detail-stack">
        <strong>Data Stack (${ds.length}):</strong>
        <code>${ds.length ? `[ ${ds.join(", ")} ] (top = ${ds[ds.length - 1]})` : "(empty)"}</code>
      </div>
    `;
  };

  const appendLog = (text: string, isErr = false) => {
    const line = document.createElement("div");
    line.className = isErr ? "repl-line err" : "repl-line";
    line.textContent = text;
    replOutput.appendChild(line);
    replOutput.scrollTop = replOutput.scrollHeight;
  };

  const runScript = async (code: string) => {
    setupVm();
    replOutput.innerHTML = "";
    const res = vm!.eval(code, true);
    if (!res.ok) {
      appendLog(`Error: ${res.error}`, true);
      stageStatus.textContent = "VM Error";
      stageStatus.style.color = "var(--err)";
    } else {
      if (res.output.trim()) appendLog(res.output.trim());
      appendLog(`ok (${res.stepsExecuted} NEXT steps, HERE=${hex4(vm!.HERE)})`);
      stageStatus.textContent = `OK · ${vm!.HERE - DICT_START} B in RAM`;
      stageStatus.style.color = "var(--ok)";
    }

    hasFrameWord = vm!.findXT("FRAME") !== 0;
    if (hasFrameWord && kernels.size > 0 && cpuInstance) {
      const k = kernels.values().next().value;
      if (k) parseForProbe(k.source);
    }

    selectedDictAddr = vm!.LATEST;
    renderVmState();
  };

  const loadPreset = async (id: string) => {
    const preset = STAGE2_PRESETS.find((p) => p.id === id) ?? STAGE2_PRESETS[0];
    presetSelect.value = preset.id;
    presetSummary.textContent = preset.summary;
    scriptEditor.value = preset.code;
    await runScript(preset.code);
  };

  const mount = async () => {
    if (mounted) return;
    mounted = true;

    toolbarContainer.innerHTML = `
      <select id="s2PresetSelect" class="lesson-select"></select>
      <button id="s2RunBtn" class="btn primary">Boot &amp; Run</button>
      <button id="s2PlayBtn" class="btn">Pause GPU</button>
      <button id="s2ResetBtn" class="btn">Hard Reset RAM</button>
    `;

    container.innerHTML = `
      <section class="lesson-bar">
        <div class="lesson-meta">
          <div class="lesson-headline">
            <span class="lesson-num">STAGE 2</span>
            <strong>RAM &amp; Metaprogramming — 64 KB Indirect Threaded Forth VM</strong>
            <span class="lesson-paradigm">Real ArrayBuffer RAM · CREATE ... DOES&gt; · CPU Forth staging GPU kernels</span>
          </div>
          <div id="s2Summary" class="lesson-desc"></div>
        </div>
        <div id="s2Status" class="lesson-challenge">Ready</div>
      </section>

      <div id="s2RegRibbon" class="reg-ribbon"></div>
      <div class="ram-strip-wrap">
        <span class="spark-label">64 KB RAM</span>
        <div id="s2RamBar" class="ram-bar"></div>
      </div>

      <div class="grid">
        <section class="pane">
          <div class="pane-head">
            <span>1 · Host Forth Script &amp; Live REPL</span>
            <div class="pane-head-right"><span>Real 64 KB ArrayBuffer VM</span></div>
          </div>
          <div class="pane-sub">Write Forth with <code>CREATE ... DOES&gt;</code>, loops, and <code>KERNEL: ... ;KERNEL</code>. Press <strong>Boot &amp; Run</strong> or type live commands in the REPL below.</div>
          <div class="editor-wrap">
            <textarea id="s2Editor" class="code-input" spellcheck="false"></textarea>
            <div id="s2ReplOut" class="repl-out"></div>
            <div class="repl-row">
              <span class="repl-prompt">ok&gt;</span>
              <input id="s2ReplIn" class="repl-input" placeholder="Type Forth and press Enter (e.g. 5 +10 .  or  WORDS  or  HERE .)" />
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>2 · Staged WebGPU Output (Driven by Host : FRAME)</span>
            <div class="pane-head-right"><span>Drag to interact on Presets 03–04</span></div>
          </div>
          <div class="pane-sub">When your host Forth defines <code>PINGPONG:</code>, <code>KERNEL:</code>, and <code>: FRAME</code>, the 64 KB VM drives multi-pass GPU dispatches here.</div>
          <div class="canvas-stage">
            <div id="s2CanvasFrame" class="canvas-frame">
              <canvas id="s2Canvas"></canvas>
            </div>
          </div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>3 · Physical RAM Dictionary &amp; Time-Travel Snapshots</span>
            <div class="pane-head-right"><span>Click any word to inspect its bytes</span></div>
          </div>
          <div class="pane-sub">Every snapshot copies all 64 KB via <code>ram.slice()</code>. Click an earlier snapshot to rewind memory!</div>
          <div class="s2-snap-bar" id="s2SnapList"></div>
          <div id="s2DictList" class="dict-list"></div>
        </section>

        <section class="pane">
          <div class="pane-head">
            <span>4 · Selected Word Memory Decoder (Header → XT → Cells)</span>
            <div class="pane-head-right"><span>32-bit aligned Int32Array view</span></div>
          </div>
          <div class="pane-sub">Shows exact RAM addresses inside the 64 KB ArrayBuffer: how Indirect Threaded Code links words together.</div>
          <div id="s2WordDetail" class="word-detail"></div>
        </section>
      </div>
    `;

    presetSelect = toolbarContainer.querySelector("#s2PresetSelect")!;
    runScriptBtn = toolbarContainer.querySelector("#s2RunBtn")!;
    playBtn = toolbarContainer.querySelector("#s2PlayBtn")!;
    resetVmBtn = toolbarContainer.querySelector("#s2ResetBtn")!;
    presetSummary = container.querySelector("#s2Summary")!;
    stageStatus = container.querySelector("#s2Status")!;
    regRibbon = container.querySelector("#s2RegRibbon")!;
    ramBar = container.querySelector("#s2RamBar")!;
    scriptEditor = container.querySelector("#s2Editor")!;
    replOutput = container.querySelector("#s2ReplOut")!;
    replInput = container.querySelector("#s2ReplIn")!;
    snapList = container.querySelector("#s2SnapList")!;
    dictList = container.querySelector("#s2DictList")!;
    wordDetail = container.querySelector("#s2WordDetail")!;
    activeCanvas = container.querySelector("#s2Canvas")!;
    const canvasFrame = container.querySelector("#s2CanvasFrame") as HTMLElement;

    for (const p of STAGE2_PRESETS) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = `${p.num} — ${p.title}`;
      presetSelect.appendChild(opt);
    }

    gpuInstance = await WebGpuComputeEngine.create(activeCanvas, 256, 256);
    cpuInstance = gpuInstance ? null : new CpuFallbackEngine(activeCanvas, 96, 96);

    presetSelect.addEventListener("change", () => void loadPreset(presetSelect.value));
    runScriptBtn.addEventListener("click", () => void runScript(scriptEditor.value));
    resetVmBtn.addEventListener("click", () => void loadPreset(presetSelect.value));
    playBtn.addEventListener("click", () => {
      running = !running;
      playBtn.textContent = running ? "Pause GPU" : "Run GPU";
      playBtn.classList.toggle("primary", running);
    });

    replInput.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter") return;
      const line = replInput.value.trim();
      if (!line || !vm) return;
      replInput.value = "";
      appendLog(`> ${line}`);
      const res = vm.eval(line, true);
      if (!res.ok) {
        appendLog(`Error: ${res.error}`, true);
      } else {
        appendLog(res.output.trim() ? `${res.output.trim()}  ok` : "ok");
      }
      hasFrameWord = vm.findXT("FRAME") !== 0;
      selectedDictAddr = vm.LATEST;
      renderVmState();
    });

    dictList.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-hdr]");
      if (row?.dataset.hdr) {
        selectedDictAddr = Number(row.dataset.hdr);
        renderVmState();
      }
    });

    snapList.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-snap]");
      if (btn?.dataset.snap && vm) {
        const id = Number(btn.dataset.snap);
        if (vm.restoreSnapshot(id)) {
          hasFrameWord = vm.findXT("FRAME") !== 0;
          appendLog(`⏪ Rewound 64 KB RAM to snapshot #${id} (HERE=${hex4(vm.HERE)})`);
          selectedDictAddr = vm.LATEST;
          renderVmState();
        }
      }
    });

    const setMouse = (e: PointerEvent) => {
      const rect = canvasFrame.getBoundingClientRect();
      mouseX = clamp01((e.clientX - rect.left) / rect.width);
      mouseY = clamp01((e.clientY - rect.top) / rect.height);
    };
    canvasFrame.addEventListener("pointerdown", (e) => {
      mouseDown = true;
      canvasFrame.setPointerCapture(e.pointerId);
      setMouse(e);
    });
    canvasFrame.addEventListener("pointermove", (e) => setMouse(e));
    canvasFrame.addEventListener("pointerup", () => (mouseDown = false));
    canvasFrame.addEventListener("pointercancel", () => (mouseDown = false));

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      if (visible && running && vm && hasFrameWord) {
        simTime += dt;
        const xtFrame = vm.findXT("FRAME");
        if (xtFrame !== 0) {
          try {
            vm.execute(xtFrame);
            frameCount++;
          } catch (err) {
            hasFrameWord = false;
            appendLog(`FRAME runtime error: ${err instanceof Error ? err.message : String(err)}`, true);
          }
        }
      }
      requestAnimationFrame(tick);
    };

    await loadPreset(STAGE2_PRESETS[2].id); // Open straight on Staged 4-Pass GPU Heat Diffusion!
    requestAnimationFrame(tick);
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
