export interface Lesson {
  id: string;
  num: string;
  title: string;
  paradigm: string;
  summary: string;
  challenge: string;
  keyWords: string[];
  code: string;
}

export const STAGE1_LESSONS: Lesson[] = [
  {
    id: "rpn-basics",
    num: "01",
    title: "RPN & Pushing Values",
    paradigm: "Concatenative stack evaluation — data flows left-to-right with zero variable names.",
    summary:
      "Every number pushes itself onto the data stack. RGB pops 3 floats (r g b) and pushes one vec4f color; PX! pops that color and writes the pixel. Scrub the tokens below to watch the stack grow and empty.",
    challenge:
      "Try changing the 3 numbers, or delete PX! to see Kerkis catch a non-empty stack at the end of the kernel.",
    keyWords: ["RGB", "PX!"],
    code: `\\ Exercise 01 — RPN & Pushing Values
\\ Push Red, Green, Blue onto the data stack, pack into vec4f, store to pixel.

0.94 0.30 0.16 RGB PX!`,
  },
  {
    id: "parallel-stacks",
    num: "02",
    title: "Pixels as Parallel Stacks",
    paradigm: "SIMT data-parallelism — one tiny stack program runs simultaneously across 262,144 threads (512×512 on WebGPU; 128×128 on CPU fallback).",
    summary:
      "X and Y push this pixel's normalized coordinates (0.0 to 1.0). T pushes elapsed time in seconds. Click anywhere on the canvas to pin the Pixel Probe and inspect that exact pixel's stack.",
    challenge:
      "Replace Y with X Y + 0.5 * or multiply T by 4.0 to speed up the blue channel pulse.",
    keyWords: ["X", "Y", "T", "SIN", "*", "+"],
    code: `\\ Exercise 02 — Pixels as Parallel Stacks
\\ Every pixel runs this exact stack machine with its own (X, Y) coordinates.

X
Y
T 1.5 * SIN 0.5 * 0.5 +
RGB PX!`,
  },
  {
    id: "stack-juggling",
    num: "03",
    title: "Stack Juggling (Zero-Cost Ops)",
    paradigm: "Symbolic execution & SSA aliasing — DUP, SWAP, and OVER emit no WGSL lines.",
    summary:
      "Without local variables, Forth uses stack combinators (DUP, SWAP, OVER, ROT) to reuse values. Scrub onto DUP or SWAP and look at the WGSL pane: they compile to no WGSL lines.",
    challenge:
      "Change 28.0 (ring frequency) or 1.4 (falloff radius), and watch the stack-depth sparkline.",
    keyWords: ["DUP", "SWAP", "OVER", "SQRT", "SAT"],
    code: `\\ Exercise 03 — Stack Juggling
\\ Compute radial distance from (0.5, 0.5) using only stack words.

X 0.5 - DUP *
Y 0.5 - DUP *
+ SQRT                                \\ ( dist )
DUP 28.0 * T 3.0 * - SIN 0.5 * 0.5 +  \\ ( dist rings )
SWAP 1.4 * 1.0 SWAP - SAT             \\ ( rings falloff )
OVER *                                \\ ( rings red )
SWAP 0.35 *                           \\ ( red green )
0.14                                  \\ ( red green blue )
RGB PX!`,
  },
  {
    id: "factoring-words",
    num: "04",
    title: "Factoring into Words",
    paradigm: "Point-free decomposition & polymorphic inlining — small words eliminate stack gymnastics.",
    summary:
      "Idiomatic Forth avoids deep stacks by factoring logic into tiny : NAME ... ; definitions. Kerkis inlines user words into the symbolic stack, so : SQ DUP * ; works polymorphically on f32 and vectors alike.",
    challenge:
      "Add a : PULSE ( freq -- v ) word, or swap X and Y inside MAIN to rotate the interference field.",
    keyWords: [":", ";", "SQ", "WAVE", "DIST"],
    code: `\\ Exercise 04 — Factoring Words
\\ Define tiny composable words so MAIN reads like plain math.

: SQ   ( x -- x^2 )         DUP * ;
: WAVE ( coord phase -- v ) SWAP 12.0 * + SIN 0.5 * 0.5 + ;
: DIST ( x y -- d )         0.5 - SQ SWAP 0.5 - SQ + SQRT ;

: MAIN ( -- )
  X Y DIST  T -2.2 *  WAVE
  X         T  1.4 *  WAVE
  Y         T -0.9 *  WAVE
  RGB PX! ;`,
  },
  {
    id: "branchless-geometry",
    num: "05",
    title: "Branchless Algebra & SDFs",
    paradigm: "Branchless SIMT computation — SELECT, SMOOTHSTEP, and MIX replace divergent if/else branches.",
    summary:
      "GPU warps run in lockstep, so branchless algebra beats branching. Here a woven checker grid and a pulsing signed-distance ring combine using only comparisons, SELECT, SMOOTHSTEP, and MIX.",
    challenge:
      "Change 8.0 inside TILE to 16.0, or use MX and MY (mouse coords) to move the ring center with your cursor.",
    keyWords: ["MOD", "FLOOR", "=", "SELECT", "SMOOTHSTEP", "MIX"],
    code: `\\ Exercise 05 — Branchless Algebra & SDFs
\\ Zero IF statements: woven tile grid + pulsing distance-field ring.

: TILE ( v -- parity ) 8.0 * FLOOR 2.0 MOD ;
: RING ( r -- mask )   0.30 - ABS 0.012 0.024 SMOOTHSTEP 1.0 SWAP - ;

: MAIN ( -- )
  X TILE  Y TILE  =               \\ ( sameTile: bool )
  0.07 0.08 0.10 RGB              \\ ( bool dark )
  0.92 0.89 0.82 RGB              \\ ( bool dark light )
  ROT SELECT                      \\ ( baseColor )

  X 0.5 - DUP * Y 0.5 - DUP * + SQRT
  T 2.0 * SIN 0.04 * + RING       \\ ( baseColor ringMask )
  0.98 0.27 0.14 RGB              \\ ( baseColor ringMask vermilion )
  SWAP MIX                        \\ ( finalColor )
  PX! ;`,
  },
  {
    id: "ping-pong-trails",
    num: "06",
    title: "Ping-Pong State: Drift & Trails",
    paradigm: "Explicit state transitions — S_{t+1} = F(S_t) in VRAM via ping-pong storage textures.",
    summary:
      "PX@ reads the previous frame at wrapped integer pixel coordinates (IX, IY). Drag across the canvas to paint hot vermilion embers and watch them drift and decay across frames with zero CPU copies.",
    challenge:
      "Change IX 1 - to IX 2 + or tweak 0.975 (decay factor) to alter the trail length and wind direction.",
    keyWords: ["IX", "IY", "PX@", "MX", "MY", "MDOWN"],
    code: `\\ Exercise 06 — Ping-Pong Feedback Trails
\\ Drag on the canvas to paint. PX@ reads last frame from VRAM.

: BRUSH ( -- hit )
  X MX - DUP * Y MY - DUP * + SQRT
  0.032 < MDOWN AND ;

: DRIFT ( -- color )
  IX 1 - IY PX@ 0.55 *
  IX IY 1 - PX@ 0.45 * +
  0.975 * ;

: MAIN ( -- )
  DRIFT
  0.98 0.34 0.16 RGB
  BRUSH SELECT
  PX! ;`,
  },
  {
    id: "game-of-life",
    num: "07",
    title: "Cellular Automaton: Game of Life",
    paradigm: "Local-rule cellular computation — 262k parallel state machines (512×512 on WebGPU; 128×128 on CPU fallback) running Conway's rules in Forth.",
    summary:
      "FRAME 1 < seeds a random soup via HASH on frame 0. Every subsequent frame sums 8 Moore neighbors with PX@ and computes survival/birth branchlessly. Drag on the canvas to seed live cells.",
    challenge:
      "Pause, click any cell with the Pixel Probe, and step through NEIGHBORS to watch the 8 neighbor reads accumulate.",
    keyWords: ["PX@", "HASH", "FRAME", "AND", "OR", "SELECT"],
    code: `\\ Exercise 07 — Conway's Game of Life (Ping-Pong Compute)
\\ Drag on the canvas to paint live cells. Press Reset to re-seed.

: CELL ( dx dy -- alive )
  IY + SWAP IX + SWAP PX@ .R
  0.5 > 0.0 1.0 ROT SELECT ;

: NEIGHBORS ( -- n )
  -1 -1 CELL   0 -1 CELL +   1 -1 CELL +
  -1  0 CELL +               1  0 CELL +
  -1  1 CELL + 0  1 CELL +   1  1 CELL + ;

: SEED ( -- alive )
  IX IY HASH 0.72 > 0.0 1.0 ROT SELECT ;

: BRUSH ( -- hit )
  X MX - DUP * Y MY - DUP * + SQRT 0.024 < MDOWN AND ;

: NEXT-CELL ( -- alive )
  0 0 CELL
  NEIGHBORS
  DUP 3.0 =
  SWAP 2.0 =
  ROT 0.5 > AND OR
  0.0 1.0 ROT SELECT ;

: MAIN ( -- )
  FRAME 1.0 <
  NEXT-CELL SEED ROT SELECT
  1.0 BRUSH SELECT
  DUP 0.94 * OVER 0.29 * ROT 0.16 * RGB
  PX! ;`,
  },
];
