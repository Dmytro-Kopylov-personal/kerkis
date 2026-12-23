import { FORTH_PRELUDE } from "./prelude.fs.ts";

export const RAM_SIZE = 65536;
export const SYS_HERE = 0x0000;
export const SYS_LATEST = 0x0004;
export const SYS_STATE = 0x0008;
export const SYS_BASE = 0x000c;
export const DICT_START = 0x0100;
export const SP_INIT = 0xe000;
export const SP_LIMIT = 0xd000; // 4 KB data stack (1024 cells)
export const RP_INIT = 0xf000;
export const RP_LIMIT = 0xe400; // 3 KB return stack (768 cells)

export const FLAG_IMMEDIATE = 0x80;
export const FLAG_HIDDEN = 0x40;
export const LEN_MASK = 0x1f;

export interface VmSnapshot {
  id: number;
  label: string;
  ram: Uint8Array;
  IP: number;
  W: number;
  SP: number;
  RP: number;
  output: string;
}

export interface DictEntryInfo {
  headerAddr: number;
  linkAddr: number;
  name: string;
  immediate: boolean;
  hidden: boolean;
  xt: number;
  codeword: number;
  kind: "PRIM" | "DOCOL" | "DODOES";
  paramStart: number;
  paramCells: number[];
}

export interface GpuStagingHooks {
  createPingPong?: (width: number, height: number) => number;
  compileKernel?: (name: string, forthBody: string) => number;
  dispatch?: (kernelHandle: number, fieldHandle: number) => void;
  swapBuffers?: (fieldHandle: number) => void;
  present?: (fieldHandle: number) => void;
}

export interface EvalResult {
  ok: boolean;
  output: string;
  error?: string;
  stepsExecuted: number;
}

/**
 * Authentic 32-bit Indirect Threaded Code (ITC) Forth VM in a single 64 KB ArrayBuffer.
 *
 * Codeword convention at XT:
 *   cw < 0  -> JS primitive index `primitives[-cw]`
 *   cw == 0 -> DOCOL (enter colon definition: rpush(IP); IP = W + 4)
 *   cw > 0  -> DODOES (push PFA `W + 4`; rpush(IP); IP = cw)
 */
export class ForthItcVm {
  readonly ram: ArrayBuffer;
  readonly u8: Uint8Array;
  readonly i32: Int32Array;
  private encoder = new TextEncoder();
  private decoder = new TextDecoder();

  // Registers (byte addresses)
  IP = 0;
  W = 0;
  SP = SP_INIT;
  RP = RP_INIT;

  // Dispatch & I/O
  private primitives: Array<(() => void) | null> = [null];
  private primitiveNames: string[] = ["DOCOL"];
  private inputTokens: string[] = [];
  private inputPos = 0;
  private outputBuf = "";
  private hooks: GpuStagingHooks;

  // Heatmap tracking for visual RAM strip
  lastReads: number[] = [];
  lastWrites: number[] = [];
  readonly maxStepsPerEval = 200_000;
  private stepsThisEval = 0;

  // Snapshot history
  private snapshots: VmSnapshot[] = [];
  private nextSnapId = 1;

  // Compiler & loop safety state
  private controlStack: { kind: "if" | "else" | "begin" | "do"; addr: number; skipAddr?: number }[] = [];
  private colonDef: { savedHere: number; savedLatest: number; headerAddr: number; savedSp: number } | null = null;
  private loopDepth = 0;

  // Cached core XTs for compiler words
  private xtExit = 0;
  private xtLit = 0;
  private xtBranch = 0;
  private xt0Branch = 0;
  private xtDoVar = 0;
  private xtSetDoes = 0;
  private xtDo = 0;
  private xtLoop = 0;

  constructor(hooks: GpuStagingHooks = {}) {
    this.hooks = hooks;
    this.ram = new ArrayBuffer(RAM_SIZE);
    this.u8 = new Uint8Array(this.ram);
    this.i32 = new Int32Array(this.ram);

    // Initialize system variables stored directly in RAM 0x0000..0x000F
    this.HERE = DICT_START;
    this.LATEST = 0;
    this.STATE = 0;
    this.BASE = 10;

    this.bootPrimitives();
    const bootRes = this.eval(FORTH_PRELUDE, false);
    if (!bootRes.ok) {
      throw new Error(`Forth prelude bootstrap failed: ${bootRes.error}`);
    }
    this.outputBuf = "";
    this.saveSnapshot("Boot (prelude loaded)");
  }

  setHooks(hooks: GpuStagingHooks) {
    this.hooks = hooks;
  }

