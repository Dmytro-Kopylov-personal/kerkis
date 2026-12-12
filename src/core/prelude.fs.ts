/**
 * Bootstrapped Forth prelude executed inside the 64 KB ITC VM on startup.
 * Demonstrates real Forth self-extension: control flow, variables, constants,
 * arrays, and GPU ping-pong handle words are all defined in Forth itself.
 */
export const FORTH_PRELUDE = `
\\ --- Stack & Arithmetic Helpers ---
: 1+  1 + ;
: 1-  1 - ;
: 2*  2 * ;
: 2/  2 / ;
: 0=  0 = ;
: 0<  0 < ;
: 0>  0 > ;
: <>  = 0= ;
: <=  > 0= ;
: >=  < 0= ;
: NEGATE  0 SWAP - ;
: ABS  DUP 0< IF NEGATE THEN ;
: MIN  2DUP > IF SWAP THEN DROP ;
: MAX  2DUP < IF SWAP THEN DROP ;
: CELLS  4 * ;
: CELL+  4 + ;

\\ --- Defining Words (built with CREATE ... DOES>) ---
: VARIABLE  CREATE 0 , ;
: CONSTANT  CREATE , DOES> @ ;
: ARRAY     CREATE CELLS ALLOT DOES> SWAP CELLS + ;

\\ --- GPU Resource Defining Word (Stage 2 Staging Seam) ---
\\ Usage: 256 256 PINGPONG: FIELD
\\ Allocates a GPU ping-pong texture pair and stores its handle in RAM.
: PINGPONG:  GPU-NEW-PINGPONG CREATE , DOES> @ ;
`;
