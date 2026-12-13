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
});