  // --- System Variables stored inside physical RAM ---
  get HERE(): number {
    return this.i32[SYS_HERE >> 2];
  }
  set HERE(v: number) {
    this.i32[SYS_HERE >> 2] = v;
  }
  get LATEST(): number {
    return this.i32[SYS_LATEST >> 2];
  }
  set LATEST(v: number) {
    this.i32[SYS_LATEST >> 2] = v;
  }
  get STATE(): number {
    return this.i32[SYS_STATE >> 2];
  }
  set STATE(v: number) {
    this.i32[SYS_STATE >> 2] = v;
  }
  get BASE(): number {
    return this.i32[SYS_BASE >> 2];
  }
  set BASE(v: number) {
    this.i32[SYS_BASE >> 2] = v;
  }

  // --- Safe RAM Read/Write with Heatmap Logging ---
  private checkAddr(addr: number, size: number) {
    if (addr < 0 || addr + size > RAM_SIZE) {
      throw new Error(`RAM access out of bounds: 0x${addr.toString(16)}`);
    }
  }

  readCell(addr: number): number {
    this.checkAddr(addr, 4);
    if ((addr & 3) !== 0) {
      throw new Error(`Unaligned 32-bit cell read at 0x${addr.toString(16)}`);
    }
    if (this.lastReads.length < 64) this.lastReads.push(addr);
    return this.i32[addr >> 2];
  }

  writeCell(addr: number, val: number) {
    this.checkAddr(addr, 4);
    if ((addr & 3) !== 0) {
      throw new Error(`Unaligned 32-bit cell write at 0x${addr.toString(16)}`);
    }
    if (this.lastWrites.length < 64) this.lastWrites.push(addr);
    this.i32[addr >> 2] = val | 0;
  }

  readByte(addr: number): number {
    this.checkAddr(addr, 1);
    if (this.lastReads.length < 64) this.lastReads.push(addr);
    return this.u8[addr];
  }

  writeByte(addr: number, val: number) {
    this.checkAddr(addr, 1);
    if (this.lastWrites.length < 64) this.lastWrites.push(addr);
    this.u8[addr] = val & 0xff;
  }

  // --- Stacks ---
  push(val: number) {
    const nextSp = this.SP - 4;
    if (nextSp < SP_LIMIT || nextSp < this.HERE) {
      throw new Error("Data stack overflow");
    }
    this.SP = nextSp;
    this.writeCell(this.SP, val | 0);
  }

  pop(): number {
    if (this.SP >= SP_INIT) {
      throw new Error("Data stack underflow");
    }
    const val = this.readCell(this.SP);
    this.SP += 4;
    return val;
  }

  getDataStack(): number[] {
    const out: number[] = [];
    for (let addr = SP_INIT - 4; addr >= this.SP; addr -= 4) {
      out.push(this.i32[addr >> 2]);
    }
    return out;
  }

  rpush(val: number) {
    const nextRp = this.RP - 4;
    if (nextRp < RP_LIMIT) {
      throw new Error("Return stack overflow");
    }
    this.RP = nextRp;
    this.writeCell(this.RP, val | 0);
  }

  rpop(): number {
    if (this.RP >= RP_INIT) {
      throw new Error("Return stack underflow");
    }
    const val = this.readCell(this.RP);
    this.RP += 4;
    return val;
  }

  getReturnStack(): number[] {
    const out: number[] = [];
    for (let addr = RP_INIT - 4; addr >= this.RP; addr -= 4) {
      out.push(this.i32[addr >> 2]);
    }
    return out;
  }

  align4(addr: number): number {
    return (addr + 3) & ~3;
  }

  comma(val: number) {
    if (this.HERE + 4 >= Math.min(SP_LIMIT, this.SP)) {
      throw new Error("Dictionary collided with Data Stack (out of 64 KB RAM)");
    }
    this.writeCell(this.HERE, val | 0);
    this.HERE += 4;
  }

