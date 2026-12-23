import { tokenize } from "./kernel-compiler.ts";
import type { CompileError, DefinedWord, OpKind, SourceToken, StackItem, WgslType } from "./types.ts";

export interface WarpTraceStep {
  stepIndex: number;
  token: SourceToken;
  callStack: string[];
  word: string;
  opKind: OpKind | "warp";
  stackEffect: string;
  stackBefore: StackItem[];
  stackAfter: StackItem[];
  emittedSubgroupsLines: number[];
  emittedWorkgroupLines: number[];
  note?: string;
}

export interface WarpCompileResult {
  ok: boolean;
  tokens: SourceToken[];
  wgslSubgroups?: string;
  wgslWorkgroup?: string;
  trace: WarpTraceStep[];
  words: DefinedWord[];
  usesSubgroupOps: boolean;
  error?: CompileError;
}

interface DualLine {
  text: string;
  stepIndex: number;
}

class WarpCompilerError extends Error {
  token: SourceToken;
  hint?: string;
  constructor(token: SourceToken, message: string, hint?: string) {
    super(message);
    this.token = token;
    this.hint = hint;
  }
}

function fmtFloat(n: number): string {
  const s = String(n);
  return s.includes(".") || s.includes("e") || s.includes("E") ? s : `${s}.0`;
}

/**
 * Dual-backend Warp-Forth -> WGSL compiler.
 * Emits BOTH:
 *  1) Native `enable subgroups;` WGSL (Chrome/Edge hardware register crossbars)
 *  2) Portable `var<workgroup>` + `workgroupBarrier()` WGSL (Safari/Firefox & A/B benchmark)
 * Enforces warp uniformity: rejects subgroup ops inside non-uniform `IF` blocks.
 */
