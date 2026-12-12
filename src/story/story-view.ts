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
        <!-- PROLOGUE / HERO -->
        <header class="story-hero">
          <div class="story-kicker">STAGE 1 MONOGRAPH · A GENTLE GUIDE TO FORTH, STACK MACHINES &amp; GPU COMPUTE</div>
          <h1 class="story-title">Kerkis <span class="story-greek">κερκίς</span></h1>
          <p class="story-subtitle">
            What happens when you take away local variables, garbage collection, objects, and
            <code>if</code> statements — and run a tiny 1970s stack machine across 262,144 GPU threads at once?
          </p>
          <p class="story-lead">
            In ancient Greek, a <em>kerkis</em> is the shuttle slid across vertical warp threads on a loom.
            This page is a calm, zero-prerequisites study monograph: we start from <em>"I have never heard of Forth
            or a stack machine"</em> and build step by step to a live cellular automaton running on your graphics card.
            Every demo on this page is real and interactive — and you can jump into the full 4-pane
            <strong>Workbench</strong> whenever you want to take the controls.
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
            If you have never heard of <strong>Forth</strong>, you are in good company. It was invented around 1970
            by astronomer and programmer Charles "Chuck" Moore to steer giant radio telescopes at Kitt Peak.
            His computers had only a few kilobytes of memory — far too small for a conventional operating system,
            compiler, and debugger. So he designed a language so radically minimal that the entire compiler,
            interpreter, and runtime could fit in a couple thousand bytes.
          </p>
          <p>
            Despite its age, Forth's DNA is everywhere in modern computing. It flew on NASA deep-space missions
            (including the Rosetta/Philae comet lander), booted Sun workstations and PowerPC Macs via Open Firmware,
            and directly inspired <strong>PostScript</strong> (the language inside laser printers and PDFs).
            More importantly, its execution model — the <strong>stack machine</strong> — powers
            <strong>WebAssembly</strong>, the <strong>Java Virtual Machine (JVM)</strong>,
            <strong>Python's bytecode VM</strong>, and <strong>Bitcoin Script</strong>.
          </p>

          <div class="callout">
            <div class="callout-title">The Core Mental Model: Plates vs. Mailboxes</div>
            <p>
              Most languages you use today (JavaScript, Python, Rust, C) feel like a wall of
              <strong>labeled mailboxes</strong>: you put numbers into named boxes (<code>let a = 3; let b = 4;</code>)
              and reach into whichever box you want by name.
            </p>
            <p style="margin-bottom:0">
              A <strong>stack machine</strong> throws away the mailboxes. Instead, imagine a spring-loaded
              <strong>cafeteria plate dispenser</strong>. There are only two moves:
              <strong>PUSH</strong> a new value onto the very top, or <strong>POP</strong> the top value(s) off.
              You never name intermediate results — they just sit in order on top of the pile, waiting for the next operation.
            </p>
          </div>

          <h3>Why Put the Operator at the End?</h3>
          <p>
            In school math, you write <code>(3 + 4) * 2</code>. Notice how much hidden machinery that requires:
            your brain (and a parser) has to know that <code>*</code> binds tighter than <code>+</code>,
            and you need parentheses <code>( )</code> to override that rule.
          </p>
          <p>
            On a stack machine, you put the numbers down <em>first</em> and then name the operation that consumes them:
            <code>3 4 + 2 *</code>. This is called <strong>Reverse Polish Notation (RPN)</strong> or
            <strong>postfix</strong> notation. There are <em>no parentheses</em> and <em>no precedence rules</em> —
            you just read left to right, one token at a time:
          </p>

          <div class="trace-table">
            <div class="trace-row trace-head">
              <span>Token</span>
              <span>What the VM does</span>
              <span>Stack (top is rightmost)</span>
            </div>
            <div class="trace-row">
              <code>3</code>
              <span>It's a number → push 3 onto the stack</span>
              <code>[ 3 ]</code>
            </div>
            <div class="trace-row">
              <code>4</code>
              <span>It's a number → push 4 on top of 3</span>
              <code>[ 3, 4 ]</code>
            </div>
            <div class="trace-row">
              <code>+</code>
              <span>Pop top two (4 and 3), add them, push 7</span>
              <code>[ 7 ]</code>
            </div>
            <div class="trace-row">
              <code>2</code>
              <span>Push 2 on top of 7</span>
              <code>[ 7, 2 ]</code>
            </div>
            <div class="trace-row">
              <code>*</code>
              <span>Pop top two (2 and 7), multiply, push 14</span>
              <code>[ 14 ]</code>
            </div>
          </div>

          <h3>The Entire Syntax of Forth Fits on Four Lines</h3>
          <ul class="story-list">
            <li><strong>Rule 1 — Spaces separate everything:</strong> No commas, no argument parentheses, no semicolons between statements. Just words separated by spaces or newlines.</li>
            <li><strong>Rule 2 — Strictly left to right:</strong> Every word runs the instant the reader reaches it. No precedence tables to memorize.</li>
            <li><strong>Rule 3 — Comments:</strong> <code>\\</code> comments out the rest of a line. <code>( ... )</code> is an inline comment.</li>
            <li><strong>Rule 4 — Stack-effect notation:</strong> Forth programmers document every word as <code>( before -- after )</code>, with the <strong>rightmost</strong> item on top of the stack. For instance, <code>- ( a b -- a-b )</code> pops <code>b</code> (top) and <code>a</code> (underneath), then pushes <code>a - b</code>.</li>
          </ul>
          <p>
            Why study such a restrictive machine today? Because in a mainstream language, whenever a problem gets tricky,
            you reach for an escape hatch — allocate an object, add a local variable, throw in an <code>if</code>.
            Stripping away those escape hatches forces a handful of deep paradigms into the open:
            <strong>point-free composition</strong>, <strong>symbolic compilation</strong>,
            <strong>branchless algebra</strong>, and <strong>data-parallel thinking</strong>.
          </p>
        </section>

        <!-- CHAPTER 01 -->
        <section id="ch-01" class="chapter">
          <div class="chapter-num">CHAPTER 01 · YOUR FIRST WORDS</div>
          <h2>Painting a Single Pixel With the Stack</h2>
          <p>
            Instead of printing boring numbers to a terminal, Kerkis hooks Forth up to color and pixels.
            To paint a pixel, we introduce just two words:
          </p>
          <ul class="story-list">
            <li><code>RGB ( r g b -- color )</code> — pops three numbers between <code>0.0</code> (dark) and <code>1.0</code> (full brightness) for Red, Green, and Blue, and packs them into a single <code>vec4f</code> color card.</li>
            <li><code>PX! ( color -- )</code> — the exclamation mark <code>!</code> in Forth traditionally means <em>"store"</em>. <code>PX!</code> pops one color card off the stack and stores it into the output pixel, leaving the stack empty.</li>
          </ul>
          <p>
            Try it yourself below. Click buttons one by one — or press <strong>Play Demo</strong> to watch a complete
            5-word program run in slow motion. Notice that if you click <code>RGB</code> before there are 3 numbers
            on the stack, the machine catches the <strong>stack underflow</strong> immediately.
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
              Suggested first sequence: click <code>0.94</code> → <code>0.30</code> → <code>0.16</code> → <code>RGB</code> → <code>PX!</code>.
              Watch the stack grow upward, collapse into one color card, then empty into the pixel.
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
              <span class="plate-paradigm">Paradigm: Concatenative composition — putting <code>A</code> next to <code>B</code> feeds <code>A</code>'s outputs directly into <code>B</code>'s inputs.</span>
              <button class="btn" data-open-wb="rpn-basics">Open in Workbench →</button>
            </div>
          </div>
        </section>

        <!-- CHAPTER 02 -->
        <section id="ch-02" class="chapter">
          <div class="chapter-num">CHAPTER 02 · MASSIVE PARALLELISM</div>
          <h2>One Tiny Program, 262,144 Private Stacks</h2>
          <p>
            A CPU has a handful of very fast cores (say 8 to 16) built to execute complicated, branching logic
            one task at a time. A <strong>GPU</strong> makes the opposite trade: it packs thousands of tiny, simple
            execution lanes designed to run the <strong>exact same short program simultaneously</strong> on thousands
            of pieces of data. This model is called <strong>SIMT</strong> (<em>Single Instruction, Multiple Threads</em>).
          </p>
          <p>
            Imagine pinning a single 4-line Forth recipe card to the wall of a kitchen with 262,144 cooks —
            one cook for every pixel on a 512×512 canvas. Every cook has their own private stack and starts with
            three built-in words that tell them <em>where</em> and <em>when</em> they are:
          </p>
          <ul class="story-list">
            <li><code>X ( -- f32 )</code> — horizontal position across the canvas, normalized from <code>0.0</code> (left edge) to <code>1.0</code> (right edge). Using <code>0..1</code> instead of raw pixel counts keeps your math independent of screen resolution.</li>
            <li><code>Y ( -- f32 )</code> — vertical position from <code>0.0</code> (top edge) to <code>1.0</code> (bottom edge).</li>
            <li><code>T ( -- f32 )</code> — elapsed time in seconds, shared by every pixel so the whole image animates in sync.</li>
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
            <div class="callout-title">The Compiler Twist: Why DUP and SWAP Cost Zero GPU Instructions</div>
            <p>
              You might assume that shuffling a stack on a GPU would be slow. If we simulated a stack array in GPU
              memory at runtime, it <em>would</em> be! Instead, Kerkis uses a classic compiler technique called
              <strong>symbolic execution</strong> (or partial evaluation).
            </p>
            <p style="margin-bottom:0">
              At compile time in JavaScript, Kerkis runs the exact same stack machine — except instead of pushing
              numbers like <code>0.25</code>, it pushes <strong>symbolic SSA names</strong> (<em>Static Single Assignment</em>:
              each new computation gets one fresh read-only name <code>t0</code>, <code>t1</code>, <code>t2</code>…).
              When the compiler hits <code>DUP</code>, it simply pushes the existing name <code>t2</code> a second time
              in JS without emitting a single character of GPU shader code. The next <code>*</code> sees
              <code>[ t2, t2 ]</code> and emits <code>let t3: f32 = (t2 * t2);</code> straight into GPU hardware registers.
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
            <li><code>SELECT ( falseVal trueVal cond -- val )</code> — pops a boolean and picks between two values in a single hardware instruction (note the order: <em>false</em> first, <em>true</em> second, matching WGSL's <code>select(f, t, cond)</code>).</li>
            <li><code>SMOOTHSTEP ( edge0 edge1 x -- s )</code> — produces a silky S-curve ramp from <code>0.0</code> to <code>1.0</code> between two thresholds, giving crisp anti-aliased edges without jagged pixels.</li>
            <li><code>MIX ( a b t -- val )</code> — linearly blends between two numbers or two colors (<code>a</code> when <code>t=0</code>, <code>b</code> when <code>t=1</code>).</li>
          </ul>
          <p>
            In the live demo below, <code>TILE</code> folds space into an 8×8 checkerboard using <code>FLOOR</code> and
            <code>2.0 MOD</code>, <code>RING</code> carves a smooth pulsing circle using a Signed Distance Field (SDF),
            and <code>SELECT</code> + <code>MIX</code> composite them with <strong>zero <code>IF</code> statements</strong>:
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
            The classic GPU solution is <strong>ping-pong double buffering</strong>: we allocate <em>two</em> textures
            in VRAM (<code>texA</code> and <code>texB</code>). On even frames, every thread reads from <code>texA</code>
            using <code>PX@ ( ix iy -- color )</code> (<code>@</code> in Forth means <em>"fetch"</em>) and writes its
            new state into <code>texB</code> using <code>PX!</code>. On odd frames, they swap roles.
            Out-of-bounds coordinates wrap toroidally (<code>-1</code> wraps to the far edge), so gliders fly off the
            right side and reappear on the left.
          </p>
          <p>
            Notice what this turns the entire program into: a pure mathematical state transition
            <code>S<sub>t+1</sub> = F(S<sub>t</sub>)</code>. Below is all of Conway's Game of Life in ~20 lines of
            branchless Forth. <strong>Click and drag on the canvas to paint live cells!</strong>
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
              <div class="arch-tag">1 · FRONTEND</div>
              <strong>Forth Source → Tokenizer</strong>
              <span>Splits whitespace-delimited words, skips <code>\\</code> &amp; <code>( )</code> comments, records exact character spans &amp; <code>: NAME ... ;</code> definitions.</span>
            </div>
            <div class="arch-arrow">↓ splits into two lockstep evaluators ↓</div>
            <div class="arch-split">
              <div class="arch-stage arch-gpu">
                <div class="arch-tag">2A · WORKBENCH FAST PATH (GPU)</div>
                <strong>Symbolic Stack Compiler → WGSL</strong>
                <span>Runs the Forth stack over <em>typed SSA names</em> (<code>t0: f32</code>, <code>t4: vec4f</code>). Stack ops (<code>DUP</code>/<code>SWAP</code>) vanish with 0 lines emitted. Inlines user words, verifies stack balance, and emits a WebGPU <code>@compute</code> shader.</span>
                <div class="arch-sub">↓ ~1–2 ms hot compile</div>
                <strong>WebGPU Ping-Pong Engine (512² @ 120 fps)</strong>
                <span>Dispatches <code>64×64</code> workgroups of <code>8×8</code> threads across two <code>rgba16float</code> VRAM storage textures (<code>texA ↔ texB</code>), then blits the latest frame with a 3-vertex fullscreen triangle. Optional <code>GPUQuerySet</code> timestamps measure real hardware pass time in <code>µs</code>.</span>
              </div>
              <div class="arch-stage arch-cpu">
                <div class="arch-tag">2B · PROBE &amp; STORY PATH (CPU)</div>
                <strong>Concrete Single-Pixel Interpreter</strong>
                <span>Mirrors the exact same Forth word semantics in pure TypeScript — evaluating real floating-point numbers and RGBA vectors for <em>one</em> probed pixel <code>(ix, iy)</code> so you can scrub every token with zero GPU readback stalls.</span>
                <div class="arch-sub">↓ also powers Story micro-plates</div>
                <strong>Viewport-Gated Story Plates (96²)</strong>
                <span>Inline demos in this Story run on tiny Canvas2D buffers paused automatically by <code>IntersectionObserver</code> when scrolled off-screen — keeping page load instant and working even on browsers without WebGPU.</span>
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

        <!-- EPILOGUE -->
        <section class="chapter epilogue">
          <div class="chapter-num">ROADMAP · BEYOND STAGE 1</div>
          <h2>Where the Rabbit Hole Goes Next</h2>
          <p>
            Stage 1 teaches Forth expressions, factoring, symbolic compilation, branchless math, and ping-pong state.
            Stages 2 and 3 take the same restrictive-VM philosophy deeper into systems and parallel algorithms:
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
          <div class="story-hero-actions" style="margin-top: 22px;">
            <button id="epilogueOpenWb" class="btn primary">Launch Full Workbench →</button>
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
    const p3ZeroBanner = container.querySelector("#p3ZeroBanner") as HTMLElement;
    let p3Step = 3; // Land directly on DUP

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

    wireLiveEditor("#p4Canvas", "#p4Editor", "#p4Status", "#p4OpenWb", "factoring-words", lesson4.code, 96);
    wireLiveEditor("#p5Canvas", "#p5Editor", "#p5Status", "#p5OpenWb", "branchless-geometry", lesson5.code, 96);
    const p6Handle = wireLiveEditor("#p6Canvas", "#p6Editor", null, "#p6OpenWb", "game-of-life", lesson7.code, 84);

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