  // --- Dictionary Construction & Traversal ---
  createHeader(name: string, flags = 0): number {
    const clean = name.toUpperCase();
    const bytes = this.encoder.encode(clean);
    if (bytes.length === 0 || bytes.length > 31) {
      throw new Error(`Invalid word name length: "${name}"`);
    }
    const entryAddr = this.align4(this.HERE);
    const endAddr = this.align4(entryAddr + 5 + bytes.length);
    if (endAddr >= Math.min(SP_LIMIT, this.SP)) {
      throw new Error("Dictionary collided with Data Stack (out of 64 KB RAM)");
    }

    const prevLatest = this.LATEST;
    this.HERE = entryAddr;

    // 1. Link pointer
    this.comma(prevLatest);

    // 2. Flags + length byte
    this.writeByte(this.HERE, (flags & (FLAG_IMMEDIATE | FLAG_HIDDEN)) | (bytes.length & LEN_MASK));
    this.HERE++;

    // 3. Name bytes + zero padding to 4-byte alignment
    for (let i = 0; i < bytes.length; i++) {
      this.writeByte(this.HERE + i, bytes[i]);
    }
    const endName = this.HERE + bytes.length;
    for (let i = endName; i < endAddr; i++) {
      this.writeByte(i, 0);
    }
    this.HERE = endAddr;
    this.LATEST = entryAddr;
    return this.HERE; // XT (Codeword address)
  }

  headerToXt(headerAddr: number): number {
    const len = this.u8[headerAddr + 4] & LEN_MASK;
    return this.align4(headerAddr + 5 + len);
  }

  addPrimitive(name: string, fn: () => void, flags = 0): number {
    const xt = this.createHeader(name, flags);
    const primId = this.primitives.length;
    this.primitives.push(fn);
    this.primitiveNames.push(name.toUpperCase());
    this.comma(-primId);
    return xt;
  }

  findHeader(name: string): number {
    const target = name.toUpperCase();
    let curr = this.LATEST;
    let guard = 0;
    while (curr !== 0 && guard++ < 4096) {
      const meta = this.u8[curr + 4];
      const hidden = (meta & FLAG_HIDDEN) !== 0;
      const len = meta & LEN_MASK;
      if (!hidden) {
        const wordName = this.decoder.decode(this.u8.subarray(curr + 5, curr + 5 + len));
        if (wordName === target) return curr;
      }
      curr = this.i32[curr >> 2];
    }
    return 0;
  }

  findXT(name: string): number {
    const hdr = this.findHeader(name);
    return hdr === 0 ? 0 : this.headerToXt(hdr);
  }

  isImmediate(headerAddr: number): boolean {
    return (this.u8[headerAddr + 4] & FLAG_IMMEDIATE) !== 0;
  }

  /**
   * Inspect all dictionary entries in physical RAM (for UI Dictionary & RAM Explorer).
   */
  inspectDictionary(): DictEntryInfo[] {
    const entries: DictEntryInfo[] = [];
    let curr = this.LATEST;
    let nextAddr = this.HERE;
    let guard = 0;
    while (curr !== 0 && guard++ < 4096) {
      const linkAddr = this.i32[curr >> 2];
      const meta = this.u8[curr + 4];
      const len = meta & LEN_MASK;
      const name = this.decoder.decode(this.u8.subarray(curr + 5, curr + 5 + len));
      const xt = this.align4(curr + 5 + len);
      const cw = this.i32[xt >> 2];
      const kind: "PRIM" | "DOCOL" | "DODOES" = cw < 0 ? "PRIM" : cw === 0 ? "DOCOL" : "DODOES";
      const paramStart = xt + 4;
      const paramCells: number[] = [];
      for (let a = paramStart; a + 4 <= nextAddr && paramCells.length < 32; a += 4) {
        paramCells.push(this.i32[a >> 2]);
      }
      entries.push({
        headerAddr: curr,
        linkAddr,
        name,
        immediate: (meta & FLAG_IMMEDIATE) !== 0,
        hidden: (meta & FLAG_HIDDEN) !== 0,
        xt,
        codeword: cw,
        kind,
        paramStart,
        paramCells,
      });
      nextAddr = curr;
      curr = linkAddr;
    }
    return entries;
  }

  xtToName(xt: number): string {
    for (const e of this.inspectDictionary()) {
      if (e.xt === xt) return e.name;
    }
    return `0x${xt.toString(16)}`;
  }

  // --- Inner Interpreter (NEXT / DOCOL / DODOES) ---
  execute(xt: number, resetStepBudget = false) {
    if (resetStepBudget) {
      this.stepsThisEval = 0;
    }
    this.W = xt;
    const cw = this.readCell(this.W);

    if (cw < 0) {
      const fn = this.primitives[-cw];
      if (!fn) throw new Error(`Invalid primitive id ${-cw} at 0x${xt.toString(16)}`);
      fn();
      return;
    }

    // Save caller IP so nested EXECUTE inside a colon definition resumes cleanly
    const savedIp = this.IP;
    try {
      this.rpush(0); // Sentinel 0 stops this nested inner-interpreter loop
      if (cw === 0) {
        this.IP = this.W + 4;
      } else {
        // DODOES: push parameter field address, jump to DOES> body at `cw`
        this.push(this.W + 4);
        this.IP = cw;
      }

      while (this.IP !== 0) {
        this.stepNext();
      }
    } finally {
      this.IP = savedIp;
    }
  }

