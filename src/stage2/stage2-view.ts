import { CpuFallbackEngine } from "../core/cpu-probe.ts";
import { escapeHtml as esc } from "../core/html.ts";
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

function hex4(n: number): string {
  return "0x" + (n >>> 0).toString(16).toUpperCase().padStart(4, "0");
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

export interface Stage2Controller {
  mount: () => Promise<void>;
  setActive: (active: boolean) => void;
  loadPreset: (presetId: string) => Promise<void>;
}

const STAGE2_GUIDE_HTML = `
  <div class="ref-panel-inner">
    <div class="ref-head">
      <div>
        <strong>Stage 2 · LINT-64 (64 KB ITC Forth Computer) Guide &amp; Word Reference</strong>
        <span class="ref-sub">The LINT-64 dictionary, stacks, and sysvars live inside one flat <code>new ArrayBuffer(65536)</code> (the host VM wrapper, snapshots, and I/O log live in JS).</span>
      </div>
      <button id="s2CloseRefBtn" class="btn">Close (Esc)</button>
    </div>

    <div class="ref-howto">
      <span><strong>1. Pick a preset</strong> above or edit code in Pane 1 and click <strong>Boot &amp; Run</strong> (or press <code>⌘/Ctrl+Enter</code>).</span>
      <span><strong>2. Poke the live REPL</strong> at the bottom of Pane 1 (or click a quick chip like <code>HERE .</code> or <code>WORDS</code>).</span>
      <span><strong>3. Click any word</strong> in Pane 3's Dictionary to decode its exact 32-bit cells inside RAM in Pane 4.</span>
      <span><strong>4. Time-travel RAM:</strong> click any earlier <code>#snapshot</code> pill in Pane 3 to restore a 64 KB RAM snapshot (copied via <code>ram.slice()</code>, restored via <code>u8.set()</code>).</span>
    </div>

    <div class="ref-grid">
      <div class="ref-group">
        <div class="ref-group-title">3 Codeword Types (Pane 3 &amp; 4)</div>
        <div class="ref-row"><code>PRIM</code> <span>Codeword &lt; 0: jumps straight into a built-in JS primitive function.</span></div>
        <div class="ref-row"><code>DOCOL</code> <span>Codeword = 0: colon word (<code>: NAME ... ;</code>). Steps through XT addresses until <code>EXIT</code>.</span></div>
        <div class="ref-row"><code>DODOES</code> <span>Codeword &gt; 0: created by <code>CREATE ... DOES&gt;</code>. Pushes its data address, then runs the shared <code>DOES&gt;</code> body.</span></div>
        <div class="ref-row"><code>IMM</code> <span>Runs <em>during compilation</em> (used to backpatch jump offsets for <code>IF</code>/<code>ELSE</code>/<code>THEN</code>/<code>DO</code>/<code>LOOP</code>).</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Metaprogramming &amp; Physical RAM</div>
        <div class="ref-row"><code>: NAME ... ;</code> <span>Compile a new colon word into RAM at <code>HERE</code></span></div>
        <div class="ref-row"><code>CREATE</code> <code>,</code> <code>ALLOT</code> <span>Lay down a header &amp; allocate raw 32-bit cells/bytes</span></div>
        <div class="ref-row"><code>DOES&gt;</code> <span>Attach shared runtime behavior to a <code>CREATE</code> defining word</span></div>
        <div class="ref-row"><code>VARIABLE</code> <code>CONSTANT</code> <code>ARRAY</code> <span>Bootstrapped in Forth inside <code>prelude.fs</code>.</span></div>
        <div class="ref-row"><code>@</code> <code>!</code> <code>C@</code> <code>C!</code> <span>Read/write 32-bit cell or 8-bit byte at RAM address</span></div>
        <div class="ref-row"><code>HERE</code> <code>LATEST</code> <code>STATE</code> <span>Sysvars at <code>0x0000..0x000F</code> (4 cells including <code>BASE</code>); <code>HERE</code> returns a value, <code>LATEST</code>/<code>STATE</code> return addresses</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Stack, Math &amp; Control Flow (32-bit Ints)</div>
        <div class="ref-row"><code>DUP</code> <code>DROP</code> <code>SWAP</code> <code>OVER</code> <code>ROT</code> <code>2DUP</code> <span>Data stack ops</span></div>
        <div class="ref-row"><code>&gt;R</code> <code>R&gt;</code> <code>R@</code> <code>DEPTH</code> <span>Return stack &amp; stack depth</span></div>
        <div class="ref-row"><code>+</code> <code>-</code> <code>*</code> <code>/</code> <code>MOD</code> <code>ABS</code> <code>MIN</code> <code>MAX</code> <span>32-bit signed math</span></div>
        <div class="ref-row"><code>IF ... ELSE ... THEN</code> <span>Compiled conditional (Forth true = <code>-1</code>, false = <code>0</code>)</span></div>
        <div class="ref-row"><code>limit start DO ... LOOP</code> <span>Counted loop (<code>I</code> pushes index)</span></div>
        <div class="ref-row"><code>.</code> <code>.S</code> <code>CR</code> <code>WORDS</code> <span>Print top, dump stack, list dictionary</span></div>
      </div>

      <div class="ref-group">
        <div class="ref-group-title">Host → GPU Staging Seam</div>
        <div class="ref-row"><code>w h PINGPONG: NAME</code> <span>Allocates 2 GPU textures &amp; stores handle in RAM via <code>CREATE..DOES&gt;</code></span></div>
        <div class="ref-row"><code>KERNEL: NAME ... ;KERNEL</code> <span>Compiles Stage-1 Forth body to WebGPU WGSL &amp; registers pipeline handle</span></div>
        <div class="ref-row"><code>kernel field DISPATCH</code> <span>Runs 1 GPU compute pass (<code>prevTex → nextTex</code>)</span></div>
        <div class="ref-row"><code>field SWAP-BUFFERS</code> <span>Flips ping-pong textures (<code>texA ↔ texB</code>)</span></div>
        <div class="ref-row"><code>field PRESENT</code> <span>Blits front texture to canvas once per frame</span></div>
      </div>
    </div>
  </div>
`;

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
  let rafId: number | null = null;
  let mouseX = 0.5;
  let mouseY = 0.5;
  let mouseDown = false;
  let selectedDictAddr = 0;
  let lastBootedCode = "";
  let lastBootStatusText = "Ready";
  let lastBootStatusColor = "";
  const replHistory: string[] = [];
  let replHistIdx = 0;
  let replDraft = "";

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
  let dictCount!: HTMLElement;
  let wordDetail!: HTMLElement;
  let stageStatus!: HTMLElement;
  let s2RefBtnRef: HTMLButtonElement | null = null;
  let s2RefDrawerRef: HTMLElement | null = null;
  let syncLoopRef: (() => void) | null = null;

  const setStatus = (text: string, color: string, persist = true) => {
    stageStatus.textContent = text;
    stageStatus.style.color = color;
    if (persist) {
      lastBootStatusText = text;
      lastBootStatusColor = color;
    }
  };

  const syncPlayButton = () => {
    if (!playBtn) return;
    playBtn.disabled = !hasFrameWord;
    playBtn.textContent = running ? "Pause GPU" : "Run GPU";
    playBtn.classList.toggle("primary", hasFrameWord && running);
  };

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
        // Compile synchronously so immediate DISPATCH during eval() works on frame 0.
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
      <div class="ram-seg ram-sys" style="width:6%" title="0x0000..0x00FF: System area (sysvars at 0x0000..0x000F: HERE, LATEST, STATE, BASE)">SYS</div>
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
          `<button class="tok-pill" data-snap="${s.id}" title="Restore 64 KB RAM via u8.set() to snapshot #${s.id}">#${s.id} ${esc(s.label)}</button>`,
      )
      .join("");

    // Dictionary Explorer (newest words at top)
    const entries = vm.inspectDictionary();
    if (selectedDictAddr === 0 && entries.length > 0) {
      selectedDictAddr = entries[0].headerAddr;
    }
    dictCount.textContent = `${entries.length} words · click to inspect bytes`;
    dictList.innerHTML = entries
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
              : `Codeword = ${hex4(entry.codeword)} (DODOES): pushes parameter address ${hex4(entry.paramStart)} onto data stack, then jumps to DOES> runtime code.`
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
    lastBootedCode = code;
    replOutput.innerHTML = "";
    const res = vm!.eval(code, true);
    if (!res.ok) {
      appendLog(`Error: ${res.error}`, true);
      setStatus("VM Error", "var(--err)");
    } else {
      if (res.output.trim()) appendLog(res.output.trim());
      appendLog(`ok (${res.stepsExecuted} NEXT steps, HERE=${hex4(vm!.HERE)})`);
      setStatus(`OK · ${vm!.HERE - DICT_START} B in RAM`, "var(--ok)");
    }

    hasFrameWord = vm!.findXT("FRAME") !== 0;
    if (hasFrameWord) {
      running = true;
    }
    syncPlayButton();
    syncLoopRef?.();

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
      <select id="s2PresetSelect" class="lesson-select" title="Choose a Stage 2 VM / Staging preset"></select>
      <button id="s2RunBtn" class="btn primary" title="Reset 64 KB RAM and execute the script">Boot &amp; Run</button>
      <button id="s2PlayBtn" class="btn" title="Pause or resume : FRAME GPU loop">Pause GPU</button>
      <button id="s2ResetBtn" class="btn" title="Reload preset from clean boot">Reset</button>
      <button id="s2RefBtn" class="btn" title="Open 64 KB VM guide &amp; Forth word reference">? Guide</button>
    `;

    container.innerHTML = `
      <div id="s2RefDrawer" class="ref-drawer" role="dialog" aria-modal="true" aria-label="Stage 2 Guide and Word Reference" hidden>${STAGE2_GUIDE_HTML}</div>

      <section class="lesson-bar">
        <div class="lesson-meta">
          <div class="lesson-headline">
            <span class="lesson-num">LINT-64</span>
            <strong>Stage 2 · 64 KB Indirect Threaded Forth Computer &amp; GPU Director</strong>
            <span class="lesson-paradigm">4 Registers · Dual Stacks · CREATE ... DOES&gt; · Multi-Pass GPU Staging</span>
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
            <div class="pane-head-right"><span>64 KB ArrayBuffer + JS host wrapper</span></div>
          </div>
          <div class="pane-sub">Edit Forth below and click <strong>Boot &amp; Run</strong> (<code>⌘/Ctrl+Enter</code>), or click a quick chip / type live commands in <code>ok&gt;</code>.</div>
          <div class="editor-wrap">
            <textarea id="s2Editor" class="code-input" spellcheck="false"></textarea>
            <div id="s2ReplOut" class="repl-out"></div>
            <div class="preset-strip" style="padding:4px 10px;border-top:1px solid var(--border);background:#101216;">
              <span class="preset-label">Quick REPL:</span>
              <button class="btn preset-chip" data-repl="HERE .">HERE .</button>
              <button class="btn preset-chip" data-repl=".S">.S</button>
              <button class="btn preset-chip" data-repl="WORDS">WORDS</button>
              <button class="btn preset-chip" data-repl=": TRIPLE DUP DUP + + ;  7 TRIPLE .">: TRIPLE ... ; 7 TRIPLE .</button>
            </div>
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
            <div class="pane-head-right"><span id="s2DictCount">Click any word to inspect its bytes</span></div>
          </div>
          <div class="pane-sub">Snapshots copy the 64 KB RAM via <code>ram.slice()</code> and restore it via <code>u8.set()</code>. Click an earlier snapshot to rewind.</div>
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
    const s2RefBtn = toolbarContainer.querySelector("#s2RefBtn") as HTMLButtonElement;
    const s2RefDrawer = container.querySelector("#s2RefDrawer") as HTMLElement;
    const s2CloseRefBtn = container.querySelector("#s2CloseRefBtn") as HTMLButtonElement;
    presetSummary = container.querySelector("#s2Summary")!;
    stageStatus = container.querySelector("#s2Status")!;
    regRibbon = container.querySelector("#s2RegRibbon")!;
    ramBar = container.querySelector("#s2RamBar")!;
    scriptEditor = container.querySelector("#s2Editor")!;
    replOutput = container.querySelector("#s2ReplOut")!;
    replInput = container.querySelector("#s2ReplIn")!;
    snapList = container.querySelector("#s2SnapList")!;
    dictList = container.querySelector("#s2DictList")!;
    dictCount = container.querySelector("#s2DictCount")!;
    wordDetail = container.querySelector("#s2WordDetail")!;
    activeCanvas = container.querySelector("#s2Canvas")!;
    const canvasFrame = container.querySelector("#s2CanvasFrame") as HTMLElement;
    s2RefBtnRef = s2RefBtn;
    s2RefDrawerRef = s2RefDrawer;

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
    scriptEditor.addEventListener("input", () => {
      if (scriptEditor.value !== lastBootedCode) {
        setStatus("Modified · ⌘/Ctrl+Enter to boot", "var(--amber)", false);
      } else {
        setStatus(lastBootStatusText, lastBootStatusColor, false);
      }
    });
    scriptEditor.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        void runScript(scriptEditor.value);
      }
    });
    playBtn.addEventListener("click", () => {
      if (!hasFrameWord) return;
      running = !running;
      syncPlayButton();
      syncLoopRef?.();
    });

    const toggleRef = (open?: boolean) => {
      const next = open ?? s2RefDrawer.hidden;
      s2RefDrawer.hidden = !next;
      s2RefBtn.classList.toggle("primary", next);
    };
    s2RefBtn.addEventListener("click", () => toggleRef());
    s2CloseRefBtn.addEventListener("click", () => toggleRef(false));
    s2RefDrawer.addEventListener("click", (e) => {
      if (e.target === s2RefDrawer) toggleRef(false);
    });
    window.addEventListener("keydown", (e) => {
      if (visible && e.key === "Escape" && !s2RefDrawer.hidden) toggleRef(false);
    });
    window.addEventListener("blur", () => {
      mouseDown = false;
    });

    const execReplLine = (line: string) => {
      if (!line || !vm) return;
      appendLog(`> ${line}`);
      const res = vm.eval(line, true);
      if (!res.ok) {
        appendLog(`Error: ${res.error}`, true);
      } else {
        appendLog(res.output.trim() ? `${res.output.trim()}  ok` : "ok");
      }
      hasFrameWord = vm.findXT("FRAME") !== 0;
      syncPlayButton();
      syncLoopRef?.();
      selectedDictAddr = vm.LATEST;
      renderVmState();
    };

    container.querySelectorAll<HTMLElement>("[data-repl]").forEach((btn) => {
      btn.addEventListener("click", () => execReplLine(btn.dataset.repl!));
    });

    replInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") {
        if (replHistory.length === 0) return;
        e.preventDefault();
        if (replHistIdx === replHistory.length) {
          replDraft = replInput.value;
        }
        if (replHistIdx > 0) {
          replHistIdx--;
        }
        replInput.value = replHistory[replHistIdx];
        return;
      }
      if (e.key === "ArrowDown") {
        if (replHistIdx === replHistory.length) return;
        e.preventDefault();
        replHistIdx++;
        replInput.value = replHistIdx === replHistory.length ? replDraft : replHistory[replHistIdx];
        return;
      }
      if (e.key !== "Enter") return;
      const line = replInput.value.trim();
      if (!line) return;
      if (replHistory[replHistory.length - 1] !== line) {
        replHistory.push(line);
      }
      replHistIdx = replHistory.length;
      replDraft = "";
      replInput.value = "";
      execReplLine(line);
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
          if (!hasFrameWord) {
            gpuInstance?.clear();
            gpuInstance?.present();
            cpuInstance?.clear();
            cpuInstance?.present();
            setStatus(`Rewound #${id} · no : FRAME`, "var(--ink-dim)");
          } else {
            setStatus(`Rewound #${id} · ${vm.HERE - DICT_START} B in RAM`, "var(--ok)");
          }
          syncPlayButton();
          syncLoopRef?.();
          appendLog(`Rewound 64 KB RAM to snapshot #${id} (HERE=${hex4(vm.HERE)})`);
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
      rafId = null;
      if (!visible || !running || !vm || !hasFrameWord || document.hidden) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      simTime += dt;
      const xtFrame = vm.findXT("FRAME");
      if (xtFrame !== 0) {
        try {
          vm.execute(xtFrame, true);
          frameCount++;
        } catch (err) {
          hasFrameWord = false;
          setStatus("FRAME error", "var(--err)");
          syncPlayButton();
          appendLog(`FRAME runtime error: ${err instanceof Error ? err.message : String(err)}`, true);
          return;
        }
      }
      if (visible && running && vm && hasFrameWord && !document.hidden) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const syncLoop = () => {
      const shouldRun = visible && running && hasFrameWord && !document.hidden;
      if (shouldRun && rafId === null) {
        lastNow = performance.now();
        rafId = requestAnimationFrame(tick);
      } else if (!shouldRun && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    syncLoopRef = syncLoop;
    document.addEventListener("visibilitychange", syncLoop);

    await loadPreset(STAGE2_PRESETS[2].id); // Open straight on Staged 4-Pass GPU Heat Diffusion
    syncLoop();
  };

  return {
    mount,
    setActive(active: boolean) {
      visible = active;
      container.hidden = !active;
      toolbarContainer.hidden = !active;
      if (!active && s2RefDrawerRef) {
        s2RefDrawerRef.hidden = true;
        s2RefBtnRef?.classList.remove("primary");
      }
      syncLoopRef?.();
    },
    async loadPreset(presetId: string) {
      if (!mounted) await mount();
      await loadPreset(presetId);
    },
  };
}