export function compileWarpForth(source: string): WarpCompileResult {
  const { tokens, stackComments } = tokenize(source);
  const wordsMap = new Map<string, DefinedWord>();
  const wordsList: DefinedWord[] = [];
  const mainTokens: SourceToken[] = [];

  let p = 0;
  while (p < tokens.length) {
    const tok = tokens[p];
    if (tok.word === ":") {
      if (p + 1 >= tokens.length) {
        return failWarp(tokens, wordsList, {
          tokenIndex: tok.index,
          token: tok,
          message: "Expected word name after `:`.",
        });
      }
      const nameTok = tokens[p + 1];
      const body: SourceToken[] = [];
      p += 2;
      let closed = false;
      while (p < tokens.length) {
        if (tokens[p].word === ";") {
          closed = true;
          p++;
          break;
        }
        body.push(tokens[p]);
        p++;
      }
      if (!closed) {
        return failWarp(tokens, wordsList, {
          tokenIndex: nameTok.index,
          token: nameTok,
          message: `Unclosed definition \`: ${nameTok.word}\` — expected \`;\`.`,
        });
      }
      const def: DefinedWord = {
        name: nameTok.word,
        defToken: nameTok,
        declaredEffect: stackComments.get(nameTok.index),
        body,
      };
      wordsMap.set(def.name, def);
      wordsList.push(def);
    } else if (tok.word === ";") {
      return failWarp(tokens, wordsList, {
        tokenIndex: tok.index,
        token: tok,
        message: "Unexpected `;` outside word definition.",
      });
    } else {
      mainTokens.push(tok);
      p++;
    }
  }

  const entryTokens =
    mainTokens.length > 0
      ? mainTokens
      : wordsMap.has("MAIN")
        ? wordsMap.get("MAIN")!.body
        : [];
  const entryCallStack = mainTokens.length === 0 && wordsMap.has("MAIN") ? ["MAIN"] : [];

  if (entryTokens.length === 0) {
    return failWarp(tokens, wordsList, {
      tokenIndex: 0,
      message: "Warp kernel is empty — start with `LOAD` and finish with `STORE`.",
      hint: "Example: `LOAD 16 SHFL-XOR STORE` or define `: MAIN ... STORE ;`.",
    });
  }

  let nextSsa = 0;
  const stack: StackItem[] = [];
  const trace: WarpTraceStep[] = [];
  const sgLines: DualLine[] = [];
  const wgLines: DualLine[] = [];
  const activeCalls = new Set<string>(entryCallStack);
  let usesSubgroupOps = false;
  let storedOutput = false;
  let stepIndex = 0;

  const emitBoth = (sgText: string, wgText = sgText) => {
    sgLines.push({ text: `  ${sgText}`, stepIndex });
    wgLines.push({ text: `  ${wgText}`, stepIndex });
  };

  const emitWorkgroupMulti = (sgText: string, wgMulti: string[]) => {
    sgLines.push({ text: `  ${sgText}`, stepIndex });
    for (const line of wgMulti) {
      wgLines.push({ text: `  ${line}`, stepIndex });
    }
  };

  const pushSsa = (type: WgslType, sgExpr: string, wgExpr: string, tok: SourceToken): StackItem => {
    const id = `t${nextSsa++}`;
    emitBoth(`let ${id}: ${type} = ${sgExpr};`, `let ${id}: ${type} = ${wgExpr};`);
    const item: StackItem = { id, type, originToken: tok.index };
    stack.push(item);
    return item;
  };

  const pop = (tok: SourceToken): StackItem => {
    if (stack.length === 0) {
      throw new WarpCompilerError(tok, `Stack underflow at \`${tok.raw}\`.`);
    }
    return stack.pop()!;
  };

  const requireF32 = (item: StackItem, tok: SourceToken): string => {
    if (item.type === "f32") return item.id;
    if (item.type === "u32" || item.type === "i32") return `f32(${item.id})`;
    throw new WarpCompilerError(tok, `Expected number at \`${tok.raw}\`, got \`${item.type}\`.`);
  };

  const requireU32 = (item: StackItem, tok: SourceToken): string => {
    if (item.type === "u32") return item.id;
    if (item.type === "f32" || item.type === "i32") return `u32(${item.id})`;
    throw new WarpCompilerError(tok, `Expected integer/lane offset at \`${tok.raw}\`, got \`${item.type}\`.`);
  };

  const requireDeltaU32 = (item: StackItem, tok: SourceToken): string => {
    if (item.type === "u32") return `min(${item.id}, 31u)`;
    if (item.type === "i32") return `u32(clamp(${item.id}, 0i, 31i))`;
    if (item.type === "f32") return `u32(clamp(${item.id}, 0.0, 31.0))`;
    throw new WarpCompilerError(tok, `Expected integer/lane offset at \`${tok.raw}\`, got \`${item.type}\`.`);
  };

  const record = (
    tok: SourceToken,
    callStack: string[],
    opKind: OpKind | "warp",
    effect: string,
    before: StackItem[],
    note?: string,
  ) => {
    trace.push({
      stepIndex,
      token: tok,
      callStack: [...callStack],
      word: tok.word,
      opKind,
      stackEffect: effect,
      stackBefore: before,
      stackAfter: [...stack],
      emittedSubgroupsLines: [],
      emittedWorkgroupLines: [],
      note,
    });
    stepIndex++;
  };

  const execList = (list: SourceToken[], callStack: string[]) => {
    for (const tok of list) {
      const w = tok.word;
      const before = [...stack];

      if (wordsMap.has(w)) {
        if (activeCalls.has(w)) {
          throw new WarpCompilerError(tok, `Recursive call \`${w}\` is not allowed on the GPU.`);
        }
        const def = wordsMap.get(w)!;
        record(tok, callStack, "word-call", def.declaredEffect ?? "( inline )", before, `Inlining : ${w}`);
        activeCalls.add(w);
        execList(def.body, [...callStack, w]);
        activeCalls.delete(w);
        continue;
      }

      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(tok.raw)) {
        const num = Number(tok.raw);
        if (!Number.isFinite(num) || Math.abs(num) > 3.4028234663852886e38) {
          throw new WarpCompilerError(
            tok,
            `Float literal \`${tok.raw}\` is non-finite or out of \`f32\` range.`,
          );
        }
        const val = fmtFloat(num);
        pushSsa("f32", val, val, tok);
        record(tok, callStack, "literal", "( -- f32 )", before);
        continue;
      }

      switch (w) {
        case "LANE-ID":
          pushSsa("f32", "f32(lane)", "f32(lane)", tok);
          record(tok, callStack, "input", "( -- 0..31 )", before);
          break;
        case "WARP-SIZE":
          pushSsa("f32", "32.0", "32.0", tok);
          record(tok, callStack, "input", "( -- 32 )", before);
          break;
        case "LOAD":
          pushSsa("f32", "in_buf[gid.x]", "in_buf[gid.x]", tok);
          record(tok, callStack, "io", "( -- val )", before, "Read this lane's input element");
          break;
        case "STORE": {
          const v = pop(tok);
          emitBoth(`out_buf[gid.x] = ${requireF32(v, tok)};`);
          storedOutput = true;
          record(tok, callStack, "io", "( val -- )", before, "Write this lane's output element");
          break;
        }

        // Stack ops (0 GPU instructions!)
        case "DUP": {
          const a = pop(tok);
          stack.push(a, a);
          record(tok, callStack, "stack", "( a -- a a )", before, "0 GPU instructions");
          break;
        }
        case "DROP":
          pop(tok);
          record(tok, callStack, "stack", "( a -- )", before, "0 GPU instructions");
          break;
        case "SWAP": {
          const b = pop(tok), a = pop(tok);
          stack.push(b, a);
          record(tok, callStack, "stack", "( a b -- b a )", before, "0 GPU instructions");
          break;
        }
        case "OVER": {
          const b = pop(tok), a = pop(tok);
          stack.push(a, b, a);
          record(tok, callStack, "stack", "( a b -- a b a )", before, "0 GPU instructions");
          break;
        }
        case "ROT": {
          const c = pop(tok), b = pop(tok), a = pop(tok);
          stack.push(b, c, a);
          record(tok, callStack, "stack", "( a b c -- b c a )", before, "0 GPU instructions");
          break;
        }
        case "-ROT": {
          const c = pop(tok), b = pop(tok), a = pop(tok);
          stack.push(c, a, b);
          record(tok, callStack, "stack", "( a b c -- c a b )", before, "0 GPU instructions");
          break;
        }
        case "NIP": {
          const b = pop(tok);
          pop(tok);
          stack.push(b);
          record(tok, callStack, "stack", "( a b -- b )", before, "0 GPU instructions");
          break;
        }

        // Math & Logic
        case "+":
        case "-":
        case "*":
        case "/": {
          const b = pop(tok), a = pop(tok);
          const expr = `(${requireF32(a, tok)} ${w} ${requireF32(b, tok)})`;
          pushSsa("f32", expr, expr, tok);
          record(tok, callStack, "math", `( a b -- a${w}b )`, before);
          break;
        }
        case "MIN":
        case "MAX": {
          const b = pop(tok), a = pop(tok);
          const expr = `${w.toLowerCase()}(${requireF32(a, tok)}, ${requireF32(b, tok)})`;
          pushSsa("f32", expr, expr, tok);
          record(tok, callStack, "math", `( a b -- ${w.toLowerCase()} )`, before);
          break;
        }
        case "ABS":
        case "SIN":
        case "COS":
        case "FLOOR": {
          const a = pop(tok);
          const expr = `${w.toLowerCase()}(${requireF32(a, tok)})`;
          pushSsa("f32", expr, expr, tok);
          record(tok, callStack, "math", `( x -- ${w.toLowerCase()} )`, before);
          break;
        }
        case "BIT-AND":
        case "BIT-XOR": {
          const b = pop(tok), a = pop(tok);
          const op = w === "BIT-AND" ? "&" : "^";
          const expr = `f32(${requireU32(a, tok)} ${op} ${requireU32(b, tok)})`;
          pushSsa("f32", expr, expr, tok);
          record(tok, callStack, "logic", `( a b -- a${op}b )`, before);
          break;
        }
        case "<":
        case ">":
        case "<=":
        case ">=":
        case "=":
        case "!=": {
          const b = pop(tok), a = pop(tok);
          const op = w === "=" ? "==" : w;
          if ((w === "=" || w === "!=") && a.type === "bool" && b.type === "bool") {
            const expr = `(${a.id} ${op} ${b.id})`;
            pushSsa("bool", expr, expr, tok);
          } else {
            const expr = `(${requireF32(a, tok)} ${op} ${requireF32(b, tok)})`;
            pushSsa("bool", expr, expr, tok);
          }
          record(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "AND":
        case "OR": {
          const b = pop(tok), a = pop(tok);
          if (a.type !== "bool" || b.type !== "bool") {
            throw new WarpCompilerError(tok, `\`${w}\` expects two booleans.`);
          }
          const op = w === "AND" ? "&&" : "||";
          pushSsa("bool", `(${a.id} ${op} ${b.id})`, `(${a.id} ${op} ${b.id})`, tok);
          record(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "NOT": {
          const a = pop(tok);
          if (a.type !== "bool") throw new WarpCompilerError(tok, "`NOT` expects a boolean.");
          pushSsa("bool", `(!${a.id})`, `(!${a.id})`, tok);
          record(tok, callStack, "logic", "( bool -- !bool )", before);
          break;
        }
        case "SELECT": {
          const cond = pop(tok), tVal = pop(tok), fVal = pop(tok);
          if (cond.type !== "bool") throw new WarpCompilerError(tok, "`SELECT` expects a bool on top.");
          const expr = `select(${requireF32(fVal, tok)}, ${requireF32(tVal, tok)}, ${cond.id})`;
          pushSsa("f32", expr, expr, tok);
          record(tok, callStack, "logic", "( f t cond -- val )", before);
          break;
        }

        // Warp-Forth enforces strictly branchless lockstep execution for warp uniformity
        case "IF":
        case "ELSE":
        case "THEN":
          throw new WarpCompilerError(
            tok,
            `Divergent \`${w}\` is not allowed in Warp-Forth — all 32 lanes must stay in uniform lockstep for warp shuffles.`,
            "Replace `IF` with branchless `SELECT ( falseVal trueVal cond -- val )`.",
          );

        // --- WARP-AS-A-STACK COLLECTIVE WORDS ---
        case "SHFL-XOR": {
          usesSubgroupOps = true;
          const mask = pop(tok);
          const val = pop(tok);
          const vExpr = requireF32(val, tok);
          const mExpr = requireU32(mask, tok);
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = subgroupShuffleXor(${vExpr}, (${mExpr} & 31u));`,
            [
              `wg_scratch[lane] = ${vExpr};`,
              `workgroupBarrier();`,
              `let ${id}: f32 = wg_scratch[lane ^ (${mExpr} & 31u)];`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(
            tok,
            callStack,
            "warp",
            "( val mask -- neighborVal )",
            before,
            "Cross-lane butterfly exchange: lane ↔ (lane XOR mask)",
          );
          break;
        }

        case "SHFL-UP": {
          usesSubgroupOps = true;
          const delta = pop(tok);
          const val = pop(tok);
          const vExpr = requireF32(val, tok);
          const dExpr = requireDeltaU32(delta, tok);
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = subgroupShuffleUp(${vExpr}, ${dExpr});`,
            [
              `wg_scratch[lane] = ${vExpr};`,
              `workgroupBarrier();`,
              `let ${id}_d: u32 = ${dExpr};`,
              `let ${id}: f32 = wg_scratch[select(0u, lane - ${id}_d, lane >= ${id}_d)];`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(
            tok,
            callStack,
            "warp",
            "( val delta -- leftVal )",
            before,
            "Pull value from lower lane (lane - delta)",
          );
          break;
        }

        case "SHFL-DOWN": {
          usesSubgroupOps = true;
          const delta = pop(tok);
          const val = pop(tok);
          const vExpr = requireF32(val, tok);
          const dExpr = requireDeltaU32(delta, tok);
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = subgroupShuffleDown(${vExpr}, ${dExpr});`,
            [
              `wg_scratch[lane] = ${vExpr};`,
              `workgroupBarrier();`,
              `let ${id}_d: u32 = ${dExpr};`,
              `let ${id}: f32 = wg_scratch[select(31u, lane + ${id}_d, ${id}_d < 32u - lane)];`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(
            tok,
            callStack,
            "warp",
            "( val delta -- rightVal )",
            before,
            "Pull value from higher lane (lane + delta)",
          );
          break;
        }

        case "W-SUM": {
          usesSubgroupOps = true;
          const val = pop(tok);
          const vExpr = requireF32(val, tok);
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = subgroupAdd(${vExpr});`,
            [
              `wg_scratch[lane] = ${vExpr};`,
              `workgroupBarrier();`,
              `var ${id}_acc: f32 = 0.0; for (var k: u32 = 0u; k < 32u; k++) { ${id}_acc += wg_scratch[k]; }`,
              `let ${id}: f32 = ${id}_acc;`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(tok, callStack, "warp", "( val -- warpSum )", before, "Hardware warp-wide sum");
          break;
        }

        case "W-SCAN": {
          usesSubgroupOps = true;
          const val = pop(tok);
          const vExpr = requireF32(val, tok);
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = subgroupInclusiveAdd(${vExpr});`,
            [
              `wg_scratch[lane] = ${vExpr};`,
              `workgroupBarrier();`,
              `var ${id}_acc: f32 = 0.0; for (var k: u32 = 0u; k <= lane; k++) { ${id}_acc += wg_scratch[k]; }`,
              `let ${id}: f32 = ${id}_acc;`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(tok, callStack, "warp", "( val -- prefixSum )", before, "Inclusive prefix sum across 32 lanes");
          break;
        }

        case "W-BALLOT": {
          usesSubgroupOps = true;
          const cond = pop(tok);
          if (cond.type !== "bool") throw new WarpCompilerError(tok, "`W-BALLOT` expects a bool.");
          const id = `t${nextSsa++}`;
          emitWorkgroupMulti(
            `let ${id}: f32 = f32(countOneBits(subgroupBallot(${cond.id}).x));`,
            [
              `wg_scratch[lane] = select(0.0, 1.0, ${cond.id});`,
              `workgroupBarrier();`,
              `var ${id}_cnt: f32 = 0.0; for (var k: u32 = 0u; k < 32u; k++) { ${id}_cnt += wg_scratch[k]; }`,
              `let ${id}: f32 = ${id}_cnt;`,
              `workgroupBarrier();`,
            ],
          );
          stack.push({ id, type: "f32", originToken: tok.index });
          record(tok, callStack, "warp", "( bool -- countTrue )", before, "Count lanes where top-of-stack is TRUE");
          break;
        }

        default:
          throw new WarpCompilerError(tok, `Unknown Warp-Forth word \`${tok.raw}\`.`);
      }
    }
  };

  try {
    execList(entryTokens, entryCallStack);
    if (!storedOutput && entryTokens.length > 0) {
      throw new WarpCompilerError(
        entryTokens[entryTokens.length - 1],
        "Kernel never called `STORE` to write each lane's output.",
        "Add `STORE` at the end of your kernel.",
      );
    }
    if (stack.length > 0) {
      throw new WarpCompilerError(
        entryTokens[entryTokens.length - 1],
        `Stack not empty after \`STORE\` (${stack.length} leftover item(s)).`,
      );
    }
  } catch (err) {
    if (err instanceof WarpCompilerError) {
      return failWarp(tokens, wordsList, {
        tokenIndex: err.token.index,
        token: err.token,
        message: err.message,
        hint: err.hint,
      });
    }
    throw err;
  }

  // Assemble Native Subgroups WGSL
  const sgHeader = [
    `enable subgroups;`,
    ``,
    `@group(0) @binding(0) var<storage, read> in_buf: array<f32>;`,
    `@group(0) @binding(1) var<storage, read_write> out_buf: array<f32>;`,
    ``,
    `@compute @workgroup_size(32)`,
    `fn main(`,
    `  @builtin(global_invocation_id) gid: vec3u,`,
    `  @builtin(local_invocation_id) lid: vec3u,`,
    `) {`,
    `  let lane: u32 = lid.x;`,
  ];
  const sgBody: string[] = [];
  for (let i = 0; i < sgLines.length; i++) {
    const ln = sgLines[i];
    sgBody.push(ln.text);
    trace[ln.stepIndex]?.emittedSubgroupsLines.push(sgHeader.length + i + 1);
  }
  const wgslSubgroups = [...sgHeader, ...sgBody, `}`].join("\n");

  // Assemble Portable Workgroup Fallback WGSL
  const wgHeader = [
    `@group(0) @binding(0) var<storage, read> in_buf: array<f32>;`,
    `@group(0) @binding(1) var<storage, read_write> out_buf: array<f32>;`,
    `var<workgroup> wg_scratch: array<f32, 32>;`,
    ``,
    `@compute @workgroup_size(32)`,
    `fn main(`,
    `  @builtin(global_invocation_id) gid: vec3u,`,
    `  @builtin(local_invocation_id) lid: vec3u,`,
    `) {`,
    `  let lane: u32 = lid.x;`,
  ];
  const wgBody: string[] = [];
  for (let i = 0; i < wgLines.length; i++) {
    const ln = wgLines[i];
    wgBody.push(ln.text);
    trace[ln.stepIndex]?.emittedWorkgroupLines.push(wgHeader.length + i + 1);
  }
  const wgslWorkgroup = [...wgHeader, ...wgBody, `}`].join("\n");

  return {
    ok: true,
    tokens,
    wgslSubgroups,
    wgslWorkgroup,
    trace,
    words: wordsList,
    usesSubgroupOps,
  };
}

function failWarp(
  tokens: SourceToken[],
  words: DefinedWord[],
  error: CompileError,
): WarpCompileResult {
  return {
    ok: false,
    tokens,
    trace: [],
    words,
    usesSubgroupOps: false,
    error,
  };
}
