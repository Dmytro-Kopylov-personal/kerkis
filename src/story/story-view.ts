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
  onOpenStage?: (mode: "stage2" | "stage3") => void,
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
          <div class="story-kicker">STAGE 1 MONOGRAPH · FOR WEB DEVELOPERS CURIOUS ABOUT STACK MACHINES &amp; GPUS</div>
          <h1 class="story-title">Kerkis <span class="story-greek">κερκίς</span></h1>
          <p class="story-subtitle">
            What happens when you throw away <code>let</code>, objects, garbage collection, and
            <code>if</code> statements — and run a tiny 1970s language on 262,144 graphics-card threads at once?
          </p>
          <p class="story-lead">
            In ancient Greek, a <em>kerkis</em> is the wooden shuttle slid across vertical warp threads on a loom.
            This page is a friendly, zero-jargon interactive walkthrough: if you know basic JavaScript and CSS,
            you already know enough to follow every single line. We start from <em>"I have never heard of Forth,
            stack machines, or GPU shaders"</em> and work up to a live Game of Life running on your graphics card.
          </p>
          <div class="story-hero-actions">
            <a href="#ch-00" class="btn primary">Start From Zero (Ch. 00) ↓</a>
            <button id="heroOpenWb" class="btn">Skip straight to Workbench →</button>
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
        </section>

        <!-- CHAPTER 07: UNDER THE HOOD / ARCHITECTURE -->
        <section id="ch-07" class="chapter">
          <div class="chapter-num">CHAPTER 07 · UNDER THE HOOD</div>
          <h2>What Is Actually Driving These Demos?</h2>
          <p>
            A good study instrument shouldn't hide its own machinery behind magic curtains. Here is the exact
            architecture running inside your browser tab right now — zero servers, zero dependencies, ~28 KB of TypeScript:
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

        <!-- CHAPTER 08: DEEP DIVE INTO STAGES 2 & 3 -->
        <section id="ch-08" class="chapter epilogue">
          <div class="chapter-num">CHAPTER 08 · WHAT COMES NEXT</div>
          <h2>Going Deeper Down the Machine: Stages 2 &amp; 3</h2>
          <p>
            Stage 1 gives you the feel of Forth's stack, symbolic compilation, branchless math, and GPU ping-pong
            state. Yet we deliberately hid two huge, mind-bending ideas for later so your brain doesn't melt on day one.
            Here is what Stages 2 and 3 unlock — in plain developer terms:
          </p>

          <div class="deep-stage-card">
            <div class="roadmap-tag">STAGE 2 · LIVE NOW · RAM &amp; METAPROGRAMMING ("A TINY COMPUTER IN ONE ARRAYBUFFER")</div>
            <h3>Why Stage 1 Isn't the Whole Story of Forth</h3>
            <p>
              In Stage 1, <strong>TypeScript</strong> was still doing the compiling for you behind the scenes.
              That teaches Forth expressions, but it hides Forth's wildest superpower: <strong>a real Forth VM can
              inspect, rewrite, and extend its own compiler at runtime</strong> — using nothing more than one flat
              <code>64 KB ArrayBuffer</code> (literally <code>new Uint8Array(65536)</code>, with zero JS objects and
              zero garbage collection!).
            </p>
            <p>
              Think of that single 64 KB buffer as a miniature physical computer:
            </p>
            <div class="mem-strip-diagram">
              <div class="mem-seg mem-sys"><span>0x0000</span><strong>SysVars</strong></div>
              <div class="mem-seg mem-dict"><span>0x0100 ↑</span><strong>Dictionary (Words &amp; Code)</strong></div>
              <div class="mem-seg mem-free"><span>···</span><strong>Free RAM</strong></div>
              <div class="mem-seg mem-sp"><span>↓ 0xE000</span><strong>Data Stack</strong></div>
              <div class="mem-seg mem-rp"><span>↓ 0xF000</span><strong>Return Stack</strong></div>
            </div>
            <p>
              Inside that RAM, every word you define is just a tiny linked-list entry containing a list of integer
              addresses pointing to other words — executed by a 10-line <code>while</code> loop (called
              <em>Indirect Threaded Code</em>). Even better, with just ~25 built-in JS primitives, words like
              <code>IF</code>, <code>ELSE</code>, <code>THEN</code>, <code>VARIABLE</code>, and
              <code>CREATE ... DOES&gt;</code> are <strong>written in Forth itself</strong> — letting you invent brand-new
              language keywords on the fly, like writing your own <code>class</code> or <code>struct</code> keyword in 3 lines.
            </p>
            <p>
              <strong>How Stage 2 connects to WebGPU (Heterogeneous Staging):</strong> Instead of forcing messy loops
              and resource setup onto the GPU, the CPU Forth VM becomes the <em>stage director</em> — allocating
              textures, compiling GPU kernels inside <code>KERNEL: ... ;KERNEL</code>, and driving multi-pass
              simulations (like 4-pass fluid diffusion or reaction-diffusion) right from Forth:
            </p>
            <pre class="story-code">512 512 PINGPONG: FIELD    \\ Host Forth allocates two GPU textures!

