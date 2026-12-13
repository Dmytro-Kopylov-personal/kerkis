import { describe, expect, it } from "vitest";
import { compileWarpForth } from "../src/core/warp-compiler.ts";
import { simulateWarp32 } from "../src/core/warp-sim.ts";
import { STAGE3_LABS } from "../src/lessons/stage3.ts";

function assertUniqueBindings(wgsl: string) {
  const seen = new Set<string>();
  for (const m of wgsl.matchAll(/\b(?:let|var)\s+(t\d+)\b/g)) {
    expect(seen.has(m[1]), `Duplicate binding ${m[1]}`).toBe(false);
    seen.add(m[1]);
  }
}

describe("Stage 3 Warp-Forth Compiler & 32-Lane Simulator", () => {
  it("compiles all 4 Stage 3 labs to both native subgroups and portable workgroup WGSL", () => {
    for (const lab of STAGE3_LABS) {
      const comp = compileWarpForth(lab.code);
      expect(comp.ok, `Lab ${lab.id} failed: ${comp.error?.message}`).toBe(true);
      expect(comp.usesSubgroupOps).toBe(true);
      expect(comp.wgslSubgroups).toContain("enable subgroups;");
      expect(comp.wgslWorkgroup).toContain("var<workgroup> wg_scratch");
      expect(comp.wgslWorkgroup).toContain("workgroupBarrier()");
      assertUniqueBindings(comp.wgslSubgroups!);
      assertUniqueBindings(comp.wgslWorkgroup!);
    }
  });

  it("computes exact 32-lane butterfly sum reduction (= 528 on every lane)", () => {
    const lab = STAGE3_LABS.find((l) => l.id === "butterfly-sum")!;
    const sim = simulateWarp32(lab.code, lab.inputs);
    expect(sim.ok, sim.error).toBe(true);
    for (let l = 0; l < 32; l++) {
      expect(sim.outputs[l]).toBe(528);
    }
  });

  it("computes exact Hillis-Steele inclusive prefix scan (1..32)", () => {
    const lab = STAGE3_LABS.find((l) => l.id === "prefix-scan")!;
    const sim = simulateWarp32(lab.code, lab.inputs);
    expect(sim.ok, sim.error).toBe(true);
    for (let l = 0; l < 32; l++) {
      expect(sim.outputs[l]).toBe(l + 1);
    }
  });

  it("executes 1D Haar wavelet even=avg and odd=diff accurately", () => {
    const lab = STAGE3_LABS.find((l) => l.id === "haar-wavelet")!;
    const sim = simulateWarp32(lab.code, lab.inputs);
    expect(sim.ok, sim.error).toBe(true);
    for (let pair = 0; pair < 16; pair++) {
      const a = lab.inputs[pair * 2];
      const b = lab.inputs[pair * 2 + 1];
      expect(sim.outputs[pair * 2]).toBeCloseTo((a + b) * 0.5, 4);
      expect(sim.outputs[pair * 2 + 1]).toBeCloseTo((b - a) * 0.5, 4);
    }
  });

  it("sorts scrambled 0..31 into exact ascending [0..31] via 15-stage Bitonic Sort", () => {
    const lab = STAGE3_LABS.find((l) => l.id === "bitonic-pass")!;
    const sim = simulateWarp32(lab.code, lab.inputs);
    expect(sim.ok, sim.error).toBe(true);
    expect(sim.outputs).toEqual(Array.from({ length: 32 }, (_, i) => i));
  });

  it("rejects empty or comment-only warp kernels cleanly", () => {
    const res = compileWarpForth(`\\ empty`);
    expect(res.ok).toBe(false);
    expect(res.error?.message).toMatch(/empty/i);
  });

  it("enforces strictly branchless warp uniformity by rejecting IF blocks", () => {
    const comp1 = compileWarpForth(`LOAD LANE-ID 16 < IF 1 SHFL-XOR THEN STORE`);
    expect(comp1.ok).toBe(false);
    expect(comp1.error?.message).toMatch(/Divergent `IF`/i);

    const comp2 = compileWarpForth(`LOAD LANE-ID 16 < IF 1.0 + THEN STORE`);
    expect(comp2.ok).toBe(false);
    expect(comp2.error?.message).toMatch(/Divergent `IF`/i);
  });
});
