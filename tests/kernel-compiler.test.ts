import { describe, expect, it } from "vitest";
import { compileForthKernel } from "../src/core/kernel-compiler.ts";
import { STAGE1_LESSONS } from "../src/lessons/stage1.ts";

function assertUniqueLetBindings(wgsl: string) {
  const seen = new Set<string>();
  const matches = wgsl.matchAll(/\b(?:let|var)\s+(t\d+|m\d+|lv\d+)\b/g);
  for (const m of matches) {
    const name = m[1];
    expect(seen.has(name), `Duplicate WGSL binding \`${name}\` in:\n${wgsl}`).toBe(false);
    seen.add(name);
  }
}

describe("compileForthKernel", () => {
  it("compiles all curated Stage 1 lessons with unique SSA bindings", () => {
    for (const lesson of STAGE1_LESSONS) {
      const res = compileForthKernel(lesson.code);
      expect(res.ok, `Lesson ${lesson.num} (${lesson.id}) failed: ${res.error?.message}`).toBe(true);
      expect(res.wgsl).toBeTruthy();
      expect(res.wrotePixel).toBe(true);
      expect(res.trace.length).toBeGreaterThan(0);
      assertUniqueLetBindings(res.wgsl!);
    }
  });

  it("emits zero GPU instructions for compile-time stack ops", () => {
    const res = compileForthKernel(`
      0.2 0.4 0.6
      DUP DROP
      SWAP SWAP
      OVER DROP
      ROT -ROT
      >R R>
      RGB PX!
    `);
    expect(res.ok).toBe(true);
    const stackSteps = res.trace.filter((s) => s.opKind === "stack");
    expect(stackSteps.length).toBe(10);
    for (const step of stackSteps) {
      expect(step.emittedLines).toEqual([]);
    }
    assertUniqueLetBindings(res.wgsl!);
  });

  it("inlines user words polymorphically across f32 and vec4f", () => {
    const res = compileForthKernel(`
      : SQ ( x -- x^2 ) DUP * ;
      X SQ Y SQ 0.5 RGB SQ PX!
    `);
    expect(res.ok).toBe(true);
    expect(res.wgsl).toContain("vec4f");
    assertUniqueLetBindings(res.wgsl!);
  });

  it("supports balanced IF ... ELSE ... THEN with pre-declared merge vars", () => {
    const res = compileForthKernel(`
      X 0.5 > IF 1.0 0.0 0.0 RGB ELSE 0.0 0.0 1.0 RGB THEN PX!
    `);
    expect(res.ok).toBe(true);
    expect(res.wgsl).toContain("var m0: vec4f;");
    expect(res.wgsl).toContain("if (");
    expect(res.wgsl).toContain("} else {");
    assertUniqueLetBindings(res.wgsl!);
  });

  it("rejects unbalanced IF ... ELSE ... THEN stacks", () => {
    const res = compileForthKernel(`
      X 0.5 > IF 1.0 2.0 ELSE 1.0 THEN RGB PX!
    `);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/Unbalanced `IF \.\.\. THEN`/);
  });

  it("supports bounded DO ... LOOP with loop-carried state and I", () => {
    const res = compileForthKernel(`
      0.0
      4 0 DO I 0.25 * + LOOP
      DUP DUP RGB PX!
    `);
    expect(res.ok).toBe(true);
    expect(res.wgsl).toContain("for (var loop_i0: i32 =");
    assertUniqueLetBindings(res.wgsl!);
  });

  it("rejects non-invariant DO ... LOOP bodies", () => {
    const res = compileForthKernel(`
      0.0 4 0 DO 1.0 LOOP RGB PX!
    `);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/preserve stack depth/);
  });

  it("rejects recursive word calls in GPU kernels", () => {
    const res = compileForthKernel(`
      : LOOPED LOOPED ;
      LOOPED 0 0 0 RGB PX!
    `);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/Recursive call/);
  });

  it("reports stack underflow, leftover stack items, and missing PX!", () => {
    const underflow = compileForthKernel(`+`);
    expect(underflow.ok).toBe(false);
    expect(underflow.error?.message).toMatch(/underflow/i);

    const missingPx = compileForthKernel(`0.5 0.2 0.1 RGB`);
    expect(missingPx.ok).toBe(false);
    expect(missingPx.error?.hint).toMatch(/PX!/);

    const leftover = compileForthKernel(`0.1 0.2 0.3 0.4 RGB PX!`);
    expect(leftover.ok).toBe(false);
    expect(leftover.error?.message).toMatch(/Stack not empty/);
  });

  it("rejects empty or comment-only kernels with a helpful hint", () => {
    const res = compileForthKernel(`\\ just a comment`);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/empty/i);
  });

  it("marks usedPingPong only when PX@ is used", () => {
    const staticKernel = compileForthKernel(`X Y 0.5 RGB PX!`);
    expect(staticKernel.usedPingPong).toBe(false);

    const feedbackKernel = compileForthKernel(`IX IY PX@ 0.9 * PX!`);
    expect(feedbackKernel.ok).toBe(true);
    expect(feedbackKernel.usedPingPong).toBe(true);
    expect(feedbackKernel.wgsl).toContain("kerkis_px_load");
  });

  it("rejects unbalanced return stack changes inside IF and DO..LOOP", () => {
    const inIf = compileForthKernel(`
      X 0.5 > IF 1.0 >R ELSE 2.0 THEN PX!
    `);
    expect(inIf.ok).toBe(false);
    expect(inIf.error?.message).toMatch(/return stack/i);

    const inIfNoElse = compileForthKernel(`
      X 0.5 > IF 1.0 >R THEN 0 0 0 RGB PX!
    `);
    expect(inIfNoElse.ok).toBe(false);
    expect(inIfNoElse.error?.message).toMatch(/return stack/i);

    const inLoop = compileForthKernel(`
      4 0 DO 1.0 >R LOOP 0 0 0 RGB PX!
    `);
    expect(inLoop.ok).toBe(false);
    expect(inLoop.error?.message).toMatch(/return stack/i);
  });

  it("rejects relational comparisons on bool operands while allowing = and !=", () => {
    const lt = compileForthKernel(`TRUE FALSE < 0.0 1.0 ROT SELECT DUP DUP RGB PX!`);
    expect(lt.ok).toBe(false);
    expect(lt.error?.message).toMatch(/bool/i);

    const eq = compileForthKernel(`TRUE FALSE = 0.0 1.0 ROT SELECT DUP DUP RGB PX!`);
    expect(eq.ok, eq.error?.message).toBe(true);
  });

  it("validates SMOOTHSTEP edge types against x type", () => {
    const e1Mismatch = compileForthKernel(`0.0 1.0 0.5 VEC2 0.2 0.3 0.8 VEC3 SMOOTHSTEP .X 0 0 RGB PX!`);
    expect(e1Mismatch.ok).toBe(false);
    expect(e1Mismatch.error?.message).toMatch(/SMOOTHSTEP/i);

    const e0Mismatch = compileForthKernel(`0.0 1.0 VEC2 1.0 0.2 0.3 0.8 VEC3 SMOOTHSTEP .X 0 0 RGB PX!`);
    expect(e0Mismatch.ok).toBe(false);
    expect(e0Mismatch.error?.message).toMatch(/SMOOTHSTEP/i);

    const badScalar = compileForthKernel(`0i 1.0 0.5 SMOOTHSTEP DUP DUP RGB PX!`);
    expect(badScalar.ok).toBe(false);
    expect(badScalar.error?.message).toMatch(/SMOOTHSTEP/i);

    const validBroadcast = compileForthKernel(`0.0 1.0 0.5 VEC2 0.2 0.8 VEC2 SMOOTHSTEP .X 0 0 RGB PX!`);
    expect(validBroadcast.ok, validBroadcast.error?.message).toBe(true);
  });

  it("rejects non-finite and out-of-range numeric literals cleanly", () => {
    expect(compileForthKernel(`1e500 DUP DUP RGB PX!`).ok).toBe(false);
    expect(compileForthKernel(`99999999999i DROP 0 0 0 RGB PX!`).ok).toBe(false);
    expect(compileForthKernel(`99999999999u DROP 0 0 0 RGB PX!`).ok).toBe(false);
  });

  it("uses calm stack-combinator notes without double-prefixing", () => {
    const res = compileForthKernel(`0.2 0.4 0.6 DUP DROP RGB PX!`);
    expect(res.ok).toBe(true);
    const dupStep = res.trace.find((s) => s.word === "DUP");
    expect(dupStep?.note).toBe("Compile-time stack alias (no WGSL emitted)");
  });
});
