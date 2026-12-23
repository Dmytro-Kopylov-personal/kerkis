export interface WarpLab {
  id: string;
  num: string;
  title: string;
  summary: string;
  inputs: number[];
  code: string;
}

export const STAGE3_LABS: WarpLab[] = [
  {
    id: "butterfly-sum",
    num: "01",
    title: "Butterfly Sum Reduction (5 Steps for 32 Lanes)",
    summary:
      "Sum all 32 numbers in 5 parallel steps (16 → 8 → 4 → 2 → 1) using SHFL-XOR. Every lane swaps its stack top with its XOR partner and adds. Scrub onto any SHFL-XOR step to see the butterfly arcs light up.",
    inputs: Array.from({ length: 32 }, (_, i) => i + 1), // 1..32 -> sum = 528
    code: `\\ Lab 01 — 5-Step Butterfly Reduction (sums 1..32 = 528)
\\ Every lane exchanges its top-of-stack with (lane XOR dist) and adds.

: STEP-XOR ( x dist -- x' )  OVER SWAP SHFL-XOR + ;

: MAIN
  LOAD
  16 STEP-XOR
   8 STEP-XOR
   4 STEP-XOR
   2 STEP-XOR
   1 STEP-XOR
  STORE ;`,
  },
  {
    id: "prefix-scan",
    num: "02",
    title: "Hillis-Steele Prefix Scan (Running Cumulative Totals)",
    summary:
      "Compute running totals ([1, 1, 1...] → [1, 2, 3, ..., 32]) in 5 steps (log₂ 32). SHFL-UP pulls values from lower lanes, and branchless SELECT keeps out-of-range lanes untouched with zero divergent IFs.",
    inputs: Array.from({ length: 32 }, () => 1),
    code: `\\ Lab 02 — Hillis-Steele Inclusive Prefix Scan
\\ Pull from (lane - delta), add only when lane >= delta (branchless SELECT).

: SCAN-STEP ( x delta -- x' )
  OVER OVER SHFL-UP      \\ ( x delta leftVal )
  ROT DUP ROT +          \\ ( delta x sum )
  ROT LANE-ID <=         \\ ( x sum delta<=lane )
  SELECT ;

: MAIN
  LOAD
   1 SCAN-STEP
   2 SCAN-STEP
   4 SCAN-STEP
   8 SCAN-STEP
  16 SCAN-STEP
  STORE ;`,
  },
  {
    id: "bitonic-pass",
    num: "03",
    title: "Complete 32-Lane Bitonic Sort (15 Stages)",
    summary:
      "A 32-element sorting network in 15 SHFL-XOR stages — register-only on subgroups (uses 32 floats of shared memory on the workgroup fallback), with no branches. Scrub from start to end and watch the scrambled bars sort into 0..31.",
    inputs: [
      19, 4, 27, 11, 31, 2, 15, 8,
      23, 6, 29, 13, 17, 1, 25, 10,
      22, 5, 30, 12, 18, 3, 26, 9,
      20, 7, 28, 14, 16, 0, 24, 21,
    ],
    code: `\\ Lab 03 — 32-Lane Bitonic Sort (15 Stages)
\\ Register-only on subgroups; uses 32 floats of shared memory on workgroup fallback.

: BIT? ( mask -- bool )  LANE-ID SWAP BIT-AND 0 > ;

: BCAS ( x k j -- x' )
  SWAP BIT?              \\ ( x j desc )
  OVER BIT?              \\ ( x j desc upper )
  !=                     \\ ( x j keepMax )
  -ROT                   \\ ( keepMax x j )
  OVER SWAP SHFL-XOR     \\ ( keepMax x partner )
  OVER OVER MIN          \\ ( keepMax x partner lo )
  -ROT MAX               \\ ( keepMax lo hi )
  ROT SELECT ;

: MAIN
  LOAD
   2 1 BCAS
   4 2 BCAS   4 1 BCAS
   8 4 BCAS   8 2 BCAS   8 1 BCAS
  16 8 BCAS  16 4 BCAS  16 2 BCAS  16 1 BCAS
  32 16 BCAS 32 8 BCAS  32 4 BCAS  32 2 BCAS  32 1 BCAS
  STORE ;`,
  },
  {
    id: "haar-wavelet",
    num: "04",
    title: "1D Haar Wavelet Transform (Signal Low/High Split)",
    summary:
      "A single-stage Haar split in Forth. Adjacent pairs (mask 1) exchange values via SHFL-XOR: even lanes compute the local average (low-frequency smooth signal) and odd lanes compute the difference (high-frequency edge detail).",
    inputs: Array.from({ length: 32 }, (_, i) =>
      Number((Math.sin((i / 32) * Math.PI * 2) * 10 + (i >= 16 ? 6 : -6)).toFixed(2)),
    ),
    code: `\\ Lab 04 — 1D Haar Wavelet Step (Even = Avg, Odd = Diff)
\\ Even lanes get (a + b) * 0.5; odd lanes get (b - a) * 0.5.

: HAAR ( x -- coeff )
  DUP 1 SHFL-XOR         \\ ( x partner )
  OVER OVER + 0.5 *      \\ ( x partner avg )
  -ROT - 0.5 *           \\ ( avg diff )
  LANE-ID 1 BIT-AND 0 >  \\ ( avg diff isOdd )
  SELECT ;

: MAIN
  LOAD
  HAAR
  STORE ;`,
  },
];
