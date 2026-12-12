import { CpuFallbackEngine, evaluatePixelProbe } from "../core/cpu-probe.ts";
import { compileForthKernel } from "../core/kernel-compiler.ts";
import type { ConcreteValue } from "../core/types.ts";
import { STAGE1_LESSONS } from "../lessons/stage1.ts";

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
): StoryController {
  let mounted = false;
  let active = true;
  const plates: LivePlateHandle[] = [];
  let observer: IntersectionObserver | null = null;
  let lastNow = performance.now();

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
        <header class="story-hero">
          <div class="story-kicker">STAGE 1 MONOGRAPH · STACKS, SHADERS &amp; RESTRICTIVE VMS</div>
          <h1 class="story-title">Kerkis <span class="story-greek">κερκίς</span></h1>
          <p class="story-subtitle">
            What happens when you take away local variables, garbage collection, objects, and
            <code>if</code> statements — and run a tiny 1970s stack machine across 262,144 GPU threads at once?
          </p>
          <p class="story-lead">
            In ancient Greek, a <em>kerkis</em> is the shuttle slid across vertical warp threads on a loom.
            Here it is a guided study instrument: six short, interactive chapters that teach
            <strong>Forth</strong> from zero — and reveal the programming paradigms that snap into focus
            when your virtual machine refuses to give you escape hatches.
          </p>
          <div class="story-hero-actions">
            <a href="#ch-01" class="btn primary">Start Chapter 01 ↓</a>
            <button id="heroOpenWb" class="btn">Skip straight to Workbench →</button>
          </div>
        </header>

        <!-- CHAPTER 01 -->
        <section id="ch-01" class="chapter">
          <div class="chapter-num">CHAPTER 01</div>
          <h2>Forget Variables: Meet the Stack</h2>
          <p>
            In almost every language you already know, you name intermediate values:
            <code>let r = 0.94; let color = rgb(r, g, b);</code>.
            <strong>Forth has no named local variables and no parentheses around arguments.</strong>
          </p>
          <p>
            Instead, there is a single vertical pile of values called <strong>the data stack</strong>.
            Reading left to right:
          </p>
          <ul class="story-list">
            <li>Every <strong>number</strong> simply pushes itself onto the top of the stack.</li>
            <li>Every <strong>word</strong> (Forth's name for a function or operator) pops the inputs it needs off the top, computes something, and pushes its result back on top.</li>
          </ul>
          <p>
            So instead of <code>2 + 3</code>, you write <code>2 3 +</code> (Reverse Polish Notation).
            Forth programmers document what a word consumes and produces using a
            <strong>stack-effect comment</strong>: <code>( before -- after )</code>. For example,
            <code>RGB ( r g b -- color )</code> pops 3 numbers and pushes 1 color;
            <code>PX! ( color -- )</code> pops that color and paints the pixel.
          </p>

          <div class="plate" id="plate01">
            <div class="plate-head">
              <span>INTERACTIVE 01 · HANDS-ON STACK BUILDER</span>
              <button class="btn" id="p1Reset">Reset Stack</button>
            </div>
            <p class="plate-prompt">
              Click words below in order to push <strong>3 numbers</strong>, pack them with <code>RGB</code>, and paint the swatch with <code>PX!</code>.
            </p>
            <div class="p1-buttons">
              <button class="btn" data-push="0.94">0.94</button>
              <button class="btn" data-push="0.30">0.30</button>
              <button class="btn" data-push="0.16">0.16</button>
              <button class="btn" data-push="0.82">0.82</button>
              <button class="btn" data-push="0.22">0.22</button>
              <button class="btn op-stack-btn" data-push="DUP">DUP</button>
              <button class="btn op-stack-btn" data-push="SWAP">SWAP</button>
              <button class="btn op-stack-btn" data-push="DROP">DROP</button>
              <button class="btn op-vec-btn" data-push="RGB">RGB</button>
              <button class="btn primary" data-push="PX!">PX!</button>
            </div>
            <div class="p1-grid">
              <div class="p1-box">
                <div class="p1-label">Your Forth Program</div>
                <div id="p1Code" class="p1-code"></div>
                <div id="p1Hint" class="p1-hint"></div>
              </div>
              <div class="p1-box">
                <div class="p1-label">Live Data Stack</div>
                <div id="p1Stack" class="stack-list"></div>
              </div>
              <div class="p1-box">
                <div class="p1-label">Painted Pixel</div>
                <div id="p1Swatch" class="p1-swatch">Waiting for PX!</div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Concatenative composition — juxtaposition <code>A B</code> is function composition <code>B ∘ A</code>.</span>
              <button class="btn" data-open-wb="rpn-basics">Open in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 02 -->
        <section id="ch-02" class="chapter">
          <div class="chapter-num">CHAPTER 02</div>
          <h2>One Program, 262,144 Private Stacks</h2>
          <p>
            Painting one solid color is a warm-up. Now imagine running that exact same tiny stack machine
            simultaneously on <strong>every pixel of a 512×512 canvas</strong> — 262,144 GPU threads executing in lockstep.
          </p>
          <p>
            Each pixel gets its own private data stack and three built-in input words:
            <code>X</code> (horizontal position, <code>0.0</code> at left to <code>1.0</code> at right),
            <code>Y</code> (vertical position, <code>0.0</code> at top to <code>1.0</code> at bottom),
            and <code>T</code> (elapsed clock in seconds).
          </p>
          <pre class="story-code">X                       \\ push this pixel's X coordinate (Red)
Y                       \\ push this pixel's Y coordinate (Green)
T 1.5 * SIN 0.5 * 0.5 + \\ smooth 0..1 sine pulse over time (Blue)
RGB PX!                 \\ pack (r g b) into a color and write pixel</pre>
          <p>
            Notice <code>SIN 0.5 * 0.5 +</code>: <code>SIN</code> outputs values between <code>-1</code> and <code>+1</code>,
            so multiplying by <code>0.5</code> and adding <code>0.5</code> remaps the wave cleanly into <code>0..1</code> brightness.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 02 · CLICK ANY PIXEL TO PROBE ITS PRIVATE STACK</span>
              <span id="p2Readout" class="probe-readout">Click canvas to inspect a pixel</span>
            </div>
            <div class="p2-layout">
              <div class="mini-canvas-wrap" id="p2Wrap">
                <canvas id="p2Canvas"></canvas>
                <div id="p2Crosshair" class="probe-crosshair" style="left:65%;top:35%"></div>
              </div>
              <div class="p2-trace">
                <div class="p1-label">What happened inside this single pixel's stack:</div>
                <div id="p2Breakdown" class="p2-breakdown"></div>
              </div>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: SIMT data-parallelism — one pure expression evaluated across a 2D field.</span>
              <button class="btn" data-open-wb="parallel-stacks">Open in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 03 -->
        <section id="ch-03" class="chapter">
          <div class="chapter-num">CHAPTER 03</div>
          <h2>Juggling Without Names — And the Compiler Twist</h2>
          <p>
            Here is the moment every newcomer hits a wall in Forth. Suppose you want to compute the
            distance from the center of the canvas: <code>√((X - 0.5)² + (Y - 0.5)²)</code>.
            To square <code>(X - 0.5)</code>, you need that value <em>twice</em> — once for each side of <code>*</code>.
            Without a variable like <code>let dx = x - 0.5</code>, how do you reuse it?
          </p>
          <p>
            You manipulate the stack directly using five classic Forth combinators:
          </p>

          <div class="cheat-grid">
            <div class="cheat-card">
              <div class="cheat-word">DUP</div>
              <div class="cheat-sig">( a -- a a )</div>
              <div class="cheat-desc">Clone the top card. <code>DUP *</code> squares a number.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">DROP</div>
              <div class="cheat-sig">( a -- )</div>
              <div class="cheat-desc">Discard the top card.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">SWAP</div>
              <div class="cheat-sig">( a b -- b a )</div>
              <div class="cheat-desc">Exchange the top two cards.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">OVER</div>
              <div class="cheat-sig">( a b -- a b a )</div>
              <div class="cheat-desc">Copy the second card to the top.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">ROT</div>
              <div class="cheat-sig">( a b c -- b c a )</div>
              <div class="cheat-desc">Pull the third card up to the top.</div>
            </div>
          </div>

          <p>
            Now comes the twist that makes pairing Forth with a GPU compiler genuinely fascinating:
            <strong><code>DUP</code>, <code>SWAP</code>, <code>OVER</code>, and <code>ROT</code> emit literally ZERO GPU instructions.</strong>
          </p>
          <p>
            When Kerkis compiles your Forth kernel to WebGPU's shading language (WGSL), it doesn't allocate
            a slow runtime stack array on the graphics card. Instead, it runs the <em>exact same stack machine
            symbolically at compile time</em> over variable names (<code>t0</code>, <code>t1</code>, <code>t2</code>).
            <code>DUP</code> just pushes the name <code>t1</code> twice in JavaScript, so the next <code>*</code>
            emits <code>let t2 = (t1 * t1);</code> directly. Scrub the tokens below and watch the right column freeze on <code>DUP</code>!
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 03 · SYMBOLIC STACK ↔ WGSL SCRUBBER</span>
              <span id="p3StepBadge" class="probe-readout"></span>
            </div>
            <div class="p3-controls">
              <button class="btn" id="p3Prev">← Prev</button>
              <div id="p3Tokens" class="p3-tokens"></div>
              <button class="btn" id="p3Next">Next →</button>
            </div>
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
              <span class="plate-paradigm">Paradigm: Symbolic execution / partial evaluation — compiling a stack VM into zero-overhead SSA.</span>
              <button class="btn" data-open-wb="stack-juggling">Open Full Rings in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 04 -->
        <section id="ch-04" class="chapter">
          <div class="chapter-num">CHAPTER 04</div>
          <h2>Factoring: How Real Forth Escapes Stack Hell</h2>
          <p>
            A secret beginners often miss: <strong>good Forth programmers are terrible at deep stack juggling — because they avoid it.</strong>
            If your stack has 6 items on it and you're writing <code>ROT OVER SWAP -ROT</code>, that's a smell.
          </p>
          <p>
            The idiomatic Forth move is <strong>factoring</strong>: carving small, 3-to-7-word definitions
            with <code>: NAME ... ;</code> until the main program reads like a clear sentence.
            Because Kerkis inlines user words into the symbolic stack, a word like <code>: SQ DUP * ;</code>
            is automatically <em>polymorphic</em> — it works on a single <code>f32</code> or an entire <code>vec4f</code> color.
          </p>

          <div class="compare-grid">
            <div class="compare-box">
              <div class="p1-label">Messy (Deep Stack Gymnastics)</div>
              <pre class="story-code">X 0.5 - DUP * Y 0.5 - DUP * + SQRT
12.0 * T -2.2 * + SIN 0.5 * 0.5 +
X 12.0 * T 1.4 * + SIN 0.5 * 0.5 +
Y 12.0 * T -0.9 * + SIN 0.5 * 0.5 +
RGB PX!</pre>
            </div>
            <div class="compare-box compare-good">
              <div class="p1-label">Factored Forth (Shallow &amp; Reusable)</div>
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

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 04 · EDIT THE FACTORED WORDS LIVE</span>
              <span id="p4Status" class="probe-readout">Live</span>
            </div>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap"><canvas id="p4Canvas"></canvas></div>
              <textarea id="p4Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Point-free decomposition — keep stack depth shallow by naming tiny transformations.</span>
              <button class="btn" id="p4OpenWb">Open in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 05 -->
        <section id="ch-05" class="chapter">
          <div class="chapter-num">CHAPTER 05</div>
          <h2>Thinking Without <code>if</code> (Branchless SIMT Algebra)</h2>
          <p>
            GPU threads execute in groups of 32 or 64 called <strong>warps</strong> (or subgroups) that
            share one instruction pointer. If half the pixels in a warp take an <code>IF</code> branch
            and the other half take <code>ELSE</code>, the hardware has to run <em>both</em> paths and throw away half the work.
          </p>
          <p>
            So shader &amp; SIMT programmers learn a different mental model: <strong>branchless algebra</strong>.
            Instead of jumping over code, you compute both candidates and pick with <code>SELECT ( falseVal trueVal cond -- val )</code>,
            or blend smoothly with <code>SMOOTHSTEP</code> and <code>MIX</code>. Every thread executes the exact same straight-line instructions.
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 05 · WOVEN CHECKER &amp; PULSING SDF RING (ZERO IFs)</span>
              <span id="p5Status" class="probe-readout">Live</span>
            </div>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap"><canvas id="p5Canvas"></canvas></div>
              <textarea id="p5Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Branchless &amp; total computation — straight-line math with zero warp divergence.</span>
              <button class="btn" id="p5OpenWb">Open in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 06 -->
        <section id="ch-06" class="chapter">
          <div class="chapter-num">CHAPTER 06</div>
          <h2>Memory Without a Heap: Ping-Pong State</h2>
          <p>
            Our restrictive GPU VM has no heap, no mutable objects, and no persistent global variables between frames.
            So how do you build simulations that remember the past — trails, fluids, or Conway's Game of Life?
          </p>
          <p>
            With <strong>ping-pong state transitions</strong>: two textures live in VRAM (<code>texA</code> and <code>texB</code>).
            Every frame, <code>PX@ ( ix iy -- color )</code> reads <em>yesterday's</em> texture at wrapped integer pixel
            coordinates, and <code>PX! ( color -- )</code> writes <em>tomorrow's</em> texture. Then the two textures swap roles.
            Every frame is a pure mathematical transition: <code>S<sub>t+1</sub> = F(S<sub>t</sub>)</code>.
          </p>
          <p>
            Below is the entire Conway's Game of Life in ~20 lines of branchless Forth: <code>CELL</code> samples
            one neighbor, <code>NEIGHBORS</code> sums all 8 Moore neighbors, and <code>NEXT-CELL</code> applies
            birth (<code>= 3</code>) and survival (<code>= 2 AND alive</code>) with zero <code>IF</code>s.
            <strong>Drag across the canvas to paint live cells!</strong>
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 06 · CONWAY'S GAME OF LIFE IN FORTH (DRAG TO PAINT)</span>
              <button class="btn" id="p6Reset">Re-seed Soup</button>
            </div>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap interactive" id="p6Wrap"><canvas id="p6Canvas"></canvas></div>
              <textarea id="p6Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Explicit state-transition / cellular computation — 262k parallel state machines in ~100 µs on WebGPU.</span>
              <button class="btn primary" id="p6OpenWb">Launch Full 512² WebGPU Workbench →</button>
            </div>
          </div>
        </section>

        <!-- EPILOGUE -->
        <section class="chapter epilogue">
          <div class="chapter-num">WHERE THIS GOES NEXT</div>
          <h2>Open the Workbench — Or Peek Ahead to Stages 2 &amp; 3</h2>
          <p>
            You now know every core mechanism in Stage 1. The <strong>Workbench</strong> unlocks full
            512×512 120 fps WebGPU compute, all 7 exercises, the live Pixel Probe crosshair, stack-depth
            sparkline, and full source-mapped WGSL disassembly.
          </p>
          <div class="roadmap-grid">
            <div class="roadmap-card active">
              <div class="roadmap-tag">STAGE 1 · LIVE NOW</div>
              <h3>Stack &amp; Pixels</h3>
              <p>Typed symbolic Forth → SSA WGSL compiler, visual stack cards, pixel probe, and ping-pong state transitions.</p>
            </div>
            <div class="roadmap-card">
              <div class="roadmap-tag">STAGE 2 · PLANNED</div>
              <h3>RAM &amp; Metaprogramming</h3>
              <p>A real 64 KB <code>ArrayBuffer</code> Indirect Threaded Code host VM (<code>NEXT</code>/<code>DOCOL</code>/<code>CREATE ... DOES&gt;</code>) staging multi-pass GPU pipelines.</p>
            </div>
            <div class="roadmap-card">
              <div class="roadmap-tag">STAGE 3 · PLANNED</div>
              <h3>Lanes &amp; Collectives</h3>
              <p>Warp-as-a-Stack <code>subgroups</code> combinators (<code>SHFL-XOR</code>, <code>W-SUM</code>, <code>W-SCAN</code>) for reductions, scans, bitonic sort, and 1D FFT.</p>
            </div>
          </div>
          <div class="story-hero-actions" style="margin-top: 20px;">
            <button id="epilogueOpenWb" class="btn primary">Open Full Workbench →</button>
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

    // --- Interactive 01: Hands-on Stack Builder ---
    const p1Tokens: string[] = [];
    const p1Code = container.querySelector("#p1Code")!;
    const p1Hint = container.querySelector("#p1Hint") as HTMLElement;
    const p1Stack = container.querySelector("#p1Stack")!;
    const p1Swatch = container.querySelector("#p1Swatch") as HTMLElement;

    const renderP1 = () => {
      p1Code.textContent = p1Tokens.length ? p1Tokens.join(" ") : "(click buttons above to build a Forth expression)";
      if (p1Tokens.length === 0) {
        p1Stack.innerHTML = `<div class="stack-empty">(empty stack)</div>`;
        p1Swatch.style.background = "#14171c";
        p1Swatch.textContent = "Waiting for PX!";
        p1Hint.textContent = "Hint: Push 3 numbers (R, G, B), click RGB, then click PX!.";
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
        p1Hint.textContent = `Stack error: ${res.error} — hit Reset Stack or push more numbers first.`;
        p1Hint.style.color = "var(--err)";
        p1Tokens.pop();
        p1Code.textContent = p1Tokens.length ? p1Tokens.join(" ") : "(empty)";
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
        p1Hint.textContent = "Nice! PX! consumed the color and left a clean empty stack.";
      } else if (stack.length === 3 && stack.every((v) => v.type === "f32")) {
        p1Hint.textContent = "3 floats ready on stack — now click RGB to pack them into a color!";
      } else if (stack.length === 1 && stack[0].type === "vec4f") {
        p1Hint.textContent = "Color packed as vec4f — now click PX! to paint the pixel!";
      } else {
        p1Hint.textContent = `Stack depth: ${stack.length}. Push 3 floats → RGB → PX!.`;
      }
    };

    container.querySelectorAll<HTMLElement>("[data-push]").forEach((btn) => {
      btn.addEventListener("click", () => {
        p1Tokens.push(btn.dataset.push!);
        renderP1();
      });
    });
    container.querySelector("#p1Reset")!.addEventListener("click", () => {
      p1Tokens.length = 0;
      renderP1();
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
      const ix = Math.floor(p2u * 96);
      const iy = Math.floor(p2v * 96);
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
        <div class="p2-step"><code>X</code> pushes <strong>${fmt(px[0])}</strong> (Red)</div>
        <div class="p2-step"><code>Y</code> pushes <strong>${fmt(px[1])}</strong> (Green)</div>
        <div class="p2-step"><code>T 1.5 * SIN 0.5 * 0.5 +</code> pushes <strong>${fmt(px[2])}</strong> (Blue)</div>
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
    p2Wrap.addEventListener("pointerdown", (e) => {
      setP2Probe(e);
    });

    // --- Interactive 03: Zero-Cost Symbolic Stack <-> WGSL Scrubber ---
    const p3Source = `X 0.5 - DUP * Y 0.5 - DUP * + SQRT DUP DUP RGB PX!`;
    const p3Comp = compileForthKernel(p3Source);
    const p3Probe = evaluatePixelProbe(
      p3Source,
      {
        ix: 72,
        iy: 24,
        width: 96,
        height: 96,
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
    const p3StackEl = container.querySelector("#p3Stack")!;
    const p3WgslEl = container.querySelector("#p3Wgsl")!;
    const p3Badge = container.querySelector("#p3StepBadge")!;
    const p3ZeroBanner = container.querySelector("#p3ZeroBanner") as HTMLElement;
    let p3Step = 3; // Start right on `DUP` so the user immediately sees the zero-instruction reveal!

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

      p3TokensEl.querySelectorAll(".tok-pill").forEach((el, idx) => {
        el.classList.toggle("active", idx === clamped);
      });

      if (step.opKind === "stack" && step.emittedLines.length === 0) {
        p3ZeroBanner.style.display = "block";
        p3ZeroBanner.textContent = `${step.token.raw} emitted 0 GPU instructions — it only aliased SSA registers in the compiler!`;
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
              ${conc ? formatConcreteCard(conc) : ""}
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
    container.querySelector("#p3Prev")!.addEventListener("click", () => {
      p3Step--;
      renderP3();
    });
    container.querySelector("#p3Next")!.addEventListener("click", () => {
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

    wireLiveEditor("#p4Canvas", "#p4Editor", "#p4Status", "#p4OpenWb", "factoring-words", lesson4.code, 96);
    wireLiveEditor("#p5Canvas", "#p5Editor", "#p5Status", "#p5OpenWb", "branchless-geometry", lesson5.code, 96);
    const p6Handle = wireLiveEditor("#p6Canvas", "#p6Editor", null, "#p6OpenWb", "game-of-life", lesson7.code, 84);

    // Mouse painting on Plate 06 Game of Life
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
    container.querySelector("#p6Reset")!.addEventListener("click", () => {
      p6Handle.engine.clear();
      p6Handle.frame = 0;
      p6Handle.time = 0;
    });

    // Shared calm animation loop for visible Story plates (~20-30 fps is plenty for inline micro-plates)
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      if (active && now - lastNow >= 40) {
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
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  return {
    mount,
    setActive(isActive: boolean) {
      active = isActive;
      container.hidden = !isActive;
    },
  };
}

function formatConcreteCard(val: ConcreteValue): string {
  switch (val.type) {
    case "f32": {
      const pct = Math.round(clamp01(val.v) * 100);
      return `<div class="stack-val">${fmt(val.v)}</div><div class="val-bar"><div class="val-bar-fill" style="width:${pct}%"></div></div>`;
    }
    case "i32":
    case "u32":
      return `<div class="stack-val">${val.v}</div>`;
    case "bool":
      return `<div class="stack-val">${val.v ? "TRUE" : "FALSE"}</div>`;
    case "vec2f":
      return `<div class="stack-val">(${fmt(val.v[0])}, ${fmt(val.v[1])})</div>`;
    case "vec3f":
      return `<div class="stack-val">(${fmt(val.v[0])}, ${fmt(val.v[1])}, ${fmt(val.v[2])})</div>`;
    case "vec4f": {
      const r = Math.round(clamp01(val.v[0]) * 255);
      const g = Math.round(clamp01(val.v[1]) * 255);
      const b = Math.round(clamp01(val.v[2]) * 255);
      return `<div class="stack-val"><span class="color-swatch" style="background:rgb(${r},${g},${b})"></span>(${fmt(val.v[0])}, ${fmt(val.v[1])}, ${fmt(val.v[2])})</div>`;
    }
  }
}
