export interface Stage2Preset {
  id: string;
  num: string;
  title: string;
  hasGpuLoop: boolean;
  summary: string;
  code: string;
}

export const STAGE2_PRESETS: Stage2Preset[] = [
  {
    id: "create-does",
    num: "01",
    title: "Metaprogramming: CREATE ... DOES>",
    hasGpuLoop: false,
    summary:
      "Define a brand-new language keyword (ADDER) inside Forth itself! Watch HERE advance in the 64 KB RAM bar and click +10 in the Dictionary Inspector to see its DODOES codeword pointing straight to the runtime body.",
    code: `\\ Stage 2 Preset 01 — Writing New Keywords Inside Forth
\\ CREATE lays down a header in 64 KB RAM; DOES> attaches shared runtime code.

: ADDER  CREATE , DOES> @ + ;

10 ADDER +10
100 ADDER +100

5 +10 .          \\ prints 15
5 +100 .         \\ prints 105
CR

\\ Arrays were also defined in Forth inside prelude.fs!
4 ARRAY SCORES
10 0 SCORES !
20 1 SCORES !
30 2 SCORES !
1 SCORES @ 2 SCORES @ + .   \\ prints 50`,
  },
  {
    id: "ram-introspection",
    num: "02",
    title: "Self-Introspection & Control Flow in RAM",
    hasGpuLoop: false,
    summary:
      "Inspect the VM's own memory with HERE and @, run a compiled DO..LOOP, and use the Time-Travel Snapshot bar below to rewind all 64 KB of RAM back to Boot and watch your words vanish from memory!",
    code: `\\ Stage 2 Preset 02 — Self-Introspection & Loops
\\ Compute sum of squares 1^2 + 2^2 + ... + 10^2 using a compiled DO..LOOP.

: SQ ( n -- n^2 ) DUP * ;

: SUM-SQUARES ( n -- sum )
  0 SWAP 1+ 1 DO
    I SQ +
  LOOP ;

10 SUM-SQUARES .   \\ prints 385
CR

\\ Read VM's own HERE pointer (next free byte in 64 KB RAM)
HERE .             \\ byte address where next word will compile`,
  },
  {
    id: "staged-heat",
    num: "03",
    title: "Staged 4-Pass GPU Heat Diffusion",
    hasGpuLoop: true,
    summary:
      "Heterogeneous staging in action! The 64 KB CPU Forth VM allocates a ping-pong GPU texture via PINGPONG:, compiles a 5-point diffusion shader via KERNEL:, and drives 4 GPU passes per frame inside : FRAME. Drag on the canvas to inject heat!",
    code: `\\ Stage 2 Preset 03 — CPU Forth Orchestrating Multi-Pass GPU Shaders
\\ Drag on the canvas to inject hot vermilion embers!

256 256 PINGPONG: FIELD

KERNEL: DIFFUSE
  \\ 5-tap cross blur + gentle decay + interactive heat brush
  IX IY     PX@ 0.24 *
  IX 1 + IY PX@ 0.19 * +
  IX 1 - IY PX@ 0.19 * +
  IX IY 1 + PX@ 0.19 * +
  IX IY 1 - PX@ 0.19 * +
  0.992 *
  \\ Hot ember ring pulsing around center + mouse brush
  X 0.5 - T COS 0.22 * - DUP *
  Y 0.5 - T SIN 0.22 * - DUP * + SQRT 0.035 <
  X MX - DUP * Y MY - DUP * + SQRT 0.045 < MDOWN AND OR
  0.98 0.34 0.16 RGB SWAP SELECT
  PX! ;KERNEL

\\ Host Forth runs 4 GPU compute dispatches every animation frame!
: FRAME
  4 0 DO
    DIFFUSE FIELD DISPATCH
    FIELD SWAP-BUFFERS
  LOOP
  FIELD PRESENT ;`,
  },
  {
    id: "staged-ca",
    num: "04",
    title: "Staged Multi-Pass Cellular Waves",
    hasGpuLoop: true,
    summary:
      "Host Forth compiles two separate GPU kernels (SEED and EVOLVE), runs SEED once on boot, and dispatches EVOLVE in a loop every frame — showing how one tiny CPU Forth VM replaces a whole JS render-graph framework.",
    code: `\\ Stage 2 Preset 04 — Two-Kernel Staged Pipeline (SEED + EVOLVE)
256 256 PINGPONG: BOARD

KERNEL: SEED-BOARD
  IX IY HASH 0.72 > 0.0 1.0 ROT SELECT
  DUP 0.94 * OVER 0.30 * ROT 0.16 * RGB
  PX! ;KERNEL

KERNEL: EVOLVE
  : CELL ( dx dy -- alive )
    IY + SWAP IX + SWAP PX@ .R 0.5 > 0.0 1.0 ROT SELECT ;
  -1 -1 CELL  0 -1 CELL +  1 -1 CELL +
  -1  0 CELL +             1  0 CELL +
  -1  1 CELL + 0  1 CELL + 1  1 CELL +
  0 0 CELL SWAP
  DUP 3.0 = SWAP 2.0 = ROT 0.5 > AND OR
  0.0 1.0 ROT SELECT
  X MX - DUP * Y MY - DUP * + SQRT 0.03 < MDOWN AND 1.0 SWAP SELECT
  DUP 0.94 * OVER 0.30 * ROT 0.16 * RGB
  PX! ;KERNEL

\\ Run SEED-BOARD once right now!
SEED-BOARD BOARD DISPATCH
BOARD SWAP-BUFFERS
BOARD PRESENT

: FRAME
  EVOLVE BOARD DISPATCH
  BOARD SWAP-BUFFERS
  BOARD PRESENT ;`,
  },
];