  /**
   * Single NEXT cycle of the Indirect Threaded Code inner interpreter.
   */
  stepNext() {
    if (this.IP === 0) return;
    if (++this.stepsThisEval > this.maxStepsPerEval) {
      this.IP = 0;
      throw new Error(`Execution step limit (${this.maxStepsPerEval}) exceeded — infinite loop?`);
    }
    this.W = this.readCell(this.IP);
    this.IP += 4;

    const cw = this.readCell(this.W);
    if (cw < 0) {
      const fn = this.primitives[-cw];
      if (!fn) throw new Error(`Invalid primitive id ${-cw}`);
      fn();
    } else if (cw === 0) {
      // DOCOL
      this.rpush(this.IP);
      this.IP = this.W + 4;
    } else {
      // DODOES
      this.push(this.W + 4);
      this.rpush(this.IP);
      this.IP = cw;
    }
  }

  // --- Token Input Stream ---
  private tokenizeLine(source: string): string[] {
    const out: string[] = [];
    let i = 0;
    while (i < source.length) {
      while (i < source.length && /\s/.test(source[i])) i++;
      if (i >= source.length) break;

      // Line comment `\`
      if (source[i] === "\\" && (i + 1 === source.length || /\s/.test(source[i + 1]))) {
        while (i < source.length && source[i] !== "\n") i++;
        continue;
      }

      // Parenthesized comment `(`
      if (source[i] === "(" && (i + 1 === source.length || /\s/.test(source[i + 1]))) {
        i++;
        while (i < source.length && source[i] !== ")") i++;
        if (i < source.length && source[i] === ")") i++;
        continue;
      }

      const start = i;
      while (i < source.length && !/\s/.test(source[i])) i++;
      out.push(source.slice(start, i));
    }
    return out;
  }

  private nextWord(): string | null {
    if (this.inputPos >= this.inputTokens.length) return null;
    return this.inputTokens[this.inputPos++];
  }

  private parseInBase(raw: string, radix: number): number | null {
    const m = raw.match(/^([+-]?)([0-9a-zA-Z]+)$/);
    if (!m) return null;
    const sign = m[1] === "-" ? -1 : 1;
    const digits = m[2].toUpperCase();
    let acc = 0;
    for (let i = 0; i < digits.length; i++) {
      const ch = digits.charCodeAt(i);
      let d = -1;
      if (ch >= 48 && ch <= 57) d = ch - 48;
      else if (ch >= 65 && ch <= 90) d = ch - 55;
      if (d < 0 || d >= radix) return null;
      acc = (Math.imul(acc, radix) + d) | 0;
    }
    return (sign * acc) | 0;
  }

  private resetTransientState() {
    this.controlStack = [];
    this.colonDef = null;
    this.loopDepth = 0;
  }

  private rollbackOnError(savedHere: number, savedLatest: number) {
    if (this.colonDef) {
      this.HERE = this.colonDef.savedHere;
      this.LATEST = this.colonDef.savedLatest;
      this.SP = this.colonDef.savedSp;
      this.colonDef = null;
    } else if (this.STATE !== 0) {
      this.HERE = savedHere;
      this.LATEST = savedLatest;
    }
    this.STATE = 0;
    this.IP = 0;
    this.RP = RP_INIT;
    this.resetTransientState();
  }