KERNEL: DIFFUSE            \\ Compiles body into a fast WebGPU shader
  IX IY     FIELD PX@  0.20 *
  IX 1 + IY FIELD PX@  0.20 * +
  IX 1 - IY FIELD PX@  0.20 * +
  IX IY 1 + FIELD PX@  0.20 * +
  IX IY 1 - FIELD PX@  0.20 * +
  FIELD PX! ;KERNEL

: FRAME                    \\ Host Forth runs 4 GPU passes per screen frame
  4 0 DO  DIFFUSE FIELD DISPATCH  FIELD SWAP-BUFFERS  LOOP
  FIELD PRESENT ;</pre>
            <p>
              <strong>The visual payoff:</strong> Because the entire computer lives in one 64 KB byte array, saving a
              snapshot is literally <code>ram.slice()</code>. Stage 2 gives you a live <strong>64 KB RAM bar</strong>,
              a clickable Dictionary byte decoder, a live REPL, and instant <strong>time-travel rewind</strong>.
            </p>
            <button id="openStage2Btn" class="btn primary">Launch Stage 2 · 64 KB RAM VM →</button>
          </div>

          <div class="deep-stage-card">
            <div class="roadmap-tag">STAGE 3 · LIVE NOW · LANES &amp; COLLECTIVES ("WHEN 32 STACKS TALK SIDEWAYS")</div>
            <h3>Breaking Out of Isolated Pixels</h3>
            <p>
              In Stage 1, every pixel is a hermit: pixel 0 and pixel 1 cannot share values directly during a frame
              (they have to wait until next frame and read via <code>PX@</code>).
            </p>
            <p>
              Modern GPUs have a secret superpower exposed in WebGPU's <code>subgroups</code> extension:
              the 32 neighboring threads marching together in a warp can <strong>pass the top of their stack sideways
              directly into a neighbor's hardware register</strong> — in a single clock cycle, without touching RAM at all!
            </p>
            <p>
              Imagine 32 workers standing in a line, each holding one number on top of their stack. If everyone runs
              <code>16 SHFL-XOR +</code>, worker 0 swaps with worker 16, worker 1 swaps with worker 17, and everyone adds
              their pair simultaneously. Repeat with distances <code>8</code>, <code>4</code>, <code>2</code>, and
              <code>1</code> — and all 32 numbers are summed in just <strong>5 steps instead of 32</strong>:
            </p>
            <pre class="story-code">: BUTTERFLY-ADD ( x dist -- x' )  OVER SWAP SHFL-XOR + ;

: WARP-SUM ( x -- total )
  16 BUTTERFLY-ADD   8 BUTTERFLY-ADD   4 BUTTERFLY-ADD
   2 BUTTERFLY-ADD   1 BUTTERFLY-ADD ;</pre>
            <p>
              <strong>What you'll learn &amp; visualize:</strong> Stage 3 rotates our vertical single-pixel stack into a
              <strong>32-lane horizontal warp grid</strong> with animated butterfly arcs — turning four classic parallel
              algorithms (<strong>Sum Reduction</strong>, <strong>Prefix Scan</strong>, <strong>Bitonic Sort</strong>,
              and <strong>1D Haar Wavelet</strong>) into tiny Forth one-liners, with a live 65k-lane GPU benchmark!
            </p>
            <button id="openStage3Btn" class="btn primary">Launch Stage 3 · Warp-as-a-Stack →</button>
          </div>

          <div class="story-hero-actions" style="margin-top: 24px;">
            <button id="epilogueOpenWb" class="btn primary">Launch Full Stage 1 Workbench →</button>
            <a href="#ch-00" class="btn">Back to Top ↑</a>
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
    container.querySelector("#openStage2Btn")?.addEventListener("click", () => onOpenStage?.("stage2"));
    container.querySelector("#openStage3Btn")?.addEventListener("click", () => onOpenStage?.("stage3"));
    container.querySelectorAll<HTMLElement>("[data-open-wb]").forEach((btn) => {
      btn.addEventListener("click", () => onOpenWorkbench(btn.dataset.openWb!));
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
      });
    });

    const p5Editor = container.querySelector("#p5Editor") as HTMLTextAreaElement;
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
