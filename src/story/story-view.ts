import { CpuFallbackEngine, evaluatePixelProbe } from "../core/cpu-probe.ts";
import { escapeHtml as esc } from "../core/html.ts";
import { DICT_START, ForthItcVm } from "../core/itc-vm.ts";
import { compileForthKernel } from "../core/kernel-compiler.ts";
import type { ConcreteValue } from "../core/types.ts";
import { simulateWarp32 } from "../core/warp-sim.ts";
import { STAGE1_LESSONS } from "../lessons/stage1.ts";
import { STAGE3_LABS } from "../lessons/stage3.ts";

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

function fmtCompact(n: number): string {
  if (!Number.isFinite(n)) return "0";
  const s = n.toFixed(4).replace(/\.?0+$/, "");
  return s === "-0" || s === "" ? "0" : s;
}

interface LivePlateHandle {
  canvas: HTMLCanvasElement;
  engine: CpuFallbackEngine;
  visible: boolean;
  time: number;
  frame: number;
  mouseX: number;
  mouseY: number;
  mouseDown: boolean;
  onFrame?: () => void;
}

export interface StoryController {
  mount: () => void;
  setActive: (active: boolean) => void;
}

export function createStoryView(
  container: HTMLElement,
  onOpenWorkbench: (lessonId: string, customCode?: string) => void,
  onOpenStage?: (mode: "stage2" | "stage3", itemId?: string) => void,
): StoryController {
  let mounted = false;
  let active = true;
  const plates: LivePlateHandle[] = [];
  let observer: IntersectionObserver | null = null;
  let lastNow = performance.now();
  let rafId: number | null = null;
  let tickFn: ((now: number) => void) | null = null;
  let clearP1DemoTimer: () => void = () => {};

  const stopLoop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const startLoop = () => {
    if (!mounted || !active || document.hidden || rafId !== null || !tickFn) return;
    lastNow = performance.now();
    rafId = requestAnimationFrame(tickFn);
  };

  const registerPlate = (
    canvas: HTMLCanvasElement,
    code: string,
    res = 96,
    onFrame?: () => void,
  ): LivePlateHandle => {
    const engine = new CpuFallbackEngine(canvas, res, res);
    engine.setSource(code);
    const handle: LivePlateHandle = {
      canvas,
      engine,
      visible: false,
      time: 0,
      frame: 0,
      mouseX: 0.5,
      mouseY: 0.5,
      mouseDown: false,
      onFrame,
    };
    plates.push(handle);
    observer?.observe(canvas);
    return handle;
  };

  const mount = () => {
    if (mounted) return;
    mounted = true;

    const lesson2 = STAGE1_LESSONS.find((l) => l.id === "parallel-stacks")!;
    const lesson4 = STAGE1_LESSONS.find((l) => l.id === "factoring-words")!;
    const lesson5 = STAGE1_LESSONS.find((l) => l.id === "branchless-geometry")!;
    const lesson7 = STAGE1_LESSONS.find((l) => l.id === "game-of-life")!;

    container.innerHTML = `
      <article class="story-column">
        <!-- PROLOGUE / HERO -->
        <header class="story-hero">
          <div class="story-kicker">3-PART INTERACTIVE MONOGRAPH · FOR WEB DEVELOPERS CURIOUS ABOUT STACK MACHINES, VMS &amp; GPUS</div>
          <h1 class="story-title">Kerkis <span class="story-greek">κερκίς</span></h1>
          <p class="story-subtitle">
            What happens when you skip local variables, heap objects, garbage collection, and branching
            <code>if/else</code> — and run a 1970s stack language inside a 64 KB byte array and across 262,144 GPU threads?
          </p>
          <p class="story-lead">
            In ancient Greek, a <em>kerkis</em> is the wooden shuttle that carries a horizontal weft thread across parallel
            vertical threads (the warp) on a loom. Here, horizontal chains of stack words sweep across parallel GPU threads
            in the same way. With no prerequisites beyond everyday JavaScript, TypeScript, and CSS, this monograph builds
            all three stages from scratch: <strong>Part I</strong> (Stack &amp; Pixels), <strong>Part II</strong>
            (a 64 KB linear-memory computer and metaprogramming), and <strong>Part III</strong> (32 GPU threads passing
            stack values sideways in hardware registers).
          </p>
          <div class="part-toc">
            <a href="#ch-00" class="part-pill"><strong>Part I</strong> · Stack &amp; Pixels (Ch. 00–07)</a>
            <a href="#ch-08" class="part-pill"><strong>Part II</strong> · 64 KB RAM &amp; Staging (Ch. 08–10)</a>
            <a href="#ch-11" class="part-pill"><strong>Part III</strong> · Warp-as-a-Stack (Ch. 11–13)</a>
          </div>
          <div class="story-hero-actions">
            <a href="#ch-00" class="btn primary">Start From Zero (Ch. 00) ↓</a>
            <button id="heroOpenWb" class="btn">Jump to Stage 1 Workbench →</button>
          </div>
        </header>

        <!-- CHAPTER 00: ZERO-PREREQUISITE INTRO -->
        <section id="ch-00" class="chapter">
          <div class="chapter-num">CHAPTER 00 · FROM JS TO STACKS</div>
          <h2>Forth and the Stack Machine</h2>
          <p>
            Around 1970, astronomer Chuck Moore needed to steer radio telescopes on minicomputers that held only a few
            kilobytes of memory. An operating system, a conventional compiler, and an interactive debugger could not all
            fit at once. So Moore designed <strong>Forth</strong>: a complete language, compiler, and interactive prompt
            small enough to reside in a couple of kilobytes.
          </p>
          <p>
            Even if you never ship Forth in production, its execution model — the <strong>stack machine</strong> — sits
            beneath tools you already rely on. <strong>WebAssembly</strong>, the <strong>JVM</strong>,
            <strong>CPython's bytecode engine</strong>, and <strong>PostScript / PDF</strong> all evaluate expressions
            on a stack. Learning Forth strips away syntax sugar so you can watch that machine work directly.
          </p>

          <div class="callout">
            <div class="callout-title">The JavaScript Analogy: One Array, Only <code>.push()</code> and <code>.pop()</code></div>
            <p>
              In JavaScript or TypeScript, values live in named bindings (<code>const a = 3; const b = 4;</code>),
              and you can read any name at any line in scope.
            </p>
            <p style="margin-bottom:0">
              Now remove variable names altogether. All you have is one array called <code>stack</code>, and the only
              methods you may call on it are <code>stack.push(value)</code> and <code>stack.pop()</code>. Every result
              lands on top of the previous value until the next operation pops it off.
            </p>
          </div>

          <h3>Why Put <code>+</code> and <code>*</code> at the End?</h3>
          <p>
            In algebraic notation (and JavaScript), you write <code>(3 + 4) * 2</code>. Reading that expression requires
            operator precedence rules and parentheses so the parser knows to add before multiplying.
          </p>
          <p>
            A stack machine needs neither. You push the operands first, then name the operator that consumes them:
            <code>3 4 + 2 *</code>. This is <strong>Reverse Polish Notation (RPN)</strong>, and every token runs in
            strict left-to-right order. Notice one detail in the trace below: binary operators pop the top item
            (<code>b</code>) first and the item beneath it (<code>a</code>) second, then compute <code>a op b</code>.
            Order looks invisible for <code>+</code> and <code>*</code>, yet for <code>10 3 -</code> popping
            <code>3</code> first and <code>10</code> second is what produces <code>10 - 3 = 7</code>.
          </p>

          <div class="trace-table">
            <div class="trace-row trace-head">
              <span>Token</span>
              <span>Equivalent JS on <code>stack = []</code></span>
              <span>Stack (right = top)</span>
            </div>
            <div class="trace-row">
              <code>3</code>
              <span><code>stack.push(3)</code></span>
              <code>[ 3 ]</code>
            </div>
            <div class="trace-row">
              <code>4</code>
              <span><code>stack.push(4)</code></span>
              <code>[ 3, 4 ]</code>
            </div>
            <div class="trace-row">
              <code>+</code>
              <span><code>b = pop(); a = pop(); push(a + b)</code></span>
              <code>[ 7 ]</code>
            </div>
            <div class="trace-row">
              <code>2</code>
              <span><code>stack.push(2)</code></span>
              <code>[ 7, 2 ]</code>
            </div>
            <div class="trace-row">
              <code>*</code>
              <span><code>b = pop(); a = pop(); push(a * b)</code></span>
              <code>[ 14 ]</code>
            </div>
          </div>

          <h3>Four Rules to Read Every Kernel</h3>
          <ul class="story-list">
            <li><strong>Rule 1 — Whitespace separates every token:</strong> There are no commas, argument parentheses, or statement semicolons. Words and numbers are split strictly on spaces or newlines.</li>
            <li><strong>Rule 2 — Left-to-right execution:</strong> Each token runs the moment you reach it, reading from and writing to the top of the stack.</li>
            <li><strong>Rule 3 — Comments require trailing space:</strong> <code>\\</code> starts a line comment (like <code>//</code> in JS), and <code>( ... )</code> starts an inline comment (like <code>/* ... */</code>). Because Forth splits purely on whitespace, both <code>\\</code> and <code>(</code> must be followed by a space (or end-of-line for <code>\\</code>) to count as comment openers.</li>
            <li><strong>Rule 4 — Stack signatures <code>( before -- after )</code>:</strong> Read a stack comment like a TypeScript type signature. For example, <code>+ ( a b -- sum )</code> means <code>(a: number, b: number) =&gt; number</code>: <code>b</code> sits on top of the stack, <code>a</code> sits just below it, and both are replaced by <code>sum</code>.</li>
          </ul>
          <p>
            Removing named variables and precedence rules leaves a small, transparent surface area. Instead of guessing
            what syntax triggers behind the scenes, you can trace every value as it enters and leaves the stack.
          </p>
          <p class="chapter-bridge">
            Four rules cover the entire grammar. Next, we put a single thread on the loom and paint one pixel.
          </p>
        </section>

        <!-- CHAPTER 01 -->
        <section id="ch-01" class="chapter">
          <div class="chapter-num">CHAPTER 01 · YOUR FIRST WORDS</div>
          <h2>Painting a Single Pixel With the Stack</h2>
          <p>
            In CSS, color channels usually run from <code>0</code> to <code>255</code>, as in <code>rgb(240, 76, 41)</code>.
            Graphics hardware normalizes that range to <code>0.0</code> (off) through <code>1.0</code> (full intensity)
            using 32-bit floats (<code>f32</code>), so <code>240 / 255 ≈ 0.94</code>. A full RGBA pixel is a 4-float vector
            (<code>vec4f</code>): <code>[r, g, b, alpha]</code>.
          </p>
          <p>
            Think of a single kernel as a shuttle moving left to right across one vertical thread: values are pushed
            onto the stack and consumed in order until nothing remains. Two words do the painting. First,
            <code>RGB ( r g b -- vec4f )</code> pops three <code>f32</code> values and packs them into an opaque
            <code>vec4f</code> with alpha set to <code>1.0</code>. Second, <code>PX! ( vec4f -- )</code> — where Forth's
            <code>!</code> suffix denotes storing or writing — pops that <code>vec4f</code>, writes the pixel color,
            and leaves the stack empty.
          </p>
          <p>
            Step through the builder below by clicking buttons in order, or press <strong>Play Demo</strong> to run a
            5-word sequence automatically. Calling <code>RGB</code> before three numbers are on the stack triggers a
            <strong>stack underflow</strong>, the stack-machine equivalent of calling <code>.pop()</code> on an empty
            JavaScript array.
          </p>

          <div class="plate" id="plate01">
            <div class="plate-head">
              <span>INTERACTIVE 01 · HANDS-ON STACK BUILDER</span>
              <div style="display:flex;gap:6px;">
                <button class="btn primary" id="p1Demo">Play Demo</button>
                <button class="btn" id="p1Reset">Reset Stack</button>
              </div>
            </div>
            <p class="plate-prompt">
              <strong>Try this:</strong> Press <strong>Play Demo</strong>, or click
              <code>0.94</code> → <code>0.30</code> → <code>0.16</code> → <code>RGB</code> → <code>PX!</code>.
              Then press <strong>Reset Stack</strong> and try <code>0.82</code> → <code>DUP</code> → <code>DUP</code> → <code>RGB</code> → <code>PX!</code> to produce light gray from a single number.
            </p>
            <div class="p1-buttons">
              <button class="btn" data-push="0.94">0.94</button>
              <button class="btn" data-push="0.30">0.30</button>
              <button class="btn" data-push="0.16">0.16</button>
              <button class="btn" data-push="0.82">0.82</button>
              <button class="btn" data-push="0.22">0.22</button>
              <button class="btn op-stack-btn" data-push="DUP" title="Duplicate top value">DUP</button>
              <button class="btn op-stack-btn" data-push="SWAP" title="Swap top two values">SWAP</button>
              <button class="btn op-stack-btn" data-push="DROP" title="Discard top value">DROP</button>
              <button class="btn op-vec-btn" data-push="RGB" title="Pop 3 floats, push vec4f color">RGB</button>
              <button class="btn primary" data-push="PX!" title="Pop vec4f, write pixel">PX!</button>
            </div>
            <div class="p1-grid">
              <div class="p1-box">
                <div class="p1-label">1 · Your Forth Code (Left → Right)</div>
                <div id="p1Code" class="p1-code"></div>
                <div id="p1Hint" class="p1-hint"></div>
              </div>
              <div class="p1-box">
                <div class="p1-label">2 · Data Stack (Newest on TOP)</div>
                <div id="p1Stack" class="stack-list"></div>
              </div>
              <div class="p1-box">
                <div class="p1-label">3 · Output Pixel (Updates on PX!)</div>
                <div id="p1Swatch" class="p1-swatch">Waiting for PX!</div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Concatenative composition — placing <code>A</code> next to <code>B</code> feeds <code>A</code>'s outputs directly into <code>B</code>'s inputs.</span>
              <button class="btn" data-open-wb="rpn-basics">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            One pixel on one stack is a single vertical thread. Now lay 262,144 of those threads side by side on a 512×512 canvas and run the same kernel across all of them.
          </p>
        </section>

        <!-- CHAPTER 02 -->
        <section id="ch-02" class="chapter">
          <div class="chapter-num">CHAPTER 02 · HOW GPUS ACTUALLY WORK</div>
          <h2>One Kernel, 262,144 Private Stacks</h2>
          <p>
            In JavaScript on the CPU, coloring a 512×512 canvas (262,144 pixels) means writing nested
            <code>for (y)</code> and <code>for (x)</code> loops and computing pixels sequentially, one iteration after another.
          </p>
          <p>
            A GPU inverts that architecture. Rather than pouring silicon into one complex core optimized for branch
            prediction and sequential loops, it packs thousands of narrow execution lanes onto the chip. Every pixel runs
            the same short function in parallel — closer to hardware-accelerated <code>all262kPixels.map(myForthProgram)</code>
            than a loop. Engineers call this model <strong>SIMT</strong> (<em>Single Instruction, Multiple Threads</em>),
            and the function dispatched to each thread is a <strong>shader</strong>. The hardware schedules threads in
            lockstep groups across its cores rather than firing all 262,144 on a single clock tick, yet from your
            program's point of view the entire grid evaluates independently.
          </p>
          <p>
            Because parallelism is implicit, you never write loops over <code>x</code> or <code>y</code>. You write
            one kernel for one pixel, and every pixel receives an empty private stack plus three built-in inputs:
          </p>
          <ul class="story-list">
            <li><code>X ( -- f32 )</code>: horizontal position across the canvas, normalized from <code>0.0</code> at the left edge to <code>1.0</code> at the right edge.</li>
            <li><code>Y ( -- f32 )</code>: vertical position, normalized from <code>0.0</code> at the top edge to <code>1.0</code> at the bottom edge. (Graphics code commonly calls this <code>0..1</code> pair <code>uv</code>.)</li>
            <li><code>T ( -- f32 )</code>: elapsed time in seconds, shared across every thread so the image animates smoothly.</li>
          </ul>
          <pre class="story-code">X                       \\ push this pixel's X position (becomes Red)
Y                       \\ push this pixel's Y position (becomes Green)
T 1.5 * SIN 0.5 * 0.5 + \\ smooth 0..1 sine wave over time (becomes Blue)
RGB PX!                 \\ pack (r g b) into a color and store to pixel</pre>
          <p>
            Look at line 3: <code>T 1.5 * SIN 0.5 * 0.5 +</code>. Because <code>SIN</code> swings from <code>-1.0</code>
            to <code>+1.0</code> and negative color channels clamp to black, multiplying by <code>0.5</code> scales the
            wave to <code>[-0.5, +0.5]</code> and adding <code>0.5</code> shifts it into <code>[0.0, 1.0]</code>.
            In JavaScript, that expression wraps inside out: <code>Math.sin(t * 1.5) * 0.5 + 0.5</code>. On the stack,
            operations appear strictly left to right in the order they execute.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 02 · CLICK ANY PIXEL TO PROBE ITS PRIVATE STACK</span>
              <span id="p2Readout" class="probe-readout">Click canvas to inspect a pixel</span>
            </div>
            <p class="plate-prompt">
              <strong>What to try:</strong> Click the <strong>top-left corner</strong> (<code>X≈0, Y≈0</code>, dark or blue depending on <code>T</code>),
              then click the <strong>bottom-right corner</strong> (<code>X≈1, Y≈1</code>, yellow or white). Every pixel executes the same four lines:
              each stack starts empty; only the values pushed by <code>X</code> and <code>Y</code> differ.
            </p>
            <div class="p2-layout">
              <div class="mini-canvas-wrap" id="p2Wrap">
                <canvas id="p2Canvas"></canvas>
                <div id="p2Crosshair" class="probe-crosshair" style="left:65%;top:35%"></div>
              </div>
              <div class="p2-trace">
                <div class="p1-label">Inside this single pixel's stack right now:</div>
                <div id="p2Breakdown" class="p2-breakdown"></div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: SIMT data-parallelism — zero loops over x and y; parallelism is implicit in the execution model.</span>
              <button class="btn" data-open-wb="parallel-stacks">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Everything stays simple while each number is consumed once. The moment you need the same value twice without a <code>let</code> binding, the constraint tightens.
          </p>
        </section>

        <!-- CHAPTER 03 -->
        <section id="ch-03" class="chapter">
          <div class="chapter-num">CHAPTER 03 · STACK COMBINATORS &amp; SYMBOLIC COMPILATION</div>
          <h2>Juggling Without Names — And Zero-Cost Compilation</h2>
          <p>
            Suppose you want to draw concentric rings around the center of the canvas <code>(0.5, 0.5)</code>. First
            you need each pixel's distance from the center: <code>√((X - 0.5)² + (Y - 0.5)²)</code>.
          </p>
          <p>
            Squaring <code>(X - 0.5)</code> immediately reveals a problem. Computing <code>X 0.5 -</code> leaves one
            number on top of the stack. Multiplying it by itself with <code>*</code> consumes two operands, yet there
            is no <code>let dx = x - 0.5</code> to reference twice.
          </p>
          <p>
            Forth handles value reuse with five <strong>stack combinators</strong> that duplicate, discard, or reorder
            the top items on the stack:
          </p>

          <div class="cheat-grid">
            <div class="cheat-card">
              <div class="cheat-word">DUP</div>
              <div class="cheat-sig">( a -- a a )</div>
              <div class="cheat-desc">Duplicate the top item. <code>DUP *</code> squares a value.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">DROP</div>
              <div class="cheat-sig">( a -- )</div>
              <div class="cheat-desc">Discard the top item.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">SWAP</div>
              <div class="cheat-sig">( a b -- b a )</div>
              <div class="cheat-desc">Reverse the order of the top two items.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">OVER</div>
              <div class="cheat-sig">( a b -- a b a )</div>
              <div class="cheat-desc">Copy the second item onto the top.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">ROT</div>
              <div class="cheat-sig">( a b c -- b c a )</div>
              <div class="cheat-desc">Rotate the third item up to the top.</div>
            </div>
          </div>

          <p>
            With <code>DUP</code>, <code>(X - 0.5)²</code> becomes four tokens: <code>X 0.5 - DUP *</code>.
            First <code>X 0.5 -</code> pushes <code>dx</code>. Next, <code>DUP</code> turns <code>[ dx ]</code> into
            <code>[ dx, dx ]</code>. Finally, <code>*</code> pops both copies and leaves <code>[ dx² ]</code>.
          </p>

          <div class="callout">
            <div class="callout-title">Why <code>DUP</code> and <code>SWAP</code> Emit Zero GPU Instructions</div>
            <p>
              Pushing and shuffling a stack inside a GPU shader sounds expensive if you picture a runtime array.
              Emulating a mutable array on every pixel thread <em>would</em> waste registers and bandwidth.
              Kerkis avoids that cost through <strong>symbolic execution</strong>.
            </p>
            <p style="margin-bottom:0">
              Before the GPU runs a single thread, the compiler executes your Forth stack in JavaScript. Instead of
              pushing numbers like <code>0.25</code>, it pushes immutable WGSL variable names (<code>t0</code>,
              <code>t1</code>, <code>t2</code>), equivalent to generating <code>const t0 = ...; const t1 = ...;</code>
              in TypeScript. Compilers call this form <strong>SSA</strong> (<em>Static Single Assignment</em>). When
              Kerkis sees <code>DUP</code>, it pushes the string <code>"t2"</code> twice onto its compile-time
              JS array without writing a single line of GPU code. Then <code>*</code> pops both copies and writes
              <code>let t3: f32 = (t2 * t2);</code> straight into the shader.
            </p>
          </div>

          <p>
            You can inspect this step by step below. The scrubber opens directly on <code>DUP</code>; step forward and
            back, or click any token pill, to watch the stack items on the left alongside the WGSL emitted on the right.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 03 · SYMBOLIC STACK ↔ WGSL SCRUBBER</span>
              <span id="p3StepBadge" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>What to look for:</strong> The trace evaluates distance from the center
              (<code>X 0.5 - DUP * Y 0.5 - DUP * + SQRT</code>) at sample pixel <code>(0.75, 0.25)</code>.
              Click <strong>← Prev / Next →</strong> or select any cyan <code>DUP</code> pill: the stack gains a second
              copy on the left while zero WGSL lines are added on the right.
            </p>
            <div class="p3-controls">
              <button class="btn" id="p3Prev">← Prev</button>
              <div id="p3Tokens" class="p3-tokens"></div>
              <button class="btn" id="p3Next">Next →</button>
            </div>
            <div id="p3Narrator" class="p3-narrator"></div>
            <div id="p3ZeroBanner" class="zero-cost-badge" style="display:none"></div>
            <div class="p3-columns">
              <div>
                <div class="p1-label">Symbolic + Concrete Stack (at uv 0.75, 0.25)</div>
                <div id="p3Stack" class="stack-list"></div>
              </div>
              <div>
                <div class="p1-label">Emitted WGSL Compute Shader Body</div>
                <div id="p3Wgsl" class="p3-wgsl"></div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Symbolic execution / partial evaluation — compiling a stack VM into zero-overhead SSA registers.</span>
              <button class="btn" data-open-wb="stack-juggling">Open Full Rings in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Combinators like <code>DUP</code> and <code>SWAP</code> cost zero instructions on the GPU, yet piling six values onto one stack quickly ruins readability. Forth refuses to add local variables to rescue a tangled stack. Instead, you factor.
          </p>
        </section>

        <!-- CHAPTER 04 -->
        <section id="ch-04" class="chapter">
          <div class="chapter-num">CHAPTER 04 · FACTORING &amp; VOCABULARY</div>
          <h2>Factoring: Keeping the Stack Shallow</h2>
          <p>
            Veteran Forth programmers are notoriously bad at deep stack juggling, because they never let the stack get
            deep. Once five or six items pile up and you find yourself typing <code>ROT OVER SWAP</code> to reach
            beneath them, the problem is not your memory. You have not factored the problem yet.
          </p>
          <p>
            Instead of writing long procedures, Forth favors definitions of three to seven words using
            <code>: NAME ... ;</code>, where colon opens a new dictionary entry and semicolon closes it. Step by step,
            you grow a small domain vocabulary tailored to the problem until <code>: MAIN</code> expresses the whole
            calculation in clean concatenative notation.
          </p>
          <p>
            Because Kerkis expands user words <strong>inline on the symbolic stack</strong>, a helper like
            <code>: SQ DUP * ;</code> is polymorphic without TypeScript-style <code>&lt;T&gt;</code> generics syntax.
            Pass an <code>f32</code> and it squares a float; pass a <code>vec4f</code> color and it squares all four channels.
          </p>

          <div class="compare-grid">
            <div class="compare-box">
              <div class="p1-label">Unfactored (Repetitive &amp; Hard to Read)</div>
              <pre class="story-code">X 0.5 - DUP * Y 0.5 - DUP * + SQRT
12.0 * T -2.2 * + SIN 0.5 * 0.5 +
X 12.0 * T 1.4 * + SIN 0.5 * 0.5 +
Y 12.0 * T -0.9 * + SIN 0.5 * 0.5 +
RGB PX!</pre>
            </div>
            <div class="compare-box compare-good">
              <div class="p1-label">Factored Forth (Shallow Stack, Clear Intent)</div>
              <pre class="story-code">: SQ   ( x -- x^2 )         DUP * ;
: WAVE ( coord phase -- v ) SWAP 12.0 * + SIN 0.5 * 0.5 + ;
: DIST ( x y -- d )         0.5 - SQ SWAP 0.5 - SQ + SQRT ;

: MAIN
  X Y DIST  T -2.2 *  WAVE
  X         T  1.4 *  WAVE
  Y         T -0.9 *  WAVE
  RGB PX! ;</pre>
            </div>
          </div>

          <p>
            The editor below runs the factored version live. Each helper consumes and returns at most two values, leaving
            <code>MAIN</code> as three parallel calls to <code>WAVE</code>.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 04 · EDIT THE FACTORED WORDS LIVE</span>
              <span id="p4Status" class="probe-readout">Live</span>
            </div>
            <div class="preset-strip">
              <span class="preset-label">Try a tweak:</span>
              <button class="btn preset-chip" data-p4-preset="default">Default Interference</button>
              <button class="btn preset-chip" data-p4-preset="moire">Tight Moiré (28×)</button>
              <button class="btn preset-chip" data-p4-preset="calm">Slow Plasma (5×)</button>
            </div>
            <p class="plate-prompt">
              <strong>Try editing the code:</strong> Change <code>12.0</code> to <code>24.0</code> or adjust the phase
              multipliers (<code>-2.2</code>, <code>1.4</code>, <code>-0.9</code>) to reshape the interference field as you type.
            </p>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap"><canvas id="p4Canvas"></canvas></div>
              <textarea id="p4Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Point-free decomposition — grow a small domain vocabulary instead of managing local variables.</span>
              <button class="btn" id="p4OpenWb">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Factored words keep the stack shallow and your domain vocabulary clear. The next challenge arrives when you need a sharp geometric edge and instinctively reach for an <code>if</code> statement.
          </p>
        </section>

        <!-- CHAPTER 05 -->
        <section id="ch-05" class="chapter">
          <div class="chapter-num">CHAPTER 05 · BRANCHLESS THINKING</div>
          <h2>Thinking Without <code>if</code> (Branchless SIMT Algebra)</h2>
          <p>
            On real silicon, threads are bundled into lockstep squads of 32 or 64 — called a <strong>warp</strong>, after
            the parallel vertical threads on a loom — sharing one instruction stream. When a kernel uses an
            <code>if / else</code> branch and some pixels in a warp take the <code>if</code> path while others take
            <code>else</code>, the hardware cannot split the squad. It runs the <code>if</code> instructions with the
            <code>else</code> lanes masked off, then runs the <code>else</code> instructions with the <code>if</code>
            lanes masked off, cutting throughput in half.
          </p>
          <p>
            To keep every lane active along a single straight-line schedule, shader authors rely on <strong>branchless
            algebra</strong>. Instead of jumping over blocks of code, every pixel computes smooth numeric masks with
            three core words:
          </p>
          <ul class="story-list">
            <li><code>SELECT ( falseVal trueVal cond -- val )</code>: picks between two values without branching, like <code>cond ? trueVal : falseVal</code> in JavaScript. Note that <code>falseVal</code> comes first and <code>trueVal</code> second, and both inputs are evaluated eagerly before choosing.</li>
            <li><code>SMOOTHSTEP ( edge0 edge1 x -- s )</code>: maps <code>x</code> from <code>0.0</code> to <code>1.0</code> along an S-curve between two thresholds, like CSS <code>ease-in-out</code> applied to edge feathering so diagonal and curved boundaries stay smooth rather than jagged.</li>
            <li><code>MIX ( a b t -- val )</code>: linear interpolation between <code>a</code> and <code>b</code> by weight <code>t</code>, returning <code>a</code> at <code>t = 0</code>, <code>b</code> at <code>t = 1</code>, and a 50/50 blend at <code>t = 0.5</code>.</li>
          </ul>
          <p>
            In the kernel below, <code>TILE</code> multiplies a coordinate by <code>8.0</code>, truncates with
            <code>FLOOR</code>, and takes <code>2.0 MOD</code> to alternate between <code>0</code> and <code>1</code>.
            Testing <code>X TILE Y TILE =</code> is true wherever both axes share the same parity (both even or both odd),
            forming a checkerboard. Next, <code>RING</code> takes radial distance <code>r</code>, subtracts the target
            radius <code>0.30</code>, and applies <code>ABS</code> so values fall toward <code>0.0</code> along the
            ring's perimeter — a <em>Signed Distance Field (SDF)</em> — before <code>SMOOTHSTEP</code> feathers that
            boundary, then <code>1.0 SWAP -</code> subtracts from <code>1.0</code> so the ring reads <code>1.0</code>
            and the background <code>0.0</code>.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 05 · CHECKERBOARD &amp; PULSING SDF RING</span>
              <span id="p5Status" class="probe-readout">Live</span>
            </div>
            <div class="preset-strip">
              <span class="preset-label">Try a tweak:</span>
              <button class="btn preset-chip" data-p5-preset="default">8×8 Tartan + Ring</button>
              <button class="btn preset-chip" data-p5-preset="fine">Fine 16×16 Weave</button>
              <button class="btn preset-chip" data-p5-preset="thick">Thick Glowing Halo</button>
            </div>
            <p class="plate-prompt">
              <strong>Inside <code>: MAIN</code>:</strong> Compare <code>X TILE</code> and <code>Y TILE</code> with
              <code>=</code> and pass that boolean to <code>SELECT</code> for the checkerboard, compute the pulsing
              distance-field mask with <code>RING</code>, then blend vermilion over the grid using <code>MIX</code>.
            </p>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap"><canvas id="p5Canvas"></canvas></div>
              <textarea id="p5Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Branchless &amp; total computation — straight-line algebra with zero warp divergence.</span>
              <button class="btn" id="p5OpenWb">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            We can now paint anything that depends purely on <code>(X, Y, T)</code>. Yet the moment a frame finishes, the shader forgets everything it drew.
          </p>
        </section>

        <!-- CHAPTER 06 -->
        <section id="ch-06" class="chapter">
          <div class="chapter-num">CHAPTER 06 · STATE WITHOUT A HEAP</div>
          <h2>Memory Without a Heap: Ping-Pong State Transitions</h2>
          <p>
            Every kernel so far has been stateless, driven solely by <code>(X, Y, T)</code>. With no heap, no object
            arrays, and no persistent variables between frames, how does a simulation remember what stood on screen
            16 milliseconds ago — such as drifting embers or Conway's Game of Life?
          </p>
          <p>
            All 262,144 GPU threads cannot safely read and write the same image simultaneously. If thread A updates its
            pixel while neighbor thread B reads that location, B's value depends on hardware scheduling order — a
            classic data race.
          </p>
          <p>
            Graphics pipelines solve this with <strong>ping-pong double buffering</strong>, the GPU counterpart to React's
            immutable update pattern <code>nextState = compute(prevState)</code>. We allocate two offscreen textures in
            GPU memory (<code>VRAM</code>): <code>texA</code> and <code>texB</code>. On even frames, every pixel reads
            from finished cloth <code>texA</code> and weaves the next state into <code>texB</code>; on odd frames, the
            two textures swap roles.
          </p>
          <p>
            To index discrete cells rather than normalized <code>0.0..1.0</code> coordinates, Kerkis exposes integer
            pixel coordinates <code>IX</code> and <code>IY</code> (running from <code>0</code> to <code>width - 1</code>
            and <code>0</code> to <code>height - 1</code>, distinct from <code>X</code> and <code>Y</code>), paired with
            <code>PX@ ( ix iy -- vec4f )</code>, where Forth's <code>@</code> suffix means fetch. Coordinates wrap
            toroidally at the canvas borders, so a glider leaving the right edge re-enters from the left.
          </p>
          <p>
            Viewed as a whole, the program defines a pure state transition <code>S<sub>t+1</sub> = F(S<sub>t</sub>)</code>.
            Below is Conway's Game of Life written in 24 lines of branchless Forth.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 06 · CONWAY'S GAME OF LIFE IN FORTH</span>
              <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                <span id="p6Status" class="probe-readout">Live</span>
                <button class="btn preset-chip" data-p6-preset="gol">Conway Life (B3/S23)</button>
                <button class="btn preset-chip" data-p6-preset="trails">Ember Trails</button>
                <button class="btn" id="p6Reset">Re-seed</button>
              </div>
            </div>
            <p class="plate-prompt">
              <strong>Click and drag on the canvas to paint live cells</strong>, or switch to <em>Ember Trails</em> to
              compare. In the code, <code>CELL</code> fetches one neighbor from the previous frame via <code>PX@</code>
              (<code>1.0</code> alive, <code>0.0</code> dead), <code>NEIGHBORS</code> sums all 8 surrounding cells, and
              <code>NEXT-CELL</code> applies Conway's B3/S23 rule without branches.
            </p>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap interactive" id="p6Wrap"><canvas id="p6Canvas"></canvas></div>
              <textarea id="p6Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Explicit state-transition / cellular computation — 262k parallel state machines in ~100 µs on WebGPU.</span>
              <button class="btn primary" id="p6OpenWb">Launch Full 512² WebGPU Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Twenty-four lines of Forth just ran a cellular automaton on this 84×84 grid using the exact kernel that scales to 262,144 cells in WebGPU. Before entering Part II's self-contained virtual machine, let us lift the hood on the machinery running these demos.
          </p>
        </section>

        <!-- CHAPTER 07: UNDER THE HOOD / ARCHITECTURE -->
        <section id="ch-07" class="chapter">
          <div class="chapter-num">CHAPTER 07 · UNDER THE HOOD</div>
          <h2>What Is Actually Driving These Demos?</h2>
          <p>
            A study instrument ought to keep its own wiring visible. Everything in this browser tab runs locally with
            zero servers and zero runtime dependencies, driven by a compact TypeScript pipeline:
          </p>

          <div class="arch-diagram">
            <div class="arch-stage">
              <div class="arch-tag">1 · PARSER (PURE TYPESCRIPT)</div>
              <strong>Forth Source → Tokenizer</strong>
              <span>Splits source on whitespace, strips <code>\\</code> and <code>( )</code> comments, and stores <code>: NAME ... ;</code> word definitions without building a tree AST.</span>
            </div>
            <div class="arch-arrow">↓ feeds two execution paths running side by side ↓</div>
            <div class="arch-split">
              <div class="arch-stage arch-gpu">
                <div class="arch-tag">2A · WORKBENCH FAST PATH (GRAPHICS CARD)</div>
                <strong>Symbolic Compiler → WGSL Shader</strong>
                <span>Translates your Forth stack into <strong>WGSL</strong> (WebGPU's shader language) using read-only <code>let t0 = ...</code> bindings. Combinators such as <code>DUP</code> and <code>SWAP</code> vanish at compile time with zero emitted GPU instructions.</span>
                <div class="arch-sub">↓ ~1–2 ms hot compile in browser</div>
                <strong>WebGPU Ping-Pong Engine (512×512 @ display refresh)</strong>
                <span>Tiles the 512×512 canvas into <code>8×8</code> thread groups and runs all 262,144 pixels in parallel across two floating-point storage images (<code>texA ↔ texB</code>), then presents the result to the <code>&lt;canvas&gt;</code>.</span>
              </div>
              <div class="arch-stage arch-cpu">
                <div class="arch-tag">2B · PIXEL PROBE &amp; STORY PATH (JAVASCRIPT)</div>
                <strong>Single-Pixel JS Interpreter</strong>
                <span>Runs the exact same Forth words in JavaScript for one selected pixel <code>(ix, iy)</code>, letting you inspect concrete values and color swatches at every token without stalling the GPU.</span>
                <div class="arch-sub">↓ also drives these inline Story demos</div>
                <strong>Viewport-Gated Story Plates (96×96 / 84×84 Canvas2D)</strong>
                <span>The 4 live shader canvases in Part I run on 96×96 or 84×84 Canvas2D grids and pause automatically via <code>IntersectionObserver</code> when scrolled off-screen, so the page loads quickly and works even without WebGPU.</span>
              </div>
            </div>
          </div>

          <h3>How the Workbench Maps to Those Two Engines</h3>
          <p>
            Clicking <strong>1 · Pixels</strong> in the top bar (or any <em>"Open in Workbench →"</em> button) opens a
            4-pane cockpit split cleanly along those two paths. Top-left holds the live Forth editor, stack-depth
            sparkline, and clickable token scrubber (keeping the previous valid shader running if you make a mid-word typo);
            top-right runs the 512×512 WebGPU compute canvas where clicking pins the pixel probe (or dragging paints in
            Exercises 06 and 07). Below them, the single-pixel JavaScript interpreter feeds the bottom-left
            <strong>Before → After</strong> stack inspector for the scrubbed token, while the symbolic compiler
            highlights that token's emitted SSA WGSL lines in the bottom-right pane — and <strong><code>? Words</code></strong>
            in the top bar opens the full word reference anytime.
          </p>
          <p class="chapter-bridge">
            Throughout Part I, TypeScript was still tokenizing words, tracking the symbolic stack, and emitting shaders on our behalf. In Part II, we remove that host compiler too and build a 64 KB linear-memory computer from raw bytes.
          </p>
        </section>

        <!-- PART II DIVIDER + CHAPTER 08 -->
        <div class="part-divider">PART II · STAGE 2 — MEET THE LINT-64 (A 64 KB COMPUTER IN ONE ARRAYBUFFER)</div>

        <section id="ch-08" class="chapter">
          <div class="chapter-num">CHAPTER 08 · ARCHITECTURE OF A LINEAR-MEMORY COMPUTER</div>
          <h2>Meet the <code>LINT-64</code>: A 64-Kilobyte Computer in Raw Bytes</h2>
          <p>
            In Part I, TypeScript acted as the host compiler: it parsed source tokens, tracked stack combinators symbolically,
            and emitted WGSL compute shaders. Keeping that compiler in TypeScript made every pixel easy to probe, yet it
            masked how Forth executes when no host language stands underneath it.
          </p>
          <p>
            In Part II, we remove that outer scaffolding and build a virtual computer directly inside a browser tab.
            Following our loom motif, we call this spare, 1979-style machine the <strong><code>LINT-64</code></strong>,
            named both for stray fibers on a loom and for a working memory small enough to fit inside a single 64 KB buffer.
          </p>

          <!-- LINT-64 HARDWARE DATASHEET -->
          <div class="spec-sheet">
            <div class="spec-head">
              <span>HARDWARE DATASHEET · MODEL: <strong>LINT-64</strong></span>
              <span>ZERO HEAP · ZERO GC · ONE 64 KB BUFFER</span>
            </div>
            <div class="spec-grid">
              <div class="spec-block">
                <div class="spec-label">CPU REGISTERS (4 TOTAL)</div>
                <div class="spec-row"><code>IP</code> <span>Instruction Pointer: byte address of the next word in RAM</span></div>
                <div class="spec-row"><code>W</code> <span>Working Register: address of the word currently running</span></div>
                <div class="spec-row"><code>SP</code> <span>Data Stack Pointer: grows downward from <code>0xE000</code></span></div>
                <div class="spec-row"><code>RP</code> <span>Return Stack Pointer: grows downward from <code>0xF000</code></span></div>
              </div>
              <div class="spec-block">
                <div class="spec-label">MEMORY &amp; BUS</div>
                <div class="spec-row"><code>RAM</code> <span>One flat <code>new ArrayBuffer(65536)</code> (64 KB total)</span></div>
                <div class="spec-row"><code>Views</code> <span><code>Uint8Array</code> (bytes/names) + <code>Int32Array</code> (32-bit cells)</span></div>
                <div class="spec-row"><code>ALU</code> <span>32-bit signed integers (<code>+ - * / MOD AND OR XOR</code>)</span></div>
                <div class="spec-row"><code>OS</code> <span>None: Forth acts as OS, compiler, and interactive shell</span></div>
              </div>
            </div>
          </div>

          <h3>Why Does the <code>LINT-64</code> Have <em>Two</em> Stacks Instead of One?</h3>
          <p>
            In JavaScript, C, or Python, a single call stack carries everything: function arguments, local variables,
            and the return address where execution must resume. Calling a helper packs another mixed frame onto that same stack.
          </p>
          <p>
            The <code>LINT-64</code> splits those two jobs into separate regions at opposite ends of its 64 KB RAM:
          </p>
          <ul class="story-list">
            <li><strong>The Data Stack (<code>SP</code>):</strong> holds values alone (<code>21</code>, <code>42</code>, RAM addresses). Calling a subroutine never buries operands beneath return bookkeeping.</li>
            <li><strong>The Return Stack (<code>RP</code>):</strong> holds return addresses (such as resuming at byte <code>0x04B8</code> when <code>DOUBLE</code> finishes) and active loop bounds.</li>
          </ul>
          <p>
            Separating operands from control flow is why Forth words require no parameter lists or call-frame boilerplate:
            every input is already waiting at the top of the Data Stack.
          </p>

          <div class="mem-strip-diagram">
            <div class="mem-seg mem-sys"><span>0x0000</span><strong>SysVars</strong></div>
            <div class="mem-seg mem-dict"><span>0x0100 ↑</span><strong>Dictionary (Words &amp; Code)</strong></div>
            <div class="mem-seg mem-free"><span>···</span><strong>Free RAM</strong></div>
            <div class="mem-seg mem-sp"><span>↓ 0xE000</span><strong>Data Stack (SP)</strong></div>
            <div class="mem-seg mem-rp"><span>↓ 0xF000</span><strong>Return Stack (RP)</strong></div>
          </div>

          <h3>How Forth Fits Into the <code>LINT-64</code> (Indirect Threaded Code)</h3>
          <p>
            The <code>LINT-64</code> builds no abstract syntax tree and performs no bytecode optimization pass. At boot,
            primitives and <code>prelude.fs</code> load into RAM starting at byte <code>0x0100</code>. When you define
            <code>: DOUBLE DUP + ;</code>, Forth appends one linked-list entry directly at byte address <code>HERE</code>,
            with <code>itc-vm.ts</code> padding headers to 4-byte boundaries:
          </p>
          <div class="trace-table">
            <div class="trace-row trace-head">
              <span>Field</span>
              <span>What the LINT-64 writes into its 64 KB ArrayBuffer</span>
              <span>Size</span>
            </div>
            <div class="trace-row">
              <code>Link Ptr</code>
              <span>Byte address of the previous word's header, forming a singly linked list in RAM</span>
              <code>4 bytes</code>
            </div>
            <div class="trace-row">
              <code>Flags+Len</code>
              <span><code>IMMEDIATE</code> / <code>HIDDEN</code> flag bits + character count (<code>6</code> for <code>DOUBLE</code>)</span>
              <code>1 byte</code>
            </div>
            <div class="trace-row">
              <code>Name</code>
              <span><code>7 bytes (6 ASCII + 1 zero pad; 8 bytes total with Flags+Len)</code> for 4-byte alignment</span>
              <code>7 bytes</code>
            </div>
            <div class="trace-row">
              <code>Codeword</code>
              <span><code>&lt; 0</code> = built-in primitive · <code>0</code> = colon word (<code>DOCOL</code>) · <code>&gt; 0</code> = custom <code>DOES&gt;</code></span>
              <code>4 bytes</code>
            </div>
            <div class="trace-row">
              <code>Body Cells</code>
              <span>Flat array of 4-byte word addresses: <code>[ addr(DUP), addr(+), addr(EXIT) ]</code></span>
              <code>12 bytes</code>
            </div>
          </div>
          <p>
            Execution runs through a ten-line <code>while</code> loop known as the <em>inner interpreter</em>, or
            <code>NEXT</code>. Each tick reads the 4-byte address at <code>IP</code>, advances <code>IP += 4</code>,
            and checks the target word's codeword:
          </p>
          <pre class="story-code">// The entire CPU execution loop of the LINT-64 (10 lines of real TypeScript!)
while (this.IP !== 0) {
  this.W = this.i32[this.IP >> 2];  // Fetch next word address from RAM
  this.IP += 4;                     // Advance Instruction Pointer by 1 cell
  const cw = this.i32[this.W >> 2]; // Inspect its codeword
  if (cw &lt; 0) {
    this.primitives[-cw]();         // Built-in primitive (DUP, +, @, EXIT...)
  } else if (cw === 0) {
    this.rpush(this.IP);            // DOCOL: save bookmark on Return Stack
    this.IP = this.W + 4;           // Jump into nested word's body!
  }
}</pre>
          <p>
            Entry and return pair cleanly across the Return Stack. When <code>cw === 0</code> (<code>DOCOL</code>),
            <code>NEXT</code> pushes the current <code>IP</code> onto <code>RP</code> and moves <code>IP</code> to
            <code>W + 4</code>, the first cell of the called word's body. At the end of that body sits <code>addr(EXIT)</code>,
            a primitive whose entire implementation is <code>this.IP = this.rpop()</code>: it pops the saved address off
            <code>RP</code> and resumes the caller at the very next cell. (Chapter 09 adds the third branch,
            <code>cw &gt; 0</code>, for words defined with <code>DOES&gt;</code>.)
          </p>
          <p>
            To watch those four registers work together, trace <code>7 QUAD .</code> where <code>QUAD</code>'s body is
            <code>[ addr(DOUBLE), addr(DOUBLE), addr(EXIT) ]</code> (cells <code>Q+0, Q+1, Q+2</code> — cell index; +4 bytes per cell) and
            <code>DOUBLE</code>'s body is <code>[ addr(DUP), addr(+), addr(EXIT) ]</code> (cells <code>D+0, D+1, D+2</code>):
          </p>
          <div class="trace-table lineage-table">
            <div class="trace-row trace-head">
              <span>Step</span>
              <span><code>W</code>, <code>IP</code> &amp; Register Transition</span>
              <span><code>SP</code> &amp; <code>RP</code></span>
            </div>
            <div class="trace-row">
              <span><code>7</code> · <code>QUAD</code></span>
              <span><code>7</code> is pushed; <code>execute(QUAD)</code> pushes sentinel <code>0</code> to <code>RP</code> and sets <code>IP = Q+0</code>.</span>
              <span><code>SP: [7]</code><br><code>RP: [0]</code></span>
            </div>
            <div class="trace-row">
              <span>enter <code>DOUBLE</code></span>
              <span><code>NEXT</code> loads <code>W = DOUBLE</code>, sets <code>IP = Q+1</code>; <code>DOCOL</code> pushes <code>Q+1</code> and jumps <code>IP = D+0</code>.</span>
              <span><code>SP: [7]</code><br><code>RP: [0, Q+1]</code></span>
            </div>
            <div class="trace-row">
              <span><code>DUP</code> then <code>+</code></span>
              <span>Inside <code>DOUBLE</code>, <code>W = DUP</code> then <code>W = +</code> run on <code>SP</code> while <code>IP</code> advances to <code>D+2</code>.</span>
              <span><code>SP: [14]</code><br><code>RP: [0, Q+1]</code></span>
            </div>
            <div class="trace-row">
              <span><code>EXIT</code> (1st)</span>
              <span><code>W = EXIT</code> pops <code>RP</code> into <code>IP</code> (<code>Q+1</code>), returning directly to <code>QUAD</code>'s second cell.</span>
              <span><code>SP: [14]</code><br><code>RP: [0]</code></span>
            </div>
            <div class="trace-row">
              <span>2nd <code>DOUBLE</code></span>
              <span><code>DOCOL</code> pushes <code>Q+2</code>, runs <code>DUP +</code> on <code>14</code>, and <code>EXIT</code> pops back to <code>IP = Q+2</code>.</span>
              <span><code>SP: [28]</code><br><code>RP: [0, Q+2] → [0]</code></span>
            </div>
            <div class="trace-row">
              <span><code>EXIT</code> → <code>.</code></span>
              <span><code>QUAD</code>'s <code>EXIT</code> pops sentinel <code>0</code> so the loop halts; <code>.</code> pops <code>28</code> and prints it.</span>
              <span><code>SP: []</code><br><code>RP: []</code></span>
            </div>
          </div>
          <p>
            Because every word, number, stack slot, and system pointer (<code>HERE</code>, <code>LATEST</code>,
            <code>STATE</code>, <code>BASE</code> at <code>0x0000..0x000F</code>) lives inside that single 64 KB
            <code>ArrayBuffer</code>, capturing a complete machine snapshot is one typed-array copy:
            <code>new Uint8Array(vm.ram).slice()</code>.
          </p>

          <div class="plate" id="plate07">
            <div class="plate-head">
              <span>INTERACTIVE 07 · BOOT THE LINT-64 (LIVE 64 KB RAM &amp; TIME-TRAVEL)</span>
              <span id="p7Meta" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>Try clicking steps 1 → 4 in order:</strong> watch <code>LINT-64</code> compile <code>DOUBLE</code>
              and <code>QUAD</code> straight into physical RAM (observe <code>HERE</code> grow and inspect the
              <code>[ DOUBLE, DOUBLE, EXIT ]</code> cells on the right). Then click <strong>⏪ Rewind to Boot</strong> to
              restore all 64 KB byte-for-byte.
            </p>
            <div class="p1-buttons">
              <button class="btn" data-p7=": DOUBLE DUP + ;">1. : DOUBLE DUP + ;</button>
              <button class="btn" data-p7="21 DOUBLE .">2. 21 DOUBLE .</button>
              <button class="btn" data-p7=": QUAD DOUBLE DOUBLE ;">3. : QUAD DOUBLE DOUBLE ;</button>
              <button class="btn" data-p7="7 QUAD .">4. 7 QUAD .</button>
              <button class="btn primary" id="p7Rewind">⏪ Rewind to Boot</button>
            </div>
            <div class="p1-grid" style="grid-template-columns: 1fr 1.2fr;">
              <div class="p1-box">
                <div class="p1-label">LINT-64 Console &amp; Live Registers</div>
                <div id="p7Log" class="p1-code" style="white-space:pre-wrap;font-size:12px;"></div>
              </div>
              <div class="p1-box">
                <div class="p1-label">Latest Word Decoded Directly From 64 KB RAM</div>
                <div id="p7Decode" class="p1-code" style="white-space:pre-wrap;font-size:11.5px;"></div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Data-oriented linear memory &amp; threaded code — zero heap allocations, byte-exact snapshots.</span>
              <button class="btn" data-open-s2="ram-introspection">Open LINT-64 in Stage 2 →</button>
            </div>
          </div>

          <h3>Real Machines Built on Dual Stacks</h3>
          <p>
            Dual-stack machines are not confined to compact teaching environments. The same separation of value stack,
            return stack, and linear memory underpins production runtimes and hardware processors:
          </p>

          <div class="trace-table lineage-table">
            <div class="trace-row trace-head">
              <span>Real Machine / VM</span>
              <span>How It Relates to the LINT-64</span>
              <span>Where It Lives</span>
            </div>
            <div class="trace-row">
              <strong>WebAssembly</strong>
              <span>A modern typed stack machine running inside every browser: value stack, separate call stack, postfix opcodes (<code>i32.const</code>, <code>i32.add</code>), and flat linear memory.</span>
              <code>Every browser</code>
            </div>
            <div class="trace-row">
              <strong>RTX 2000 CPU</strong>
              <span>A physical silicon processor where Forth served as the native instruction set: dual hardware stacks, single-cycle subroutine returns, and radiation-hardened flight silicon.</span>
              <code>NASA spacecraft</code>
            </div>
            <div class="trace-row">
              <strong>JVM &amp; CPython</strong>
              <span>Java and Python compile source code into compact stack-machine bytecodes so opcodes stay dense without encoding register names.</span>
              <code>Cloud &amp; AI backends</code>
            </div>
            <div class="trace-row">
              <strong>Bitcoin Script</strong>
              <span>A loop-free stack bytecode (<code>OP_DUP</code>, <code>OP_HASH160</code>, <code>OP_EQUALVERIFY</code>) that verifies transaction spending conditions directly on a data stack.</span>
              <code>Consensus nodes</code>
            </div>
            <div class="trace-row">
              <strong>PostScript &amp; Uxn</strong>
              <span>Every PDF page is described by a Forth-descended stack language; the indie fantasy computer <strong>Uxn</strong> pairs a 64 KB RAM buffer with the same dual-stack architecture.</span>
              <code>Print &amp; indie VMs</code>
            </div>
          </div>

          <div class="callout">
            <div class="callout-title">Why Stack Machines Clarify Everyday Systems Work</div>
            <ul class="story-list" style="margin-bottom:0">
              <li><strong>WebAssembly reads directly:</strong> Tracing raw <code>.wat</code> output (<code>local.get 0</code>, <code>i32.const 1</code>, <code>i32.add</code>) maps onto the exact stack model running here.</li>
              <li><strong>Memory behavior stays visible:</strong> Concepts such as <em>stack overflow</em>, <em>call stack</em>, <em>4-byte alignment</em>, and <em>pointer arithmetic</em> become concrete shifts in <code>SP</code>, <code>RP</code>, and <code>HERE</code> inside 64 KB of bytes.</li>
              <li><strong>Embedded evaluators stay compact:</strong> Safe formula engines, pricing rules, or query filters run cleanly in roughly forty lines of TypeScript without touching <code>eval()</code>.</li>
              <li><strong>Baseline simplicity:</strong> Seeing an extensible interpreter boot in 64 KB resets your sense of how little machinery software requires.</li>
            </ul>
          </div>

          <p class="chapter-bridge">
            Every colon word we built so far is a static list of addresses executed by <code>DOCOL</code>. In Chapter 09, a word takes control of its own codeword and compiles new defining words from inside Forth itself.
          </p>
        </section>

        <!-- CHAPTER 09 -->
        <section id="ch-09" class="chapter">
          <div class="chapter-num">CHAPTER 09 · METAPROGRAMMING WITHOUT AN AST</div>
          <h2>Inventing New Language Keywords With <code>CREATE ... DOES&gt;</code></h2>
          <p>
            In TypeScript or Python, declaration keywords such as <code>const</code>, <code>class</code>, or
            <code>Array</code> are built into the host compiler. Adding a new declaration form means modifying the parser
            or introducing a separate macro system. In Forth, even <code>VARIABLE</code>, <code>CONSTANT</code>, and
            <code>ARRAY</code> are absent from the VM primitives. They are ordinary definitions inside the 20-line
            <code>prelude.fs</code> boot script, built out of two compiling words: <code>CREATE</code> and <code>DOES&gt;</code>.
          </p>

          <h3>The Bricklayer <code>,</code> and Its Memory Tools</h3>
          <p>
            Before looking at <code>CREATE ... DOES&gt;</code>, examine the three small primitives Forth uses to lay down
            bytes in RAM:
          </p>
          <ul class="story-list">
            <li><strong><code>,</code> (comma):</strong> pops one 32-bit integer cell from the Data Stack, writes it at byte address <code>HERE</code>, and advances <code>HERE</code> by <code>4</code>. Every compiled instruction cell and every constant value is placed into memory by this single primitive.</li>
            <li><strong><code>CELLS</code>:</strong> multiplies an element count by <code>4</code> (<code>: CELLS 4 * ;</code>), converting item indices into byte offsets on a 32-bit word machine.</li>
            <li><strong><code>ALLOT</code>:</strong> advances <code>HERE</code> by <code>N</code> bytes without writing values, carving out raw contiguous storage inside the dictionary.</li>
          </ul>
          <p>
            Because definitions and data share the same linear dictionary, you can build data-bearing words directly in
            <code>prelude.fs</code>:
          </p>
          <ul class="story-list">
            <li><code>: VARIABLE  CREATE 0 , ;</code> creates a dictionary entry whose codeword is <code>(DOVAR)</code> and writes an initial <code>0</code> cell at <code>W + 4</code>. Naming the variable pushes that cell's address for <code>@</code> and <code>!</code>.</li>
            <li><code>: CONSTANT  CREATE , DOES&gt; @ ;</code> writes a value with <code>,</code>, then attaches <code>DOES&gt; @</code> so calling the word dereferences and pushes the stored number instead of its address.</li>
            <li><code>: ARRAY     CREATE CELLS ALLOT DOES&gt; SWAP CELLS + ;</code> reserves <code>N * 4</code> bytes at define time, then adds <code>index * 4</code> to the base address at call time.</li>
          </ul>

          <div class="callout">
            <div class="callout-title">Two Moments Inside a Defining Word</div>
            <p>
              Think of <code>: ADDER  CREATE ,  DOES&gt; @ + ;</code> — akin to
              <code>const makeAdder = (n) =&gt; (x) =&gt; x + n;</code> — as a two-part factory separated by <code>DOES&gt;</code>:
            </p>
            <ul class="story-list" style="margin-bottom:0">
              <li><strong>Left of <code>DOES&gt;</code> (Define time):</strong> Running <code>10 ADDER +10</code> executes <code>CREATE +10</code> to lay down a new header in RAM, then runs <code>,</code> to store <code>10</code> in its private cell right after the codeword.</li>
              <li><strong>Right of <code>DOES&gt;</code> (Run time):</strong> Later, calling <code>5 +10</code> pushes the address of <code>+10</code>'s data cell onto the stack and executes <code>@ +</code>, reading <code>10</code> and adding it to <code>5</code> to yield <code>15</code>.</li>
            </ul>
          </div>

          <h3>Two Moments in Time in 64 KB RAM</h3>
          <p>
            How does the <code>LINT-64</code> bind private data to shared behavior without closures, heap objects, or
            an AST? It uses the third codeword rule left open in Chapter 08:
          </p>
          <pre class="story-code">} else {
  // DODOES (cw &gt; 0): push child data address, save caller IP, jump to DOES&gt; body
  this.push(this.W + 4);
  this.rpush(this.IP);
  this.IP = cw;
}</pre>
          <p>
            When <code>CREATE</code> runs, it writes a header whose codeword defaults to <code>(DOVAR)</code> (a primitive
            that pushes <code>W + 4</code>). When <code>DOES&gt;</code> appears inside <code>ADDER</code>, it compiles
            <code>(DOES&gt;)</code> right before <code>@ + EXIT</code>. Watch what happens to <code>+10</code> in RAM across
            define time and run time:
          </p>

          <div class="trace-table lineage-table">
            <div class="trace-row trace-head">
              <span>Moment</span>
              <span>What Happens Inside 64 KB RAM</span>
              <span>Codeword &amp; Stack</span>
            </div>
            <div class="trace-row">
              <span><code>10 ADDER +10</code><br><em>(Define 1/3)</em></span>
              <span><code>10</code> is pushed. <code>ADDER</code> runs <code>CREATE +10</code>, writing header <code>+10</code> at <code>HERE</code> with codeword <code>(DOVAR)</code>.</span>
              <span><code>cw = (DOVAR)</code><br><code>SP: [10]</code></span>
            </div>
            <div class="trace-row">
              <span><code>,</code> bricklayer<br><em>(Define 2/3)</em></span>
              <span><code>,</code> pops <code>10</code> and writes it into the cell at <code>HERE</code> (<code>+10</code>'s parameter field, <code>XT + 4</code> — which equals <code>W + 4</code> when <code>+10</code> runs), immediately after <code>+10</code>'s codeword, advancing <code>HERE</code> by 4.</span>
              <span><code>[W+4] = 10</code><br><code>SP: []</code></span>
            </div>
            <div class="trace-row">
              <span><code>(DOES&gt;)</code> patch<br><em>(Define 3/3)</em></span>
              <span><code>(DOES&gt;)</code> overwrites <code>+10</code>'s codeword with <code>this.IP</code>—pointing straight to <code>@ + EXIT</code> inside <code>ADDER</code>—then exits.</span>
              <span><code>cw = cellAddr(@)</code><br><code>SP: []</code></span>
            </div>
            <div class="trace-row">
              <span><code>5 +10</code><br><em>(Run 1/2)</em></span>
              <span><code>5</code> is pushed. <code>NEXT</code> fetches <code>+10</code>, sees <code>cw &gt; 0</code> (<code>DODOES</code>), pushes <code>W + 4</code>, saves <code>IP</code> on <code>RP</code>, and sets <code>IP = cw</code>.</span>
              <span><code>SP: [5, W+4]</code><br><code>RP: [ret]</code></span>
            </div>
            <div class="trace-row">
              <span><code>@ + EXIT</code><br><em>(Run 2/2)</em></span>
              <span><code>@</code> reads <code>10</code> from <code>W + 4</code>; <code>+</code> adds <code>5</code> and <code>10</code>; <code>EXIT</code> pops <code>RP</code> back to the caller.</span>
              <span><code>SP: [15]</code><br><code>RP: []</code></span>
            </div>
          </div>

          <p>
            Nothing mysterious happens behind the scenes: just one 4-byte codeword address patched in RAM. Every word
            created by <code>ADDER</code>—such as <code>+10</code> and <code>+100</code>—carries its own data cell while
            sharing the exact same <code>DODOES</code> code pointer.
          </p>

          <div class="plate" id="plate08">
            <div class="plate-head">
              <span>INTERACTIVE 08 · LIVE <code>CREATE ... DOES&gt;</code> WORKSHOP</span>
              <span id="p8Status" class="probe-readout">Live 64 KB VM</span>
            </div>
            <p class="plate-prompt">
              <strong>Try this:</strong> Press <strong>Run in 64 KB VM</strong> (or add a line such as
              <code>50 ADDER +50</code>) and inspect how <code>+10</code> and <code>+100</code> share the exact same
              <code>DODOES</code> codeword address while holding distinct cells in RAM.
            </p>
            <div class="p-live-grid" style="grid-template-columns: 1.2fr 1fr;">
              <textarea id="p8Editor" class="mini-editor" spellcheck="false"></textarea>
              <div class="p1-box" style="display:flex;flex-direction:column;gap:8px;">
                <div class="p1-label">Execution Output &amp; DODOES Proof</div>
                <div id="p8Out" class="p1-code" style="white-space:pre-wrap;font-size:12px;"></div>
                <button class="btn primary" id="p8Run">Run in 64 KB VM</button>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Staged metaprogramming — collapse define time and runtime to grow new DSL keywords.</span>
              <button class="btn" data-open-s2="create-does">Inspect Bytes in Stage 2 VM →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            We now have a self-extending 64 KB machine on the CPU alongside the 262,144-thread pixel loom on the GPU. Next, that 64 KB machine steps forward as conductor, allocating GPU buffers as ordinary dictionary words.
          </p>
        </section>

        <!-- CHAPTER 10 -->
        <section id="ch-10" class="chapter">
          <div class="chapter-num">CHAPTER 10 · HETEROGENEOUS STAGING</div>
          <h2>The Conductor and the Orchestra: CPU Forth Directing the GPU</h2>
          <p>
            Graphics cards reveal a clear division of labor the moment you move beyond a single shader pass: GPUs are built
            for uniform parallel arithmetic, not orchestration across time. A GPU should not decide when to allocate
            textures, run a one-time initialization kernel, choose how many simulation sub-steps to run per animation
            frame, or swap buffers in sequence.
          </p>
          <p>
            Modern GPU systems—<strong>PyTorch</strong>, <strong>Halide</strong>, <strong>Triton</strong>, and game render
            graphs—split those duties into two tiers: a flexible host language on the CPU acting as conductor, and
            compact compute kernels on the GPU acting as the orchestra.
          </p>

          <div class="callout">
            <div class="callout-title">The Ch. 09 Payoff: How <code>CREATE ... DOES&gt;</code> Commands VRAM</div>
            <p>
              Look closely at <code>256 256 PINGPONG: FIELD</code> in the listing below. <code>PINGPONG:</code> is not a
              hardcoded VM primitive. Inside <code>prelude.fs</code>, it is one line of Forth built directly with
              Chapter 09's defining pattern:
            </p>
            <p>
              <code>: PINGPONG:  GPU-NEW-PINGPONG CREATE , DOES&gt; @ ;</code>
            </p>
            <p style="margin-bottom:0">
              When Forth executes <code>256 256 PINGPONG: FIELD</code>, <code>GPU-NEW-PINGPONG</code> asks WebGPU to
              allocate two 256×256 floating-point textures in VRAM and leaves an integer handle (<code>1</code>) on the
              stack. <code>CREATE</code> writes the header <code>FIELD</code>, <code>,</code> stores <code>1</code> in its
              4-byte cell inside our 64 KB RAM, and <code>DOES&gt; @</code> makes every later mention of <code>FIELD</code>
              push <code>1</code> onto the stack. Megabytes of VRAM stay outside the 64 KB buffer while remaining directly
              addressable by name.
            </p>
          </div>

          <h3>Why Loop 4 Times on the CPU Before Drawing Once?</h3>
          <p>
            Consider heat diffusing across a metal plate. Each compute pass reads a pixel at integer coordinates
            (<code>IX</code>, <code>IY</code>, running <code>0..255</code>) and takes a weighted 5-tap blend of the
            cell (<code>0.24</code>) and its 4 immediate neighbors (<code>0.19</code> each) via <code>PX@</code>, then
            decays by <code>0.992</code>, so heat spreads at one pixel per frame if you run only one pass per display refresh.
          </p>
          <p>
            With Stage 2 staging, you leave the small stencil untouched and schedule the loop on the CPU. At setup,
            <code>KERNEL: DIFFUSE ... ;KERNEL</code> compiles the Stage-1 Forth body once into a cached WebGPU compute
            pipeline and binds its integer handle to <code>DIFFUSE</code>. Inside <code>: FRAME</code>, a plain Forth
            <code>4 0 DO ... LOOP</code> dispatches four diffusion steps and alternates buffers in VRAM before calling
            <code>FIELD PRESENT</code> once for the 16.6 ms display frame:
          </p>

          <div class="arch-diagram">
            <div class="arch-stage arch-cpu">
              <div class="arch-tag">ONE 16.6 MS FRAME · LINT-64 CPU CONDUCTOR</div>
              <strong><code>4 0 DO  DIFFUSE FIELD DISPATCH  FIELD SWAP-BUFFERS  LOOP  FIELD PRESENT</code></strong>
              <span>The 64 KB VM runs the loop four times, pushing the kernel and buffer handles onto its Data Stack before presenting once.</span>
            </div>
            <div class="arch-arrow">↓ alternates two VRAM textures across 4 GPU compute passes ↓</div>
            <div class="arch-split">
              <div class="arch-stage arch-gpu">
                <div class="arch-tag">PASSES 1 &amp; 3 · VRAM</div>
                <strong><code>texA</code> (read) → <code>texB</code> (write)</strong>
                <span><code>DIFFUSE</code> runs a 5-tap blend (0.24 + 4×0.19) with 0.992 decay; <code>SWAP-BUFFERS</code> flips active roles.</span>
              </div>
              <div class="arch-stage arch-gpu">
                <div class="arch-tag">PASSES 2 &amp; 4 → DISPLAY</div>
                <strong><code>texB</code> (read) → <code>texA</code> (write)</strong>
                <span>After pass 4 swaps, <code>FIELD PRESENT</code> blits the finished frame to the canvas once.</span>
              </div>
            </div>
          </div>

          <pre class="story-code">256 256 PINGPONG: FIELD    \\ 1. Allocate 2 VRAM textures; save handle 1 in RAM

KERNEL: DIFFUSE            \\ 2. Compile Stage-1 Forth -> cached WebGPU pipeline
  IX IY     PX@ 0.24 *     \\    5-tap cross heat blur + gentle decay
  IX 1 + IY PX@ 0.19 * +
  IX 1 - IY PX@ 0.19 * +
  IX IY 1 + PX@ 0.19 * +
  IX IY 1 - PX@ 0.19 * +
  0.992 *
  ...                      \\    + orbiting hot ember &amp; interactive mouse brush
  PX! ;KERNEL

: FRAME                    \\ 3. Host Forth runs 4 GPU compute steps + 1 screen blit!
  4 0 DO
    DIFFUSE FIELD DISPATCH
    FIELD SWAP-BUFFERS
  LOOP
  FIELD PRESENT ;</pre>
          <p>
            Staging also removes per-frame startup checks. In Stage 1's Game of Life, every pixel tested
            <code>FRAME 1.0 &lt;</code> on every frame forever solely to seed frame 0. In Stage 2 (Preset 04), you compile
            two separate kernels—<code>SEED-BOARD</code> and <code>EVOLVE</code>—dispatch <code>SEED-BOARD</code> once
            at initialization, and let <code>: FRAME</code> run pure <code>EVOLVE</code> steps with zero startup branches.
          </p>
          <div class="story-hero-actions" style="margin-top:16px;">
            <button class="btn primary" data-open-s2="staged-heat">Launch Stage 2 · 4-Pass GPU Heat Diffusion →</button>
            <button class="btn" data-open-s2="staged-ca">Launch Stage 2 · Two-Kernel Game of Life →</button>
          </div>
          <p class="chapter-bridge">
            Our 64 KB shuttle can now choreograph fleets of GPU passes across time. Yet inside any single pass, the 262,144 threads remain sealed in separate warp lanes until the frame finishes and writes out to VRAM. In Part III, threads finally pass values sideways inside the warp itself.
          </p>
        </section>

        <!-- PART III DIVIDER + CHAPTER 11 -->
        <div class="part-divider">PART III · STAGE 3 — WARP-AS-A-STACK (32 LANES TALKING SIDEWAYS)</div>

        <section id="ch-11" class="chapter">
          <div class="chapter-num">CHAPTER 11 · COLLECTIVE PARALLELISM</div>
          <h2>When 32 Stacks Talk Sideways (<code>SHFL-XOR</code> &amp; Butterfly Networks)</h2>
          <p>
            On an ancient loom, the <strong>warp</strong> is the set of vertical threads held taut along the frame. On a
            GPU, a <strong>warp</strong> (called a <em>subgroup</em> in WebGPU) is a squad of 32 parallel threads marching
            in lockstep through the same instructions. Throughout Stage 1, those vertical threads stayed strictly isolated
            from one another mid-pass: pixel 0 could never hand a value directly to pixel 1, only write a finished color
            to VRAM for the next frame to read via <code>PX@</code>.
          </p>
          <p>
            Because all 32 lanes sit side by side on the same compute unit, modern GPUs wire a hardware register crossbar
            across them. Lane <code>i</code> can read the top of a partner lane's register stack directly, without
            touching VRAM or shared memory. With <code>SHFL-XOR</code>, the horizontal weft finally crosses inside the
            warp itself.
          </p>
          <p>
            In Stage 3, <code>SHFL-XOR ( val mask -- partnerVal )</code> exchanges top-of-stack values between lane
            <code>i</code> and lane <code>i ^ mask</code> (bitwise XOR). Think of lanes <code>0..31</code> as 5-bit binary
            addresses (<code>00000</code> through <code>11111</code>)—the corners of a 5-dimensional hypercube. Because
            XOR is its own inverse (<code>(i ^ m) ^ m == i</code>), toggling one bit pairs every lane with a unique
            mirror partner: when lane <code>0</code> reads from lane <code>16</code>, lane <code>16</code> reads from
            lane <code>0</code> at the same instant, with zero collisions and zero directional branches.
          </p>
          <ul class="story-list">
            <li>With <code>mask = 16</code> (bit 4): <code>0 ↔ 16</code>, <code>1 ↔ 17</code>, …, <code>15 ↔ 31</code> exchange and add simultaneously, halving 32 inputs into 16 pair sums in one step.</li>
            <li>Stepping down through <code>mask = 8</code>, <code>4</code>, <code>2</code>, and <code>1</code> toggles bits 3, 2, 1, and 0, doubling how many inputs each lane has summed at every hop.</li>
            <li>After <code>log₂(32) = 5</code> exchanges—instead of a 32-iteration sequential loop—every lane holds the total <code>1 + 2 + … + 32 = 528</code>.</li>
          </ul>
          <pre class="story-code">: STEP-XOR ( x dist -- x' )  OVER SWAP SHFL-XOR + ;

: MAIN
  LOAD                                  \\ each lane 0..31 loads its number (1..32)
  16 STEP-XOR  8 STEP-XOR  4 STEP-XOR   \\ 5 butterfly exchanges = full 32-lane sum!
   2 STEP-XOR  1 STEP-XOR
  STORE ;</pre>

          <div class="plate" id="plate09">
            <div class="plate-head">
              <span>INTERACTIVE 09 · LIVE 32-LANE BUTTERFLY REDUCTION SCRUBBER</span>
              <span id="p9Badge" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>Watch 32 numbers sum in 5 hops:</strong> Click through the butterfly stages below
              (<code>LOAD → 16 → 8 → 4 → 2 → 1 → Done</code>). Curved arcs show register transfers crossing between lanes:
              <strong>vermilion</strong> flows left→right, <strong>cyan</strong> flows right→left. Each <code>XOR</code> step
              shows the incoming partner values before <code>+</code> adds them.
            </p>
            <div class="p1-buttons" id="p9Buttons"></div>
            <div id="p9Narrator" class="p3-narrator"></div>
            <div id="p9Viz" class="warp-viz-body" style="min-height:210px;"></div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Collective data-parallel algorithms — replace sequential loops and locks with log₂(N) register combinators.</span>
              <button class="btn primary" data-open-s3="butterfly-sum">Open in Stage 3 Warp Lab →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Collapsing 32 values into one sum throws away each lane's intermediate position. From here, we preserve every lane's running total without a shared counter, and sort 32 scrambled registers without a single branch or RAM write.
          </p>
        </section>

        <!-- CHAPTER 12 -->
        <section id="ch-12" class="chapter">
          <div class="chapter-num">CHAPTER 12 · COLLECTIVE ALGORITHMS WITHOUT RAM</div>
          <h2>Running Totals &amp; Sorting Without Memory (Prefix Scan &amp; Bitonic Sort)</h2>

          <h3>Puzzle 1: How Do You Run <code>array.filter()</code> on a GPU?</h3>
          <p>
            In JavaScript, filtering an array looks effortless: <code>items.filter(keep)</code> walks elements sequentially
            and calls <code>result.push(x)</code> whenever <code>keep(x)</code> returns true.
          </p>
          <p>
            Now spread that work across 32 GPU lanes running at the same instant. Suppose lanes <code>0, 2, 3, 5</code>
            keep their items while lanes <code>1, 4</code> drop theirs. Lane <code>5</code> must write its value into the
            compacted output array, yet there is no shared <code>.push()</code> counter—having 32 lanes contend on one
            length variable would serialize the warp. Lane <code>5</code> needs to know how many lanes in <code>0..5</code>
            passed (inclusive prefix scan — subtract <code>1</code> for a 0-based array slot).
          </p>
          <p>
            In parallel computing, that operation is a <strong>Prefix Scan</strong> (cumulative running totals). Feeding
            <code>[1, 0, 1, 1, 0, 1]</code> into an inclusive prefix scan produces <code>[1, 1, 2, 3, 3, 4]</code>, giving every
            passing lane its 1-based output rank (subtract <code>1</code> for a 0-based slot) at once without locks.
          </p>
          <p>
            Using Hillis and Steele's algorithm, a 32-lane scan takes five steps of <code>SHFL-UP ( val delta -- leftVal )</code>
            with deltas <code>1, 2, 4, 8, 16</code>. Notice why the guard <code>ROT LANE-ID &lt;= SELECT</code> is
            required: <code>SHFL-UP</code> reads from <code>lane - delta</code>, and for lower lanes where
            <code>lane &lt; delta</code> (such as lanes <code>0</code> and <code>1</code> when <code>delta = 2</code>),
            there is no left partner—hardware clamps those lanes to lane <code>0</code> instead of returning zero. Testing
            <code>delta &lt;= lane</code> lets <code>SELECT</code> keep the summed value when <code>lane &gt;= delta</code>
            and leave the original value untouched otherwise:
          </p>
          <pre class="story-code">: SCAN-STEP ( x delta -- x' )
  OVER OVER SHFL-UP      \\ pull running total from (lane - delta)
  ROT DUP ROT +          \\ add it to my own value
  ROT LANE-ID &lt;=         \\ am I at or to the right of delta?
  SELECT ;               \\ branchlessly pick summed vs. untouched!

\\ Run with delta = 1, 2, 4, 8, 16 -&gt; [1, 1, 1...] becomes [1, 2, 3, ..., 32]!</pre>
          <p>
            Here is that Hillis-Steele scan across the first 8 lanes starting from all <code>1</code>s:
          </p>
          <div class="trace-table">
            <div class="trace-row trace-head">
              <span>Step</span>
              <span>Active Lanes &amp; Guard</span>
              <span>8 Lanes (0..7)</span>
            </div>
            <div class="trace-row">
              <code>init</code>
              <span>Each lane loads <code>1</code> onto its register stack</span>
              <code>[1,1,1,1,1,1,1,1]</code>
            </div>
            <div class="trace-row">
              <code>delta=1</code>
              <span>Lanes <code>1..7</code> add <code>lane - 1</code>; lane <code>0</code> kept untouched by <code>SELECT</code></span>
              <code>[1,2,2,2,2,2,2,2]</code>
            </div>
            <div class="trace-row">
              <code>delta=2</code>
              <span>Lanes <code>2..7</code> add <code>lane - 2</code>; lanes <code>0..1</code> stay <code>[1, 2]</code></span>
              <code>[1,2,3,4,4,4,4,4]</code>
            </div>
            <div class="trace-row">
              <code>delta=4</code>
              <span>Lanes <code>4..7</code> add <code>lane - 4</code>; lanes <code>0..3</code> stay <code>[1, 2, 3, 4]</code></span>
              <code>[1,2,3,4,5,6,7,8]</code>
            </div>
          </div>
          <div style="margin-bottom: 24px;">
            <button class="btn" data-open-s3="prefix-scan">Step Through Prefix Scan in Stage 3 (Lab 02) →</button>
          </div>

          <h3>Puzzle 2: Sorting 32 Numbers When You Aren't Allowed to Branch</h3>
          <p>
            Conventional sorting algorithms—Quicksort, Mergesort, Timsort—make data-dependent branches: if element
            <code>A</code> is smaller than a pivot, take one path; otherwise take another. Inside a lockstep warp,
            data-dependent branching splits lanes across divergent paths and scatters memory writes.
          </p>
          <p>
            In 1968, Ken Batcher introduced <strong>Bitonic Sort</strong>, a sorting network whose pairwise comparisons
            follow a fixed schedule independent of input values. Every lane exchanges registers with a predetermined
            <code>SHFL-XOR</code> partner, computes <code>MIN</code> and <code>MAX</code>, and uses branchless
            <code>SELECT</code> to keep either the smaller or larger value according to its lane index.
          </p>
          <p>
            The intuition is <strong>ridge folding</strong>. Imagine a single 32-lane mountain ridge where lanes
            <code>0..15</code> climb upward and lanes <code>16..31</code> descend downward (a <em>bitonic sequence</em>).
            Fold that ridge across stride <code>16</code>—comparing <code>0</code> with <code>16</code>, <code>1</code>
            with <code>17</code>, up to <code>15</code> with <code>31</code>, placing every <code>MIN</code> in the left
            half and every <code>MAX</code> in the right half. That single fold moves every value in the smaller half to
            lanes <code>0..15</code> and every value in the larger half to lanes <code>16..31</code>, splitting around the
            median without computing a median or branching on data. Even better, both resulting 16-lane halves remain
            bitonic ridges, so folding again at strides <code>8</code>, <code>4</code>, <code>2</code>, and <code>1</code>
            merges them completely into <code>[0, 1, 2, …, 31]</code>. Building alternating ramps of size 2, 4, 8, and 16
            sets up that ridge across 15 total stages, entirely inside registers with zero RAM traffic.
          </p>

          <div class="plate" id="plate10">
            <div class="plate-head">
              <span>INTERACTIVE 10 · LIVE 15-STAGE REGISTER-ONLY BITONIC SORT</span>
              <span id="p10Badge" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>Watch 32 registers sort in place:</strong> Click through the 5 bitonic merge milestones below
              (<code>Scrambled → 2s → 4s → 8s → 16s → Sorted 0..31</code>). Observe how the bars build alternating
              ascending and descending ridges before folding into ascending order. Curved arcs illustrate each phase's opening fold stride.
            </p>
            <div class="p1-buttons" id="p10Buttons"></div>
            <div id="p10Narrator" class="p3-narrator"></div>
            <div id="p10Viz" class="warp-viz-body" style="min-height:210px;"></div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Data-oblivious sorting networks — deterministic register choreography with zero branches.</span>
              <button class="btn primary" data-open-s3="bitonic-pass">Step All 15 Stages in Stage 3 (Lab 03) →</button>
            </div>
          </div>

          <p class="chapter-bridge">
            We have summed 32 lanes in 5 hops, scanned running totals without locks, and sorted 32 registers without touching memory. One final collective splits a signal into frequencies—and brings us to how current WebGPU silicon and browsers expose these crossbars.
          </p>
        </section>

        <!-- CHAPTER 13 -->
        <section id="ch-13" class="chapter">
          <div class="chapter-num">CHAPTER 13 · SIGNALS &amp; SILICON REALITY</div>
          <h2>Splitting Signals in 6 Lines — And Why Hardware Crossbars Win</h2>

          <h3>The 18-Word Haar Wavelet (How Compression Sees the World)</h3>
          <p>
            Look across any row of 32 brightness samples from an image or an audio waveform: most adjacent samples match
            closely except across an edge or a transient. In 1909, Alfréd Haar described a compact way to separate smooth
            structure from sharp detail: replace every adjacent pair <code>(a, b)</code> with its low-frequency
            <strong>average</strong> <code>(a + b) / 2</code> and its high-frequency <strong>difference</strong>
            <code>(b - a) / 2</code>.
          </p>
          <p>
            Wherever a signal stays flat, the difference drops to <code>0</code>, making wavelets foundational to codecs
            such as JPEG2000. On our 32-lane warp, every adjacent pair (<code>0↔1</code>, <code>2↔3</code>, …) sits
            across <code>1 SHFL-XOR</code>. Even lanes keep the smooth average and odd lanes keep the edge detail, and
            the entire transform fits into 18 words of Forth (6 lines):
          </p>
          <pre class="story-code">: HAAR ( x -- coeff )
  DUP 1 SHFL-XOR         \\ exchange with my immediate neighbor (lane XOR 1)
  OVER OVER + 0.5 *      \\ smooth average: (a + b) * 0.5
  -ROT - 0.5 *           \\ sharp edge detail: (b - a) * 0.5
  LANE-ID 1 BIT-AND 0 &gt;  \\ am I an odd lane?
  SELECT ;               \\ even lanes keep avg, odd lanes keep detail!</pre>
          <p>
            Notice the quiet symmetry of <code>-ROT - 0.5 *</code>. Because <code>1 SHFL-XOR</code> swaps neighbors, an
            even lane starts with <code>(a, b)</code> on its stack while its odd partner starts with <code>(b, a)</code>.
            After both lanes compute the identical average <code>(a + b) * 0.5</code>, <code>-ROT</code> slides that
            average below the original pair so <code>- 0.5 *</code> runs the exact same subtraction on all 32 threads:
            even lanes compute <code>(a - b) * 0.5</code> and discard it, while odd lanes compute
            <code>(b - a) * 0.5</code> and keep it via <code>SELECT</code>. No sign flip or odd-lane branch is needed.
          </p>
          <div style="margin-bottom: 24px;">
            <button class="btn" data-open-s3="haar-wavelet">Inspect Haar Wavelet in Stage 3 (Lab 04) →</button>
          </div>

          <h3>Silicon Reality: Native <code>subgroups</code> vs. Portable Shared Memory</h3>
          <p>
            Hardware warp shuffles (<code>enable subgroups;</code> in WGSL) have shipped by default in
            <strong>Chrome &amp; Edge (134+)</strong> and recent <strong>Safari</strong>, while still unavailable in
            stable <strong>Firefox</strong>. Rather than locking out half of browsers or abandoning direct
            register crossbars, Stage 3 compiles every Warp-Forth program into both WGSL backends simultaneously. Look at
            what Kerkis emits for a single <code>16 SHFL-XOR</code> word on each path:
          </p>

          <div class="compare-grid">
            <div class="compare-box compare-good">
              <div class="p1-label">Native Subgroups (Chrome / Edge / Safari · 1 Instruction)</div>
              <pre class="story-code">let t2: f32 = subgroupShuffleXor(t0, 16u); // mask simplified to 16u</pre>
            </div>
            <div class="compare-box">
              <div class="p1-label">Portable Fallback (All WebGPU Browsers)</div>
              <pre class="story-code">wg_scratch[lane] = t0;
workgroupBarrier();
let t2: f32 = wg_scratch[lane ^ 16u]; // mask simplified to 16u
workgroupBarrier();</pre>
            </div>
          </div>

          <p>
            The portable <code>var&lt;workgroup&gt;</code> fallback must pay <strong>two</strong> full
            <code>workgroupBarrier()</code> stalls per shuffle. The first barrier guarantees every lane finishes writing
            its current value to <code>wg_scratch</code> before any lane reads a partner's slot; the second guarantees
            every lane finishes reading before the next shuffle overwrites <code>wg_scratch</code>. Across the 15 stages
            of Bitonic Sort, that shared scratchpad incurs <strong>30 full-workgroup stalls</strong>, whereas native
            <code>subgroups</code> route values directly between registers in <strong>15 crossbar instructions</strong>
            with zero shared-memory traffic. Open <strong>Stage 3</strong> in a subgroup-enabled browser and run
            <strong>Run 65k GPU Bench</strong> to dispatch both shaders across 65,536 threads, verify parity against the
            32-lane CPU simulator (<code>✓</code>), and compare their microsecond timings side by side.
          </p>
        </section>

        <!-- EPILOGUE -->
        <section id="epilogue" class="chapter epilogue">
          <div class="chapter-num">EPILOGUE · THE LOOM COMPLETED</div>
          <h2>What Removing Every Escape Hatch Made Visible</h2>
          <p>
            Step back and inspect all three layers of <strong>Kerkis (<em>κερκίς</em>)</strong> together:
          </p>
          <ul class="story-list">
            <li><strong>The Warp:</strong> the 262,144 parallel pixel threads of Stage 1 and the 32 lockstep silicon lanes of Stage 3, held taut and advancing together without diverging.</li>
            <li><strong>The Weft:</strong> the horizontal register exchanges of Stage 3 and the frame-by-frame ping-pong passes of Stages 1 and 2, carrying state across neighboring threads and across time.</li>
            <li><strong>The Shuttle (<em>kerkis</em>):</strong> the Forth data stack moving left to right across space-delimited words and through <code>LINT-64</code>'s 64 KB linear RAM, composing computation without hidden heaps.</li>
          </ul>
          <p>
            Stripping away <code>let</code> bindings, garbage collection, branching <code>if</code> statements, and shared
            mutable heaps leaves no syntactic scaffolding to hide behind. What remains is the actual geometry of memory,
            time, and silicon: cells aligned in a byte buffer, registers wired across a warp, and state transitions woven
            one pass at a time.
          </p>
          <p>
            The monograph ends here, and all three live instruments remain open below. Edit a shader token, step
            <code>LINT-64</code> across 64 KB of RAM, scrub a 32-lane butterfly network, and inspect what the hardware
            actually runs.
          </p>

          <div class="story-hero-actions" style="margin-top: 22px;">
            <button id="epilogueOpenWb" class="btn primary">Stage 1 · Pixels Workbench →</button>
            <button class="btn primary" data-open-s2="staged-heat">Stage 2 · 64 KB RAM VM →</button>
            <button class="btn primary" data-open-s3="bitonic-pass">Stage 3 · Warp Labs →</button>
            <a href="#ch-00" class="btn">Read From Ch. 00 ↑</a>
            <a
              href="https://github.com/Dmytro-Kopylov-personal/kerkis"
              target="_blank"
              rel="noopener noreferrer"
              class="btn"
              >Source on GitHub ↗</a
            >
          </div>
        </section>
      </article>
    `;

    // Wire IntersectionObserver so off-screen story canvases cost 0 CPU
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const h = plates.find((p) => p.canvas === entry.target);
          if (h) h.visible = entry.isIntersecting;
        }
      },
      { threshold: 0.05 },
    );

    // Quick Workbench buttons
    container.querySelector("#heroOpenWb")!.addEventListener("click", () => onOpenWorkbench("rpn-basics"));
    container.querySelector("#epilogueOpenWb")!.addEventListener("click", () => onOpenWorkbench("stack-juggling"));
    container.querySelectorAll<HTMLElement>("[data-open-wb]").forEach((btn) => {
      btn.addEventListener("click", () => onOpenWorkbench(btn.dataset.openWb!));
    });
    container.querySelectorAll<HTMLElement>("[data-open-s2]").forEach((btn) => {
      btn.addEventListener("click", () => onOpenStage?.("stage2", btn.dataset.openS2));
    });
    container.querySelectorAll<HTMLElement>("[data-open-s3]").forEach((btn) => {
      btn.addEventListener("click", () => onOpenStage?.("stage3", btn.dataset.openS3));
    });

    // --- Interactive 01: Hands-on Stack Builder ---
    const p1Tokens: string[] = [];
    const p1Code = container.querySelector("#p1Code")!;
    const p1Hint = container.querySelector("#p1Hint") as HTMLElement;
    const p1Stack = container.querySelector("#p1Stack")!;
    const p1Swatch = container.querySelector("#p1Swatch") as HTMLElement;
    let demoTimer: number | null = null;

    const p1EmptyText = "(empty — click buttons above or press Play Demo)";
    clearP1DemoTimer = () => {
      if (demoTimer !== null) {
        window.clearInterval(demoTimer);
        demoTimer = null;
      }
    };

    const renderP1 = () => {
      p1Code.textContent = p1Tokens.length ? p1Tokens.join(" ") : p1EmptyText;
      if (p1Tokens.length === 0) {
        p1Stack.innerHTML = `<div class="stack-empty">(empty stack)</div>`;
        p1Swatch.style.background = "#14171c";
        p1Swatch.textContent = "Waiting for PX!";
        p1Hint.style.color = "var(--ink-dim)";
        p1Hint.textContent = "Step 1: Push 3 numbers (Red, Green, Blue) onto the stack.";
        return;
      }
      const res = evaluatePixelProbe(
        p1Tokens.join(" "),
        {
          ix: 0,
          iy: 0,
          width: 1,
          height: 1,
          time: 0,
          dt: 1 / 60,
          frame: 0,
          mouseX: 0.5,
          mouseY: 0.5,
          mouseDown: false,
        },
        true,
      );
      if (!res.ok) {
        p1Hint.textContent = `Stack error: ${res.error} — push enough values first, or hit Reset Stack.`;
        p1Hint.style.color = "var(--err)";
        p1Tokens.pop();
        p1Code.textContent = p1Tokens.length ? p1Tokens.join(" ") : p1EmptyText;
        return;
      }
      p1Hint.style.color = "var(--ink-dim)";
      const stack = res.steps.length > 0 ? res.steps[res.steps.length - 1].stackAfter : [];
      if (stack.length === 0) {
        p1Stack.innerHTML = `<div class="stack-empty">(empty stack)</div>`;
      } else {
        p1Stack.innerHTML = [...stack]
          .reverse()
          .map((val, revIdx) => {
            const isTop = revIdx === 0;
            const body = formatConcreteCard(val);
            return `<div class="stack-card ${isTop ? "top" : ""}">
              <div class="stack-card-row">
                <span class="stack-slot-tag">${isTop ? "TOP" : `-${revIdx}`}</span>
                <span class="stack-type">${val.type}</span>
              </div>
              ${body}
            </div>`;
          })
          .join("");
      }
      if (res.outputPixel) {
        const [r, g, b] = res.outputPixel;
        p1Swatch.style.background = `rgb(${Math.round(clamp01(r) * 255)}, ${Math.round(clamp01(g) * 255)}, ${Math.round(clamp01(b) * 255)})`;
        p1Swatch.textContent = `PX! wrote (${fmt(r)}, ${fmt(g)}, ${fmt(b)})`;
        if (stack.length === 0) {
          p1Hint.textContent = "Done! PX! popped the color card, painted the pixel, and left a clean empty stack.";
        } else {
          p1Hint.textContent = `PX! wrote (${fmt(r)}, ${fmt(g)}, ${fmt(b)}) — stack holds ${stack.length} leftover item${stack.length === 1 ? "" : "s"}. Press Reset Stack to start fresh.`;
        }
      } else if (stack.length === 3 && stack.every((v) => v.type === "f32")) {
        p1Hint.textContent = "Step 2: Three numbers are ready on the stack — click RGB to pack them into one color!";
      } else if (stack.length === 1 && stack[0].type === "vec4f") {
        p1Hint.textContent = "Step 3: Color packed as vec4f — click PX! to store it into the pixel!";
      } else {
        p1Hint.textContent = `Stack depth: ${stack.length}. Try pushing 3 numbers → RGB → PX!`;
      }
    };

    container.querySelectorAll<HTMLElement>("[data-push]").forEach((btn) => {
      btn.addEventListener("click", () => {
        clearP1DemoTimer();
        p1Tokens.push(btn.dataset.push!);
        renderP1();
      });
    });
    container.querySelector("#p1Reset")!.addEventListener("click", () => {
      clearP1DemoTimer();
      p1Tokens.length = 0;
      renderP1();
    });
    container.querySelector("#p1Demo")!.addEventListener("click", () => {
      clearP1DemoTimer();
      p1Tokens.length = 0;
      renderP1();
      const seq = ["0.94", "0.30", "0.16", "RGB", "PX!"];
      let idx = 0;
      demoTimer = window.setInterval(() => {
        if (idx >= seq.length) {
          clearP1DemoTimer();
          return;
        }
        p1Tokens.push(seq[idx++]);
        renderP1();
      }, 650);
    });
    renderP1();

    // --- Interactive 02: Clickable Pixel Probe ---
    const p2Canvas = container.querySelector("#p2Canvas") as HTMLCanvasElement;
    const p2Wrap = container.querySelector("#p2Wrap") as HTMLElement;
    const p2Crosshair = container.querySelector("#p2Crosshair") as HTMLElement;
    const p2Readout = container.querySelector("#p2Readout")!;
    const p2Breakdown = container.querySelector("#p2Breakdown")!;
    let p2u = 0.65;
    let p2v = 0.35;

    const updateP2Breakdown = (time: number) => {
      const ix = Math.min(95, Math.max(0, Math.floor(p2u * 96)));
      const iy = Math.min(95, Math.max(0, Math.floor(p2v * 96)));
      const res = evaluatePixelProbe(
        lesson2.code,
        {
          ix,
          iy,
          width: 96,
          height: 96,
          time,
          dt: 1 / 60,
          frame: 0,
          mouseX: 0.5,
          mouseY: 0.5,
          mouseDown: false,
        },
        true,
      );
      const px = res.outputPixel ?? [0, 0, 0, 1];
      const r = Math.round(clamp01(px[0]) * 255);
      const g = Math.round(clamp01(px[1]) * 255);
      const b = Math.round(clamp01(px[2]) * 255);
      p2Readout.textContent = `uv(${p2u.toFixed(2)}, ${p2v.toFixed(2)}) · T=${time.toFixed(1)}s`;
      p2Breakdown.innerHTML = `
        <div class="p2-step"><code>X</code> pushes <strong>${fmt(px[0])}</strong> (Red channel)</div>
        <div class="p2-step"><code>Y</code> pushes <strong>${fmt(px[1])}</strong> (Green channel)</div>
        <div class="p2-step"><code>T 1.5 * SIN 0.5 * 0.5 +</code> pushes <strong>${fmt(px[2])}</strong> (Blue channel)</div>
        <div class="p2-step"><code>RGB PX!</code> paints <span class="color-swatch" style="display:inline-block;vertical-align:middle;background:rgb(${r},${g},${b})"></span> <strong>rgb(${r}, ${g}, ${b})</strong></div>
      `;
    };

    const p2Handle = registerPlate(p2Canvas, lesson2.code, 96, () => {
      if (p2Handle.frame % 6 === 0) updateP2Breakdown(p2Handle.time);
    });
    updateP2Breakdown(0);

    const setP2Probe = (e: PointerEvent) => {
      const rect = p2Wrap.getBoundingClientRect();
      p2u = clamp01((e.clientX - rect.left) / rect.width);
      p2v = clamp01((e.clientY - rect.top) / rect.height);
      p2Crosshair.style.left = `${(p2u * 100).toFixed(1)}%`;
      p2Crosshair.style.top = `${(p2v * 100).toFixed(1)}%`;
      updateP2Breakdown(p2Handle.time);
    };
    p2Wrap.addEventListener("pointerdown", (e) => setP2Probe(e));

    // --- Interactive 03: Zero-Cost Symbolic Stack <-> WGSL Scrubber ---
    const p3Source = `X 0.5 - DUP * Y 0.5 - DUP * + SQRT DUP DUP RGB PX!`;
    const p3Comp = compileForthKernel(p3Source);
    const p3Probe = evaluatePixelProbe(
      p3Source,
      {
        ix: 7,
        iy: 2,
        width: 10,
        height: 10,
        time: 0,
        dt: 1 / 60,
        frame: 0,
        mouseX: 0.5,
        mouseY: 0.5,
        mouseDown: false,
      },
      true,
    );
    const p3TokensEl = container.querySelector("#p3Tokens")!;
    const p3Prev = container.querySelector("#p3Prev") as HTMLButtonElement;
    const p3Next = container.querySelector("#p3Next") as HTMLButtonElement;
    const p3StackEl = container.querySelector("#p3Stack")!;
    const p3WgslEl = container.querySelector("#p3Wgsl")!;
    const p3Badge = container.querySelector("#p3StepBadge")!;
    const p3Narrator = container.querySelector("#p3Narrator") as HTMLElement;
    const p3ZeroBanner = container.querySelector("#p3ZeroBanner") as HTMLElement;
    let p3Step = 3; // Land directly on DUP

    const p3Descriptions = [
      "Push horizontal coordinate X (0.75). The compiler binds t0 = uv.x.",
      "Push 0.5 as the horizontal center reference (t1 = 0.5).",
      "Pop t1 (0.5) and t0 (0.75), then subtract (0.75 - 0.5 = 0.25) to emit t2 = dx.",
      "DUP pushes the name t2 onto the compile-time stack a second time. Zero WGSL lines are emitted.",
      "Pop both references to t2 and emit let t3: f32 = (t2 * t2), yielding 0.0625.",
      "Push vertical coordinate Y (0.25) as t4 = uv.y.",
      "Push 0.5 as the vertical center reference (t5 = 0.5).",
      "Pop t5 and t4, then subtract (0.25 - 0.5 = -0.25) to emit t6 = dy.",
      "DUP copies the SSA name t6 inside the compiler array so the next multiply can square it without extra shader instructions.",
      "Multiply t6 by itself (-0.25 * -0.25 = 0.0625) to emit t7 = dy^2.",
      "Pop t7 and t3 and add dx^2 + dy^2 (0.0625 + 0.0625 = 0.125) into t8.",
      "Emit sqrt(t8) to obtain the radial distance from center: sqrt(0.125) ≈ 0.3536 in t9.",
      "Duplicate t9 once so the same distance register feeds a second color channel, with zero emitted lines.",
      "Duplicate t9 once more for the third channel. Three stack entries now refer to the same t9 register.",
      "RGB pops all three references to t9 and packs them into vec4f(t9, t9, t9, 1.0) as t10.",
      "PX! pops t10 and writes it to the output pixel via textureStore, leaving the stack empty.",
    ];

    const p3WgslLines = (p3Comp.wgsl ?? "").split("\n");
    const p3MainStart = p3WgslLines.findIndex((l) => l.includes("let uv =")) + 1;

    p3TokensEl.innerHTML = p3Comp.trace
      .map(
        (s, idx) =>
          `<button class="tok-pill op-${s.opKind}" data-p3="${idx}">${esc(s.token.raw)}</button>`,
      )
      .join("");

    const renderP3 = () => {
      const clamped = Math.min(Math.max(0, p3Step), p3Comp.trace.length - 1);
      p3Step = clamped;
      const step = p3Comp.trace[clamped];
      const probeStep = p3Probe.steps[clamped];
      p3Badge.textContent = `Step ${clamped + 1}/${p3Comp.trace.length} · ${step.token.raw} ${step.stackEffect}`;
      p3Narrator.innerHTML = `<strong>Step ${clamped + 1} (<code>${esc(step.token.raw)}</code>):</strong> ${esc(p3Descriptions[clamped] ?? "")}`;

      p3Prev.disabled = clamped === 0;
      p3Next.disabled = clamped === p3Comp.trace.length - 1;
      p3TokensEl.querySelectorAll(".tok-pill").forEach((el, idx) => {
        const isCurrent = idx === clamped;
        el.classList.toggle("active", isCurrent);
        if (isCurrent) el.setAttribute("aria-current", "step");
        else el.removeAttribute("aria-current");
      });

      if (step.opKind === "stack" && step.emittedLines.length === 0) {
        p3ZeroBanner.style.display = "block";
        p3ZeroBanner.textContent = `${step.token.raw} emitted 0 GPU instructions — it only updated the compiler's stack array.`;
      } else {
        p3ZeroBanner.style.display = "none";
      }

      if (step.stackAfter.length === 0) {
        p3StackEl.innerHTML = `<div class="stack-empty">(empty stack)</div>`;
      } else {
        p3StackEl.innerHTML = [...step.stackAfter]
          .reverse()
          .map((sym, revIdx) => {
            const origIdx = step.stackAfter.length - 1 - revIdx;
            const conc = probeStep?.stackAfter[origIdx];
            return `<div class="stack-card ${revIdx === 0 ? "top" : ""}">
              <div class="stack-card-row">
                <span class="stack-slot-tag">${revIdx === 0 ? "TOP" : `-${revIdx}`}</span>
                <span class="stack-ssa">${esc(sym.id)}</span>
                <span class="stack-type">${sym.type}</span>
              </div>
              ${conc ? formatConcreteCard(conc, fmtCompact) : ""}
            </div>`;
          })
          .join("");
      }

      const hl = new Set(step.emittedLines);
      p3WgslEl.innerHTML = p3WgslLines
        .slice(p3MainStart)
        .map((line, i) => {
          const lineNo = p3MainStart + i + 1;
          return `<div class="wgsl-line ${hl.has(lineNo) ? "highlighted" : ""}"><span class="wgsl-lineno">${lineNo}</span><span class="wgsl-code">${esc(line)}</span></div>`;
        })
        .join("");
    };

    p3TokensEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-p3]");
      if (btn?.dataset.p3) {
        p3Step = Number(btn.dataset.p3);
        renderP3();
      }
    });
    p3TokensEl.addEventListener("keydown", (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === "ArrowLeft") {
        ke.preventDefault();
        p3Step = Math.max(0, p3Step - 1);
        renderP3();
        (p3TokensEl.querySelectorAll(".tok-pill")[p3Step] as HTMLElement | undefined)?.focus();
      } else if (ke.key === "ArrowRight") {
        ke.preventDefault();
        p3Step = Math.min(p3Comp.trace.length - 1, p3Step + 1);
        renderP3();
        (p3TokensEl.querySelectorAll(".tok-pill")[p3Step] as HTMLElement | undefined)?.focus();
      }
    });
    p3Prev.addEventListener("click", () => {
      p3Step--;
      renderP3();
    });
    p3Next.addEventListener("click", () => {
      p3Step++;
      renderP3();
    });
    renderP3();

    // --- Interactive 04, 05, 06: Editable Live Plates ---
    const wireLiveEditor = (
      canvasSel: string,
      editorSel: string,
      statusSel: string | null,
      openBtnSel: string,
      lessonId: string,
      initialCode: string,
      res: number,
    ) => {
      const cv = container.querySelector(canvasSel) as HTMLCanvasElement;
      const ed = container.querySelector(editorSel) as HTMLTextAreaElement;
      const st = statusSel ? container.querySelector(statusSel) : null;
      ed.value = initialCode;
      const handle = registerPlate(cv, initialCode, res);

      ed.addEventListener("input", () => {
        const c = compileForthKernel(ed.value);
        if (c.ok) {
          handle.engine.setSource(ed.value);
          if (st) {
            st.textContent = "Live";
            (st as HTMLElement).style.color = "var(--ok)";
          }
        } else if (st) {
          st.textContent = c.error?.message ?? "Error";
          (st as HTMLElement).style.color = "var(--err)";
        }
      });

      container.querySelector(openBtnSel)!.addEventListener("click", () => {
        onOpenWorkbench(lessonId, ed.value);
      });

      return handle;
    };

    const p4Handle = wireLiveEditor("#p4Canvas", "#p4Editor", "#p4Status", "#p4OpenWb", "factoring-words", lesson4.code, 96);
    const p5Handle = wireLiveEditor("#p5Canvas", "#p5Editor", "#p5Status", "#p5OpenWb", "branchless-geometry", lesson5.code, 96);
    const p6Handle = wireLiveEditor("#p6Canvas", "#p6Editor", "#p6Status", "#p6OpenWb", "game-of-life", lesson7.code, 84);

    // Preset chips for Plates 04, 05, 06
    const p4Editor = container.querySelector("#p4Editor") as HTMLTextAreaElement;
    const p4Status = container.querySelector("#p4Status") as HTMLElement;
    const p4Presets: Record<string, string> = {
      default: lesson4.code,
      moire: lesson4.code.replace("12.0", "28.0"),
      calm: lesson4.code.replace("12.0", "5.0").replace("-2.2", "-0.9"),
    };
    container.querySelectorAll<HTMLElement>("[data-p4-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = p4Presets[btn.dataset.p4Preset!];
        if (!next) return;
        p4Editor.value = next;
        p4Handle.engine.setSource(next);
        p4Status.textContent = "Live";
        p4Status.style.color = "var(--ok)";
      });
    });

    const p5Editor = container.querySelector("#p5Editor") as HTMLTextAreaElement;
    const p5Status = container.querySelector("#p5Status") as HTMLElement;
    const p5Presets: Record<string, string> = {
      default: lesson5.code,
      fine: lesson5.code.replace("8.0", "16.0"),
      thick: lesson5.code.replace("0.012 0.024", "0.035 0.095"),
    };
    container.querySelectorAll<HTMLElement>("[data-p5-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = p5Presets[btn.dataset.p5Preset!];
        if (!next) return;
        p5Editor.value = next;
        p5Handle.engine.setSource(next);
        p5Status.textContent = "Live";
        p5Status.style.color = "var(--ok)";
      });
    });

    const lesson6 = STAGE1_LESSONS.find((l) => l.id === "ping-pong-trails")!;
    const p6Editor = container.querySelector("#p6Editor") as HTMLTextAreaElement;
    const p6Status = container.querySelector("#p6Status") as HTMLElement;
    const p6Reset = container.querySelector("#p6Reset") as HTMLButtonElement;
    const p6Presets: Record<string, string> = {
      gol: lesson7.code,
      trails: lesson6.code,
    };
    container.querySelectorAll<HTMLElement>("[data-p6-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.p6Preset!;
        const next = p6Presets[key];
        if (!next) return;
        p6Editor.value = next;
        p6Handle.engine.setSource(next);
        p6Handle.engine.clear();
        p6Handle.frame = 0;
        p6Handle.time = 0;
        p6Status.textContent = "Live";
        p6Status.style.color = "var(--ok)";
        p6Reset.textContent = key === "trails" ? "Clear" : "Re-seed";
      });
    });

    const p6Wrap = container.querySelector("#p6Wrap") as HTMLElement;
    const setP6Mouse = (e: PointerEvent) => {
      const rect = p6Wrap.getBoundingClientRect();
      p6Handle.mouseX = clamp01((e.clientX - rect.left) / rect.width);
      p6Handle.mouseY = clamp01((e.clientY - rect.top) / rect.height);
    };
    p6Wrap.addEventListener("pointerdown", (e) => {
      p6Handle.mouseDown = true;
      p6Wrap.setPointerCapture(e.pointerId);
      setP6Mouse(e);
    });
    p6Wrap.addEventListener("pointermove", (e) => setP6Mouse(e));
    p6Wrap.addEventListener("pointerup", () => (p6Handle.mouseDown = false));
    p6Wrap.addEventListener("pointercancel", () => (p6Handle.mouseDown = false));
    p6Reset.addEventListener("click", () => {
      p6Handle.engine.clear();
      p6Handle.frame = 0;
      p6Handle.time = 0;
    });

    // --- Interactive 07: Live 64 KB RAM & Time-Travel Explorer (Stage 2) ---
    const p7Vm = new ForthItcVm();
    const p7BootSnapId = p7Vm.getSnapshots()[0].id;
    const p7Meta = container.querySelector("#p7Meta")!;
    const p7Log = container.querySelector("#p7Log")!;
    const p7Decode = container.querySelector("#p7Decode")!;
    const p7History: string[] = ["LINT-64 booted · 64 KB ArrayBuffer ready (prelude.fs loaded)."];

    const renderP7 = () => {
      const used = p7Vm.HERE - DICT_START;
      const latest = p7Vm.inspectDictionary()[0];
      const h = (n: number) => `0x${(n >>> 0).toString(16).toUpperCase().padStart(4, "0")}`;
      p7Meta.textContent = `LINT-64 · HERE=${h(p7Vm.HERE)} · SP=${h(p7Vm.SP)} · RP=${h(p7Vm.RP)} · ${used} B / 64 KB`;
      p7Log.textContent = p7History.slice(-6).join("\n");
      if (latest) {
        const decodedCells = latest.paramCells
          .map((c, idx) => {
            const addr = `0x${(latest.paramStart + idx * 4).toString(16).toUpperCase().padStart(4, "0")}`;
            const label =
              latest.kind === "DOCOL" && c >= DICT_START && c < p7Vm.HERE
                ? p7Vm.xtToName(c)
                : String(c);
            return `  ${addr}: ${label}`;
          })
          .join("\n");
        p7Decode.textContent = `Word: ${latest.name} (${latest.kind})\nHeader: 0x${latest.headerAddr.toString(16).toUpperCase().padStart(4, "0")} → Link: 0x${latest.linkAddr.toString(16).toUpperCase().padStart(4, "0")}\nBody cells:\n${decodedCells || "  (primitive)"}`;
      }
    };

    container.querySelectorAll<HTMLElement>("[data-p7]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = btn.dataset.p7!;
        const r = p7Vm.eval(cmd, true);
        p7History.push(`> ${cmd}  =>  ${r.ok ? (r.output.trim() || "ok") : `ERR: ${r.error}`}`);
        renderP7();
      });
    });
    container.querySelector("#p7Rewind")!.addEventListener("click", () => {
      p7Vm.restoreSnapshot(p7BootSnapId);
      p7History.push("Rewound 64 KB RAM to boot snapshot via u8.set(snap.ram) — user definitions cleared.");
      renderP7();
    });
    renderP7();

    // --- Interactive 08: Live CREATE ... DOES> Workshop (Stage 2) ---
    const p8Editor = container.querySelector("#p8Editor") as HTMLTextAreaElement;
    const p8Out = container.querySelector("#p8Out")!;
    const p8Status = container.querySelector("#p8Status") as HTMLElement;
    p8Editor.value = `\\ Invent a brand-new keyword ADDER inside Forth!
: ADDER  CREATE , DOES> @ + ;

10 ADDER +10
100 ADDER +100

5 +10 .
5 +100 .`;

    const runP8 = () => {
      const vm = new ForthItcVm();
      const res = vm.eval(p8Editor.value, false);
      if (!res.ok) {
        p8Status.textContent = "Error";
        p8Status.style.color = "var(--err)";
        p8Out.textContent = `Error: ${res.error}`;
        return;
      }
      p8Status.textContent = `OK · ${res.stepsExecuted} steps`;
      p8Status.style.color = "var(--ok)";
      const allDodoes = vm.inspectDictionary().filter((e) => e.kind === "DODOES");
      const dodoesWords = allDodoes
        .slice(0, 4)
        .map(
          (e) =>
            `${e.name}: codeword=0x${e.codeword.toString(16).toUpperCase().padStart(4, "0")} (DODOES), data=[${e.paramCells[0] ?? 0}]`,
        );
      if (allDodoes.length > 4) {
        dodoesWords.push(`(+${allDodoes.length - 4} more)`);
      }
      p8Out.textContent = `Printed: ${res.output.trim() || "(nothing printed)"}\n\nDODOES words in 64 KB RAM:\n${dodoesWords.join("\n") || "(none defined)"}`;
    };
    p8Editor.addEventListener("input", () => {
      p8Status.textContent = "Edited — click Run (or ⌘/Ctrl+Enter)";
      p8Status.style.color = "var(--ink-dim)";
    });
    p8Editor.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        runP8();
      }
    });
    container.querySelector("#p8Run")!.addEventListener("click", runP8);
    runP8();

    // --- Interactive 09: Live 32-Lane Butterfly Sum Scrubber (Stage 3) ---
    const lab1 = STAGE3_LABS[0];
    const p9Sim = simulateWarp32(lab1.code, lab1.inputs);
    const p9Buttons = container.querySelector("#p9Buttons")!;
    const p9Badge = container.querySelector("#p9Badge")!;
    const p9Narrator = container.querySelector("#p9Narrator")!;
    const p9Viz = container.querySelector("#p9Viz")!;

    // Pick the 6 landmark steps: LOAD + each of the 5 SHFL-XOR add stages (+ after each SHFL-XOR)
    const p9Landmarks: { label: string; stepIdx: number; text: string }[] = [];
    const loadIdx = p9Sim.steps.findIndex((s) => s.word === "LOAD");
    if (loadIdx >= 0) {
      p9Landmarks.push({
        label: "0 · LOAD (1..32)",
        stepIdx: loadIdx,
        text: "Initial state: 32 GPU threads push input values onto private register stacks (Lane 0 = 1, Lane 1 = 2, …, Lane 31 = 32).",
      });
    }
    const masks = [16, 8, 4, 2, 1];
    let maskIdx = 0;
    p9Sim.steps.forEach((s, idx) => {
      if (s.word === "SHFL-XOR" && maskIdx < masks.length) {
        const m = masks[maskIdx++];
        // Also find the `+` right after SHFL-XOR so user sees the summed result + arcs!
        p9Landmarks.push({
          label: `${maskIdx} · XOR ${m}`,
          stepIdx: idx,
          text:
            m === 16
              ? `Step 1 (mask 16): Bit 4 flips across all 32 lanes (0 ↔ 16, 1 ↔ 17, …), pairing left and right halves directly in registers.`
              : m === 1
                ? `Step 5 (mask 1): Bit 0 flips between adjacent lanes (0 ↔ 1, 2 ↔ 3, …), combining the 16-lane subtotals so every lane reaches 528.`
                : `Step ${maskIdx} (mask ${m}): Bit ${Math.round(Math.log2(m))} flips between mirror partners (lane XOR ${m}), doubling the reduction span in registers.`,
        });
      }
    });
    const finalPlusIdx = p9Sim.steps.map((s) => s.word).lastIndexOf("+");
    if (finalPlusIdx >= 0) {
      p9Landmarks.push({
        label: "Done · All = 528",
        stepIdx: finalPlusIdx,
        text: "Complete in 5 steps (log₂ 32 = 5). Every lane holds 528 on top of its stack with zero loops and zero memory traffic.",
      });
    }

    let p9Active = 1; // Start directly on Step 1 (XOR 16) so the butterfly arcs pop immediately!
    p9Buttons.innerHTML = p9Landmarks
      .map((lm, i) => `<button class="btn preset-chip" data-p9="${i}">${esc(lm.label)}</button>`)
      .join("");

    const renderP9 = () => {
      const lm = p9Landmarks[p9Active] ?? p9Landmarks[0];
      if (!lm) return;
      const step = p9Sim.steps[lm.stepIdx];
      // If standing on SHFL-XOR, display the next `+` values if available OR show the swapped incoming values!
      const displayVals = step.lanesTopAfter;
      const maxAbs = Math.max(1, ...displayVals.map((v) => Math.abs(v)));
      const detailTag =
        step.word === "SHFL-XOR"
          ? `${step.arcs.length} register transfers (incoming partner values)`
          : step.word === "+"
            ? "all 32 lanes hold the grand total"
            : "32 initial inputs";
      p9Badge.textContent = `${lm.label} · ${detailTag}`;
      p9Narrator.innerHTML = `<strong>${esc(lm.label)}:</strong> ${esc(lm.text)}`;
      p9Buttons.querySelectorAll(".btn").forEach((el, i) => {
        el.classList.toggle("primary", i === p9Active);
      });

      const svgW = 720;
      const svgH = 74;
      const laneX = (l: number) => ((l + 0.5) / 32) * svgW;
      const arcPaths = step.arcs
        .map((a) => {
          const x1 = laneX(a.fromLane);
          const x2 = laneX(a.toLane);
          const midX = (x1 + x2) / 2;
          const lift = Math.min(svgH - 6, 14 + Math.abs(a.toLane - a.fromLane) * 3.5);
          const color = a.fromLane < a.toLane ? "#f04b24" : "#4cc9c0";
          return `<path d="M ${x1.toFixed(1)} ${svgH - 4} Q ${midX.toFixed(1)} ${(svgH - lift).toFixed(1)} ${x2.toFixed(1)} ${svgH - 4}" fill="none" stroke="${color}" stroke-width="1.4" stroke-opacity="0.72" />`;
        })
        .join("");

      const bars = displayVals
        .map((v, l) => {
          const hPct = Math.max(6, Math.round((Math.abs(v) / maxAbs) * 100));
          return `<div class="lane-col ${step.arcs.length ? "arc-hit" : ""}" title="Lane ${l}: ${v}">
            <div class="lane-val">${Math.round(v)}</div>
            <div class="lane-bar-wrap"><div class="lane-bar" style="height:${hPct}%"></div></div>
            <div class="lane-idx">${l}</div>
          </div>`;
        })
        .join("");

      p9Viz.innerHTML = `
        <svg class="warp-arcs-svg" style="height:${svgH}px" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none">
          ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="11" font-family="monospace">Click XOR 16 / XOR 8 / XOR 4 / XOR 2 / XOR 1 above to inspect cross-lane butterfly arcs.</text>`}
        </svg>
        <div class="lanes-grid" style="min-height:92px;">${bars}</div>
      `;
    };

    p9Buttons.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-p9]");
      if (btn?.dataset.p9) {
        p9Active = Number(btn.dataset.p9);
        renderP9();
      }
    });
    renderP9();

    // --- Interactive 10: Live 15-Stage Register-Only Bitonic Sort Scrubber (Ch. 12) ---
    const lab3 = STAGE3_LABS.find((l) => l.id === "bitonic-pass")!;
    const p10Sim = simulateWarp32(lab3.code, lab3.inputs);
    const p10Buttons = container.querySelector("#p10Buttons")!;
    const p10Badge = container.querySelector("#p10Badge")!;
    const p10Narrator = container.querySelector("#p10Narrator")!;
    const p10Viz = container.querySelector("#p10Viz")!;

    // Collect the SELECT indices marking the end of each of the 15 BCAS stages!
    const bcasEnds: number[] = [];
    const bcasShuffles: number[] = [];
    p10Sim.steps.forEach((s, idx) => {
      if (s.word === "SELECT") bcasEnds.push(idx);
      if (s.word === "SHFL-XOR") bcasShuffles.push(idx);
    });
    const p10LoadIdx = p10Sim.steps.findIndex((s) => s.word === "LOAD");

    const p10Milestones = [
      {
        label: "0 · Scrambled",
        valStepIdx: p10LoadIdx,
        arcStepIdx: -1,
        text: "Initial state: 32 shuffled values (0..31) held inside separate thread registers. No RAM arrays are allocated.",
      },
      {
        label: "1 · Pairs (2s)",
        valStepIdx: bcasEnds[0] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[0] ?? -1,
        text: "After stage 1 (k=2, j=1): adjacent pairs exchange across stride 1, forming alternating 2-lane up/down slopes.",
      },
      {
        label: "2 · Quads (4s)",
        valStepIdx: bcasEnds[2] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[1] ?? -1,
        text: "After 3 stages (k=4): groups of 4 lanes alternate ascending and descending, building four-lane bitonic ridges.",
      },
      {
        label: "3 · Octets (8s)",
        valStepIdx: bcasEnds[5] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[3] ?? -1,
        text: "After 6 stages (k=8): four 8-lane slopes alternate up and down, ready for an 8-stride fold.",
      },
      {
        label: "4 · Halves (16s)",
        valStepIdx: bcasEnds[9] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[6] ?? -1,
        text: "After 10 stages (k=16): lanes 0..15 climb upward while lanes 16..31 descend, forming one continuous 32-lane bitonic ridge.",
      },
      {
        label: "5 · Sorted 0..31",
        valStepIdx: bcasEnds[14] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[10] ?? -1,
        text: "After all 15 stages (k=32): folding the ridge across strides 16, 8, 4, 2, and 1 produces [0, 1, 2, …, 31] entirely inside registers.",
      },
    ];

    let p10Active = 4; // Start on Halves (16s) so the 32-lane bitonic ridge appears immediately
    p10Buttons.innerHTML = p10Milestones
      .map((m, i) => `<button class="btn preset-chip" data-p10="${i}">${esc(m.label)}</button>`)
      .join("");

    const renderP10 = () => {
      const m = p10Milestones[p10Active] ?? p10Milestones[0];
      const valStep = p10Sim.steps[m.valStepIdx];
      const arcStep = m.arcStepIdx >= 0 ? p10Sim.steps[m.arcStepIdx] : null;
      const vals = valStep ? valStep.lanesTopAfter : lab3.inputs;
      const arcs = arcStep ? arcStep.arcs : [];
      const maxAbs = Math.max(1, ...vals.map((v) => Math.abs(v)));

      p10Badge.textContent = `${m.label} · [ ${Math.round(vals[0])}, ${Math.round(vals[1])}, …, ${Math.round(vals[31])} ]`;
      p10Narrator.innerHTML = `<strong>${esc(m.label)}:</strong> ${esc(m.text)}`;
      p10Buttons.querySelectorAll(".btn").forEach((el, i) => {
        el.classList.toggle("primary", i === p10Active);
      });

      const svgW = 720;
      const svgH = 74;
      const laneX = (l: number) => ((l + 0.5) / 32) * svgW;
      const arcPaths = arcs
        .map((a) => {
          const x1 = laneX(a.fromLane);
          const x2 = laneX(a.toLane);
          const midX = (x1 + x2) / 2;
          const lift = Math.min(svgH - 6, 14 + Math.abs(a.toLane - a.fromLane) * 3.5);
          const color = a.fromLane < a.toLane ? "#f04b24" : "#4cc9c0";
          return `<path d="M ${x1.toFixed(1)} ${svgH - 4} Q ${midX.toFixed(1)} ${(svgH - lift).toFixed(1)} ${x2.toFixed(1)} ${svgH - 4}" fill="none" stroke="${color}" stroke-width="1.35" stroke-opacity="0.65" />`;
        })
        .join("");

      const bars = vals
        .map((v, l) => {
          const hPct = Math.max(6, Math.round((Math.abs(v) / maxAbs) * 100));
          return `<div class="lane-col ${p10Active === 5 ? "sorted-hit" : ""}" title="Lane ${l}: ${v}">
            <div class="lane-val">${Math.round(v)}</div>
            <div class="lane-bar-wrap"><div class="lane-bar" style="height:${hPct}%"></div></div>
            <div class="lane-idx">${l}</div>
          </div>`;
        })
        .join("");

      p10Viz.innerHTML = `
        <svg class="warp-arcs-svg" style="height:${svgH}px" viewBox="0 0 ${svgW} ${svgH}" preserveAspectRatio="none">
          ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="11" font-family="monospace">Click stages 1 → 5 above to follow bitonic ridges forming and folding into [0..31].</text>`}
        </svg>
        <div class="lanes-grid" style="min-height:92px;">${bars}</div>
      `;
    };

    p10Buttons.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-p10]");
      if (btn?.dataset.p10) {
        p10Active = Number(btn.dataset.p10);
        renderP10();
      }
    });
    renderP10();

    tickFn = (now: number) => {
      rafId = null;
      if (!active || document.hidden) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      if (now - lastNow >= 40) {
        lastNow = now;
        for (const p of plates) {
          if (!p.visible) continue;
          p.time += dt;
          p.engine.renderFrame({
            time: p.time,
            dt,
            frame: p.frame,
            mouseX: p.mouseX,
            mouseY: p.mouseY,
            mouseDown: p.mouseDown,
          });
          p.frame++;
          p.onFrame?.();
        }
      }
      rafId = requestAnimationFrame(tickFn!);
    };
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    });
    startLoop();
  };

  return {
    mount,
    setActive(isActive: boolean) {
      active = isActive;
      container.hidden = !isActive;
      if (!isActive) {
        clearP1DemoTimer();
        stopLoop();
      } else {
        startLoop();
      }
    },
  };
}