  // --- Outer Interpreter ---
  eval(source: string, recordSnapshot = true): EvalResult {
    const prevTokens = this.inputTokens;
    const prevPos = this.inputPos;
    this.inputTokens = this.tokenizeLine(source);
    this.inputPos = 0;
    this.outputBuf = "";
    this.lastReads = [];
    this.lastWrites = [];
    this.stepsThisEval = 0;
    this.resetTransientState();

    // Fallback backup if STATE is entered manually via `]` outside `:`
    const savedHere = this.HERE;
    const savedLatest = this.LATEST;

    try {
      while (this.inputPos < this.inputTokens.length) {
        const tok = this.nextWord()!;
        const hdr = this.findHeader(tok);

        if (hdr !== 0) {
          const xt = this.headerToXt(hdr);
          if (this.STATE === 0 || this.isImmediate(hdr)) {
            this.execute(xt);
          } else {
            this.comma(xt);
          }
          continue;
        }

        if (/^0x[0-9a-fA-F]+$/i.test(tok)) {
          const val = parseInt(tok.slice(2), 16) | 0;
          if (this.STATE === 0) {
            this.push(val);
          } else {
            this.comma(this.xtLit);
            this.comma(val);
          }
          continue;
        }

        // Try radix-aware integer literal according to BASE (2..36)
        const base = this.BASE >= 2 && this.BASE <= 36 ? this.BASE : 10;
        const parsed = this.parseInBase(tok, base);
        if (parsed !== null) {
          if (this.STATE === 0) {
            this.push(parsed);
          } else {
            this.comma(this.xtLit);
            this.comma(parsed);
          }
          continue;
        }

        throw new Error(`Unknown word: "${tok}"`);
      }

      if (this.STATE !== 0 || this.colonDef !== null) {
        throw new Error("Unclosed colon definition — missing `;`.");
      }

      if (recordSnapshot && source.trim().length > 0) {
        const preview = source.trim().split("\n")[0].slice(0, 42);
        this.saveSnapshot(preview);
      }

      return {
        ok: true,
        output: this.outputBuf,
        stepsExecuted: this.stepsThisEval,
      };
    } catch (err) {
      this.rollbackOnError(savedHere, savedLatest);
      return {
        ok: false,
        output: this.outputBuf,
        error: err instanceof Error ? err.message : String(err),
        stepsExecuted: this.stepsThisEval,
      };
    } finally {
      this.inputTokens = prevTokens;
      this.inputPos = prevPos;
    }
  }

  // --- Snapshots & Time-Travel ---
  saveSnapshot(label: string): VmSnapshot {
    const snap: VmSnapshot = {
      id: this.nextSnapId++,
      label,
      ram: new Uint8Array(this.ram).slice(),
      IP: this.IP,
      W: this.W,
      SP: this.SP,
      RP: this.RP,
      output: this.outputBuf,
    };
    this.snapshots.push(snap);
    if (this.snapshots.length > 40) this.snapshots.shift();
    return snap;
  }

  getSnapshots(): VmSnapshot[] {
    return this.snapshots;
  }

  restoreSnapshot(id: number): boolean {
    const snap = this.snapshots.find((s) => s.id === id);
    if (!snap) return false;
    this.u8.set(snap.ram);
    this.IP = snap.IP;
    this.W = snap.W;
    this.SP = snap.SP;
    this.RP = snap.RP;
    this.outputBuf = snap.output;
    this.loopDepth = 0;
    this.controlStack = [];
    this.colonDef = null;
    this.lastReads = [];
    this.lastWrites = [];
    return true;
  }

