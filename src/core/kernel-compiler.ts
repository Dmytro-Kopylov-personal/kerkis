import type {
  CompileError,
  CompileResult,
  DefinedWord,
  OpKind,
  SourceToken,
  StackItem,
  TraceStep,
  WgslType,
} from "./types.ts";

/**
 * Lex Forth source into SourceTokens with exact character spans.
 * Supports `\ ...` line comments and `( ... )` parenthesized comments.
 * Captures `( ... )` comments immediately after `: NAME` as stack-effect hints.
 */
export function tokenize(source: string): {
  tokens: SourceToken[];
  stackComments: Map<number, string>;
} {
  const tokens: SourceToken[] = [];
  const stackComments = new Map<number, string>();
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = () => {
    if (source[i] === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
    i++;
  };

  while (i < source.length) {
    // Skip whitespace
    if (/\s/.test(source[i])) {
      advance();
      continue;
    }

    // Line comment: `\` followed by whitespace or EOL
    if (
      source[i] === "\\" &&
      (i + 1 === source.length || /\s/.test(source[i + 1]))
    ) {
      while (i < source.length && source[i] !== "\n") {
        advance();
      }
      continue;
    }

    // Parenthesized comment: `(` followed by whitespace or `)`
    if (
      source[i] === "(" &&
      (i + 1 === source.length || /\s/.test(source[i + 1]))
    ) {
      const commentStart = i;
      advance(); // consume '('
      while (i < source.length && source[i] !== ")") {
        advance();
      }
      if (i < source.length && source[i] === ")") {
        advance();
      }
      const text = source.slice(commentStart, i).trim();
      // Attach to previous token if it was a word name following `:`
      if (
        tokens.length >= 2 &&
        tokens[tokens.length - 2].word === ":"
      ) {
        stackComments.set(tokens[tokens.length - 1].index, text);
      }
      continue;
    }

    // Regular whitespace-delimited token
    const start = i;
    const startLine = line;
    const startCol = col;
    while (i < source.length && !/\s/.test(source[i])) {
      advance();
    }
    const raw = source.slice(start, i);
    tokens.push({
      index: tokens.length,
      raw,
      word: raw.toUpperCase(),
      start,
      end: i,
      line: startLine,
      col: startCol,
    });
  }

  return { tokens, stackComments };
}

function isVecType(t: WgslType): boolean {
  return t === "vec2f" || t === "vec3f" || t === "vec4f";
}

function isNumericFloatOrVec(t: WgslType): boolean {
  return t === "f32" || isVecType(t);
}

function formatFloatLiteral(n: number): string {
  if (!Number.isFinite(n)) return "0.0";
  const s = String(n);
  if (s.includes(".") || s.includes("e") || s.includes("E")) return s;
  return `${s}.0`;
}

interface EmittedLine {
  text: string;
  stepIndex: number;
}

class CompilerError extends Error {
  token: SourceToken;
  hint?: string;
  constructor(token: SourceToken, message: string, hint?: string) {
    super(message);
    this.token = token;
    this.hint = hint;
  }
}

interface IfFrame {
  kind: "if";
  ifToken: SourceToken;
  condId: string;
  preStack: StackItem[];
  preRstack: StackItem[];
  inElse: boolean;
  thenLines: EmittedLine[];
  thenStack?: StackItem[];
  elseLines: EmittedLine[];
  savedLines: EmittedLine[];
}

interface DoFrame {
  kind: "do";
  doToken: SourceToken;
  limitId: string;
  startId: string;
  loopVar: string;
  loopFloatVar: string;
  carriedVars: { varName: string; type: WgslType }[];
  preRstack: StackItem[];
  bodyLines: EmittedLine[];
  savedLines: EmittedLine[];
}

type ControlFrame = IfFrame | DoFrame;

/**
 * Compile a Kerkis Stage 1 Forth kernel into typed SSA WGSL + per-token trace.
 */
export function compileForthKernel(source: string): CompileResult {
  const { tokens, stackComments } = tokenize(source);
  const wordsMap = new Map<string, DefinedWord>();
  const wordsList: DefinedWord[] = [];
  const mainTokens: SourceToken[] = [];

  // Phase 1: Parse `: NAME ... ;` definitions and collect top-level tokens
  let p = 0;
  while (p < tokens.length) {
    const tok = tokens[p];
    if (tok.word === ":") {
      if (p + 1 >= tokens.length) {
        return fail(tokens, wordsList, {
          tokenIndex: tok.index,
          token: tok,
          message: "Expected a word name after `:`.",
        });
      }
      const nameTok = tokens[p + 1];
      if (nameTok.word === ";" || nameTok.word === ":") {
        return fail(tokens, wordsList, {
          tokenIndex: nameTok.index,
          token: nameTok,
          message: `Invalid word name \`${nameTok.raw}\` after \`:\`.`,
        });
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
          return fail(tokens, wordsList, {
            tokenIndex: tokens[p].index,
            token: tokens[p],
            message: `Nested \`:\` inside definition of \`${nameTok.word}\`. Missing \`;\`?`,
          });
        }
        body.push(tokens[p]);
        p++;
      }
      if (!closed) {
        return fail(tokens, wordsList, {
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
      return fail(tokens, wordsList, {
        tokenIndex: tok.index,
        token: tok,
        message: "Unexpected `;` outside of a `: NAME ... ;` definition.",
      });
    } else {
      mainTokens.push(tok);
      p++;
    }
  }

  // If no top-level tokens, run `: MAIN` if defined
  const entryTokens =
    mainTokens.length > 0
      ? mainTokens
      : wordsMap.has("MAIN")
        ? wordsMap.get("MAIN")!.body
        : [];

  const entryCallStack =
    mainTokens.length === 0 && wordsMap.has("MAIN") ? ["MAIN"] : [];

  if (entryTokens.length === 0) {
    return fail(tokens, wordsList, {
      tokenIndex: 0,
      message: "Kernel is empty — push a color and finish with `PX!`.",
      hint: "Example: `0.94 0.30 0.16 RGB PX!` or define `: MAIN ... PX! ;`.",
    });
  }

  // Phase 2: Symbolic stack execution -> SSA WGSL
  let nextSsa = 0;
  let nextMerge = 0;
  let nextLoop = 0;
  let stack: StackItem[] = [];
  let rstack: StackItem[] = [];
  const trace: TraceStep[] = [];
  let lines: EmittedLine[] = [];
  const controlStack: ControlFrame[] = [];
  const activeCallChain = new Set<string>(entryCallStack);
  let maxStackDepth = 0;
  let usedPingPong = false;
  let usedHash = false;
  let wrotePixel = false;
  let currentStepIndex = 0;
  let indentLevel = 1;

  const indent = () => "  ".repeat(indentLevel);

  const emitLine = (text: string) => {
    lines.push({ text: `${indent()}${text}`, stepIndex: currentStepIndex });
  };

  const pushSsa = (
    type: WgslType,
    expr: string,
    token: SourceToken,
    label?: string,
  ): StackItem => {
    const id = `t${nextSsa++}`;
    emitLine(`let ${id}: ${type} = ${expr};`);
    const item: StackItem = { id, type, originToken: token.index, label };
    stack.push(item);
    if (stack.length > maxStackDepth) maxStackDepth = stack.length;
    return item;
  };

  const pop = (token: SourceToken, expectedDesc?: string): StackItem => {
    if (stack.length === 0) {
      throw new CompilerError(
        token,
        `Stack underflow at \`${token.raw}\`${expectedDesc ? ` (needs ${expectedDesc})` : ""}.`,
        "Push enough values before calling this word.",
      );
    }
    return stack.pop()!;
  };

  const requireType = (
    item: StackItem,
    expected: WgslType | WgslType[],
    token: SourceToken,
  ) => {
    const allowed = Array.isArray(expected) ? expected : [expected];
    if (!allowed.includes(item.type)) {
      throw new CompilerError(
        token,
        `Type mismatch at \`${token.raw}\`: got \`${item.type}\`, expected ${allowed.map((t) => `\`${t}\``).join(" or ")}.`,
      );
    }
  };

  const broadcastResultType = (
    a: StackItem,
    b: StackItem,
    token: SourceToken,
  ): WgslType => {
    if (a.type === b.type && (isNumericFloatOrVec(a.type) || a.type === "i32" || a.type === "u32")) {
      return a.type;
    }
    if (isVecType(a.type) && b.type === "f32") return a.type;
    if (a.type === "f32" && isVecType(b.type)) return b.type;
    throw new CompilerError(
      token,
      `Cannot combine \`${a.type}\` and \`${b.type}\` with \`${token.raw}\`.`,
    );
  };

  const toF32Expr = (item: StackItem, token: SourceToken): string => {
    if (item.type === "f32") return item.id;
    if (item.type === "i32" || item.type === "u32") return `f32(${item.id})`;
    throw new CompilerError(
      token,
      `Expected a numeric scalar at \`${token.raw}\`, got \`${item.type}\`.`,
    );
  };

  const toI32Expr = (item: StackItem, token: SourceToken): string => {
    if (item.type === "i32") return item.id;
    if (item.type === "f32" || item.type === "u32") return `i32(${item.id})`;
    throw new CompilerError(
      token,
      `Expected a numeric scalar at \`${token.raw}\`, got \`${item.type}\`.`,
    );
  };

  const assertRstackMatches = (
    expected: StackItem[],
    token: SourceToken,
    construct: string,
  ) => {
    if (rstack.length !== expected.length) {
      throw new CompilerError(
        token,
        `Unbalanced return stack in \`${construct}\`: expected depth ${expected.length}, got ${rstack.length}.`,
        "Balance every `>R` with a matching `R>` inside the same branch or loop body.",
      );
    }
    for (let k = 0; k < expected.length; k++) {
      if (rstack[k].type !== expected[k].type || rstack[k].id !== expected[k].id) {
        throw new CompilerError(
          token,
          `Return stack slot ${k} modified across \`${construct}\` (\`${expected[k].type}\` vs \`${rstack[k].type}\`).`,
          "Avoid mutating return-stack entries owned outside the branch or loop body.",
        );
      }
    }
  };

  const recordStep = (
    token: SourceToken,
    callStack: string[],
    opKind: OpKind,
    stackEffect: string,
    stackBefore: StackItem[],
    note?: string,
  ) => {
    trace.push({
      stepIndex: currentStepIndex,
      token,
      callStack: [...callStack],
      word: token.word,
      opKind,
      stackEffect,
      stackBefore,
      stackAfter: [...stack],
      rstackDepthAfter: rstack.length,
      emittedLines: [], // filled after final WGSL assembly
      note,
    });
    currentStepIndex++;
  };

  const execTokenList = (list: SourceToken[], callStack: string[]) => {
    for (const tok of list) {
      const w = tok.word;
      const before = [...stack];

      // 1. User-defined word inline expansion
      if (wordsMap.has(w)) {
        if (activeCallChain.has(w)) {
          throw new CompilerError(
            tok,
            `Recursive call to \`${w}\` is not allowed in GPU kernels.`,
            "Use bounded `N 0 DO ... LOOP` or ping-pong `PX@` / `PX!` instead.",
          );
        }
        const def = wordsMap.get(w)!;
        const depthBeforeCall = stack.length;
        recordStep(
          tok,
          callStack,
          "word-call",
          def.declaredEffect ?? "( inline )",
          before,
          `Inlining : ${def.name} ... ;`,
        );
        activeCallChain.add(w);
        execTokenList(def.body, [...callStack, w]);
        activeCallChain.delete(w);
        const netDelta = stack.length - depthBeforeCall;
        def.inferredInputs = Math.max(0, -netDelta);
        def.inferredOutputs = Math.max(0, netDelta);
        continue;
      }

      // 2. Numeric & boolean literals
      if (/^[+-]?\d+i$/i.test(tok.raw)) {
        const val = parseInt(tok.raw.slice(0, -1), 10);
        if (!Number.isSafeInteger(val) || val < -2147483648 || val > 2147483647) {
          throw new CompilerError(
            tok,
            `\`i32\` literal \`${tok.raw}\` is out of 32-bit signed integer range (-2147483648..2147483647).`,
          );
        }
        pushSsa("i32", `${val}i`, tok, tok.raw);
        recordStep(tok, callStack, "literal", "( -- i32 )", before);
        continue;
      }
      if (/^\d+u$/i.test(tok.raw)) {
        const val = parseInt(tok.raw.slice(0, -1), 10);
        if (!Number.isSafeInteger(val) || val < 0 || val > 4294967295) {
          throw new CompilerError(
            tok,
            `\`u32\` literal \`${tok.raw}\` is out of 32-bit unsigned integer range (0..4294967295).`,
          );
        }
        pushSsa("u32", `${val}u`, tok, tok.raw);
        recordStep(tok, callStack, "literal", "( -- u32 )", before);
        continue;
      }
      if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(tok.raw)) {
        const val = Number(tok.raw);
        if (!Number.isFinite(val) || Math.abs(val) > 3.4028234663852886e38) {
          throw new CompilerError(
            tok,
            `Float literal \`${tok.raw}\` is non-finite or out of \`f32\` range.`,
          );
        }
        pushSsa("f32", formatFloatLiteral(val), tok, tok.raw);
        recordStep(tok, callStack, "literal", "( -- f32 )", before);
        continue;
      }

      // 3. Builtin words
      switch (w) {
        // Constants
        case "TRUE":
          pushSsa("bool", "true", tok, "true");
          recordStep(tok, callStack, "literal", "( -- bool )", before);
          break;
        case "FALSE":
          pushSsa("bool", "false", tok, "false");
          recordStep(tok, callStack, "literal", "( -- bool )", before);
          break;
        case "PI":
          pushSsa("f32", "3.14159265", tok, "PI");
          recordStep(tok, callStack, "literal", "( -- f32 )", before);
          break;
        case "TAU":
          pushSsa("f32", "6.28318530", tok, "TAU");
          recordStep(tok, callStack, "literal", "( -- f32 )", before);
          break;

        // Inputs
        case "X":
          pushSsa("f32", "uv.x", tok, "uv.x");
          recordStep(tok, callStack, "input", "( -- x )", before);
          break;
        case "Y":
          pushSsa("f32", "uv.y", tok, "uv.y");
          recordStep(tok, callStack, "input", "( -- y )", before);
          break;
        case "UV":
          pushSsa("vec2f", "uv", tok, "uv");
          recordStep(tok, callStack, "input", "( -- vec2f )", before);
          break;
        case "IX":
          pushSsa("f32", "f32(gid.x)", tok, "gid.x");
          recordStep(tok, callStack, "input", "( -- ix )", before);
          break;
        case "IY":
          pushSsa("f32", "f32(gid.y)", tok, "gid.y");
          recordStep(tok, callStack, "input", "( -- iy )", before);
          break;
        case "W":
          pushSsa("f32", "u.width", tok, "width");
          recordStep(tok, callStack, "input", "( -- w )", before);
          break;
        case "H":
          pushSsa("f32", "u.height", tok, "height");
          recordStep(tok, callStack, "input", "( -- h )", before);
          break;
        case "T":
          pushSsa("f32", "u.time", tok, "time");
          recordStep(tok, callStack, "input", "( -- t )", before);
          break;
        case "DT":
          pushSsa("f32", "u.dt", tok, "dt");
          recordStep(tok, callStack, "input", "( -- dt )", before);
          break;
        case "FRAME":
          pushSsa("f32", "f32(u.frame)", tok, "frame");
          recordStep(tok, callStack, "input", "( -- frame )", before);
          break;
        case "MX":
          pushSsa("f32", "u.mouseX", tok, "mouse.x");
          recordStep(tok, callStack, "input", "( -- mx )", before);
          break;
        case "MY":
          pushSsa("f32", "u.mouseY", tok, "mouse.y");
          recordStep(tok, callStack, "input", "( -- my )", before);
          break;
        case "MDOWN":
          pushSsa("bool", "(u.mouseDown != 0u)", tok, "mdown");
          recordStep(tok, callStack, "input", "( -- bool )", before);
          break;

        // Zero-instruction compile-time stack ops
        case "DUP": {
          const a = pop(tok, "1 value");
          stack.push(a, a);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( a -- a a )",
            before,
            "Compile-time stack alias (no WGSL emitted)",
          );
          break;
        }
        case "DROP": {
          pop(tok, "1 value");
          recordStep(
            tok,
            callStack,
            "stack",
            "( a -- )",
            before,
            "Compile-time stack pop (no WGSL emitted)",
          );
          break;
        }
        case "SWAP": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          stack.push(b, a);
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- b a )",
            before,
            "Compile-time register rename (no WGSL emitted)",
          );
          break;
        }
        case "OVER": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          stack.push(a, b, a);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- a b a )",
            before,
            "Compile-time stack alias (no WGSL emitted)",
          );
          break;
        }
        case "ROT": {
          const c = pop(tok, "3 values");
          const b = pop(tok, "3 values");
          const a = pop(tok, "3 values");
          stack.push(b, c, a);
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b c -- b c a )",
            before,
            "Compile-time register rotation (no WGSL emitted)",
          );
          break;
        }
        case "-ROT": {
          const c = pop(tok, "3 values");
          const b = pop(tok, "3 values");
          const a = pop(tok, "3 values");
          stack.push(c, a, b);
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b c -- c a b )",
            before,
            "Compile-time register rotation (no WGSL emitted)",
          );
          break;
        }
        case "NIP": {
          const b = pop(tok, "2 values");
          pop(tok, "2 values");
          stack.push(b);
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- b )",
            before,
            "Compile-time stack edit (no WGSL emitted)",
          );
          break;
        }
        case "TUCK": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          stack.push(b, a, b);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- b a b )",
            before,
            "Compile-time stack edit (no WGSL emitted)",
          );
          break;
        }
        case "2DUP": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          stack.push(a, b, a, b);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- a b a b )",
            before,
            "Compile-time stack alias (no WGSL emitted)",
          );
          break;
        }
        case "2DROP": {
          pop(tok, "2 values");
          pop(tok, "2 values");
          recordStep(
            tok,
            callStack,
            "stack",
            "( a b -- )",
            before,
            "Compile-time stack pop (no WGSL emitted)",
          );
          break;
        }
        case ">R": {
          const a = pop(tok, "1 value");
          rstack.push(a);
          recordStep(
            tok,
            callStack,
            "stack",
            "( a -- ) ( R: -- a )",
            before,
            "Stashed on compile-time return stack (no WGSL emitted)",
          );
          break;
        }
        case "R>": {
          if (rstack.length === 0) {
            throw new CompilerError(tok, "Return stack underflow at `R>`.");
          }
          const a = rstack.pop()!;
          stack.push(a);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( -- a ) ( R: a -- )",
            before,
            "Popped from compile-time return stack (no WGSL emitted)",
          );
          break;
        }
        case "R@": {
          if (rstack.length === 0) {
            throw new CompilerError(tok, "Return stack underflow at `R@`.");
          }
          const a = rstack[rstack.length - 1];
          stack.push(a);
          if (stack.length > maxStackDepth) maxStackDepth = stack.length;
          recordStep(
            tok,
            callStack,
            "stack",
            "( -- a ) ( R: a -- a )",
            before,
            "Copied from compile-time return stack (no WGSL emitted)",
          );
          break;
        }

        // Binary arithmetic (supports scalar-vector broadcast)
        case "+":
        case "-":
        case "*":
        case "/": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          const resType = broadcastResultType(a, b, tok);
          // WGSL allows vec * f32 and vec / f32 directly, but vec + f32 needs vecNf(f32)
          let lhs = a.id;
          let rhs = b.id;
          if ((w === "+" || w === "-") && isVecType(resType)) {
            if (a.type === "f32") lhs = `${resType}(${a.id})`;
            if (b.type === "f32") rhs = `${resType}(${b.id})`;
          } else if (w === "/" && isVecType(resType) && a.type === "f32") {
            lhs = `${resType}(${a.id})`;
          }
          pushSsa(resType, `(${lhs} ${w} ${rhs})`, tok);
          recordStep(tok, callStack, "math", `( a b -- a${w}b )`, before);
          break;
        }

        case "MOD": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          const resType = broadcastResultType(a, b, tok);
          if (!isNumericFloatOrVec(resType)) {
            throw new CompilerError(tok, "`MOD` expects f32 or vecNf inputs.");
          }
          const lhs = a.type === "f32" && isVecType(resType) ? `${resType}(${a.id})` : a.id;
          const rhs = b.type === "f32" && isVecType(resType) ? `${resType}(${b.id})` : b.id;
          pushSsa(resType, `(${lhs} - ${rhs} * floor(${lhs} / ${rhs}))`, tok);
          recordStep(tok, callStack, "math", "( a b -- mod )", before);
          break;
        }

        // Unary math
        case "NEG": {
          const a = pop(tok, "1 value");
          if (!isNumericFloatOrVec(a.type) && a.type !== "i32") {
            throw new CompilerError(tok, `Cannot negate \`${a.type}\`.`);
          }
          pushSsa(a.type, `(-${a.id})`, tok);
          recordStep(tok, callStack, "math", "( x -- -x )", before);
          break;
        }
        case "ABS":
        case "SIN":
        case "COS":
        case "TAN":
        case "SQRT":
        case "EXP":
        case "LOG":
        case "FLOOR":
        case "CEIL":
        case "ROUND":
        case "FRACT":
        case "SIGN": {
          const a = pop(tok, "1 value");
          if (!isNumericFloatOrVec(a.type)) {
            throw new CompilerError(tok, `\`${w}\` expects f32 or vecNf, got \`${a.type}\`.`);
          }
          pushSsa(a.type, `${w.toLowerCase()}(${a.id})`, tok);
          recordStep(tok, callStack, "math", `( x -- ${w.toLowerCase()}(x) )`, before);
          break;
        }
        case "SAT": {
          const a = pop(tok, "1 value");
          if (!isNumericFloatOrVec(a.type)) {
            throw new CompilerError(tok, `\`SAT\` expects f32 or vecNf, got \`${a.type}\`.`);
          }
          pushSsa(a.type, `saturate(${a.id})`, tok);
          recordStep(tok, callStack, "math", "( x -- clamp01 )", before);
          break;
        }

        // Binary math functions
        case "MIN":
        case "MAX":
        case "POW":
        case "ATAN2":
        case "STEP": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          const resType = broadcastResultType(a, b, tok);
          if (!isNumericFloatOrVec(resType)) {
            throw new CompilerError(tok, `\`${w}\` expects f32 or vecNf.`);
          }
          const lhs = a.type === "f32" && isVecType(resType) ? `${resType}(${a.id})` : a.id;
          const rhs = b.type === "f32" && isVecType(resType) ? `${resType}(${b.id})` : b.id;
          pushSsa(resType, `${w.toLowerCase()}(${lhs}, ${rhs})`, tok);
          recordStep(tok, callStack, "math", `( a b -- ${w.toLowerCase()} )`, before);
          break;
        }

        // Ternary math
        case "CLAMP": {
          const hi = pop(tok, "3 values");
          const lo = pop(tok, "3 values");
          const x = pop(tok, "3 values");
          if (!isNumericFloatOrVec(x.type)) {
            throw new CompilerError(tok, "`CLAMP` expects f32 or vecNf.");
          }
          const t = x.type;
          const loExpr = lo.type === "f32" && isVecType(t) ? `${t}(${lo.id})` : lo.id;
          const hiExpr = hi.type === "f32" && isVecType(t) ? `${t}(${hi.id})` : hi.id;
          if (lo.type !== t && lo.type !== "f32") {
            throw new CompilerError(tok, `\`CLAMP\` lower bound type \`${lo.type}\` mismatches \`${t}\`.`);
          }
          if (hi.type !== t && hi.type !== "f32") {
            throw new CompilerError(tok, `\`CLAMP\` upper bound type \`${hi.type}\` mismatches \`${t}\`.`);
          }
          pushSsa(t, `clamp(${x.id}, ${loExpr}, ${hiExpr})`, tok);
          recordStep(tok, callStack, "math", "( x lo hi -- y )", before);
          break;
        }
        case "MIX": {
          const factor = pop(tok, "3 values");
          const b = pop(tok, "3 values");
          const a = pop(tok, "3 values");
          if (a.type !== b.type || !isNumericFloatOrVec(a.type)) {
            throw new CompilerError(
              tok,
              `\`MIX\` expects matching f32/vecNf inputs, got \`${a.type}\` and \`${b.type}\`.`,
            );
          }
          if (factor.type !== "f32" && factor.type !== a.type) {
            throw new CompilerError(tok, `\`MIX\` factor must be f32 or \`${a.type}\`.`);
          }
          pushSsa(a.type, `mix(${a.id}, ${b.id}, ${factor.id})`, tok);
          recordStep(tok, callStack, "math", "( a b t -- mix )", before);
          break;
        }
        case "SMOOTHSTEP": {
          const x = pop(tok, "3 values");
          const e1 = pop(tok, "3 values");
          const e0 = pop(tok, "3 values");
          if (!isNumericFloatOrVec(x.type)) {
            throw new CompilerError(tok, "`SMOOTHSTEP` expects f32 or vecNf.");
          }
          const t = x.type;
          if (e0.type !== t && e0.type !== "f32") {
            throw new CompilerError(tok, `\`SMOOTHSTEP\` lower edge type \`${e0.type}\` mismatches \`${t}\`.`);
          }
          if (e1.type !== t && e1.type !== "f32") {
            throw new CompilerError(tok, `\`SMOOTHSTEP\` upper edge type \`${e1.type}\` mismatches \`${t}\`.`);
          }
          const e0Expr = e0.type === "f32" && isVecType(t) ? `${t}(${e0.id})` : e0.id;
          const e1Expr = e1.type === "f32" && isVecType(t) ? `${t}(${e1.id})` : e1.id;
          pushSsa(t, `smoothstep(${e0Expr}, ${e1Expr}, ${x.id})`, tok);
          recordStep(tok, callStack, "math", "( e0 e1 x -- s )", before);
          break;
        }

        // Vector math
        case "LENGTH": {
          const v = pop(tok, "1 vector");
          if (!isVecType(v.type)) {
            throw new CompilerError(tok, `\`LENGTH\` expects a vector, got \`${v.type}\`.`);
          }
          pushSsa("f32", `length(${v.id})`, tok);
          recordStep(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case "NORMALIZE": {
          const v = pop(tok, "1 vector");
          if (!isVecType(v.type)) {
            throw new CompilerError(tok, `\`NORMALIZE\` expects a vector, got \`${v.type}\`.`);
          }
          pushSsa(v.type, `normalize(${v.id})`, tok);
          recordStep(tok, callStack, "vector", "( v -- v' )", before);
          break;
        }
        case "DOT":
        case "DISTANCE": {
          const b = pop(tok, "2 vectors");
          const a = pop(tok, "2 vectors");
          if (!isVecType(a.type) || a.type !== b.type) {
            throw new CompilerError(
              tok,
              `\`${w}\` expects two matching vectors, got \`${a.type}\` and \`${b.type}\`.`,
            );
          }
          pushSsa("f32", `${w.toLowerCase()}(${a.id}, ${b.id})`, tok);
          recordStep(tok, callStack, "vector", `( a b -- f32 )`, before);
          break;
        }
        case "HASH": {
          const y = pop(tok, "2 scalars");
          const x = pop(tok, "2 scalars");
          usedHash = true;
          pushSsa("f32", `kerkis_hash21(vec2f(${toF32Expr(x, tok)}, ${toF32Expr(y, tok)}))`, tok);
          recordStep(tok, callStack, "math", "( x y -- rand01 )", before);
          break;
        }

        // Comparisons & Logic
        case "<":
        case ">":
        case "<=":
        case ">=":
        case "=":
        case "!=": {
          const b = pop(tok, "2 values");
          const a = pop(tok, "2 values");
          if (a.type !== b.type || isVecType(a.type)) {
            throw new CompilerError(
              tok,
              `Comparison \`${w}\` expects matching scalars, got \`${a.type}\` and \`${b.type}\`.`,
            );
          }
          if (a.type === "bool" && w !== "=" && w !== "!=") {
            throw new CompilerError(
              tok,
              `Relational comparison \`${w}\` is not supported on \`bool\` operands.`,
              "Use `=` or `!=` to compare booleans.",
            );
          }
          const wgslOp = w === "=" ? "==" : w;
          pushSsa("bool", `(${a.id} ${wgslOp} ${b.id})`, tok);
          recordStep(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "AND":
        case "OR": {
          const b = pop(tok, "2 bools");
          const a = pop(tok, "2 bools");
          requireType(a, "bool", tok);
          requireType(b, "bool", tok);
          const op = w === "AND" ? "&&" : "||";
          pushSsa("bool", `(${a.id} ${op} ${b.id})`, tok);
          recordStep(tok, callStack, "logic", "( a b -- bool )", before);
          break;
        }
        case "NOT": {
          const a = pop(tok, "1 bool");
          requireType(a, "bool", tok);
          pushSsa("bool", `(!${a.id})`, tok);
          recordStep(tok, callStack, "logic", "( bool -- !bool )", before);
          break;
        }
        case "SELECT": {
          const cond = pop(tok, "3 values (false true cond)");
          const trueVal = pop(tok, "3 values (false true cond)");
          const falseVal = pop(tok, "3 values (false true cond)");
          requireType(cond, "bool", tok);
          if (falseVal.type !== trueVal.type) {
            throw new CompilerError(
              tok,
              `\`SELECT\` branch types mismatch: \`${falseVal.type}\` vs \`${trueVal.type}\`.`,
            );
          }
          pushSsa(falseVal.type, `select(${falseVal.id}, ${trueVal.id}, ${cond.id})`, tok);
          recordStep(tok, callStack, "logic", "( f t cond -- val )", before);
          break;
        }

        // Vector constructors & component accessors
        case "VEC2": {
          const y = pop(tok, "2 scalars");
          const x = pop(tok, "2 scalars");
          pushSsa("vec2f", `vec2f(${toF32Expr(x, tok)}, ${toF32Expr(y, tok)})`, tok);
          recordStep(tok, callStack, "vector", "( x y -- vec2f )", before);
          break;
        }
        case "VEC3": {
          const z = pop(tok, "3 scalars");
          const y = pop(tok, "3 scalars");
          const x = pop(tok, "3 scalars");
          pushSsa(
            "vec3f",
            `vec3f(${toF32Expr(x, tok)}, ${toF32Expr(y, tok)}, ${toF32Expr(z, tok)})`,
            tok,
          );
          recordStep(tok, callStack, "vector", "( x y z -- vec3f )", before);
          break;
        }
        case "RGB": {
          const b = pop(tok, "3 scalars (r g b)");
          const g = pop(tok, "3 scalars (r g b)");
          const r = pop(tok, "3 scalars (r g b)");
          pushSsa(
            "vec4f",
            `vec4f(${toF32Expr(r, tok)}, ${toF32Expr(g, tok)}, ${toF32Expr(b, tok)}, 1.0)`,
            tok,
          );
          recordStep(tok, callStack, "vector", "( r g b -- vec4f )", before);
          break;
        }
        case "RGBA": {
          const a = pop(tok, "4 scalars (r g b a)");
          const b = pop(tok, "4 scalars (r g b a)");
          const g = pop(tok, "4 scalars (r g b a)");
          const r = pop(tok, "4 scalars (r g b a)");
          pushSsa(
            "vec4f",
            `vec4f(${toF32Expr(r, tok)}, ${toF32Expr(g, tok)}, ${toF32Expr(b, tok)}, ${toF32Expr(a, tok)})`,
            tok,
          );
          recordStep(tok, callStack, "vector", "( r g b a -- vec4f )", before);
          break;
        }
        case "UNPACK2": {
          const v = pop(tok, "1 vec2f");
          requireType(v, "vec2f", tok);
          pushSsa("f32", `${v.id}.x`, tok);
          pushSsa("f32", `${v.id}.y`, tok);
          recordStep(tok, callStack, "vector", "( vec2f -- x y )", before);
          break;
        }
        case "UNPACK3": {
          const v = pop(tok, "1 vec3f");
          requireType(v, "vec3f", tok);
          pushSsa("f32", `${v.id}.x`, tok);
          pushSsa("f32", `${v.id}.y`, tok);
          pushSsa("f32", `${v.id}.z`, tok);
          recordStep(tok, callStack, "vector", "( vec3f -- x y z )", before);
          break;
        }
        case "UNPACK4": {
          const v = pop(tok, "1 vec4f");
          requireType(v, "vec4f", tok);
          pushSsa("f32", `${v.id}.x`, tok);
          pushSsa("f32", `${v.id}.y`, tok);
          pushSsa("f32", `${v.id}.z`, tok);
          pushSsa("f32", `${v.id}.w`, tok);
          recordStep(tok, callStack, "vector", "( vec4f -- r g b a )", before);
          break;
        }
        case ".X":
        case ".R": {
          const v = pop(tok, "1 vector");
          if (!isVecType(v.type)) throw new CompilerError(tok, `\`${w}\` expects a vector.`);
          pushSsa("f32", `${v.id}.x`, tok);
          recordStep(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".Y":
        case ".G": {
          const v = pop(tok, "1 vector");
          if (!isVecType(v.type)) throw new CompilerError(tok, `\`${w}\` expects a vector.`);
          pushSsa("f32", `${v.id}.y`, tok);
          recordStep(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".Z":
        case ".B": {
          const v = pop(tok, "1 vector");
          if (v.type !== "vec3f" && v.type !== "vec4f") {
            throw new CompilerError(tok, `\`${w}\` expects vec3f or vec4f.`);
          }
          pushSsa("f32", `${v.id}.z`, tok);
          recordStep(tok, callStack, "vector", "( v -- f32 )", before);
          break;
        }
        case ".W":
        case ".A": {
          const v = pop(tok, "1 vec4f");
          requireType(v, "vec4f", tok);
          pushSsa("f32", `${v.id}.w`, tok);
          recordStep(tok, callStack, "vector", "( vec4f -- f32 )", before);
          break;
        }

        // Pixel I/O
        case "PX@": {
          const y = pop(tok, "2 coordinates (ix iy)");
          const x = pop(tok, "2 coordinates (ix iy)");
          usedPingPong = true;
          pushSsa(
            "vec4f",
            `kerkis_px_load(${toI32Expr(x, tok)}, ${toI32Expr(y, tok)})`,
            tok,
          );
          recordStep(tok, callStack, "io", "( ix iy -- vec4f )", before);
          break;
        }
        case "PX!": {
          const color = pop(tok, "1 vec4f color");
          requireType(color, "vec4f", tok);
          emitLine(`textureStore(out_tex, vec2i(gid.xy), ${color.id});`);
          wrotePixel = true;
          recordStep(tok, callStack, "io", "( vec4f -- )", before);
          break;
        }

        // Structured IF ... ELSE ... THEN
        case "IF": {
          const cond = pop(tok, "1 bool condition");
          requireType(cond, "bool", tok);
          const frame: IfFrame = {
            kind: "if",
            ifToken: tok,
            condId: cond.id,
            preStack: [...stack],
            preRstack: [...rstack],
            inElse: false,
            thenLines: [],
            elseLines: [],
            savedLines: lines,
          };
          controlStack.push(frame);
          lines = frame.thenLines;
          indentLevel++;
          recordStep(tok, callStack, "control", "( bool -- )", before);
          break;
        }
        case "ELSE": {
          const top = controlStack[controlStack.length - 1];
          if (!top || top.kind !== "if" || top.inElse) {
            throw new CompilerError(tok, "Unexpected `ELSE` without matching `IF`.");
          }
          assertRstackMatches(top.preRstack, tok, "IF ... ELSE");
          top.thenStack = [...stack];
          top.inElse = true;
          stack = [...top.preStack];
          rstack = [...top.preRstack];
          lines = top.elseLines;
          recordStep(tok, callStack, "control", "( -- )", before);
          break;
        }
        case "THEN": {
          const top = controlStack.pop();
          if (!top || top.kind !== "if") {
            throw new CompilerError(tok, "Unexpected `THEN` without matching `IF`.");
          }
          assertRstackMatches(top.preRstack, tok, "IF ... THEN");
          const thenStack = top.inElse ? top.thenStack! : [...stack];
          const elseStack = top.inElse ? [...stack] : [...top.preStack];
          if (thenStack.length !== elseStack.length) {
            throw new CompilerError(
              tok,
              `Unbalanced \`IF ... THEN\` stack depth: true branch leaves ${thenStack.length}, false branch leaves ${elseStack.length}.`,
              "Both branches of `IF ... ELSE ... THEN` must leave the exact same stack depth and types.",
            );
          }
          // Find common unchanged prefix
          let prefix = 0;
          while (
            prefix < thenStack.length &&
            thenStack[prefix].id === elseStack[prefix].id &&
            thenStack[prefix].type === elseStack[prefix].type
          ) {
            prefix++;
          }
          const mergeVars: { name: string; type: WgslType; thenId: string; elseId: string }[] = [];
          for (let k = prefix; k < thenStack.length; k++) {
            if (thenStack[k].type !== elseStack[k].type) {
              throw new CompilerError(
                tok,
                `Type mismatch merging \`IF ... THEN\` slot ${k}: \`${thenStack[k].type}\` vs \`${elseStack[k].type}\`.`,
              );
            }
            mergeVars.push({
              name: `m${nextMerge++}`,
              type: thenStack[k].type,
              thenId: thenStack[k].id,
              elseId: elseStack[k].id,
            });
          }

          indentLevel--;
          lines = top.savedLines;
          for (const mv of mergeVars) {
            emitLine(`var ${mv.name}: ${mv.type};`);
          }
          emitLine(`if (${top.condId}) {`);
          lines.push(...top.thenLines);
          for (const mv of mergeVars) {
            lines.push({
              text: `${"  ".repeat(indentLevel + 1)}${mv.name} = ${mv.thenId};`,
              stepIndex: currentStepIndex,
            });
          }
          if (top.elseLines.length > 0 || mergeVars.length > 0) {
            emitLine(`} else {`);
            lines.push(...top.elseLines);
            for (const mv of mergeVars) {
              lines.push({
                text: `${"  ".repeat(indentLevel + 1)}${mv.name} = ${mv.elseId};`,
                stepIndex: currentStepIndex,
              });
            }
          }
          emitLine(`}`);

          stack = [
            ...thenStack.slice(0, prefix),
            ...mergeVars.map((mv) => ({
              id: mv.name,
              type: mv.type,
              originToken: tok.index,
            })),
          ];
          recordStep(tok, callStack, "control", "( -- )", before);
          break;
        }

        // Bounded DO ... LOOP (limit start DO ... LOOP)
        case "DO": {
          const startItem = pop(tok, "2 values (limit start)");
          const limitItem = pop(tok, "2 values (limit start)");
          const loopIdx = nextLoop++;
          const loopVar = `loop_i${loopIdx}`;
          const loopFloatVar = `loop_f${loopIdx}`;
          const limitId = toI32Expr(limitItem, tok);
          const startId = toI32Expr(startItem, tok);

          // Promote current stack slots to mutable carried vars so loop body can transform them
          const carriedVars: { varName: string; type: WgslType }[] = [];
          const newStack: StackItem[] = [];
          for (const item of stack) {
            const varName = `lv${nextMerge++}`;
            emitLine(`var ${varName}: ${item.type} = ${item.id};`);
            carriedVars.push({ varName, type: item.type });
            newStack.push({ id: varName, type: item.type, originToken: item.originToken });
          }

          const frame: DoFrame = {
            kind: "do",
            doToken: tok,
            limitId,
            startId,
            loopVar,
            loopFloatVar,
            carriedVars,
            preRstack: [...rstack],
            bodyLines: [],
            savedLines: lines,
          };
          controlStack.push(frame);
          stack = newStack;
          lines = frame.bodyLines;
          indentLevel++;
          recordStep(tok, callStack, "control", "( limit start -- )", before);
          break;
        }
        case "I": {
          const doFrame = [...controlStack].reverse().find((f): f is DoFrame => f.kind === "do");
          if (!doFrame) {
            throw new CompilerError(tok, "`I` can only be used inside a `DO ... LOOP`.");
          }
          pushSsa("f32", `f32(${doFrame.loopVar})`, tok, "I");
          recordStep(tok, callStack, "input", "( -- i )", before);
          break;
        }
        case "LOOP": {
          const top = controlStack.pop();
          if (!top || top.kind !== "do") {
            throw new CompilerError(tok, "Unexpected `LOOP` without matching `DO`.");
          }
          assertRstackMatches(top.preRstack, tok, "DO ... LOOP");
          if (stack.length !== top.carriedVars.length) {
            throw new CompilerError(
              tok,
              `\`DO ... LOOP\` must preserve stack depth (entered with ${top.carriedVars.length}, exited with ${stack.length}).`,
            );
          }
          for (let k = 0; k < stack.length; k++) {
            if (stack[k].type !== top.carriedVars[k].type) {
              throw new CompilerError(
                tok,
                `\`DO ... LOOP\` stack slot ${k} changed type from \`${top.carriedVars[k].type}\` to \`${stack[k].type}\`.`,
              );
            }
          }
          indentLevel--;
          lines = top.savedLines;
          emitLine(
            `for (var ${top.loopVar}: i32 = ${top.startId}; ${top.loopVar} < ${top.limitId}; ${top.loopVar}++) {`,
          );
          lines.push(...top.bodyLines);
          for (let k = 0; k < top.carriedVars.length; k++) {
            if (stack[k].id !== top.carriedVars[k].varName) {
              lines.push({
                text: `${"  ".repeat(indentLevel + 1)}${top.carriedVars[k].varName} = ${stack[k].id};`,
                stepIndex: currentStepIndex,
              });
            }
          }
          emitLine(`}`);
          // After loop, read stable SSA snapshots of carried vars
          stack = top.carriedVars.map((cv) => ({
            id: cv.varName,
            type: cv.type,
            originToken: tok.index,
          }));
          recordStep(tok, callStack, "control", "( -- )", before);
          break;
        }

        default:
          throw new CompilerError(
            tok,
            `Unknown word \`${tok.raw}\`.`,
            "Check spelling or define it first with `: NAME ... ;`.",
          );
      }
    }
  };

  try {
    execTokenList(entryTokens, entryCallStack);

    if (controlStack.length > 0) {
      const unclosed = controlStack[controlStack.length - 1];
      const tok = unclosed.kind === "if" ? unclosed.ifToken : unclosed.doToken;
      throw new CompilerError(
        tok,
        unclosed.kind === "if" ? "Unclosed `IF` — missing `THEN`." : "Unclosed `DO` — missing `LOOP`.",
      );
    }

    if (rstack.length > 0) {
      throw new CompilerError(
        entryTokens[entryTokens.length - 1] ?? tokens[0],
        `Return stack not empty at end of kernel (${rstack.length} item(s) left from \`>R\`).`,
      );
    }

    if (!wrotePixel) {
      if (stack.length === 1 && stack[0].type === "vec4f") {
        throw new CompilerError(
          entryTokens[entryTokens.length - 1] ?? tokens[0],
          "Kernel left a `vec4f` color on the stack without writing it.",
          "Add `PX!` at the end to store the pixel color.",
        );
      }
      if (entryTokens.length > 0) {
        throw new CompilerError(
          entryTokens[entryTokens.length - 1],
          "Kernel never called `PX!` to write a pixel color.",
          "Push a `vec4f` (e.g. `r g b RGB`) and finish with `PX!`.",
        );
      }
    }

    if (stack.length > 0) {
      throw new CompilerError(
        entryTokens[entryTokens.length - 1] ?? tokens[0],
        `Stack not empty after \`PX!\` (${stack.length} leftover item(s): ${stack.map((s) => s.type).join(", ")}).`,
        "Consume or `DROP` extra values so the kernel finishes with an empty stack.",
      );
    }
  } catch (err) {
    if (err instanceof CompilerError) {
      return {
        ok: false,
        tokens,
        trace,
        words: wordsList,
        maxStackDepth,
        usedPingPong,
        wrotePixel,
        error: {
          tokenIndex: err.token.index,
          token: err.token,
          message: err.message,
          hint: err.hint,
        },
      };
    }
    throw err;
  }

  // Phase 3: Assemble final WGSL and populate 1-based line numbers on TraceSteps
  const headerLines: string[] = [
    `struct Uniforms {`,
    `  time: f32,`,
    `  dt: f32,`,
    `  width: f32,`,
    `  height: f32,`,
    `  frame: u32,`,
    `  mouseX: f32,`,
    `  mouseY: f32,`,
    `  mouseDown: u32,`,
    `};`,
    ``,
    `@group(0) @binding(0) var<uniform> u: Uniforms;`,
    `@group(0) @binding(1) var prev_tex: texture_2d<f32>;`,
    `@group(0) @binding(2) var out_tex: texture_storage_2d<rgba16float, write>;`,
    ``,
  ];

  if (usedPingPong) {
    headerLines.push(
      `fn kerkis_px_load(ix: i32, iy: i32) -> vec4f {`,
      `  let dims = vec2i(textureDimensions(prev_tex));`,
      `  let wx = ((ix % dims.x) + dims.x) % dims.x;`,
      `  let wy = ((iy % dims.y) + dims.y) % dims.y;`,
      `  return textureLoad(prev_tex, vec2i(wx, wy), 0);`,
      `}`,
      ``,
    );
  }

  if (usedHash) {
    headerLines.push(
      `fn kerkis_hash21(p: vec2f) -> f32 {`,
      `  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);`,
      `  p3 += dot(p3, p3.yzx + 33.33);`,
      `  return fract((p3.x + p3.y) * p3.z);`,
      `}`,
      ``,
    );
  }

  headerLines.push(
    `@compute @workgroup_size(8, 8)`,
    `fn main(@builtin(global_invocation_id) gid: vec3u) {`,
    `  if (gid.x >= u32(u.width) || gid.y >= u32(u.height)) { return; }`,
    `  let uv = vec2f((f32(gid.x) + 0.5) / u.width, (f32(gid.y) + 0.5) / u.height);`,
  );

  const baseLineOffset = headerLines.length; // 0-based count -> first body line is baseLineOffset + 1
  const bodyTexts: string[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const ln = lines[idx];
    const lineNo = baseLineOffset + idx + 1;
    bodyTexts.push(ln.text);
    const step = trace[ln.stepIndex];
    if (step) {
      step.emittedLines.push(lineNo);
    }
  }

  const wgsl = [...headerLines, ...bodyTexts, `}`].join("\n");

  return {
    ok: true,
    tokens,
    wgsl,
    trace,
    words: wordsList,
    maxStackDepth,
    usedPingPong,
    wrotePixel,
  };
}

function fail(
  tokens: SourceToken[],
  words: DefinedWord[],
  error: CompileError,
): CompileResult {
  return {
    ok: false,
    tokens,
    trace: [],
    words,
    maxStackDepth: 0,
    usedPingPong: false,
    wrotePixel: false,
    error,
  };
}
