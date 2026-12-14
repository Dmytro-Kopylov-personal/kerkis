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
            What happens when you throw away <code>let</code>, objects, garbage collection, and
            <code>if</code> statements — and run a tiny 1970s language inside a 64 KB byte array and across 262,144 GPU threads?
          </p>
          <p class="story-lead">
            In ancient Greek, a <em>kerkis</em> is the wooden shuttle slid across vertical warp threads on a loom.
            This monograph walks you calmly through <strong>all three stages</strong> with zero prerequisites beyond
            everyday JavaScript and CSS: <strong>Part I</strong> (Stack &amp; Pixels), <strong>Part II</strong>
            (a real 64 KB RAM computer &amp; metaprogramming), and <strong>Part III</strong> (32 GPU threads passing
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
          <div class="chapter-num">CHAPTER 00 · ZERO PREREQUISITES</div>
          <h2>What Even Is Forth — And What Is a Stack Machine?</h2>
          <p>
            If you have never heard of <strong>Forth</strong>, don't worry — almost nobody writes web apps in it.
            It was invented around 1970 by astronomer Chuck Moore to control giant radio telescopes on computers
            with only a few kilobytes of memory (smaller than a single modern PNG icon). He couldn't fit an OS,
            a normal compiler, and a debugger into memory, so he invented a language so tiny that the whole thing
            lived in a couple thousand bytes.
          </p>
          <p>
            Even if you never use Forth at work, its core idea — the <strong>stack machine</strong> — is hiding
            underneath tools you use every day: <strong>WebAssembly</strong>, the <strong>JVM</strong>,
            <strong>Python's bytecode engine</strong>, and <strong>PDF / PostScript</strong> are all stack machines
            under the hood. Learning Forth is like putting on X-ray glasses for how computers execute code below JavaScript.
          </p>

          <div class="callout">
            <div class="callout-title">The JavaScript Analogy: One Array, Only <code>.push()</code> and <code>.pop()</code></div>
            <p>
              In JavaScript or TypeScript, you store values in named variables (<code>const a = 3; const b = 4;</code>)
              like labeled mailboxes — you can grab any variable by name whenever you want.
            </p>
            <p style="margin-bottom:0">
              Now imagine a bizarre constraint: <strong>no variables allowed.</strong> Instead, you get a single
              JavaScript array called <code>stack</code> (like a spring-loaded cafeteria plate dispenser), and you are
              only ever allowed to call <code>stack.push(value)</code> and <code>stack.pop()</code>.
              Every value sits on top of the previous one until the next function pops it off.
            </p>
          </div>

          <h3>Why Put <code>+</code> and <code>*</code> at the End?</h3>
          <p>
            In normal math (and JavaScript), you write <code>(3 + 4) * 2</code>. That needs parentheses and
            operator-precedence rules so the computer knows whether to multiply or add first.
          </p>
          <p>
            With a stack, you push the numbers <em>first</em> and then call the operation that pops them:
            <code>3 4 + 2 *</code>. This is called <strong>Reverse Polish Notation (RPN)</strong>.
            You never need parentheses or precedence rules — just read strictly left to right:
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

          <h3>The Entire Syntax of Forth (Yes, Really)</h3>
          <ul class="story-list">
            <li><strong>Rule 1 — Spaces separate everything:</strong> No commas, no argument parentheses, no semicolons between statements. Just words separated by spaces or newlines.</li>
            <li><strong>Rule 2 — Strictly left to right:</strong> Every word runs the moment you reach it, using whatever is currently on top of the stack.</li>
            <li><strong>Rule 3 — Comments:</strong> <code>\\</code> is like JS <code>//</code> (rest of the line). <code>( ... )</code> is like <code>/* ... */</code>.</li>
            <li><strong>Rule 4 — Reading <code>( before -- after )</code>:</strong> Think of this as a TypeScript signature! For example, <code>RGB ( r g b -- color )</code> is simply <code>(r: number, g: number, b: number) =&gt; Color</code>. The rightmost item before <code>--</code> is the top of the stack.</li>
          </ul>
          <p>
            Why bother learning such a stripped-down language? Because in JavaScript you always have escape hatches —
            spin up a temporary variable, allocate an object, drop in an <code>if</code>. Taking away those escape hatches
            forces a set of super-clean mental models into plain sight: <strong>dataflow composition</strong>,
            <strong>compiling by symbolic execution</strong>, <strong>branchless math</strong>, and
            <strong>massively parallel thinking</strong>.
          </p>
          <p class="chapter-bridge">
            You now hold the entire grammar of Forth in four short rules. Time to put it to work on a single drop of light.
          </p>
        </section>

        <!-- CHAPTER 01 -->
        <section id="ch-01" class="chapter">
          <div class="chapter-num">CHAPTER 01 · YOUR FIRST WORDS</div>
          <h2>Painting a Single Pixel With the Stack</h2>
          <p>
            In CSS, colors usually run from <code>0</code> to <code>255</code> (<code>rgb(240, 76, 41)</code>).
            On graphics cards, colors run from <code>0.0</code> (completely dark) to <code>1.0</code> (full brightness)
            using regular decimal numbers (called <code>f32</code> — 32-bit floats). A full RGBA color is packaged as a
            4-number bundle called <code>vec4f</code> (literally <code>[r, g, b, alpha]</code>).
          </p>
          <p>
            To paint a pixel, we only need two words:
          </p>
          <ul class="story-list">
            <li><code>RGB ( r g b -- vec4f )</code> — pops 3 decimal numbers off the stack and packs them into one opaque color card <code>[r, g, b, 1.0]</code>.</li>
            <li><code>PX! ( vec4f -- )</code> — in Forth, <code>!</code> means <em>"save / write"</em>. <code>PX!</code> pops that color card and paints the pixel, leaving the stack empty.</li>
          </ul>
          <p>
            Try it below — click buttons one by one, or press <strong>Play Demo</strong> to watch a 5-word program
            run step by step. If you click <code>RGB</code> before pushing 3 numbers, you'll see a
            <strong>stack underflow</strong> (calling <code>stack.pop()</code> on an empty array!).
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
              <strong>Try this:</strong> Press <strong>Play Demo</strong> once to watch it happen, or click
              <code>0.94</code> → <code>0.30</code> → <code>0.16</code> → <code>RGB</code> → <code>PX!</code> yourself.
              Then hit <strong>Reset Stack</strong> and try <code>0.82</code> → <code>DUP</code> → <code>DUP</code> → <code>RGB</code> → <code>PX!</code> to make bright gray with just one number!
            </p>
            <div class="p1-buttons">
              <button class="btn" data-push="0.94">0.94</button>
              <button class="btn" data-push="0.30">0.30</button>
              <button class="btn" data-push="0.16">0.16</button>
              <button class="btn" data-push="0.82">0.82</button>
              <button class="btn" data-push="0.22">0.22</button>
              <button class="btn op-stack-btn" data-push="DUP" title="Clone top card">DUP</button>
              <button class="btn op-stack-btn" data-push="SWAP" title="Swap top two cards">SWAP</button>
              <button class="btn op-stack-btn" data-push="DROP" title="Discard top card">DROP</button>
              <button class="btn op-vec-btn" data-push="RGB" title="Pop 3 floats, push vec4f color">RGB</button>
              <button class="btn primary" data-push="PX!" title="Pop color, write pixel">PX!</button>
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
              <span class="plate-paradigm">Paradigm: Concatenative composition — putting <code>A</code> next to <code>B</code> feeds <code>A</code>'s outputs directly into <code>B</code>'s inputs.</span>
              <button class="btn" data-open-wb="rpn-basics">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            One pixel on one stack is a quiet warm-up. Now imagine cloning that tiny stack machine 262,144 times — and firing every single copy on the exact same tick of the clock.
          </p>
        </section>

        <!-- CHAPTER 02 -->
        <section id="ch-02" class="chapter">
          <div class="chapter-num">CHAPTER 02 · HOW GPUS ACTUALLY WORK</div>
          <h2>One Tiny Program, 262,144 Private Stacks</h2>
          <p>
            In JavaScript, your code runs on <strong>one single thread</strong> on the CPU. If you wanted to color a
            512×512 image (262,144 pixels), you would write a nested <code>for (y)</code> / <code>for (x)</code> loop
            and paint pixels one after another.
          </p>
          <p>
            A <strong>GPU (graphics card)</strong> flips that upside down. Instead of one super-smart worker, it has
            thousands of tiny simple workers that all run the <strong>exact same short function at the exact same moment</strong>,
            each on a different pixel. Think of it like <code>all262kPixels.map(myForthProgram)</code> executing in parallel
            in hardware — engineers call this <strong>SIMT</strong> (<em>Single Instruction, Multiple Threads</em>), and the
            tiny function you send to the GPU is called a <strong>shader</strong>.
          </p>
          <p>
            So you never write a loop over pixels! You write a program for <em>one</em> pixel, and every pixel gets its own
            private stack plus three built-in inputs (just like CSS percentages <code>0%–100%</code> written as <code>0.0–1.0</code>):
          </p>
          <ul class="story-list">
            <li><code>X ( -- f32 )</code> — how far across the canvas this pixel sits: <code>0.0</code> at the left edge, <code>0.5</code> in the middle, <code>1.0</code> at the right edge.</li>
            <li><code>Y ( -- f32 )</code> — how far down: <code>0.0</code> at the top edge, <code>1.0</code> at the bottom edge. (Graphics devs call this <code>0..1</code> pair <code>uv</code>.)</li>
            <li><code>T ( -- f32 )</code> — a shared stopwatch in seconds so the whole image animates smoothly.</li>
          </ul>
          <pre class="story-code">X                       \\ push this pixel's X position (becomes Red)
Y                       \\ push this pixel's Y position (becomes Green)
T 1.5 * SIN 0.5 * 0.5 + \\ smooth 0..1 sine wave over time (becomes Blue)
RGB PX!                 \\ pack (r g b) into a color and store to pixel</pre>
          <p>
            Look closely at line 3: <code>T 1.5 * SIN 0.5 * 0.5 +</code>. Because <code>SIN</code> oscillates between
            <code>-1.0</code> and <code>+1.0</code> (and colors clamp negative values to black), multiplying by
            <code>0.5</code> shrinks the wave to <code>[-0.5, +0.5]</code>, and adding <code>0.5</code> lifts it cleanly
            into <code>[0.0, 1.0]</code>. Notice how you can read that chain straight left-to-right like an assembly line!
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 02 · CLICK ANY PIXEL TO PROBE ITS PRIVATE STACK</span>
              <span id="p2Readout" class="probe-readout">Click canvas to inspect a pixel</span>
            </div>
            <p class="plate-prompt">
              <strong>What to try:</strong> Click the <strong>top-left corner</strong> (<code>X≈0, Y≈0</code> → dark/blue),
              then the <strong>bottom-right corner</strong> (<code>X≈1, Y≈1</code> → bright yellow/white). Notice how every
              pixel runs the exact same 4 lines — only its starting <code>X</code> and <code>Y</code> differ!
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
            Everything felt effortless while each number was only used once. The moment you need the same value twice — without a <code>let</code> in sight — the wall appears.
          </p>
        </section>

        <!-- CHAPTER 03 -->
        <section id="ch-03" class="chapter">
          <div class="chapter-num">CHAPTER 03 · STACK COMBINATORS &amp; SYMBOLIC COMPILATION</div>
          <h2>Juggling Without Names — And the Compiler Twist</h2>
          <p>
            Now comes the first real puzzle of programming without variables. Suppose you want to draw concentric
            rings around the center of the canvas <code>(0.5, 0.5)</code>. First you need the distance from the center:
            <code>√((X - 0.5)² + (Y - 0.5)²)</code>.
          </p>
          <p>
            Think about squaring <code>(X - 0.5)</code>. You compute <code>X 0.5 -</code>, which leaves one number
            on top of the stack. To multiply it by itself with <code>*</code>, you need <em>two</em> copies of it —
            but there is no <code>let dx = x - 0.5</code>!
          </p>
          <p>
            Forth solves this with a tiny vocabulary of <strong>stack combinators</strong> — words that duplicate,
            discard, or reorder the top cards on the stack:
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
              <div class="cheat-desc">Throw away the top card.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">SWAP</div>
              <div class="cheat-sig">( a b -- b a )</div>
              <div class="cheat-desc">Flip the order of the top two cards.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">OVER</div>
              <div class="cheat-sig">( a b -- a b a )</div>
              <div class="cheat-desc">Copy the second card up to the top.</div>
            </div>
            <div class="cheat-card">
              <div class="cheat-word">ROT</div>
              <div class="cheat-sig">( a b c -- b c a )</div>
              <div class="cheat-desc">Pull the third card up to the top.</div>
            </div>
          </div>

          <p>
            So <code>(X - 0.5)²</code> becomes four crisp tokens: <code>X 0.5 - DUP *</code>.
            First <code>X 0.5 -</code> pushes <code>dx</code>; then <code>DUP</code> turns <code>[ dx ]</code> into
            <code>[ dx, dx ]</code>; then <code>*</code> multiplies them into <code>[ dx² ]</code>.
          </p>

          <div class="callout">
            <div class="callout-title">The Compiler Twist: Why <code>DUP</code> and <code>SWAP</code> Cost Literally Zero GPU Work</div>
            <p>
              You might worry that pushing and shuffling a stack on a graphics card would be slow. If we simulated a
              JS-style array inside the GPU at runtime, it <em>would</em> be! Instead, Kerkis does a neat compiler trick
              called <strong>symbolic execution</strong>.
            </p>
            <p style="margin-bottom:0">
              In JavaScript, before the GPU ever runs, Kerkis executes your Forth stack — except instead of pushing
              actual numbers like <code>0.25</code>, it pushes <strong>read-only variable names</strong>
              (<code>t0</code>, <code>t1</code>, <code>t2</code> — just like generating <code>const t0 = ...; const t1 = ...;</code>
              in JS; compiler folks call this <strong>SSA</strong>, <em>Static Single Assignment</em>).
              When Kerkis sees <code>DUP</code>, it just pushes the string <code>"t2"</code> twice onto its compile-time
              JS array without writing a single line of GPU code. Then <code>*</code> pops both copies and writes
              <code>let t3: f32 = (t2 * t2);</code> straight into the shader!
            </p>
          </div>

          <p>
            Verify that yourself below! The scrubber starts directly on <code>DUP</code>. Click <strong>Prev / Next</strong>
            (or any token pill) to watch both the stack cards on the left and the exact WGSL lines emitted on the right:
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 03 · SYMBOLIC STACK ↔ WGSL SCRUBBER</span>
              <span id="p3StepBadge" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>What to look for:</strong> We are stepping through the formula for distance from center
              (<code>X 0.5 - DUP * Y 0.5 - DUP * + SQRT</code>) at one sample pixel <code>(0.75, 0.25)</code>.
              Click <strong>← Prev / Next →</strong> or click any cyan <code>DUP</code> pill — watch the stack card
              clone on the left while <strong>zero new WGSL lines</strong> appear on the right!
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
            You just watched <code>DUP</code> evaporate into zero GPU instructions. Yet keep piling cards onto one stack and your brain will quickly tie itself in knots — unless you learn Forth's real escape hatch.
          </p>
        </section>

        <!-- CHAPTER 04 -->
        <section id="ch-04" class="chapter">
          <div class="chapter-num">CHAPTER 04 · FACTORING &amp; VOCABULARY</div>
          <h2>Factoring: How Real Forth Escapes Stack Hell</h2>
          <p>
            Here is the most liberating truth about Forth: <strong>expert Forth programmers are terrible at deep stack juggling,
            because they refuse to let the stack get deep.</strong> If you ever have 6 cards piled up and find yourself
            typing <code>ROT OVER SWAP -ROT</code>, stop — you haven't factored your problem yet.
          </p>
          <p>
            In Forth, you don't write long functions. You define tiny, 3-to-7-word helpers using
            <code>: NAME ... ;</code> (colon starts a new word in the dictionary; semicolon ends it).
            In effect, you grow a custom mini-language for your exact problem until <code>: MAIN</code> reads like plain English.
          </p>
          <p>
            Because Kerkis expands user words <strong>inline on the symbolic stack</strong>, a word like
            <code>: SQ DUP * ;</code> is automatically <em>polymorphic</em> without any generics syntax:
            call it with an <code>f32</code> and it squares a float; call it with a <code>vec4f</code> color and it squares all four channels!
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
            Try editing the code right inside the box below — change <code>12.0</code> to <code>24.0</code>, or tweak
            the phase speeds (<code>-2.2</code>, <code>1.4</code>, <code>-0.9</code>) and watch the interference field respond live:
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
              <strong>How to read it:</strong> <code>: SQ</code> squares a number, <code>: WAVE</code> turns any coordinate +
              phase into a <code>0..1</code> sine ripple, and <code>: DIST</code> measures distance from the center.
              Edit any number below — the canvas updates as you type!
            </p>
            <div class="p-live-grid">
              <div class="mini-canvas-wrap"><canvas id="p4Canvas"></canvas></div>
              <textarea id="p4Editor" class="mini-editor" spellcheck="false"></textarea>
            </div>
            <div class="plate-foot">
              <span class="plate-paradigm">Paradigm: Point-free decomposition — grow a tiny domain vocabulary instead of managing local variables.</span>
              <button class="btn" id="p4OpenWb">Open in Workbench →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            Your Forth finally reads like crisp prose. Then you try to draw a sharp geometric edge, instinctively reach for an <code>if</code> statement — and run headfirst into how graphics cards actually execute code.
          </p>
        </section>

        <!-- CHAPTER 05 -->
        <section id="ch-05" class="chapter">
          <div class="chapter-num">CHAPTER 05 · BRANCHLESS THINKING</div>
          <h2>Thinking Without <code>if</code> (Branchless SIMT Algebra)</h2>
          <p>
            Remember how GPU threads march together in lockstep groups of 32 or 64 (<strong>warps</strong>)?
            When you write an <code>if / else</code> branch and half the pixels in a warp take <code>if</code>
            while the other half take <code>else</code>, the hardware cannot split the warp in two. It has to run
            the <code>if</code> instructions with half the lanes muted, <em>then</em> run the <code>else</code>
            instructions with the other half muted — cutting throughput in half.
          </p>
          <p>
            Even more importantly, in Stage 3 (warp shuffles), divergent branches outright break cross-lane communication.
            So GPU &amp; shader programmers cultivate a clean alternative: <strong>branchless algebra</strong>.
            Instead of jumping over code, every pixel computes straight-line math using three workhorse words:
          </p>
          <ul class="story-list">
            <li><code>SELECT ( falseVal trueVal cond -- val )</code> — the GPU's version of JavaScript's ternary <code>cond ? trueVal : falseVal</code>, evaluated branchlessly in one instruction (note the argument order: <em>false</em> first, <em>true</em> second!).</li>
            <li><code>SMOOTHSTEP ( edge0 edge1 x -- s )</code> — a smooth S-curve ramp from <code>0.0</code> to <code>1.0</code> between two thresholds. Think of it like CSS anti-aliasing in math form — it turns harsh jagged edges into silky lines.</li>
            <li><code>MIX ( a b t -- val )</code> — linear blend (interpolation): returns <code>a</code> when <code>t = 0</code>, <code>b</code> when <code>t = 1</code>, and a 50/50 blend when <code>t = 0.5</code>.</li>
          </ul>
          <p>
            In the live demo below, <code>TILE</code> folds space into an 8×8 checkerboard using <code>FLOOR</code> and
            <code>2.0 MOD</code>. <code>RING</code> measures each pixel's distance from the circle's radius
            (graphics programmers call a distance-to-shape formula a <em>Signed Distance Field</em> or <em>SDF</em>)
            and paints pixels close to zero — all with <strong>zero <code>IF</code> statements</strong>:
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 05 · WOVEN CHECKER &amp; PULSING SDF RING (ZERO IFs)</span>
              <span id="p5Status" class="probe-readout">Live</span>
            </div>
            <div class="preset-strip">
              <span class="preset-label">Try a tweak:</span>
              <button class="btn preset-chip" data-p5-preset="default">8×8 Tartan + Ring</button>
              <button class="btn preset-chip" data-p5-preset="fine">Fine 16×16 Weave</button>
              <button class="btn preset-chip" data-p5-preset="thick">Thick Glowing Halo</button>
            </div>
            <p class="plate-prompt">
              <strong>3-part recipe in <code>: MAIN</code>:</strong> (1) Check if <code>X</code> and <code>Y</code> tiles match and pick dark vs. bone color with <code>SELECT</code>. (2) Compute how close this pixel is to the ring edge via <code>RING</code>. (3) Blend vermilion over the grid with <code>MIX</code>. Zero <code>IF</code> statements!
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
            We can now paint anything that depends purely on <code>(X, Y, T)</code>. There is only one catch: every time a new frame begins, the graphics card wakes up with total amnesia.
          </p>
        </section>

        <!-- CHAPTER 06 -->
        <section id="ch-06" class="chapter">
          <div class="chapter-num">CHAPTER 06 · STATE WITHOUT A HEAP</div>
          <h2>Memory Without a Heap: Ping-Pong State Transitions</h2>
          <p>
            So far, every pixel only looked at its own coordinates <code>(X, Y, T)</code>. Our GPU kernel has no heap,
            no arrays of objects, and no persistent variables between frames. How do you build a simulation that
            remembers what happened 16 milliseconds ago — like smoke, waves, or Conway's Game of Life?
          </p>
          <p>
            You cannot safely have 262,144 GPU threads read and write the <em>same</em> image at once — that would be
            a massive data race where pixel A might read pixel B's old value or its new value depending on hardware timing.
          </p>
          <p>
            The GPU solution is <strong>ping-pong double buffering</strong> — which is the exact same idea as React's
            immutable state updates (<code>nextState = compute(prevState)</code>). We keep <em>two</em> images inside
            the graphics card's memory (<code>VRAM</code>): <code>texA</code> and <code>texB</code>.
            On even frames, every pixel reads from <code>texA</code> using <code>PX@ ( ix iy -- color )</code>
            (<code>@</code> in Forth means <em>"read / fetch"</em>) and writes its new pixel into <code>texB</code>
            using <code>PX!</code>. On odd frames, they swap roles. Coordinates wrap around like Pac-Man
            (<code>-1</code> wraps to the far edge), so gliders fly off one side and reappear on the other.
          </p>
          <p>
            Notice what this turns the entire program into: a pure mathematical state transition
            <code>S<sub>t+1</sub> = F(S<sub>t</sub>)</code>. Below is all of Conway's Game of Life in ~20 lines of
            branchless Forth. <strong>Click and drag on the canvas to paint live cells!</strong>
          </p>

          <div class="plate">
            <div class="plate-head">
              <span>INTERACTIVE 06 · CONWAY'S GAME OF LIFE IN FORTH (DRAG TO PAINT)</span>
              <div style="display:flex;gap:6px;">
                <button class="btn preset-chip" data-p6-preset="gol">Conway Life (B3/S23)</button>
                <button class="btn preset-chip" data-p6-preset="trails">Ember Trails</button>
                <button class="btn" id="p6Reset">Re-seed</button>
              </div>
            </div>
            <p class="plate-prompt">
              <strong>How to read Game of Life in 15 seconds:</strong> <code>CELL</code> looks up 1 neighbor from last frame
              (<code>1.0</code> alive, <code>0.0</code> dead). <code>NEIGHBORS</code> adds all 8 surrounding cells.
              <code>NEXT-CELL</code> applies Conway's rule (live if 3 neighbors, OR 2 neighbors + already alive).
              <strong>Click and drag on the canvas to paint live cells</strong> — or switch to <em>Ember Trails</em> to compare!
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
            Twenty lines of Forth just ran a living 262,144-cell colony. Before we step into Part II and build a real 64 KB computer from scratch, let's lift the hood and see what has been driving every demo on this page.
          </p>
        </section>

        <!-- CHAPTER 07: UNDER THE HOOD / ARCHITECTURE -->
        <section id="ch-07" class="chapter">
          <div class="chapter-num">CHAPTER 07 · UNDER THE HOOD</div>
          <h2>What Is Actually Driving These Demos?</h2>
          <p>
            A good study instrument shouldn't hide its own machinery behind magic curtains. Here is the exact
            architecture running inside your browser tab right now — zero servers, zero runtime dependencies,
            compiled straight from pure TypeScript:
          </p>

          <div class="arch-diagram">
            <div class="arch-stage">
              <div class="arch-tag">1 · PARSER (PURE TYPESCRIPT)</div>
              <strong>Forth Source → Tokenizer</strong>
              <span>Splits your code on spaces, ignores <code>\\</code> and <code>( )</code> comments, and saves any <code>: NAME ... ;</code> definitions. No complex AST needed!</span>
            </div>
            <div class="arch-arrow">↓ feeds two tiny engines running side by side ↓</div>
            <div class="arch-split">
              <div class="arch-stage arch-gpu">
                <div class="arch-tag">2A · WORKBENCH FAST PATH (GRAPHICS CARD)</div>
                <strong>Symbolic Compiler → WGSL Shader</strong>
                <span>Translates your Forth stack into <strong>WGSL</strong> (WebGPU's C-like shader language) using read-only <code>let t0 = ...</code> bindings. <code>DUP</code> and <code>SWAP</code> disappear completely with 0 GPU code emitted.</span>
                <div class="arch-sub">↓ ~1–2 ms hot compile in browser</div>
                <strong>WebGPU Ping-Pong Engine (512×512 @ 120 fps)</strong>
                <span>Tiles the 512×512 canvas into <code>8×8</code> pixel blocks and runs all 262,144 pixels at once on the GPU into two offscreen floating-point images (<code>texA ↔ texB</code>), then draws the result to the <code>&lt;canvas&gt;</code>.</span>
              </div>
              <div class="arch-stage arch-cpu">
                <div class="arch-tag">2B · PIXEL PROBE &amp; STORY PATH (JAVASCRIPT)</div>
                <strong>Single-Pixel JS Interpreter</strong>
                <span>Runs the exact same Forth words in plain JavaScript for <em>one</em> clicked pixel <code>(ix, iy)</code>. That lets you scrub every single push and pop with real numbers &amp; color swatches without ever pausing the GPU!</span>
                <div class="arch-sub">↓ also drives these inline Story demos</div>
                <strong>Viewport-Gated Story Plates (96×96 Canvas2D)</strong>
                <span>The 6 mini demos on this page use tiny Canvas2D grids that automatically pause via <code>IntersectionObserver</code> when scrolled off-screen — so the page loads instantly and works even on browsers without WebGPU.</span>
              </div>
            </div>
          </div>

          <h3>How to Read the Workbench When You Switch Over</h3>
          <p>
            When you click <strong>Workbench</strong> in the top bar (or any <em>"Open in Workbench →"</em> button),
            the screen switches from this reading column into a 4-pane live cockpit:
          </p>
          <ul class="story-list">
            <li><strong>Top-left (Forth Editor &amp; Token Scrubber):</strong> Edit code live — if you make a typo mid-word, the last valid GPU shader keeps running smoothly instead of flashing black. Below the editor, a <strong>stack-depth sparkline</strong> shows how tall your stack gets at every token, and clickable pills (or <code>Alt+←</code> / <code>Alt+→</code>) let you step token-by-token.</li>
            <li><strong>Top-right (Live Compute Canvas &amp; Pixel Probe):</strong> Runs your compiled WGSL shader on WebGPU at 512×512. Click anywhere to pin the crosshair probe (or drag to paint in Exercises 06 &amp; 07).</li>
            <li><strong>Bottom-left (Visual Stack Inspector):</strong> Shows the probed pixel's exact data stack <strong>Before → After</strong> the scrubbed token, with typed cards, live color swatches, and a highlight whenever an op emits 0 GPU instructions.</li>
            <li><strong>Bottom-right (Emitted SSA WGSL):</strong> Shows the real compiled WebGPU shader with the exact lines produced by your scrubbed token highlighted in vermilion.</li>
            <li><strong>Need a reminder?</strong> Click the <strong><code>? Words</code></strong> button in the Workbench top bar anytime to open the full word &amp; stack-effect cheat sheet.</li>
          </ul>
        </section>

        <!-- PART II DIVIDER + CHAPTER 08 -->
        <div class="part-divider">PART II · STAGE 2 — MEET THE LINT-64 (A REAL 64 KB COMPUTER IN ONE ARRAYBUFFER)</div>

        <section id="ch-08" class="chapter">
          <div class="chapter-num">CHAPTER 08 · ARCHITECTURE OF A TOY COMPUTER</div>
          <h2>Meet the <code>LINT-64</code>: Our 64-Kilobyte Fantasy Computer</h2>
          <p>
            Look back at Part I for a second and notice a polite little cheat: <strong>TypeScript</strong> was still
            doing all the compiling for you behind the scenes. That is wonderful for learning Forth expressions and GPU
            shaders, yet it hides the real magic of Forth — how a tiny, self-contained language fits onto raw hardware
            with almost nothing underneath it.
          </p>
          <p>
            So in Part II, we are going to build an actual (virtual) computer from scratch right inside your browser tab.
            Since Kerkis is a loom, let's name our delightfully underpowered 1979-style machine the
            <strong><code>LINT-64</code></strong> — named after both the stray fibers on a weaving loom and the fact
            that its entire memory fits in your pocket like spare lint.
          </p>

          <!-- LINT-64 HARDWARE DATASHEET -->
          <div class="spec-sheet">
            <div class="spec-head">
              <span>HARDWARE DATASHEET · MODEL: <strong>LINT-64</strong></span>
              <span>ZERO OBJECTS · ZERO GC · ZERO BYTES OF REACT</span>
            </div>
            <div class="spec-grid">
              <div class="spec-block">
                <div class="spec-label">CPU REGISTERS (ONLY 4!)</div>
                <div class="spec-row"><code>IP</code> <span>Instruction Pointer — bookmark to the next word in RAM</span></div>
                <div class="spec-row"><code>W</code> <span>Working Register — the word currently being executed</span></div>
                <div class="spec-row"><code>SP</code> <span>Data Stack Pointer — grows downward from <code>0xE000</code></span></div>
                <div class="spec-row"><code>RP</code> <span>Return Stack Pointer — grows downward from <code>0xF000</code></span></div>
              </div>
              <div class="spec-block">
                <div class="spec-label">MEMORY &amp; BUS</div>
                <div class="spec-row"><code>RAM</code> <span>One flat <code>new ArrayBuffer(65536)</code> (64 KB total!)</span></div>
                <div class="spec-row"><code>Views</code> <span><code>Uint8Array</code> (bytes/names) + <code>Int32Array</code> (32-bit cells)</span></div>
                <div class="spec-row"><code>ALU</code> <span>32-bit signed integers (<code>+ - * / MOD AND OR XOR</code>)</span></div>
                <div class="spec-row"><code>OS</code> <span>None! Forth <em>is</em> the OS, compiler, and shell.</span></div>
              </div>
            </div>
          </div>

          <h3>Why Does the <code>LINT-64</code> Have <em>Two</em> Stacks Instead of One?</h3>
          <p>
            In JavaScript, C, or Python, there is only one call stack: every time you call a function, the runtime
            packs your function's arguments, local variables, <em>and</em> the "where to return to when finished" address
            all into one tangled stack frame.
          </p>
          <p>
            The <code>LINT-64</code> (and every classic Forth machine) splits that job cleanly down the middle into two
            separate stacks living at opposite ends of its 64 KB RAM:
          </p>
          <ul class="story-list">
            <li><strong>The Data Stack (<code>SP</code>):</strong> holds <em>only</em> your values (<code>21</code>, <code>42</code>, addresses). Calling a helper word never buries your numbers under return metadata!</li>
            <li><strong>The Return Stack (<code>RP</code>):</strong> holds <em>only</em> navigation breadcrumbs ("when <code>DOUBLE</code> finishes, resume at byte <code>0x04B8</code>") and loop counters.</li>
          </ul>
          <p>
            That tiny architectural split is the reason Forth words need <strong>zero parameter lists and zero function-call
            boilerplate</strong>: arguments are already sitting cleanly on the Data Stack waiting for the next word!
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
            Here is the part that blows most web developers' minds. The <code>LINT-64</code> has no AST, no parser tree,
            and no bytecode optimizer. When you type <code>: DOUBLE DUP + ;</code>, Forth writes a tiny linked-list
            record directly into RAM starting at byte address <code>HERE</code>:
          </p>
          <div class="trace-table">
            <div class="trace-row trace-head">
              <span>Field</span>
              <span>What the LINT-64 writes into its 64 KB ArrayBuffer</span>
              <span>Size</span>
            </div>
            <div class="trace-row">
              <code>Link Ptr</code>
              <span>Byte address of the previous word's header (a linked list in raw RAM)</span>
              <code>4 bytes</code>
            </div>
            <div class="trace-row">
              <code>Flags+Len</code>
              <span><code>IMMEDIATE</code> flag bit + character count (<code>6</code> for <code>DOUBLE</code>)</span>
              <code>1 byte</code>
            </div>
            <div class="trace-row">
              <code>Name</code>
              <span>ASCII letters <code>D O U B L E</code> padded with zeros to a 4-byte boundary</span>
              <code>7 bytes</code>
            </div>
            <div class="trace-row">
              <code>Codeword</code>
              <span><code>&lt; 0</code> = built-in primitive · <code>0</code> = colon word (<code>DOCOL</code>) · <code>&gt; 0</code> = custom <code>DOES&gt;</code></span>
              <code>4 bytes</code>
            </div>
            <div class="trace-row">
              <code>Body Cells</code>
              <span>Literally a flat array of 4-byte word addresses: <code>[ addr(DUP), addr(+), addr(EXIT) ]</code></span>
              <code>12 bytes</code>
            </div>
          </div>
          <p>
            And how does the <code>LINT-64</code> actually <em>run</em> <code>DOUBLE</code>? With a <strong>10-line
            <code>while</code> loop</strong> (Forth's famous <em>inner interpreter</em>, called <code>NEXT</code>) that
            reads the next 4-byte address at <code>IP</code>, advances <code>IP += 4</code>, and either executes a
            primitive or pushes <code>IP</code> onto the Return Stack to step into a nested word:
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
            Because the entire computer — every word, every number, both stacks, even <code>HERE</code> and
            <code>LATEST</code> — lives inside that single 64 KB <code>ArrayBuffer</code>, saving a complete
            time-travel snapshot of the <code>LINT-64</code> is literally one line:
            <code>new Uint8Array(vm.ram).slice()</code>.
          </p>

          <div class="plate" id="plate07">
            <div class="plate-head">
              <span>INTERACTIVE 07 · BOOT THE LINT-64 (LIVE 64 KB RAM &amp; TIME-TRAVEL)</span>
              <span id="p7Meta" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>Try clicking steps 1 → 4 in order:</strong> watch <code>LINT-64</code> compile <code>DOUBLE</code>
              and <code>QUAD</code> straight into physical RAM (look at <code>HERE</code> grow and inspect the exact
              <code>[ DOUBLE, DOUBLE, EXIT ]</code> addresses!). Then hit <strong>⏪ Rewind to Boot</strong> to restore
              all 64 KB byte-for-byte!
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

          <h3>Wait — Do Real Computers Actually Work Like the <code>LINT-64</code>?</h3>
          <p>
            It is easy to assume a tiny dual-stack machine like the <code>LINT-64</code> is just an academic toy.
            In reality, you are surrounded by its real-world relatives — in space, in printers, and right inside your
            browser's engine:
          </p>

          <div class="trace-table lineage-table">
            <div class="trace-row trace-head">
              <span>Real Machine / VM</span>
              <span>How It Relates to the LINT-64</span>
              <span>Where It Lives</span>
            </div>
            <div class="trace-row">
              <strong>WebAssembly</strong>
              <span>Literally <code>LINT-64</code>'s modern grandson: a value stack, a separate call stack, postfix opcodes (<code>i32.const</code>, <code>i32.add</code>), and one flat linear <code>ArrayBuffer</code>!</span>
              <code>Every browser</code>
            </div>
            <div class="trace-row">
              <strong>RTX 2000 CPU</strong>
              <span>A real physical silicon microchip where Forth <em>was</em> the native CPU instruction set — dual hardware stacks, 1-cycle subroutine returns, radiation-hardened.</span>
              <code>NASA spacecraft</code>
            </div>
            <div class="trace-row">
              <strong>JVM &amp; CPython</strong>
              <span>Java and Python both compile source code into compact stack-machine bytecodes because opcodes don't waste bits naming CPU registers.</span>
              <code>Cloud &amp; AI backends</code>
            </div>
            <div class="trace-row">
              <strong>PostScript &amp; Uxn</strong>
              <span>Every PDF page is drawn by a Forth-descended stack language; the indie fantasy computer <strong>Uxn</strong> uses the exact same 64 KB RAM + dual-stack design!</span>
              <code>Print &amp; indie VMs</code>
            </div>
          </div>

          <div class="callout">
            <div class="callout-title">Why Understanding Stack Machines Makes You a Sharper Everyday Developer</div>
            <ul class="story-list" style="margin-bottom:0">
              <li><strong>WebAssembly stops feeling alien:</strong> Once you understand <code>LINT-64</code>, reading raw <code>.wat</code> assembly (<code>local.get 0 / i32.const 1 / i32.add</code>) feels completely natural.</li>
              <li><strong>Memory &amp; crash debugging clicks visually:</strong> Terms like <em>stack overflow</em>, <em>call stack</em>, <em>4-byte alignment</em>, and <em>pointer arithmetic</em> stop being vague trivia when you've literally watched <code>SP</code> and <code>RP</code> move inside 64 KB of bytes.</li>
              <li><strong>Tiny DSLs become a superpower:</strong> Need a safe formula evaluator, pricing rule engine, or query filter in a web app? A stack VM executes expressions cleanly in 40 lines of TypeScript with zero <code>eval()</code> security nightmares.</li>
              <li><strong>Zero-framework perspective:</strong> Seeing an entire programmable computer boot in 64 KB permanently resets your intuition for how simple software <em>can</em> be.</li>
            </ul>
          </div>

          <p class="chapter-bridge">
            Storing functions as flat lists of addresses inside the <code>LINT-64</code> is already delightfully strange. Wait until you see what happens when a word rewrites its own codeword — and starts inventing brand-new language keywords from inside Forth itself.
          </p>
        </section>

        <!-- CHAPTER 09 -->
        <section id="ch-09" class="chapter">
          <div class="chapter-num">CHAPTER 09 · METAPROGRAMMING WITHOUT AN AST</div>
          <h2>Inventing New Language Keywords With <code>CREATE ... DOES&gt;</code></h2>
          <p>
            In TypeScript or Python, keywords like <code>const</code>, <code>class</code>, or <code>Array</code> are
            baked into the compiler by the language authors — you can't invent a brand-new declaration keyword in 1 line.
            In Forth, <strong>even <code>VARIABLE</code>, <code>CONSTANT</code>, and <code>ARRAY</code> aren't built into
            the VM</strong> — they are written in Forth itself inside a 20-line boot file using two magic words:
            <code>CREATE</code> and <code>DOES&gt;</code>.
          </p>

          <div class="callout">
            <div class="callout-title">The JS Analogy: A Two-Stage Factory Keyword</div>
            <p>
              Think of <code>: ADDER  CREATE ,  DOES&gt; @ + ;</code> as a two-half recipe separated by <code>DOES&gt;</code>:
            </p>
            <ul class="story-list" style="margin-bottom:0">
              <li><strong>Left of <code>DOES&gt;</code> (Build time):</strong> When you write <code>10 ADDER +10</code>, <code>CREATE</code> lays down a new dictionary header named <code>+10</code> in RAM, and <code>,</code> (comma) saves the number <code>10</code> right inside its private data slot.</li>
              <li><strong>Right of <code>DOES&gt;</code> (Call time):</strong> Later, whenever anyone calls <code>5 +10</code>, the VM automatically pushes the RAM address of <code>+10</code>'s data slot onto the stack and runs <code>@ +</code> — fetching <code>10</code> and adding it to <code>5</code> to get <code>15</code>!</li>
            </ul>
          </div>

          <p>
            How does the VM pull that off in 3 lines of code? Remember the third codeword type from Chapter 08:
            when a word's codeword is a <strong>positive RAM address</strong> (<code>DODOES</code>), calling that word
            pushes its own data-slot address onto the stack and jumps straight to the shared code after <code>DOES&gt;</code>.
            That means <code>CONSTANT</code> is literally <code>: CONSTANT CREATE , DOES&gt; @ ;</code>, and
            <code>ARRAY</code> is literally <code>: ARRAY CREATE CELLS ALLOT DOES&gt; SWAP CELLS + ;</code>!
          </p>

          <div class="plate" id="plate08">
            <div class="plate-head">
              <span>INTERACTIVE 08 · LIVE <code>CREATE ... DOES&gt;</code> WORKSHOP</span>
              <span id="p8Status" class="probe-readout">Live 64 KB VM</span>
            </div>
            <p class="plate-prompt">
              <strong>Try this:</strong> Press <strong>Run in 64 KB VM</strong> (or add your own <code>50 ADDER +50</code> line!)
              and inspect how <code>+10</code> and <code>+100</code> both share the exact same <code>DODOES</code> runtime pointer while holding different numbers in RAM.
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
              <span class="plate-paradigm">Paradigm: Staged metaprogramming — collapse compile time and runtime to grow your own DSL keywords.</span>
              <button class="btn" data-open-s2="create-does">Inspect Bytes in Stage 2 VM →</button>
            </div>
          </div>
          <p class="chapter-bridge">
            We now have a tiny, self-extending 64 KB computer on the CPU and a 262,144-thread pixel loom on the GPU. What happens when we hand the tiny computer the conductor's baton?
          </p>
        </section>

        <!-- CHAPTER 10 -->
        <section id="ch-10" class="chapter">
          <div class="chapter-num">CHAPTER 10 · HETEROGENEOUS STAGING</div>
          <h2>The Conductor and the Orchestra: CPU Forth Directing the GPU</h2>
          <p>
            There is an awkward truth about graphics cards that every GPU programmer discovers the hard way:
            <strong>GPUs are awful at being in charge.</strong> A GPU can multiply a million floats before you blink,
            but it hates allocating textures, running a one-time setup pass on boot, deciding whether to run 1 or 4
            simulation sub-steps per frame, or swapping buffers in order.
          </p>
          <p>
            That is why every serious modern GPU framework — <strong>PyTorch</strong>, <strong>Halide</strong>,
            <strong>Triton</strong>, and game render graphs — splits the world cleanly into two tiers: a flexible
            <em>host language</em> on the CPU that acts as the conductor, and razor-thin <em>compute kernels</em>
            on the GPU that act as the orchestra.
          </p>

          <div class="callout">
            <div class="callout-title">The Handle Pattern: How 64 KB Commands Megabytes of VRAM</div>
            <p style="margin-bottom:0">
              How can a tiny 64 KB byte array control a multi-megabyte floating-point GPU texture without blowing past
              its memory limit? The exact same way Unix handles gigabyte files or React handles DOM nodes:
              <strong>integer handles</strong>. When Forth runs <code>256 256 PINGPONG: FIELD</code>, our
              <code>CREATE ... DOES&gt;</code> word asks WebGPU to allocate two textures in VRAM and stores just one
              tiny 4-byte integer ID (<code>1</code>) inside our 64 KB dictionary! Every time you type <code>FIELD</code>,
              the VM simply pushes <code>1</code> onto the stack.
            </p>
          </div>

          <h3>Why Loop 4 Times on the CPU Before Drawing Once?</h3>
          <p>
            Consider simulating heat diffusing across a metal plate. Each GPU compute pass looks at a pixel and its
            4 immediate neighbors (up, down, left, right) and averages them — meaning heat can travel at most
            <strong>1 pixel per pass</strong>. If you only run 1 pass per frame, heat crawls like molasses.
          </p>
          <p>
            With Stage 2's host VM, you don't need to rewrite a giant 9×9 shader blur. You simply write a plain Forth
            <code>4 0 DO ... LOOP</code> inside <code>: FRAME</code>! Four times per animation frame, the 64 KB VM
            commands WebGPU to dispatch <code>DIFFUSE</code> and flip the ping-pong buffers — and only <em>after</em>
            all 4 sub-steps finish does it call <code>FIELD PRESENT</code> to draw a single crisp frame to your screen:
          </p>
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
            Even cleaner: remember how Stage 1's Game of Life had to check <code>FRAME 1.0 &lt;</code> on
            <em>every single pixel of every single frame forever</em> just to seed the board on frame 0? With Stage 2
            staging (Preset 04), you compile <strong>two separate GPU kernels</strong> — <code>SEED-BOARD</code> and
            <code>EVOLVE</code> — dispatch <code>SEED-BOARD</code> <em>once</em> at startup, and then let
            <code>: FRAME</code> run pure <code>EVOLVE</code> forever with zero startup branches!
          </p>
          <div class="story-hero-actions" style="margin-top:16px;">
            <button class="btn primary" data-open-s2="staged-heat">Launch Stage 2 · 4-Pass GPU Heat Diffusion →</button>
            <button class="btn" data-open-s2="staged-ca">Launch Stage 2 · Two-Kernel Game of Life →</button>
          </div>
          <p class="chapter-bridge">
            Our tiny CPU computer can now direct entire fleets of GPU passes. Yet inside each GPU pass, one last wall remains: every thread is still completely blind to its neighbors until the frame ends. What happens when we break that silence?
          </p>
        </section>

        <!-- PART III DIVIDER + CHAPTER 11 -->
        <div class="part-divider">PART III · STAGE 3 — WARP-AS-A-STACK (32 LANES TALKING SIDEWAYS)</div>

        <section id="ch-11" class="chapter">
          <div class="chapter-num">CHAPTER 11 · COLLECTIVE PARALLELISM</div>
          <h2>When 32 Stacks Talk Sideways (<code>SHFL-XOR</code> &amp; Butterfly Networks)</h2>
          <p>
            Think back to Stage 1: every pixel's stack was a complete hermit. Pixel 0 and pixel 1 could never hand
            values to each other during a shader pass — they could only leave notes in VRAM for the next frame via
            <code>PX@</code>.
          </p>
          <p>
            Yet inside real GPU silicon, threads don't run completely alone — they march in synchronized squads of
            <strong>32 lanes</strong> called a <strong>warp</strong> (or <em>subgroup</em> in WebGPU). Because all 32
            lanes sit right next to each other on the same processor core, modern GPUs include a hardware crossbar that
            lets lane <code>i</code> <strong>read the top of a neighbor's register stack directly</strong> — in a single
            clock cycle, with zero RAM traffic!
          </p>
          <p>
            In Stage 3, we expose that hardware crossbar as a Forth word called <code>SHFL-XOR ( val mask -- partnerVal )</code>.
            Every lane <code>i</code> exchanges its top-of-stack with lane <code>i ^ mask</code> (bitwise XOR):
          </p>
          <ul class="story-list">
            <li>With <code>mask = 16</code>: lane <code>0 ↔ 16</code>, <code>1 ↔ 17</code>, …, <code>15 ↔ 31</code> swap and add simultaneously (cutting 32 values into 16 pair-sums in <strong>1 step</strong>!).</li>
            <li>With <code>mask = 8</code>, then <code>4</code>, then <code>2</code>, then <code>1</code>: each step doubles how many inputs each lane has summed!</li>
            <li>After just <strong>5 steps</strong> (<code>log₂(32) = 5</code> instead of a 32-iteration JS <code>for</code> loop!), <em>every single one of the 32 lanes</em> holds the grand total <code>1 + 2 + … + 32 = 528</code>!</li>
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
              <strong>Watch 32 numbers sum in 5 hops:</strong> Click the 5 butterfly buttons below (<code>LOAD → 16 → 8 → 4 → 2 → 1</code>).
              Curved arcs show values flying sideways between threads' hardware registers — <strong>vermilion</strong> flows left→right, <strong>cyan</strong> flows right→left!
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
            Collapsing 32 numbers into a single sum is a neat trick — yet in real GPU work you rarely want to throw away the intermediate positions. What happens when every thread needs its own running total, or when you have to sort 32 scrambled numbers without a single <code>if</code> or array write?
          </p>
        </section>

        <!-- CHAPTER 12 -->
        <section id="ch-12" class="chapter">
          <div class="chapter-num">CHAPTER 12 · COLLECTIVE ALGORITHMS WITHOUT RAM</div>
          <h2>Running Totals &amp; Sorting Without Memory (Prefix Scan &amp; Bitonic Sort)</h2>

          <h3>Puzzle 1: How Do You Run <code>array.filter()</code> on a GPU?</h3>
          <p>
            Ask any JavaScript developer to filter an array and they will write <code>items.filter(keep)</code> without
            blinking. Under the hood, JavaScript walks the array one item at a time and calls <code>result.push(x)</code>
            whenever <code>keep(x)</code> is true.
          </p>
          <p>
            Now try doing that across <strong>32 GPU threads running at the exact same instant</strong>. Suppose lanes
            <code>0, 2, 3, 5</code> pass the filter and lanes <code>1, 4</code> fail. Lane <code>5</code> wants to write
            its value into the compacted output array — <strong>but at what index?</strong> It cannot call
            <code>result.push()</code> because 32 threads fighting over one length counter would serialize everything!
            Lane <code>5</code> needs to know <em>how many lanes to its left (<code>0..4</code>) passed the filter</em>.
          </p>
          <p>
            That operation has a legendary name in parallel computing: <strong>Prefix Scan</strong> (running cumulative
            totals). Feed <code>[1, 0, 1, 1, 0, 1]</code> into a prefix scan and you get <code>[1, 1, 2, 3, 3, 4]</code> —
            telling every single passing lane its exact destination index simultaneously, with zero locks!
          </p>
          <p>
            Using Hillis and Steele's algorithm, a 32-lane prefix scan takes just <strong>5 steps</strong> of
            <code>SHFL-UP ( val delta -- leftVal )</code> (pull from <code>lane - delta</code>) combined with
            branchless <code>SELECT</code> so lanes with <code>lane &lt; delta</code> keep their own value untouched:
          </p>
          <pre class="story-code">: SCAN-STEP ( x delta -- x' )
  OVER OVER SHFL-UP      \\ pull running total from (lane - delta)
  ROT DUP ROT +          \\ add it to my own value
  ROT LANE-ID &lt;=         \\ am I at or to the right of delta?
  SELECT ;               \\ branchlessly pick summed vs. untouched!

\\ Run with delta = 1, 2, 4, 8, 16 -> [1, 1, 1...] becomes [1, 2, 3, ..., 32]!</pre>
          <div style="margin-bottom: 24px;">
            <button class="btn" data-open-s3="prefix-scan">Step Through Prefix Scan in Stage 3 (Lab 02) →</button>
          </div>

          <h3>Puzzle 2: Sorting 32 Numbers When You Aren't Allowed to Branch</h3>
          <p>
            Every sorting algorithm taught in job interviews — Quicksort, Mergesort, Timsort — makes
            <em>data-dependent</em> decisions: "if element A is smaller than pivot, jump left; otherwise jump right."
            On a 32-lane lockstep GPU warp, data-dependent jumping causes warp divergence and chaotic RAM traffic.
          </p>
          <p>
            In 1968, computer scientist Ken Batcher invented an astonishing alternative called
            <strong>Bitonic Sort</strong>: a <em>fixed choreography</em> of pairwise swaps that
            <strong>never depends on the input values</strong>. Every lane always exchanges registers with a
            predetermined <code>SHFL-XOR</code> partner, computes both <code>MIN</code> and <code>MAX</code>, and
            uses branchless <code>SELECT</code> to decide whether its position should keep the smaller or larger value.
          </p>
          <p>
            How can fixed blind swaps possibly sort arbitrary numbers? By building alternating up-and-down ramps
            (a <em>bitonic sequence</em> — climbing up, then climbing down like a mountain peak) of size 2, then 4,
            then 8, then 16, and finally merging two opposing 16-lane ramps into one spotless ascending staircase
            <code>[0, 1, 2, …, 31]</code>. All 15 stages run <strong>entirely inside hardware registers</strong> —
            zero RAM allocations, zero loops, zero <code>if</code> statements!
          </p>

          <div class="plate" id="plate10">
            <div class="plate-head">
              <span>INTERACTIVE 10 · LIVE 15-STAGE REGISTER-ONLY BITONIC SORT</span>
              <span id="p10Badge" class="probe-readout"></span>
            </div>
            <p class="plate-prompt">
              <strong>Watch chaos snap into order:</strong> Click through the 5 bitonic merge milestones below
              (<code>Scrambled → 2s → 4s → 8s → 16s → Sorted 0..31</code>). Look at how the bars first form little
              up-and-down mountain peaks (bitonic pairs/quads/halves) before locking into a perfect staircase!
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
            We have summed 32 lanes in 5 hops, scanned running totals without locks, and sorted 32 numbers without touching RAM. One last stop before we close the book: splitting a live signal into frequencies — and confronting the messy reality of 2026 browser support.
          </p>
        </section>

        <!-- CHAPTER 13 -->
        <section id="ch-13" class="chapter">
          <div class="chapter-num">CHAPTER 13 · SIGNALS &amp; SILICON REALITY</div>
          <h2>Splitting Signals in 8 Words — And Why Hardware Crossbars Win</h2>

          <h3>The 8-Word Haar Wavelet (How Compression Sees the World)</h3>
          <p>
            Look at any row of 32 brightness samples from a photo or an audio wave: most neighboring samples are nearly
            identical, except where a sharp edge or drum hit occurs. In 1909, mathematician Alfréd Haar discovered the
            simplest possible way to separate <em>smooth shape</em> from <em>sharp detail</em>: take every adjacent pair
            <code>(a, b)</code> and replace them with their <strong>average</strong> <code>(a + b) / 2</code> and their
            <strong>difference</strong> <code>(b - a) / 2</code>.
          </p>
          <p>
            Wherever the signal is flat, the difference collapses to <code>0</code> — which is why wavelets power
            JPEG2000 image compression and audio analysis. On our 32-lane warp, every adjacent pair
            (<code>0↔1</code>, <code>2↔3</code>, …) is literally <code>1 SHFL-XOR</code> away! Even lanes keep the
            smooth average, odd lanes keep the edge detail — the entire transform is 8 words of Forth:
          </p>
          <pre class="story-code">: HAAR ( x -- coeff )
  DUP 1 SHFL-XOR         \\ exchange with my immediate neighbor (lane XOR 1)
  OVER OVER + 0.5 *      \\ smooth average: (a + b) * 0.5
  -ROT - 0.5 *           \\ sharp edge detail: (b - a) * 0.5
  LANE-ID 1 BIT-AND 0 &gt;  \\ am I an odd lane?
  SELECT ;               \\ even lanes keep avg, odd lanes keep detail!</pre>
          <div style="margin-bottom: 24px;">
            <button class="btn" data-open-s3="haar-wavelet">Inspect Haar Wavelet in Stage 3 (Lab 04) →</button>
          </div>

          <h3>Silicon Reality: Native <code>subgroups</code> vs. Portable Shared Memory</h3>
          <p>
            There is one catch we should be completely honest about. Hardware warp shuffles
            (<code>enable subgroups;</code> in WGSL) are shipped by default in <strong>Chrome &amp; Edge</strong>,
            but remain experimental or absent in stable <strong>Safari &amp; Firefox</strong>.
          </p>
          <p>
            Rather than locking half the web out — or abandoning real hardware shuffles — Stage 3 compiles every
            Warp-Forth program into <strong>both WGSL backends simultaneously</strong>. Look at the exact code Kerkis
            emits for a single <code>16 SHFL-XOR</code> word on each backend:
          </p>

          <div class="compare-grid">
            <div class="compare-box compare-good">
              <div class="p1-label">Native Subgroups (Chrome / Edge · 1 Cycle)</div>
              <pre class="story-code">let t2: f32 = subgroupShuffleXor(t0, 16u);</pre>
            </div>
            <div class="compare-box">
              <div class="p1-label">Portable Fallback (All WebGPU Browsers)</div>
              <pre class="story-code">wg_scratch[lane] = t0;
workgroupBarrier();
let t2: f32 = wg_scratch[lane ^ 16u];
workgroupBarrier();</pre>
            </div>
          </div>

          <p>
            That comparison makes the hardware trade-off viscerally clear: without subgroups, every single shuffle has
            to spill to on-chip workgroup RAM and stall all 32 threads at two synchronization barriers. With subgroups,
            values jump straight across hardware registers in one line. When you open <strong>Stage 3</strong> on Chrome
            and hit <strong>Run 65k GPU Bench</strong>, Kerkis dispatches <em>both</em> shaders across 65,536 threads,
            verifies that both match our 32-lane CPU simulator (<code>✓</code>), and prints their real microsecond timings side by side!
          </p>
        </section>

        <!-- EPILOGUE -->
        <section id="epilogue" class="chapter epilogue">
          <div class="chapter-num">EPILOGUE · THE LOOM COMPLETED</div>
          <h2>What Removing Every Escape Hatch Taught Us</h2>
          <p>
            Step back and look at the machine we just wove together — and why this instrument is called
            <strong>Kerkis (<em>κερκίς</em>)</strong>:
          </p>
          <ul class="story-list">
            <li>The <strong>vertical warp threads</strong> are the 262,144 pixels of Stage 1 and the 32 synchronized silicon lanes of Stage 3 — marching downward in parallel, never drifting out of step.</li>
            <li>The <strong>horizontal shuttle</strong> is Forth itself: a tiny stack sliding cleanly left to right across space-delimited words, and our 64 KB <code>LINT-64</code> computer directing multi-pass shaders in Stage 2.</li>
          </ul>
          <p>
            You will probably never ship a production SaaS app in Forth — and you don't need to. The real reward of
            spending a weekend inside a restrictive virtual machine is what stays in your head when you return to
            TypeScript, Rust, or Python: you start seeing <strong>composition</strong> instead of temporary-variable
            clutter, <strong>symbolic evaluation</strong> instead of mysterious compilers, <strong>branchless dataflow</strong>
            instead of nested conditionals, <strong>immutable state transitions</strong> instead of tangled mutation,
            and <strong>collective parallel primitives</strong> instead of locks.
          </p>
          <p>
            The monograph ends here — the lab is yours. Pick any of the three instruments below, break the code on
            purpose, scrub the stack, rewind RAM, and watch what happens:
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

    const clearDemoTimer = () => {
      if (demoTimer !== null) {
        window.clearInterval(demoTimer);
        demoTimer = null;
      }
    };

    const renderP1 = () => {
      p1Code.textContent = p1Tokens.length
        ? p1Tokens.join(" ")
        : "(empty — click buttons above or press Play Demo)";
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
        p1Hint.textContent = "Done! PX! popped the color card, painted the pixel, and left a clean empty stack.";
      } else if (stack.length === 3 && stack.every((v) => v.type === "f32")) {
        p1Hint.textContent = "Step 2: Three floats are ready on the stack — click RGB to pack them into one color!";
      } else if (stack.length === 1 && stack[0].type === "vec4f") {
        p1Hint.textContent = "Step 3: Color packed as vec4f — click PX! to store it into the pixel!";
      } else {
        p1Hint.textContent = `Stack depth: ${stack.length}. Try pushing 3 floats → RGB → PX!.`;
      }
    };

    container.querySelectorAll<HTMLElement>("[data-push]").forEach((btn) => {
      btn.addEventListener("click", () => {
        clearDemoTimer();
        p1Tokens.push(btn.dataset.push!);
        renderP1();
      });
    });
    container.querySelector("#p1Reset")!.addEventListener("click", () => {
      clearDemoTimer();
      p1Tokens.length = 0;
      renderP1();
    });
    container.querySelector("#p1Demo")!.addEventListener("click", () => {
      clearDemoTimer();
      p1Tokens.length = 0;
      renderP1();
      const seq = ["0.94", "0.30", "0.16", "RGB", "PX!"];
      let idx = 0;
      demoTimer = window.setInterval(() => {
        if (idx >= seq.length) {
          clearDemoTimer();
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
    const p3Narrator = container.querySelector("#p3Narrator") as HTMLElement;
    const p3ZeroBanner = container.querySelector("#p3ZeroBanner") as HTMLElement;
    let p3Step = 3; // Land directly on DUP

    const p3Descriptions = [
      "Push this pixel's horizontal coordinate X (0.75). WGSL creates read-only `t0 = uv.x`.",
      "Push 0.5 so we can measure distance from the canvas center (0.5, 0.5).",
      "Pop 0.5 and 0.75, subtract them (0.75 - 0.5 = 0.25) → horizontal offset `dx`.",
      "AHA MOMENT! `DUP` clones `t2` on the compile-time stack — look right: ZERO new GPU lines were emitted!",
      "Pop both copies of `t2` and multiply (`0.25 * 0.25 = 0.0625`). Notice WGSL simply writes `(t2 * t2)`!",
      "Now push this pixel's vertical coordinate Y (0.25).",
      "Push 0.5 so we can shift Y relative to the center.",
      "Subtract: `0.25 - 0.5 = -0.25` → vertical offset `dy`.",
      "Zero-cost `DUP` again! Clones `t6` in JS so `*` can square it with zero extra GPU instructions.",
      "Multiply `t6 * t6` (`-0.25 * -0.25 = 0.0625`) → `dy²`.",
      "Add `dx² + dy²` (`0.0625 + 0.0625 = 0.125`).",
      "Square root gives exact radial distance from center: `√0.125 ≈ 0.354`.",
      "Zero-cost `DUP`: copy distance once (for Green channel) — 0 WGSL lines emitted.",
      "Zero-cost `DUP` again: copy distance a third time (for Blue channel) — still 0 WGSL lines!",
      "`RGB` pops all 3 copies of `t9` and packs them into one grayscale color card `vec4f(t9, t9, t9, 1.0)`.",
      "`PX!` pops the color card and writes it to the output pixel via `textureStore`, emptying the stack!",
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

      p3TokensEl.querySelectorAll(".tok-pill").forEach((el, idx) => {
        el.classList.toggle("active", idx === clamped);
      });

      if (step.opKind === "stack" && step.emittedLines.length === 0) {
        p3ZeroBanner.style.display = "block";
        p3ZeroBanner.textContent = `${step.token.raw} emitted 0 GPU instructions — it only duplicated the SSA register name inside the compiler!`;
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

    const p4Handle = wireLiveEditor("#p4Canvas", "#p4Editor", "#p4Status", "#p4OpenWb", "factoring-words", lesson4.code, 96);
    const p5Handle = wireLiveEditor("#p5Canvas", "#p5Editor", "#p5Status", "#p5OpenWb", "branchless-geometry", lesson5.code, 96);
    const p6Handle = wireLiveEditor("#p6Canvas", "#p6Editor", null, "#p6OpenWb", "game-of-life", lesson7.code, 84);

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
    const p6Presets: Record<string, string> = {
      gol: lesson7.code,
      trails: lesson6.code,
    };
    container.querySelectorAll<HTMLElement>("[data-p6-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = p6Presets[btn.dataset.p6Preset!];
        if (!next) return;
        p6Editor.value = next;
        p6Handle.engine.setSource(next);
        p6Handle.engine.clear();
        p6Handle.frame = 0;
        p6Handle.time = 0;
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
    container.querySelector("#p6Reset")!.addEventListener("click", () => {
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
      p7History.push("⏪ Restored all 64 KB via ram.slice() — DOUBLE & QUAD vanished from RAM!");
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
      const dodoesWords = vm
        .inspectDictionary()
        .filter((e) => e.kind === "DODOES")
        .slice(0, 4)
        .map(
          (e) =>
            `${e.name}: codeword=0x${e.codeword.toString(16).toUpperCase()} (DODOES), data=[${e.paramCells[0] ?? 0}]`,
        );
      p8Out.textContent = `Printed: ${res.output.trim() || "(nothing printed)"}\n\nDODOES words in 64 KB RAM:\n${dodoesWords.join("\n") || "(none defined)"}`;
    };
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
        text: "Starting state: all 32 GPU threads load their own input number (Lane 0 = 1, Lane 1 = 2, …, Lane 31 = 32).",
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
              ? `Step 1 (mask 16): Lane 0 ↔ Lane 16, Lane 1 ↔ Lane 17… swap values across 16 lanes in 1 register clock cycle!`
              : m === 1
                ? `Step 5 (mask 1): Adjacent lanes 0↔1, 2↔3… swap their 16-lane halves — after adding, EVERY lane holds the grand total 528!`
                : `Step ${maskIdx} (mask ${m}): Every lane exchanges partial sums with (lane XOR ${m}), doubling the reduction span in 1 cycle!`,
        });
      }
    });
    const finalPlusIdx = p9Sim.steps.map((s) => s.word).lastIndexOf("+");
    if (finalPlusIdx >= 0) {
      p9Landmarks.push({
        label: "Done · All = 528",
        stepIdx: finalPlusIdx,
        text: "Finished in just 5 steps (log₂ 32 = 5)! Every single one of the 32 threads now has 528 on top of its stack — zero loops, zero RAM!",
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
            ? "grand total = 528 on all 32 lanes"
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
          ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="11" font-family="monospace">Click XOR 16 / XOR 8 / XOR 4 / XOR 2 / XOR 1 above to see cross-lane butterfly arcs!</text>`}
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
        text: "Starting chaos: 32 shuffled numbers (0..31) sitting in 32 separate thread registers. Zero RAM arrays will be touched.",
      },
      {
        label: "1 · Pairs (2s)",
        valStepIdx: bcasEnds[0] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[0] ?? -1,
        text: "After stage 1 (k=2, j=1): adjacent pairs form alternating up-and-down ramps (2-element bitonic peaks)!",
      },
      {
        label: "2 · Quads (4s)",
        valStepIdx: bcasEnds[2] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[1] ?? -1,
        text: "After 3 stages (k=4): groups of 4 lanes alternate ascending, descending, ascending, descending — tiny mountains!",
      },
      {
        label: "3 · Octets (8s)",
        valStepIdx: bcasEnds[5] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[3] ?? -1,
        text: "After 6 stages (k=8): four clean 8-lane slopes appear — up, down, up, down — ready to merge across 8 lanes.",
      },
      {
        label: "4 · Halves (16s)",
        valStepIdx: bcasEnds[9] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[6] ?? -1,
        text: "After 10 stages (k=16): look at the giant single mountain peak! Lanes 0..15 climb UP, lanes 16..31 descend DOWN — one full 32-lane bitonic sequence!",
      },
      {
        label: "5 · Sorted 0..31",
        valStepIdx: bcasEnds[14] ?? p10LoadIdx,
        arcStepIdx: bcasShuffles[10] ?? -1,
        text: "After all 15 stages (k=32): the mountain collapses into a spotless ascending staircase [0, 1, 2, …, 31] purely inside GPU registers!",
      },
    ];

    let p10Active = 4; // Start on the dramatic "giant mountain peak (Halves 16s)" so clicking "Sorted 0..31" gives an instant thrill!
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
          ${arcPaths || `<text x="${svgW / 2}" y="${svgH / 2}" text-anchor="middle" fill="#656c78" font-size="11" font-family="monospace">Click stages 1 → 5 above to watch bitonic peaks form and snap into [0..31]!</text>`}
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
