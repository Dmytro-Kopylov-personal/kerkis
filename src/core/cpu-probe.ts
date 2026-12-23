import { tokenize } from "./kernel-compiler.ts";
import type {
  ConcreteValue,
  OpKind,
  ProbeInputs,
  ProbeResult,
  ProbeStep,
  SourceToken,
} from "./types.ts";

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash21(px: number, py: number): number {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = fract(px * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

function cloneVal(v: ConcreteValue): ConcreteValue {
  if (v.type === "vec2f") return { type: "vec2f", v: [v.v[0], v.v[1]] };
  if (v.type === "vec3f") return { type: "vec3f", v: [v.v[0], v.v[1], v.v[2]] };
  if (v.type === "vec4f") return { type: "vec4f", v: [v.v[0], v.v[1], v.v[2], v.v[3]] };
  return { ...v };
}

function asNumber(v: ConcreteValue): number {
  if (v.type === "f32" || v.type === "i32" || v.type === "u32") return v.v;
  throw new Error(`Expected numeric scalar, got ${v.type}`);
}

function mapUnary(v: ConcreteValue, fn: (x: number) => number): ConcreteValue {
  if (v.type === "f32") return { type: "f32", v: fn(v.v) };
  if (v.type === "i32") return { type: "i32", v: Math.trunc(fn(v.v)) };
  if (v.type === "vec2f") return { type: "vec2f", v: [fn(v.v[0]), fn(v.v[1])] };
  if (v.type === "vec3f") return { type: "vec3f", v: [fn(v.v[0]), fn(v.v[1]), fn(v.v[2])] };
  if (v.type === "vec4f") {
    return { type: "vec4f", v: [fn(v.v[0]), fn(v.v[1]), fn(v.v[2]), fn(v.v[3])] };
  }
  throw new Error(`Unary math unsupported on ${v.type}`);
}

function mapBinary(
  a: ConcreteValue,
  b: ConcreteValue,
  fn: (x: number, y: number) => number,
): ConcreteValue {
  if (a.type === "f32" && b.type === "f32") return { type: "f32", v: fn(a.v, b.v) };
  if (a.type === "i32" && b.type === "i32") return { type: "i32", v: Math.trunc(fn(a.v, b.v)) };
  if (a.type === "u32" && b.type === "u32") return { type: "u32", v: Math.max(0, Math.trunc(fn(a.v, b.v))) };

  if (a.type === "vec2f" && b.type === "vec2f") {
    return { type: "vec2f", v: [fn(a.v[0], b.v[0]), fn(a.v[1], b.v[1])] };
  }
  if (a.type === "vec2f" && b.type === "f32") {
    return { type: "vec2f", v: [fn(a.v[0], b.v), fn(a.v[1], b.v)] };
  }
  if (a.type === "f32" && b.type === "vec2f") {
    return { type: "vec2f", v: [fn(a.v, b.v[0]), fn(a.v, b.v[1])] };
  }

  if (a.type === "vec3f" && b.type === "vec3f") {
    return { type: "vec3f", v: [fn(a.v[0], b.v[0]), fn(a.v[1], b.v[1]), fn(a.v[2], b.v[2])] };
  }
  if (a.type === "vec3f" && b.type === "f32") {
    return { type: "vec3f", v: [fn(a.v[0], b.v), fn(a.v[1], b.v), fn(a.v[2], b.v)] };
  }
  if (a.type === "f32" && b.type === "vec3f") {
    return { type: "vec3f", v: [fn(a.v, b.v[0]), fn(a.v, b.v[1]), fn(a.v, b.v[2])] };
  }

  if (a.type === "vec4f" && b.type === "vec4f") {
    return {
      type: "vec4f",
      v: [fn(a.v[0], b.v[0]), fn(a.v[1], b.v[1]), fn(a.v[2], b.v[2]), fn(a.v[3], b.v[3])],
    };
  }
  if (a.type === "vec4f" && b.type === "f32") {
    return {
      type: "vec4f",
      v: [fn(a.v[0], b.v), fn(a.v[1], b.v), fn(a.v[2], b.v), fn(a.v[3], b.v)],
    };
  }
  if (a.type === "f32" && b.type === "vec4f") {
    return {
      type: "vec4f",
      v: [fn(a.v, b.v[0]), fn(a.v, b.v[1]), fn(a.v, b.v[2]), fn(a.v, b.v[3])],
    };
  }
  throw new Error(`Binary op mismatch: ${a.type} vs ${b.type}`);
}

function mapTernary(
  a: ConcreteValue,
  b: ConcreteValue,
  c: ConcreteValue,
  fn: (x: number, y: number, z: number) => number,
): ConcreteValue {
  if (a.type === "f32") {
    return { type: "f32", v: fn(a.v, asNumber(b), asNumber(c)) };
  }
  const getComp = (val: ConcreteValue, idx: number): number => {
    if (val.type === "f32") return val.v;
    if (val.type === "vec2f" || val.type === "vec3f" || val.type === "vec4f") return val.v[idx];
    throw new Error(`Unexpected type ${val.type}`);
  };
  if (a.type === "vec2f") {
    return { type: "vec2f", v: [0, 1].map((i) => fn(a.v[i], getComp(b, i), getComp(c, i))) as [number, number] };
  }
  if (a.type === "vec3f") {
    return {
      type: "vec3f",
      v: [0, 1, 2].map((i) => fn(a.v[i], getComp(b, i), getComp(c, i))) as [number, number, number],
    };
  }
  if (a.type === "vec4f") {
    return {
      type: "vec4f",
      v: [0, 1, 2, 3].map((i) => fn(a.v[i], getComp(b, i), getComp(c, i))) as [number, number, number, number],
    };
  }
  throw new Error(`Ternary op unsupported on ${a.type}`);
}

interface ParsedProgram {
  words: Map<string, SourceToken[]>;
  entry: SourceToken[];
  entryCallStack: string[];
}

export function parseForProbe(source: string): ParsedProgram {
  const { tokens } = tokenize(source);
  const words = new Map<string, SourceToken[]>();
  const mainTokens: SourceToken[] = [];
  let p = 0;
  while (p < tokens.length) {
    if (tokens[p].word === ":") {
      if (p + 1 >= tokens.length) {
        throw new Error("Expected a word name after `:`");
      }
      const name = tokens[p + 1].word;
      if (name === ";" || name === ":") {
        throw new Error(`Invalid word name \`${tokens[p + 1].raw}\` after \`:\``);
      }
      const body: SourceToken[] = [];
      p += 2;
      let closed = false;
      while (p < tokens.length) {
        if (tokens[p].word === ";") {
          closed = true;
          p++;
          break;
        }
        if (tokens[p].word === ":") {
          throw new Error(`Nested \`:\` inside definition of \`${name}\``);
        }
        body.push(tokens[p]);
        p++;
      }
      if (!closed) {
        throw new Error(`Unclosed definition \`: ${name}\` — expected \`;\``);
      }
      words.set(name, body);
    } else if (tokens[p].word === ";") {
      throw new Error("Unexpected `;` outside of a `: NAME ... ;` definition");
    } else {
      mainTokens.push(tokens[p]);
      p++;
    }
  }
  if (mainTokens.length === 0 && words.has("MAIN")) {
    return { words, entry: words.get("MAIN")!, entryCallStack: ["MAIN"] };
  }
  return { words, entry: mainTokens, entryCallStack: [] };
}

/**
 * Evaluate a Forth kernel concretely for a single pixel, optionally recording
 * every token step for the interactive Stack Inspector.
 */
export function evaluatePixelProbe(
  sourceOrProgram: string | ParsedProgram,
  inputs: ProbeInputs,
  recordTrace = true,
): ProbeResult {
  let prog: ParsedProgram;
  try {
    prog = typeof sourceOrProgram === "string" ? parseForProbe(sourceOrProgram) : sourceOrProgram;
  } catch (err) {
    return {
      ok: false,
      steps: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const stack: ConcreteValue[] = [];
  const rstack: ConcreteValue[] = [];
  const loopIndices: number[] = [];
  const activeCallChain = new Set<string>(prog.entryCallStack);
  const steps: ProbeStep[] = [];
  let outputPixel: [number, number, number, number] | undefined;
  let stepIndex = 0;

  const uvX = (inputs.ix + 0.5) / inputs.width;
  const uvY = (inputs.iy + 0.5) / inputs.height;

  const pop = (): ConcreteValue => {
    if (stack.length === 0) throw new Error("Stack underflow");
    return stack.pop()!;
  };

  const record = (
    tok: SourceToken,
    callStack: string[],
    opKind: OpKind,
    stackEffect: string,
    before: ConcreteValue[],
    note?: string,
  ) => {
    if (!recordTrace) return;
    steps.push({
      stepIndex: stepIndex++,
      token: tok,
      callStack: [...callStack],
      word: tok.word,
      opKind,
      stackEffect,
      stackBefore: before,
      stackAfter: stack.map(cloneVal),
      note,
    });
  };

  const findMatchingBranch = (
    list: SourceToken[],
    ifIdx: number,
  ): { elseIdx: number; thenIdx: number } => {
    let depth = 0;
    let elseIdx = -1;
    for (let j = ifIdx + 1; j < list.length; j++) {
      const w = list[j].word;
      if (w === "IF") depth++;
      else if (w === "ELSE" && depth === 0) elseIdx = j;
      else if (w === "THEN") {
        if (depth === 0) return { elseIdx, thenIdx: j };
        depth--;
      }
    }
    throw new Error("Unclosed IF");
  };

  const findMatchingLoop = (list: SourceToken[], doIdx: number): number => {
    let depth = 0;
    for (let j = doIdx + 1; j < list.length; j++) {
      if (list[j].word === "DO") depth++;
      else if (list[j].word === "LOOP") {
        if (depth === 0) return j;
        depth--;
      }
    }
    throw new Error("Unclosed DO");
  };

  const runTokens = (list: SourceToken[], callStack: string[]) => {
    for (let i = 0; i < list.length; i++) {
      const tok = list[i];
      const w = tok.word;
      const before = recordTrace ? stack.map(cloneVal) : [];

      if (prog.words.has(w)) {
        if (activeCallChain.has(w)) {
          throw new Error(`Recursive call to \`${w}\` is not allowed in GPU kernels.`);
        }
        record(tok, callStack, "word-call", "( inline )", before, `Inlining : ${w}`);
        activeCallChain.add(w);
        try {
          runTokens(prog.words.get(w)!, [...callStack, w]);
        } finally {
          activeCallChain.delete(w);
        }
        continue;
      }

      if (/^[+-]?\d+i$/i.test(tok.raw)) {
        stack.push({ type: "i32", v: parseInt(tok.raw.slice(0, -1), 10) });
        record(tok, callStack, "literal", "( -- i32 )", before);
        continue;
      }
      if (/^\d+u$/i.test(tok.raw)) {
        stack.push({ type: "u32", v: parseInt(tok.raw.slice(0, -1), 10) });
        record(tok, callStack, "literal", "( -- u32 )", before);
        continue;
      }
      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(tok.raw)) {
        stack.push({ type: "f32", v: Number(tok.raw) });
        record(tok, callStack, "literal", "( -- f32 )", before);
        continue;
      }

      switch (w) {
        case "TRUE":
          stack.push({ type: "bool", v: true });
          record(tok, callStack, "literal", "( -- bool )", before);
          break;
        case "FALSE":
          stack.push({ type: "bool", v: false });
          record(tok, callStack, "literal", "( -- bool )", before);
          break;
        case "PI":
          stack.push({ type: "f32", v: Math.PI });
          record(tok, callStack, "literal", "( -- f32 )", before);
          break;
        case "TAU":
          stack.push({ type: "f32", v: Math.PI * 2 });
          record(tok, callStack, "literal", "( -- f32 )", before);
          break;

        // Inputs
        case "X":
          stack.push({ type: "f32", v: uvX });
          record(tok, callStack, "input", "( -- x )", before);
          break;
        case "Y":
          stack.push({ type: "f32", v: uvY });
          record(tok, callStack, "input", "( -- y )", before);
          break;
        case "UV":
          stack.push({ type: "vec2f", v: [uvX, uvY] });
          record(tok, callStack, "input", "( -- vec2f )", before);
          break;
        case "IX":
          stack.push({ type: "f32", v: inputs.ix });
          record(tok, callStack, "input", "( -- ix )", before);
          break;
        case "IY":
          stack.push({ type: "f32", v: inputs.iy });
          record(tok, callStack, "input", "( -- iy )", before);
          break;
        case "W":
          stack.push({ type: "f32", v: inputs.width });
          record(tok, callStack, "input", "( -- w )", before);
          break;
        case "H":
          stack.push({ type: "f32", v: inputs.height });
          record(tok, callStack, "input", "( -- h )", before);
          break;
        case "T":
          stack.push({ type: "f32", v: inputs.time });
          record(tok, callStack, "input", "( -- t )", before);
          break;
        case "DT":
          stack.push({ type: "f32", v: inputs.dt });
          record(tok, callStack, "input", "( -- dt )", before);
          break;
        case "FRAME":
          stack.push({ type: "f32", v: inputs.frame });
          record(tok, callStack, "input", "( -- frame )", before);
          break;
        case "MX":
          stack.push({ type: "f32", v: inputs.mouseX });
          record(tok, callStack, "input", "( -- mx )", before);
          break;
        case "MY":
          stack.push({ type: "f32", v: inputs.mouseY });
          record(tok, callStack, "input", "( -- my )", before);
          break;
        case "MDOWN":
          stack.push({ type: "bool", v: inputs.mouseDown });
          record(tok, callStack, "input", "( -- bool )", before);
          break;

        // Stack ops
        case "DUP": {
          const a = pop();
          stack.push(a, cloneVal(a));
          record(tok, callStack, "stack", "( a -- a a )", before);
          break;
        }
        case "DROP":
          pop();
          record(tok, callStack, "stack", "( a -- )", before);
          break;
        case "SWAP": {
          const b = pop();
          const a = pop();
          stack.push(b, a);
          record(tok, callStack, "stack", "( a b -- b a )", before);
          break;
        }
        case "OVER": {
          const b = pop();
          const a = pop();
          stack.push(a, b, cloneVal(a));
          record(tok, callStack, "stack", "( a b -- a b a )", before);
          break;
        }
        case "ROT": {
          const c = pop();
          const b = pop();
          const a = pop();
          stack.push(b, c, a);
          record(tok, callStack, "stack", "( a b c -- b c a )", before);
          break;
        }
        case "-ROT": {
          const c = pop();
          const b = pop();
          const a = pop();
          stack.push(c, a, b);
          record(tok, callStack, "stack", "( a b c -- c a b )", before);
          break;
        }
        case "NIP": {
          const b = pop();
          pop();
          stack.push(b);
          record(tok, callStack, "stack", "( a b -- b )", before);
          break;
        }
        case "TUCK": {
          const b = pop();
          const a = pop();
          stack.push(cloneVal(b), a, b);
          record(tok, callStack, "stack", "( a b -- b a b )", before);
          break;
        }
        case "2DUP": {
          const b = pop();
          const a = pop();
          stack.push(a, b, cloneVal(a), cloneVal(b));
          record(tok, callStack, "stack", "( a b -- a b a b )", before);
          break;
        }
        case "2DROP":
          pop();
          pop();
          record(tok, callStack, "stack", "( a b -- )", before);
          break;
        case ">R":
          rstack.push(pop());
          record(tok, callStack, "stack", "( a -- ) ( R: -- a )", before);
          break;
        case "R>":
          if (rstack.length === 0) throw new Error("Return stack underflow");
          stack.push(rstack.pop()!);
          record(tok, callStack, "stack", "( -- a ) ( R: a -- )", before);
          break;
        case "R@":
          if (rstack.length === 0) throw new Error("Return stack underflow");
          stack.push(cloneVal(rstack[rstack.length - 1]));
          record(tok, callStack, "stack", "( -- a ) ( R: a -- a )", before);
          break;

        // Arithmetic & Math
        case "+": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, (x, y) => x + y));
          record(tok, callStack, "math", "( a b -- a+b )", before);
          break;
        }
        case "-": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, (x, y) => x - y));
          record(tok, callStack, "math", "( a b -- a-b )", before);
          break;
        }
        case "*": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, (x, y) => x * y));
          record(tok, callStack, "math", "( a b -- a*b )", before);
          break;
        }
        case "/": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, (x, y) => (y === 0 ? 0 : x / y)));
          record(tok, callStack, "math", "( a b -- a/b )", before);
          break;
        }
        case "MOD": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, (x, y) => (y === 0 ? 0 : x - y * Math.floor(x / y))));
          record(tok, callStack, "math", "( a b -- mod )", before);
          break;
        }
        case "NEG":
          stack.push(mapUnary(pop(), (x) => -x));
          record(tok, callStack, "math", "( x -- -x )", before);
          break;
        case "ABS":
          stack.push(mapUnary(pop(), Math.abs));
          record(tok, callStack, "math", "( x -- abs )", before);
          break;
        case "SIN":
          stack.push(mapUnary(pop(), Math.sin));
          record(tok, callStack, "math", "( x -- sin )", before);
          break;
        case "COS":
          stack.push(mapUnary(pop(), Math.cos));
          record(tok, callStack, "math", "( x -- cos )", before);
          break;
        case "TAN":
          stack.push(mapUnary(pop(), Math.tan));
          record(tok, callStack, "math", "( x -- tan )", before);
          break;
        case "SQRT":
          stack.push(mapUnary(pop(), (x) => Math.sqrt(Math.max(0, x))));
          record(tok, callStack, "math", "( x -- sqrt )", before);
          break;
        case "EXP":
          stack.push(mapUnary(pop(), Math.exp));
          record(tok, callStack, "math", "( x -- exp )", before);
          break;
        case "LOG":
          stack.push(mapUnary(pop(), (x) => Math.log(Math.max(1e-8, x))));
          record(tok, callStack, "math", "( x -- log )", before);
          break;
        case "FLOOR":
          stack.push(mapUnary(pop(), Math.floor));
          record(tok, callStack, "math", "( x -- floor )", before);
          break;
        case "CEIL":
          stack.push(mapUnary(pop(), Math.ceil));
          record(tok, callStack, "math", "( x -- ceil )", before);
          break;
        case "ROUND":
          stack.push(mapUnary(pop(), Math.round));
          record(tok, callStack, "math", "( x -- round )", before);
          break;
        case "FRACT":
          stack.push(mapUnary(pop(), fract));
          record(tok, callStack, "math", "( x -- fract )", before);
          break;
        case "SIGN":
          stack.push(mapUnary(pop(), Math.sign));
          record(tok, callStack, "math", "( x -- sign )", before);
          break;
        case "SAT":
          stack.push(mapUnary(pop(), (x) => clamp(x, 0, 1)));
          record(tok, callStack, "math", "( x -- clamp01 )", before);
          break;
        case "MIN": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, Math.min));
          record(tok, callStack, "math", "( a b -- min )", before);
          break;
        }
        case "MAX": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, Math.max));
          record(tok, callStack, "math", "( a b -- max )", before);
          break;
        }
        case "POW": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, Math.pow));
          record(tok, callStack, "math", "( a b -- pow )", before);
          break;
        }
        case "ATAN2": {
          const b = pop(), a = pop();
          stack.push(mapBinary(a, b, Math.atan2));
          record(tok, callStack, "math", "( y x -- atan2 )", before);
          break;
        }
        case "STEP": {
          const x = pop(), edge = pop();
          stack.push(mapBinary(edge, x, (e, v) => (v < e ? 0 : 1)));
          record(tok, callStack, "math", "( edge x -- step )", before);
          break;
        }
        case "CLAMP": {
          const hi = pop(), lo = pop(), x = pop();
          stack.push(mapTernary(x, lo, hi, clamp));
          record(tok, callStack, "math", "( x lo hi -- y )", before);
          break;
        }
        case "MIX": {
          const t = pop(), b = pop(), a = pop();
          stack.push(mapTernary(a, b, t, (x, y, f) => x * (1 - f) + y * f));
          record(tok, callStack, "math", "( a b t -- mix )", before);
          break;
        }
        case "SMOOTHSTEP": {
          const x = pop(), e1 = pop(), e0 = pop();
          stack.push(mapTernary(x, e0, e1, (v, lo, hi) => smoothstep(lo, hi, v)));
          record(tok, callStack, "math", "( e0 e1 x -- s )", before);
          break;
        }
        case "LENGTH": {
          const v = pop();
          if (v.type === "vec2f") stack.push({ type: "f32", v: Math.hypot(v.v[0], v.v[1]) });
          else if (v.type === "vec3f") stack.push({ type: "f32", v: Math.hypot(v.v[0], v.v[1], v.v[2]) });
          else if (v.type === "vec4f") stack.push({ type: "f32", v: Math.hypot(v.v[0], v.v[1], v.v[2], v.v[3]) });
          else throw new Error("LENGTH expects vector");
          record(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case "NORMALIZE": {
          const v = pop();
          if (v.type === "vec2f") {
            const len = Math.hypot(v.v[0], v.v[1]) || 1;
            stack.push({ type: "vec2f", v: [v.v[0] / len, v.v[1] / len] });
          } else if (v.type === "vec3f") {
            const len = Math.hypot(v.v[0], v.v[1], v.v[2]) || 1;
            stack.push({ type: "vec3f", v: [v.v[0] / len, v.v[1] / len, v.v[2] / len] });
          } else if (v.type === "vec4f") {
            const len = Math.hypot(v.v[0], v.v[1], v.v[2], v.v[3]) || 1;
            stack.push({ type: "vec4f", v: [v.v[0] / len, v.v[1] / len, v.v[2] / len, v.v[3] / len] });
          } else throw new Error("NORMALIZE expects vector");
          record(tok, callStack, "vector", "( v -- v' )", before);
          break;
        }
        case "DOT": {
          const b = pop(), a = pop();
          if (a.type === "vec2f" && b.type === "vec2f") {
            stack.push({ type: "f32", v: a.v[0] * b.v[0] + a.v[1] * b.v[1] });
          } else if (a.type === "vec3f" && b.type === "vec3f") {
            stack.push({ type: "f32", v: a.v[0] * b.v[0] + a.v[1] * b.v[1] + a.v[2] * b.v[2] });
          } else if (a.type === "vec4f" && b.type === "vec4f") {
            stack.push({
              type: "f32",
              v: a.v[0] * b.v[0] + a.v[1] * b.v[1] + a.v[2] * b.v[2] + a.v[3] * b.v[3],
            });
          } else throw new Error("DOT expects matching vectors");
          record(tok, callStack, "vector", "( a b -- f32 )", before);
          break;
        }
        case "DISTANCE": {
          const b = pop(), a = pop();
          if (a.type === "vec2f" && b.type === "vec2f") {
            stack.push({ type: "f32", v: Math.hypot(a.v[0] - b.v[0], a.v[1] - b.v[1]) });
          } else if (a.type === "vec3f" && b.type === "vec3f") {
            stack.push({
              type: "f32",
              v: Math.hypot(a.v[0] - b.v[0], a.v[1] - b.v[1], a.v[2] - b.v[2]),
            });
          } else if (a.type === "vec4f" && b.type === "vec4f") {
            stack.push({
              type: "f32",
              v: Math.hypot(a.v[0] - b.v[0], a.v[1] - b.v[1], a.v[2] - b.v[2], a.v[3] - b.v[3]),
            });
          } else throw new Error("DISTANCE expects matching vectors");
          record(tok, callStack, "vector", "( a b -- f32 )", before);
          break;
        }
        case "HASH": {
          const y = asNumber(pop());
          const x = asNumber(pop());
          stack.push({ type: "f32", v: hash21(x, y) });
          record(tok, callStack, "math", "( x y -- rand01 )", before);
          break;
        }

        // Logic
        case "<":
        case ">":
        case "<=":
        case ">=":
        case "=":
        case "!=": {
          const b = pop(), a = pop();
          if (a.type !== b.type || a.type === "vec2f" || a.type === "vec3f" || a.type === "vec4f") {
            throw new Error(`Comparison ${w} expects matching scalars, got ${a.type} and ${b.type}`);
          }
          if (a.type === "bool" && w !== "=" && w !== "!=") {
            throw new Error(`Relational comparison ${w} is not supported on bool`);
          }
          const av = a.type === "bool" ? (a.v ? 1 : 0) : asNumber(a);
          const bv = b.type === "bool" ? (b.v ? 1 : 0) : asNumber(b);
          const res =
            w === "<" ? av < bv
            : w === ">" ? av > bv
            : w === "<=" ? av <= bv
            : w === ">=" ? av >= bv
            : w === "=" ? av === bv
            : av !== bv;
          stack.push({ type: "bool", v: res });
          record(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "AND": {
          const b = pop(), a = pop();
          if (a.type !== "bool" || b.type !== "bool") throw new Error("AND expects bools");
          stack.push({ type: "bool", v: a.v && b.v });
          record(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "OR": {
          const b = pop(), a = pop();
          if (a.type !== "bool" || b.type !== "bool") throw new Error("OR expects bools");
          stack.push({ type: "bool", v: a.v || b.v });
          record(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "NOT": {
          const a = pop();
          if (a.type !== "bool") throw new Error("NOT expects bool");
          stack.push({ type: "bool", v: !a.v });
          record(tok, callStack, "logic", "( bool -- !bool )", before);
          break;
        }
        case "SELECT": {
          const cond = pop(), trueVal = pop(), falseVal = pop();
          if (cond.type !== "bool") throw new Error("SELECT expects bool condition");
          stack.push(cond.v ? trueVal : falseVal);
          record(tok, callStack, "logic", "( f t cond -- val )", before);
          break;
        }

        // Vector constructors & components
        case "VEC2": {
          const y = asNumber(pop()), x = asNumber(pop());
          stack.push({ type: "vec2f", v: [x, y] });
          record(tok, callStack, "vector", "( x y -- vec2f )", before);
          break;
        }
        case "VEC3": {
          const z = asNumber(pop()), y = asNumber(pop()), x = asNumber(pop());
          stack.push({ type: "vec3f", v: [x, y, z] });
          record(tok, callStack, "vector", "( x y z -- vec3f )", before);
          break;
        }
        case "RGB": {
          const b = asNumber(pop()), g = asNumber(pop()), r = asNumber(pop());
          stack.push({ type: "vec4f", v: [r, g, b, 1.0] });
          record(tok, callStack, "vector", "( r g b -- vec4f )", before);
          break;
        }
        case "RGBA": {
          const a = asNumber(pop()), b = asNumber(pop()), g = asNumber(pop()), r = asNumber(pop());
          stack.push({ type: "vec4f", v: [r, g, b, a] });
          record(tok, callStack, "vector", "( r g b a -- vec4f )", before);
          break;
        }
        case "UNPACK2": {
          const v = pop();
          if (v.type !== "vec2f") throw new Error("UNPACK2 expects vec2f");
          stack.push({ type: "f32", v: v.v[0] }, { type: "f32", v: v.v[1] });
          record(tok, callStack, "vector", "( vec2f -- x y )", before);
          break;
        }
        case "UNPACK3": {
          const v = pop();
          if (v.type !== "vec3f") throw new Error("UNPACK3 expects vec3f");
          stack.push({ type: "f32", v: v.v[0] }, { type: "f32", v: v.v[1] }, { type: "f32", v: v.v[2] });
          record(tok, callStack, "vector", "( vec3f -- x y z )", before);
          break;
        }
        case "UNPACK4": {
          const v = pop();
          if (v.type !== "vec4f") throw new Error("UNPACK4 expects vec4f");
          stack.push(
            { type: "f32", v: v.v[0] },
            { type: "f32", v: v.v[1] },
            { type: "f32", v: v.v[2] },
            { type: "f32", v: v.v[3] },
          );
          record(tok, callStack, "vector", "( vec4f -- r g b a )", before);
          break;
        }
        case ".X":
        case ".R": {
          const v = pop();
          if (v.type !== "vec2f" && v.type !== "vec3f" && v.type !== "vec4f") throw new Error("Expected vector");
          stack.push({ type: "f32", v: v.v[0] });
          record(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".Y":
        case ".G": {
          const v = pop();
          if (v.type !== "vec2f" && v.type !== "vec3f" && v.type !== "vec4f") throw new Error("Expected vector");
          stack.push({ type: "f32", v: v.v[1] });
          record(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".Z":
        case ".B": {
          const v = pop();
          if (v.type !== "vec3f" && v.type !== "vec4f") throw new Error("Expected vec3f/vec4f");
          stack.push({ type: "f32", v: v.v[2] });
          record(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".W":
        case ".A": {
          const v = pop();
          if (v.type !== "vec4f") throw new Error("Expected vec4f");
          stack.push({ type: "f32", v: v.v[3] });
          record(tok, callStack, "vector", "( vec4f -- f32 )", before);
          break;
        }

        // Pixel I/O
        case "PX@": {
          const iy = Math.trunc(asNumber(pop()));
          const ix = Math.trunc(asNumber(pop()));
          const wx = ((ix % inputs.width) + inputs.width) % inputs.width;
          const wy = ((iy % inputs.height) + inputs.height) % inputs.height;
          const sampled = inputs.samplePrev ? inputs.samplePrev(wx, wy) : ([0, 0, 0, 1] as [number, number, number, number]);
          stack.push({ type: "vec4f", v: sampled });
          record(tok, callStack, "io", "( ix iy -- vec4f )", before);
          break;
        }
        case "PX!": {
          const c = pop();
          if (c.type !== "vec4f") throw new Error("PX! expects vec4f");
          outputPixel = [c.v[0], c.v[1], c.v[2], c.v[3]];
          record(tok, callStack, "io", "( vec4f -- )", before);
          break;
        }

        // Control Flow
        case "IF": {
          const cond = pop();
          if (cond.type !== "bool") throw new Error("IF expects bool");
          const { elseIdx, thenIdx } = findMatchingBranch(list, i);
          record(tok, callStack, "control", "( bool -- )", before, cond.v ? "Branch taken: true" : "Branch taken: false");
          if (cond.v) {
            const thenBody = list.slice(i + 1, elseIdx === -1 ? thenIdx : elseIdx);
            runTokens(thenBody, callStack);
          } else if (elseIdx !== -1) {
            const elseBody = list.slice(elseIdx + 1, thenIdx);
            runTokens(elseBody, callStack);
          }
          i = thenIdx;
          break;
        }
        case "DO": {
          const start = Math.trunc(asNumber(pop()));
          const limit = Math.trunc(asNumber(pop()));
          const loopIdx = findMatchingLoop(list, i);
          const body = list.slice(i + 1, loopIdx);
          record(tok, callStack, "control", "( limit start -- )", before, `Loop ${start}..${limit - 1}`);
          const maxIters = 1024;
          let count = 0;
          for (let k = start; k < limit && count < maxIters; k++, count++) {
            loopIndices.push(k);
            runTokens(body, callStack);
            loopIndices.pop();
          }
          i = loopIdx;
          break;
        }
        case "I": {
          if (loopIndices.length === 0) throw new Error("I outside DO..LOOP");
          stack.push({ type: "f32", v: loopIndices[loopIndices.length - 1] });
          record(tok, callStack, "input", "( -- i )", before);
          break;
        }

        default:
          throw new Error(`Unknown word ${tok.raw}`);
      }
    }
  };

  try {
    runTokens(prog.entry, prog.entryCallStack);
    return { ok: true, steps, outputPixel };
  } catch (err) {
    return {
      ok: false,
      steps,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Software Canvas2D fallback renderer for browsers without WebGPU.
 * Supports ping-pong buffers so even Exercise 06 renders live.
 */
export class CpuFallbackEngine {
  readonly width: number;
  readonly height: number;
  private texA: Float32Array;
  private texB: Float32Array;
  private ping = false;
  private imageData: ImageData;
  private ctx: CanvasRenderingContext2D;
  private program: ParsedProgram | null = null;

  constructor(canvas: HTMLCanvasElement, simWidth = 128, simHeight = 128) {
    this.width = simWidth;
    this.height = simHeight;
    canvas.width = simWidth;
    canvas.height = simHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.imageData = ctx.createImageData(simWidth, simHeight);
    this.texA = new Float32Array(simWidth * simHeight * 4);
    this.texB = new Float32Array(simWidth * simHeight * 4);
  }

  setSource(source: string) {
    this.program = parseForProbe(source);
  }

  clear() {
    this.texA.fill(0);
    this.texB.fill(0);
    this.ping = false;
  }

  samplePrev(ix: number, iy: number): [number, number, number, number] {
    const prev = this.ping ? this.texB : this.texA;
    const wx = ((ix % this.width) + this.width) % this.width;
    const wy = ((iy % this.height) + this.height) % this.height;
    const idx = (wy * this.width + wx) * 4;
    return [prev[idx], prev[idx + 1], prev[idx + 2], prev[idx + 3]];
  }

  renderFrame(params: {
    time: number;
    dt: number;
    frame: number;
    mouseX: number;
    mouseY: number;
    mouseDown: boolean;
  }): number {
    const ms = this.dispatchOnly(params);
    this.swapBuffers();
    this.present();
    return ms;
  }

  dispatchOnly(params: {
    time: number;
    dt: number;
    frame: number;
    mouseX: number;
    mouseY: number;
    mouseDown: boolean;
  }): number {
    if (!this.program) return 0;
    const t0 = performance.now();
    const next = this.ping ? this.texA : this.texB;
    const w = this.width;
    const h = this.height;

    const samplePrev = (ix: number, iy: number): [number, number, number, number] =>
      this.samplePrev(ix, iy);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const res = evaluatePixelProbe(
          this.program,
          {
            ix: x,
            iy: y,
            width: w,
            height: h,
            ...params,
            samplePrev,
          },
          false,
        );
        const px = res.outputPixel ?? [0, 0, 0, 1];
        const idx = (y * w + x) * 4;
        next[idx] = px[0];
        next[idx + 1] = px[1];
        next[idx + 2] = px[2];
        next[idx + 3] = px[3];
      }
    }
    return performance.now() - t0;
  }

  swapBuffers() {
    this.ping = !this.ping;
  }

  present() {
    const front = this.ping ? this.texB : this.texA;
    const data = this.imageData.data;
    const n = this.width * this.height;
    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      data[idx] = Math.round(clamp(front[idx], 0, 1) * 255);
      data[idx + 1] = Math.round(clamp(front[idx + 1], 0, 1) * 255);
      data[idx + 2] = Math.round(clamp(front[idx + 2], 0, 1) * 255);
      data[idx + 3] = 255;
    }
    this.ctx.putImageData(this.imageData, 0, 0);
  }
}