  // --- Core Primitives ---
  private bootPrimitives() {
    // 1. Inner Interpreter & Branching
    this.xtExit = this.addPrimitive("EXIT", () => {
      this.IP = this.rpop();
    });

    this.xtLit = this.addPrimitive("LIT", () => {
      this.push(this.readCell(this.IP));
      this.IP += 4;
    });

    this.xtBranch = this.addPrimitive("BRANCH", () => {
      const offset = this.readCell(this.IP);
      this.IP += offset;
    });

    this.xt0Branch = this.addPrimitive("0BRANCH", () => {
      const flag = this.pop();
      if (flag === 0) {
        const offset = this.readCell(this.IP);
        this.IP += offset;
      } else {
        this.IP += 4;
      }
    });

    this.addPrimitive("EXECUTE", () => {
      const xt = this.pop();
      this.execute(xt);
    });

    // DOVAR: pushes parameter field address (W + 4) — used by CREATE
    this.xtDoVar = this.addPrimitive("(DOVAR)", () => {
      this.push(this.W + 4);
    });

    // (DOES>): runtime helper that patches LATEST word's codeword to current IP, then exits defining word
    this.xtSetDoes = this.addPrimitive("(DOES>)", () => {
      if (this.LATEST === 0) {
        throw new Error("DOES> requires a word created with CREATE");
      }
      const latestXt = this.headerToXt(this.LATEST);
      if (this.readCell(latestXt) !== this.readCell(this.xtDoVar)) {
        throw new Error("DOES> can only modify a word created with CREATE");
      }
      this.writeCell(latestXt, this.IP);
      this.IP = this.rpop();
    });

    // Loop runtime primitives: (DO) skips body when start >= limit, else pushes limit & start; (LOOP) increments & branches
    this.xtDo = this.addPrimitive("(DO)", () => {
      const start = this.pop();
      const limit = this.pop();
      if (start >= limit) {
        const skipOffset = this.readCell(this.IP);
        this.IP += skipOffset;
      } else {
        this.IP += 4;
        this.rpush(limit);
        this.rpush(start);
        this.loopDepth++;
      }
    });

    this.xtLoop = this.addPrimitive("(LOOP)", () => {
      const idx = (this.rpop() + 1) | 0;
      const limit = this.rpop();
      if (idx < limit) {
        this.rpush(limit);
        this.rpush(idx);
        const offset = this.readCell(this.IP);
        this.IP += offset;
      } else {
        this.loopDepth = Math.max(0, this.loopDepth - 1);
        this.IP += 4;
      }
    });

    this.addPrimitive("I", () => {
      if (this.loopDepth <= 0 || this.RP >= RP_INIT) {
        throw new Error("I outside DO..LOOP");
      }
      this.push(this.readCell(this.RP));
    });

    // 2. Stack Manipulation
    this.addPrimitive("DUP", () => {
      const a = this.pop();
      this.push(a);
      this.push(a);
    });
    this.addPrimitive("DROP", () => {
      this.pop();
    });
    this.addPrimitive("SWAP", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(b);
      this.push(a);
    });
    this.addPrimitive("OVER", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(a);
      this.push(b);
      this.push(a);
    });
    this.addPrimitive("ROT", () => {
      const c = this.pop();
      const b = this.pop();
      const a = this.pop();
      this.push(b);
      this.push(c);
      this.push(a);
    });
    this.addPrimitive("-ROT", () => {
      const c = this.pop();
      const b = this.pop();
      const a = this.pop();
      this.push(c);
      this.push(a);
      this.push(b);
    });
    this.addPrimitive("NIP", () => {
      const b = this.pop();
      this.pop();
      this.push(b);
    });
    this.addPrimitive("TUCK", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(b);
      this.push(a);
      this.push(b);
    });
    this.addPrimitive("2DUP", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(a);
      this.push(b);
      this.push(a);
      this.push(b);
    });
    this.addPrimitive("2DROP", () => {
      this.pop();
      this.pop();
    });
    this.addPrimitive("DEPTH", () => {
      this.push((SP_INIT - this.SP) >> 2);
    });
    this.addPrimitive(">R", () => {
      this.rpush(this.pop());
    });
    this.addPrimitive("R>", () => {
      this.push(this.rpop());
    });
    this.addPrimitive("R@", () => {
      const v = this.rpop();
      this.rpush(v);
      this.push(v);
    });

    // 3. Math & Logic (32-bit signed integers; Forth true = -1, false = 0)
    this.addPrimitive("+", () => this.push((this.pop() + this.pop()) | 0));
    this.addPrimitive("-", () => {
      const b = this.pop();
      const a = this.pop();
      this.push((a - b) | 0);
    });
    this.addPrimitive("*", () => this.push(Math.imul(this.pop(), this.pop())));
    this.addPrimitive("/", () => {
      const b = this.pop();
      const a = this.pop();
      if (b === 0) throw new Error("Division by zero");
      this.push(Math.trunc(a / b) | 0);
    });
    this.addPrimitive("MOD", () => {
      const b = this.pop();
      const a = this.pop();
      if (b === 0) throw new Error("Modulo by zero");
      this.push((a % b) | 0);
    });
    this.addPrimitive("/MOD", () => {
      const b = this.pop();
      const a = this.pop();
      if (b === 0) throw new Error("Division by zero");
      this.push((a % b) | 0);
      this.push(Math.trunc(a / b) | 0);
    });
    this.addPrimitive("=", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(a === b ? -1 : 0);
    });
    this.addPrimitive("<", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(a < b ? -1 : 0);
    });
    this.addPrimitive(">", () => {
      const b = this.pop();
      const a = this.pop();
      this.push(a > b ? -1 : 0);
    });
    this.addPrimitive("AND", () => this.push(this.pop() & this.pop()));
    this.addPrimitive("OR", () => this.push(this.pop() | this.pop()));
    this.addPrimitive("XOR", () => this.push(this.pop() ^ this.pop()));
    this.addPrimitive("INVERT", () => this.push(~this.pop()));
    this.addPrimitive("LSHIFT", () => {
      const n = this.pop();
      const a = this.pop();
      this.push(n < 0 || n >= 32 ? 0 : a << n);
    });
    this.addPrimitive("RSHIFT", () => {
      const n = this.pop();
      const a = this.pop();
      this.push(n < 0 || n >= 32 ? 0 : a >>> n);
    });

    // 4. Physical RAM Access
    this.addPrimitive("@", () => this.push(this.readCell(this.pop())));
    this.addPrimitive("!", () => {
      const addr = this.pop();
      const val = this.pop();
      this.writeCell(addr, val);
    });
    this.addPrimitive("C@", () => this.push(this.readByte(this.pop())));
    this.addPrimitive("C!", () => {
      const addr = this.pop();
      const val = this.pop();
      this.writeByte(addr, val);
    });
    this.addPrimitive("HERE", () => this.push(this.HERE));
    this.addPrimitive("LATEST", () => this.push(SYS_LATEST));
    this.addPrimitive("STATE", () => this.push(SYS_STATE));
    this.addPrimitive("ALLOT", () => {
      const bytes = this.pop();
      const next = this.HERE + bytes;
      const minHere = Math.max(DICT_START, this.LATEST);
      if (next < minHere || next > SP_LIMIT) throw new Error("ALLOT out of RAM bounds");
      this.HERE = next;
    });
    this.addPrimitive("ALIGN", () => {
      this.HERE = this.align4(this.HERE);
    });
    this.addPrimitive(",", () => this.comma(this.pop()));

    // 5. Compiler & Metaprogramming Words
    this.addPrimitive(":", () => {
      if (this.STATE !== 0 || this.colonDef !== null) {
        throw new Error("Nested `:` is not allowed inside a colon definition");
      }
      const name = this.nextWord();
      if (!name) throw new Error("Expected word name after `:`");
      const savedHere = this.HERE;
      const savedLatest = this.LATEST;
      const savedSp = this.SP;
      this.colonDef = { savedHere, savedLatest, headerAddr: savedLatest, savedSp };
      this.createHeader(name, FLAG_HIDDEN);
      this.colonDef.headerAddr = this.LATEST;
      this.comma(0); // Codeword 0 = DOCOL
      this.STATE = -1;
    });

    this.addPrimitive(
      ";",
      () => {
        if (this.STATE === 0 || !this.colonDef) throw new Error("`;` outside colon definition");
        if (this.controlStack.length > 0) {
          const unclosed = this.controlStack[this.controlStack.length - 1];
          throw new Error(`Unclosed \`${unclosed.kind.toUpperCase()}\` in colon definition.`);
        }
        this.comma(this.xtExit);
        // Clear HIDDEN bit on the colon definition's own header
        const meta = this.u8[this.colonDef.headerAddr + 4];
        this.writeByte(this.colonDef.headerAddr + 4, meta & ~FLAG_HIDDEN);
        this.colonDef = null;
        this.STATE = 0;
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "[",
      () => {
        this.STATE = 0;
      },
      FLAG_IMMEDIATE,
    );
    this.addPrimitive("]", () => {
      this.STATE = -1;
    });

    this.addPrimitive("IMMEDIATE", () => {
      const meta = this.u8[this.LATEST + 4];
      this.writeByte(this.LATEST + 4, meta | FLAG_IMMEDIATE);
    });

    this.addPrimitive("CREATE", () => {
      const name = this.nextWord();
      if (!name) throw new Error("Expected word name after `CREATE`");
      this.createHeader(name, 0);
      // Codeword = primitive ID of (DOVAR) so calling the word pushes its PFA (W + 4)
      const dovarCw = this.readCell(this.xtDoVar);
      this.comma(dovarCw);
    });

    this.addPrimitive(
      "DOES>",
      () => {
        if (this.STATE === 0) throw new Error("`DOES>` must be used inside a colon definition");
        this.comma(this.xtSetDoes);
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive("'", () => {
      const name = this.nextWord();
      if (!name) throw new Error("Expected word name after `'`");
      const xt = this.findXT(name);
      if (xt === 0) throw new Error(`Unknown word: "${name}"`);
      this.push(xt);
    });

    const requireCompile = (word: string) => {
      if (this.STATE === 0) {
        throw new Error(`\`${word}\` can only be used inside a \`: NAME ... ;\` definition.`);
      }
    };

    // Structured Control Flow Immediate Words (compile-time backpatching in RAM!)
    this.addPrimitive(
      "IF",
      () => {
        requireCompile("IF");
        this.comma(this.xt0Branch);
        this.controlStack.push({ kind: "if", addr: this.HERE });
        this.comma(0); // placeholder offset
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "ELSE",
      () => {
        requireCompile("ELSE");
        const ifFrame = this.controlStack.pop();
        if (!ifFrame || ifFrame.kind !== "if") {
          throw new Error("Unexpected `ELSE` without matching `IF`.");
        }
        this.comma(this.xtBranch);
        const elsePatchAddr = this.HERE;
        this.comma(0);
        this.writeCell(ifFrame.addr, this.HERE - ifFrame.addr);
        this.controlStack.push({ kind: "else", addr: elsePatchAddr });
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "THEN",
      () => {
        requireCompile("THEN");
        const frame = this.controlStack.pop();
        if (!frame || (frame.kind !== "if" && frame.kind !== "else")) {
          throw new Error("Unexpected `THEN` without matching `IF`.");
        }
        this.writeCell(frame.addr, this.HERE - frame.addr);
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "BEGIN",
      () => {
        requireCompile("BEGIN");
        this.controlStack.push({ kind: "begin", addr: this.HERE });
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "UNTIL",
      () => {
        requireCompile("UNTIL");
        const frame = this.controlStack.pop();
        if (!frame || frame.kind !== "begin") {
          throw new Error("Unexpected `UNTIL` without matching `BEGIN`.");
        }
        this.comma(this.xt0Branch);
        this.comma(frame.addr - this.HERE);
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "AGAIN",
      () => {
        requireCompile("AGAIN");
        const frame = this.controlStack.pop();
        if (!frame || frame.kind !== "begin") {
          throw new Error("Unexpected `AGAIN` without matching `BEGIN`.");
        }
        this.comma(this.xtBranch);
        this.comma(frame.addr - this.HERE);
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "DO",
      () => {
        requireCompile("DO");
        this.comma(this.xtDo);
        const skipAddr = this.HERE;
        this.comma(0); // placeholder skip offset past LOOP
        this.controlStack.push({ kind: "do", addr: this.HERE, skipAddr });
      },
      FLAG_IMMEDIATE,
    );

    this.addPrimitive(
      "LOOP",
      () => {
        requireCompile("LOOP");
        const frame = this.controlStack.pop();
        if (!frame || frame.kind !== "do" || frame.skipAddr === undefined) {
          throw new Error("Unexpected `LOOP` without matching `DO`.");
        }
        this.comma(this.xtLoop);
        this.comma(frame.addr - this.HERE);
        this.writeCell(frame.skipAddr, this.HERE - frame.skipAddr);
      },
      FLAG_IMMEDIATE,
    );

    // 6. Output & Introspection
    this.addPrimitive(".", () => {
      this.outputBuf += `${this.pop()} `;
    });
    this.addPrimitive(".S", () => {
      const ds = this.getDataStack();
      this.outputBuf += `<${ds.length}> ${ds.join(" ")} `;
    });
    this.addPrimitive("CR", () => {
      this.outputBuf += "\n";
    });
    this.addPrimitive("WORDS", () => {
      const names = this.inspectDictionary().map((e) => e.name);
      this.outputBuf += names.join(" ") + "\n";
    });

    // 7. Host <-> GPU Staging Primitives (Stage 2)
    this.addPrimitive("GPU-NEW-PINGPONG", () => {
      const h = this.pop();
      const w = this.pop();
      const handle = this.hooks.createPingPong ? this.hooks.createPingPong(w, h) : 1;
      this.push(handle);
    });

    this.addPrimitive("KERNEL:", () => {
      const name = this.nextWord();
      if (!name) throw new Error("Expected kernel name after `KERNEL:`");
      const bodyToks: string[] = [];
      let closed = false;
      while (this.inputPos < this.inputTokens.length) {
        const t = this.nextWord()!;
        if (t.toUpperCase() === ";KERNEL") {
          closed = true;
          break;
        }
        bodyToks.push(t);
      }
      if (!closed) throw new Error(`Unclosed \`KERNEL: ${name}\` — expected \`;KERNEL\``);
      const forthBody = bodyToks.join(" ");
      const handle = this.hooks.compileKernel ? this.hooks.compileKernel(name, forthBody) : 1;
      // Define a CONSTANT-like word in the dictionary that pushes the GPU kernel handle!
      this.createHeader(name, 0);
      this.comma(0); // DOCOL
      this.comma(this.xtLit);
      this.comma(handle);
      this.comma(this.xtExit);
    });

    this.addPrimitive("DISPATCH", () => {
      const fieldHandle = this.pop();
      const kernelHandle = this.pop();
      this.hooks.dispatch?.(kernelHandle, fieldHandle);
    });

    this.addPrimitive("SWAP-BUFFERS", () => {
      const fieldHandle = this.pop();
      this.hooks.swapBuffers?.(fieldHandle);
    });

    this.addPrimitive("PRESENT", () => {
      const fieldHandle = this.pop();
      this.hooks.present?.(fieldHandle);
    });
  }
}
