import { describe, expect, it } from "vitest";
import { DICT_START, ForthItcVm, SP_LIMIT } from "../src/core/itc-vm.ts";
import { compileForthKernel } from "../src/core/kernel-compiler.ts";
import { STAGE2_PRESETS } from "../src/stage2/stage2-lessons.ts";

describe("ForthItcVm (Stage 2 64 KB ITC VM)", () => {
  it("bootstraps prelude words (VARIABLE, CONSTANT, ARRAY, ABS, MIN, MAX)", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      42 CONSTANT ANSWER
      VARIABLE COUNTER
      7 COUNTER !
      ANSWER COUNTER @ +
      -9 ABS +
      10 3 MIN +
      2 8 MAX +
    `);
    expect(res.ok, res.error).toBe(true);
    // 42 + 7 + 9 + 3 + 8 = 69
    expect(vm.getDataStack()).toEqual([69]);
  });

  it("supports CREATE ... DOES> metaprogramming with real DODOES codewords", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      : ADDER  CREATE , DOES> @ + ;
      10 ADDER +10
      100 ADDER +100
      5 +10
      5 +100
    `);
    expect(res.ok, res.error).toBe(true);
    expect(vm.getDataStack()).toEqual([15, 105]);

    const plus10 = vm.inspectDictionary().find((e) => e.name === "+10");
    expect(plus10).toBeDefined();
    expect(plus10!.kind).toBe("DODOES");
    expect(plus10!.paramCells[0]).toBe(10);
  });

  it("executes IF..ELSE..THEN, BEGIN..UNTIL, and DO..LOOP accurately", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      : SIGN-TEST  DUP 0< IF DROP -1 ELSE 0> IF 1 ELSE 0 THEN THEN ;
      -5 SIGN-TEST
       0 SIGN-TEST
       9 SIGN-TEST

      : SUM-SQ  0 SWAP 1+ 1 DO  I DUP * +  LOOP ;
      10 SUM-SQ

      : COUNTDOWN  0 SWAP BEGIN DUP 0> WHILE SWAP 1+ SWAP 1- REPEAT DROP ;
    `);
    // Note: WHILE/REPEAT isn't in prelude; verify SIGN-TEST + SUM-SQ + BEGIN..UNTIL
    expect(res.ok).toBe(false); // WHILE is intentionally unknown

    const vm2 = new ForthItcVm();
    const okRes = vm2.eval(`
      : SIGN-TEST  DUP 0< IF DROP -1 ELSE 0> IF 1 ELSE 0 THEN THEN ;
      -5 SIGN-TEST  0 SIGN-TEST  9 SIGN-TEST
      : SUM-SQ  0 SWAP 1+ 1 DO  I DUP * +  LOOP ;
      10 SUM-SQ
      : COUNT-TO-5  0 BEGIN 1+ DUP 5 = UNTIL ;
      COUNT-TO-5
    `);
    expect(okRes.ok, okRes.error).toBe(true);
    expect(vm2.getDataStack()).toEqual([-1, 0, 1, 385, 5]);
  });

  it("restores 64 KB RAM byte-identically on snapshot rewind", () => {
    const vm = new ForthItcVm();
    const bootSnap = vm.getSnapshots()[0];
    const bootHere = vm.HERE;
    const bootLatest = vm.LATEST;

    const r1 = vm.eval(`: TEMP-WORD 123 456 + ;  TEMP-WORD`);
    expect(r1.ok).toBe(true);
    expect(vm.HERE).toBeGreaterThan(bootHere);
    expect(vm.findXT("TEMP-WORD")).toBeGreaterThan(0);

    expect(vm.restoreSnapshot(bootSnap.id)).toBe(true);
    expect(vm.HERE).toBe(bootHere);
    expect(vm.LATEST).toBe(bootLatest);
    expect(vm.findXT("TEMP-WORD")).toBe(0);
    expect(vm.getDataStack()).toEqual([]);
  });

  it("traps infinite loops cleanly via step budget", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`: HANG BEGIN 0 UNTIL ;  HANG`);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/step limit/i);
  });

  it("preserves caller IP across nested EXECUTE calls inside colon words", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      : DOUBLE  DUP + ;
      : APPLY-TWICE  DUP >R EXECUTE R> EXECUTE ;
      3 ' DOUBLE APPLY-TWICE
    `);
    expect(res.ok, res.error).toBe(true);
    expect(vm.getDataStack()).toEqual([12]);
  });

  it("rejects compile-only control words in interpret mode and rolls back unclosed colons", () => {
    const vm = new ForthItcVm();
    const beforeHere = vm.HERE;
    const beforeLatest = vm.LATEST;

    const rIf = vm.eval(`1 IF 2 THEN`);
    expect(rIf.ok).toBe(false);
    expect(rIf.error).toMatch(/can only be used inside/i);

    const rUnclosed = vm.eval(`: FORGOT-SEMI 1 2 +`);
    expect(rUnclosed.ok).toBe(false);
    expect(rUnclosed.error).toMatch(/missing `;`/i);
    expect(vm.STATE).toBe(0);
    expect(vm.HERE).toBe(beforeHere);
    expect(vm.LATEST).toBe(beforeLatest);
  });

  it("supports ALIGN after odd-byte ALLOT before compiling cells", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      CREATE RAW 3 ALLOT ALIGN 99 ,
      RAW 4 + @
    `);
    expect(res.ok, res.error).toBe(true);
    expect(vm.getDataStack()).toEqual([99]);
  });

  it("rolls back HERE, LATEST, and STATE when a colon definition fails mid-compile", () => {
    const vm = new ForthItcVm();
    const beforeHere = vm.HERE;
    const beforeLatest = vm.LATEST;
    const beforeCount = vm.inspectDictionary().length;

    const res = vm.eval(`: ZOMBIE 1 2 NO-SUCH-WORD ;`);
    expect(res.ok).toBe(false);
    expect(vm.STATE).toBe(0);
    expect(vm.HERE).toBe(beforeHere);
    expect(vm.LATEST).toBe(beforeLatest);
    expect(vm.inspectDictionary().length).toBe(beforeCount);
  });

  it("runs all 4 Stage 2 presets end-to-end with GPU staging hooks", () => {
    for (const preset of STAGE2_PRESETS) {
      let dispatches = 0;
      let compiled = 0;
      const vm = new ForthItcVm({
        createPingPong: () => 1,
        compileKernel: (name, body) => {
          const c = compileForthKernel(body);
          expect(c.ok, `Preset ${preset.id} kernel ${name} failed: ${c.error?.message}`).toBe(true);
          compiled++;
          return compiled;
        },
        dispatch: () => {
          dispatches++;
        },
        swapBuffers: () => {},
        present: () => {},
      });

      const res = vm.eval(preset.code);
      expect(res.ok, `Preset ${preset.id} failed: ${res.error}`).toBe(true);

      if (preset.hasGpuLoop) {
        expect(compiled).toBeGreaterThan(0);
        const frameXt = vm.findXT("FRAME");
        expect(frameXt).toBeGreaterThan(0);
        vm.execute(frameXt, true);
        expect(dispatches).toBeGreaterThan(0);
      }
    }
  });

  it("resets step budget per top-level frame execute() without disabling infinite-loop guard", () => {
    let ticks = 0;
    const vm = new ForthItcVm({
      createPingPong: () => 1,
      compileKernel: () => 1,
      dispatch: () => {
        ticks++;
      },
      swapBuffers: () => {},
      present: () => {},
    });

    const res = vm.eval(`
      : TICK  4 0 DO  1 1 DISPATCH  LOOP ;
      : HANG  BEGIN AGAIN ;
    `);
    expect(res.ok, res.error).toBe(true);

    const tickXt = vm.findXT("TICK");
    for (let i = 0; i < 8000; i++) {
      vm.execute(tickXt, true);
    }
    expect(ticks).toBe(32000);

    const hangXt = vm.findXT("HANG");
    expect(() => vm.execute(hangXt, true)).toThrow(/step limit/i);
  });

  it("handles zero-trip and negative-trip DO..LOOP without running the body", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`
      : ZERO-TRIP  0 0 0 DO  I 1+ +  LOOP ;
      : NEG-TRIP   0 0 4 DO  I 1+ +  LOOP ;
      : FOUR-TRIP  0 4 0 DO  I +     LOOP ;
      ZERO-TRIP
      NEG-TRIP
      FOUR-TRIP
    `);
    expect(res.ok, res.error).toBe(true);
    // 0, 0, and 0 + 1 + 2 + 3 = 6
    expect(vm.getDataStack()).toEqual([0, 0, 6]);
  });

  it("rejects mismatched control-flow tags without corrupting RAM", () => {
    const vm = new ForthItcVm();
    const beforeHere = vm.HERE;
    const beforeLatest = vm.LATEST;
    const res = vm.eval(`: BAD 1024 THEN ;`);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/THEN/i);
    expect(vm.STATE).toBe(0);
    expect(vm.HERE).toBe(beforeHere);
    expect(vm.LATEST).toBe(beforeLatest);
  });

  it("rejects I outside DO..LOOP and DOES> without CREATE", () => {
    const vm = new ForthItcVm();
    const rI = vm.eval(`99 >R I`);
    expect(rI.ok).toBe(false);
    expect(rI.error).toMatch(/I outside DO\.\.LOOP/i);

    const vm2 = new ForthItcVm();
    const rDoes = vm2.eval(`: BAD DOES> @ ; BAD`);
    expect(rDoes.ok).toBe(false);
    expect(rDoes.error).toMatch(/CREATE/i);
  });

  it("rolls back only the failing colon definition and restores SP", () => {
    const vm = new ForthItcVm();
    vm.eval(`77`);
    const res = vm.eval(`: OK 1 ; : BAD NOPE`);
    expect(res.ok).toBe(false);
    expect(vm.findXT("OK")).toBeGreaterThan(0);
    expect(vm.findXT("BAD")).toBe(0);
    expect(vm.getDataStack()).toEqual([77]);

    const okCall = vm.eval(`OK`);
    expect(okCall.ok, okCall.error).toBe(true);
    expect(vm.getDataStack()).toEqual([77, 1]);
  });

  it("parses integer literals according to BASE and rejects invalid digits", () => {
    const vm = new ForthItcVm();
    expect(vm.eval(`FF`).ok).toBe(false);

    vm.BASE = 16;
    const hexOk = vm.eval(`FF -10`);
    expect(hexOk.ok, hexOk.error).toBe(true);
    expect(vm.getDataStack()).toEqual([255, -16]);
    expect(vm.eval(`1G`).ok).toBe(false);

    vm.BASE = 2;
    const binOk = vm.eval(`1010`);
    expect(binOk.ok, binOk.error).toBe(true);
    expect(vm.getDataStack()).toEqual([255, -16, 10]);
    expect(vm.eval(`2`).ok).toBe(false);
  });

  it("returns 0 for out-of-range LSHIFT and RSHIFT counts", () => {
    const vm = new ForthItcVm();
    const res = vm.eval(`1 32 LSHIFT  1 -1 LSHIFT  -1 32 RSHIFT  -1 -2 RSHIFT`);
    expect(res.ok, res.error).toBe(true);
    expect(vm.getDataStack()).toEqual([0, 0, 0, 0]);
  });

  it("guards ALLOT against colliding with the stack zone or rewinding past LATEST", () => {
    const vm = new ForthItcVm();
    const tooHigh = vm.eval(`${SP_LIMIT} ALLOT`);
    expect(tooHigh.ok).toBe(false);
    expect(tooHigh.error).toMatch(/ALLOT/i);

    const tooLow = vm.eval(`-${vm.HERE - DICT_START + 4} ALLOT`);
    expect(tooLow.ok).toBe(false);
    expect(tooLow.error).toMatch(/ALLOT/i);
  });
});
