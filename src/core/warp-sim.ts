import { tokenize } from "./kernel-compiler.ts";
import type { SourceToken } from "./types.ts";

export interface ShuffleArc {
  fromLane: number;
  toLane: number;
  value: number;
}

export interface WarpSimStep {
  stepIndex: number;
  word: string;
  lanesTopBefore: number[]; // length 32
  lanesTopAfter: number[];  // length 32
  arcs: ShuffleArc[];
  note?: string;
}

export interface WarpSimResult {
  ok: boolean;
  steps: WarpSimStep[];
  outputs: number[]; // length 32
  error?: string;
}

type LaneVal = { type: "f32"; v: number } | { type: "bool"; v: boolean };

function asNum(v: LaneVal): number {
  return v.type === "f32" ? v.v : v.v ? 1 : 0;
}

function clampDelta(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(31, Math.trunc(raw)));
}

/**
 * Exact 32-lane lockstep CPU simulator for Warp-Forth.
 * Records every lane's top-of-stack and exact cross-lane communication arcs
 * for the interactive SVG butterfly visualizer and GPU parity checks.
 */
export function simulateWarp32(source: string, initialInputs: number[]): WarpSimResult {
  const { tokens } = tokenize(source);
  const words = new Map<string, SourceToken[]>();
  const mainTokens: SourceToken[] = [];

  let p = 0;
  while (p < tokens.length) {
    if (tokens[p].word === ":") {
      const name = tokens[p + 1]?.word;
      const body: SourceToken[] = [];
      p += 2;
      while (p < tokens.length && tokens[p].word !== ";") {
        body.push(tokens[p]);
        p++;
      }
      if (tokens[p]?.word === ";") p++;
      if (name) words.set(name, body);
    } else if (tokens[p].word === ";") {
      p++;
    } else {
      mainTokens.push(tokens[p]);
      p++;
    }
  }

  const entry = mainTokens.length > 0 ? mainTokens : (words.get("MAIN") ?? []);
  const stacks: LaneVal[][] = Array.from({ length: 32 }, () => []);
  const outputs = new Array<number>(32).fill(0);
  const steps: WarpSimStep[] = [];
  let stepIndex = 0;

  const snapTop = (): number[] =>
    stacks.map((s) => (s.length > 0 ? asNum(s[s.length - 1]) : 0));

  const popLane = (l: number): LaneVal => {
    const s = stacks[l];
    if (s.length === 0) throw new Error(`Lane ${l} stack underflow`);
    return s.pop()!;
  };

  const runList = (list: SourceToken[]) => {
    for (const tok of list) {
      const w = tok.word;
      const before = snapTop();

      if (words.has(w)) {
        steps.push({
          stepIndex: stepIndex++,
          word: w,
          lanesTopBefore: before,
          lanesTopAfter: before,
          arcs: [],
          note: `Inlining : ${w}`,
        });
        runList(words.get(w)!);
        continue;
      }

      const arcs: ShuffleArc[] = [];
      let note: string | undefined;

      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(tok.raw)) {
        const val = Number(tok.raw);
        for (let l = 0; l < 32; l++) stacks[l].push({ type: "f32", v: val });
      } else {
        switch (w) {
          case "LANE-ID":
            for (let l = 0; l < 32; l++) stacks[l].push({ type: "f32", v: l });
            break;
          case "WARP-SIZE":
            for (let l = 0; l < 32; l++) stacks[l].push({ type: "f32", v: 32 });
            break;
          case "LOAD":
            for (let l = 0; l < 32; l++) stacks[l].push({ type: "f32", v: initialInputs[l] ?? 0 });
            break;
          case "STORE":
            for (let l = 0; l < 32; l++) outputs[l] = asNum(popLane(l));
            break;
          case "DUP":
            for (let l = 0; l < 32; l++) {
              const a = popLane(l);
              stacks[l].push(a, { ...a });
            }
            break;
          case "DROP":
            for (let l = 0; l < 32; l++) popLane(l);
            break;
          case "SWAP":
            for (let l = 0; l < 32; l++) {
              const b = popLane(l), a = popLane(l);
              stacks[l].push(b, a);
            }
            break;
          case "OVER":
            for (let l = 0; l < 32; l++) {
              const b = popLane(l), a = popLane(l);
              stacks[l].push(a, b, { ...a });
            }
            break;
          case "ROT":
            for (let l = 0; l < 32; l++) {
              const c = popLane(l), b = popLane(l), a = popLane(l);
              stacks[l].push(b, c, a);
            }
            break;
          case "-ROT":
            for (let l = 0; l < 32; l++) {
              const c = popLane(l), b = popLane(l), a = popLane(l);
              stacks[l].push(c, a, b);
            }
            break;
          case "NIP":
            for (let l = 0; l < 32; l++) {
              const b = popLane(l);
              popLane(l);
              stacks[l].push(b);
            }
            break;
          case "+":
          case "-":
          case "*":
          case "/":
          case "MIN":
          case "MAX":
            for (let l = 0; l < 32; l++) {
              const b = asNum(popLane(l)), a = asNum(popLane(l));
              const res =
                w === "+" ? a + b
                : w === "-" ? a - b
                : w === "*" ? a * b
                : w === "/" ? (b === 0 ? 0 : a / b)
                : w === "MIN" ? Math.min(a, b)
                : Math.max(a, b);
              stacks[l].push({ type: "f32", v: res });
            }
            break;
          case "ABS":
          case "SIN":
          case "COS":
          case "FLOOR":
            for (let l = 0; l < 32; l++) {
              const a = asNum(popLane(l));
              const res =
                w === "ABS" ? Math.abs(a)
                : w === "SIN" ? Math.sin(a)
                : w === "COS" ? Math.cos(a)
                : Math.floor(a);
              stacks[l].push({ type: "f32", v: res });
            }
            break;
          case "BIT-AND":
          case "BIT-XOR":
            for (let l = 0; l < 32; l++) {
              const b = Math.trunc(asNum(popLane(l))) >>> 0;
              const a = Math.trunc(asNum(popLane(l))) >>> 0;
              stacks[l].push({ type: "f32", v: w === "BIT-AND" ? (a & b) >>> 0 : (a ^ b) >>> 0 });
            }
            break;
          case "<":
          case ">":
          case "<=":
          case ">=":
          case "=":
          case "!=":
            for (let l = 0; l < 32; l++) {
              const b = asNum(popLane(l)), a = asNum(popLane(l));
              const res =
                w === "<" ? a < b
                : w === ">" ? a > b
                : w === "<=" ? a <= b
                : w === ">=" ? a >= b
                : w === "=" ? a === b
                : a !== b;
              stacks[l].push({ type: "bool", v: res });
            }
            break;
          case "AND":
          case "OR":
            for (let l = 0; l < 32; l++) {
              const b = popLane(l), a = popLane(l);
              const av = a.type === "bool" ? a.v : a.v !== 0;
              const bv = b.type === "bool" ? b.v : b.v !== 0;
              stacks[l].push({ type: "bool", v: w === "AND" ? av && bv : av || bv });
            }
            break;
          case "NOT":
            for (let l = 0; l < 32; l++) {
              const a = popLane(l);
              stacks[l].push({ type: "bool", v: !(a.type === "bool" ? a.v : a.v !== 0) });
            }
            break;
          case "SELECT":
            for (let l = 0; l < 32; l++) {
              const c = popLane(l), tVal = popLane(l), fVal = popLane(l);
              const cond = c.type === "bool" ? c.v : c.v !== 0;
              stacks[l].push(cond ? tVal : fVal);
            }
            break;

          // --- Warp Collectives ---
          case "SHFL-XOR": {
            const masks = Array.from({ length: 32 }, (_, l) => Math.trunc(asNum(popLane(l))) & 31);
            const vals = Array.from({ length: 32 }, (_, l) => asNum(popLane(l)));
            for (let l = 0; l < 32; l++) {
              const src = l ^ masks[l];
              stacks[l].push({ type: "f32", v: vals[src] });
              arcs.push({ fromLane: src, toLane: l, value: vals[src] });
            }
            note = `Butterfly XOR exchange across mask ${masks[0]}`;
            break;
          }
          case "SHFL-UP": {
            const deltas = Array.from({ length: 32 }, (_, l) => clampDelta(asNum(popLane(l))));
            const vals = Array.from({ length: 32 }, (_, l) => asNum(popLane(l)));
            for (let l = 0; l < 32; l++) {
              const d = deltas[l];
              const src = l >= d ? l - d : 0;
              stacks[l].push({ type: "f32", v: vals[src] });
              if (l >= d) {
                arcs.push({ fromLane: src, toLane: l, value: vals[src] });
              }
            }
            note = `Shift right by +${deltas[0]} lanes (pull from lane - ${deltas[0]})`;
            break;
          }
          case "SHFL-DOWN": {
            const deltas = Array.from({ length: 32 }, (_, l) => clampDelta(asNum(popLane(l))));
            const vals = Array.from({ length: 32 }, (_, l) => asNum(popLane(l)));
            for (let l = 0; l < 32; l++) {
              const d = deltas[l];
              const src = Math.min(31, l + d);
              stacks[l].push({ type: "f32", v: vals[src] });
              if (l + d < 32) {
                arcs.push({ fromLane: src, toLane: l, value: vals[src] });
              }
            }
            note = `Shift left by -${deltas[0]} lanes (pull from lane + ${deltas[0]})`;
            break;
          }
          case "W-SUM": {
            const vals = Array.from({ length: 32 }, (_, l) => asNum(popLane(l)));
            const total = vals.reduce((acc, x) => acc + x, 0);
            for (let l = 0; l < 32; l++) {
              stacks[l].push({ type: "f32", v: total });
              if (l !== 0) arcs.push({ fromLane: l, toLane: 0, value: vals[l] });
            }
            note = `Warp-wide hardware sum = ${total.toFixed(2)}`;
            break;
          }
          case "W-SCAN": {
            const vals = Array.from({ length: 32 }, (_, l) => asNum(popLane(l)));
            let acc = 0;
            for (let l = 0; l < 32; l++) {
              acc += vals[l];
              stacks[l].push({ type: "f32", v: acc });
              if (l > 0) arcs.push({ fromLane: l - 1, toLane: l, value: acc });
            }
            note = `Inclusive prefix scan (0..31 cumulative totals)`;
            break;
          }
          case "W-BALLOT": {
            const conds = Array.from({ length: 32 }, (_, l) => {
              const c = popLane(l);
              return c.type === "bool" ? c.v : c.v !== 0;
            });
            const count = conds.filter(Boolean).length;
            for (let l = 0; l < 32; l++) {
              stacks[l].push({ type: "f32", v: count });
            }
            note = `Ballot popcount: ${count} / 32 lanes true`;
            break;
          }
          default:
            throw new Error(`Unknown word ${tok.raw}`);
        }
      }

      steps.push({
        stepIndex: stepIndex++,
        word: w,
        lanesTopBefore: before,
        lanesTopAfter: snapTop(),
        arcs,
        note,
      });
    }
  };

  try {
    runList(entry);
    return { ok: true, steps, outputs };
  } catch (err) {
    return {
      ok: false,
      steps,
      outputs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