function formatConcreteCard(val: ConcreteValue, numFmt: (n: number) => string = fmt): string {
  switch (val.type) {
    case "f32": {
      const pct = Math.round(clamp01(val.v) * 100);
      return `<div class="stack-val">${numFmt(val.v)}</div><div class="val-bar"><div class="val-bar-fill" style="width:${pct}%"></div></div>`;
    }
    case "i32":
    case "u32":
      return `<div class="stack-val">${val.v}</div>`;
    case "bool":
      return `<div class="stack-val">${val.v ? "TRUE" : "FALSE"}</div>`;
    case "vec2f":
      return `<div class="stack-val">(${numFmt(val.v[0])}, ${numFmt(val.v[1])})</div>`;
    case "vec3f":
      return `<div class="stack-val">(${numFmt(val.v[0])}, ${numFmt(val.v[1])}, ${numFmt(val.v[2])})</div>`;
    case "vec4f": {
      const r = Math.round(clamp01(val.v[0]) * 255);
      const g = Math.round(clamp01(val.v[1]) * 255);
      const b = Math.round(clamp01(val.v[2]) * 255);
      return `<div class="stack-val"><span class="color-swatch" style="background:rgb(${r},${g},${b})"></span>(${numFmt(val.v[0])}, ${numFmt(val.v[1])}, ${numFmt(val.v[2])})</div>`;
    }
  }
}
