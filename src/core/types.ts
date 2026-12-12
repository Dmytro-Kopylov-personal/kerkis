export type WgslType = "f32" | "i32" | "u32" | "bool" | "vec2f" | "vec3f" | "vec4f";

export type OpKind =
  | "literal"
  | "input"
  | "stack"
  | "math"
  | "vector"
  | "logic"
  | "io"
  | "control"
  | "word-call";

export interface SourceToken {
  index: number;
  raw: string;
  word: string; // Uppercase canonical form
  start: number;
  end: number;
  line: number; // 1-based
  col: number;  // 1-based
}

export interface StackItem {
  id: string;           // SSA variable name ("t0", "t1", ...)
  type: WgslType;
  originToken: number;  // SourceToken.index that created this value
  label?: string;       // Optional short display label (e.g. "uv.x", "0.5")
}

export interface TraceStep {
  stepIndex: number;
  token: SourceToken;
  callStack: string[];      // e.g. ["MAIN", "WAVE"] when inside inlined word
  word: string;
  opKind: OpKind;
  stackEffect: string;
  stackBefore: StackItem[];
  stackAfter: StackItem[];
  rstackDepthAfter: number;
  emittedLines: number[];   // 1-based line numbers in final WGSL
  note?: string;
}

export interface DefinedWord {
  name: string;
  defToken: SourceToken;
  declaredEffect?: string;
  body: SourceToken[];
  inferredInputs?: number;
  inferredOutputs?: number;
}

export interface CompileError {
  tokenIndex: number;
  token?: SourceToken;
  message: string;
  hint?: string;
}

export interface CompileResult {
  ok: boolean;
  tokens: SourceToken[];
  wgsl?: string;
  trace: TraceStep[];
  words: DefinedWord[];
  maxStackDepth: number;
  usedPingPong: boolean;
  wrotePixel: boolean;
  error?: CompileError;
}

export type ConcreteValue =
  | { type: "f32"; v: number }
  | { type: "i32"; v: number }
  | { type: "u32"; v: number }
  | { type: "bool"; v: boolean }
  | { type: "vec2f"; v: [number, number] }
  | { type: "vec3f"; v: [number, number, number] }
  | { type: "vec4f"; v: [number, number, number, number] };

export interface ProbeStep {
  stepIndex: number;
  token: SourceToken;
  callStack: string[];
  word: string;
  opKind: OpKind;
  stackEffect: string;
  stackBefore: ConcreteValue[];
  stackAfter: ConcreteValue[];
  note?: string;
}

export interface ProbeInputs {
  ix: number;
  iy: number;
  width: number;
  height: number;
  time: number;
  dt: number;
  frame: number;
  mouseX: number;
  mouseY: number;
  mouseDown: boolean;
  samplePrev?: (ix: number, iy: number) => [number, number, number, number];
}

export interface ProbeResult {
  ok: boolean;
  steps: ProbeStep[];
  outputPixel?: [number, number, number, number];
  error?: string;
}
