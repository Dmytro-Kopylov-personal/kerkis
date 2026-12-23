import { describe, expect, it } from "vitest";
import { CpuFallbackEngine, evaluatePixelProbe, parseForProbe } from "../src/core/cpu-probe.ts";
import { compileForthKernel } from "../src/core/kernel-compiler.ts";
import { STAGE1_LESSONS } from "../src/lessons/stage1.ts";

const defaultInputs = {
  ix: 256,
  iy: 128,
  width: 512,
  height: 512,
  time: 1.25,
  dt: 1 / 60,
  frame: 10,
  mouseX: 0.5,
  mouseY: 0.5,
  mouseDown: false,
};

describe("evaluatePixelProbe", () => {
  it("evaluates every Stage 1 lesson cleanly and matches symbolic step count", () => {
    for (const lesson of STAGE1_LESSONS) {
      const comp = compileForthKernel(lesson.code);
      const probe = evaluatePixelProbe(lesson.code, defaultInputs, true);
      expect(comp.ok).toBe(true);
      expect(probe.ok, `Probe failed on ${lesson.id}: ${probe.error}`).toBe(true);
      expect(probe.outputPixel).toBeDefined();
      for (const ch of probe.outputPixel!) {
        expect(Number.isFinite(ch)).toBe(true);
      }
      // All Stage 1 lessons are branchless, so concrete step count equals symbolic trace length
      expect(probe.steps.length).toBe(comp.trace.length);
    }
  });

  it("computes exact arithmetic, stack ops, and DO..LOOP sums", () => {
    const res = evaluatePixelProbe(
      `0.0 4 0 DO I 0.1 * + LOOP  0.25  0.5  RGB PX!`,
      defaultInputs,
      true,
    );
    expect(res.ok).toBe(true);
    // 0 + 0.0 + 0.1 + 0.2 + 0.3 = 0.6
    expect(res.outputPixel![0]).toBeCloseTo(0.6, 5);
    expect(res.outputPixel![1]).toBeCloseTo(0.25, 5);
    expect(res.outputPixel![2]).toBeCloseTo(0.5, 5);
  });

  it("wraps PX@ toroidally around image borders", () => {
    const res = evaluatePixelProbe(
      `-1 -1 PX@ PX!`,
      {
        ...defaultInputs,
        width: 16,
        height: 16,
        samplePrev: (x, y) => (x === 15 && y === 15 ? [0.8, 0.2, 0.4, 1.0] : [0, 0, 0, 1]),
      },
      true,
    );
    expect(res.ok).toBe(true);
    expect(res.outputPixel).toEqual([0.8, 0.2, 0.4, 1.0]);
  });

  it("evaluates Game of Life survival & birth rules accurately", () => {
    const gol = STAGE1_LESSONS.find((l) => l.id === "game-of-life")!;
    // Dead center cell with exactly 3 live neighbors -> should be born (alive = 1.0 -> R = 0.94)
    const liveSet = new Set(["4,4", "5,4", "6,4"]);
    const born = evaluatePixelProbe(
      gol.code,
      {
        ...defaultInputs,
        ix: 5,
        iy: 5,
        width: 16,
        height: 16,
        frame: 2,
        samplePrev: (x, y) => (liveSet.has(`${x},${y}`) ? [0.94, 0.29, 0.16, 1] : [0, 0, 0, 1]),
      },
      false,
    );
    expect(born.ok).toBe(true);
    expect(born.outputPixel![0]).toBeCloseTo(0.94, 4);

    // Dead center cell with only 2 neighbors -> stays dead (R = 0.0)
    const twoSet = new Set(["4,4", "5,4"]);
    const dead = evaluatePixelProbe(
      gol.code,
      {
        ...defaultInputs,
        ix: 5,
        iy: 5,
        width: 16,
        height: 16,
        frame: 2,
        samplePrev: (x, y) => (twoSet.has(`${x},${y}`) ? [0.94, 0.29, 0.16, 1] : [0, 0, 0, 1]),
      },
      false,
    );
    expect(dead.ok).toBe(true);
    expect(dead.outputPixel![0]).toBeCloseTo(0.0, 4);
  });

  it("wraps border PX@ in CpuFallbackEngine with finite values (no NaN)", () => {
    let written: Uint8ClampedArray | null = null;
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        createImageData: (w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
        }),
        putImageData: (img: { data: Uint8ClampedArray }) => {
          written = img.data;
        },
      }),
    } as unknown as HTMLCanvasElement;

    const engine = new CpuFallbackEngine(mockCanvas, 4, 4);
    engine.setSource(`IX 1 - IY 1 - PX@ 0.5 * PX!`);
    engine.dispatchOnly({
      time: 0,
      dt: 1 / 60,
      frame: 1,
      mouseX: 0,
      mouseY: 0,
      mouseDown: false,
    });
    engine.swapBuffers();
    engine.present();

    // Direct negative-coord sample wraps cleanly without NaN
    const corner = engine.samplePrev(-1, -1);
    for (const ch of corner) {
      expect(Number.isFinite(ch)).toBe(true);
    }
    expect(written).not.toBeNull();
    for (const byte of written!) {
      expect(Number.isFinite(byte)).toBe(true);
    }
  });

  it("returns a clean error for recursive words, nested :, and bool < comparisons", () => {
    const rec = evaluatePixelProbe(`: BOOM BOOM ; BOOM 0 0 0 RGB PX!`, defaultInputs, false);
    expect(rec.ok).toBe(false);
    expect(rec.error).toMatch(/Recursive/i);

    expect(() => parseForProbe(`: OUTER : INNER ; ;`)).toThrow(/Nested/i);
    const nestedProbe = evaluatePixelProbe(`: OUTER : INNER ; ;`, defaultInputs, false);
    expect(nestedProbe.ok).toBe(false);
    expect(nestedProbe.error).toMatch(/Nested/i);

    const boolLt = evaluatePixelProbe(`TRUE FALSE < 0 0 0 RGB PX!`, defaultInputs, false);
    expect(boolLt.ok).toBe(false);
    expect(boolLt.error).toMatch(/bool/i);
  });
});
